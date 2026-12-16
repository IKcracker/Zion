import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Field, Input, Select, Textarea } from "@zion/ui/components/form";
import { StatusBadge } from "@zion/ui/components/status-badge";
import { TICKET_CATEGORIES, TICKET_PRIORITIES, TICKET_STATUSES } from "@zion/validators";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  addTicketComment,
  applyClassification,
  createArticle,
  createDraft,
  discardArticle,
  investigateTicket,
  publishArticle,
  reclassifyTicket,
  updateArticle,
  updateTicket,
} from "@/app/support-actions";
import { ActionForm } from "@/components/action-form";
import { AutoRefresh } from "@/components/auto-refresh";
import { Disclosure, ListSkeleton, PageHeader } from "@/components/page";
import { DraftCard } from "@/components/support";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace, orNotFound } from "@/lib/data";
import {
  formatDateTime,
  INVESTIGATION_TONE,
  label,
  PRIORITY_TONE,
  SOURCE_LABEL,
  TICKET_STATUS_TONE,
  webLink,
} from "@/lib/format";
import type { Project, TicketDetail } from "@/lib/types";

export const metadata: Metadata = { title: "Ticket" };

type Props = PageProps<"/w/[orgSlug]/tickets/[ticketId]">;

export default function TicketPage({ params }: Props) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <TicketView params={params} />
    </Suspense>
  );
}

