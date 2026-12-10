import { describe, expect, it } from "vitest";
import { findSecrets, hardcodedSecrets, mask, redactSecrets } from "./hardcoded-secrets.js";
import { added, ctx } from "./test-helpers.js";

const check = (...diffs: string[]) => hardcodedSecrets.check(ctx(...diffs));

// Fake tokens are assembled at runtime so this file never contains a string that
// GitHub push protection or other secret scanners would block.
const fake = {
  aws: "AKIA" + "Q7RZ".repeat(4),
  github: "ghp_" + "a1B2c3D4e5".repeat(4),
  anthropic: "sk-" + "ant-api03-" + "x9Y8z7W6v5".repeat(3),
  openai: "sk-" + "proj-" + "Abc123Def456".repeat(3),
};

describe("hardcoded-secrets", () => {
  it("flags known token formats as errors, with the value masked", () => {
    const findings = check(added("src/config.ts", `const key = "${fake.aws}";`));
    expect(findings).toEqual([
      expect.objectContaining({ line: 1, severity: "error", message: "Possible AWS access key ID." }),
    ]);
    expect(findings[0]!.snippet).not.toContain(fake.aws);
    expect(findings[0]!.snippet).toContain(mask(fake.aws));
  });

  it("names the specific provider instead of the broader pattern that also matches", () => {
    expect(findSecrets(`k = "${fake.anthropic}"`, { allowUnquoted: false }).map((m) => m.kind)).toEqual([
      "Anthropic API key",
    ]);
    expect(findSecrets(`k = "${fake.openai}"`, { allowUnquoted: false }).map((m) => m.kind)).toEqual(["OpenAI API key"]);
  });

  it("flags credentials in a connection string but not one without a password", () => {
    const findings = check(
      added("src/db.ts", 'const url = "postgres://app:s3cretpass@db.internal:5432/app";', 'const ok = "redis://cache:6379";'),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]!.snippet).toContain("postgres://app:s3cr…(10 chars)@db.internal");
  });

  it("flags secret-named literals as warnings, but not env lookups or placeholders", () => {
    const findings = check(
      added(
        "src/a.ts",
        'const dbPassword = "hunter2hunter2";',
        "const apiKey = process.env.API_KEY;",
        'const secret = "<your-secret-here>";',
        'const authToken = "changeme-please";',
        "const url = `postgres://app:${process.env.DB_PASS}@db/app`;",
      ),
    );
    expect(findings).toEqual([expect.objectContaining({ line: 1, severity: "warning" })]);
  });

  it("treats whole-value stand-ins like 'test-key' as placeholders, but not values that merely contain 'test'", () => {
    expect(check(added("src/a.test.ts", 'client({ apiKey: "test-key" });', 'const password = "fake_password";'))).toEqual([]);
    const realLooking = "test" + "9f8Q2xLm4Pz";
    expect(check(added("src/a.ts", `const apiKey = "${realLooking}";`))).toHaveLength(1);
  });

  it("checks unquoted values in config files only", () => {
    expect(check(added(".env.production", "DB_PASSWORD=hunter2hunter2"))).toHaveLength(1);
    expect(check(added("config.yml", "  api_key: abcdefgh12345678"))).toHaveLength(1);
    // In code an unquoted right-hand side is an expression, not a literal.
    expect(check(added("src/a.ts", "const password = readPassword(input);"))).toEqual([]);
  });

  it("skips lockfiles and GitHub Actions secret references", () => {
    expect(
      check(
        added("package-lock.json", `"integrity": "sha512-${fake.openai}"`),
        added(".github/workflows/ci.yml", "  api_key: ${{ secrets.API_KEY }}"),
      ),
    ).toEqual([]);
  });

  it("still scans test files: a real key in a test is still leaked", () => {
    expect(check(added("src/a.test.ts", `const key = "${fake.aws}";`))).toHaveLength(1);
  });

  it("flags private key headers", () => {
    expect(check(added("certs/key.pem", "-----BEGIN RSA PRIVATE KEY-----"))).toHaveLength(1);
  });

  it("only looks at added lines", () => {
    const diff = ["diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -1 +1 @@", `-const k = "${fake.github}";`, "+const k = env.K;", ""];
    expect(check(diff.join("\n"))).toEqual([]);
  });
});

describe("redactSecrets", () => {
  it("replaces every secret in a multi-line text and leaves the rest alone", () => {
    const text = [`token: ${fake.github}`, "plain line", 'password = "hunter2hunter2"'].join("\n");
    expect(redactSecrets(text)).toBe(
      ["token: [REDACTED GitHub token]", "plain line", 'password = "[REDACTED secret-looking assignment]"'].join("\n"),
    );
  });
});
