import type { DiffFile, DiffLine, Hunk } from "../input/diff-parser.js";
import type { Finding, Rule, Severity } from "./types.js";

/** JavaScript and TypeScript sources, excluding type declaration files. */
export function isCodeFile(path: string): boolean {
  return /\.[cm]?[jt]sx?$/.test(path) && !path.endsWith(".d.ts");
}

/**
 * Test code: `*.test.ts`, `*.spec.js`, test helper modules (`test-helpers.ts`, `test-utils.ts`),
 * or anything under test/, tests/, __tests__/, spec/ or fixtures directories.
 */
export function isTestFile(path: string): boolean {
  return (
    /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path) ||
    /(?:^|\/)test[-_](?:helpers|utils)\.[cm]?[jt]sx?$/.test(path) ||
    /(?:^|\/)(?:__tests__|tests?|spec|__fixtures__|fixtures)\//.test(path)
  );
}

/**
 * Code the resilience rules apply to. Tests are excluded: a fetch with no timeout in a
 * test is normal. (hardcoded-secrets still scans tests: a real key in a test is still leaked.)
 */
export function isProductionCode(path: string): boolean {
  return isCodeFile(path) && !isTestFile(path);
}

/** A line that is only a comment. Trailing comments after code are not detected. */
export function isCommentLine(content: string): boolean {
  const t = content.trim();
  return t.startsWith("//") || t.startsWith("/*") || t.startsWith("*");
}

/** An added line together with where it sits, so a rule can look at its neighbours. */
export interface AddedLineRef {
  hunk: Hunk;
  /** Index of the line within hunk.lines. */
  index: number;
  line: DiffLine;
}

/** Every added line of a file that is not just a comment. */
export function addedCodeLines(file: DiffFile): AddedLineRef[] {
  const refs: AddedLineRef[] = [];
  for (const hunk of file.hunks) {
    hunk.lines.forEach((line, index) => {
      if (line.kind === "add" && !isCommentLine(line.content)) refs.push({ hunk, index, line });
    });
  }
  return refs;
}

/**
 * The line at `index` plus up to `after` following lines, as they read in the new file
 * (deleted lines skipped). Stops at the hunk boundary: the diff shows nothing beyond it.
 */
export function newSideWindow(hunk: Hunk, index: number, after: number): DiffLine[] {
  const out: DiffLine[] = [];
  for (let i = index; i < hunk.lines.length && out.length <= after; i++) {
    const line = hunk.lines[i]!;
    if (line.kind !== "del") out.push(line);
  }
  return out;
}

/** Up to `before` lines preceding `index` in the new file, nearest last. */
export function newSideBefore(hunk: Hunk, index: number, before: number): DiffLine[] {
  const out: DiffLine[] = [];
  for (let i = index - 1; i >= 0 && out.length < before; i--) {
    const line = hunk.lines[i]!;
    if (line.kind !== "del") out.unshift(line);
  }
  return out;
}

/** All lines the diff shows from the new version of the file (added and context). */
export function newSideLines(file: DiffFile): DiffLine[] {
  return file.hunks.flatMap((h) => h.lines.filter((l) => l.kind !== "del"));
}

/**
 * Builds a Finding for a specific line. The rule's default severity applies unless
 * `fields.severity` overrides it; the snippet defaults to the line itself.
 */
export function findingAt(
  rule: Pick<Rule, "id" | "severity">,
  path: string,
  line: DiffLine,
  fields: { message: string; suggestion?: string; severity?: Severity; snippet?: string },
): Finding {
  return {
    ruleId: rule.id,
    severity: fields.severity ?? rule.severity,
    file: path,
    // exactOptionalPropertyTypes: leave `line` out rather than set it to undefined.
    ...(line.newLine !== undefined && { line: line.newLine }),
    message: fields.message,
    ...(fields.suggestion !== undefined && { suggestion: fields.suggestion }),
    snippet: fields.snippet ?? snippet(line.content),
  };
}

/** Snippets are shown in a markdown report; keep them to one readable line. */
export function snippet(content: string, max = 160): string {
  const t = content.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
