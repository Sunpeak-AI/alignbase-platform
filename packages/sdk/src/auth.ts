/**
 * Auth providers — produce the bearer token the MCP client attaches.
 *
 * The interface exists so the SDK can grow real OAuth+PKCE later without
 * changing plugin code. v0.1 ships exactly one implementation:
 * `EnvTokenAuth`, which reads `ALIGNBASE_TOKEN` from the environment.
 *
 * See ALIGNBASE-GAPS.md item 3 — non-interactive refresh tokens are an
 * Alignbase-side prerequisite for a real OAuth implementation here.
 */

export interface AuthProvider {
  /** Return a bearer token to attach to MCP requests. */
  getToken(): Promise<string> | string;
}

/** Reads the token from an environment variable. v0.1 default. */
export class EnvTokenAuth implements AuthProvider {
  constructor(private readonly varName = "ALIGNBASE_TOKEN") {}

  getToken(): string {
    const token = process.env[this.varName];
    if (!token) {
      throw new Error(
        `${this.varName} is not set. Get a token from the Alignbase ` +
          `dashboard (Connect Agent flow) and export it before running.`,
      );
    }
    return token;
  }
}

/** Hard-coded token, mainly for tests. */
export class StaticTokenAuth implements AuthProvider {
  constructor(private readonly token: string) {}
  getToken(): string {
    return this.token;
  }
}
