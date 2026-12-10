import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { LlmError, MAX_OUTPUT_TOKENS, MAX_RETRIES, parseJson, REQUEST_TIMEOUT_MS, type LlmClient } from "./client.js";
import { LlmReviewSchema } from "./schema.js";

/**
 * Claude via the Anthropic SDK. Credentials come from the environment (ANTHROPIC_API_KEY,
 * or an `ant auth login` profile); nothing is passed in code.
 * `options` exists for tests, which inject a fake fetch.
 */
export function anthropicClient(model: string, options: ConstructorParameters<typeof Anthropic>[0] = {}): LlmClient {
  const sdk = new Anthropic({ timeout: REQUEST_TIMEOUT_MS, maxRetries: MAX_RETRIES, ...options });

  return {
    provider: "anthropic",
    model,
    async complete(system, user) {
      let response;
      try {
        response = await sdk.beta.messages.create({
          model,
          max_tokens: MAX_OUTPUT_TOKENS,
          system,
          messages: [{ role: "user", content: user }],
          output_config: {
            // Structured output: generation is constrained to the schema's JSON shape.
            format: betaZodOutputFormat(LlmReviewSchema),
            // Code review is judgement-heavy; this model's default effort is "medium".
            effort: "high",
          },
          // If a safety classifier declines the request, the API re-runs it on a fallback
          // model Anthropic picks for that kind of decline, instead of returning nothing.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        });
      } catch (err) {
        throw classify(err);
      }

      // Check why generation stopped before trusting the content.
      if (response.stop_reason === "refusal") {
        throw new LlmError("refusal", `The model declined to review this PR (${response.stop_details?.category ?? "no category"}).`);
      }
      if (response.stop_reason === "max_tokens") {
        throw new LlmError("truncated", `The answer hit the ${MAX_OUTPUT_TOKENS}-token output limit and is incomplete.`);
      }
      const text = response.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
      return { data: parseJson(text), model: response.model };
    },
  };
}

/** Most specific first: every SDK error class extends APIError, so APIError must come last. */
function classify(err: unknown): LlmError {
  const message = err instanceof Error ? err.message : String(err);
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return new LlmError("auth", `Anthropic rejected the credentials: ${message}`, { cause: err });
  }
  if (err instanceof Anthropic.RateLimitError) return new LlmError("rate_limit", `Anthropic rate limit: ${message}`, { cause: err });
  if (err instanceof Anthropic.APIConnectionTimeoutError) return new LlmError("timeout", `Anthropic request timed out.`, { cause: err });
  if (err instanceof Anthropic.APIError) return new LlmError("unavailable", `Anthropic API error: ${message}`, { cause: err });
  // The SDK throws a plain error when no credentials are configured at all.
  if (/api[_ ]?key|auth/i.test(message)) return new LlmError("auth", message, { cause: err });
  return new LlmError("unavailable", message, { cause: err });
}
