#!/usr/bin/env node
import { Command, InvalidArgumentError, Option } from "commander";
import { appendFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { runCommand } from "./checks/run-command.js";
import { createOctokit, parsePrUrl } from "./input/github.js";
import { InputError } from "./input/types.js";
import { createLlmClient, DEFAULT_MODELS } from "./llm/index.js";
import { review, type ReviewOptions } from "./pipeline.js";
import { renderMarkdown } from "./report/markdown.js";
import { upsertComment } from "./report/post-comment.js";
import { blockingReasons } from "./report/verdict.js";

/** Exit codes: 0 nothing blocking, 1 something blocking, 2 pr-sentinel itself couldn't do its job. */
const EXIT = { ok: 0, blocking: 1, toolFailure: 2 } as const;

const log = (message: string) => process.stderr.write(`pr-sentinel: ${message}\n`);

function seconds(value: string): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw new InvalidArgumentError("Expected a positive number of seconds.");
  return n * 1000;
}

const program = new Command()
  .name("pr-sentinel")
  .description(
    "Review a pull request: run the project's checks, apply resilience heuristics to the diff, and ask an LLM for a summary of risks.\n" +
      "With no PR URL and no --diff, reviews the current branch's changes since --base.",
  )
  .argument("[pr-url]", "GitHub pull request URL, e.g. https://github.com/owner/repo/pull/42 (GITHUB_TOKEN from the environment)")
  .option("--diff <file>", "review a git diff from a file, or '-' for standard input")
  .option("--base <ref>", "base branch for local review", "main")
  .option("--cwd <dir>", "project directory: checks run here", process.cwd())
  .addOption(new Option("--llm <provider>", "LLM provider for the summary").choices(["anthropic", "openai", "none"]).default("anthropic"))
  .option("--model <id>", `model id (default: ${DEFAULT_MODELS.anthropic} or ${DEFAULT_MODELS.openai})`)
  .option("--no-checks", "skip ESLint, tsc, tests and npm audit")
  .addOption(new Option("--audit-level <level>", "npm audit severity that fails the check").choices(["low", "moderate", "high", "critical"]).default("high"))
  .addOption(
    new Option("--fail-on <severity>", "heuristic finding severity that blocks (exit 1)").choices(["info", "warning", "error", "none"]).default("error"),
  )
  .option("--timeout <seconds>", "timeout per check", seconds, 120_000)
  .option("--test-timeout <seconds>", "timeout for the test suite", seconds, 600_000)
  .option("-o, --output <file>", "write the markdown report to a file instead of standard output")
  .option("--comment", "post the report as a comment on the PR (updates its earlier comment); needs GITHUB_TOKEN with write access")
  .action(async (prUrl: string | undefined, flags: Record<string, unknown>) => {
    const opts: ReviewOptions = {
      ...(prUrl !== undefined && { prUrl }),
      ...(typeof flags.diff === "string" && { diffFile: flags.diff }),
      base: flags.base as string,
      cwd: resolve(flags.cwd as string),
      llm: flags.llm as ReviewOptions["llm"],
      ...(typeof flags.model === "string" && { model: flags.model }),
      runChecks: flags.checks as boolean,
      auditLevel: flags.auditLevel as ReviewOptions["auditLevel"],
      failOn: flags.failOn as ReviewOptions["failOn"],
      timeoutMs: flags.timeout as number,
      testTimeoutMs: flags.testTimeout as number,
    };
    if (flags.comment && !prUrl) throw new InputError("--comment needs a PR URL.");

    const report = await review(opts, { exec: runCommand, octokit: () => createOctokit(), llmClient: createLlmClient, log });
    const markdown = renderMarkdown(report);

    if (typeof flags.output === "string") {
      writeFileSync(flags.output, markdown + "\n");
      log(`report written to ${flags.output}`);
    } else {
      process.stdout.write(markdown + "\n");
    }

    // In GitHub Actions, the job summary shows the report even when commenting isn't allowed.
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown + "\n");

    if (flags.comment && prUrl) {
      try {
        const posted = await upsertComment(createOctokit(), parsePrUrl(prUrl), markdown);
        log(`comment ${posted.action}: ${posted.url}`);
      } catch (err) {
        // Not fatal: the report exists either way. Fork PRs in Actions get a read-only token.
        log(`couldn't post the PR comment: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const blocking = blockingReasons(report);
    log(blocking.length > 0 ? `blocking: ${blocking.join("; ")}` : "nothing blocking");
    process.exitCode = blocking.length > 0 ? EXIT.blocking : EXIT.ok;
  });

// Commander exits with 1 on bad arguments, which would read as "the PR is blocked".
program.exitOverride((err) => {
  process.exit(err.exitCode === 0 ? EXIT.ok : EXIT.toolFailure);
});

program.parseAsync().catch((err: unknown) => {
  log(err instanceof InputError ? err.message : `unexpected error: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
  process.exitCode = EXIT.toolFailure;
});
