# pr-sentinel

A command-line reviewer for pull requests, focused on **production risk**. It runs in three stages and writes one markdown report, which it can post as a PR comment:

1. **Checks** – runs the project's own ESLint, TypeScript compiler, test suite and `npm audit`.
2. **Resilience heuristics** – a small rule engine over the diff that flags outbound HTTP calls without timeouts or retries, unclassified error handling, hardcoded secrets, servers without health endpoints, and unhandled promise rejections.
3. **LLM review** – asks Claude or an OpenAI model to summarise the PR and list risks, as JSON validated with Zod.

It is an aid to human review, not a replacement for it. [Limitations](#limitations) lists what it can't do.

```text
## pr-sentinel review
❌ Blocking: TypeScript failed.
Add orders endpoint · 3 file(s), +84 −2

### Checks
| Check      | Result  | Summary                                             |
| ESLint     | ✅ pass | 0 error(s), 0 warning(s) in 3 changed file(s)       |
| TypeScript | ❌ fail | 1 type error(s), 1 in files this PR changed.        |
...
### Resilience heuristics (2)
| 🟠 warning | http-timeout | src/orders.ts:14 | fetch call with no timeout or abort signal nearby. |
...
### LLM review  anthropic · claude-opus-5-5 · confidence: medium
1. [high] Payments call has no timeout · resilience · src/orders.ts:14
```

## Quick start

Requires Node.js 22.12 or newer and git. Linux and macOS (see [Limitations](#limitations)).

```bash
git clone https://github.com/pjayakum/pr-sentinel.git
cd pr-sentinel && npm ci && npm run build

# Review the current branch of a project against main (includes uncommitted changes)
node dist/cli.js --cwd ../my-service --base main

# Review a GitHub pull request; checks run in --cwd, so check out the PR there first
node dist/cli.js https://github.com/acme/my-service/pull/42 --cwd ../my-service

# Review a diff file without running anything (no checks, no LLM)
git diff main... > change.diff
node dist/cli.js --diff change.diff --no-checks --llm none
```

The report goes to standard output; progress messages go to standard error.

### Credentials

| Variable | Needed for |
|---|---|
| `ANTHROPIC_API_KEY` | `--llm anthropic` (the default). An `ant auth login` profile also works. |
| `OPENAI_API_KEY` | `--llm openai` |
| `GITHUB_TOKEN` | PR URLs on private repos, `--comment`, and more than GitHub's 60 unauthenticated requests an hour |

A missing LLM credential doesn't stop the run: the report's LLM section says what went wrong, and everything else still runs.

### Options

| Option | Default | |
|---|---|---|
| `[pr-url]` | | GitHub PR to review |
| `--diff <file>` | | Review a diff file, or `-` for standard input |
| `--base <ref>` | `main` | Base branch for local review |
| `--cwd <dir>` | current directory | The project: checks run here |
| `--llm <provider>` | `anthropic` | `anthropic`, `openai` or `none` |
| `--model <id>` | `claude-opus-5-5` / `gpt-6.2-astra` | Model to ask |
| `--no-checks` | | Skip ESLint, tsc, tests and npm audit |
| `--audit-level <level>` | `high` | npm audit severity that fails the check |
| `--fail-on <severity>` | `error` | Heuristic finding severity that blocks: `info`, `warning`, `error`, `none` |
| `--timeout <s>` / `--test-timeout <s>` | 120 / 600 | Per-check timeouts |
| `-o, --output <file>` | | Write the report to a file |
| `--comment` | | Post the report on the PR, updating pr-sentinel's earlier comment if there is one |

### Exit codes

| Code | Meaning |
|---|---|
| 0 | Nothing blocking |
| 1 | Something blocking: a check **failed**, or a heuristic finding is at `--fail-on` severity or above |
| 2 | pr-sentinel couldn't do its job (bad arguments, PR not found, not a git repository, …) |

The LLM review **never** affects the exit code: a build that fails on a model's opinion can't be trusted. A check that **errored** (timed out, crashed, no network) or was **skipped** doesn't block either, because it says nothing about the code.

## How it works

```
input (PR URL via Octokit | local git diff | diff file)
  → parse the diff into files, hunks and numbered lines
  → Stage 1: checks      → pass / fail / skipped / error per tool
  → Stage 2: rules       → findings with file, line, snippet, suggestion
  → Stage 3: LLM         → summary + risks, validated with Zod, references checked against the diff
  → markdown report → stdout / file / PR comment / GitHub job summary
```

Each stage produces plain data, and only `src/report/` turns it into markdown. A stage that fails produces a result saying why; it doesn't abort the run.

### Stage 1: checks

- **ESLint** lints only the files the PR changed. The question is whether this PR adds lint problems, not whether old ones exist.
- **tsc** type-checks the whole project, because a change in one file can break types in another. The summary says how many errors are in the PR's own files.
- **Tests** run the project's `test` script with its package manager (npm, pnpm or yarn, chosen by lockfile). For vitest, jest, mocha and `node --test`, the runner's summary line is shown.
- **npm audit** covers the whole dependency tree, so it may report vulnerabilities older than the PR. The summary says whether the PR changed dependencies.

Only the project's installed tools are used (`node_modules/.bin`), never `npx`, which might download and run packages the project never chose. Commands run without a shell, with a timeout that kills the whole process tree, and with a cap on captured output.

### Stage 2: resilience heuristics

Each rule is a pure function from the parsed diff to findings, in its own module in `src/rules/` with its own tests. The rules look only at **added lines** (and nearby context), and the resilience rules skip test files.

| Rule | Flags | Severity |
|---|---|---|
| `hardcoded-secrets` | Known token formats (AWS, GitHub, Anthropic, OpenAI, Stripe, Slack), private keys, passwords in connection strings, secret-named variables assigned a literal. Values are masked in the report. Also scans test files. | error (warning for name-based matches) |
| `http-timeout` | `fetch` / `axios` / `got` / `node:http` calls with no timeout or abort signal in the next few lines | warning |
| `unhandled-rejection` | `.then()` chains with no `.catch()` that aren't awaited, returned or stored; `new Promise(async …)` | warning |
| `error-classification` | Empty catch blocks with no explaining comment (warning); in files making outbound calls, catch blocks that never look at the error's type, status or code (info) | warning / info |
| `retry-backoff` | Files adding outbound calls with no mention of retry or backoff | info |
| `health-endpoint` | A new HTTP server (express, fastify, Koa, Hono, `createServer`, `.listen`) with no health or readiness route in the diff | info |

### Stage 3: LLM review

- **One contract.** A single Zod schema (`src/llm/schema.ts`) describes the answer. Each provider's SDK uses it for structured output, and the answer is then checked in a fixed order: why generation stopped (refusal or truncation), then valid JSON, then the schema.
- **Grounding.** Zod checks the answer's shape, not its truth. File and line references the model makes are checked against the diff; any that don't exist are removed, and the report says how many.
- **Two providers** behind one interface (`LlmClient`): Claude through the Anthropic SDK, and OpenAI models through the Responses API. The Claude request opts into server-side refusal fallback: if a safety check declines, the API retries on another model, and the report shows which model answered.
- **Bounded input.** Lockfiles and source maps aren't sent. If the diff exceeds the size budget, whole files are left out, the model is told which ones, and so is the reader.

## Security model

- **The PR's code runs.** Its tests run, and ESLint configs are JavaScript. Run pr-sentinel only where running the PR's code is acceptable. In GitHub Actions, use the `pull_request` trigger, never `pull_request_target`; [the example workflow](examples/github-action.yml) explains why.
- **Secrets are redacted before the diff and PR description reach an LLM**, using the same patterns as the `hardcoded-secrets` rule. Pattern-based redaction can miss secrets in unusual formats.
- **Prompt injection.** The diff and PR description are written by the PR's author and could contain instructions aimed at the model. They're sent as tagged data, and the model is told not to follow instructions inside them. This reduces the risk but doesn't remove it. The model's output is only displayed, never acted on, and never affects the exit code, so a successful injection can mislead a reader but can't change the result.
- **Report output is escaped.** Text that comes from outside pr-sentinel (LLM output, PR content, tool output) can't add HTML or images, break tables, or @-mention people in the comment.

## GitHub Action

[`examples/github-action.yml`](examples/github-action.yml) runs pr-sentinel on every pull request and posts the report as a comment. Points to know:

- It checks out the PR's **head commit**, so the checks run on exactly the code the diff ends at. When the checked-out commit differs from the PR's head, the report says so.
- PRs from forks get no secrets and a read-only token. The LLM section then reports the missing key, the comment can't be posted, and the report is still in the job summary and as an artifact.
- The job fails when something is blocking, so it can be made a required status check.

## Limitations

**The rules are heuristics.** They match patterns in the changed lines; they don't understand the code.
- They see only the diff. A timeout set on a shared client elsewhere, a retry wrapper in another module, or a health route that already exists all look like they're missing.
- They read line by line. Braces and statements are found approximately. Code inside string literals and template literals can be mistaken for real code (`fetch(` inside strings is handled; other patterns aren't).
- Calls through client instances (`api.get(…)`) aren't recognised as outbound calls.
- Secret detection covers common formats only, and can't tell a real value from a convincing fake.
- `unhandled-rejection` is a cheap approximation of `@typescript-eslint/no-floating-promises`, which uses type information and is the real fix.

They miss things and they flag things that are fine. Treat every finding as a question to check, not a verdict.

**The LLM can be wrong.** It sees the diff and a little context, not the repository. It can miss real problems, invent ones that aren't there, and sound equally confident either way. Grounding catches made-up file and line references, not wrong reasoning. That's why it never blocks a PR.

**Not a full assessment.** pr-sentinel is not a security audit, a penetration test, or a disaster-recovery or resilience assessment. It says nothing about failover, backups, capacity, or how the system behaves under real failure. Passing here isn't approval.

**Other limits.**
- JavaScript and TypeScript projects only.
- Linux and macOS: timeouts kill the process group, which is POSIX-only, and running `npm` on Windows needs a shell that pr-sentinel doesn't use.
- `npm audit` needs an npm lockfile (`package-lock.json`).
- Local review doesn't include untracked files (`git add -N <file>` includes them).
- Monorepos: point `--cwd` at one package. Checks run there and only that package's changed files are linted.
- Very large PRs may exceed GitHub's diff API limit; review them locally instead.

## Development

```bash
npm ci
npm test          # Vitest
npm run lint      # ESLint with type-aware rules
npm run typecheck
npm run build     # to dist/
```

```
src/
  cli.ts              command-line options, output, exit codes
  pipeline.ts         runs the stages, builds the Report
  input/              diff parser, GitHub (Octokit) and local git input
  checks/             Stage 1: process runner + one module per tool
  rules/              Stage 2: rule engine + one module per rule
  llm/                Stage 3: schema, prompt, providers, validation
  report/             markdown rendering, verdict, PR comment
```

Every module's tests sit next to it. Tests don't touch the network: the LLM providers are tested through their real SDKs with a fake `fetch`, and the checks with a fake process runner. The process runner and local git input are tested against real processes and real git repositories.

## License

[MIT](LICENSE)
