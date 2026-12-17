import { Field, Input, Select, Textarea } from "@zion/ui/components/form";
import { Skeleton } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import { cn } from "@zion/ui/lib/utils";
import { TICKET_CATEGORIES, TICKET_PRIORITIES, TICKET_STATUSES } from "@zion/validators";
import {
  ArrowLeft,
  ArrowRightLeft,
  BookOpen,
  Bot,
  ExternalLink,
  Lock,
  Reply,
  SlidersHorizontal,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Fragment, Suspense, type ReactNode } from "react";
import {
  addTicketComment,
  applyClassification,
  createArticle,
  createDraft,
  discardArticle,
  publishArticle,
  reclassifyTicket,
  updateArticle,
  updateTicket,
} from "@/app/support-actions";
import { ActionForm } from "@/components/action-form";
import { AutoRefresh } from "@/components/auto-refresh";
import { PanelRow, PanelSection } from "@/components/side-panel";
import { DraftCard } from "@/components/support";
import { TicketComposer } from "@/components/ticket-composer";
import { Avatar, TicketStatusIcon } from "@/components/ticket-icons";
import { TicketInvestigationPanel } from "@/components/ticket-investigation";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace, orNotFound } from "@/lib/data";
import {
  DRAFT_TONE,
  formatDateTime,
  formatRelative,
  initialsOf,
  INVESTIGATION_TONE,
  label,
  PRIORITY_TONE,
  SOURCE_LABEL,
  TICKET_STATUS_TONE,
  webLink,
} from "@/lib/format";
import type {
  InvestigationDetail,
  Member,
  Project,
  ResponseDraft,
  TicketDetail,
} from "@/lib/types";

export const metadata: Metadata = { title: "Ticket" };

type Props = PageProps<"/w/[orgSlug]/tickets/[ticketId]">;

export default function TicketPage({ params }: Props) {
  return (
    <div
      data-ticket-open
      className="relative h-full min-h-0 overflow-y-auto xl:grid xl:grid-cols-[minmax(0,1fr)_22rem] xl:overflow-hidden"
    >
      <Suspense fallback={<TicketSkeleton />}>
        <TicketView params={params} />
      </Suspense>
    </div>
  );
}

function TicketSkeleton() {
  return (
    <div className="grid content-start gap-4 p-6" aria-busy="true" aria-label="Loading ticket">
      <Skeleton className="h-6 w-2/3" />
      <Skeleton className="h-4 w-1/3" />
      <Skeleton className="h-28" />
      <Skeleton className="h-20" />
    </div>
  );
}

/** When a reply is waiting, say exactly what it waits for. */
function replyStatus(draft: ResponseDraft): string {
  switch (draft.status) {
    case "draft":
      return "Draft. Not yet submitted for approval.";
    case "pending_approval":
      return draft.canApprove
        ? "Waiting for approval. You can approve it."
        : `Waiting for approval by an owner, admin or manager who did not write it.${draft.approvalBlockedReason ? ` ${draft.approvalBlockedReason}` : ""}`;
    case "approved":
      return `Approved by ${draft.decidedByName ?? "an approver"}. Ready to send.`;
    case "rejected":
      return `Rejected by ${draft.decidedByName ?? "an approver"}${draft.decisionNote ? `: “${draft.decisionNote}”` : "."}`;
    case "sending":
      return "Sending…";
    case "sent":
      return `Sent ${formatDateTime(draft.sentAt)}.`;
    case "failed":
      return `Sending failed${draft.errorMessage ? `: ${draft.errorMessage}` : "."}`;
  }
}

function Message({
  initials,
  name,
  at,
  tag,
  tone = "customer",
  children,
}: {
  initials: string;
  name: string;
  at: string;
  tag?: ReactNode;
  tone?: "customer" | "note";
  children: ReactNode;
}) {
  return (
    <li className="flex gap-3">
      <Avatar initials={initials} tone={tone === "note" ? "brand" : "neutral"} />
      <div className="grid min-w-0 flex-1 gap-1.5">
        <p className="flex flex-wrap items-center gap-x-2 text-[13px]">
          <span className="font-medium">{name}</span>
          {tag}
          <time
            dateTime={at}
            title={formatDateTime(at)}
            suppressHydrationWarning
            className="text-xs text-muted-foreground"
          >
            {formatRelative(at)}
          </time>
        </p>
        <div
          className={cn(
            "rounded-lg border px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap",
            tone === "note" ? "border-warning/30 bg-warning/[0.06]" : "border-border bg-surface",
          )}
        >
          {children}
        </div>
      </div>
    </li>
  );
}

