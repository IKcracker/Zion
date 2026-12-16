import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Alert } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { deleteReport } from "@/app/commercial-actions";
import { ActionForm } from "@/components/action-form";
import { ListSkeleton, PageHeader } from "@/components/page";
import { apiGet } from "@/lib/api";
import { getWorkspace, orNotFound } from "@/lib/data";
import { formatDate, formatDateTime, formatUsd, HEALTH_TONE, label } from "@/lib/format";
import type { ReactNode } from "react";
import type { ReportDetail } from "@/lib/types";

export const metadata: Metadata = { title: "Report" };

type Props = PageProps<"/w/[orgSlug]/reports/[reportId]">;

export default function ReportPage({ params }: Props) {
  return (
    <Suspense fallback={<ListSkeleton rows={6} />}>
      <ReportView params={params} />
    </Suspense>
  );
}

async function ReportView({ params }: Pick<Props, "params">) {
  const { orgSlug, reportId } = await params;
  const org = await getWorkspace(orgSlug);
  const report = await orNotFound(apiGet<ReportDetail>(`/reports/${encodeURIComponent(reportId)}`));
  const base = `/w/${org.slug}`;
  const f = report.facts;

  return (
    <div className="grid gap-6">
      <PageHeader
        title={report.title}
        description={`${f.project.client} · ${formatDate(report.periodStart)} – ${formatDate(report.periodEnd)}`}
        actions={
          <div className="flex items-center gap-3">
            <Link className="text-sm text-primary hover:underline" href={`${base}/reports`}>
              All reports
            </Link>
            {report.canDelete && (
              <ActionForm
                action={deleteReport.bind(null, org.slug, report.id)}
                submitLabel="Delete"
                variant="ghost"
                size="sm"
                inline
                quiet
                confirm="Delete this report? This cannot be undone."
              />
            )}
          </div>
        }
      />

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>Summary</CardTitle>
            <StatusBadge tone={report.summarySource === "ai" ? "info" : "neutral"}>
              {report.summarySource === "ai"
                ? "AI summary of the figures below"
                : "From the figures below"}
            </StatusBadge>
          </div>
          <CardDescription>
            Generated {formatDateTime(report.createdAt)}
            {report.generatedByName ? ` by ${report.generatedByName}` : " on schedule"}.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {report.aiNote && <Alert tone="info">{report.aiNote}</Alert>}
          <p className="whitespace-pre-line text-sm leading-relaxed">{report.summary}</p>
        </CardContent>
      </Card>

      <section aria-label="Figures" className="grid gap-4 md:grid-cols-2">
        <FactCard title="Project">
          <Row label="Project">
            <Link className="hover:underline" href={`${base}/projects/${report.projectId}`}>
              <span className="font-mono text-xs">{f.project.code}</span> {f.project.name}
            </Link>
          </Row>
          <Row label="Status">{label(f.project.status)}</Row>
          <Row label="Health">
            <StatusBadge tone={HEALTH_TONE[f.project.health]}>
              {label(f.project.health)}
            </StatusBadge>
          </Row>
          <Row label="Period">{f.period.days} days</Row>
        </FactCard>
        <FactCard title="Support tickets">
          <Row label="Received">{f.tickets.received}</Row>
          <Row label="Resolved">{f.tickets.resolved}</Row>
          <Row label="Open now">{f.tickets.open}</Row>
          <Row label="Average resolution">
            {f.tickets.avgResolutionHours === null ? "—" : `${f.tickets.avgResolutionHours} h`}
          </Row>
        </FactCard>
        <FactCard title="Automation">
          <Row label="Investigations completed">{f.investigations.completed}</Row>
          <Row label="Investigations failed">{f.investigations.failed}</Row>
          <Row label="Agent runs">{runs(f.agentRuns)}</Row>
          <Row label="Agent success rate">
            {f.agentRuns.successRate === null ? "—" : `${f.agentRuns.successRate}%`}
          </Row>
          <Row label="Workflow runs">{runs(f.workflowRuns)}</Row>
          <Row label="Approvals waiting">{f.approvals.pending}</Row>
        </FactCard>
        <FactCard title="Tools, knowledge and AI">
          <Row label="MCP connections">
            {f.mcp.connections}
            {f.mcp.unhealthy > 0 ? ` (${f.mcp.unhealthy} unhealthy)` : ""}
          </Row>
          <Row label="MCP tool calls">
            {f.mcp.executions}
            {f.mcp.failedExecutions > 0 ? ` (${f.mcp.failedExecutions} failed)` : ""}
          </Row>
          <Row label="Knowledge documents">
            {f.knowledge.documents} ({f.knowledge.added} added)
          </Row>
          <Row label="AI calls">{f.ai.calls}</Row>
          <Row label="Estimated AI cost">{formatUsd(f.ai.costUsd)}</Row>
        </FactCard>
      </section>
    </div>
  );
}

const runs = (r: { total: number; completed: number; failed: number }) =>
  `${r.total} (${r.completed} completed, ${r.failed} failed)`;

function FactCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-sm">{children}</dl>
      </CardContent>
    </Card>
  );
}

function Row({ label: name, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="text-right tabular-nums">{children}</dd>
    </>
  );
}
