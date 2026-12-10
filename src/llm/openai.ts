import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import { LlmError, MAX_OUTPUT_TOKENS, MAX_RETRIES, parseJson, REQUEST_TIMEOUT_MS, type LlmClient } from "./client.js";
import { LlmReviewSchema } from "./schema.js";

/**
 * ChatGPT models via the OpenAI SDK's Responses API. Credentials come from OPENAI_API_KEY.
 * `options` exists for tests, which inject a fake fetch.
 */
export function openaiClient(model: string, options: ConstructorParameters<typeof OpenAI>[0] = {}): LlmClient {
  let sdk: OpenAI;
  try {
    sdk = new OpenAI({ timeout: REQUEST_TIMEOUT_MS, maxRetries: MAX_RETRIES, ...options });
  } catch (err) {
    // The constructor throws when OPENAI_API_KEY is missing.
    throw new LlmError("auth", err instanceof Error ? err.message : String(err), { cause: err });
  }

  return {
    provider: "openai",
    model,
    async complete(system, user) {
      let response;
      try {
        response = await sdk.responses.create({
          model,
          instructions: system,
          input: user,
          max_output_tokens: MAX_OUTPUT_TOKENS,
          reasoning: { effort: "high" },
          // Structured output in strict mode: generation is constrained to the schema.
          text: { format: zodTextFormat(LlmReviewSchema, "pr_review") },
        });
      } catch (err) {
        throw classify(err);
      }

      if (response.status === "incomplete") {
        const reason = response.incomplete_details?.reason;
        if (reason === "max_output_tokens") {
          throw new LlmError("truncated", `The answer hit the ${MAX_OUTPUT_TOKENS}-token output limit and is incomplete.`);
        }
        if (reason === "content_filter") throw new LlmError("refusal", "OpenAI's content filter stopped the answer.");
        throw new LlmError("invalid_output", `The response is incomplete (${reason ?? "no reason given"}).`);
      }
      // A refusal comes back as a message part of type "refusal" instead of the JSON.
      for (const item of response.output) {
        if (item.type !== "message") continue;
        const refusal = item.content.find((c) => c.type === "refusal");
        if (refusal) throw new LlmError("refusal", `The model declined to review this PR: ${refusal.refusal}`);
      }
      // output_text: the SDK's concatenation of the answer's text parts.
      return { data: parseJson(response.output_text), model: response.model };
    },
  };
}

/** Most specific first: every SDK error class extends APIError, so APIError must come last. */
function classify(err: unknown): LlmError {
  const message = err instanceof Error ? err.message : String(err);
  if (err instanceof OpenAI.AuthenticationError || err instanceof OpenAI.PermissionDeniedError) {
    return new LlmError("auth", `OpenAI rejected the credentials: ${message}`, { cause: err });
  }
  if (err instanceof OpenAI.RateLimitError) return new LlmError("rate_limit", `OpenAI rate limit: ${message}`, { cause: err });
  if (err instanceof OpenAI.APIConnectionTimeoutError) return new LlmError("timeout", "OpenAI request timed out.", { cause: err });
  if (err instanceof OpenAI.APIError) return new LlmError("unavailable", `OpenAI API error: ${message}`, { cause: err });
  return new LlmError("unavailable", message, { cause: err });
}
