import type { ModelDefinition, ProviderKind } from "./types";

/**
 * Built-in model catalogue. Prices are USD per million tokens (standard tier) and are cost
 * estimates; organisations can edit them. Sources: Anthropic models table (cached 2026-11-03);
 * OpenAI pricing page (fetched 2026-12-15, short-context rates). OpenAI context windows are
 * capped at 272K, the boundary above which OpenAI charges long-context rates.
 */
export const CATALOGUE: readonly ModelDefinition[] = [
  {
    id: "claude-opus-5-5",
    provider: "anthropic",
    displayName: "Claude Opus 5.5",
    contextWindow: 1_000_000,
    maxOutputTokens: 64_000,
    supportsTools: true,
    pricing: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
    effort: "medium",
    refusalFallback: true,
    recommended: true,
  },
  {
    id: "claude-sonnet-5-5",
    provider: "anthropic",
    displayName: "Claude Sonnet 5.5",
    contextWindow: 1_000_000,
    maxOutputTokens: 64_000,
    supportsTools: true,
    pricing: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
    effort: "medium",
    refusalFallback: true,
    recommended: true,
  },
  {
    id: "claude-haiku-5-5",
    provider: "anthropic",
    displayName: "Claude Haiku 5.5",
    contextWindow: 1_000_000,
    maxOutputTokens: 64_000,
    supportsTools: true,
    // Prompts up to 100K tokens; longer prompts are billed higher by Anthropic.
    pricing: { input: 0.1, output: 0.5, cacheWrite: 0.125 },
    effort: "medium",
  },
  {
    id: "claude-fable-5-2",
    provider: "anthropic",
    displayName: "Claude Fable 5.2",
    contextWindow: 1_000_000,
    maxOutputTokens: 64_000,
    supportsTools: true,
    pricing: { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
    effort: "high",
    refusalFallback: true,
  },
  {
    id: "gpt-6.2-sol",
    provider: "openai",
    displayName: "GPT-6.2 Sol",
    contextWindow: 272_000,
    maxOutputTokens: 32_000,
    supportsTools: true,
    pricing: { input: 2, output: 10 },
    recommended: true,
  },
  {
    id: "gpt-6.1-terra",
    provider: "openai",
    displayName: "GPT-6.1 Terra",
    contextWindow: 272_000,
    maxOutputTokens: 32_000,
    supportsTools: true,
    pricing: { input: 1, output: 5 },
  },
  {
    id: "gpt-6-luna",
    provider: "openai",
    displayName: "GPT-6 Luna",
    contextWindow: 272_000,
    maxOutputTokens: 32_000,
    supportsTools: true,
    pricing: { input: 0.1, output: 0.5 },
  },
  {
    id: "gpt-6.3-astra",
    provider: "openai",
    displayName: "GPT-6.3 Astra",
    contextWindow: 272_000,
    maxOutputTokens: 32_000,
    supportsTools: true,
    pricing: { input: 8, output: 40 },
  },
  {
    id: "gpt-5.4-mini",
    provider: "openai",
    displayName: "GPT-5.4 mini",
    contextWindow: 272_000,
    maxOutputTokens: 32_000,
    supportsTools: true,
    pricing: { input: 0.75, output: 4.5 },
  },
  {
    id: "gpt-4.1-mini",
    provider: "openai",
    displayName: "GPT-4.1 mini",
    contextWindow: 272_000,
    maxOutputTokens: 32_768,
    supportsTools: true,
    pricing: { input: 0.4, output: 1.6 },
  },
  {
    id: "zion-simulated",
    provider: "simulated",
    displayName: "Simulated model (development only)",
    contextWindow: 200_000,
    maxOutputTokens: 4_000,
    supportsTools: true,
    pricing: { input: 0, output: 0 },
    recommended: true,
  },
];

export function catalogueFor(kind: ProviderKind): ModelDefinition[] {
  return CATALOGUE.filter((m) => m.provider === kind);
}

export function findCatalogueModel(kind: ProviderKind, id: string): ModelDefinition | undefined {
  return CATALOGUE.find((m) => m.provider === kind && m.id === id);
}
