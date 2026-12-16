"use client";

import { Button } from "@zion/ui/components/button";
import { Checkbox, Input, Select, Textarea } from "@zion/ui/components/form";
import { Alert, EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import { cn, scrollRegion } from "@zion/ui/lib/utils";
import {
  AI_ATTACHMENT_MAX_BYTES,
  AI_ATTACHMENT_MEDIA_TYPE,
  AI_ATTACHMENTS_MAX_TOTAL_BYTES,
} from "@zion/validators";
import { ArrowUp, Loader2, Paperclip, Sparkles, Square, Wrench, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import {
  cancelReply,
  deleteConversation,
  renameConversation,
  updateConversation,
} from "@/app/ai-actions";
import { proposeMemory } from "@/app/knowledge-actions";
import { ActionForm } from "@/components/action-form";
import { Markdown } from "@/components/markdown";
import type { ActionState } from "@/lib/action-state";
import { formatTokens, formatUsd, label, TOOL_CALL_TONE } from "@/lib/format";
import type {
  AiModel,
  ChatAttachment,
  ChatMessage,
  ChatSource,
  ChatToolCall,
  ConversationDetail,
  ConversationHistory,
} from "@/lib/types";

type ToolStatus = ChatToolCall["status"];
type Outcome = { status: "completed" | "failed" | "cancelled"; error: { message: string } | null };

/** Events of the API's server-sent stream (see TurnEvent in @zion/ai). */
type StreamEvent =
  | { type: "start"; userMessageId: string; assistantMessageId: string; model: { name: string } }
  | { type: "text"; delta: string }
  | { type: "thinking" }
  | { type: "notice"; message: string }
  | { type: "sources"; sources: LiveSource[] }
  | { type: "tool_call"; callId: string; name: string }
  | {
      type: "tool_result";
      callId: string;
      name: string;
      status: ToolStatus;
      summary: string;
      approvalId: string | null;
    }
  | { type: "usage"; inputTokens: number; outputTokens: number; costUsd: number }
  | ({ type: "done" } & Outcome);

interface LiveSource {
  n: number;
  documentId: string;
  documentTitle: string;
  versionNumber: number;
  heading: string;
  page: number | null;
}

type Segment =
  | { kind: "text"; text: string }
  | {
      kind: "tool";
      callId: string;
      name: string;
      status: ToolStatus | null;
      summary: string;
      approvalId: string | null;
    };

/** The turn being streamed, shown until the saved version arrives from the server. */
interface Pending {
  text: string;
  files: { fileName: string; sizeBytes: number }[];
  userMessageId: string | null;
  assistantMessageId: string | null;
  modelName: string | null;
  segments: Segment[];
  notices: string[];
  sources: LiveSource[];
  thinking: boolean;
  usage: { inputTokens: number; outputTokens: number; costUsd: number } | null;
  done: Outcome | null;
}

interface DraftFile {
  fileName: string;
  mediaType: string;
  content: string;
  sizeBytes: number;
}

function apply(p: Pending, e: StreamEvent): Pending {
  switch (e.type) {
    case "start":
      return {
        ...p,
        userMessageId: e.userMessageId,
        assistantMessageId: e.assistantMessageId,
        modelName: e.model.name,
      };
    case "text": {
      const last = p.segments.at(-1);
      const segments =
        last?.kind === "text"
          ? [...p.segments.slice(0, -1), { ...last, text: last.text + e.delta }]
          : [...p.segments, { kind: "text" as const, text: e.delta }];
      return { ...p, segments, thinking: false };
    }
    case "thinking":
      return { ...p, thinking: true };
    case "notice":
      return { ...p, notices: [...p.notices, e.message] };
    case "sources":
      return { ...p, sources: e.sources };
    case "tool_call":
      return {
        ...p,
        thinking: false,
        segments: [
          ...p.segments,
          {
            kind: "tool",
            callId: e.callId,
            name: e.name,
            status: null,
            summary: "",
            approvalId: null,
          },
        ],
      };
    case "tool_result": {
      const known = p.segments.some((s) => s.kind === "tool" && s.callId === e.callId);
      const update = { status: e.status, summary: e.summary, approvalId: e.approvalId };
      return {
        ...p,
        segments: known
          ? p.segments.map((s) =>
              s.kind === "tool" && s.callId === e.callId ? { ...s, ...update } : s,
            )
          : [...p.segments, { kind: "tool", callId: e.callId, name: e.name, ...update }],
      };
    }
    case "usage":
      return { ...p, usage: e };
    case "done":
      return { ...p, thinking: false, done: { status: e.status, error: e.error } };
  }
}

const sizeLabel = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(bytes < 10_240 ? 1 : 0)} KB`;

export function Chat({
  orgSlug,
  conversation,
  history,
  models,
}: {
  orgSlug: string;
  conversation: ConversationDetail;
  history: ConversationHistory;
  models: AiModel[];
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [pending, setPending] = useState<Pending | null>(null);
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<DraftFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // The streamed turn is replaced by the saved one as soon as the refreshed history contains it.
  const settled =
    pending?.done != null &&
    history.messages.some((m) => m.id === pending.assistantMessageId && m.status !== "streaming");
  const live = settled ? null : pending;
  const busy = live !== null && live.done === null;
  const hidden = new Set([live?.userMessageId, live?.assistantMessageId]);
  const shown = history.messages.filter((m) => !hidden.has(m.id) && m.role !== "tool");
  const elsewhere = !busy && history.messages.some((m) => m.status === "streaming");

  const attachmentsByMessage = useMemo(
    () => groupBy(history.attachments, (a) => a.messageId),
    [history.attachments],
  );
  const sourcesByMessage = useMemo(
    () => groupBy(history.sources ?? [], (s) => s.messageId),
    [history.sources],
  );
  const toolCallsById = useMemo(
    () => new Map(history.toolCalls.map((t) => [`${t.messageId}:${t.providerCallId}`, t])),
    [history.toolCalls],
  );

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [live?.segments, live?.thinking, shown.length]);

  async function addFiles(list: FileList | null) {
    if (!list) return;
    const next = [...files];
    for (const file of Array.from(list)) {
      if (next.length >= 5) {
        setError("You can attach up to 5 files to a message.");
        break;
      }
      if (file.size > AI_ATTACHMENT_MAX_BYTES) {
        setError(`${file.name} is larger than 200 KB.`);
        continue;
      }
      if (file.type && !AI_ATTACHMENT_MEDIA_TYPE.test(file.type)) {
        setError(
          `${file.name}: only text files (code, Markdown, CSV, JSON, logs…) can be attached.`,
        );
        continue;
      }
      const content = await file.text();
      if (content.includes("\u0000")) {
        setError(`${file.name} looks like a binary file. Only text files can be attached.`);
        continue;
      }
      next.push({
        fileName: file.name,
        mediaType: file.type || "text/plain",
        content,
        sizeBytes: new TextEncoder().encode(content).length,
      });
    }
    if (next.reduce((n, f) => n + f.sizeBytes, 0) > AI_ATTACHMENTS_MAX_TOTAL_BYTES) {
      setError("Attachments are limited to 512 KB in total.");
      return;
    }
    setFiles(next);
  }

  async function send() {
    const text = draft.trim();
    if (!text || busy) return;
    const sent = files;
    setError(null);
    setDraft("");
    setFiles([]);
    setPending({
      text,
      files: sent.map(({ fileName, sizeBytes }) => ({ fileName, sizeBytes })),
      userMessageId: null,
      assistantMessageId: null,
      modelName: null,
      segments: [],
      notices: [],
      sources: [],
      thinking: false,
      usage: null,
      done: null,
    });
    const restore = (message: string) => {
      setPending(null);
      setDraft(text);
      setFiles(sent);
      setError(message);
    };

    let response: Response;
    try {
      response = await fetch(`/api/conversations/${conversation.id}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text,
          attachments: sent.map(({ fileName, mediaType, content }) => ({
            fileName,
            mediaType,
            content,
          })),
        }),
      });
    } catch {
      restore("Zion could not be reached. Check your connection and try again.");
      return;
    }
    if (response.status === 401) {
      router.push("/login");
      return;
    }
    if (!response.ok || !response.body) {
      const json = (await response.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      restore(json?.error?.message ?? "The message could not be sent.");
      return;
    }

    let finished = false;
    try {
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let index: number;
        while ((index = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          const data = block.split("\n").find((line) => line.startsWith("data: "));
          if (!data) continue; // keep-alive comments
          const event = JSON.parse(data.slice(6)) as StreamEvent;
          if (event.type === "done") finished = true;
          setPending((p) => (p ? apply(p, event) : p));
        }
      }
    } catch {
      // The connection dropped; handled below.
    }
    if (!finished) {
      setPending((p) =>
        p
          ? {
              ...p,
              done: {
                status: "failed",
                error: { message: "The connection was lost. Reload to see what was saved." },
              },
            }
          : p,
      );
    }
    setStopping(false);
    startTransition(() => router.refresh());
  }

  function stop() {
    setStopping(true);
    startTransition(async () => {
      const result = await cancelReply(conversation.id);
      if (result.error) setError(result.error);
      if (!busy) setStopping(false);
    });
  }

  return (
    <div className="flex flex-1 flex-col gap-6">
      <ConversationBar orgSlug={orgSlug} conversation={conversation} models={models} busy={busy} />

      <div className="grid flex-1 content-start gap-8" aria-live="polite">
        {shown.length === 0 && !live && (
          <EmptyState
            title="Start the conversation"
            description={
              conversation.environmentId && conversation.toolsEnabled
                ? `Ask about ${conversation.projectName}. The assistant can use approved MCP tools in ${conversation.environmentName}.`
                : `Ask about ${conversation.projectName}. Attach text files for extra context.`
            }
          />
        )}
        {shown.map((message) =>
          message.role === "user" ? (
            <UserBubble
              key={message.id}
              text={message.content}
              files={attachmentsByMessage.get(message.id) ?? []}
              sources={sourcesByMessage.get(message.id) ?? []}
              orgSlug={orgSlug}
            />
          ) : (
            <AssistantMessage
              key={message.id}
              message={message}
              orgSlug={orgSlug}
              projectId={conversation.canPost ? conversation.projectId : null}
              toolCall={(callId) => toolCallsById.get(`${message.id}:${callId}`)}
            />
          ),
        )}
        {live && (
          <>
            <UserBubble
              text={live.text}
              files={live.files}
              orgSlug={orgSlug}
              sources={live.sources.map((source) => ({ ...source, available: true }))}
            />
            <AssistantFrame
              meta={
                <>
                  {live.modelName ?? conversation.modelName}
                  {live.usage &&
                    ` · ${formatTokens(live.usage.inputTokens)} in · ${formatTokens(live.usage.outputTokens)} out · ${formatUsd(live.usage.costUsd)}`}
                </>
              }
            >
              {live.notices.map((notice) => (
                <p key={notice} className="mb-2 text-xs text-muted-foreground">
                  {notice}
                </p>
              ))}
              {live.segments.map((segment, i) =>
                segment.kind === "text" ? (
                  <Markdown key={i}>{segment.text}</Markdown>
                ) : (
                  <ToolItem key={segment.callId} orgSlug={orgSlug} {...segment} />
                ),
              )}
              {busy && (live.thinking || live.segments.length === 0) && (
                <p className="inline-flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  {live.thinking ? "Thinking…" : "Working…"}
                </p>
              )}
              {live.done && <Outcome outcome={live.done} />}
            </AssistantFrame>
          </>
        )}
        <div ref={endRef} />
      </div>

      {conversation.canPost ? (
        <div className="sticky bottom-0 grid gap-2 bg-gradient-to-t from-background from-70% to-transparent pt-6 pb-4">
          {error && <Alert>{error}</Alert>}
          {elsewhere && (
            <Alert tone="info">
              A reply is still being written in another window.{" "}
              <button type="button" className="underline" onClick={stop}>
                Stop it
              </button>
            </Alert>
          )}
          {files.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {files.map((file, i) => (
                <li
                  key={`${file.fileName}-${i}`}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-muted px-2 py-1 text-xs"
                >
                  {file.fileName} · {sizeLabel(file.sizeBytes)}
                  <button
                    type="button"
                    aria-label={`Remove ${file.fileName}`}
                    onClick={() => setFiles(files.filter((_, j) => j !== i))}
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form
            className="grid gap-1 rounded-2xl border border-border bg-surface p-2 shadow-elevated transition-colors focus-within:border-border-strong"
            onSubmit={(event) => {
              event.preventDefault();
              void send();
            }}
          >
            <input
              ref={fileRef}
              type="file"
              multiple
              hidden
              accept="text/*,.md,.csv,.json,.yaml,.yml,.xml,.sql,.log,.ts,.tsx,.js,.jsx,.py,.go,.rb,.java,.cs,.php,.sh"
              onChange={(event) => {
                void addFiles(event.target.files);
                event.target.value = "";
              }}
            />
            <Textarea
              aria-label="Message"
              value={draft}
              rows={Math.min(8, Math.max(1, draft.split("\n").length))}
              maxLength={50_000}
              placeholder={`Ask about ${conversation.projectName}…`}
              className="max-h-60 min-h-11 resize-none border-0 bg-transparent px-2 py-1.5 shadow-none hover:border-0 focus-visible:ring-0"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void send();
                }
              }}
            />
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Attach text files"
                disabled={busy}
                onClick={() => fileRef.current?.click()}
              >
                <Paperclip aria-hidden />
              </Button>
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                {conversation.modelName}
              </span>
              {busy ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={stop}
                  disabled={stopping}
                >
                  <Square aria-hidden /> {stopping ? "Stopping…" : "Stop"}
                </Button>
              ) : (
                <Button
                  type="submit"
                  size="icon"
                  aria-label="Send"
                  className="rounded-full"
                  disabled={!draft.trim()}
                >
                  <ArrowUp aria-hidden />
                </Button>
              )}
            </div>
          </form>
          <p className="text-center text-xs text-muted-foreground">
            Enter to send, Shift+Enter for a new line. Tool results and attachments are untrusted
            data; replies can be wrong, so check important facts.
          </p>
        </div>
      ) : (
        <Alert tone="info">
          {conversation.archivedAt
            ? "This conversation is archived. Restore it to continue."
            : conversation.isOwner
              ? "Your role cannot send messages to the AI assistant."
              : `Shared by ${conversation.createdByName ?? "a teammate"}. You can read it but not reply.`}
        </Alert>
      )}
    </div>
  );
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) map.set(key(item), [...(map.get(key(item)) ?? []), item]);
  return map;
}

