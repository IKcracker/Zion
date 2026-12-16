import { Field, Input } from "@zion/ui/components/form";
import { StatusBadge } from "@zion/ui/components/status-badge";
import Link from "next/link";
import { decideWorkflowApproval } from "@/app/automation-actions";
import { ActionForm } from "@/components/action-form";
import { APPROVAL_TONE, formatDateTime, label } from "@/lib/format";
import type { WorkflowApproval } from "@/lib/types";

/** A workflow's human-approval step (ZION-096). The run-as person and starter cannot decide. */
export function WorkflowApprovalCard({
  approval,
  orgSlug,
}: {
  approval: WorkflowApproval;
  orgSlug: string;
}) {
  return (
    <li className="grid gap-3 rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-medium">{approval.summary}</p>
          <p className="text-xs text-muted-foreground">
            {approval.workflowName && `${approval.workflowName} · `}
            {approval.projectName && `${approval.projectName} · `}
            step “{approval.nodeId}”{approval.runAsName && ` · runs as ${approval.runAsName}`}
            {approval.status === "pending" && ` · expires ${formatDateTime(approval.expiresAt)}`}
            {approval.runId && (
              <>
                {" · "}
                <Link
                  className="text-primary hover:underline"
                  href={`/w/${orgSlug}/workflow-runs/${approval.runId}`}
                >
                  Run
                </Link>
              </>
            )}
          </p>
        </div>
        <StatusBadge tone={APPROVAL_TONE[approval.status]}>{label(approval.status)}</StatusBadge>
      </div>
      {approval.details && (
        <p className="max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-muted/40 p-3 text-sm">
          {approval.details}
        </p>
      )}
      {approval.decidedAt && (
        <p className="text-xs text-muted-foreground">
          Decided {approval.decidedByName ? `by ${approval.decidedByName} ` : ""}
          {formatDateTime(approval.decidedAt)}
          {approval.decisionNote && ` · “${approval.decisionNote}”`}
        </p>
      )}
      {approval.canDecide && (
        <div className="flex flex-wrap items-end gap-3">
          <ActionForm
            action={decideWorkflowApproval.bind(null, approval.id, "approve")}
            submitLabel="Approve"
            confirm="Approve and let the workflow continue?"
            inline
          />
          <ActionForm
            action={decideWorkflowApproval.bind(null, approval.id, "reject")}
            submitLabel="Reject"
            variant="outline"
            inline
          >
            <Field label="Note (optional)" htmlFor={`note-${approval.id}`} className="w-64">
              <Input id={`note-${approval.id}`} name="note" maxLength={1000} />
            </Field>
          </ActionForm>
        </div>
      )}
      {approval.status === "pending" && !approval.canDecide && (
        <p className="text-xs text-muted-foreground">
          Waiting for an owner, admin or manager other than the person the workflow runs as.
        </p>
      )}
    </li>
  );
}
