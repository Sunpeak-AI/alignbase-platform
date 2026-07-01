/**
 * Low-level MCP client for Alignbase.
 *
 * Speaks JSON-RPC 2.0 over HTTPS to the MCP endpoint
 * (e.g. https://app.alignbase.ai/mcp). Auth is a bearer token attached to
 * every request; how that token was obtained (OAuth, env var, etc.) is
 * none of this layer's business — the constructor just takes it.
 *
 * Each public method maps to one Alignbase MCP tool listed in SPEC §3.
 */

import {
  McpProtocolError,
  McpServerError,
  McpTransportError,
} from "./errors.js";
import type { ContextDocument, VersionSelector } from "./types.js";

// ---------------------------------------------------------------------------
// JSON-RPC envelope types
// ---------------------------------------------------------------------------

type JsonRpcRequest = {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params: unknown;
};

type JsonRpcSuccess<T> = { jsonrpc: "2.0"; id: number; result: T };
type JsonRpcFailure = {
  jsonrpc: "2.0";
  id: number;
  error: { code: number; message: string; data?: unknown };
};
type JsonRpcResponse<T> = JsonRpcSuccess<T> | JsonRpcFailure;

/**
 * Standard MCP tool result shape: `{ content: [{ type: "text", text: "..." }] }`.
 * Alignbase tools return either plain text (markdown) or a JSON-encoded
 * string inside `text`.
 */
type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
};

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export type McpClientOptions = {
  /** MCP endpoint URL. Default: https://app.alignbase.ai/mcp */
  endpoint?: string;
  /** Bearer token attached to every request. */
  token: string;
  /** Override `fetch` for testing. */
  fetch?: typeof fetch;
};

export class McpClient {
  private readonly endpoint: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private nextId = 1;

  constructor(opts: McpClientOptions) {
    this.endpoint = opts.endpoint ?? "https://app.alignbase.ai/mcp";
    this.token = opts.token;
    this.fetchImpl = opts.fetch ?? fetch;
  }

  // -------------------------------------------------------------------------
  // Public tool wrappers — one per Alignbase MCP tool in SPEC §3.
  // -------------------------------------------------------------------------

  /** Returns the published context routed to the calling identity, as markdown. */
  async getCurrentContext(): Promise<string> {
    return this.callTool("get_current_context", {});
  }

  /** Lists documents the caller can read. */
  async listContextDocuments(): Promise<ListDocumentsResponse> {
    const raw = await this.callToolJson<{ documents: unknown[] }>(
      "list_context_documents",
      {},
    );
    return { documents: raw.documents.map(normalizeDocument) };
  }

  /** Reads one document at a specific version. */
  async readContextDocument(
    documentId: string,
    version: VersionSelector = "latest",
  ): Promise<ContextDocument> {
    const raw = await this.callToolJson<unknown>("read_context_document", {
      document_id: documentId,
      version,
    });
    return normalizeDocument(raw);
  }

  /** Creates a new draft document. */
  async createContextDocument(args: {
    title: string;
    content: string;
    tags: string[];
  }): Promise<ContextDocument> {
    const raw = await this.callToolJson<unknown>("create_context_document", args);
    return normalizeDocument(raw);
  }

  /**
   * Replaces document content. Pass `expected_version` for optimistic
   * concurrency — should be the `latest_version` you just read.
   */
  async writeContextDocument(args: {
    document_id: string;
    content: string;
    expected_version: number;
  }): Promise<ContextDocument> {
    const raw = await this.callToolJson<unknown>("write_context_document", args);
    return normalizeDocument(raw);
  }

  /** Promotes a saved version to the published version. */
  async publishContextDocument(args: {
    document_id: string;
    version: number;
  }): Promise<ContextDocument> {
    const raw = await this.callToolJson<unknown>("publish_context_document", args);
    return normalizeDocument(raw);
  }

  // -------------------------------------------------------------------------
  // Transport — JSON-RPC over HTTPS
  // -------------------------------------------------------------------------

  /** Calls a tool and returns the joined `text` content as a raw string. */
  private async callTool(name: string, args: unknown): Promise<string> {
    const result = await this.rpc<ToolResult>("tools/call", {
      name,
      arguments: args,
    });

    if (result.isError) {
      const text = this.joinText(result);
      throw new McpServerError(`Tool '${name}' failed: ${text}`, -32000);
    }

    return this.joinText(result);
  }

