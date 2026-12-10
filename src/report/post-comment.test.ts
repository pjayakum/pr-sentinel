import type { Octokit } from "@octokit/rest";
import { describe, expect, it } from "vitest";
import { MARKER } from "./markdown.js";
import { fitComment, upsertComment } from "./post-comment.js";

const ref = { owner: "acme", repo: "api", number: 7 };

/** Just the parts of Octokit upsertComment uses, recording what it was asked to do. */
function fakeOctokit(existing: { id: number; body: string }[]) {
  const calls: { method: string; args: Record<string, unknown> }[] = [];
  const octokit = {
    paginate: (_method: unknown, args: Record<string, unknown>) => {
      calls.push({ method: "list", args });
      return Promise.resolve(existing);
    },
    rest: {
      issues: {
        listComments: () => undefined,
        createComment: (args: Record<string, unknown>) => {
          calls.push({ method: "create", args });
          return Promise.resolve({ data: { html_url: "https://github.com/acme/api/pull/7#issuecomment-new" } });
        },
        updateComment: (args: Record<string, unknown>) => {
          calls.push({ method: "update", args });
          return Promise.resolve({ data: { html_url: `https://github.com/acme/api/pull/7#issuecomment-${String(args.comment_id)}` } });
        },
      },
    },
  };
  return { octokit: octokit as unknown as Octokit, calls };
}

describe("upsertComment", () => {
  it("creates a comment when the PR has no earlier report", async () => {
    const { octokit, calls } = fakeOctokit([{ id: 1, body: "LGTM" }]);
    const result = await upsertComment(octokit, ref, `${MARKER}\nreport`);
    expect(result.action).toBe("created");
    expect(calls.map((c) => c.method)).toEqual(["list", "create"]);
    expect(calls[1]!.args).toMatchObject({ owner: "acme", repo: "api", issue_number: 7, body: `${MARKER}\nreport` });
  });

  it("updates its own earlier comment, not one that merely quotes it", async () => {
    const { octokit, calls } = fakeOctokit([
      { id: 1, body: `> ${MARKER}\n> quoted by a reviewer` },
      { id: 2, body: `${MARKER}\nold report` },
    ]);
    const result = await upsertComment(octokit, ref, `${MARKER}\nnew report`);
    expect(result).toEqual({ action: "updated", url: "https://github.com/acme/api/pull/7#issuecomment-2" });
    expect(calls[1]).toMatchObject({ method: "update", args: { comment_id: 2 } });
  });
});

describe("fitComment", () => {
  it("leaves short reports alone and truncates long ones with a note", () => {
    expect(fitComment("short")).toBe("short");
    const long = fitComment("x".repeat(70_000));
    expect(long.length).toBeLessThanOrEqual(65_000);
    expect(long).toMatch(/Report truncated to fit GitHub's comment size limit/);
  });
});
