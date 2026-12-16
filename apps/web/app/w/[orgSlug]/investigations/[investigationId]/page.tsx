import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Field, Input, Textarea } from "@zion/ui/components/form";
import { Alert } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { addEvidenceNote, cancelInvestigation, retryInvestigation } from "@/app/support-actions";
import { ActionForm } from "@/components/action-form";
import { AutoRefresh } from "@/components/auto-refresh";
import { Disclosure, ListSkeleton, PageHeader } from "@/components/page";
import { DraftCard, ProposalCard } from "@/components/support";
import { apiGet } from "@/lib/api";
import { orNotFound } from "@/lib/data";
import {
  FINDING_TONE,
  formatDateTime,
  formatTokens,
  formatUsd,
  INVESTIGATION_TONE,
  label,
} from "@/lib/format";
import type { InvestigationDetail } from "@/lib/types";

export const metadata: Metadata = { title: "Investigation" };

type Props = PageProps<"/w/[orgSlug]/investigations/[investigationId]">;

export default function InvestigationPage({ params }: Props) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <InvestigationView params={params} />
    </Suspense>
  );
}

interface ResultView {
  possibleRootCauses?: string[];
  affectedComponents?: string[];
  recommendedActions?: {
    title: string;
    description: string;
    riskLevel: string;
    approvalRequired: boolean;
  }[];
  missingInformation?: string[];
  conflicts?: { description: string; evidenceIds: string[] }[];
}

const EVIDENCE_LABEL: Record<string, string> = {
  ticket: "Ticket",
  input: "Input",
  knowledge: "Knowledge",
  tool_result: "Tool result",
  repository: "Repository",
  note: "Note",
};

