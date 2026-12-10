import { Octokit } from "@octokit/rest";
import { InputError, type ReviewInput } from "./types.js";

export interface PrRef {
  owner: string;
  repo: string;
  number: number;
}

/** Per GitHub API call. Octokit sets no timeout of its own. */
export const GITHUB_TIMEOUT_MS = 30_000;

const PR_URL = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:[/?#].*)?$/;

/** "https://github.com/acme/api/pull/42" (optionally with /files etc.) -> { acme, api, 42 }. */
export function parsePrUrl(url: string): PrRef {
  const m = PR_URL.exec(url.trim());
  if (!m) throw new InputError(`Not a GitHub pull request URL: ${url} (expected https://github.com/<owner>/<repo>/pull/<number>)`);
  return { owner: m[1]!, repo: m[2]!, number: Number(m[3]) };
}

/**
 * GITHUB_TOKEN is optional for public repositories, but without it GitHub allows only
 * 60 requests an hour, and posting comments is impossible.
 */
export function createOctokit(token = process.env.GITHUB_TOKEN): Octokit {
  return new Octokit({
    ...(token && { auth: token }),
    userAgent: "pr-sentinel",
    // Octokit logs every failed request itself; we turn failures into our own messages
    // (describeGitHubError), so its error lines would only duplicate them. Warnings stay.
    log: { debug: () => {}, info: () => {}, warn: console.warn, error: () => {} },
  });
}

export async function fetchPullRequest(octokit: Octokit, ref: PrRef): Promise<ReviewInput> {
  const params = { owner: ref.owner, repo: ref.repo, pull_number: ref.number };
  try {
    const { data: pr } = await octokit.rest.pulls.get({ ...params, request: { signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS) } });
    // The same endpoint returns the diff as text when asked for the "diff" media type.
    // Octokit types the response as the JSON object regardless, hence the cast.
    const { data: diff } = await octokit.rest.pulls.get({
      ...params,
      mediaType: { format: "diff" },
      request: { signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS) },
    });
    return {
      source: "github",
      title: pr.title,
      body: pr.body ?? "",
      diffText: diff as unknown as string,
      url: pr.html_url,
      headSha: pr.head.sha,
    };
  } catch (err) {
    throw new InputError(describeGitHubError(err, ref), { cause: err });
  }
}

/** Turns an Octokit failure into something a person can act on. */
export function describeGitHubError(err: unknown, ref: PrRef): string {
  const pr = `${ref.owner}/${ref.repo}#${ref.number}`;
  // `"status" in err` already narrows err to an object with a status property.
  const status = typeof err === "object" && err !== null && "status" in err ? err.status : undefined;
  if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
    return `GitHub didn't answer within ${GITHUB_TIMEOUT_MS / 1000}s while fetching ${pr}.`;
  }
  switch (status) {
    case 401:
      return "GitHub rejected GITHUB_TOKEN (expired or invalid).";
    case 403:
      return `GitHub refused access to ${pr}: rate limit reached, or the token lacks permission. Setting GITHUB_TOKEN raises the limit.`;
    case 404:
      return `Pull request ${pr} not found. For a private repository, set GITHUB_TOKEN to a token that can read it.`;
    case 406:
      return `GitHub won't produce a diff for ${pr}: it exceeds the API's diff size limit. Review it locally with --base instead.`;
    default:
      return `Couldn't fetch ${pr} from GitHub: ${err instanceof Error ? err.message : String(err)}`;
  }
}
