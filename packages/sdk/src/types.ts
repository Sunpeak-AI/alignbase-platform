/**
 * Types that mirror Alignbase's MCP surface.
 *
 * Source of truth: SPEC.md #3 (ContextDocument) and #5 (AuditEvent).
 * Keep these in sync with the spec — they are the contract every other
 * file in the SDK depends on.
 */

// ---------------------------------------------------------------------------
// Context documents — SPEC #3
// ---------------------------------------------------------------------------

/**
 * Real-world status strings seen from Alignbase. "unpublished" comes back
 * from some endpoints and is treated as a synonym for "draft".
 */
export type PublicationStatus = "draft" | "published" | "unpublished";

export type DocumentStatus = "live" | "stale" | "expired";

export type ContextDocument = {
  id: string;
  title: string;
  tags: string[];
  content: string;

  current_version: number;
  latest_version: number;
  published_version: number | null;

  publication_status: PublicationStatus;
  has_unpublished_changes: boolean;
  status: DocumentStatus;

  expires_at: string | null;
  review_by: string | null;

  can_read: boolean;
  can_edit: boolean;
  can_publish: boolean;

  created_at: string;
  updated_at: string;
};

/**
 * Selector for which version to read. Mirrors the MCP tool's `version` arg.
 * - "latest"    → most recent saved version (including unpublished drafts)
 * - "published" → version surfaced by get_current_context
 * - number      → that exact saved version
 */
export type VersionSelector = "latest" | "published" | number;

/**
 * The permission vocabulary from SPEC #2 manifest. `read_context` is
 * implicit on every grant, so it's not in this union — the SDK never
 * checks for it.
 */
export type PermissionAction =
  | "edit_context"
  | "create_context"
  | "publish_context"
  | "create_tags";

// ---------------------------------------------------------------------------
// Audit events — SPEC #5
// ---------------------------------------------------------------------------

export type AuditAction = "create" | "edit" | "publish" | "create_tag";

export type AuditSourceKind =
  | "github"
  | "notion"
  | "manual"
  | "schedule"
  | "other";

export type AuditSource = {
  kind: AuditSourceKind;
  /** Stable reference to where this change came from. e.g. "org/repo@sha". */
  ref: string;
};

export type AuditEvent = {
  event_id: string;
  occurred_at: string;
  plugin: { name: string; version: string };
  client_id: string;
  action: AuditAction;
  document_id: string | null;
  document_version: number | null;
  tags: string[];
  reason: string;
  source: AuditSource;
};

/**
 * The minimum a plugin must provide on every write. The SDK constructs the
 * full AuditEvent from this plus runtime info (plugin name/version, client_id,
 * timestamp, event_id, etc.).
 *
 * SPEC #5 rule: a write without `reason` and `source` is rejected.
 */
export type WriteAuditInput = {
  reason: string;
  source: AuditSource;
};
