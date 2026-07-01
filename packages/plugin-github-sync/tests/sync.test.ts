import { describe, expect, it } from "vitest";

import type { FetchedFile, RepoRef } from "../src/github.js";
import { docTitleFor, planSync } from "../src/sync.js";
import type { SyncState } from "../src/state.js";

const repo: RepoRef = {
  full: "Sunpeak-AI/alignbase-platform",
  owner: "Sunpeak-AI",
  name: "alignbase-platform",
};

const file = (path: string, sha: string, content = "x"): FetchedFile => ({
  path,
  sha,
  content,
});

function emptyState(): SyncState {
  return { files: {} };
}

describe("planSync", () => {
  it("creates a doc when none exists for the title", () => {
    const decisions = planSync(repo, [file("README.md", "sha1")], [], emptyState());
    expect(decisions).toHaveLength(1);
    expect(decisions[0]!.kind).toBe("create");
  });

  it("edits an existing doc with the same title", () => {
    const title = docTitleFor(repo, "README.md");
    const existing = [
      {
        id: "doc-1",
        title,
        tags: ["github"],
        content: "old",
        current_version: 1,
        latest_version: 1,
        published_version: null,
        publication_status: "draft" as const,
        has_unpublished_changes: false,
        status: "live" as const,
        expires_at: null,
        review_by: null,
        can_read: true,
        can_edit: true,
        can_publish: false,
        created_at: "",
        updated_at: "",
      },
    ];
    const decisions = planSync(repo, [file("README.md", "sha-new")], existing, emptyState());
    expect(decisions[0]!.kind).toBe("edit");
    if (decisions[0]!.kind === "edit") {
      expect(decisions[0]!.existing.id).toBe("doc-1");
    }
  });

  it("skips when state shows the same blob SHA was synced before", () => {
    const state: SyncState = {
      files: { [`${repo.full}#README.md`]: "sha1" },
    };
    const decisions = planSync(repo, [file("README.md", "sha1")], [], state);
    expect(decisions[0]!.kind).toBe("skip");
  });

  it("does not skip when the blob SHA has changed", () => {
    const state: SyncState = {
      files: { [`${repo.full}#README.md`]: "sha-old" },
    };
    const decisions = planSync(repo, [file("README.md", "sha-new")], [], state);
    expect(decisions[0]!.kind).toBe("create");
  });
});
