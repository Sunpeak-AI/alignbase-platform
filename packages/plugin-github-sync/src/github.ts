/**
 * GitHub REST API client — fetches README and /docs markdown.
 *
 * Auth: a personal access token via env (GITHUB_TOKEN). v0.1 dev path.
 * A real production GitHub App is the v1.0 plan (see README).
 *
 * Uses built-in fetch. No Octokit dep — we use ~3 endpoints, not the
 * whole API surface.
 */

const GITHUB_API = "https://api.github.com";

export type RepoRef = {
  /** "owner/name" */
  full: string;
  owner: string;
  name: string;
};

export type FetchedFile = {
  /** Path relative to repo root, e.g. "README.md" or "docs/intro.md". */
  path: string;
  /** UTF-8 file content. */
  content: string;
  /** Blob SHA (GitHub's content hash). */
  sha: string;
};

export type FetchResult = {
  /** Commit SHA of the repo's default branch at fetch time. */
  headSha: string;
  files: FetchedFile[];
};

export function parseRepo(full: string): RepoRef {
  const match = full.match(/^([^/]+)\/([^/]+)$/);
  if (!match) {
    throw new Error(`Invalid --repo: "${full}". Expected "owner/name".`);
  }
  return { full, owner: match[1]!, name: match[2]! };
}

export class GitHubClient {
  constructor(
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private headers(): Record<string, string> {
    return {
      authorization: `Bearer ${this.token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "alignbase-github-sync/0.1.0",
    };
  }

  private async json<T>(url: string): Promise<T> {
    const res = await this.fetchImpl(url, { headers: this.headers() });
    if (!res.ok) {
      throw new Error(`GitHub ${res.status} on ${url}: ${await res.text()}`);
    }
    return (await res.json()) as T;
  }

  /** Resolve the repo's default branch HEAD commit SHA. */
  async getHeadSha(repo: RepoRef): Promise<string> {
    const data = await this.json<{ default_branch: string }>(
      `${GITHUB_API}/repos/${repo.full}`,
    );
    const branch = await this.json<{ commit: { sha: string } }>(
      `${GITHUB_API}/repos/${repo.full}/branches/${data.default_branch}`,
    );
    return branch.commit.sha;
  }

  /**
   * List all paths in the repo tree at a given commit. Recursive: true
   * gives every blob in one call (truncated past 100k entries — fine for
   * docs use cases).
   */
  async listTree(
    repo: RepoRef,
    sha: string,
  ): Promise<Array<{ path: string; type: string; sha: string }>> {
    const data = await this.json<{
      tree: Array<{ path: string; type: string; sha: string }>;
      truncated: boolean;
    }>(`${GITHUB_API}/repos/${repo.full}/git/trees/${sha}?recursive=1`);
    if (data.truncated) {
      console.warn(
        "[github-sync] repo tree was truncated; some files may be skipped.",
      );
    }
    return data.tree;
  }

  /** Fetch a single file's content as UTF-8. */
  async getBlob(repo: RepoRef, sha: string): Promise<string> {
    const data = await this.json<{ content: string; encoding: string }>(
      `${GITHUB_API}/repos/${repo.full}/git/blobs/${sha}`,
    );
    if (data.encoding !== "base64") {
      throw new Error(`Unexpected blob encoding: ${data.encoding}`);
    }
    return Buffer.from(data.content, "base64").toString("utf8");
  }

  /**
   * Fetch README (any case/extension) + every `*.md` under `/docs`.
   * Returns the files plus the HEAD SHA they were fetched at.
   */
  async fetchSyncTargets(repo: RepoRef): Promise<FetchResult> {
    const headSha = await this.getHeadSha(repo);
    const tree = await this.listTree(repo, headSha);

    const wanted = tree.filter(
      (entry) =>
        entry.type === "blob" &&
        (isTopLevelReadme(entry.path) || isDocsMarkdown(entry.path)),
    );

    const files: FetchedFile[] = [];
    for (const entry of wanted) {
      const content = await this.getBlob(repo, entry.sha);
      files.push({ path: entry.path, content, sha: entry.sha });
    }

    return { headSha, files };
  }
}

function isTopLevelReadme(path: string): boolean {
  if (path.includes("/")) return false;
  return /^readme(\.\w+)?$/i.test(path);
}

function isDocsMarkdown(path: string): boolean {
  return /^docs\/.*\.md$/i.test(path);
}
