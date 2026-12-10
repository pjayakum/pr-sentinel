import type { Octokit } from "@octokit/rest";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeExec, tempProject } from "./checks/test-helpers.js";
import type { Check } from "./checks/types.js";
import { parseDiff } from "./input/diff-parser.js";
import { LlmError, type LlmClient } from "./llm/client.js";
import { VALID_REVIEW } from "./llm/test-helpers.js";
import { changedPathsFrom, review, type Dependencies, type ReviewOptions } from "./pipeline.js";
import { added } from "./rules/test-helpers.js";

const DIFF = added("src/orders.ts", "app.get('/orders', async () => {", "  await fetch(PAYMENTS_URL);", "});");

function setup(diff = DIFF) {
  const dir = tempProject({});
  const diffFile = join(dir, "pr.diff");
  writeFileSync(diffFile, diff);
  const opts: ReviewOptions = {
    diffFile,
    base: "main",
    cwd: dir,
    llm: "anthropic",
    runChecks: true,
    auditLevel: "high",
    timeoutMs: 1000,
    testTimeoutMs: 1000,
    failOn: "error",
  };
  const prompts: string[] = [];
  const llmClient = (): LlmClient => ({
    provider: "anthropic",
    model: "claude-opus-5-5",
    complete: (_system, user) => {
      prompts.push(user);
      return Promise.resolve({ data: VALID_REVIEW, model: "claude-opus-5-5" });
    },
  });
  const passing: Check = {
    name: "Stub",
    run: () => Promise.resolve({ name: "Stub", status: "pass", summary: "ok", details: [], durationMs: 0 }),
  };
  const deps: Dependencies = {
    // git commands fail (not a repo), which the pipeline handles.
    exec: fakeExec({ exitCode: 128, stderr: "not a git repository" }).exec,
    octokit: () => {
      throw new Error("not used");
    },
    llmClient,
    checks: [passing],
  };
  return { opts, deps, prompts };
}

describe("review", () => {
  it("runs every stage and gathers the results into one report", async () => {
    const { opts, deps, prompts } = setup();
    const report = await review(opts, deps);

    expect(report.input).toMatchObject({ source: "local", title: expect.stringMatching(/^Diff from /) as string });
    expect(report.diffStats).toEqual({ files: 1, additions: 3, deletions: 0 });
    expect(report.checks).toEqual([expect.objectContaining({ name: "Stub", status: "pass" })]);
    expect(report.rules.findings.map((f) => f.ruleId)).toContain("http-timeout");
    expect(report.llm).toMatchObject({ status: "ok", review: VALID_REVIEW });
    expect(report.notes).toEqual([expect.stringMatching(/may not match the diff file/)]);
    // The LLM sees the rule findings and check results as context.
    expect(prompts[0]).toContain("http-timeout at src/orders.ts:2");
    expect(prompts[0]).toContain("- Stub: pass. ok");
  });

  it("skips checks and the LLM when asked to", async () => {
    const { opts, deps } = setup();
    const report = await review({ ...opts, runChecks: false, llm: "none" }, deps);
    expect(report.checks).toBe("disabled");
    expect(report.llm).toEqual({ status: "skipped", reason: "disabled with `--llm none`." });
  });

  it("still produces a report when the LLM can't be set up", async () => {
    const { opts, deps } = setup();
    const report = await review(opts, {
      ...deps,
      llmClient: () => {
        throw new LlmError("auth", "OPENAI_API_KEY is missing.");
      },
    });
    expect(report.llm).toMatchObject({ status: "error", kind: "auth" });
    expect(report.rules.findings.length).toBeGreaterThan(0);
  });

  it("rejects input that isn't a git diff, and conflicting inputs", async () => {
    const { opts, deps } = setup("this is not a diff");
    await expect(review(opts, deps)).rejects.toThrow(/isn't a git-style diff/);
    await expect(review({ ...opts, prUrl: "https://github.com/a/b/pull/1" }, deps)).rejects.toThrow(/not both/);
  });

  it("notes when checks ran against a different commit than the PR's head", async () => {
    const { opts, deps } = setup();
    const head = "a".repeat(40);
    const fakeOctokit = {
      rest: {
        pulls: {
          get: (args: { mediaType?: unknown }) =>
            Promise.resolve({
              data: args.mediaType ? DIFF : { title: "Add orders", body: null, html_url: "https://github.com/a/b/pull/1", head: { sha: head } },
            }),
        },
      },
    } as unknown as Octokit;
    // git rev-parse answers with a different local commit.
    const exec = fakeExec({ exitCode: 0, stdout: "b".repeat(40) + "\n" }).exec;
    const prOpts: ReviewOptions = { ...opts, prUrl: "https://github.com/a/b/pull/1" };
    delete prOpts.diffFile;
    const report = await review(prOpts, { ...deps, exec, octokit: () => fakeOctokit });
    expect(report.input).toMatchObject({ source: "github", title: "Add orders", headSha: head });
    expect(report.notes).toEqual([expect.stringMatching(/local commit bbbbbbb, but the PR's head is aaaaaaa/)]);
  });
});

describe("changedPathsFrom", () => {
  it("re-expresses repo-relative paths relative to a subdirectory, dropping files outside it and deleted files", () => {
    const files = parseDiff(
      added("packages/api/src/a.ts", "x") +
        added("packages/web/b.ts", "y") +
        ["diff --git a/packages/api/old.ts b/packages/api/old.ts", "deleted file mode 100644", "--- a/packages/api/old.ts", "+++ /dev/null", "@@ -1 +0,0 @@", "-z", ""].join("\n"),
    );
    expect(changedPathsFrom(files, "/repo", "/repo/packages/api")).toEqual(["src/a.ts"]);
    expect(changedPathsFrom(files, "/repo", "/repo")).toEqual(["packages/api/src/a.ts", "packages/web/b.ts"]);
  });
});
