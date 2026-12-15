import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Field, Input } from "@zion/ui/components/form";
import { EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { approveAction, rejectAction } from "@/app/mcp-actions";
import { ActionForm } from "@/components/action-form";
import { ListSkeleton, PageHeader } from "@/components/page";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace } from "@/lib/data";
import { APPROVAL_TONE, formatDateTime, formatJson, label, RISK_TONE } from "@/lib/format";
import type { ApprovalRequest } from "@/lib/types";

export const metadata: Metadata = { title: "Approvals" };

type Props = PageProps<"/w/[orgSlug]/approvals">;

export default function ApprovalsPage({ params }: Props) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Approvals"
        description="Actions held for a human decision. Approving executes the exact arguments shown, after Zion re-checks the tool version, the requester's access and the current policy."
      />
      <Suspense fallback={<ListSkeleton />}>
        <Approvals params={params} />
      </Suspense>
    </div>
  );
}

function ApprovalCard({ approval, orgSlug }: { approval: ApprovalRequest; orgSlug: string }) {
  const requester = approval.requestedByName || approval.requestedByEmail || "Unknown user";
  return (
    <li className="grid gap-3 rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-mono text-sm font-medium">{approval.toolName}</p>
          <p className="text-xs text-muted-foreground">
            {approval.projectName} · {approval.environmentName} ({label(approval.environmentKind)})
            · requested by {requester} via{" "}
            {approval.channel === "gateway" ? "an MCP client" : "Zion"} ·{" "}
            {formatDateTime(approval.createdAt)}
          </p>
        </div>
        <div className="flex gap-2">
          <StatusBadge tone={RISK_TONE[approval.riskLevel]}>
            {label(approval.riskLevel)} risk
          </StatusBadge>
          <StatusBadge tone={APPROVAL_TONE[approval.status]}>{label(approval.status)}</StatusBadge>
        </div>
      </div>
      <p className="text-sm">
        {label(approval.operationType)} — {approval.policyReason}
      </p>
      <pre className="max-h-64 overflow-auto rounded-md bg-muted/40 p-3 text-xs">
        {formatJson(approval.arguments)}
      </pre>
      <p className="text-xs text-muted-foreground">
        Tool version {approval.toolVersion} · arguments hash{" "}
        <span className="font-mono">{approval.argumentsHash.slice(0, 16)}…</span>
        {approval.status === "pending" && ` · expires ${formatDateTime(approval.expiresAt)}`}
        {approval.decidedAt &&
          ` · decided by ${approval.decidedByName ?? "—"} ${formatDateTime(approval.decidedAt)}`}
        {approval.rejectionReason && ` · “${approval.rejectionReason}”`}
        {" · "}
        <Link
          className="text-primary hover:underline"
          href={`/w/${orgSlug}/mcp/${approval.connectionId}`}
        >
          Connection
        </Link>
      </p>
      {approval.canDecide && (
        <div className="flex flex-wrap items-end gap-3">
          <ActionForm
            action={approveAction.bind(null, approval.id)}
            submitLabel="Approve and execute"
            confirm="Execute this action now with the arguments shown?"
            inline
          />
          <ActionForm
            action={rejectAction.bind(null, approval.id)}
            submitLabel="Reject"
            variant="outline"
            inline
          >
            <Field label="Reason (optional)" htmlFor={`reason-${approval.id}`} className="w-64">
              <Input id={`reason-${approval.id}`} name="reason" maxLength={1000} />
            </Field>
          </ActionForm>
        </div>
      )}
      {approval.status === "pending" && !approval.canDecide && (
        <p className="text-xs text-muted-foreground">
          Waiting for an owner, admin or manager
          {approval.environmentKind === "production" ? " other than the requester" : ""}.
        </p>
      )}
    </li>
  );
}

async function Approvals({ params }: Pick<Props, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  const approvals = await apiGet<ApprovalRequest[]>(
    `/approvals${qs({ organisationId: org.id, limit: "100" })}`,
  );
  const pending = approvals.filter((a) => a.status === "pending");
  const decided = approvals.filter((a) => a.status !== "pending");
  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Waiting for a decision</CardTitle>
          <CardDescription>
            AI clients cannot approve their own requests; decisions happen here.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {pending.length === 0 ? (
            <EmptyState
              title="Nothing waiting"
              description="Requests that need approval appear here."
            />
          ) : (
            <ul className="grid gap-3">
              {pending.map((a) => (
                <ApprovalCard key={a.id} approval={a} orgSlug={org.slug} />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      {decided.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Recent decisions</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-3">
              {decided.map((a) => (
                <ApprovalCard key={a.id} approval={a} orgSlug={org.slug} />
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
