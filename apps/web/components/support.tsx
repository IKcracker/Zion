import { Field, Input, Select, Textarea } from "@zion/ui/components/form";
import { StatusBadge } from "@zion/ui/components/status-badge";
import Link from "next/link";
import {
  decideDraft,
  reviewProposal,
  sendDraft,
  updateDraft,
  updateProposal,
} from "@/app/support-actions";
import { ActionForm } from "@/components/action-form";
import { Disclosure } from "@/components/page";
import { DRAFT_TONE, formatDateTime, label, PROPOSAL_TONE, webLink } from "@/lib/format";
import type { CodeProposal, ResponseDraft } from "@/lib/types";

/**
 * A customer reply and its approval state (ZION-078, ZION-079). Buttons mirror the database rules:
 * edits while a draft, approval by someone else with the approver role, sending only once approved.
 */
export function DraftCard({
  draft,
  canEdit,
  externalChannel,
}: {
  draft: ResponseDraft;
  canEdit: boolean;
  externalChannel: string | null;
}) {
  const editable = canEdit && (draft.status === "draft" || draft.status === "rejected");
  const decision = (action: "approve" | "reject", submitLabel: string, variant?: "outline") => (
    <ActionForm
      action={decideDraft.bind(null, draft.id, action)}
      submitLabel={submitLabel}
      variant={variant}
      inline
    >
      <Input
        name="note"
        placeholder="Note (optional)"
        maxLength={1000}
        aria-label="Decision note"
        className="w-56"
      />
    </ActionForm>
  );
  return (
    <div className="grid gap-3 rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {draft.authorKind === "ai" ? "Drafted by AI" : "Written by a person"} · version{" "}
          {draft.version} ·{" "}
          {draft.delivery === "external" && externalChannel
            ? `${draft.status === "sent" ? "sent" : "to be sent"} through ${externalChannel}`
            : draft.status === "sent"
              ? "sent by a person"
              : "a person sends it once approved"}
        </span>
        <StatusBadge tone={DRAFT_TONE[draft.status]}>{label(draft.status)}</StatusBadge>
      </div>
      {editable ? (
        <ActionForm
          action={updateDraft.bind(null, draft.id)}
          submitLabel="Save draft"
          variant="outline"
        >
          <Textarea
            name="body"
            defaultValue={draft.body}
            rows={8}
            maxLength={20000}
            aria-label="Reply text"
            required
          />
          {externalChannel && (
            <Field label="Delivery" htmlFor={`delivery-${draft.id}`}>
              <Select id={`delivery-${draft.id}`} name="delivery" defaultValue={draft.delivery}>
                <option value="external">Send through {externalChannel} after approval</option>
                <option value="manual">I will send it myself</option>
              </Select>
            </Field>
          )}
        </ActionForm>
      ) : (
        <p className="text-sm whitespace-pre-wrap">{draft.body}</p>
      )}
      <p className="text-xs text-muted-foreground">
        {draft.submittedAt &&
          `Submitted by ${draft.submittedByName ?? "—"} ${formatDateTime(draft.submittedAt)}. `}
        {draft.decidedAt &&
          `${label(draft.status === "rejected" ? "rejected" : "decided")} by ${draft.decidedByName ?? "—"} ${formatDateTime(draft.decidedAt)}. `}
        {draft.decisionNote && `“${draft.decisionNote}” `}
        {draft.sentAt && `Sent ${formatDateTime(draft.sentAt)}.`}
      </p>
      {draft.errorMessage && <p className="text-sm text-destructive">{draft.errorMessage}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {editable && (
          <ActionForm
            action={decideDraft.bind(null, draft.id, "submit")}
            submitLabel="Submit for approval"
            inline
          />
        )}
        {draft.status === "pending_approval" && canEdit && (
          <ActionForm
            action={decideDraft.bind(null, draft.id, "withdraw")}
            submitLabel="Withdraw"
            variant="outline"
            inline
          />
        )}
        {draft.canApprove && (
          <>
            {decision("approve", "Approve")}
            {decision("reject", "Reject", "outline")}
          </>
        )}
        {draft.approvalBlockedReason && (
          <span className="text-xs text-muted-foreground">
            {draft.approvalBlockedReason} Another approver must decide.
          </span>
        )}
        {(draft.status === "approved" || draft.status === "failed") && canEdit && (
          <ActionForm
            action={sendDraft.bind(null, draft.id)}
            submitLabel={
              draft.delivery === "external"
                ? draft.status === "failed"
                  ? "Retry sending"
                  : "Send reply"
                : "Mark as sent"
            }
            confirm={
              draft.delivery === "external"
                ? `Send this approved reply through ${externalChannel ?? "the integration"}?`
                : "Confirm you sent this exact text to the customer."
            }
            inline
          />
        )}
      </div>
    </div>
  );
}

/** A proposed change and its review (ZION-077, ZION-083). Approval opens a draft pull request only. */
export function ProposalCard({
  proposal,
  canReview,
  github,
  orgSlug,
  investigationTitle,
}: {
  proposal: CodeProposal;
  canReview: boolean;
  github: boolean;
  orgSlug?: string;
  investigationTitle?: string;
}) {
  const decide = proposal.status === "proposed" || proposal.status === "failed";
  return (
    <div className="grid gap-3 rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-mono text-sm">{proposal.filePath ?? "(no file path)"}</p>
        <StatusBadge tone={PROPOSAL_TONE[proposal.status]}>{label(proposal.status)}</StatusBadge>
      </div>
      {investigationTitle && orgSlug && (
        <Link
          className="text-xs text-primary hover:underline"
          href={`/w/${orgSlug}/investigations/${proposal.investigationId}`}
        >
          {investigationTitle}
        </Link>
      )}
      {proposal.explanation && <p className="text-sm">{proposal.explanation}</p>}
      <div className="grid gap-2 md:grid-cols-2">
        <div>
          <p className="mb-1 text-xs text-muted-foreground">Original</p>
          <pre className="max-h-72 overflow-auto rounded-md bg-destructive/5 p-3 text-xs">
            {proposal.originalCode || "(new file)"}
          </pre>
        </div>
        <div>
          <p className="mb-1 text-xs text-muted-foreground">Proposed</p>
          <pre className="max-h-72 overflow-auto rounded-md bg-success/5 p-3 text-xs">
            {proposal.proposedCode}
          </pre>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {proposal.reviewedAt &&
          `Reviewed by ${proposal.reviewedByName ?? "—"} ${formatDateTime(proposal.reviewedAt)}. `}
        {proposal.reviewNote && `“${proposal.reviewNote}” `}
        {proposal.branch && `Branch ${proposal.branch}. `}
        {webLink(proposal.pullRequestUrl) && (
          <a
            className="text-primary hover:underline"
            href={webLink(proposal.pullRequestUrl)}
            target="_blank"
            rel="noreferrer"
          >
            Draft pull request #{proposal.pullRequestNumber}
          </a>
        )}
      </p>
      {proposal.errorMessage && <p className="text-sm text-destructive">{proposal.errorMessage}</p>}
      {canReview && decide && (
        <div className="flex flex-wrap items-center gap-2">
          <ActionForm
            action={reviewProposal.bind(null, proposal.id, "approve")}
            submitLabel={
              github
                ? proposal.status === "failed"
                  ? "Retry draft pull request"
                  : "Approve and open draft PR"
                : "Approve"
            }
            confirm={
              github
                ? "Open a draft pull request with this change? Zion never merges it."
                : undefined
            }
            inline
          >
            <Input
              name="note"
              placeholder="Note (optional)"
              maxLength={1000}
              aria-label="Review note"
              className="w-56"
            />
          </ActionForm>
          {proposal.status === "proposed" && (
            <ActionForm
              action={reviewProposal.bind(null, proposal.id, "reject")}
              submitLabel="Reject"
              variant="outline"
              inline
            />
          )}
          {!github && (
            <span className="text-xs text-muted-foreground">
              No active GitHub integration: approval records the decision only.
            </span>
          )}
        </div>
      )}
      {canReview && proposal.status === "proposed" && (
        <Disclosure summary="Edit the proposal">
          <ActionForm action={updateProposal.bind(null, proposal.id)} submitLabel="Save proposal">
            <Field label="File path" htmlFor={`path-${proposal.id}`}>
              <Input
                id={`path-${proposal.id}`}
                name="filePath"
                defaultValue={proposal.filePath ?? ""}
                maxLength={500}
              />
            </Field>
            <Field
              label="Original code (must match the file exactly once; empty for a new file)"
              htmlFor={`orig-${proposal.id}`}
            >
              <Textarea
                id={`orig-${proposal.id}`}
                name="originalCode"
                defaultValue={proposal.originalCode}
                rows={6}
                className="font-mono text-xs"
              />
            </Field>
            <Field label="Proposed code" htmlFor={`prop-${proposal.id}`}>
              <Textarea
                id={`prop-${proposal.id}`}
                name="proposedCode"
                defaultValue={proposal.proposedCode}
                rows={6}
                className="font-mono text-xs"
                required
              />
            </Field>
            <Field label="Explanation" htmlFor={`expl-${proposal.id}`}>
              <Textarea
                id={`expl-${proposal.id}`}
                name="explanation"
                defaultValue={proposal.explanation}
                rows={3}
              />
            </Field>
          </ActionForm>
        </Disclosure>
      )}
    </div>
  );
}
