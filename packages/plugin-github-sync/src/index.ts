/**
 * Programmatic entry — `run({ repo, tag })` for callers who want to
 * embed the sync instead of running the CLI.
 */

import { createPlugin, EnvTokenAuth } from "@alignbase/sdk";

import { GitHubClient, parseRepo } from "./github.js";
import { loadState, saveState } from "./state.js";
import { applySync, planSync, type SyncSummary } from "./sync.js";

export type RunOptions = {
  /** "owner/name" */
  repo: string;
  /** Alignbase tag to write into. */
  tag: string;
  /** OAuth client ID for this plugin install (ab_client_...). */
  clientId: string;
  /** Override env var names if needed. */
  githubTokenEnv?: string;
  alignbaseTokenEnv?: string;
};

export async function run(opts: RunOptions): Promise<SyncSummary> {
  const repo = parseRepo(opts.repo);

  const githubToken = process.env[opts.githubTokenEnv ?? "GITHUB_TOKEN"];
  if (!githubToken) {
    throw new Error(
      `${opts.githubTokenEnv ?? "GITHUB_TOKEN"} is not set. ` +
        `Create a PAT with repo:read scope and export it.`,
    );
  }

  const plugin = await createPlugin({
    name: "github-sync",
    version: "0.1.0",
    clientId: opts.clientId,
    auth: new EnvTokenAuth(opts.alignbaseTokenEnv ?? "ALIGNBASE_TOKEN"),
    permissions: ["create_context", "edit_context"],
    tagScopes: [opts.tag],
  });

  const github = new GitHubClient(githubToken);

  console.log(`Fetching github.com/${repo.full}…`);
  const { headSha, files } = await github.fetchSyncTargets(repo);
  console.log(`  HEAD ${headSha.slice(0, 7)}, ${files.length} markdown files`);

  const existing = await plugin.listDocuments();
  const inTag = existing.filter((d) => d.tags.includes(opts.tag));

  const state = await loadState();
  const decisions = planSync(repo, files, inTag, state);

  const summary = await applySync(
    plugin,
    repo,
    opts.tag,
    headSha,
    decisions,
    state,
  );

  await saveState(state);

  console.log(
    `Synced ${files.length} files. ${summary.created} created, ` +
      `${summary.edited} updated, ${summary.skipped} skipped.`,
  );
  return summary;
}
