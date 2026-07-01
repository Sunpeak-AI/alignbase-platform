# Alignbase Platform Packages

This folder holds the two packages that make up the open-source side of
Alignbase's plugin system.

## TL;DR

- **`sdk/`** — `@alignbase/sdk`. A TypeScript library plugin authors
  import to talk to Alignbase. It hides the OAuth token handling, the
  MCP transport, tag/permission preflight, optimistic-concurrency
  writes, and the mandatory audit event on every write.
- **`plugin-github-sync/`** — `@alignbase/plugin-github-sync`. A
  reference plugin built on the SDK. Pulls a GitHub repo's `README` and
  `/docs/*.md` files and drafts them into Alignbase as context
  documents. Runs the whole SDK end-to-end so if the SDK breaks, this
  breaks first.

Both packages target Node ≥ 20, are strict TypeScript, and ship
compiled `dist/` output.

---

## How to run

Everything below is from the repo root.

### 1. Install and build

```bash
pnpm install
pnpm build
```

This builds both packages. Output lands in `packages/*/dist`.

### 2. Register a plugin client in Alignbase

In the Alignbase dashboard: **Connect Agent → "Other"**. Copy the
`ab_client_...` ID it issues. Grant `create_context` and `edit_context`.

(This "Other" workaround exists because the dashboard doesn't yet have
a dedicated Plugin install flow — see `ALIGNBASE-GAPS.md` item #1.)

### 3. Get an access token

```bash
pnpm get-token ab_client_YOUR_ID
```

A browser opens, you approve, the token prints to stdout.

### 4. Set env vars for the plugin

```bash
cat > packages/plugin-github-sync/.env <<EOF
GITHUB_TOKEN=ghp_optional_for_public_repos
ALIGNBASE_CLIENT_ID=ab_client_YOUR_ID
ALIGNBASE_TOKEN=<paste-from-step-3>
EOF
```

### 5. Run the plugin

```bash
set -a; source packages/plugin-github-sync/.env; set +a

node packages/plugin-github-sync/dist/cli.js run \
  --repo <owner>/<repo> --tag github
```

You should see output like:

```
Fetching github.com/<owner>/<repo>…
  HEAD abcd123, 4 markdown files
  README.md         created (a1b2c3d4)
  docs/intro.md     created (e5f6g7h8)
Synced 4 files. 4 created, 0 updated, 0 skipped.
{"kind":"alignbase.audit","action":"create","reason":"Synced from ...",...}
```

Then check the Alignbase dashboard: new draft documents under the
`github` tag, each titled `<owner>/<repo>: <path>`.

Re-run the same command and every file should report `skipped` — the
plugin remembers what it synced in `~/.alignbase/github-sync/state.json`.

---

## How to test

Every package has unit tests. Run them all:

```bash
pnpm test
```

Or one package at a time:

```bash
pnpm --filter @alignbase/sdk test
pnpm --filter @alignbase/plugin-github-sync test
```

Type-check without building:

```bash
pnpm typecheck
```

### What the tests cover

- **`sdk/tests/auth.test.ts`** — token providers read from env/static
  values correctly.
- **`sdk/tests/audit.test.ts`** — `AuditEventBuilder` produces
  SPEC §5-shaped events with `reason` and `source` required.
- **`sdk/tests/mcp-client.test.ts`** — the JSON-RPC wire format is
  correct, and the four different document shapes the MCP server
  returns all normalize to the same `ContextDocument`.
- **`sdk/tests/plugin.test.ts`** — the high-level `Plugin` façade
  enforces `permissions` and `tag_scopes` client-side, emits audit
  events on writes, and retries on version conflicts inside
  `withDocument`.
- **`plugin-github-sync/tests/sync.test.ts`** — the create / update /
  skip decision (based on comparing GitHub blob SHAs with local state)
  behaves correctly.

### End-to-end test

The "how to run" section above **is** the end-to-end test. If steps 1–5
produce draft documents in your Alignbase workspace and a re-run reports
everything as `skipped`, the SDK + plugin work correctly against the
live MCP server.

---

## Architecture

### The idea

Alignbase already has an MCP server and an OAuth flow that human agents
(Claude Code, Cursor, etc.) use to read and write context documents.
The plugin system reuses that same server — a plugin is just a
non-interactive OAuth client with a manifest, permissions, and an audit
trail.

The SDK's job is to make writing a well-behaved plugin easy. The
GitHub Sync plugin's job is to prove the SDK is enough to build a real
one.

### `packages/sdk` — layer by layer

Files are stacked from low-level to high-level. Most plugin authors
touch only the top layer.

```
plugin.ts          ← createPlugin() — the friendly façade
  ├── mcp-client.ts    ← JSON-RPC over HTTP to app.alignbase.ai/mcp
  ├── audit.ts         ← builds & sinks SPEC §5 audit events
  ├── auth.ts          ← where the bearer token comes from
  ├── errors.ts        ← typed error classes
  └── types.ts         ← ContextDocument, AuditEvent, etc.
```

**`types.ts`** — the wire types. Mirrors SPEC §3 (documents) and §5
(audit events). Nothing runs; it's just the shared vocabulary.

**`auth.ts`** — an `AuthProvider` interface with two implementations:
`EnvTokenAuth` (reads `ALIGNBASE_TOKEN` from `process.env`) and
`StaticTokenAuth` (whatever you pass in). Once Alignbase ships refresh
tokens (gap #3), a new `OAuthRefreshAuth` will slot in here without
changing anything else.

**`errors.ts`** — `McpTransportError` (network died),
`McpServerError` (JSON-RPC error response), `McpProtocolError`
(malformed response), `PermissionError` (SDK preflight refused).
Typed so callers can `catch` the specific kind they care about.

**`mcp-client.ts`** — the raw MCP client. Every call is a JSON-RPC
request with the bearer token attached. This is also where
`normalizeDocument` lives — the MCP server today returns four different
shapes for what should be the same object (see `ALIGNBASE-GAPS.md`
gap #7), and this function coerces them all into one canonical
`ContextDocument` so nothing above this layer has to care.

**`audit.ts`** — `AuditEventBuilder` constructs events per SPEC §5
(auto-fills `event_id`, `occurred_at`, `plugin`, `client_id`; requires
`reason` and `source` from the caller). `ConsoleAuditSink` writes them
as JSON to stderr. When Alignbase ships an audit ingestion endpoint
(gap #5), a `HttpAuditSink` will replace it.

**`plugin.ts`** — the façade. `createPlugin({...})` resolves the token
eagerly (so bad config fails at startup, not mid-write) and returns a
`Plugin` with:

- Read methods: `getCurrentContext`, `listDocuments`, `readDocument`.
- Write methods: `createDocument`, `editDocument`, `publishDocument` —
  each requires `{ reason, source }` at the **type level**, which is
  how SPEC §5's "every write must explain itself" becomes a
  compile-time guarantee rather than a runtime check.
- `withDocument(id, mutate, audit)` — the read-modify-write loop with
  optimistic concurrency. Reads `latest`, calls your `mutate` function
  for the new content, writes back with `expected_version`. Retries on
  version conflicts. Plugin authors get one line instead of
  reimplementing this loop.

Preflight: if you pass `permissions` and `tagScopes` to
`createPlugin`, the SDK refuses (locally, with a `PermissionError`) to
call actions or touch tags outside them. This is defense-in-depth — the
server is still the real gate, but users get a clean error before the
network call.

### `packages/plugin-github-sync` — one real consumer

```
plugin.json        ← manifest per SPEC §2
src/
  cli.ts           ← `run --repo owner/name --tag github` entrypoint
  github.ts        ← fetch README + /docs/*.md, return path/sha/content
  state.ts         ← ~/.alignbase/github-sync/state.json (path → last SHA)
  sync.ts          ← decide create / update / skip per file, call the SDK
  index.ts         ← programmatic export
```

The sync loop is small on purpose: `github.ts` gives you the current
state of the repo, `state.ts` gives you the last-synced state, `sync.ts`
diffs the two and asks the SDK to make the calls. The heavy lifting
(auth, transport, audit) is all in the SDK.

The plugin declares `tag_scopes: ["github"]` in its manifest and
respects the `--tag` CLI flag as the narrowed runtime scope. The SDK
enforces this locally; once tag-scoped grants ship on the server (gap
#2), the server will enforce it too.

### `scripts/get-token.ts` (at the repo root)

A dev helper that runs the OAuth 2.1 + PKCE flow against
`app.alignbase.ai` and prints the resulting bearer token. It only
exists because refresh tokens aren't a thing yet — once they are, the
plugin will refresh silently and this script becomes unnecessary.

---

## What was done

- Set up a pnpm workspace with strict TypeScript, Node ≥ 20, and shared
  `tsconfig.base.json`.
- Wrote `SPEC.md` — the plugin contract (manifest shape, MCP tools,
  auth flow, audit events, lifecycle).
- Built the SDK end-to-end: types, errors, auth, MCP client with shape
  normalization, audit event builder and sink, and the high-level
  `Plugin` façade with permission/tag preflight and optimistic
  read-modify-write.
- Built `github-sync` as a reference plugin that exercises the full
  SDK against the real Alignbase MCP server.
- Wrote unit tests for every SDK module and for the sync decision
  logic.
- Wrote `ALIGNBASE-GAPS.md` documenting the seven closed-source
  changes still needed on the Alignbase server side, each with an
  acceptance criterion.

Verified end-to-end against `app.alignbase.ai` using only APIs that
exist today — no backend changes required to run the plugin.
