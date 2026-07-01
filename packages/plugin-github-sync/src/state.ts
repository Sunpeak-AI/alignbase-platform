/**
 * Local state — what was synced last time. Lets re-runs skip unchanged
 * files without round-tripping to Alignbase to read each doc.
 *
 * Lives at ~/.alignbase/github-sync/state.json. Schema is intentionally
 * small: keyed by `${repo}#${path}`, value is the GitHub blob SHA we
 * last synced. If the SHA matches, the file is unchanged → skip.
 *
 * SPEC §1: plugins store their own state, not in Alignbase context.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const STATE_PATH = join(homedir(), ".alignbase", "github-sync", "state.json");

export type SyncState = {
  /** Map of `${repo}#${path}` → last-synced GitHub blob SHA. */
  files: Record<string, string>;
};

export async function loadState(): Promise<SyncState> {
  try {
    const raw = await readFile(STATE_PATH, "utf8");
    return JSON.parse(raw) as SyncState;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { files: {} };
    }
    throw err;
  }
}

export async function saveState(state: SyncState): Promise<void> {
  await mkdir(dirname(STATE_PATH), { recursive: true });
  await writeFile(STATE_PATH, JSON.stringify(state, null, 2), "utf8");
}

export function stateKey(repo: string, path: string): string {
  return `${repo}#${path}`;
}
