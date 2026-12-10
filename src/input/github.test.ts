import { describe, expect, it } from "vitest";
import { describeGitHubError, parsePrUrl } from "./github.js";

describe("parsePrUrl", () => {
  it("reads owner, repo and number, with or without a trailing tab path", () => {
    expect(parsePrUrl("https://github.com/acme/payments-api/pull/42")).toEqual({ owner: "acme", repo: "payments-api", number: 42 });
    expect(parsePrUrl("https://github.com/acme/api/pull/7/files")).toEqual({ owner: "acme", repo: "api", number: 7 });
  });

  it("rejects anything that isn't a PR URL", () => {
    expect(() => parsePrUrl("https://github.com/acme/api/issues/7")).toThrow(/Not a GitHub pull request URL/);
    expect(() => parsePrUrl("https://evil.example/github.com/acme/api/pull/7")).toThrow();
  });
});

describe("describeGitHubError", () => {
  const ref = { owner: "acme", repo: "api", number: 7 };
  const withStatus = (status: number) => Object.assign(new Error("HttpError"), { status });

  it.each([
    [401, /rejected GITHUB_TOKEN/],
    [403, /rate limit/],
    [404, /not found.*private repository/],
    [406, /diff size limit/],
  ])("explains HTTP %i", (status, message) => {
    expect(describeGitHubError(withStatus(status), ref)).toMatch(message);
  });

  it("explains a timeout", () => {
    const timeout = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    expect(describeGitHubError(timeout, ref)).toMatch(/didn't answer within 30s/);
  });
});
