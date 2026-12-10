import { describe, expect, it } from "vitest";
import { parseDiff } from "../input/diff-parser.js";
import { added } from "../rules/test-helpers.js";
import { LlmError, type LlmClient } from "./client.js";
import { groundReferences, runLlmReview } from "./review.js";
import { VALID_REVIEW } from "./test-helpers.js";

const files = parseDiff(added("src/orders.ts", "app.get('/orders', async () => {", "  await fetch(PAYMENTS_URL);", "});"));
const input = { title: "Add orders", body: "", files, checks: [], findings: [] };

/** A client that returns a fixed answer, or throws, without any network. */
function fakeClient(answer: unknown, model = "claude-opus-5-5"): LlmClient & { prompts: string[] } {
  const prompts: string[] = [];
  return {
    provider: "anthropic",
    model: "claude-opus-5-5",
    prompts,
    async complete(_system, user) {
      prompts.push(user);
      if (answer instanceof Error) throw answer;
      return { data: answer, model };
    },
  };
}

describe("runLlmReview", () => {
  it("returns the validated review and which model answered", async () => {
    const outcome = await runLlmReview(fakeClient(VALID_REVIEW, "claude-opus-4-8"), input);
    expect(outcome).toEqual({
      status: "ok",
      review: VALID_REVIEW,
      provider: "anthropic",
      model: "claude-opus-4-8",
      requestedModel: "claude-opus-5-5",
      omittedFiles: [],
      ungroundedRefs: 0,
    });
  });

  it("rejects an answer that doesn't match the schema, saying where", async () => {
    const bad = { ...VALID_REVIEW, confidence: "very high", risks: "none" };
    const outcome = await runLlmReview(fakeClient(bad), input);
    expect(outcome).toMatchObject({ status: "error", kind: "invalid_output" });
    expect(outcome.status === "error" && outcome.reason).toMatch(/risks: .*confidence: /);
  });

  it("passes provider errors through with their kind", async () => {
    const outcome = await runLlmReview(fakeClient(new LlmError("rate_limit", "slow down")), input);
    expect(outcome).toEqual({ status: "error", kind: "rate_limit", reason: "slow down", provider: "anthropic", model: "claude-opus-5-5" });
  });

  it("treats an unexpected exception as the provider being unavailable", async () => {
    const outcome = await runLlmReview(fakeClient(new TypeError("fetch failed")), input);
    expect(outcome).toMatchObject({ status: "error", kind: "unavailable", reason: "fetch failed" });
  });
});

describe("groundReferences", () => {
  const risk = VALID_REVIEW.risks[0]!;

  it("keeps references to files and lines the diff shows", () => {
    expect(groundReferences(VALID_REVIEW, files)).toEqual({ review: VALID_REVIEW, ungroundedRefs: 0 });
  });

  it("removes a reference to a file that isn't in the diff, but keeps the risk", () => {
    const review = { ...VALID_REVIEW, risks: [{ ...risk, file: "src/payments/client.ts", line: 10 }] };
    const grounded = groundReferences(review, files);
    expect(grounded.ungroundedRefs).toBe(1);
    expect(grounded.review.risks[0]).toMatchObject({ title: risk.title, file: null, line: null });
  });

  it("removes a line number outside the lines the diff shows, keeping the file", () => {
    const review = { ...VALID_REVIEW, risks: [{ ...risk, line: 99 }] };
    const grounded = groundReferences(review, files);
    expect(grounded.ungroundedRefs).toBe(1);
    expect(grounded.review.risks[0]).toMatchObject({ file: "src/orders.ts", line: null });
  });
});
