import { describe, expect, it } from "vitest";
import { LlmError } from "./client.js";
import { openaiClient } from "./openai.js";
import { fakeFetch, VALID_REVIEW } from "./test-helpers.js";

const response = (content: unknown[], overrides: Record<string, unknown> = {}) => ({
  id: "resp_1",
  object: "response",
  created_at: 0,
  status: "completed",
  model: "gpt-6.2-astra",
  output: [{ type: "message", id: "msg_1", status: "completed", role: "assistant", content }],
  incomplete_details: null,
  error: null,
  usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150 },
  ...overrides,
});
const json = (data: unknown) => ({ type: "output_text", text: JSON.stringify(data), annotations: [] });

const client = (fake: ReturnType<typeof fakeFetch>) =>
  openaiClient("gpt-6.2-astra", { apiKey: "test-key", fetch: fake.fetch, maxRetries: 0 });

async function failure(promise: Promise<unknown>): Promise<LlmError> {
  const err = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LlmError);
  return err as LlmError;
}

describe("openaiClient", () => {
  it("sends a strict structured-output request and returns the parsed answer", async () => {
    const fake = fakeFetch(200, response([json(VALID_REVIEW)]));
    const answer = await client(fake).complete("system text", "user text");

    expect(answer).toEqual({ data: VALID_REVIEW, model: "gpt-6.2-astra" });
    expect(fake.requests[0]!.url).toMatch(/\/responses$/);
    expect(fake.requests[0]!.body).toMatchObject({
      model: "gpt-6.2-astra",
      instructions: "system text",
      input: "user text",
      reasoning: { effort: "high" },
      text: { format: { type: "json_schema", name: "pr_review", strict: true } },
    });
  });

  it("turns a refusal part into an LlmError", async () => {
    const fake = fakeFetch(200, response([{ type: "refusal", refusal: "I can't help with that." }]));
    const err = await failure(client(fake).complete("s", "u"));
    expect(err).toMatchObject({ kind: "refusal" });
    expect(err.message).toContain("I can't help with that.");
  });

  it("reports an answer cut off by the output limit, even with partial JSON in it", async () => {
    const cut = response([{ type: "output_text", text: '{"summary": "Adds', annotations: [] }], {
      status: "incomplete",
      incomplete_details: { reason: "max_output_tokens" },
    });
    expect((await failure(client(fakeFetch(200, cut)).complete("s", "u"))).kind).toBe("truncated");
  });

  it("reports text that isn't JSON as invalid output", async () => {
    const fake = fakeFetch(200, response([{ type: "output_text", text: "Looks good to me!", annotations: [] }]));
    expect((await failure(client(fake).complete("s", "u"))).kind).toBe("invalid_output");
  });

  it("reports a missing API key as an auth error", () => {
    const saved = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      expect(() => openaiClient("gpt-6.2-astra")).toThrow(expect.objectContaining({ kind: "auth" }));
    } finally {
      if (saved !== undefined) process.env.OPENAI_API_KEY = saved;
    }
  });

  it.each([
    [401, "auth"],
    [429, "rate_limit"],
    [503, "unavailable"],
  ])("classifies HTTP %i as %s", async (status, kind) => {
    const fake = fakeFetch(status, { error: { message: "nope", type: "error" } });
    expect((await failure(client(fake).complete("s", "u"))).kind).toBe(kind);
  });
});
