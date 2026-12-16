/**
 * Provider-neutral AI types (blueprint §24). Adapters translate these to and from each provider's
 * SDK. Every tool call a model makes is returned to the caller, which runs it through the central
 * policy engine; adapters never execute tools or enable provider-native MCP.
 */

export const PROVIDER_KINDS = ["anthropic", "openai", "simulated"] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];

export interface ModelPricing {
  /** USD per million tokens. */
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
}

export interface ModelCapabilities {
  contextWindow: number;
  maxOutputTokens: number;
  supportsTools: boolean;
}

export interface ModelDefinition extends ModelCapabilities {
  id: string;
  provider: ProviderKind;
  displayName: string;
  pricing: ModelPricing;
  /** Anthropic `output_config.effort`. */
  effort?: "low" | "medium" | "high";
  /** Anthropic server-side refusal fallback (`fallbacks: "default"`). */
  refusalFallback?: boolean;
  /** Enabled when a provider is added; the first one becomes the organisation default. */
  recommended?: boolean;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /**
   * Structured-output tools only: the arguments the simulated provider submits (development and
   * tests). Real adapters never send this field.
   */
  simulatedArguments?: unknown;
}

/** One item of a conversation turn, in order. Tool results are untrusted data. */
export type Part =
  | { type: "text"; text: string }
  | { type: "tool_call"; id: string; name: string; arguments: unknown }
  | { type: "tool_result"; callId: string; name: string; content: string; isError: boolean };

/** Provider-native messages for exact replay to the same provider (keeps signed reasoning valid). */
export interface NativeTurn {
  provider: ProviderKind;
  messages: unknown[];
}

export interface ChatMessage {
  role: "user" | "assistant";
  parts: Part[];
  native?: NativeTurn | null;
}

export interface AIRequest {
  model: ModelDefinition;
  system: string;
  messages: ChatMessage[];
  tools: ToolDefinition[];
  maxOutputTokens?: number;
  signal?: AbortSignal;
}

export interface UsageEntry {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export type StopReason = "end" | "tool_use" | "max_tokens" | "refusal" | "other";

export interface AIResponse {
  /** Text and tool calls produced by this provider call, in order. */
  parts: Part[];
  /** Native messages to append for replay (null when the neutral parts are lossless). */
  native: unknown[] | null;
  stopReason: StopReason;
  /** One entry per model that ran (more than one after a refusal fallback). */
  usage: UsageEntry[];
  servedModel: string;
}

export type AIStreamEvent =
  | { type: "text"; delta: string }
  | { type: "thinking" }
  | { type: "tool_call"; id: string; name: string }
  | { type: "notice"; message: string }
  | { type: "done"; response: AIResponse };

export interface ToolResultInput {
  callId: string;
  name: string;
  content: string;
  isError: boolean;
}

export interface ConnectionResult {
  ok: boolean;
  /** Model ids the credential can use (first page of the provider's model list). */
  models: string[];
  error?: string;
}

export type ProviderFactory = (kind: ProviderKind, apiKey: string | null) => AIProvider;

export interface AIProvider {
  readonly id: ProviderKind;
  listModels(): Promise<ModelDefinition[]>;
  generate(request: AIRequest): Promise<AIResponse>;
  stream(request: AIRequest): AsyncIterable<AIStreamEvent>;
  validateConnection(): Promise<ConnectionResult>;
  getCapabilities(modelId: string): Promise<ModelCapabilities | null>;
  /** Native message(s) carrying tool results back to the model. */
  nativeToolResults(results: ToolResultInput[]): unknown[] | null;
}
