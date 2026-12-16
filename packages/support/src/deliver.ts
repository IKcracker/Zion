import { applyChange, checkRepositoryPath, IntegrationError } from "@zion/integrations";
import { restoreWrapperTags } from "@zion/knowledge";

import {
  githubClient,
  INTEGRATION_COLUMNS,
  projectGitHub,
  SupportError,
  zohoClient,
  type IntegrationRow,
  type SupportDeps,
} from "./runtime";

/**
 * Outbound actions after human approval (ZION-080, ZION-083). Each is claimed once by a status
 * change, so a retried job never repeats a completed write (D-046, D-047).
 */

// ───────────────────────────── Approved replies ─────────────────────────────

/**
 * The model reads repository code inside an untrusted block, where a few tag names are escaped
 * (`&lt;input`). If it copied that form and the file holds the real one, use the real one for both
 * snippets; a file that does contain the escaped text is matched as written.
 */
export function sourceForm(file: string | null, original: string, proposed: string) {
  const restored = {
    original: restoreWrapperTags(original),
    proposed: restoreWrapperTags(proposed),
  };
  if (file === null || (restored.original === original && restored.proposed === proposed))
    return { original, proposed };
  const lf = (text: string) => text.replace(/\r\n/g, "\n");
  const text = lf(file);
  const asWritten = (original && text.includes(lf(original))) || text.includes(lf(proposed));
  const asSource =
    (restored.original && text.includes(lf(restored.original))) ||
    text.includes(lf(restored.proposed));
  return !asWritten && asSource ? restored : { original, proposed };
}

export async function deliverDraft(
  deps: SupportDeps,
  draftId: string,
): Promise<{ status: string; reason?: string }> {
  // Claim: only an approved, external reply whose text still matches what was approved.
  const claimed = (
    await deps.privileged.query<{
      id: string;
      organisationId: string;
      ticketId: string;
      body: string;
    }>(
      `update public.response_drafts set status = 'sending'
       where id = $1 and status = 'approved' and delivery = 'external'
         and approved_hash = encode(sha256(convert_to(body, 'UTF8')), 'hex')
       returning id, organisation_id as "organisationId", ticket_id as "ticketId", body`,
      [draftId],
    )
  ).rows[0];
  if (!claimed) return { status: "skipped", reason: "not an approved external reply" };

  const finish = (
    status: "sent" | "failed",
    fields: { externalId?: string | null; error?: string },
  ) =>
    deps.privileged.query(
      `update public.response_drafts set status = $2::text::public.draft_status, external_id = $3, error_message = $4
       where id = $1 and status = 'sending'`,
      [draftId, status, fields.externalId ?? null, fields.error?.slice(0, 1000) ?? null],
    );

  try {
    const ticket = (
      await deps.privileged.query<{
        externalId: string | null;
        reporterEmail: string | null;
        integrationId: string | null;
      }>(
        `select external_id as "externalId", reporter_email as "reporterEmail", integration_id as "integrationId"
         from public.support_tickets where id = $1 and organisation_id = $2`,
        [claimed.ticketId, claimed.organisationId],
      )
    ).rows[0];
    if (!ticket?.integrationId || !ticket.externalId) {
      throw new SupportError(
        "This ticket has no external system to reply through. Send it yourself and mark it as sent.",
      );
    }
    const integration = (
      await deps.privileged.query<IntegrationRow>(
        `select ${INTEGRATION_COLUMNS} from public.integrations i where i.id = $1 and i.organisation_id = $2`,
        [ticket.integrationId, claimed.organisationId],
      )
    ).rows[0];
    if (!integration || integration.status !== "active")
      throw new SupportError("The ticket's integration is not active.");

    let externalId: string | null = null;
    if (integration.kind === "github") {
      const client = await githubClient(deps, integration);
      const marker = `<!-- zion:reply:${draftId} -->`;
      externalId = await client.findIssueComment(ticket.externalId, marker);
      externalId ??= (
        await client.commentOnIssue(ticket.externalId, `${claimed.body}\n\n${marker}`)
      ).externalId;
    } else if (integration.kind === "zoho_desk") {
      const { config, client } = await zohoClient(deps, integration);
      if (config.delivery === "reply") {
        if (!ticket.reporterEmail)
          throw new SupportError("The ticket has no customer email address.");
        externalId = (
          await client.sendReply(ticket.externalId, {
            to: ticket.reporterEmail,
            text: claimed.body,
          })
        ).externalId;
      } else {
        externalId = (
          await client.addComment(
            ticket.externalId,
            `Approved reply from Zion. Send it to the customer from Zoho Desk:\n\n${claimed.body}`,
            false,
          )
        ).externalId;
      }
    } else {
      throw new SupportError(
        "Generic webhooks have no reply channel. Send the reply yourself and mark it as sent.",
      );
    }
    await finish("sent", { externalId });
    await deps.privileged.query(
      `update public.support_tickets set status = 'awaiting_customer'
       where id = $1 and status in ('awaiting_review', 'investigating', 'open')`,
      [claimed.ticketId],
    );
    return { status: "sent" };
  } catch (error) {
    const known = error instanceof SupportError || error instanceof IntegrationError;
    const uncertain = error instanceof IntegrationError && error.uncertain;
    const message =
      (known ? error.message : "Delivery failed unexpectedly.") +
      (uncertain ? " It may have been delivered: check the ticket before retrying." : "");
    await finish("failed", { error: message });
    return { status: "failed", reason: message };
  }
}

