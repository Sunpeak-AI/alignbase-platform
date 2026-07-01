# @alignbase/plugin-github-sync

Drafts a GitHub repo's `README` and `/docs/*.md` files into Alignbase as
draft context documents. Re-runs are incremental — files whose blob SHA
hasn't changed are skipped.

## v0.1 scope

- Reads top-level `README*` and every `*.md` under `/docs`.
- Writes one draft document per file, titled `<repo>: <path>`.
- Drafts only — does not publish. A human must approve publication.
- Manual trigger only. No webhook, no schedule.
- Auth to GitHub: Personal Access Token via env (dev path). A GitHub App
  install is the production path; deferred to v1.0.

## Install

From this monorepo:

```bash
pnpm install
pnpm --filter @alignbase/plugin-github-sync run build
```

## Run

```bash
export GITHUB_TOKEN=ghp_xxx
export ALIGNBASE_TOKEN=<paste-from-dashboard>
export ALIGNBASE_CLIENT_ID=ab_client_xxx

node packages/plugin-github-sync/dist/cli.js run \
  --repo Sunpeak-AI/alignbase-platform \
  --tag github
```

Expected output:

```
Fetching github.com/Sunpeak-AI/alignbase-platform…
  HEAD abc1234, 4 markdown files
  README.md         created (a1b2c3d4)
  docs/intro.md     created (e5f6g7h8)
  docs/api.md       unchanged (skipped)
  docs/contributing.md  updated (v2)
Synced 4 files. 2 created, 1 updated, 1 skipped.
```

Each created/edited document carries an audit event reading:

```
reason: "Synced from <repo>@<short-sha>: <path>"
source: { kind: "github", ref: "<repo>@<full-sha>" }
```

## Where state lives

`~/.alignbase/github-sync/state.json`. Maps `repo#path` to the last-synced
GitHub blob SHA. Delete to force a full re-sync.

## How to get the tokens

### GITHUB_TOKEN

github.com → Settings → Developer settings → Personal access tokens →
Fine-grained tokens. Grant **Contents: Read-only** on the target repo.

### ALIGNBASE_TOKEN and ALIGNBASE_CLIENT_ID

In the Alignbase dashboard, Connect Agent → pick "Other" → copy the
issued `ab_client_...` ID (that's `ALIGNBASE_CLIENT_ID`). Authorize the
client through the in-browser OAuth flow, then extract the bearer token
from the client your browser used (e.g. Claude Code's local storage if
you connected through it). This is the v0.1 workaround — see the
ALIGNBASE-GAPS.md in the repo root for the proper plugin-install path
that Alignbase needs to ship.

## Permissions

This plugin declares:

- `permissions`: `create_context`, `edit_context`
- `tag_scopes`: `["github"]` (narrowed at runtime via `--tag`)

The SDK refuses, client-side, any write that targets a tag outside
`--tag`. The server enforces this independently.
