import { z } from "zod";

import { base64, fromBase64, IntegrationError, requestJson, type HttpOptions } from "./http";

/**
 * GitHub client (ZION-082, ZION-083): REST API at the fixed host api.github.com with a
 * fine-grained token (Contents read/write, Pull requests write, Issues write). Zion creates
 * branches and draft pull requests only; it never merges or pushes to an existing branch (D-047).
 */
export const GITHUB_API = "https://api.github.com";
export const GITHUB_API_VERSION = "2022-11-28";

export const githubConfigSchema = z.object({
  owner: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{1,39}$/, "Use the account or organisation name."),
  repo: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._-]{1,100}$/, "Use the repository name."),
  /** Only issues with this label become tickets (optional). */
  issueLabel: z.string().trim().max(100).optional(),
});
export type GitHubConfig = z.infer<typeof githubConfigSchema>;

export const githubCredentialSchema = z.object({ token: z.string().trim().min(20).max(500) });

/** Repository paths Zion may change: relative, no traversal, never CI workflows. */
export function checkRepositoryPath(path: string): string {
  const clean = path.trim().replace(/^\.\//, "");
  if (
    !clean ||
    clean.length > 500 ||
    clean.startsWith("/") ||
    clean.split("/").some((s) => s === ".." || s === "" || s === ".") ||
    /[\\\0]/.test(clean)
  ) {
    throw new IntegrationError(`"${path}" is not a valid repository path.`);
  }
  if (clean.toLowerCase().startsWith(".github/workflows/")) {
    throw new IntegrationError("Zion does not change CI workflow files.");
  }
  return clean;
}

const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

/**
 * Applies a proposed change: the original snippet must occur exactly once (line endings are
 * matched to the file). An empty original snippet creates a new file only.
 */
export function applyChange(file: string | null, original: string, proposed: string): string {
  if (!original) {
    if (file !== null) {
      throw new IntegrationError(
        "The file already exists; the proposal needs the original code it replaces.",
      );
    }
    return proposed;
  }
  if (file === null) throw new IntegrationError("The file does not exist in the repository.");
  const crlf = file.includes("\r\n");
  const from = crlf ? original.replace(/\r?\n/g, "\r\n") : original.replace(/\r\n/g, "\n");
  const to = crlf ? proposed.replace(/\r?\n/g, "\r\n") : proposed.replace(/\r\n/g, "\n");
  const first = file.indexOf(from);
  if (first === -1) {
    throw new IntegrationError("The original code no longer matches the file. Edit the proposal.");
  }
  if (file.indexOf(from, first + 1) !== -1) {
    throw new IntegrationError("The original code appears more than once. Make it more specific.");
  }
  return file.slice(0, first) + to + file.slice(first + from.length);
}

export class GitHubClient {
  constructor(
    private readonly config: GitHubConfig,
    private readonly token: string,
    private readonly http: HttpOptions = {},
  ) {}

  private repoPath(suffix = "") {
    return `/repos/${encodeURIComponent(this.config.owner)}/${encodeURIComponent(this.config.repo)}${suffix}`;
  }

  private async call<T>(method: string, path: string, payload?: unknown) {
    const write = method !== "GET";
    const { status, body } = await requestJson<T & { message?: string }>(
      `${GITHUB_API}${path}`,
      {
        method,
        write,
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${this.token}`,
          "x-github-api-version": GITHUB_API_VERSION,
          "user-agent": "zion-operations-platform",
          ...(payload === undefined ? {} : { "content-type": "application/json" }),
        },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      },
      this.http,
      "GitHub",
    );
    return { status, body };
  }

  private fail(status: number, what: string): never {
    const hint =
      status === 401
        ? "the token is invalid or expired"
        : status === 403 || status === 404
          ? "the token cannot reach this repository or lacks a permission"
          : `HTTP ${status}`;
    throw new IntegrationError(`GitHub could not ${what} (${hint}).`, status);
  }

  async repository() {
    const { status, body } = await this.call<{ default_branch?: string; full_name?: string }>(
      "GET",
      this.repoPath(),
    );
    if (status !== 200 || !body?.default_branch) this.fail(status, "read the repository");
    return { defaultBranch: body.default_branch, fullName: body.full_name ?? "" };
  }

  /** File text at a ref, or null when it does not exist. Files over 1 MB are refused. */
  async getFile(path: string, ref?: string) {
    const query = ref ? `?ref=${encodeURIComponent(ref)}` : "";
    const { status, body } = await this.call<{
      type?: string;
      encoding?: string;
      content?: string;
      sha?: string;
      size?: number;
    }>("GET", this.repoPath(`/contents/${encodePath(checkRepositoryPath(path))}${query}`));
    if (status === 404) return null;
    if (status !== 200 || !body) this.fail(status, `read ${path}`);
    if (body.type !== "file" || body.encoding !== "base64" || body.content === undefined) {
      throw new IntegrationError(
        `${path} is not a text file Zion can read (files must be under 1 MB).`,
      );
    }
    return { text: fromBase64(body.content), sha: body.sha ?? "" };
  }

  async branchSha(branch: string) {
    const { status, body } = await this.call<{ object?: { sha?: string } }>(
      "GET",
      this.repoPath(`/git/ref/heads/${encodePath(branch)}`),
    );
    if (status === 404) return null;
    if (status !== 200 || !body?.object?.sha) this.fail(status, `read branch ${branch}`);
    return body.object.sha;
  }

  async createBranch(branch: string, sha: string) {
    const { status } = await this.call("POST", this.repoPath("/git/refs"), {
      ref: `refs/heads/${branch}`,
      sha,
    });
    if (status !== 201) this.fail(status, `create branch ${branch}`);
  }

  async putFile(input: {
    path: string;
    text: string;
    message: string;
    branch: string;
    sha?: string;
  }) {
    const { status } = await this.call(
      "PUT",
      this.repoPath(`/contents/${encodePath(input.path)}`),
      {
        message: input.message,
        content: base64(input.text),
        branch: input.branch,
        ...(input.sha ? { sha: input.sha } : {}),
      },
    );
    if (status !== 200 && status !== 201) this.fail(status, `commit ${input.path}`);
  }

  async findPullRequest(branch: string) {
    const head = encodeURIComponent(`${this.config.owner}:${branch}`);
    const { status, body } = await this.call<{ html_url?: string; number?: number }[]>(
      "GET",
      this.repoPath(`/pulls?head=${head}&state=all`),
    );
    if (status !== 200 || !Array.isArray(body)) this.fail(status, "list pull requests");
    const pr = body[0];
    return pr?.html_url && pr.number ? { url: pr.html_url, number: pr.number } : null;
  }

  async createDraftPullRequest(input: { title: string; head: string; base: string; body: string }) {
    const { status, body } = await this.call<{ html_url?: string; number?: number }>(
      "POST",
      this.repoPath("/pulls"),
      { ...input, draft: true },
    );
    if (status !== 201 || !body?.html_url || !body.number)
      this.fail(status, "open the draft pull request");
    return { url: body.html_url, number: body.number };
  }

  /** Comments carrying `marker` (an HTML comment) let a retry find a reply that was already posted. */
  async findIssueComment(issueNumber: string, marker: string) {
    const { status, body } = await this.call<{ id?: number; body?: string }[]>(
      "GET",
      this.repoPath(`/issues/${encodeURIComponent(issueNumber)}/comments?per_page=100`),
    );
    if (status !== 200 || !Array.isArray(body)) this.fail(status, "read the issue's comments");
    const found = body.find((c) => c.body?.includes(marker));
    return found?.id ? String(found.id) : null;
  }

  async commentOnIssue(issueNumber: string, text: string) {
    const { status, body } = await this.call<{ id?: number }>(
      "POST",
      this.repoPath(`/issues/${encodeURIComponent(issueNumber)}/comments`),
      { body: text },
    );
    if (status !== 201) this.fail(status, "comment on the issue");
    return { externalId: body?.id ? String(body.id) : null };
  }
}
