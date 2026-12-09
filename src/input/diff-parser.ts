/**
 * Parses git-style unified diffs (the output of `git diff` and GitHub's `.diff` media type)
 * into a structured form the rest of pr-sentinel works on.
 *
 * Scope, on purpose: git format only. Plain `diff -u` output without `diff --git` headers is
 * not supported; quoted paths (git quotes names with unusual characters) are not unquoted.
 */

export type LineKind = "add" | "del" | "context";

export interface DiffLine {
  kind: LineKind;
  /** The line's text without its leading "+", "-" or " " marker. */
  content: string;
  /** Line number in the old file; absent for added lines. */
  oldLine?: number;
  /** Line number in the new file; absent for deleted lines. */
  newLine?: number;
}

export interface Hunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  /** Text after the closing "@@", often the enclosing function's name. */
  section: string;
  lines: DiffLine[];
}

export type FileStatus = "added" | "deleted" | "modified" | "renamed";

export interface DiffFile {
  /** null when the file is new. */
  oldPath: string | null;
  /** null when the file was deleted. */
  newPath: string | null;
  /** The path to report: the new path, or the old one for deleted files. */
  path: string;
  status: FileStatus;
  isBinary: boolean;
  hunks: Hunk[];
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;
const DIFF_GIT_HEADER = /^diff --git a\/(.+) b\/(.+)$/;

export function parseDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | undefined;
  let hunk: Hunk | undefined;
  // How many old/new lines the current hunk still owns, according to its "@@" header.
  let oldRemaining = 0;
  let newRemaining = 0;
  let oldLine = 0;
  let newLine = 0;

  for (const raw of text.split(/\r?\n/)) {
    // Inside a hunk we trust the header's counts rather than guessing from the text.
    // That matters because a deleted line such as "-- comment" appears as "--- comment",
    // which would otherwise look like a file header.
    if (hunk && (oldRemaining > 0 || newRemaining > 0)) {
      const marker = raw[0];
      const content = raw.slice(1);
      if (marker === "+") {
        hunk.lines.push({ kind: "add", content, newLine });
        newLine++;
        newRemaining--;
        continue;
      }
      if (marker === "-") {
        hunk.lines.push({ kind: "del", content, oldLine });
        oldLine++;
        oldRemaining--;
        continue;
      }
      // Some tools strip the single space from empty context lines, so "" counts as context.
      if (marker === " " || raw === "") {
        hunk.lines.push({ kind: "context", content, oldLine, newLine });
        oldLine++;
        newLine++;
        oldRemaining--;
        newRemaining--;
        continue;
      }
      if (marker === "\\") continue; // "\ No newline at end of file"
      // Anything else means the hunk was shorter than announced (truncated or hand-edited
      // diff). Stop the hunk and handle this line as a header below.
      oldRemaining = 0;
      newRemaining = 0;
    }

    if (raw.startsWith("\\")) continue; // "\ No newline" right after a hunk's last line

    if (raw.startsWith("diff --git ")) {
      // The paths on this line are ambiguous when names contain " b/", so they are only a
      // fallback; "---"/"+++" and "rename" lines below overwrite them when present.
      const m = DIFF_GIT_HEADER.exec(raw);
      file = {
        oldPath: m?.[1] ?? null,
        newPath: m?.[2] ?? null,
        path: "",
        status: "modified",
        isBinary: false,
        hunks: [],
      };
      files.push(file);
      hunk = undefined;
      continue;
    }

    // Lines before the first "diff --git" (e.g. a commit message from `git format-patch`).
    if (!file) continue;

    const h = HUNK_HEADER.exec(raw);
    if (h) {
      hunk = {
        oldStart: Number(h[1]),
        // A count omitted from the header means 1 (e.g. "@@ -3 +3 @@").
        oldLines: h[2] === undefined ? 1 : Number(h[2]),
        newStart: Number(h[3]),
        newLines: h[4] === undefined ? 1 : Number(h[4]),
        section: (h[5] ?? "").trim(),
        lines: [],
      };
      file.hunks.push(hunk);
      oldRemaining = hunk.oldLines;
      newRemaining = hunk.newLines;
      oldLine = hunk.oldStart;
      newLine = hunk.newStart;
      continue;
    }

    if (raw.startsWith("new file mode")) {
      file.status = "added";
      file.oldPath = null;
    } else if (raw.startsWith("deleted file mode")) {
      file.status = "deleted";
      file.newPath = null;
    } else if (raw.startsWith("rename from ")) {
      file.status = "renamed";
      file.oldPath = raw.slice("rename from ".length);
    } else if (raw.startsWith("rename to ")) {
      file.status = "renamed";
      file.newPath = raw.slice("rename to ".length);
    } else if (raw.startsWith("--- ")) {
      file.oldPath = headerPath(raw.slice(4), "a/");
    } else if (raw.startsWith("+++ ")) {
      file.newPath = headerPath(raw.slice(4), "b/");
    } else if (raw.startsWith("Binary files ") || raw === "GIT binary patch") {
      file.isBinary = true;
    }
    // Other extended headers (index, mode changes, similarity) carry nothing we need.
  }

  for (const f of files) f.path = f.newPath ?? f.oldPath ?? "";
  return files;
}

/** "a/src/x.ts" -> "src/x.ts"; "/dev/null" -> null. Git may append a tab and a timestamp. */
function headerPath(value: string, prefix: "a/" | "b/"): string | null {
  const path = value.replace(/\t.*$/, "");
  if (path === "/dev/null") return null;
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

/** The added lines of a file, across all hunks. Most rules only look at these. */
export function addedLines(file: DiffFile): DiffLine[] {
  return file.hunks.flatMap((h) => h.lines.filter((l) => l.kind === "add"));
}
