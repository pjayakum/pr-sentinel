import { describe, expect, it } from "vitest";
import { addedLines, parseDiff } from "./diff-parser.js";

// Fixtures are written as arrays of lines so leading spaces (context markers) stay visible.
const diff = (...lines: string[]) => lines.join("\n") + "\n";

describe("parseDiff", () => {
  it("returns no files for empty input", () => {
    expect(parseDiff("")).toEqual([]);
  });

  it("parses a modified file with line numbers on both sides", () => {
    const [file] = parseDiff(
      diff(
        "diff --git a/src/app.ts b/src/app.ts",
        "index 1111111..2222222 100644",
        "--- a/src/app.ts",
        "+++ b/src/app.ts",
        "@@ -10,3 +10,4 @@ function main() {",
        " const a = 1;",
        "-const b = 2;",
        "+const b = 3;",
        "+const c = 4;",
        " return a;",
      ),
    );

    expect(file).toMatchObject({
      oldPath: "src/app.ts",
      newPath: "src/app.ts",
      path: "src/app.ts",
      status: "modified",
      isBinary: false,
    });
    expect(file!.hunks[0]).toMatchObject({
      oldStart: 10,
      oldLines: 3,
      newStart: 10,
      newLines: 4,
      section: "function main() {",
    });
    expect(file!.hunks[0]!.lines).toEqual([
      { kind: "context", content: "const a = 1;", oldLine: 10, newLine: 10 },
      { kind: "del", content: "const b = 2;", oldLine: 11 },
      { kind: "add", content: "const b = 3;", newLine: 11 },
      { kind: "add", content: "const c = 4;", newLine: 12 },
      { kind: "context", content: "return a;", oldLine: 12, newLine: 13 },
    ]);
  });

  it("parses an added file", () => {
    const [file] = parseDiff(
      diff(
        "diff --git a/new.ts b/new.ts",
        "new file mode 100644",
        "index 0000000..3333333",
        "--- /dev/null",
        "+++ b/new.ts",
        "@@ -0,0 +1,2 @@",
        "+export const x = 1;",
        "+export const y = 2;",
      ),
    );
    expect(file).toMatchObject({ oldPath: null, newPath: "new.ts", path: "new.ts", status: "added" });
    expect(addedLines(file!).map((l) => l.newLine)).toEqual([1, 2]);
  });

  it("parses a deleted file and reports it under its old path", () => {
    const [file] = parseDiff(
      diff(
        "diff --git a/old.ts b/old.ts",
        "deleted file mode 100644",
        "index 3333333..0000000",
        "--- a/old.ts",
        "+++ /dev/null",
        "@@ -1 +0,0 @@",
        "-gone",
      ),
    );
    expect(file).toMatchObject({ oldPath: "old.ts", newPath: null, path: "old.ts", status: "deleted" });
    expect(file!.hunks[0]!.lines).toEqual([{ kind: "del", content: "gone", oldLine: 1 }]);
  });

  it("parses a pure rename with no hunks", () => {
    const [file] = parseDiff(
      diff(
        "diff --git a/before.ts b/after.ts",
        "similarity index 100%",
        "rename from before.ts",
        "rename to after.ts",
      ),
    );
    expect(file).toMatchObject({ oldPath: "before.ts", newPath: "after.ts", path: "after.ts", status: "renamed" });
    expect(file!.hunks).toEqual([]);
  });

  it("marks binary files", () => {
    const [file] = parseDiff(
      diff(
        "diff --git a/logo.png b/logo.png",
        "new file mode 100644",
        "index 0000000..4444444",
        "Binary files /dev/null and b/logo.png differ",
      ),
    );
    expect(file).toMatchObject({ path: "logo.png", status: "added", isBinary: true, hunks: [] });
  });

  it("splits several files and several hunks", () => {
    const files = parseDiff(
      diff(
        "diff --git a/a.ts b/a.ts",
        "--- a/a.ts",
        "+++ b/a.ts",
        "@@ -1,1 +1,1 @@",
        "-one",
        "+uno",
        "@@ -50,1 +50,2 @@",
        " fifty",
        "+fifty-one",
        "diff --git a/b.ts b/b.ts",
        "--- a/b.ts",
        "+++ b/b.ts",
        "@@ -1 +1 @@",
        "-x",
        "+y",
      ),
    );
    expect(files.map((f) => f.path)).toEqual(["a.ts", "b.ts"]);
    expect(files[0]!.hunks).toHaveLength(2);
    expect(addedLines(files[0]!)).toEqual([
      { kind: "add", content: "uno", newLine: 1 },
      { kind: "add", content: "fifty-one", newLine: 51 },
    ]);
  });

  it("does not mistake a deleted '-- ...' line for a file header", () => {
    const [file] = parseDiff(
      diff(
        "diff --git a/q.sql b/q.sql",
        "--- a/q.sql",
        "+++ b/q.sql",
        "@@ -1,2 +1,1 @@",
        "--- old comment", // deleted line whose content is "-- old comment"
        " SELECT 1;",
      ),
    );
    expect(file!.oldPath).toBe("q.sql");
    expect(file!.hunks[0]!.lines[0]).toEqual({ kind: "del", content: "-- old comment", oldLine: 1 });
  });

  it("ignores '\\ No newline at end of file' markers", () => {
    const [file] = parseDiff(
      diff(
        "diff --git a/n.txt b/n.txt",
        "--- a/n.txt",
        "+++ b/n.txt",
        "@@ -1 +1 @@",
        "-old",
        "\\ No newline at end of file",
        "+new",
        "\\ No newline at end of file",
      ),
    );
    expect(file!.hunks[0]!.lines.map((l) => l.kind)).toEqual(["del", "add"]);
  });

  it("handles CRLF line endings", () => {
    const text = ["diff --git a/w.ts b/w.ts", "--- a/w.ts", "+++ b/w.ts", "@@ -1 +1 @@", "-a", "+b"].join("\r\n");
    const [file] = parseDiff(text);
    expect(addedLines(file!)).toEqual([{ kind: "add", content: "b", newLine: 1 }]);
  });

  it("treats an empty line inside a hunk as an empty context line", () => {
    const [file] = parseDiff(
      diff("diff --git a/e.ts b/e.ts", "--- a/e.ts", "+++ b/e.ts", "@@ -1,2 +1,2 @@", "", "-x", "+y"),
    );
    expect(file!.hunks[0]!.lines[0]).toEqual({ kind: "context", content: "", oldLine: 1, newLine: 1 });
  });

  it("skips text before the first file header", () => {
    const files = parseDiff(
      diff(
        "From abc123 Mon Sep 17 00:00:00 2001",
        "Subject: [PATCH] tweak",
        "---",
        "diff --git a/t.ts b/t.ts",
        "--- a/t.ts",
        "+++ b/t.ts",
        "@@ -1 +1 @@",
        "-a",
        "+b",
      ),
    );
    expect(files.map((f) => f.path)).toEqual(["t.ts"]);
  });

  it("strips the tab-and-timestamp suffix some tools add to path headers", () => {
    const [file] = parseDiff(
      diff("diff --git a/my file.ts b/my file.ts", "--- a/my file.ts\t", "+++ b/my file.ts\t", "@@ -1 +1 @@", "-a", "+b"),
    );
    expect(file!.path).toBe("my file.ts");
  });
});
