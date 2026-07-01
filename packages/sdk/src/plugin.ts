/**
 * Plugin façade — the public API plugin authors use.
 *
 * Wraps:
 *   - `McpClient`        (transport)
 *   - `AuditEventBuilder` (audit)
 *   - `AuthProvider`     (token source)
 *
 * Read methods are thin passthroughs to the MCP client.
 * Write methods require `{ reason, source }` at the type level — that's
 * how SPEC §5 becomes a compile-time guarantee, not a runtime check.
 *
 * `withDocument` handles the read-modify-write loop with optimistic
 * concurrency, so plugins don't reimplement it.
 */

import { AuditEventBuilder, ConsoleAuditSink, type AuditSink } from "./audit.js";
import type { AuthProvider } from "./auth.js";
import { EnvTokenAuth } from "./auth.js";
import { McpServerError, PermissionError } from "./errors.js";
import { McpClient } from "./mcp-client.js";
import type {
  ContextDocument,
  PermissionAction,
  VersionSelector,
  WriteAuditInput,
} from "./types.js";

// ---------------------------------------------------------------------------
// Public factory
// ---------------------------------------------------------------------------

export type CreatePluginOptions = {
  /** Plugin manifest identity. */
  name: string;
  version: string;
  /**
   * OAuth client ID issued to this install (`ab_client_...`).
   * Until plugin-OAuth ships (ALIGNBASE-GAPS.md #1), this is supplied
   * manually alongside the token. After plugin-OAuth, the AuthProvider
   * will provide both.
   */
  clientId: string;
  /** How to obtain the bearer token. Default: `EnvTokenAuth`. */
  auth?: AuthProvider;
  /** Override MCP endpoint. Default: https://app.alignbase.ai/mcp */
  endpoint?: string;
  /** Where audit events are sent. Default: `ConsoleAuditSink`. */
  auditSink?: AuditSink;
  /** Inject fetch for testing. */
  fetch?: typeof fetch;
  /**
   * Manifest `permissions` — the actions this plugin declared it would
   * use. The SDK refuses to send requests that need an action not in
   * this list. Omit to skip the check (e.g. for one-off scripts).
   */
  permissions?: PermissionAction[];
  /**
   * Manifest `tag_scopes` — the maximum set of tags this plugin will
   * touch. The SDK refuses writes that target a tag outside this list.
   * Omit to skip the check.
   *
   * Note: the SDK can only check tags that pass through it (the `tags`
   * arg on create, the resolved doc tags on `withDocument`). Bare
   * `editDocument` / `publishDocument` calls have no `tags` arg, so
   * preflight defers to the server's 403 — see ALIGNBASE-GAPS.md #6.
   */
  tagScopes?: string[];
};

/**
 * Construct a Plugin. Resolves the auth token eagerly so misconfiguration
 * (missing env var, etc.) fails fast at startup rather than mid-write.
 */
export async function createPlugin(opts: CreatePluginOptions): Promise<Plugin> {
  const auth = opts.auth ?? new EnvTokenAuth();
  const token = await auth.getToken();

  const client = new McpClient({
    token,
    ...(opts.endpoint !== undefined ? { endpoint: opts.endpoint } : {}),
    ...(opts.fetch !== undefined ? { fetch: opts.fetch } : {}),
  });

  const audit = new AuditEventBuilder({
    plugin: { name: opts.name, version: opts.version },
    clientId: opts.clientId,
    sink: opts.auditSink ?? new ConsoleAuditSink(),
  });

  return new Plugin(client, audit, {
    permissions: opts.permissions,
    tagScopes: opts.tagScopes,
  });
}

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

const MAX_VERSION_RETRIES = 3;

type PluginScopes = {
  permissions: PermissionAction[] | undefined;
  tagScopes: string[] | undefined;
};

export class Plugin {
  constructor(
    private readonly client: McpClient,
    private readonly audit: AuditEventBuilder,
    private readonly scopes: PluginScopes = {
      permissions: undefined,
      tagScopes: undefined,
    },
  ) {}

  // ----- Preflight ---------------------------------------------------------

  private assertAction(action: PermissionAction): void {
    if (this.scopes.permissions === undefined) return;
    if (!this.scopes.permissions.includes(action)) {
      throw new PermissionError(
        `Plugin manifest does not declare '${action}'. ` +
          `Declared: [${this.scopes.permissions.join(", ")}].`,
      );
    }
  }

