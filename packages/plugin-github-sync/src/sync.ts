/**
 * Sync logic — for each fetched file, decide: create, edit, or skip.
 *
 * This is the part with actual behavior worth testing. Kept pure (no
 * I/O) so the diff decisions can be unit-tested without mocks.
 */

import type { ContextDocument, Plugin } from "@alignbase/sdk";

import type { FetchedFile, RepoRef } from "./github.js";
import { stateKey, type SyncState } from "./state.js";

export type SyncDecision =
  | { kind: "create"; file: FetchedFile }
  | { kind: "edit"; file: FetchedFile; existing: ContextDocument }
  | { kind: "skip"; file: FetchedFile; reason: "unchanged" };

export type SyncSummary = {
  created: number;
  edited: number;
  skipped: number;
};

/**
 * Decide what to do with each fetched file, given the existing docs in
 * Alignbase under the target tag and the local sync state.
 *
 * - If state says we synced this SHA before → skip.
 * - If a doc with the same title exists → edit (replace content).
 * - Otherwise → create.
 */
export function planSync(
  repo: RepoRef,
  files: FetchedFile[],
  existing: ContextDocument[],
  state: SyncState,
): SyncDecision[] {
  const byTitle = new Map(existing.map((d) => [d.title, d]));
  return files.map((file): SyncDecision => {
    const title = docTitleFor(repo, file.path);
    const lastSynced = state.files[stateKey(repo.full, file.path)];
    if (lastSynced === file.sha) {
      return { kind: "skip", file, reason: "unchanged" };
    }
    const match = byTitle.get(title);
    if (match) {
      return { kind: "edit", file, existing: match };
    }
    return { kind: "create", file };
  });
}

/** Document title format. Stable so we can match across runs. */
export function docTitleFor(repo: RepoRef, path: string): string {
  return `${repo.full}: ${path}`;
}

/**
 * Apply the planned decisions via the SDK. Mutates `state` in place so
 * the caller can persist it after.
 */
export async function applySync(
  plugin: Plugin,
  repo: RepoRef,
  tag: string,
  headSha: string,
  decisions: SyncDecision[],
  state: SyncState,
): Promise<SyncSummary> {
  const summary: SyncSummary = { created: 0, edited: 0, skipped: 0 };

  for (const decision of decisions) {
    const key = stateKey(repo.full, decision.file.path);
    const audit = {
      reason: `Synced from ${repo.full}@${headSha.slice(0, 7)}: ${decision.file.path}`,
      source: { kind: "github" as const, ref: `${repo.full}@${headSha}` },
    };

    if (decision.kind === "skip") {
      summary.skipped++;
      console.log(`  ${decision.file.path}  unchanged (skipped)`);
      continue;
    }

    if (decision.kind === "create") {
      const created = await plugin.createDocument({
        title: docTitleFor(repo, decision.file.path),
        content: decision.file.content,
        tags: [tag],
        ...audit,
      });
      state.files[key] = decision.file.sha;
      summary.created++;
      console.log(`  ${decision.file.path}  created (${created.id.slice(0, 8)})`);
      continue;
    }

    // edit
    const updated = await plugin.withDocument(
      decision.existing.id,
      () => decision.file.content,
      audit,
    );
    state.files[key] = decision.file.sha;
    summary.edited++;
    console.log(
      `  ${decision.file.path}  updated (v${updated.latest_version})`,
    );
  }

  return summary;
}