function UserBubble({
  text,
  files,
  sources,
  orgSlug,
}: {
  text: string;
  files: Pick<ChatAttachment, "fileName" | "sizeBytes">[];
  sources: Pick<
    ChatSource,
    "n" | "documentId" | "documentTitle" | "versionNumber" | "heading" | "page" | "available"
  >[];
  orgSlug: string;
}) {
  return (
    <div className="ml-auto grid max-w-[85%] justify-items-end gap-1">
      <div className="rounded-2xl bg-muted px-4 py-2.5 text-sm whitespace-pre-wrap">{text}</div>
      {files.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {files.map((f) => `${f.fileName} (${sizeLabel(f.sizeBytes)})`).join(" · ")}
        </p>
      )}
      {sources.length > 0 && (
        <details className="max-w-full text-xs text-muted-foreground">
          <summary className="cursor-pointer text-right">
            {sources.length} knowledge source{sources.length === 1 ? "" : "s"} given to the
            assistant
          </summary>
          <ol className="mt-1 grid gap-0.5">
            {sources.map((s) => (
              <li key={s.n}>
                [{s.n}]{" "}
                {s.available && s.documentId ? (
                  <Link className="link" href={`/w/${orgSlug}/knowledge/documents/${s.documentId}`}>
                    {s.documentTitle}
                  </Link>
                ) : (
                  <span className="line-through">{s.documentTitle ?? "Removed document"}</span>
                )}
                {s.versionNumber && ` v${s.versionNumber}`}
                {s.heading && ` · ${s.heading}`}
                {s.page && ` · page ${s.page}`}
                {!s.available && " · no longer available"}
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}

function AssistantFrame({ meta, children }: { meta: ReactNode; children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <span
          aria-hidden
          className="flex size-5 items-center justify-center rounded-md bg-brand text-brand-foreground"
        >
          <Sparkles className="size-3" />
        </span>
        {meta}
      </p>
      <div className="min-w-0 text-sm leading-relaxed">{children}</div>
    </div>
  );
}

/** Proposes a fact from a reply; it becomes project memory only after someone verifies it. */
function RememberForm({ projectId, messageId }: { projectId: string; messageId: string }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button type="button" className="mt-2 text-xs link" onClick={() => setOpen(true)}>
        Save a fact as project memory…
      </button>
    );
  }
  return (
    <ActionForm
      action={proposeMemory.bind(null, projectId)}
      submitLabel="Propose"
      size="sm"
      className="mt-3 gap-2 border-t border-border pt-3"
      resetOnSuccess
    >
      <input type="hidden" name="sourceMessageId" value={messageId} />
      <Input
        name="statement"
        required
        maxLength={1000}
        placeholder="The fact to remember, in your words"
        aria-label="Fact to remember"
      />
      <p className="text-xs text-muted-foreground">
        A project manager verifies it before the assistant treats it as a fact.
      </p>
    </ActionForm>
  );
}

function AssistantMessage({
  message,
  orgSlug,
  projectId,
  toolCall,
}: {
  message: ChatMessage;
  orgSlug: string;
  projectId: string | null;
  toolCall: (callId: string) => ChatToolCall | undefined;
}) {
  const meta = [
    message.modelName,
    message.outputTokens != null &&
      `${formatTokens(message.inputTokens ?? 0)} in · ${formatTokens(message.outputTokens)} out`,
    message.costUsd != null && formatUsd(message.costUsd),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <AssistantFrame meta={meta}>
      {message.parts.map((part, i) => {
        if (part.type === "text") return <Markdown key={i}>{part.text}</Markdown>;
        if (part.type !== "tool_call") return null;
        const call = toolCall(part.id);
        return (
          <ToolItem
            key={part.id}
            orgSlug={orgSlug}
            name={part.name}
            status={call?.status ?? "skipped"}
            summary={call?.summary ?? "Not run."}
            approvalId={call?.approvalId ?? null}
            args={call?.arguments ?? part.input}
          />
        );
      })}
      {message.status === "streaming" && (
        <p className="text-sm text-muted-foreground">Being written in another window…</p>
      )}
      {message.status !== "streaming" && message.status !== "completed" && (
        <Outcome
          outcome={{
            status: message.status,
            error: message.errorMessage ? { message: message.errorMessage } : null,
          }}
        />
      )}
      {message.status === "completed" && message.parts.length === 0 && (
        <p className="text-sm text-muted-foreground">(No text in this reply.)</p>
      )}
      {projectId && message.status === "completed" && (
        <RememberForm projectId={projectId} messageId={message.id} />
      )}
    </AssistantFrame>
  );
}

function Outcome({ outcome }: { outcome: Outcome }) {
  if (outcome.status === "completed") return null;
  if (outcome.status === "cancelled")
    return <p className="mt-2 text-xs text-muted-foreground">Stopped.</p>;
  return <Alert className="mt-2">{outcome.error?.message ?? "The reply failed. Try again."}</Alert>;
}

function ToolItem({
  orgSlug,
  name,
  status,
  summary,
  approvalId,
  args,
}: {
  orgSlug: string;
  name: string;
  status: ToolStatus | null;
  summary: string;
  approvalId: string | null;
  args?: unknown;
}) {
  return (
    <div className="my-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Wrench className="size-3.5 text-muted-foreground" aria-hidden />
        <span className="font-mono">{name}</span>
        {status ? (
          <StatusBadge tone={TOOL_CALL_TONE[status]}>{label(status)}</StatusBadge>
        ) : (
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <Loader2 className="size-3 animate-spin" aria-hidden /> Running…
          </span>
        )}
        {status === "awaiting_approval" && approvalId && (
          <Link href={`/w/${orgSlug}/approvals`} className="link">
            Review in Approvals →
          </Link>
        )}
      </div>
      {summary && <p className="mt-1 text-muted-foreground">{summary}</p>}
      {args !== undefined && (
        <details className="mt-1">
          <summary className="cursor-pointer text-muted-foreground">Arguments</summary>
          <pre className="mt-1 overflow-x-auto font-mono" {...scrollRegion("Arguments")}>
            {JSON.stringify(args, null, 2)}
          </pre>
        </details>
      )}
    </div>
  );
}

function ConversationBar({
  orgSlug,
  conversation,
  models,
  busy,
}: {
  orgSlug: string;
  conversation: ConversationDetail;
  models: AiModel[];
  busy: boolean;
}) {
  const [working, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<ActionState>) =>
    startTransition(async () => {
      const result = await fn();
      setError(result.error ?? null);
    });
  const byProvider = groupBy(models, (m) => m.providerName);
  const currentUsable = models.some((m) => m.id === conversation.modelId);
  const disabled = busy || working || !conversation.isOwner;

  return (
    <div className="grid gap-2 rounded-lg border border-border bg-surface/60 px-3 py-2">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex max-w-full min-w-0 items-center gap-2">
          <span className="text-xs text-muted-foreground">Model</span>
          <Select
            aria-label="Model"
            className="h-8 w-auto max-w-full min-w-0 truncate"
            value={conversation.modelId}
            disabled={disabled}
            onChange={(event) =>
              run(() => updateConversation(conversation.id, { modelId: event.target.value }))
            }
          >
            {!currentUsable && (
              <option value={conversation.modelId} disabled>
                {conversation.modelName} (unavailable)
              </option>
            )}
            {[...byProvider].map(([provider, list]) => (
              <optgroup key={provider} label={provider}>
                {list.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </label>
        {conversation.environmentId && (
          <label className="flex items-center gap-2 text-xs">
            <Checkbox
              checked={conversation.toolsEnabled}
              disabled={disabled}
              onChange={(event) =>
                run(() =>
                  updateConversation(conversation.id, { toolsEnabled: event.target.checked }),
                )
              }
            />
            MCP tools in {conversation.environmentName}
          </label>
        )}
        <label className="flex items-center gap-2 text-xs">
          <Checkbox
            checked={conversation.knowledgeEnabled}
            disabled={disabled}
            onChange={(event) =>
              run(() =>
                updateConversation(conversation.id, { knowledgeEnabled: event.target.checked }),
              )
            }
          />
          Project knowledge
        </label>
        <label className="flex items-center gap-2 text-xs">
          <Checkbox
            checked={conversation.visibility === "project"}
            disabled={disabled}
            onChange={(event) =>
              run(() =>
                updateConversation(conversation.id, {
                  visibility: event.target.checked ? "project" : "private",
                }),
              )
            }
          />
          Share with the project team (read-only)
        </label>
        <span className="ml-auto text-xs text-muted-foreground">
          {conversation.messageCount} messages · {formatTokens(conversation.inputTokens)} in ·{" "}
          {formatTokens(conversation.outputTokens)} out · {formatUsd(conversation.costUsd)}
        </span>
      </div>
      {conversation.isOwner && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">More</summary>
          <div className="mt-2 flex flex-wrap items-end gap-3">
            <ActionForm
              action={renameConversation.bind(null, conversation.id)}
              submitLabel="Rename"
              size="sm"
              variant="outline"
              inline
              quiet
            >
              <Input
                aria-label="Title"
                name="title"
                defaultValue={conversation.title}
                maxLength={200}
                className="h-8 w-64"
              />
            </ActionForm>
            <Button
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() =>
                run(() =>
                  updateConversation(conversation.id, { archived: !conversation.archivedAt }),
                )
              }
            >
              {conversation.archivedAt ? "Restore" : "Archive"}
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={disabled}
              onClick={() => {
                if (
                  window.confirm(
                    "Delete this conversation and its messages? This cannot be undone.",
                  )
                )
                  run(() => deleteConversation(orgSlug, conversation.id));
              }}
            >
              Delete
            </Button>
          </div>
        </details>
      )}
      {error && <p className={cn("text-xs text-destructive")}>{error}</p>}
    </div>
  );
}