async function InvestigationView({ params }: Pick<Props, "params">) {
  const { orgSlug, investigationId } = await params;
  const data = await orNotFound(
    apiGet<InvestigationDetail>(`/investigations/${encodeURIComponent(investigationId)}`),
  );
  const { investigation: inv, permissions: can } = data;
  const result = (inv.result ?? {}) as ResultView;
  const running = inv.status === "queued" || inv.status === "running";

  return (
    <div className="grid gap-6">
      <AutoRefresh
        active={
          running || data.proposals.some((p) => p.status === "opening" || p.status === "approved")
        }
      />
      <PageHeader
        title={inv.title}
        description={
          <>
            {inv.ticketId ? (
              <Link
                className="text-primary hover:underline"
                href={`/w/${orgSlug}/tickets/${inv.ticketId}`}
              >
                Ticket #{inv.ticketNumber}
              </Link>
            ) : (
              <Link
                className="text-primary hover:underline"
                href={`/w/${orgSlug}/debugging?project=${inv.projectId}`}
              >
                Debugging Centre
              </Link>
            )}{" "}
            · {inv.projectName}
            {inv.environmentName && ` · ${inv.environmentName}`} ·{" "}
            {inv.triggerType === "automatic"
              ? "started automatically"
              : `started by ${inv.requestedByName ?? "—"}`}{" "}
            · {formatDateTime(inv.createdAt)}
          </>
        }
        actions={
          <div className="flex items-center gap-2">
            {running && (
              <ActionForm
                action={cancelInvestigation.bind(null, inv.id)}
                submitLabel="Cancel"
                variant="outline"
                inline
              />
            )}
            {(inv.status === "failed" || inv.status === "cancelled") && (
              <ActionForm
                action={retryInvestigation.bind(null, inv.id)}
                submitLabel="Run again"
                variant="outline"
                inline
              />
            )}
            <StatusBadge tone={INVESTIGATION_TONE[inv.status]}>{label(inv.status)}</StatusBadge>
          </div>
        }
      />

      {inv.errorMessage && <Alert>{inv.errorMessage}</Alert>}
      {running && (
        <Alert tone="info">
          Gathering evidence and asking the model. This page refreshes on its own.
        </Alert>
      )}

      {inv.status === "completed" && (
        <Card>
          <CardHeader>
            <CardTitle>Summary</CardTitle>
            <CardDescription>
              {inv.modelName ?? "Model"} · {inv.modelRounds} rounds ·{" "}
              {formatTokens(inv.inputTokens + inv.outputTokens)} tokens · {formatUsd(inv.costUsd)}.
              Confirmed findings cite evidence; suspected ones are hypotheses.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 text-sm">
            <p>{inv.summary}</p>
            <ul className="grid gap-2">
              {data.findings.map((f) => (
                <li key={f.ordinal} className="flex flex-wrap items-start gap-2">
                  <StatusBadge tone={FINDING_TONE[f.status]}>{label(f.status)}</StatusBadge>
                  <span className="min-w-0 flex-1">
                    {f.description}{" "}
                    {f.evidenceLabels.map((l) => (
                      <a
                        key={l}
                        href={`#${l}`}
                        className="font-mono text-xs text-primary hover:underline"
                      >
                        [{l}]
                      </a>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
            {!!result.possibleRootCauses?.length && (
              <div>
                <p className="font-medium">Possible root causes</p>
                <ul className="list-disc pl-5">
                  {result.possibleRootCauses.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </div>
            )}
            {!!result.affectedComponents?.length && (
              <p className="text-muted-foreground">
                Affected: {result.affectedComponents.join(", ")}
              </p>
            )}
            {!!result.recommendedActions?.length && (
              <div>
                <p className="font-medium">Recommended actions</p>
                <ul className="grid gap-1">
                  {result.recommendedActions.map((a) => (
                    <li key={a.title}>
                      <span className="font-medium">{a.title}</span> — {a.description}{" "}
                      <span className="text-xs text-muted-foreground">
                        ({label(a.riskLevel)} risk{a.approvalRequired ? ", needs approval" : ""})
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {!!result.conflicts?.length && (
              <div>
                <p className="font-medium">Conflicting evidence</p>
                <ul className="list-disc pl-5">
                  {result.conflicts.map((c) => (
                    <li key={c.description}>
                      {c.description}{" "}
                      <span className="text-xs text-muted-foreground">
                        ({c.evidenceIds.join(", ")})
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {!!result.missingInformation?.length && (
              <p className="text-muted-foreground">
                Missing information: {result.missingInformation.join("; ")}
              </p>
            )}
            {data.tests.length > 0 && (
              <div>
                <p className="font-medium">Proposed tests</p>
                <ul className="list-disc pl-5">
                  {data.tests.map((t) => (
                    <li key={t.ordinal}>{t.description}</li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {data.proposals.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Proposed code changes</CardTitle>
            <CardDescription>
              A project manager or assigned developer reviews each change. Approval opens a draft
              pull request on a new branch; Zion never merges and never changes CI workflow files.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            {data.proposals.map((p) => (
              <ProposalCard
                key={p.id}
                proposal={p}
                canReview={can.reviewFixes}
                github={can.github}
              />
            ))}
          </CardContent>
        </Card>
      )}

      {data.drafts.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Reply drafts</CardTitle>
            <CardDescription>Edit, submit and send them from the ticket.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            {data.drafts.map((d) => (
              <DraftCard key={d.id} draft={d} canEdit={false} externalChannel={null} />
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Evidence</CardTitle>
          <CardDescription>
            Everything the model saw, labelled for citation. Retrieved content is treated as data.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2">
          {data.evidence.length === 0 && (
            <p className="text-sm text-muted-foreground">No evidence yet.</p>
          )}
          {data.evidence.map((e) => (
            <details key={e.id} id={e.label} className="rounded-md border border-border">
              <summary className="cursor-pointer px-3 py-2 text-sm">
                <span className="font-mono text-xs text-primary">{e.label}</span> ·{" "}
                {EVIDENCE_LABEL[e.kind] ?? label(e.kind)} · {e.title}
                {e.addedByName && (
                  <span className="text-xs text-muted-foreground"> · added by {e.addedByName}</span>
                )}
              </summary>
              <pre className="max-h-96 overflow-auto border-t border-border bg-muted/30 p-3 text-xs whitespace-pre-wrap">
                {e.content}
              </pre>
            </details>
          ))}
          <Disclosure summary="Add a note as evidence">
            <ActionForm
              action={addEvidenceNote.bind(null, inv.id)}
              submitLabel="Add note"
              resetOnSuccess
            >
              <Field label="Title" htmlFor="note-title">
                <Input id="note-title" name="title" required maxLength={300} />
              </Field>
              <Field label="Content" htmlFor="note-content">
                <Textarea id="note-content" name="content" rows={4} required maxLength={20000} />
              </Field>
            </ActionForm>
          </Disclosure>
        </CardContent>
      </Card>
    </div>
  );
}
