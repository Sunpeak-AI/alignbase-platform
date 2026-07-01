#!/usr/bin/env tsx
/**
 * OAuth+PKCE helper — gets an Alignbase access token for a given client ID.
 *
 * Usage:
 *   pnpm tsx scripts/get-token.ts                    (reads ALIGNBASE_CLIENT_ID from env / .env)
 *   pnpm tsx scripts/get-token.ts <client_id>        (explicit client_id arg)
 *
 * Flow:
 *   1. Discover OAuth endpoints at /.well-known/oauth-authorization-server
 *   2. Generate PKCE code_verifier + code_challenge
 *   3. Start a localhost HTTP server to catch the redirect
 *   4. Open the user's browser to the authorize URL
 *   5. On callback, exchange the auth code for an access token
 *   6. Print the token to stdout
 *
 * This is the predecessor of a real `OAuthAuth` class inside the SDK. For
 * v0.1, it lives as a standalone script so users can paste the token into
 * `.env`. When promoted into the SDK, the same code runs unattended.
 */

import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

const ISSUER = "https://app.alignbase.ai";
const DISCOVERY = `${ISSUER}/.well-known/oauth-authorization-server`;
const REDIRECT_HOST = "127.0.0.1";
const REDIRECT_PATH = "/callback";

type DiscoveryDoc = {
  authorization_endpoint: string;
  token_endpoint: string;
  scopes_supported?: string[];
};

type TokenResponse = {
  access_token: string;
  token_type: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
};

// ---------------------------------------------------------------------------
// PKCE helpers
// ---------------------------------------------------------------------------

function base64url(input: Buffer): string {
  return input
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function generatePkce(): { verifier: string; challenge: string } {
  const verifier = base64url(randomBytes(32));
  const challenge = base64url(createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

// ---------------------------------------------------------------------------
// Open browser cross-platform
// ---------------------------------------------------------------------------

function openBrowser(url: string): void {
  const cmd =
    process.platform === "darwin"
      ? "open"
      : process.platform === "win32"
        ? "start"
        : "xdg-open";
  spawn(cmd, [url], { detached: true, stdio: "ignore" }).unref();
}

// ---------------------------------------------------------------------------
// Local callback server
// ---------------------------------------------------------------------------

type CallbackResult = { code: string; state: string };

function awaitCallback(
  expectedState: string,
): Promise<{ port: number; result: Promise<CallbackResult> }> {
  return new Promise((resolveListen) => {
    const result = new Promise<CallbackResult>((resolveCb, rejectCb) => {
      const server = createServer((req, res) => {
        const url = new URL(req.url!, `http://${REDIRECT_HOST}`);
        if (url.pathname !== REDIRECT_PATH) {
          res.statusCode = 404;
          res.end("Not found");
          return;
        }
        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        const error = url.searchParams.get("error");

        if (error) {
          res.statusCode = 400;
          res.end(`OAuth error: ${error}`);
          server.close();
          rejectCb(new Error(`Authorization failed: ${error}`));
          return;
        }
        if (!code || !state) {
          res.statusCode = 400;
          res.end("Missing code or state.");
          server.close();
          rejectCb(new Error("Callback missing required params."));
          return;
        }
        if (state !== expectedState) {
          res.statusCode = 400;
          res.end("State mismatch.");
          server.close();
          rejectCb(new Error("State mismatch — possible CSRF."));
          return;
        }

        res.statusCode = 200;
        res.setHeader("content-type", "text/html");
        res.end(
          `<!doctype html><meta charset="utf-8">
          <title>Alignbase auth complete</title>
          <body style="font-family:system-ui;max-width:520px;margin:80px auto;color:#222">
            <h2 style="color:#0b8a5a">Authorization successful</h2>
            <p>You can close this tab and return to the terminal.</p>
          </body>`,
        );
        server.close();
        resolveCb({ code, state });
      });
      server.listen(0, REDIRECT_HOST, () => {
        const { port } = server.address() as AddressInfo;
        resolveListen({ port, result });
      });
    });
  });
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  // Best-effort .env load (no dotenv dep).
  loadDotEnvIfPresent();

  const clientId =
    process.argv[2] ?? process.env["ALIGNBASE_CLIENT_ID"] ?? "";
  if (!clientId.startsWith("ab_client_")) {
    console.error(
      "Missing client ID. Pass as argv[2] or set ALIGNBASE_CLIENT_ID.\n" +
        "  pnpm tsx scripts/get-token.ts ab_client_xxx",
    );
    process.exit(2);
  }

  console.error(`Discovering OAuth endpoints at ${DISCOVERY}…`);
  const discovery = await fetchJson<DiscoveryDoc>(DISCOVERY);

  const { verifier, challenge } = generatePkce();
  const state = base64url(randomBytes(16));

  const { port, result } = await awaitCallback(state);
  const redirectUri = `http://${REDIRECT_HOST}:${port}${REDIRECT_PATH}`;

  const authorizeUrl = new URL(discovery.authorization_endpoint);
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("client_id", clientId);
  authorizeUrl.searchParams.set("redirect_uri", redirectUri);
  authorizeUrl.searchParams.set("code_challenge", challenge);
  authorizeUrl.searchParams.set("code_challenge_method", "S256");
  authorizeUrl.searchParams.set("state", state);
  if (discovery.scopes_supported?.length) {
    authorizeUrl.searchParams.set("scope", discovery.scopes_supported.join(" "));
  }

  console.error(`\nOpening your browser to authorize…`);
  console.error(`If it doesn't open, paste this URL:\n  ${authorizeUrl}\n`);
  openBrowser(authorizeUrl.toString());

  const { code } = await result;
  console.error("Exchanging code for token…");

  const tokenRes = await fetch(discovery.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier,
    }),
  });

  if (!tokenRes.ok) {
    const body = await tokenRes.text();
    throw new Error(`Token endpoint returned ${tokenRes.status}: ${body}`);
  }

  const token = (await tokenRes.json()) as TokenResponse;

  console.error("\n✓ Got access token.\n");
  console.error(
    `   expires_in: ${token.expires_in ?? "?"} seconds` +
      (token.refresh_token ? "  (refresh token also issued)" : "") +
      "\n",
  );
  console.error("Paste this line into packages/plugin-github-sync/.env:\n");
  // The actual token goes to stdout so it can be piped/redirected.
  console.log(`ALIGNBASE_TOKEN=${token.access_token}`);
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`GET ${url} → ${res.status}`);
  }
  return (await res.json()) as T;
}

/** Minimal .env loader — only sets vars that aren't already in process.env. */
function loadDotEnvIfPresent(): void {
  const candidates = [
    "packages/plugin-github-sync/.env",
    ".env",
  ];
  for (const path of candidates) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires -- script
      const fs = require("node:fs") as typeof import("node:fs");
      if (!fs.existsSync(path)) continue;
      const raw = fs.readFileSync(path, "utf8");
      for (const line of raw.split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
        if (!m) continue;
        const [, key, value] = m;
        if (!key || process.env[key] !== undefined) continue;
        // Strip surrounding quotes if present.
        process.env[key] = value!.replace(/^["'](.*)["']$/, "$1");
      }
    } catch {
      /* ignore */
    }
  }
}

main().catch((err) => {
  console.error(`\n✗ ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
