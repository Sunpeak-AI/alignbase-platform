import { describe, expect, it, vi } from "vitest";

import {
  McpClient,
  McpProtocolError,
  McpServerError,
  McpTransportError,
} from "../src/index.js";

/**
 * Build a fake `fetch` that returns a JSON-RPC success envelope wrapping
 * the given tool result text.
 */
function fetchReturningText(text: string, isError = false) {
  return vi.fn(async () =>
    new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: { content: [{ type: "text", text }], isError },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    ),
  );
}

describe("McpClient.rpc envelope", () => {
  it("sends a JSON-RPC tools/call request with the bearer token", async () => {
    const fetchMock = fetchReturningText('{"documents":[]}');
    const client = new McpClient({ token: "tok_abc", fetch: fetchMock as unknown as typeof fetch });

    await client.listContextDocuments();

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://app.alignbase.ai/mcp");
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers["authorization"]).toBe("Bearer tok_abc");
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body).toMatchObject({
      jsonrpc: "2.0",
      method: "tools/call",
      params: { name: "list_context_documents", arguments: {} },
    });
  });

  it("throws McpServerError on a JSON-RPC error envelope", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          error: { code: -32602, message: "Invalid params" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const client = new McpClient({ token: "t", fetch: fetchMock as unknown as typeof fetch });

    await expect(client.listContextDocuments()).rejects.toMatchObject({
      name: "McpServerError",
      code: -32602,
    });
  });

  it("throws McpTransportError on non-2xx HTTP", async () => {
    const fetchMock = vi.fn(
      async () => new Response("nope", { status: 401 }),
    );
    const client = new McpClient({ token: "t", fetch: fetchMock as unknown as typeof fetch });

    await expect(client.listContextDocuments()).rejects.toBeInstanceOf(
      McpTransportError,
    );
  });

  it("throws McpProtocolError when JSON-expecting tool returns non-JSON", async () => {
    const fetchMock = fetchReturningText("not json at all");
    const client = new McpClient({ token: "t", fetch: fetchMock as unknown as typeof fetch });

    await expect(client.listContextDocuments()).rejects.toBeInstanceOf(
      McpProtocolError,
    );
  });

  it("wraps tool isError=true as McpServerError", async () => {
    const fetchMock = fetchReturningText("permission denied", true);
    const client = new McpClient({ token: "t", fetch: fetchMock as unknown as typeof fetch });

    await expect(client.getCurrentContext()).rejects.toBeInstanceOf(
      McpServerError,
    );
  });
});
