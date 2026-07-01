export const SDK_VERSION = "0.0.1";

// Types
export type {
  ContextDocument,
  PublicationStatus,
  DocumentStatus,
  VersionSelector,
  PermissionAction,
  AuditEvent,
  AuditAction,
  AuditSource,
  AuditSourceKind,
  WriteAuditInput,
} from "./types.js";

// MCP client (low level — most plugins won't touch this directly)
export { McpClient } from "./mcp-client.js";
export type { McpClientOptions, ListDocumentsResponse } from "./mcp-client.js";

// Errors
export {
  McpTransportError,
  McpServerError,
  McpProtocolError,
  PermissionError,
} from "./errors.js";

// Auth
export { EnvTokenAuth, StaticTokenAuth } from "./auth.js";
export type { AuthProvider } from "./auth.js";

// Audit
export { AuditEventBuilder, ConsoleAuditSink } from "./audit.js";
export type { AuditSink, AuditBuilderOptions } from "./audit.js";

// Plugin façade (what most plugin authors use)
export { createPlugin, Plugin } from "./plugin.js";
export type { CreatePluginOptions } from "./plugin.js";
