import { anthropicClient } from "./anthropic.js";
import { DEFAULT_MODELS, type LlmClient, type Provider } from "./client.js";
import { openaiClient } from "./openai.js";

/** The CLI's `--llm anthropic|openai` and `--model` end up here. */
export function createLlmClient(provider: Provider, model: string = DEFAULT_MODELS[provider]): LlmClient {
  return provider === "anthropic" ? anthropicClient(model) : openaiClient(model);
}

export { DEFAULT_MODELS, LlmError, type LlmClient, type Provider } from "./client.js";
export { runLlmReview, type LlmOutcome } from "./review.js";
export type { LlmReview, Risk } from "./schema.js";
