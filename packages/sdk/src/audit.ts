/**
 * Audit layer — SPEC §5.
 *
 * Every write a plugin performs must produce an `AuditEvent`. The plugin
 * supplies the *why* (`reason`, `source`); the SDK supplies the *what*
 * (plugin identity, client_id, document_id, version, timestamp, etc.).
 *
 * Where audit events end up is a closed-source decision Alignbase hasn't
 * made yet (see ALIGNBASE-GAPS.md item 5). The SDK ships an `AuditSink`
 * interface with a default `ConsoleAuditSink`. When Alignbase exposes a
 * real audit endpoint, a new sink can be added without touching plugin
 * code.
 */

import { randomUUID } from "node:crypto";

import type {
  AuditAction,
  AuditEvent,
  WriteAuditInput,
} from "./types.js";

// ---------------------------------------------------------------------------
// Sink
// ---------------------------------------------------------------------------

/** Where audit events go. Inject a different sink to send them elsewhere. */
export interface AuditSink {
  record(event: AuditEvent): Promise<void> | void;
}

/** Default sink. Logs structured JSON to stderr; suitable for v0.1. */
export class ConsoleAuditSink implements AuditSink {
  record(event: AuditEvent): void {
    console.error(JSON.stringify({ kind: "alignbase.audit", ...event }));
  }
}

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

export type AuditBuilderOptions = {
  /** The plugin's identity, from its manifest. */
  plugin: { name: string; version: string };
  /** OAuth client ID issued to this install (ab_client_...). */
  clientId: string;
  /** Where to send events. Defaults to ConsoleAuditSink. */
  sink?: AuditSink;
  /** Override clock for testing. */
  now?: () => Date;
  /** Override id generator for testing. */
  newId?: () => string;
};

/**
 * Builds and ships audit events. One instance per plugin process.
 *
 * Used internally by the plugin façade — plugin authors should never
 * touch this directly. They supply `{ reason, source }` on each write
 * and the façade routes through here.
 */
export class AuditEventBuilder {
  private readonly plugin: { name: string; version: string };
  private readonly clientId: string;
  private readonly sink: AuditSink;
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(opts: AuditBuilderOptions) {
    this.plugin = opts.plugin;
    this.clientId = opts.clientId;
    this.sink = opts.sink ?? new ConsoleAuditSink();
    this.now = opts.now ?? (() => new Date());
    this.newId = opts.newId ?? (() => randomUUID());
  }

  /**
   * Build an audit event from the plugin's supplied `{ reason, source }`
   * plus the runtime context of the write that just happened.
   */
  build(
    action: AuditAction,
    audit: WriteAuditInput,
    context: {
      documentId: string | null;
      documentVersion: number | null;
      tags: string[];
    },
  ): AuditEvent {
    return {
      event_id: this.newId(),
      occurred_at: this.now().toISOString(),
      plugin: this.plugin,
      client_id: this.clientId,
      action,
      document_id: context.documentId,
      document_version: context.documentVersion,
      tags: context.tags,
      reason: audit.reason,
      source: audit.source,
    };
  }

  /** Build the event and ship it. */
  async record(
    action: AuditAction,
    audit: WriteAuditInput,
    context: {
      documentId: string | null;
      documentVersion: number | null;
      tags: string[];
    },
  ): Promise<AuditEvent> {
    const event = this.build(action, audit, context);
    await this.sink.record(event);
    return event;
  }
}