  private assertTags(tags: readonly string[]): void {
    if (this.scopes.tagScopes === undefined) return;
    const allowed = new Set(this.scopes.tagScopes);
    const offending = tags.filter((t) => !allowed.has(t));
    if (offending.length > 0) {
      throw new PermissionError(
        `Tags [${offending.join(", ")}] are outside this plugin's ` +
          `tag_scopes [${this.scopes.tagScopes.join(", ")}].`,
      );
    }
  }

  // ----- Reads (no audit) --------------------------------------------------

  getCurrentContext(): Promise<string> {
    return this.client.getCurrentContext();
  }

  async listDocuments(): Promise<ContextDocument[]> {
    const { documents } = await this.client.listContextDocuments();
    return documents;
  }

  readDocument(id: string, version: VersionSelector = "latest"): Promise<ContextDocument> {
    return this.client.readContextDocument(id, version);
  }

  // ----- Writes (audit required) ------------------------------------------

  async createDocument(
    args: { title: string; content: string; tags: string[] } & WriteAuditInput,
  ): Promise<ContextDocument> {
    this.assertAction("create_context");
    this.assertTags(args.tags);
    const doc = await this.client.createContextDocument({
      title: args.title,
      content: args.content,
      tags: args.tags,
    });
    await this.audit.record(
      "create",
      { reason: args.reason, source: args.source },
      { documentId: doc.id, documentVersion: doc.latest_version, tags: doc.tags },
    );
    return doc;
  }

  async editDocument(
    args: {
      document_id: string;
      content: string;
      expected_version: number;
    } & WriteAuditInput,
  ): Promise<ContextDocument> {
    this.assertAction("edit_context");
    const doc = await this.client.writeContextDocument({
      document_id: args.document_id,
      content: args.content,
      expected_version: args.expected_version,
    });
    await this.audit.record(
      "edit",
      { reason: args.reason, source: args.source },
      { documentId: doc.id, documentVersion: doc.latest_version, tags: doc.tags },
    );
    return doc;
  }

  async publishDocument(
    args: { document_id: string; version: number } & WriteAuditInput,
  ): Promise<ContextDocument> {
    this.assertAction("publish_context");
    const doc = await this.client.publishContextDocument({
      document_id: args.document_id,
      version: args.version,
    });
    await this.audit.record(
      "publish",
      { reason: args.reason, source: args.source },
      { documentId: doc.id, documentVersion: doc.published_version, tags: doc.tags },
    );
    return doc;
  }

  // ----- Helpers -----------------------------------------------------------

  /**
   * Read-modify-write a document with optimistic concurrency.
   *
   * Reads `latest`, calls `mutate(doc)` for the new content, writes it
   * back tagged with the version we read. If another writer beat us to
   * it, retries up to `MAX_VERSION_RETRIES` times.
   *
   * Plugin authors get one line instead of writing this loop themselves.
   */
  async withDocument(
    id: string,
    mutate: (doc: ContextDocument) => string | Promise<string>,
    audit: WriteAuditInput,
  ): Promise<ContextDocument> {
    this.assertAction("edit_context");
    let lastError: unknown;
    for (let attempt = 0; attempt < MAX_VERSION_RETRIES; attempt++) {
      const current = await this.readDocument(id, "latest");
      this.assertTags(current.tags);
      const newContent = await mutate(current);
      try {
        return await this.editDocument({
          document_id: id,
          content: newContent,
          expected_version: current.latest_version,
          reason: audit.reason,
          source: audit.source,
        });
      } catch (err) {
        if (isVersionConflict(err)) {
          lastError = err;
          continue;
        }
        throw err;
      }
    }
    throw new Error(
      `withDocument(${id}): version conflict after ${MAX_VERSION_RETRIES} attempts.`,
      { cause: lastError },
    );
  }
}

/**
 * Heuristic: a write rejected because `expected_version` didn't match
 * `latest_version` is a conflict, not a real error. Until the MCP
 * server's exact error code/message is confirmed, fall back to a
 * substring check.
 */
function isVersionConflict(err: unknown): boolean {
  if (!(err instanceof McpServerError)) return false;
  if (err.code === -32001) return true; // tentative dedicated code
  return /version.*conflict|expected_version/i.test(err.message);
}
