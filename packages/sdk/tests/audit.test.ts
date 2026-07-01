import { describe, expect, it, vi } from "vitest";

import { AuditEventBuilder, type AuditSink } from "../src/audit.js";
import type { AuditEvent } from "../src/types.js";

const fixedDate = new Date("2026-06-30T12:00:00Z");

function makeBuilder(sink?: AuditSink) {
  return new AuditEventBuilder({
    plugin: { name: "github-sync", version: "0.1.0" },
    clientId: "ab_client_test",
    sink,
    now: () => fixedDate,
    newId: () => "evt-1",
  });
}

describe("AuditEventBuilder", () => {
  it("builds an event with injected clock and id", () => {
    const evt = makeBuilder().build(
      "create",
      {
        reason: "smoke test",
        source: { kind: "manual", ref: "test" },
      },
      { documentId: "doc-1", documentVersion: 7, tags: ["github"] },
    );

    expect(evt).toStrictEqual<AuditEvent>({
      event_id: "evt-1",
      occurred_at: fixedDate.toISOString(),
      plugin: { name: "github-sync", version: "0.1.0" },
      client_id: "ab_client_test",
      action: "create",
      document_id: "doc-1",
      document_version: 7,
      tags: ["github"],
      reason: "smoke test",
      source: { kind: "manual", ref: "test" },
    });
  });

  it("ships the event to the sink", async () => {
    const sink: AuditSink = { record: vi.fn() };
    const builder = makeBuilder(sink);

    await builder.record(
      "edit",
      { reason: "r", source: { kind: "github", ref: "x@y" } },
      { documentId: "doc-1", documentVersion: 8, tags: ["github"] },
    );

    expect(sink.record).toHaveBeenCalledOnce();
    expect(sink.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: "edit", reason: "r" }),
    );
  });
});
