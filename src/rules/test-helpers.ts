import { parseDiff } from "../input/diff-parser.js";
import type { RuleContext } from "./types.js";

/**
 * Builds a one-hunk git diff for a file and parses it with the real parser, so rule tests
 * exercise the same data the CLI produces.
 *
 * Each body line starts with its diff marker: "+" added, "-" deleted, " " context.
 * The hunk starts at line 1 of both the old and new file.
 */
export function fileDiff(path: string, body: string[]): string {
  const oldCount = body.filter((l) => !l.startsWith("+")).length;
  const newCount = body.filter((l) => !l.startsWith("-")).length;
  return [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,${oldCount} +1,${newCount} @@`,
    ...body,
    "",
  ].join("\n");
}

/** Shortcut: a file whose lines are all added. */
export function added(path: string, ...lines: string[]): string {
  return fileDiff(path, lines.map((l) => `+${l}`));
}

/** Parses one or more file diffs into the context a rule receives. */
export function ctx(...diffs: string[]): RuleContext {
  return { files: parseDiff(diffs.join("")) };
}
