import { catalogueFor } from "./catalogue";
import { AIProviderError } from "./errors";
import { estimateTokens } from "./pricing";
import { renderPartsAsText, textOf } from "./render";
import type {
  AIProvider,
  AIRequest,
  AIResponse,
  AIStreamEvent,
  ConnectionResult,
  Part,
  ToolResultInput,
} from "./types";

/**
 * Deterministic simulated model for development and tests. It calls no external service and is
 * only available when ZION_ENABLE_SIMULATED_AI=true outside production. Commands in the user's
 * message drive it:
 *   /tool <name> <json>  request that tool with those arguments
 *   /tools               list the tools it was given
 *   /slow                stream slowly (to try cancellation)
 *   /fail                fail like an unavailable provider
 * Anything else gets a fixed reply that states how much context it received.
 */
/**
 * Separates retrieved knowledge from the user's own words and cites the first source, so local
 * runs show a grounded, cited reply without calling a model.
 */
function splitKnowledge(text: string): { question: string; citation: string | null } {
  const block = /^<knowledge_sources[^>]*>([\s\S]*?)<\/knowledge_sources>\s*/.exec(text);
  if (!block) return { question: text, citation: null };
  const first = /^\[(\d+)\] (.+)\n(.+)$/m.exec(block[1]!);
  return {
    question: text.slice(block[0].length).trim(),
    citation: first
      ? `From the project knowledge [${first[1]}] (${first[2]}): "${first[3]!.slice(0, 200)}"`
      : null,
  };
}

export class SimulatedProvider implements AIProvider {
  readonly id = "simulated" as const;

  constructor(private readonly options: { delayMs?: number } = {}) {}

  listModels() {
    return Promise.resolve(catalogueFor("simulated"));
  }

  getCapabilities() {
    const [model] = catalogueFor("simulated");
    return Promise.resolve(
      model
        ? {
            contextWindow: model.contextWindow,
            maxOutputTokens: model.maxOutputTokens,
            supportsTools: true,
          }
        : null,
    );
  }

  validateConnection(): Promise<ConnectionResult> {
    return Promise.resolve({ ok: true, models: catalogueFor("simulated").map((m) => m.id) });
  }

  nativeToolResults(_results: ToolResultInput[]): null {
    return null;
  }

  async generate(request: AIRequest): Promise<AIResponse> {
    for await (const event of this.stream(request)) {
      if (event.type === "done") return event.response;
    }
    throw new AIProviderError("PROVIDER_UNAVAILABLE");
  }

  async *stream(request: AIRequest): AsyncIterable<AIStreamEvent> {
    const messages = request.messages;
    const lastUserIndex = messages.findLastIndex((m) => m.role === "user");
    const { question: userText, citation } = splitKnowledge(
      lastUserIndex >= 0 ? textOf(messages[lastUserIndex]!).trim() : "",
    );
    const turn = messages.slice(lastUserIndex + 1).flatMap((m) => m.parts);
    const results = turn.filter(
      (p): p is Extract<Part, { type: "tool_result" }> => p.type === "tool_result",
    );
    const slow = userText.includes("/slow");
    const delay = slow ? 200 : (this.options.delayMs ?? 15);

    if (userText.includes("/fail"))
      throw new AIProviderError("PROVIDER_UNAVAILABLE", "simulated outage");

    let reply: string;
    const calls: Part[] = [];
    const toolMatch = /\/tool\s+(\S+)\s*(\{[\s\S]*?\})?(?=\s|$)/.exec(userText);
    // Structured output (investigations, classification): submit once any requested tool ran.
    const submit = request.tools.find((t) => t.simulatedArguments !== undefined);
    const submitted = results.filter((r) => r.name === submit?.name);
    if (submit && (results.length > 0 || !toolMatch)) {
      const malformed = userText.includes("/malformed") && submitted.length === 0;
      reply = malformed ? "Submitting." : "Submitting the result.";
      calls.push({
        type: "tool_call",
        id: `sim_${messages.length}_${submitted.length}_${submit.name}`,
        name: submit.name,
        arguments: malformed ? { summary: 42 } : submit.simulatedArguments,
      });
    } else if (results.length > 0) {
      reply = results
        .map(
          (r) =>
            `${r.name} ${r.isError ? "did not run" : "returned"}: ${r.content.replace(/\s+/g, " ").slice(0, 300)}`,
        )
        .join("\n\n");
      if (citation) reply += `\n\n${citation}`;
    } else if (toolMatch) {
      const name = toolMatch[1]!;
      let args: unknown;
      try {
        args = toolMatch[2] ? JSON.parse(toolMatch[2]) : {};
      } catch {
        args = { __invalid_json__: toolMatch[2] };
      }
      reply = `Calling ${name}.`;
      calls.push({
        type: "tool_call",
        id: `sim_${messages.length}_${name}`,
        name,
        arguments: args,
      });
    } else if (userText.includes("/tools")) {
      reply =
        request.tools.length > 0
          ? `Tools available here: ${request.tools.map((t) => t.name).join(", ")}.`
          : "No tools are available in this conversation.";
    } else {
      const earlier = lastUserIndex >= 0 ? lastUserIndex : 0;
      reply =
        `Simulated reply (no AI provider was called). I received ${earlier} earlier message` +
        `${earlier === 1 ? "" : "s"} and ${request.tools.length} tool` +
        `${request.tools.length === 1 ? "" : "s"}. You said: "${userText.slice(0, 200)}"` +
        (slow ? " — streaming slowly so you can try Stop." : "") +
        (citation ? `\n\n${citation}` : "");
      if (slow) reply += " " + "…".repeat(40);
    }

    const words = reply.split(/(\s+)/);
    for (const word of words) {
      if (request.signal?.aborted) throw new AIProviderError("CANCELLED");
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      if (word) yield { type: "text", delta: word };
    }
    for (const call of calls) {
      if (call.type === "tool_call") yield { type: "tool_call", id: call.id, name: call.name };
    }

    const promptText = request.system + messages.map((m) => renderPartsAsText(m.parts)).join("\n");
    yield {
      type: "done",
      response: {
        parts: [{ type: "text", text: reply }, ...calls],
        native: null,
        stopReason: calls.length > 0 ? "tool_use" : "end",
        usage: [
          {
            model: request.model.id,
            inputTokens: estimateTokens(promptText),
            outputTokens: estimateTokens(reply),
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
        ],
        servedModel: request.model.id,
      },
    };
  }
}