  /** Calls a tool and parses the text content as JSON. */
  private async callToolJson<T>(name: string, args: unknown): Promise<T> {
    const text = await this.callTool(name, args);
    if (process.env["ALIGNBASE_SDK_DEBUG"]) {
      console.error(`[mcp-debug] ${name} →`, text);
    }
    try {
      return JSON.parse(text) as T;
    } catch (cause) {
      throw new McpProtocolError(
        `Tool '${name}' returned non-JSON content`,
        text,
      );
    }
  }

  private joinText(result: ToolResult): string {
    return result.content
      .filter((c) => c.type === "text")
      .map((c) => c.text)
      .join("");
  }

  private async rpc<T>(method: string, params: unknown): Promise<T> {
    const id = this.nextId++;
    const body: JsonRpcRequest = { jsonrpc: "2.0", id, method, params };

    let response: Response;
    try {
      response = await this.fetchImpl(this.endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${this.token}`,
        },
        body: JSON.stringify(body),
      });
    } catch (cause) {
      throw new McpTransportError(
        `Request to ${this.endpoint} failed`,
        undefined,
        cause,
      );
    }

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new McpTransportError(
        `MCP server returned HTTP ${response.status}: ${body || "(no body)"}`,
        response.status,
      );
    }

    let envelope: JsonRpcResponse<T>;
    try {
      envelope = (await response.json()) as JsonRpcResponse<T>;
    } catch (cause) {
      throw new McpProtocolError("Response was not valid JSON", cause);
    }

    if ("error" in envelope) {
      throw new McpServerError(
        envelope.error.message,
        envelope.error.code,
        envelope.error.data,
      );
    }

    return envelope.result;
  }
}

// ---------------------------------------------------------------------------
// Response shapes for tools whose return type isn't already in types.ts
// ---------------------------------------------------------------------------

export type ListDocumentsResponse = {
  documents: ContextDocument[];
};

// ---------------------------------------------------------------------------
// Response normalization
//
// Alignbase tools return slightly different shapes depending on which one
// you called:
//   - list   → `id`, `latest_version`, `current_version`
//   - read   → both `id` and `document_id`; both `latest_version` and `version`
//   - write  → minimal: `document_id`, `version`, `version_id` (no `id`)
//   - create → similar to write
// This normalizer collapses them into the canonical ContextDocument the
// rest of the SDK expects. Missing fields default to safe values rather
// than crashing the caller — partial responses from write/create still
// give useful context (id, version, tags) without forcing a re-read.
// ---------------------------------------------------------------------------

function normalizeDocument(raw: unknown): ContextDocument {
  const r = (raw ?? {}) as Record<string, unknown>;
  const get = <T,>(key: string): T | undefined => r[key] as T | undefined;

  const id = (get<string>("id") ?? get<string>("document_id") ?? "") as string;
  const latestVersion = (get<number>("latest_version") ??
    get<number>("version") ??
    0) as number;
  const currentVersion = (get<number>("current_version") ??
    latestVersion) as number;

  return {
    id,
    title: (get<string>("title") ?? "") as string,
    tags: (get<string[]>("tags") ?? []) as string[],
    content: (get<string>("content") ?? "") as string,

    current_version: currentVersion,
    latest_version: latestVersion,
    published_version: (get<number | null>("published_version") ?? null) as
      | number
      | null,

    publication_status:
      (get<string>("publication_status") as
        | "draft"
        | "published"
        | "unpublished"
        | undefined) ?? "draft",
    has_unpublished_changes: (get<boolean>("has_unpublished_changes") ??
      false) as boolean,
    status:
      (get<string>("status") as "live" | "stale" | "expired" | undefined) ??
      "live",

    expires_at: (get<string | null>("expires_at") ?? null) as string | null,
    review_by: (get<string | null>("review_by") ?? null) as string | null,

    can_read: (get<boolean>("can_read") ?? true) as boolean,
    can_edit: (get<boolean>("can_edit") ?? false) as boolean,
    can_publish: (get<boolean>("can_publish") ?? false) as boolean,

    created_at: (get<string>("created_at") ?? "") as string,
    updated_at: (get<string>("updated_at") ?? "") as string,
  };
}
