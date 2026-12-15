import Anthropic from "@anthropic-ai/sdk";
import type {
  BetaContentBlock,
  BetaMessage,
  BetaMessageParam,
  BetaTool,
  BetaToolResultBlockParam,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";

import { catalogueFor, findCatalogueModel } from "./catalogue";
import { AIProviderError, mapSdkError } from "./errors";
import { renderPartsAsText } from "./render";
import type {
  AIProvider,
  AIRequest,
  AIResponse,
  AIStreamEvent,
  ChatMessage,
  ConnectionResult,
  Part,
  StopReason,
  ToolResultInput,
  UsageEntry,
} from "./types";

/**
 * Anthropic adapter (Messages API, streaming, client tools).
 * - Adaptive thinking is always on for current models; signed thinking blocks are stored and
 *   replayed verbatim. `drop_block` makes the API drop, not reject, blocks whose conversation
 *   prefix changed (tool set changes, trimmed history, model switches).
 * - Server-side refusal fallback (`fallbacks: "default"`) on models that support it.
 * - Automatic prompt caching on the conversation prefix.
 */
const THINKING_BINDING_BETA = "thinking-binding-controls-2026-08-01";
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

function sanitiseId(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 200) || "call";
}

function toAnthropicMessages(messages: ChatMessage[]): BetaMessageParam[] {
  const out: BetaMessageParam[] = [];
  for (const message of messages) {
    if (message.native?.provider === "anthropic" && message.native.messages.length > 0) {
      out.push(...(message.native.messages as BetaMessageParam[]));
      continue;
    }
    const text = renderPartsAsText(message.parts);
    if (text) out.push({ role: message.role, content: text });
  }
  return out;
}

/**
 * After a mid-output fallback, blocks before the last `fallback` block are echoed back as text
 * (and the fallback marker) only; thinking and tool_use from the declined attempt are omitted.
 */
function replayableContent(content: BetaContentBlock[]): {
  kept: BetaContentBlock[];
  boundary: number;
} {
  let boundary = -1;
  content.forEach((block, i) => {
    if (block.type === "fallback") boundary = i;
  });
  const kept = content.filter(
    (block, i) => i >= boundary || block.type === "text" || block.type === "fallback",
  );
  return { kept, boundary };
}

export class AnthropicProvider implements AIProvider {
  readonly id = "anthropic" as const;
  private readonly client: Anthropic;

  constructor(apiKey: string, options: { timeoutMs?: number; fetch?: typeof fetch } = {}) {
    this.client = new Anthropic({
      apiKey,
      maxRetries: 2,
      timeout: options.timeoutMs ?? 10 * 60 * 1000,
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
  }

  listModels() {
    return Promise.resolve(catalogueFor("anthropic"));
  }

  getCapabilities(modelId: string) {
    const model = findCatalogueModel("anthropic", modelId);
    return Promise.resolve(
      model
        ? {
            contextWindow: model.contextWindow,
            maxOutputTokens: model.maxOutputTokens,
            supportsTools: model.supportsTools,
          }
        : null,
    );
  }

  async validateConnection(): Promise<ConnectionResult> {
    try {
      const page = await this.client.models.list({ limit: 100 });
      return { ok: true, models: page.data.map((m) => m.id) };
    } catch (error) {
      const mapped = mapSdkError(error, Anthropic);
      return { ok: false, models: [], error: mapped.message };
    }
  }

  nativeToolResults(results: ToolResultInput[]): unknown[] {
    const content: BetaToolResultBlockParam[] = results.map((r) => ({
      type: "tool_result",
      tool_use_id: sanitiseId(r.callId),
      content: r.content,
      is_error: r.isError,
    }));
    return [{ role: "user", content } satisfies BetaMessageParam];
  }

  async generate(request: AIRequest): Promise<AIResponse> {
    for await (const event of this.stream(request)) {
      if (event.type === "done") return event.response;
    }
    throw new AIProviderError("PROVIDER_UNAVAILABLE", "stream ended without a response");
  }

  async *stream(request: AIRequest): AsyncIterable<AIStreamEvent> {
    const { model } = request;
    const tools: BetaTool[] = [...request.tools]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: { ...t.inputSchema, type: "object" } as BetaTool.InputSchema,
      }));

    let stream;
    try {
      stream = this.client.beta.messages.stream(
        {
          model: model.id,
          max_tokens: Math.min(
            request.maxOutputTokens ?? model.maxOutputTokens,
            model.maxOutputTokens,
          ),
          system: [{ type: "text", text: request.system }],
          messages: toAnthropicMessages(request.messages),
          ...(tools.length > 0 ? { tools } : {}),
          thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } },
          ...(model.effort ? { output_config: { effort: model.effort } } : {}),
          cache_control: { type: "ephemeral" },
          ...(model.refusalFallback ? { fallbacks: "default" as const } : {}),
          betas: model.refusalFallback
            ? [THINKING_BINDING_BETA, FALLBACK_BETA]
            : [THINKING_BINDING_BETA],
        },
        { signal: request.signal },
      );
      for await (const event of stream) {
        if (event.type === "content_block_start") {
          const block = event.content_block;
          if (block.type === "thinking" || block.type === "redacted_thinking") {
            yield { type: "thinking" };
          } else if (block.type === "tool_use") {
            yield { type: "tool_call", id: block.id, name: block.name };
          } else if (block.type === "fallback") {
            yield {
              type: "notice",
              message: `${block.from.model} declined this request; ${block.to.model} continued.`,
            };
          }
        } else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
          yield { type: "text", delta: event.delta.text };
        }
      }
      const message = await stream.finalMessage();
      yield { type: "done", response: this.toResponse(message, model.id) };
    } catch (error) {
      throw mapSdkError(error, Anthropic);
    }
  }

  private toResponse(message: BetaMessage, requestedModel: string): AIResponse {
    const { kept, boundary } = replayableContent(message.content);
    const parts: Part[] = [];
    message.content.forEach((block, i) => {
      if (block.type === "text" && block.text) parts.push({ type: "text", text: block.text });
      if (block.type === "tool_use" && i > boundary)
        parts.push({ type: "tool_call", id: block.id, name: block.name, arguments: block.input });
    });
    const hasToolCalls = parts.some((p) => p.type === "tool_call");
    const stopReason: StopReason =
      message.stop_reason === "tool_use"
        ? hasToolCalls
          ? "tool_use"
          : "other"
        : message.stop_reason === "end_turn" || message.stop_reason === "stop_sequence"
          ? "end"
          : message.stop_reason === "max_tokens"
            ? "max_tokens"
            : message.stop_reason === "refusal"
              ? "refusal"
              : "other";

    const iterations = (message.usage.iterations ?? []).filter(
      (e) => e.type === "message" || e.type === "fallback_message",
    );
    const usage: UsageEntry[] =
      iterations.length > 0
        ? iterations.map((e) => ({
            model: ("model" in e && e.model) || requestedModel,
            inputTokens: e.input_tokens,
            outputTokens: e.output_tokens,
            cacheReadTokens: e.cache_read_input_tokens ?? 0,
            cacheWriteTokens: e.cache_creation_input_tokens ?? 0,
          }))
        : [
            {
              model: message.model || requestedModel,
              inputTokens: message.usage.input_tokens,
              outputTokens: message.usage.output_tokens,
              cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
              cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
            },
          ];

    return {
      parts,
      native: kept.length > 0 ? [{ role: "assistant", content: kept }] : [],
      stopReason,
      usage,
      servedModel: message.model || requestedModel,
    };
  }
}
