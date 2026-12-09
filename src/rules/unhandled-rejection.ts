import type { Finding, Rule } from "./types.js";
import { addedCodeLines, findingAt, isProductionCode, newSideBefore, newSideWindow } from "./util.js";

/** How many lines a chained statement may span before or after the `.then(` line. */
const LOOK_BEHIND = 3;
const LOOK_AHEAD = 8;

const ASYNC_EXECUTOR = /\bnew\s+Promise\s*\(\s*async\b/;
/** The promise is handed to someone else, who may handle the rejection. */
const HANDED_OFF = /^\s*(?:await|return|yield)\b|^\s*(?:const|let|var)\s+[\w{}\[\],\s]+=|^\s*[\w.]+\s*=/;

export const unhandledRejection: Rule = {
  id: "unhandled-rejection",
  title: "Promise rejection may go unhandled",
  description:
    "Flags added `.then(` chains with no `.catch(` that are not awaited, returned or assigned, and `new Promise(async ...)` " +
    "executors, whose thrown errors are lost. The type-aware lint rule @typescript-eslint/no-floating-promises does this properly.",
  severity: "warning",
  check({ files }) {
    const findings: Finding[] = [];
    for (const file of files.filter((f) => isProductionCode(f.path))) {
      // Several `.then(` lines of one chain should give one finding; remember the last line flagged.
      let coveredUntil = -1;
      for (const { hunk, index, line } of addedCodeLines(file)) {
        if (ASYNC_EXECUTOR.test(line.content)) {
          findings.push(
            findingAt(unhandledRejection, file.path, line, {
              message: "async Promise executor: an error thrown inside it will not reject the promise.",
              suggestion: "Make the surrounding function async and await inside it, or call reject() in a try/catch.",
            }),
          );
          continue;
        }

        if (!line.content.includes(".then(") || (line.newLine ?? 0) <= coveredUntil) continue;
        const statement = chainedStatement(
          newSideBefore(hunk, index, LOOK_BEHIND).map((l) => l.content),
          newSideWindow(hunk, index, LOOK_AHEAD).map((l) => l.content),
        );
        coveredUntil = (line.newLine ?? 0) + statement.after;
        const text = statement.lines.join("\n");
        if (text.includes(".catch(") || HANDED_OFF.test(statement.lines[0] ?? "")) continue;
        findings.push(
          findingAt(unhandledRejection, file.path, line, {
            message: "`.then()` chain with no `.catch()`, and the promise isn't awaited, returned or stored.",
            suggestion: "Add `.catch(...)`, or `await` it inside a try/catch.",
          }),
        );
      }
    }
    return findings;
  },
};

/**
 * Reconstructs the statement around a `.then(` line from neighbouring lines.
 * Walks back while the previous line doesn't end a statement or open/close a block, and
 * forward until a line ends with ";". `after` is how many lines past the `.then(` line it used.
 */
function chainedStatement(before: string[], fromThen: string[]): { lines: string[]; after: number } {
  const start: string[] = [];
  for (let i = before.length - 1; i >= 0; i--) {
    const prev = before[i]!.trim();
    if (prev === "" || /[;{}]$/.test(prev)) break;
    start.unshift(before[i]!);
  }
  const rest: string[] = [];
  for (const text of fromThen) {
    rest.push(text);
    if (text.trim().endsWith(";")) break;
  }
  return { lines: [...start, ...rest], after: rest.length - 1 };
}
