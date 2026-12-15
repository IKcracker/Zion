import { ADR_STATUSES } from "@zion/validators";
import { Button } from "@zion/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Field, Input, Select, Textarea } from "@zion/ui/components/form";
import { EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  createDecision,
  deleteMemory,
  proposeMemory,
  reviewMemory,
  updateDecision,
} from "@/app/knowledge-actions";
import { ActionForm } from "@/components/action-form";
import { Disclosure, ListSkeleton, PageHeader } from "@/components/page";
import { api, apiGet } from "@/lib/api";
import { getMe, orNotFound } from "@/lib/data";
import { ADR_TONE, formatDateTime, label, MEMORY_TONE, SCOPE_LABEL } from "@/lib/format";
import type {
  ArchitecturalDecision,
  KnowledgeCollection,
  KnowledgeResult,
  Project,
  ProjectMemory,
} from "@/lib/types";

export const metadata: Metadata = { title: "Project knowledge" };

type Props = PageProps<"/w/[orgSlug]/projects/[projectId]/knowledge">;

export default function ProjectKnowledgePage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <ProjectKnowledge params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function ProjectKnowledge({ params, searchParams }: Props) {
  const { orgSlug, projectId } = await params;
  const { q } = await searchParams;
  const query = typeof q === "string" ? q.trim().slice(0, 1000) : "";
  const enc = encodeURIComponent(projectId);
  const [project, knowledge, memory, decisions, me] = await Promise.all([
    orNotFound(apiGet<Project>(`/projects/${enc}`)),
    apiGet<{ collections: KnowledgeCollection[]; canManageProject: boolean; canUseAi: boolean }>(
      `/projects/${enc}/knowledge`,
    ),
    apiGet<{ memories: ProjectMemory[]; canReview: boolean }>(`/projects/${enc}/memories`),
    apiGet<{ decisions: ArchitecturalDecision[]; canManage: boolean }>(
      `/projects/${enc}/decisions`,
    ),
    getMe(),
  ]);
  const search =
    query.length >= 2
      ? (
          await api<{ mode: "hybrid" | "keyword"; results: KnowledgeResult[] }>(
            "POST",
            `/projects/${enc}/knowledge/search`,
            { query, limit: 10 },
          )
        ).data
      : null;
  const base = `/w/${orgSlug}`;

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Project knowledge"
        description={
          <>
            <Link className="text-primary hover:underline" href={`${base}/projects/${projectId}`}>
              {project.code} · {project.name}
            </Link>{" "}
            · Documents, verified facts and decisions the assistant uses for this project.
          </>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>Search</CardTitle>
          <CardDescription>
            Searches the shared, client and project collections you can open, never other
            projects&apos; documents.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <form className="flex gap-2" action={`${base}/projects/${projectId}/knowledge`}>
            <Input
              name="q"
              defaultValue={query}
              minLength={2}
              maxLength={1000}
              placeholder="How do we roll back a deployment?"
              aria-label="Search question"
            />
            <Button type="submit">Search</Button>
          </form>
          {search &&
            (search.results.length === 0 ? (
              <p className="text-sm text-muted-foreground">No matching sections.</p>
            ) : (
              <ol className="grid gap-3">
                {search.results.map((r) => (
                  <li key={r.chunkId} className="rounded-md border border-border p-3">
                    <p className="mb-1 text-xs text-muted-foreground">
                      [{r.n}]{" "}
                      <Link
                        className="text-primary hover:underline"
                        href={`${base}/knowledge/documents/${r.documentId}`}
                      >
                        {r.documentTitle}
                      </Link>{" "}
                      v{r.versionNumber}
                      {r.heading && ` · ${r.heading}`}
                      {r.page && ` · page ${r.page}`} · {r.collectionName}
                    </p>
                    <p className="line-clamp-6 text-sm whitespace-pre-wrap">{r.content}</p>
                  </li>
                ))}
              </ol>
            ))}
          {search && search.mode === "keyword" && (
            <p className="text-xs text-muted-foreground">
              Keyword search only: semantic search needs an active OpenAI provider (or the simulated
              one in development) and a role that can use AI.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Collections used by this project</CardTitle>
        </CardHeader>
        <CardContent className="divide-y divide-border p-0">
          {knowledge.collections.length === 0 ? (
            <p className="px-5 py-3 text-sm text-muted-foreground">
              None yet.{" "}
              <Link className="text-primary hover:underline" href={`${base}/knowledge`}>
                Create a collection
              </Link>
              .
            </p>
          ) : (
            knowledge.collections.map((c) => (
              <Link
                key={c.id}
                href={`${base}/knowledge/${c.id}`}
                className="flex items-center gap-4 px-5 py-3 text-sm hover:bg-muted/50"
              >
                <span className="flex-1 font-medium">{c.name}</span>
                <span className="text-xs text-muted-foreground">
                  {SCOPE_LABEL[c.scope]} · {c.documentCount} documents
                </span>
              </Link>
            ))
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Project memory</CardTitle>
          <CardDescription>
            Durable facts about this project. Anyone who uses the AI workspace can propose one; the
            assistant treats it as a fact only after a project manager (not the proposer) verifies
            it.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {knowledge.canUseAi && (
            <Disclosure summary="Propose a fact">
              <ActionForm
                action={proposeMemory.bind(null, projectId)}
                submitLabel="Propose"
                resetOnSuccess
              >
                <Field label="Fact" htmlFor="pm-statement">
                  <Input
                    id="pm-statement"
                    name="statement"
                    required
                    maxLength={1000}
                    placeholder="Production deploys happen on Tuesdays."
                  />
                </Field>
                <Field label="Details or evidence (optional)" htmlFor="pm-details">
                  <Textarea id="pm-details" name="details" rows={2} maxLength={4000} />
                </Field>
              </ActionForm>
            </Disclosure>
          )}
          {memory.memories.length === 0 ? (
            <EmptyState
              title="No project memory yet"
              description="Proposed and verified facts appear here."
            />
          ) : (
            <ul className="divide-y divide-border rounded-md border border-border">
              {memory.memories.map((m) => (
                <li key={m.id} className="grid gap-2 px-4 py-3">
                  <div className="flex flex-wrap items-start gap-2">
                    <p className="flex-1 text-sm">{m.statement}</p>
                    <StatusBadge tone={MEMORY_TONE[m.status]}>{label(m.status)}</StatusBadge>
                  </div>
                  {m.details && (
                    <p className="text-xs whitespace-pre-wrap text-muted-foreground">{m.details}</p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    Proposed by {m.proposedByName ?? "—"}
                    {m.sourceKind === "conversation" && m.sourceConversationId && (
                      <>
                        {" "}
                        from{" "}
                        <Link
                          className="text-primary hover:underline"
                          href={`${base}/ai/${m.sourceConversationId}`}
                        >
                          a conversation
                        </Link>
                      </>
                    )}{" "}
                    · v{m.version}
                    {m.reviewedByName &&
                      ` · ${label(m.status)} by ${m.reviewedByName} ${formatDateTime(m.reviewedAt)}`}
                    {m.reviewNote && ` · “${m.reviewNote}”`}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {memory.canReview &&
                      m.status !== "verified" &&
                      m.proposedBy !== me.profile.id && (
                        <ActionForm
                          action={reviewMemory.bind(null, m.id, "verify")}
                          submitLabel="Verify"
                          size="sm"
                          inline
                        />
                      )}
                    {memory.canReview && m.status === "proposed" && (
                      <ActionForm
                        action={reviewMemory.bind(null, m.id, "reject")}
                        submitLabel="Reject"
                        size="sm"
                        variant="outline"
                        inline
                      />
                    )}
                    {(memory.canReview ||
                      (m.proposedBy === me.profile.id && m.status === "proposed")) && (
                      <ActionForm
                        action={deleteMemory.bind(null, m.id)}
                        submitLabel="Delete"
                        size="sm"
                        variant="ghost"
                        confirm="Delete this memory?"
                        inline
                      />
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Architectural decisions</CardTitle>
          <CardDescription>
            Accepted decisions are given to the assistant as project facts.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {decisions.canManage && (
            <Disclosure summary="Record a decision">
              <ActionForm
                action={createDecision.bind(null, projectId)}
                submitLabel="Record decision"
                resetOnSuccess
              >
                <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
                  <Field label="Title" htmlFor="adr-title">
                    <Input
                      id="adr-title"
                      name="title"
                      required
                      maxLength={200}
                      placeholder="Use PostgreSQL for all services"
                    />
                  </Field>
                  <Field label="Status" htmlFor="adr-status">
                    <Select id="adr-status" name="status" defaultValue="proposed">
                      {ADR_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {label(s)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <Field label="Context" htmlFor="adr-context">
                  <Textarea id="adr-context" name="context" rows={3} />
                </Field>
                <Field label="Decision" htmlFor="adr-decision">
                  <Textarea id="adr-decision" name="decision" rows={3} />
                </Field>
                <Field label="Consequences" htmlFor="adr-consequences">
                  <Textarea id="adr-consequences" name="consequences" rows={2} />
                </Field>
              </ActionForm>
            </Disclosure>
          )}
          {decisions.decisions.length === 0 ? (
            <EmptyState
              title="No decisions recorded"
              description="Record architectural decisions so the team and the assistant follow them."
            />
          ) : (
            <ul className="grid gap-3">
              {decisions.decisions.map((d) => (
                <li key={d.id} className="grid gap-2 rounded-md border border-border p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">
                      ADR-{d.number} · {d.title}
                    </span>
                    <StatusBadge tone={ADR_TONE[d.status]}>{label(d.status)}</StatusBadge>
                    {d.decidedByName && (
                      <span className="text-xs text-muted-foreground">
                        Decided by {d.decidedByName} {formatDateTime(d.decidedAt)}
                      </span>
                    )}
                  </div>
                  {d.decision && <p className="text-sm whitespace-pre-wrap">{d.decision}</p>}
                  {(d.context || d.consequences) && (
                    <details className="text-xs text-muted-foreground">
                      <summary className="cursor-pointer">Context and consequences</summary>
                      {d.context && (
                        <p className="mt-1 whitespace-pre-wrap">Context: {d.context}</p>
                      )}
                      {d.consequences && (
                        <p className="mt-1 whitespace-pre-wrap">Consequences: {d.consequences}</p>
                      )}
                    </details>
                  )}
                  {decisions.canManage && (
                    <ActionForm
                      action={updateDecision.bind(null, d.id)}
                      submitLabel="Update status"
                      size="sm"
                      variant="outline"
                      inline
                    >
                      <Select
                        name="status"
                        defaultValue={d.status}
                        aria-label="Status"
                        className="h-8 w-40 text-xs"
                      >
                        {ADR_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {label(s)}
                          </option>
                        ))}
                      </Select>
                    </ActionForm>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
