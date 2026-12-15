import { AnthropicProvider } from "./anthropic";
import { OpenAIProvider } from "./openai";
import { SimulatedProvider } from "./simulated";
import type { ProviderFactory } from "./types";

export * from "./anthropic";
export * from "./catalogue";
export * from "./context";
export * from "./embeddings";
export * from "./errors";
export * from "./openai";
export * from "./pricing";
export * from "./render";
export * from "./service";
export * from "./simulated";
export * from "./types";

/** Real providers need a decrypted key; the simulated one needs none. */
export const createProvider: ProviderFactory = (kind, apiKey) => {
  if (kind === "simulated") return new SimulatedProvider();
  if (!apiKey) throw new Error(`${kind} provider needs an API key`);
  return kind === "anthropic" ? new AnthropicProvider(apiKey) : new OpenAIProvider(apiKey);
};
