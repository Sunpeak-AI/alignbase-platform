import { describe, expect, it, vi } from "vitest";

import {
  ConsoleAuditSink,
  createPlugin,
  PermissionError,
  StaticTokenAuth,
} from "../src/index.js";
import type { ContextDocument } from "../src/types.js";

// ---------------------------------------------------------------------------
// Fake fetch that returns canned tool results based on the tool name.
// ---------------------------------------------------------------------------

type Handler = (args: unknown) => unknown;

function makeFetch(handlers: Record<string, Handler>) {
  return vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(init!.body as string) as {
      id: number;
      params: { name: string; arguments: unknown };
    };
    const handler = handlers[body.params.name];
    if (!handler) {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          error: { code: -32601, message: `no handler for ${body.params.name}` },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    const result = handler(body.params.arguments);
    if (result instanceof Error) {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          error: { code: -32001, message: result.message },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        id: body.id,
        result: {
          content: [{ type: "text", text: JSON.stringify(result) }],
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  });
}

const doc: ContextDocument = {
  id: "doc-1",
  title: "README",
  tags: ["github"],
  content: "hello",
  current_version: 1,
  latest_version: 1,
  published_version: null,
  publication_status: "draft",
  has_unpublished_changes: false,
  status: "live",
  expires_at: null,
  review_by: null,
  can_read: true,
  can_edit: true,
  can_publish: false,
  created_at: "2026-06-30T00:00:00Z",
  updated_at: "2026-06-30T00:00:00Z",
};

const baseAudit = {
  reason: "test",
  source: { kind: "manual" as const, ref: "test" },
};

async function buildPlugin(
  handlers: Record<string, Handler>,
  overrides: Partial<Parameters<typeof createPlugin>[0]> = {},
) {
  return createPlugin({
    name: "github-sync",
    version: "0.1.0",
    clientId: "ab_client_test",
    auth: new StaticTokenAuth("tok"),
    auditSink: new ConsoleAuditSink(),
    fetch: makeFetch(handlers) as unknown as typeof fetch,
    permissions: ["create_context", "edit_context"],
    tagScopes: ["github"],
    ...overrides,
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("Plugin preflight", () => {
  it("throws PermissionError when action is not in manifest", async () => {
    const plugin = await buildPlugin({});
    await expect(
      plugin.publishDocument({
        document_id: "doc-1",
        version: 1,
        ...baseAudit,
      }),
    ).rejects.toBeInstanceOf(PermissionError);
  });

  it("throws PermissionError when tag is outside tag_scopes", async () => {
    const plugin = await buildPlugin({});
    await expect(
      plugin.createDocument({
        title: "x",
        content: "x",
        tags: ["Salesco"],
        ...baseAudit,
      }),
    ).rejects.toBeInstanceOf(PermissionError);
  });

  it("skips preflight when manifest scopes are omitted", async () => {
    const plugin = await buildPlugin(
      { create_context_document: () => doc },
      { permissions: undefined, tagScopes: undefined },
    );
    await expect(
      plugin.createDocument({
        title: "x",
        content: "x",
        tags: ["anything"],
        ...baseAudit,
      }),
    ).resolves.toBeDefined();
  });
});

describe("Plugin write path", () => {
  it("createDocument writes through and returns the document", async () => {
    const sink = { record: vi.fn() };
    const plugin = await buildPlugin(
      { create_context_document: () => doc },
      { auditSink: sink },
    );
    const result = await plugin.createDocument({
      title: "README",
      content: "hi",
      tags: ["github"],
      ...baseAudit,
    });
    expect(result.id).toBe("doc-1");
    expect(sink.record).toHaveBeenCalledOnce();
    expect(sink.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "create", document_id: "doc-1" }),
    );
  });
});

describe("withDocument", () => {
  it("retries on version conflict then succeeds", async () => {
    let writes = 0;
    const plugin = await buildPlugin({
      read_context_document: () => ({
        ...doc,
        latest_version: ++writes, // version increments between reads
      }),
      write_context_document: () => {
        if (writes < 2) {
          return new Error("expected_version conflict");
        }
        return { ...doc, latest_version: writes };
      },
    });

    const result = await plugin.withDocument(
      "doc-1",
      (d) => `${d.content} + appended`,
      baseAudit,
    );
    expect(result.latest_version).toBeGreaterThanOrEqual(2);
  });

  it("gives up after max retries", async () => {
    const plugin = await buildPlugin({
      read_context_document: () => doc,
      write_context_document: () => new Error("expected_version conflict"),
    });
    await expect(
      plugin.withDocument("doc-1", (d) => d.content, baseAudit),
    ).rejects.toThrow(/version conflict after/);
  });
});