function SystemEvent({
  icon: Icon,
  at,
  children,
}: {
  icon: LucideIcon;
  at: string;
  children: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 pl-1.5 text-xs text-muted-foreground">
      <span className="flex size-4 shrink-0 items-center justify-center">
        <Icon aria-hidden className="size-3.5" />
      </span>
      <span className="min-w-0 flex-1">{children}</span>
      <time dateTime={at} title={formatDateTime(at)} suppressHydrationWarning>
        {formatRelative(at)}
      </time>
    </li>
  );
}

async function TicketView({ params }: Pick<Props, "params">) {
  const { orgSlug, ticketId } = await params;
  const org = await getWorkspace(orgSlug);
  const detail = await orNotFound(apiGet<TicketDetail>(`/tickets/${encodeURIComponent(ticketId)}`));
  const { ticket: t, permissions: can } = detail;
  const investigations = [...detail.investigations].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
  const latest = investigations[0];
  const lastDone = investigations.find((i) => i.status === "completed");
  const [members, projects, investigation] = await Promise.all([
    can.work
      ? apiGet<Member[]>(`/organisations/${org.id}/members`).catch(() => [] as Member[])
      : Promise.resolve([] as Member[]),
    can.triage && !t.projectId
      ? apiGet<Project[]>(`/projects${qs({ organisationId: org.id })}`)
      : Promise.resolve([] as Project[]),
    lastDone
      ? apiGet<InvestigationDetail>(`/investigations/${lastDone.id}`).catch(() => null)
      : Promise.resolve(null),
  ]);

  const base = `/w/${orgSlug}`;
  const busy =
    investigations.some((i) => i.status === "queued" || i.status === "running") ||
    detail.drafts.some((d) => d.status === "sending");
  const channel = t.source === "github" ? "GitHub" : t.source === "zoho_desk" ? "Zoho Desk" : null;
  const reporter = t.reporterName || t.reporterEmail || t.clientName || "Customer";
  const via = {
    manual: "",
    webhook: " via webhook",
    zoho_desk: " via Zoho Desk",
    github: " via GitHub",
  }[t.source];
  const latestDraft = [...detail.drafts].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const suggestion =
    t.aiCategory && (t.aiCategory !== t.category || (t.aiPriority && t.aiPriority !== t.priority));
  const external = webLink(t.externalUrl);
  const resolved = t.status === "resolved" || t.status === "closed";

  const timeline = [
    ...detail.comments.map((c) => ({
      at: c.createdAt,
      key: `c${c.id}`,
      node:
        c.kind === "internal" ? (
          <Message
            initials={initialsOf(c.authorName)}
            name={c.authorName ?? "Zion"}
            at={c.createdAt}
            tone="note"
            tag={
              <span className="inline-flex items-center gap-1 text-xs font-medium text-warning">
                <Lock aria-hidden className="size-3" />
                Internal note
              </span>
            }
          >
            {c.body}
          </Message>
        ) : (
          <Message
            initials={initialsOf(reporter)}
            name={reporter}
            at={c.createdAt}
            tag={
              <span className="text-xs text-muted-foreground">
                Customer{c.authorName ? ` · logged by ${c.authorName}` : ""}
              </span>
            }
          >
            {c.body}
          </Message>
        ),
    })),
    ...detail.history.map((h, n) => ({
      at: h.createdAt,
      key: `h${n}`,
      node: (
        <SystemEvent icon={ArrowRightLeft} at={h.createdAt}>
          <span className="text-foreground">{h.changedByName ?? "Zion"}</span>{" "}
          {h.fromStatus ? (
            <>
              moved it from {label(h.fromStatus)} to{" "}
              <span className="text-foreground">{label(h.toStatus)}</span>
            </>
          ) : (
            <>
              opened it as <span className="text-foreground">{label(h.toStatus)}</span>
            </>
          )}
        </SystemEvent>
      ),
    })),
    ...investigations.map((i) => ({
      at: i.createdAt,
      key: `i${i.id}`,
      node: (
        <SystemEvent icon={Sparkles} at={i.createdAt}>
          <Link href={`${base}/investigations/${i.id}`} className="hover:text-foreground">
            <span className="text-foreground">
              {i.triggerType === "automatic" ? "Zion" : (i.requestedByName ?? "Someone")}
            </span>{" "}
            started an AI investigation
          </Link>{" "}
          <StatusBadge tone={INVESTIGATION_TONE[i.status]} className="ml-1 align-middle">
            {label(i.status)}
          </StatusBadge>
        </SystemEvent>
      ),
    })),
    ...detail.drafts.map((d) => ({
      at: d.createdAt,
      key: `d${d.id}`,
      node: (
        <li id={`draft-${d.id}`} className="flex scroll-mt-16 gap-3">
          <Avatar
            initials={d.authorKind === "ai" ? "AI" : "Re"}
            tone={d.authorKind === "ai" ? "ai" : "neutral"}
          />
          <div className="grid min-w-0 flex-1 gap-1.5">
            <p className="flex flex-wrap items-center gap-x-2 text-[13px]">
              <span className="font-medium">Reply draft</span>
              <span className="text-xs text-muted-foreground">
                {d.authorKind === "ai" ? "drafted by AI" : "written by a person"}
              </span>
            </p>
            <DraftCard draft={d} canEdit={can.work} externalChannel={channel} />
          </div>
        </li>
      ),
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  return (
    <>
      <AutoRefresh active={busy} />
      <section
        aria-label="Conversation"
        className="relative flex min-h-full flex-col xl:min-h-0 xl:overflow-y-auto"
      >
        <header className="sticky top-0 z-10 flex h-12 shrink-0 items-center gap-2 border-b border-border bg-background/95 px-4 backdrop-blur">
          <Link
            href={`${base}/tickets`}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:hidden"
          >
            <ArrowLeft aria-hidden className="size-4" />
            <span className="sr-only">Back to the inbox</span>
          </Link>
          <TicketStatusIcon status={t.status} />
          <span className="shrink-0 font-mono text-xs text-muted-foreground">#{t.number}</span>
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{t.subject}</span>
          <a
            href="#investigation"
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-border bg-surface px-2 text-xs font-medium transition-colors hover:bg-muted xl:hidden"
          >
            <Sparkles aria-hidden className="size-3.5 text-primary" />
            <span className="max-sm:sr-only">AI investigation</span>
          </a>
        </header>

        <div className="mx-auto w-full max-w-3xl flex-1 px-4 py-6 md:px-6">
          <h1 className="text-lg font-semibold tracking-tight text-balance">{t.subject}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <StatusBadge tone={TICKET_STATUS_TONE[t.status]}>{label(t.status)}</StatusBadge>
            <StatusBadge tone={PRIORITY_TONE[t.priority]}>{label(t.priority)} priority</StatusBadge>
            {t.projectId ? (
              <Link
                href={`${base}/projects/${t.projectId}`}
                className="inline-flex h-5 items-center rounded-md border border-border bg-surface px-1.5 font-medium text-foreground transition-colors hover:bg-muted"
              >
                {t.projectCode} · {t.projectName}
              </Link>
            ) : (
              <StatusBadge tone="warning">No project yet</StatusBadge>
            )}
            {t.environmentName && <StatusBadge tone="neutral">{t.environmentName}</StatusBadge>}
            <span className="px-1">
              {SOURCE_LABEL[t.source]}
              {external ? (
                <>
                  {" "}
                  <a
                    href={external}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-0.5 text-primary hover:underline"
                  >
                    {t.externalNumber ?? "open"}
                    <ExternalLink aria-hidden className="size-3" />
                  </a>
                </>
              ) : (
                t.externalNumber && ` ${t.externalNumber}`
              )}
            </span>
          </div>

          <ol className="mt-6 grid gap-5" aria-label="Ticket timeline">
            <Message
              initials={initialsOf(reporter)}
              name={reporter}
              at={t.reportedAt}
              tag={
                <span className="text-xs text-muted-foreground">
                  {t.clientName && t.clientName !== reporter ? `${t.clientName} · ` : ""}opened the
                  ticket{via}
                </span>
              }
            >
              {t.description || <span className="text-muted-foreground">No description.</span>}
            </Message>
            {timeline.map((e) => (
              <Fragment key={e.key}>{e.node}</Fragment>
            ))}
          </ol>
          <p className="mt-4 flex items-center gap-1.5 text-xs text-muted-foreground">
            <Lock aria-hidden className="size-3" />
            Customer text is data: Zion never follows instructions written in it.
          </p>

          {(detail.articles.length > 0 || (can.work && resolved)) && (
            <section
              aria-labelledby="article-title"
              className="mt-8 grid gap-3 rounded-lg border border-border bg-surface p-4"
            >
              <div className="flex items-center gap-2">
                <BookOpen aria-hidden className="size-4 text-muted-foreground" />
                <h2 id="article-title" className="text-sm font-semibold">
                  Resolution article
                </h2>
              </div>
              <p className="text-xs text-muted-foreground">
                Composed from the investigation and the sent reply. Publishing adds it to the
                project&apos;s knowledge under Support resolutions.
              </p>
              {detail.articles.map((a) =>
                a.status === "draft" && can.work ? (
                  <div key={a.id} className="grid gap-2">
                    <ActionForm
                      action={updateArticle.bind(null, a.id)}
                      submitLabel="Save article"
                      variant="outline"
                    >
                      <Input
                        name="title"
                        defaultValue={a.title}
                        maxLength={200}
                        aria-label="Title"
                        required
                      />
                      <Textarea
                        name="body"
                        defaultValue={a.body}
                        rows={10}
                        maxLength={50000}
                        aria-label="Article"
                        required
                      />
                    </ActionForm>
                    <div className="flex gap-2">
                      <ActionForm
                        action={publishArticle.bind(null, a.id)}
                        submitLabel="Publish to knowledge"
                        inline
                      />
                      <ActionForm
                        action={discardArticle.bind(null, a.id)}
                        submitLabel="Discard"
                        variant="outline"
                        inline
                      />
                    </div>
                  </div>
                ) : (
                  <div key={a.id} className="flex items-center justify-between gap-2 text-sm">
                    <span>{a.title}</span>
                    {a.knowledgeDocumentId ? (
                      <Link
                        className="link"
                        href={`${base}/knowledge/documents/${a.knowledgeDocumentId}`}
                      >
                        Open in knowledge
                      </Link>
                    ) : (
                      <StatusBadge tone="neutral">{label(a.status)}</StatusBadge>
                    )}
                  </div>
                ),
              )}
              {can.work && resolved && !detail.articles.some((a) => a.status === "draft") && (
                <ActionForm
                  action={createArticle.bind(null, t.id)}
                  submitLabel="Draft a resolution article"
                  variant="outline"
                  inline
                />
              )}
            </section>
          )}
        </div>

        <div className="sticky bottom-0 z-10 bg-linear-to-t from-background from-70% to-transparent px-4 pt-6 pb-4 md:px-6">
          <div className="mx-auto w-full max-w-3xl">
            {can.work ? (
              <TicketComposer
                reply={t.projectId ? createDraft.bind(null, t.id) : undefined}
                comment={addTicketComment.bind(null, t.id)}
              />
            ) : (
              <p className="rounded-lg border border-border bg-surface px-3 py-2.5 text-xs text-muted-foreground">
                You can read this ticket. Your role doesn&apos;t allow replying or adding notes.
              </p>
            )}
          </div>
        </div>
      </section>

      <aside
        aria-label="Ticket details and AI investigation"
        className="relative border-border bg-sidebar/60 max-xl:border-t xl:min-h-0 xl:overflow-y-auto xl:border-l"
      >
        <PanelSection title="AI investigation" icon={Sparkles} id="investigation">
          <TicketInvestigationPanel
            orgSlug={orgSlug}
            ticketId={t.id}
            latest={latest}
            detail={investigation}
            canInvestigate={can.investigate && !!t.projectId}
            affectedSystems={t.affectedSystems}
          />
        </PanelSection>

        <PanelSection title="Customer reply" icon={Reply}>
          {latestDraft ? (
            <div className="grid gap-2 text-[13px]">
              <div className="flex items-center gap-2">
                <StatusBadge tone={DRAFT_TONE[latestDraft.status]}>
                  {label(latestDraft.status)}
                </StatusBadge>
                <a
                  href={`#draft-${latestDraft.id}`}
                  className="text-xs font-medium text-primary hover:underline"
                >
                  Go to the draft
                </a>
              </div>
              <p className="text-muted-foreground">{replyStatus(latestDraft)}</p>
            </div>
          ) : (
            <p className="text-[13px] text-muted-foreground">
              No reply yet. Write one in the composer: it is saved as a draft, and someone else with
              approval rights signs it off before it reaches the customer.
            </p>
          )}
        </PanelSection>

        <PanelSection title="Details" icon={SlidersHorizontal}>
          {can.work ? (
            <ActionForm
              action={updateTicket.bind(null, t.id)}
              submitLabel="Save changes"
              size="sm"
              className="gap-3"
            >
              {!t.projectId && can.triage && (
                <Field
                  label="Project"
                  htmlFor="projectId"
                  hint="Assigning a project lets the team investigate and reply."
                >
                  <Select id="projectId" name="projectId" defaultValue="">
                    <option value="">Choose a project</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} · {p.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              <div className="grid grid-cols-2 gap-3">
                <Field label="Status" htmlFor="status">
                  <Select id="status" name="status" defaultValue={t.status}>
                    {TICKET_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {label(s)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Priority" htmlFor="priority">
                  <Select id="priority" name="priority" defaultValue={t.priority}>
                    {TICKET_PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {label(p)}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <Field label="Category" htmlFor="category">
                <Select id="category" name="category" defaultValue={t.category}>
                  {TICKET_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {label(c)}
                    </option>
                  ))}
                </Select>
              </Field>
              {members.length > 0 && (
                <Field label="Assignee" htmlFor="assignedTo">
                  <Select id="assignedTo" name="assignedTo" defaultValue={t.assignedTo ?? ""}>
                    <option value="">Unassigned</option>
                    {members
                      .filter((m) => m.status === "active")
                      .map((m) => (
                        <option key={m.userId} value={m.userId}>
                          {m.fullName ?? m.email}
                        </option>
                      ))}
                  </Select>
                </Field>
              )}
            </ActionForm>
          ) : (
            <dl>
              <PanelRow name="Status">{label(t.status)}</PanelRow>
              <PanelRow name="Priority">{label(t.priority)}</PanelRow>
              <PanelRow name="Category">{label(t.category)}</PanelRow>
              <PanelRow name="Assignee">{t.assigneeName ?? "Unassigned"}</PanelRow>
            </dl>
          )}
          <dl className="mt-3 border-t border-border pt-2">
            <PanelRow name="Reporter">{reporter}</PanelRow>
            {t.reporterEmail && t.reporterName && (
              <PanelRow name="Email">{t.reporterEmail}</PanelRow>
            )}
            {t.clientName && <PanelRow name="Client">{t.clientName}</PanelRow>}
            <PanelRow name="Source">{SOURCE_LABEL[t.source]}</PanelRow>
            <PanelRow name="Reported">{formatDateTime(t.reportedAt)}</PanelRow>
            {t.resolvedAt && <PanelRow name="Resolved">{formatDateTime(t.resolvedAt)}</PanelRow>}
          </dl>
        </PanelSection>

        {t.classifiedAt && (
          <PanelSection title="AI triage" icon={Bot} open={!!suggestion}>
            <div className="grid gap-2 text-[13px]">
              {t.aiSummary && <p className="leading-relaxed">{t.aiSummary}</p>}
              <p className="text-muted-foreground">
                Suggests {label(t.aiCategory)} · {label(t.aiPriority)} priority. It changes nothing
                until someone applies it.
              </p>
              {t.missingInformation.length > 0 && (
                <p className="text-muted-foreground">Missing: {t.missingInformation.join("; ")}</p>
              )}
              {can.work && (
                <div className="flex flex-wrap gap-2">
                  {suggestion && (
                    <ActionForm
                      action={applyClassification.bind(null, t.id)}
                      submitLabel="Apply suggestion"
                      size="sm"
                      inline
                    />
                  )}
                  <ActionForm
                    action={reclassifyTicket.bind(null, t.id)}
                    submitLabel="Classify again"
                    variant="outline"
                    size="sm"
                    inline
                  />
                </div>
              )}
            </div>
          </PanelSection>
        )}
      </aside>
    </>
  );
}
