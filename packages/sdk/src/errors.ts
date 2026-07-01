/**
 * Error classes thrown by the SDK. Plugin authors can `instanceof`-check
 * these to handle failure modes distinctly.
 */

/** Thrown when the HTTP request itself fails (network, non-2xx, etc.). */
export class McpTransportError extends Error {
  override readonly name = "McpTransportError";
  constructor(
    message: string,
    readonly status?: number,
    override readonly cause?: unknown,
  ) {
    super(message);
  }
}

/** Thrown when the server returns a JSON-RPC error envelope. */
export class McpServerError extends Error {
  override readonly name = "McpServerError";
  constructor(
    message: string,
    readonly code: number,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

/** Thrown when the response is shaped unexpectedly (not a server error,
 *  but the SDK can't parse it). */
export class McpProtocolError extends Error {
  override readonly name = "McpProtocolError";
  constructor(
    message: string,
    readonly response?: unknown,
  ) {
    super(message);
  }
}

/**
 * Thrown by the SDK's client-side preflight before a request is sent,
 * when the requested action or tag is outside the plugin's declared
 * manifest scopes. This is a guard rail to fail fast with a clear
 * message rather than waiting for the server's 403.
 */
export class PermissionError extends Error {
  override readonly name = "PermissionError";
  constructor(message: string) {
    super(message);
  }
}
