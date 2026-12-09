import type { DiffLine } from "../input/diff-parser.js";
import { outboundClient } from "./outbound.js";
import type { Finding, Rule } from "./types.js";
import { addedCodeLines, findingAt, isProductionCode, isCommentLine, newSideLines, newSideWindow } from "./util.js";

/** Group 1 is the caught variable's name, when the catch binds one. */
const CATCH_OPEN = /\bcatch\s*(?:\(\s*(\w+)?[^)]*\))?\s*\{/;
/** Helpers whose use means the handler classifies, whatever they are passed. */
const CLASSIFYING_HELPER = /isAxiosError|retryable|isRetryable|classif/i;

/**
 * Signs the handler tells error kinds apart: reading the caught error's type, status or
 * code. Tied to the variable's name so that `res.status(500)` in the handler doesn't count.
 */
function classifies(errorVar: string | undefined, line: string): boolean {
  if (CLASSIFYING_HELPER.test(line)) return true;
  if (!errorVar) return false;
  return new RegExp(
    String.raw`\b${errorVar}\s*(?:instanceof\b|\??\.(?:status|statusCode|code|errno|name|response|cause)\b)`,
  ).test(line);
}
/** Give up on a catch block longer than this rather than guess where it ends. */
const MAX_BODY_LINES = 40;

export const errorClassification: Rule = {
  id: "error-classification",
  title: "Errors handled without classification",
  description:
    "Flags added catch blocks that are empty with no explaining comment (warning), and, in files that make outbound calls, catch blocks " +
    "that never look at the error's type, status or code (info), so transient and permanent failures are treated the same.",
  severity: "info",
  check({ files }) {
    const findings: Finding[] = [];
    for (const file of files.filter((f) => isProductionCode(f.path))) {
      const makesCalls = newSideLines(file).some((l) => outboundClient(l.content));
      for (const { hunk, index, line } of addedCodeLines(file)) {
        const open = CATCH_OPEN.exec(line.content);
        if (!open) continue;
        const rest = line.content.slice(open.index + open[0].length);
        const body = catchBody(rest, newSideWindow(hunk, index + 1, MAX_BODY_LINES));
        if (body === undefined) continue; // block runs past what the diff shows

        const nonBlank = body.filter((l) => l.trim() !== "");
        const code = nonBlank.filter((l) => !isCommentLine(l));
        // A body that is only a comment is a deliberate, explained ignore: not flagged.
        if (nonBlank.length === 0) {
          findings.push(
            findingAt(errorClassification, file.path, line, {
              severity: "warning",
              message: "Empty catch block: the error is swallowed silently.",
              suggestion: "Log it with context, rethrow, or comment why ignoring it is safe.",
            }),
          );
        } else if (code.length > 0 && makesCalls && !code.some((l) => classifies(open[1], l))) {
          findings.push(
            findingAt(errorClassification, file.path, line, {
              message: "This catch block handles every error the same way.",
              suggestion:
                "Distinguish transient failures (timeouts, 429, 5xx: retry) from permanent ones (4xx, validation: fail fast).",
            }),
          );
        }
      }
    }
    return findings;
  },
};

/**
 * Returns the lines of a catch block's body, or undefined if the closing brace isn't
 * visible. `firstLineRest` is the catch line's text after its opening "{".
 *
 * Brace counting is naive: braces inside strings or template literals are counted too.
 */
function catchBody(firstLineRest: string, following: DiffLine[]): string[] | undefined {
  const lines = [firstLineRest, ...following.map((l) => l.content)];
  const body: string[] = [];
  let depth = 1;
  for (const text of lines) {
    let current = "";
    for (const ch of text) {
      if (ch === "{") depth++;
      if (ch === "}") depth--;
      if (depth === 0) {
        body.push(current);
        return body;
      }
      current += ch;
    }
    body.push(current);
  }
  return undefined;
}