async function TicketView({ params }: Pick<Props, "params">) {
  const { orgSlug, ticketId } = await params;
  const org = await getWorkspace(orgSlug);
  const detail = await orNotFound(apiGet<TicketDetail>(`/tickets/${encodeURIComponent(ticketId)}`));
  const { ticket: t, permissions: can } = detail;
  const projects =
    can.triage && !t.projectId
      ? await apiGet<Project[]>(`/projects${qs({ organisationId: org.id })}`)
      : [];
  const busy =
    detail.investigations.some((i) => i.status === "queued" || i.status === "running") ||
    detail.drafts.some((d) => d.status === "sending");
  const channel = t.source === "github" ? "GitHub" : t.source === "zoho_desk" ? "Zoho Desk" : null;
  const suggestion =
    t.aiCategory && (t.aiCategory !== t.category || (t.aiPriority && t.aiPriority !== t.priority));

  return (
    <div className="grid gap-6">
      <AutoRefresh active={busy} />
      <PageHeader
        title={
          <>
            <span className="font-mono text-muted-foreground">#{t.number}</span> {t.subject}
          </>
        }
        description={
          <>
            {t.projectId ? (
              <Link
                className="text-primary hover:underline"
                href={`/w/${orgSlug}/projects/${t.projectId}`}
              >
                {t.projectCode} · {t.projectName}
              </Link>
            ) : (
              "No project yet"
            )}
            {t.environmentName && ` · ${t.environmentName}`} · {SOURCE_LABEL[t.source]}
            {webLink(t.externalUrl) ? (
              <>
                {" "}
                <a
                  className="text-primary hover:underline"
                  href={webLink(t.externalUrl)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t.externalNumber ?? "open"}
                </a>
              </>
            ) : (
              t.externalNumber && ` ${t.externalNumber}`
            )}
            {" · "}
            {t.reporterName || t.reporterEmail
              ? `from ${t.reporterName ?? t.reporterEmail} · `
              : ""}
            {formatDateTime(t.reportedAt)}
          </>
        }
        actions={
          <div className="flex gap-2">
            <StatusBadge tone={PRIORITY_TONE[t.priority]}>{label(t.priority)}</StatusBadge>
            <StatusBadge tone={TICKET_STATUS_TONE[t.status]}>{label(t.status)}</StatusBadge>
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="grid min-w-0 content-start gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Description</CardTitle>
              <CardDescription>
                Customer text is data: Zion never follows instructions written in it.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-sm whitespace-pre-wrap">{t.description || "No description."}</p>
            </CardContent>
          </Card>

          {t.classifiedAt && (
            <Card>
              <CardHeader>
                <CardTitle>AI classification</CardTitle>
                <CardDescription>
                  A suggestion. It changes nothing until someone applies it.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-2 text-sm">
                {t.aiSummary && <p>{t.aiSummary}</p>}
                <p className="text-muted-foreground">
                  Suggested: {label(t.aiCategory)} · {label(t.aiPriority)} priority
                  {t.affectedSystems.length > 0 && ` · affects ${t.affectedSystems.join(", ")}`}
                </p>
                {t.missingInformation.length > 0 && (
                  <p className="text-muted-foreground">
                    Missing: {t.missingInformation.join("; ")}
                  </p>
                )}
                {can.work && (
                  <div className="flex gap-2">
                    {suggestion && (
                      <ActionForm
                        action={applyClassification.bind(null, t.id)}
                        submitLabel="Apply suggestion"
                        inline
                      />
                    )}
                    <ActionForm
                      action={reclassifyTicket.bind(null, t.id)}
                      submitLabel="Classify again"
                      variant="outline"
                      inline
                    />
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
              <div className="grid gap-1">
                <CardTitle>Investigations</CardTitle>
                <CardDescription>
                  Read-only: policy-allowed read tools, project knowledge and the repository.
                </CardDescription>
              </div>
              {can.investigate && !busy && (
                <ActionForm
                  action={investigateTicket.bind(null, t.id)}
                  submitLabel="Investigate"
                  inline
                />
              )}
            </CardHeader>
            <CardContent className="divide-y divide-border p-0">
              {detail.investigations.length === 0 && (
                <p className="px-5 pb-4 text-sm text-muted-foreground">No investigations yet.</p>
              )}
              {detail.investigations.map((i) => (
                <Link
                  key={i.id}
                  href={`/w/${orgSlug}/investigations/${i.id}`}
                  className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm hover:bg-muted/40"
                >
                  <span className="min-w-0 flex-1 truncate">
                    {i.summary ?? i.errorMessage ?? i.title}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {i.triggerType === "automatic" ? "Automatic" : (i.requestedByName ?? "—")} ·{" "}
                    {formatDateTime(i.createdAt)}
                  </span>
                  <StatusBadge tone={INVESTIGATION_TONE[i.status]}>{label(i.status)}</StatusBadge>
                </Link>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Customer replies</CardTitle>
              <CardDescription>
                An owner, admin or manager who did not write, edit or submit a reply approves it.
                Approval is tied to the exact text.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
              {detail.drafts.map((d) => (
                <DraftCard key={d.id} draft={d} canEdit={can.work} externalChannel={channel} />
              ))}
              {can.work && t.projectId && (
                <Disclosure summary="Write a reply">
                  <ActionForm
                    action={createDraft.bind(null, t.id)}
                    submitLabel="Save draft"
                    resetOnSuccess
                  >
                    <Textarea
                      name="body"
                      rows={6}
                      maxLength={20000}
                      required
                      aria-label="Reply text"
                    />
                  </ActionForm>
                </Disclosure>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Comments and history</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3">
              {[
                ...detail.comments.map((c) => ({
                  at: c.createdAt,
                  key: c.id,
                  node: (
                    <div className="rounded-md border border-border p-3 text-sm">
                      <p className="mb-1 text-xs text-muted-foreground">
                        {label(c.kind)} · {c.authorName ?? "System"} · {formatDateTime(c.createdAt)}
                      </p>
                      <p className="whitespace-pre-wrap">{c.body}</p>
                    </div>
                  ),
                })),
                ...detail.history.map((h, n) => ({
                  at: h.createdAt,
                  key: `h${n}`,
                  node: (
                    <p className="text-xs text-muted-foreground">
                      {h.fromStatus ? `${label(h.fromStatus)} → ` : "Created as "}
                      {label(h.toStatus)} · {h.changedByName ?? "Zion"} ·{" "}
                      {formatDateTime(h.createdAt)}
                    </p>
                  ),
                })),
              ]
                .sort((a, b) => a.at.localeCompare(b.at))
                .map((e) => (
                  <div key={e.key}>{e.node}</div>
                ))}
              {can.work && (
                <ActionForm
                  action={addTicketComment.bind(null, t.id)}
                  submitLabel="Add comment"
                  resetOnSuccess
                >
                  <Textarea
                    name="body"
                    rows={3}
                    maxLength={20000}
                    required
                    aria-label="Comment"
                    placeholder="Add a note for the team, or paste a message from the customer…"
                  />
                  <Select
                    name="kind"
                    defaultValue="internal"
                    aria-label="Comment type"
                    className="w-56"
                  >
                    <option value="internal">Internal note</option>
                    <option value="customer">Customer message (pasted)</option>
                  </Select>
                </ActionForm>
              )}
            </CardContent>
          </Card>

          {(detail.articles.length > 0 ||
            (can.work && (t.status === "resolved" || t.status === "closed"))) && (
            <Card>
              <CardHeader>
                <CardTitle>Resolution article</CardTitle>
                <CardDescription>
                  Composed from the investigation and the sent reply; publishing adds it to the
                  project&apos;s knowledge under Support resolutions.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4">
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
                          rows={12}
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
                          className="text-primary hover:underline"
                          href={`/w/${orgSlug}/knowledge/documents/${a.knowledgeDocumentId}`}
                        >
                          Open in knowledge
                        </Link>
                      ) : (
                        <StatusBadge tone="neutral">{label(a.status)}</StatusBadge>
                      )}
                    </div>
                  ),
                )}
                {can.work &&
                  !detail.articles.some((a) => a.status === "draft") &&
                  (t.status === "resolved" || t.status === "closed") && (
                    <ActionForm
                      action={createArticle.bind(null, t.id)}
                      submitLabel="Draft a resolution article"
                      variant="outline"
                      inline
                    />
                  )}
              </CardContent>
            </Card>
          )}
        </div>

        {can.work && (
          <Card className="h-fit">
            <CardHeader>
              <CardTitle>Ticket</CardTitle>
            </CardHeader>
            <CardContent>
              <ActionForm action={updateTicket.bind(null, t.id)} submitLabel="Save">
                {!t.projectId && can.triage && (
                  <Field
                    label="Project"
                    htmlFor="projectId"
                    hint="Assigning a project lets the team investigate."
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
                <Field label="Category" htmlFor="category">
                  <Select id="category" name="category" defaultValue={t.category}>
                    {TICKET_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {label(c)}
                      </option>
                    ))}
                  </Select>
                </Field>
              </ActionForm>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
