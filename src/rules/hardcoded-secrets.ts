import type { Finding, Rule, Severity } from "./types.js";
import { findingAt, isCodeFile, snippet } from "./util.js";

interface SecretPattern {
  kind: string;
  /** Must have the g flag: a line can hold several secrets. */
  pattern: RegExp;
  /** Capture group holding the secret itself; 0 means the whole match. */
  group: number;
  severity: Severity;
}

const NAME = String.raw`[\w.-]*(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|private[_-]?key)[\w-]*`;

/**
 * Order matters: earlier patterns win where matches overlap, so specific formats
 * (an Anthropic key) come before broader ones (anything starting "sk-").
 */
const PATTERNS: SecretPattern[] = [
  { kind: "private key", pattern: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/g, group: 0, severity: "error" },
  { kind: "AWS access key ID", pattern: /\bAKIA[0-9A-Z]{16}\b/g, group: 0, severity: "error" },
  { kind: "GitHub token", pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})/g, group: 0, severity: "error" },
  { kind: "Anthropic API key", pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}/g, group: 0, severity: "error" },
  { kind: "OpenAI API key", pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/g, group: 0, severity: "error" },
  { kind: "Stripe live key", pattern: /\b[rs]k_live_[A-Za-z0-9]{20,}/g, group: 0, severity: "error" },
  { kind: "Slack token", pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, group: 0, severity: "error" },
  {
    // scheme://user:password@host — the password is group 1.
    kind: "credentials in connection string",
    pattern: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/'"`]+:([^\s@/'"`]+)@/gi,
    group: 1,
    severity: "error",
  },
  {
    // password = "literal" / apiKey: 'literal' — needs quotes, so `password = process.env.X` is fine.
    kind: "secret-looking assignment",
    pattern: new RegExp(String.raw`${NAME}["']?\s*[:=]\s*["'\`]([^"'\`\s]{8,})["'\`]`, "gi"),
    group: 1,
    severity: "warning",
  },
];

/** For config files (.env, YAML, properties), values are often unquoted: `DB_PASSWORD=hunter22`. */
const UNQUOTED_ASSIGNMENT: SecretPattern = {
  kind: "secret-looking assignment",
  pattern: new RegExp(String.raw`^\s*(?:export\s+)?${NAME}\s*[:=]\s*([^\s"'\`#]{8,})\s*$`, "gi"),
  group: 1,
  severity: "warning",
};

/**
 * Values that are obviously not real secrets: templates, env references, examples, and
 * whole-value stand-ins like "test-key" or "fake_token". The last part is anchored at both
 * ends, so a real value that merely contains "test" is still reported.
 */
const PLACEHOLDER =
  /^\$\{|^\$[A-Z_]|^<|^\{\{|process\.env|changeme|example|your[_-]|xxxx|\*\*\*|placeholder|dummy|redacted|^(?:test|fake|mock|sample)(?:[-_][a-z]+)*$/i;

/** Generated files full of hashes that look like secrets but aren't. */
const SKIPPED_FILES = /(?:^|\/)(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|npm-shrinkwrap\.json)$/;

export interface SecretMatch {
  kind: string;
  severity: Severity;
  value: string;
  /** Offset of the value within the line. */
  start: number;
}

export function findSecrets(line: string, opts: { allowUnquoted: boolean }): SecretMatch[] {
  const patterns = opts.allowUnquoted ? [...PATTERNS, UNQUOTED_ASSIGNMENT] : PATTERNS;
  const found: SecretMatch[] = [];
  for (const { kind, pattern, group, severity } of patterns) {
    for (const m of line.matchAll(pattern)) {
      const value = m[group];
      if (value === undefined || PLACEHOLDER.test(value)) continue;
      // Position of the captured group: the match start plus where the value sits inside the match.
      const start = m.index + (group === 0 ? 0 : m[0].lastIndexOf(value));
      const end = start + value.length;
      if (found.some((f) => start < f.start + f.value.length && f.start < end)) continue;
      found.push({ kind, severity, value, start });
    }
  }
  return found;
}

/** Shows enough to find the secret, never enough to use it. */
export function mask(value: string): string {
  return `${value.slice(0, 4)}…(${value.length} chars)`;
}

function replaceMatches(line: string, matches: SecretMatch[], replacement: (m: SecretMatch) => string): string {
  // Right to left, so earlier offsets stay valid while replacing.
  return [...matches]
    .sort((a, b) => b.start - a.start)
    .reduce((text, m) => text.slice(0, m.start) + replacement(m) + text.slice(m.start + m.value.length), line);
}

/**
 * Replaces anything secret-like in a block of text (e.g. a whole diff) with a marker.
 * Used before sending the diff to an LLM. Applies every pattern, including the unquoted
 * config one: redacting too much is harmless, too little is not.
 */
export function redactSecrets(text: string): string {
  return text
    .split("\n")
    .map((line) => replaceMatches(line, findSecrets(line, { allowUnquoted: true }), (m) => `[REDACTED ${m.kind}]`))
    .join("\n");
}

export const hardcodedSecrets: Rule = {
  id: "hardcoded-secrets",
  title: "Hardcoded secret or connection string",
  description:
    "Flags added lines containing known token formats (AWS, GitHub, Anthropic, OpenAI, Stripe, Slack), private keys, " +
    "credentials embedded in connection strings, and secret-named variables assigned a literal. Values are masked in the report.",
  severity: "error",
  check({ files }) {
    const findings: Finding[] = [];
    for (const file of files.filter((f) => !SKIPPED_FILES.test(f.path))) {
      const allowUnquoted = !isCodeFile(file.path);
      for (const line of file.hunks.flatMap((h) => h.lines)) {
        if (line.kind !== "add") continue;
        const matches = findSecrets(line.content, { allowUnquoted });
        if (matches.length === 0) continue;
        const kinds = [...new Set(matches.map((m) => m.kind))].join(", ");
        findings.push(
          findingAt(hardcodedSecrets, file.path, line, {
            severity: matches.some((m) => m.severity === "error") ? "error" : "warning",
            message: `Possible ${kinds}.`,
            suggestion:
              "Load it from the environment or a secret manager. If it was real, rotate it: it is now in git history.",
            snippet: snippet(replaceMatches(line.content, matches, (m) => mask(m.value))),
          }),
        );
      }
    }
    return findings;
  },
};
