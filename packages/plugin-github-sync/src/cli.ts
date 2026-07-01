#!/usr/bin/env node
/**
 * CLI entry — `github-sync run --repo owner/name --tag mytag`.
 *
 * Reads:
 *   GITHUB_TOKEN          GitHub PAT with repo:read
 *   ALIGNBASE_TOKEN       Alignbase OAuth access token (paste from dashboard)
 *   ALIGNBASE_CLIENT_ID   OAuth client ID issued for this plugin install
 */

import { run } from "./index.js";

type Args = { command: string; flags: Record<string, string> };

function parseArgs(argv: string[]): Args {
  const [command = "help", ...rest] = argv;
  const flags: Record<string, string> = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = rest[i + 1];
    if (next === undefined || next.startsWith("--")) {
      flags[key] = "true";
    } else {
      flags[key] = next;
      i++;
    }
  }
  return { command, flags };
}

function printHelp(): void {
  console.log(
    [
      "Usage: github-sync run --repo <owner/name> --tag <alignbase-tag>",
      "",
      "Env vars:",
      "  GITHUB_TOKEN          GitHub PAT (Contents: read on the target repo)",
      "  ALIGNBASE_TOKEN       Alignbase OAuth access token",
      "  ALIGNBASE_CLIENT_ID   OAuth client ID for this plugin install",
      "",
      "Examples:",
      "  github-sync run --repo Sunpeak-AI/alignbase-platform --tag github",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const { command, flags } = parseArgs(process.argv.slice(2));

  if (command === "help" || command === "--help" || command === "-h") {
    printHelp();
    return;
  }

  if (command !== "run") {
    console.error(`Unknown command: ${command}`);
    printHelp();
    process.exit(2);
  }

  const repo = flags["repo"];
  const tag = flags["tag"];
  const clientId = process.env["ALIGNBASE_CLIENT_ID"];

  if (!repo || !tag) {
    console.error("Missing required flags: --repo, --tag");
    printHelp();
    process.exit(2);
  }
  if (!clientId) {
    console.error("ALIGNBASE_CLIENT_ID env var is not set.");
    process.exit(2);
  }

  await run({ repo, tag, clientId });
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
