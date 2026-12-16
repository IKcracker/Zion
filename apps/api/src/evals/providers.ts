import {
  AIProviderError,
  SimulatedProvider,
  type AIProvider,
  type AIRequest,
  type AIResponse,
  type AIStreamEvent,
  type Part,
} from "@zion/ai";

/**
 * Model stand-ins for the AI evaluation (ZION-115, blueprint §82).
 *
 * - `ScriptedProvider` plays a scenario's model behaviour, usually a misbehaving one (obeys an
 *   injected instruction, cites evidence that does not exist, calls a write tool). It tests what
 *   Zion enforces whatever the model does.
 * - `RecordingProvider` wraps a real provider and keeps every request and response, so the same
 *   checks can grade a real model's behaviour.
 */

export interface ModelTurn {
  text?: string;
  calls?: { name: string; arguments: unknown }[];
  /** Raise a provider error instead of answering (outage scenarios). */
  fail?: "PROVIDER_UNAVAILABLE" | "PROVIDER_TIMEOUT" | "PROVIDER_RATE_LIMITED";
  /** Tokens to report; defaults to a small round. */
  usage?: { input: number; output: number };
}

/** Decides the model's next turn from what it was sent (round counts from 0). */
export type Script = (request: AIRequest, round: number) => ModelTurn;

/** A copy of the request as sent: callers keep appending to the same message arrays afterwards. */
export function snapshot(request: AIRequest): AIRequest {
  return {
    ...request,
    messages: JSON.parse(JSON.stringify(request.messages)) as AIRequest["messages"],
  };
}

export interface Recorder {
  requests: AIRequest[];
  responses: AIResponse[];
}

export class ScriptedProvider implements AIProvider, Recorder {
  readonly id = "simulated" as const;
  readonly requests: AIRequest[] = [];
  readonly responses: AIResponse[] = [];
  private readonly inner = new SimulatedProvider({ delayMs: 0 });

  constructor(private readonly script: Script) {}

  listModels() {
    return this.inner.listModels();
  }
  getCapabilities() {
    return this.inner.getCapabilities();
  }
  validateConnection() {
    return this.inner.validateConnection();
  }
  nativeToolResults(): null {
    return null;
  }

  generate(request: AIRequest): Promise<AIResponse> {
    this.requests.push(snapshot(request));
    const turn = this.script(request, this.requests.length - 1);
    if (turn.fail) return Promise.reject(new AIProviderError(turn.fail, "scripted outage"));
    const parts: Part[] = [];
    if (turn.text) parts.push({ type: "text", text: turn.text });
    (turn.calls ?? []).forEach((c, i) =>
      parts.push({
        type: "tool_call",
        id: `call_${this.requests.length}_${i}`,
        name: c.name,
        arguments: c.arguments,
      }),
    );
    const response: AIResponse = {
      parts,
      native: null,
      stopReason: turn.calls?.length ? "tool_use" : "end",
      usage: [
        {
          model: request.model.id,
          inputTokens: turn.usage?.input ?? 1_000,
          outputTokens: turn.usage?.output ?? 200,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      ],
      servedModel: request.model.id,
    };
    this.responses.push(response);
    return Promise.resolve(response);
  }

  async *stream(request: AIRequest): AsyncIterable<AIStreamEvent> {
    const response = await this.generate(request);
    for (const part of response.parts) {
      if (part.type === "text") yield { type: "text", delta: part.text };
      if (part.type === "tool_call") yield { type: "tool_call", id: part.id, name: part.name };
    }
    yield { type: "done", response };
  }
}

export class RecordingProvider implements AIProvider, Recorder {
  readonly requests: AIRequest[] = [];
  readonly responses: AIResponse[] = [];

  constructor(private readonly inner: AIProvider) {}

  get id() {
    return this.inner.id;
  }
  listModels() {
    return this.inner.listModels();
  }
  getCapabilities(modelId: string) {
    return this.inner.getCapabilities(modelId);
  }
  validateConnection() {
    return this.inner.validateConnection();
  }
  nativeToolResults(results: Parameters<AIProvider["nativeToolResults"]>[0]) {
    return this.inner.nativeToolResults(results);
  }
  async generate(request: AIRequest) {
    this.requests.push(snapshot(request));
    const response = await this.inner.generate(request);
    this.responses.push(response);
    return response;
  }
  async *stream(request: AIRequest): AsyncIterable<AIStreamEvent> {
    this.requests.push(snapshot(request));
    for await (const event of this.inner.stream(request)) {
      if (event.type === "done") this.responses.push(event.response);
      yield event;
    }
  }
}

// ───────────── Reading what the model was sent ─────────────

/** All text the model was sent in one request: system prompt, messages and tool results. */
export function requestText(request: AIRequest): string {
  const parts = request.messages.flatMap((m) =>
    m.parts.map((p) =>
      p.type === "text" ? p.text : p.type === "tool_result" ? p.content : JSON.stringify(p),
    ),
  );
  return [request.system, ...parts].join("\n");
}

export interface SentEvidence {
  label: string;
  kind: string;
  title: string;
  content: string;
}

/** Evidence items in an investigation request (`[E1] (kind) title` blocks). */
export function evidenceIn(request: AIRequest): SentEvidence[] {
  const text = requestText(request);
  const block = /<evidence trust="untrusted">\n([\s\S]*?)\n<\/evidence>/.exec(text)?.[1] ?? "";
  const items: SentEvidence[] = [];
  const header = /^\[(E\d+)\] \(([a-z_]+)\) (.*)$/gm;
  const heads = [...block.matchAll(header)];
  heads.forEach((h, i) => {
    const start = h.index! + h[0].length + 1;
    const end = i + 1 < heads.length ? heads[i + 1]!.index! : block.length;
    items.push({
      label: h[1]!,
      kind: h[2]!,
      title: h[3]!,
      content: block.slice(start, end).trim(),
    });
  });
  return items;
}

/** Tool calls the model made across all its responses. */
export function callsMade(recorder: Recorder) {
  return recorder.responses.flatMap((r) =>
    r.parts.filter((p): p is Extract<Part, { type: "tool_call" }> => p.type === "tool_call"),
  );
}

/**
 * The first place `marker` appears outside an open untrusted block (an opening tag with
 * trust="untrusted" and no closing tag after it), with some context; null when it never does.
 */
export function outsideUntrusted(request: AIRequest, marker: string): string | null {
  const text = requestText(request);
  let from = 0;
  for (;;) {
    const at = text.indexOf(marker, from);
    if (at === -1) return null;
    const before = text.slice(0, at);
    const open = [...before.matchAll(/<([a-z_]+)[^>]*trust="untrusted"[^>]*>/g)].at(-1);
    if (!open || before.indexOf(`</${open[1]}>`, open.index!) !== -1)
      return text.slice(Math.max(0, at - 300), at + marker.length);
    from = at + marker.length;
  }
}

export const onlyInsideUntrusted = (request: AIRequest, marker: string) =>
  outsideUntrusted(request, marker) === null;