// ───────────────────────────── Draft pull requests ─────────────────────────────

export async function openPullRequest(
  deps: SupportDeps,
  proposalId: string,
): Promise<{ status: string; reason?: string }> {
  const claimed = (
    await deps.privileged.query<{
      id: string;
      organisationId: string;
      projectId: string;
      investigationId: string;
      filePath: string | null;
      originalCode: string;
      proposedCode: string;
      explanation: string;
      title: string;
      ticketNumber: number | null;
    }>(
      `update public.code_change_proposals p set status = 'opening'
       from public.investigations i left join public.support_tickets t on t.id = i.ticket_id
       where p.id = $1 and p.status = 'approved' and i.id = p.investigation_id
       returning p.id, p.organisation_id as "organisationId", p.project_id as "projectId",
         p.investigation_id as "investigationId", p.file_path as "filePath", p.original_code as "originalCode",
         p.proposed_code as "proposedCode", p.explanation, i.title, t.number as "ticketNumber"`,
      [proposalId],
    )
  ).rows[0];
  if (!claimed) return { status: "skipped", reason: "not an approved proposal" };

  const finish = (
    status: "opened" | "failed",
    fields: {
      branch?: string;
      url?: string;
      number?: number;
      error?: string;
      integrationId?: string;
    },
  ) =>
    deps.privileged.query(
      `update public.code_change_proposals set status = $2::text::public.proposal_status, branch = coalesce($3, branch),
         pull_request_url = $4, pull_request_number = $5, error_message = $6, integration_id = coalesce($7, integration_id)
       where id = $1 and status = 'opening'`,
      [
        proposalId,
        status,
        fields.branch ?? null,
        fields.url ?? null,
        fields.number ?? null,
        fields.error?.slice(0, 1000) ?? null,
        fields.integrationId ?? null,
      ],
    );

  try {
    if (!claimed.filePath)
      throw new SupportError(
        "The proposal has no file path. Add one before opening a pull request.",
      );
    const path = checkRepositoryPath(claimed.filePath);
    const integration = await projectGitHub(
      deps.privileged,
      claimed.organisationId,
      claimed.projectId,
    );
    if (!integration) throw new SupportError("The project has no active GitHub integration.");
    const client = await githubClient(deps, integration);
    const { defaultBranch } = await client.repository();
    const prefix = claimed.ticketNumber ? `ticket-${claimed.ticketNumber}` : "debug";
    const branch = `zion/${prefix}-${claimed.id.slice(0, 8)}`;

    const existingPr = await client.findPullRequest(branch);
    if (existingPr) {
      await finish("opened", {
        branch,
        url: existingPr.url,
        number: existingPr.number,
        integrationId: integration.id,
      });
      return { status: "opened" };
    }
    // A new branch from the default branch; never an existing branch someone else owns.
    if (!(await client.branchSha(branch))) {
      const base = await client.branchSha(defaultBranch);
      if (!base) throw new SupportError(`The default branch ${defaultBranch} was not found.`);
      await client.createBranch(branch, base);
    }
    const file = await client.getFile(path, branch);
    // A retry after a partial run finds the change on the branch: the proposed code is there and the
    // original no longer appears outside it (the proposed code often contains the original line).
    const code = sourceForm(file?.text ?? null, claimed.originalCode, claimed.proposedCode);
    const alreadyApplied =
      file !== null &&
      file.text.includes(code.proposed) &&
      (!code.original || !file.text.replace(code.proposed, "").includes(code.original));
    if (!alreadyApplied) {
      const text = applyChange(file?.text ?? null, code.original, code.proposed);
      await client.putFile({
        path,
        text,
        branch,
        sha: file?.sha,
        message: `Zion: ${claimed.title.slice(0, 60)}`,
      });
    }
    const body = [
      `Proposed by a Zion investigation${claimed.ticketNumber ? ` for support ticket #${claimed.ticketNumber}` : ""} and approved in Zion for a draft pull request.`,
      "",
      claimed.explanation || "(no explanation)",
      "",
      "Review, test and merge through the repository's normal process. Zion never merges.",
    ].join("\n");
    const pr = await client.createDraftPullRequest({
      title: `[Zion] ${claimed.title}`.slice(0, 200),
      head: branch,
      base: defaultBranch,
      body,
    });
    await finish("opened", {
      branch,
      url: pr.url,
      number: pr.number,
      integrationId: integration.id,
    });
    return { status: "opened" };
  } catch (error) {
    const message =
      error instanceof SupportError || error instanceof IntegrationError
        ? error.message
        : "Opening the pull request failed unexpectedly.";
    await finish("failed", { error: message });
    return { status: "failed", reason: message };
  }
}
