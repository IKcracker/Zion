import { StatusBadge } from "@zion/ui/components/status-badge";
import { cn } from "@zion/ui/lib/utils";
import { BookOpen, FolderKanban, Gauge, Server, ShieldCheck, Wrench } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { formatTokens, formatUsd, label, TOOL_CALL_TONE } from "@/lib/format";
import type { ConversationDetail, ConversationHistory } from "@/lib/types";

function Section({
  title,
  icon: Icon,
  children,
  count,
}: {
  title: string;
  icon: typeof BookOpen;
  children: ReactNode;
  count?: number;
}) {
  return (
    <details open className="group border-b border-border">
      <summary className="flex h-10 cursor-pointer list-none items-center gap-2 px-4 text-[13px] font-medium marker:hidden hover:bg-muted/40 [&::-webkit-details-marker]:hidden">
        <Icon aria-hidden className="size-4 text-muted-foreground" />
        <span className="flex-1">{title}</span>
        {count !== undefined && (
          <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
        )}
      </summary>
      <div className="px-4 pb-4">{children}</div>
    </details>
  );
}

function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1 text-[13px]">
      <dt className="shrink-0 text-muted-foreground">{name}</dt>
      <dd className="min-w-0 truncate text-right">{children}</dd>
    </div>
  );
}

/**
 * The AI Workspace's right panel: what the assistant is working with in this conversation. It
 * shows only what the conversation's own history holds, which the API already scoped to the viewer.
 */
export function ConversationContext({
  orgSlug,
  conversation,
  history,
}: {
  orgSlug: string;
  conversation: ConversationDetail;
  history: ConversationHistory;
}) {
  const base = `/w/${orgSlug}`;
  const documents = new Map<string, { title: string; available: boolean; versions: Set<number> }>();
  for (const source of history.sources ?? []) {
    const key = source.documentId ?? `removed-${source.n}`;
    const entry = documents.get(key) ?? {
      title: source.documentTitle ?? "Removed document",
      available: source.available && Boolean(source.documentId),
      versions: new Set<number>(),
    };
    if (source.versionNumber) entry.versions.add(source.versionNumber);
    documents.set(key, entry);
  }
  const calls = [...history.toolCalls].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const waiting = calls.filter((c) => c.status === "awaiting_approval");

  return (
    <div className="text-sm">
      <Section title="Project" icon={FolderKanban}>
        <dl>
          <Row name="Project">
            <Link className="link" href={`${base}/projects/${conversation.projectId}`}>
              {conversation.projectCode} · {conversation.projectName}
            </Link>
          </Row>
          <Row name="Environment">
            {conversation.environmentName ? (
              <span className="inline-flex items-center gap-1.5">
                {conversation.environmentName}
                {conversation.environmentKind === "production" && (
                  <StatusBadge tone="error">Production</StatusBadge>
                )}
              </span>
            ) : (
              <span className="text-muted-foreground">None, no tools</span>
            )}
          </Row>
          <Row name="Model">{conversation.modelName}</Row>
          <Row name="Knowledge">{conversation.knowledgeEnabled ? "On" : "Off"}</Row>
          <Row name="Tools">
            {conversation.environmentId ? (conversation.toolsEnabled ? "On" : "Off") : "—"}
          </Row>
          <Row name="Visibility">
            {conversation.visibility === "project" ? "Project team" : "Only you"}
          </Row>
        </dl>
      </Section>

      {waiting.length > 0 && (
        <Section title="Pending actions" icon={ShieldCheck} count={waiting.length}>
          <ul className="grid gap-2">
            {waiting.map((call) => (
              <li key={call.id} className="grid gap-0.5">
                <span className="truncate font-mono text-xs">{call.toolName}</span>
                <span className="text-xs text-muted-foreground">
                  Waiting for approval.{" "}
                  <Link className="link" href={`${base}/approvals`}>
                    Review
                  </Link>
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Retrieved knowledge" icon={BookOpen} count={documents.size}>
        {documents.size === 0 ? (
          <p className="text-xs text-muted-foreground">
            {conversation.knowledgeEnabled
              ? "Nothing retrieved yet. Sources appear here when a question uses project knowledge."
              : "Project knowledge is off for this conversation."}
          </p>
        ) : (
          <ul className="grid gap-1.5">
            {[...documents].map(([id, doc]) => (
              <li key={id} className="truncate text-[13px]">
                {doc.available ? (
                  <Link className="link" href={`${base}/knowledge/documents/${id}`}>
                    {doc.title}
                  </Link>
                ) : (
                  <span className="text-muted-foreground line-through">{doc.title}</span>
                )}
                {doc.versions.size > 0 && (
                  <span className="text-xs text-muted-foreground">
                    {" "}
                    v{[...doc.versions].join(", v")}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Tool timeline" icon={Wrench} count={calls.length}>
        {calls.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {conversation.environmentId
              ? "No MCP tool calls in this conversation yet."
              : "Choose an environment to let the assistant use approved MCP tools."}
          </p>
        ) : (
          <ol className="relative grid gap-3 border-l border-border pl-3">
            {calls.slice(0, 12).map((call) => (
              <li key={call.id} className="relative grid gap-1">
                <span
                  aria-hidden
                  className={cn(
                    "absolute top-1.5 -left-[17px] size-2 rounded-full ring-2 ring-sidebar",
                    call.status === "succeeded"
                      ? "bg-success"
                      : call.status === "awaiting_approval"
                        ? "bg-warning"
                        : call.status === "failed" || call.status === "denied"
                          ? "bg-destructive"
                          : "bg-muted-foreground",
                  )}
                />
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-xs">{call.toolName}</span>
                  <StatusBadge tone={TOOL_CALL_TONE[call.status]}>{label(call.status)}</StatusBadge>
                </span>
                {call.summary && (
                  <span className="line-clamp-2 text-xs text-muted-foreground">{call.summary}</span>
                )}
                {call.durationMs !== null && (
                  <span className="text-[11px] text-muted-foreground tabular-nums">
                    {call.durationMs} ms
                  </span>
                )}
              </li>
            ))}
          </ol>
        )}
      </Section>

      <Section title="Usage" icon={Gauge}>
        <dl>
          <Row name="Messages">
            <span className="tabular-nums">{conversation.messageCount}</span>
          </Row>
          <Row name="Input tokens">
            <span className="tabular-nums">{formatTokens(conversation.inputTokens)}</span>
          </Row>
          <Row name="Output tokens">
            <span className="tabular-nums">{formatTokens(conversation.outputTokens)}</span>
          </Row>
          <Row name="Cost">
            <span className="tabular-nums">{formatUsd(conversation.costUsd)}</span>
          </Row>
        </dl>
        <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Server aria-hidden className="size-3.5" />
          <Link className="link" href={`${base}/usage`}>
            Organisation usage and budgets
          </Link>
        </p>
      </Section>
    </div>
  );
}
