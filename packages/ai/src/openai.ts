import OpenAI from "openai";
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";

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
} from "./types";

/**
 * OpenAI adapter (Chat Completions, streaming, function tools). Chat Completions keeps no hidden
 * reasoning state to replay, and the same request shape serves OpenAI-compatible endpoints later.
 * The base URL is fixed to OpenAI: no user-supplied endpoints (no SSRF surface).
 */
function toOpenAIMessages(system: string, messages: ChatMessage[]): ChatCompletionMessageParam[] {
  const out: ChatCompletionMessageParam[] = [{ role: "system", content: system }];
  for (const message of messages) {
    if (message.native?.provider === "openai" && message.native.messages.length > 0) {
      out.push(...(message.native.messages as ChatCompletionMessageParam[]));
      continue;
    }
    const text = renderPartsAsText(message.parts);
    if (text) out.push({ role: message.role, content: text });
  }
  return out;
}

interface PendingCall {
  id: string;
  name: string;
  args: string;
}

export class OpenAIProvider implements AIProvider {
  readonly id = "openai" as const;
  private readonly client: OpenAI;

  constructor(apiKey: string, options: { timeoutMs?: number; fetch?: typeof fetch } = {}) {
    this.client = new OpenAI({
      apiKey,
      maxRetries: 2,
      timeout: options.timeoutMs ?? 10 * 60 * 1000,
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
  }

  listModels() {
    return Promise.resolve(catalogueFor("openai"));
  }

  getCapabilities(modelId: string) {
    const model = findCatalogueModel("openai", modelId);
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
      const page = await this.client.models.list();
      return { ok: true, models: page.data.map((m) => m.id) };
    } catch (error) {
      const mapped = mapSdkError(error, OpenAI);
      return { ok: false, models: [], error: mapped.message };
    }
  }

  nativeToolResults(results: ToolResultInput[]): unknown[] {
    return results.map((r): ChatCompletionMessageParam => ({
      role: "tool",
      tool_call_id: r.callId,
      content: r.isError ? `Error: ${r.content}` : r.content,
    }));
  }

  async generate(request: AIRequest): Promise<AIResponse> {
    for await (const event of this.stream(request)) {
      if (event.type === "done") return event.response;
    }
    throw new AIProviderError("PROVIDER_UNAVAILABLE", "stream ended without a response");
  }

  async *stream(request: AIRequest): AsyncIterable<AIStreamEvent> {
    const { model } = request;
    const tools: ChatCompletionTool[] = [...request.tools]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((t) => ({
        type: "function",
        function: { name: t.name, description: t.description, parameters: t.inputSchema },
      }));

    try {
      const stream = await this.client.chat.completions.create(
        {
          model: model.id,
          messages: toOpenAIMessages(request.system, request.messages),
          ...(tools.length > 0 ? { tools } : {}),
          max_completion_tokens: Math.min(
            request.maxOutputTokens ?? model.maxOutputTokens,
            model.maxOutputTokens,
          ),
          stream: true,
          stream_options: { include_usage: true },
        },
        { signal: request.signal },
      );

      let text = "";
      let finish: string | null = null;
      let servedModel = model.id;
      let usage = { prompt: 0, completion: 0, cached: 0 };
      const calls = new Map<number, PendingCall>();

      for await (const chunk of stream) {
        if (chunk.model) servedModel = chunk.model;
        if (chunk.usage) {
          usage = {
            prompt: chunk.usage.prompt_tokens,
            completion: chunk.usage.completion_tokens,
            cached: chunk.usage.prompt_tokens_details?.cached_tokens ?? 0,
          };
        }
        const choice = chunk.choices[0];
        if (!choice) continue;
        if (choice.delta?.content) {
          text += choice.delta.content;
          yield { type: "text", delta: choice.delta.content };
        }
        for (const delta of choice.delta?.tool_calls ?? []) {
          let call = calls.get(delta.index);
          if (!call) {
            call = { id: delta.id ?? `call_${delta.index}`, name: "", args: "" };
            calls.set(delta.index, call);
          }
          if (delta.id) call.id = delta.id;
          if (delta.function?.name) {
            const announce = call.name === "";
            call.name += delta.function.name;
            if (announce) yield { type: "tool_call", id: call.id, name: call.name };
          }
          if (delta.function?.arguments) call.args += delta.function.arguments;
        }
        if (choice.finish_reason) finish = choice.finish_reason;
      }

      const parts: Part[] = [];
      if (text) parts.push({ type: "text", text });
      const ordered = [...calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => call);
      for (const call of ordered) {
        let args: unknown;
        try {
          args = call.args ? JSON.parse(call.args) : {};
        } catch {
          // Unparseable arguments are passed on as-is; validation rejects them before any execution.
          args = { __invalid_json__: call.args.slice(0, 2000) };
        }
        parts.push({ type: "tool_call", id: call.id, name: call.name, arguments: args });
      }

      const stopReason: StopReason =
        finish === "tool_calls" && ordered.length > 0
          ? "tool_use"
          : finish === "stop"
            ? "end"
            : finish === "length"
              ? "max_tokens"
              : finish === "content_filter"
                ? "refusal"
                : "other";

      const native: ChatCompletionMessageParam[] = [
        {
          role: "assistant",
          content: text || null,
          ...(ordered.length > 0
            ? {
                tool_calls: ordered.map((c) => ({
                  id: c.id,
                  type: "function" as const,
                  function: { name: c.name, arguments: c.args || "{}" },
                })),
              }
            : {}),
        },
      ];

      yield {
        type: "done",
        response: {
          parts,
          native,
          stopReason,
          usage: [
            {
              model: servedModel,
              inputTokens: Math.max(0, usage.prompt - usage.cached),
              outputTokens: usage.completion,
              cacheReadTokens: usage.cached,
              cacheWriteTokens: 0,
            },
          ],
          servedModel,
        },
      };
    } catch (error) {
      throw mapSdkError(error, OpenAI);
    }
  }
}
