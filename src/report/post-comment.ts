import type { Octokit } from "@octokit/rest";
import { GITHUB_TIMEOUT_MS, type PrRef } from "../input/github.js";
import { MARKER } from "./markdown.js";

/** GitHub rejects comment bodies longer than 65,536 characters. */
const MAX_COMMENT_CHARS = 65_000;

/**
 * Posts the report as a PR comment, or updates the one an earlier run posted, so the PR
 * carries one current report rather than a new comment per push.
 */
export async function upsertComment(octokit: Octokit, ref: PrRef, body: string): Promise<{ action: "created" | "updated"; url: string }> {
  const target = { owner: ref.owner, repo: ref.repo, issue_number: ref.number };
  const request = { signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS) };
  const text = fitComment(body);

  // PR comments live on the PR's "issue" in GitHub's API.
  const comments = await octokit.paginate(octokit.rest.issues.listComments, { ...target, per_page: 100, request });
  // startsWith, not includes: a person quoting an old report in their comment must not be edited.
  const existing = comments.find((c) => c.body?.startsWith(MARKER));

  if (existing) {
    const { data } = await octokit.rest.issues.updateComment({ owner: ref.owner, repo: ref.repo, comment_id: existing.id, body: text, request });
    return { action: "updated", url: data.html_url };
  }
  const { data } = await octokit.rest.issues.createComment({ ...target, body: text, request });
  return { action: "created", url: data.html_url };
}

export function fitComment(body: string): string {
  if (body.length <= MAX_COMMENT_CHARS) return body;
  const note = "\n\n> ⚠️ Report truncated to fit GitHub's comment size limit. The full report is in the job log.";
  return body.slice(0, MAX_COMMENT_CHARS - note.length) + note;
}
