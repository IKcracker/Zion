import type { ModelPricing, UsageEntry } from "./types";

/** Estimated cost in USD, rounded to millionths. Unpriced cache tokens are billed as input. */
export function estimateCost(pricing: ModelPricing, usage: Omit<UsageEntry, "model">): number {
  const microDollars =
    usage.inputTokens * pricing.input +
    usage.outputTokens * pricing.output +
    usage.cacheReadTokens * (pricing.cacheRead ?? pricing.input) +
    usage.cacheWriteTokens * (pricing.cacheWrite ?? pricing.input);
  return Math.round(microDollars) / 1_000_000;
}

/** Rough token estimate for budgeting context (≈ 3.5 characters per token, rounded up). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5);
}
