"use server";

/**
 * Support and debugging Server Actions (Phase 5). Thin, validated proxies to the Zion API, which
 * re-checks authentication, roles and project scope; the database enforces the approval rules
 * (no self-approval, approval bound to the exact reply text, draft pull requests only).
 */
import {
  createDebugInvestigationSchema,
  createDraftSchema,
  createIntegrationSchema,
  createTicketSchema,
  decisionNoteSchema,
  evidenceNoteSchema,
  idSchema,
  integrationRoutesSchema,
  ticketCommentSchema,
  updateArticleSchema,
  updateDraftSchema,
  updateIntegrationSchema,
  updateProposalSchema,
  updateTicketSchema,
} from "@zion/validators";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { checkbox, formObject, runAction } from "@/lib/actions";
import { api } from "@/lib/api";

type State = ActionState | undefined;
const enc = (id: string) => encodeURIComponent(idSchema.parse(id));
const optional = (value: FormDataEntryValue | null) =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
const queuedMessage = (queued: boolean, what: string) =>
  queued ? `${what} started.` : `${what} is queued and starts when the worker is running.`;

// ───────────── Tickets ─────────────
export async function createTicket(orgSlug: string, _: State, form: FormData) {
  let id: string | undefined;
  const result = await runAction(async () => {
    const projectId = String(form.get("projectId") ?? "");
    const input = createTicketSchema.parse({
      ...formObject(form, [
        "subject",
        "description",
        "priority",
        "category",
        "reporterName",
        "reporterEmail",
      ]),
      environmentId: optional(form.get("environmentId")),
      investigate: checkbox(form, "investigate"),
    });
    ({
      data: { id },
    } = await api<{ id: string }>("POST", `/projects/${enc(projectId)}/tickets`, input));
  }, "Ticket created.");
  if (id) redirect(`/w/${encodeURIComponent(orgSlug)}/tickets/${encodeURIComponent(id)}`);
  return result;
}

export async function updateTicket(ticketId: string, _: State, form: FormData) {
  return runAction(async () => {
    const raw: Record<string, unknown> = {};
    for (const field of ["status", "priority", "category", "projectId"]) {
      const value = optional(form.get(field));
      if (value) raw[field] = value;
    }
    if (form.has("assignedTo")) raw.assignedTo = String(form.get("assignedTo") ?? "");
    await api("PATCH", `/tickets/${enc(ticketId)}`, updateTicketSchema.parse(raw));
  });
}

export async function addTicketComment(ticketId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = ticketCommentSchema.parse(formObject(form, ["body", "kind"]));
    await api("POST", `/tickets/${enc(ticketId)}/comments`, input);
  }, "Comment added.");
}

export async function applyClassification(ticketId: string): Promise<ActionState> {
  return runAction(() => api("POST", `/tickets/${enc(ticketId)}/apply-classification`), "Applied.");
}

export async function reclassifyTicket(ticketId: string): Promise<ActionState> {
  return runAction(
    () => api("POST", `/tickets/${enc(ticketId)}/classify`),
    "Classification queued.",
  );
}

export async function investigateTicket(ticketId: string): Promise<ActionState> {
  let queued = false;
  const result = await runAction(async () => {
    ({
      data: { queued },
    } = await api<{ queued: boolean }>("POST", `/tickets/${enc(ticketId)}/investigate`, {}));
  });
  return result.ok ? { ...result, message: queuedMessage(queued, "The investigation") } : result;
}

// ───────────── Investigations (Debugging Centre) ─────────────
export async function createDebugInvestigation(
  projectId: string,
  orgSlug: string,
  _: State,
  form: FormData,
) {
  let id: string | undefined;
  const result = await runAction(async () => {
    const input = createDebugInvestigationSchema.parse({
      title: form.get("title"),
      environmentId: optional(form.get("environmentId")),
      inputs: Object.fromEntries(
        ["error", "stackTrace", "code", "payload", "logs", "repositoryPath", "repositoryRef"]
          .map((k) => [k, optional(form.get(k))])
          .filter(([, v]) => v !== undefined),
      ),
    });
    ({
      data: { investigationId: id },
    } = await api<{ investigationId: string }>(
      "POST",
      `/projects/${enc(projectId)}/investigations`,
      input,
    ));
  });
  if (id) redirect(`/w/${encodeURIComponent(orgSlug)}/investigations/${encodeURIComponent(id)}`);
  return result;
}

export async function cancelInvestigation(id: string): Promise<ActionState> {
  return runAction(() => api("POST", `/investigations/${enc(id)}/cancel`), "Cancelled.");
}

export async function retryInvestigation(id: string): Promise<ActionState> {
  return runAction(() => api("POST", `/investigations/${enc(id)}/retry`), "Queued again.");
}

export async function addEvidenceNote(id: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = evidenceNoteSchema.parse(formObject(form, ["title", "content"]));
    await api("POST", `/investigations/${enc(id)}/evidence`, input);
  }, "Note added.");
}

// ───────────── Customer replies ─────────────
export async function createDraft(ticketId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = createDraftSchema.parse(formObject(form, ["body"]));
    await api("POST", `/tickets/${enc(ticketId)}/response-drafts`, input);
  }, "Draft saved.");
}

export async function updateDraft(draftId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = updateDraftSchema.parse({
      body: optional(form.get("body")),
      delivery: optional(form.get("delivery")),
    });
    await api("PATCH", `/response-drafts/${enc(draftId)}`, input);
  }, "Draft saved.");
}

const DRAFT_ACTIONS = {
  submit: ["submit-for-approval", "Submitted for approval."],
  withdraw: ["withdraw", "Withdrawn."],
  approve: ["approve", "Approved. Send it when ready."],
  reject: ["reject", "Rejected."],
} as const;

export async function decideDraft(
  draftId: string,
  action: keyof typeof DRAFT_ACTIONS,
  _: State,
  form: FormData,
) {
  const [path, message] = DRAFT_ACTIONS[action];
  return runAction(async () => {
    const input = decisionNoteSchema.parse({ note: optional(form.get("note")) });
    await api("POST", `/response-drafts/${enc(draftId)}/${path}`, input);
  }, message);
}

export async function sendDraft(draftId: string): Promise<ActionState> {
  let outcome = { queued: false, sent: false };
  const result = await runAction(async () => {
    ({ data: outcome } = await api<typeof outcome>(
      "POST",
      `/response-drafts/${enc(draftId)}/send`,
      {},
    ));
  });
  if (!result.ok) return result;
  return {
    ...result,
    message: outcome.sent
      ? "Marked as sent."
      : outcome.queued
        ? "Sending through the ticket's integration."
        : "Queued: it is sent when the worker is running.",
  };
}

// ───────────── Proposed code changes ─────────────
export async function updateProposal(id: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = updateProposalSchema.parse(
      formObject(form, ["filePath", "originalCode", "proposedCode", "explanation"]),
    );
    await api("PATCH", `/code-proposals/${enc(id)}`, input);
  }, "Proposal saved. It needs a new review.");
}

export async function reviewProposal(
  id: string,
  action: "approve" | "reject",
  _: State,
  form: FormData,
) {
  return runAction(
    async () => {
      const input = decisionNoteSchema.parse({ note: optional(form.get("note")) });
      await api("POST", `/code-proposals/${enc(id)}/${action}`, input);
    },
    action === "approve" ? "Approved. Opening a draft pull request." : "Rejected.",
  );
}

// ───────────── Resolution articles ─────────────
export async function createArticle(ticketId: string): Promise<ActionState> {
  return runAction(
    () => api("POST", `/tickets/${enc(ticketId)}/resolution-article`),
    "Article drafted.",
  );
}

export async function updateArticle(id: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = updateArticleSchema.parse(formObject(form, ["title", "body"]));
    await api("PATCH", `/resolution-articles/${enc(id)}`, input);
  });
}

export async function publishArticle(id: string): Promise<ActionState> {
  return runAction(
    () => api("POST", `/resolution-articles/${enc(id)}/publish`),
    "Published to the project's knowledge (Support resolutions).",
  );
}

export async function discardArticle(id: string): Promise<ActionState> {
  return runAction(() => api("POST", `/resolution-articles/${enc(id)}/discard`), "Discarded.");
}

// ───────────── Integrations (owners and admins) ─────────────
function integrationConfig(kind: string, form: FormData) {
  const fields =
    kind === "github"
      ? ["owner", "repo", "issueLabel"]
      : kind === "zoho_desk"
        ? ["dataCentre", "orgId", "webhookId", "delivery", "fromAddress"]
        : [];
  return Object.fromEntries(
    fields.map((f) => [f, optional(form.get(f))]).filter(([, v]) => v !== undefined),
  );
}

export async function createIntegration(organisationId: string, _: State, form: FormData) {
  return runAction(async () => {
    const kind = String(form.get("kind") ?? "");
    const input = createIntegrationSchema.parse({
      organisationId,
      kind,
      name: form.get("name"),
      clientId: optional(form.get("clientId")),
      projectId: optional(form.get("projectId")),
      config: integrationConfig(kind, form),
      autoInvestigate: checkbox(form, "autoInvestigate"),
      runAs: optional(form.get("runAs")),
    });
    const { data } = await api<{ webhookSecret: string | null }>("POST", "/integrations", input);
    return { value: data.webhookSecret ?? undefined };
  }, "Integration created as a draft.");
}

export async function updateIntegration(id: string, kind: string, _: State, form: FormData) {
  return runAction(async () => {
    const config = integrationConfig(kind, form);
    const input = updateIntegrationSchema.parse({
      name: optional(form.get("name")),
      status: optional(form.get("status")),
      config: Object.keys(config).length > 0 ? config : undefined,
      autoInvestigate: form.has("autoInvestigateShown")
        ? checkbox(form, "autoInvestigate")
        : undefined,
      runAs: form.has("runAs") ? String(form.get("runAs") ?? "") : undefined,
    });
    await api("PATCH", `/integrations/${enc(id)}`, input);
  });
}

export async function setIntegrationStatus(
  id: string,
  status: "active" | "disabled" | "draft",
): Promise<ActionState> {
  return runAction(
    () => api("PATCH", `/integrations/${enc(id)}`, { status }),
    `Integration ${status === "active" ? "activated" : status}.`,
  );
}

export async function saveIntegrationCredential(
  id: string,
  kind: string,
  _: State,
  form: FormData,
) {
  return runAction(async () => {
    const fields = kind === "github" ? ["token"] : ["clientId", "clientSecret", "refreshToken"];
    const credential = Object.fromEntries(fields.map((f) => [f, String(form.get(f) ?? "").trim()]));
    await api("PUT", `/integrations/${enc(id)}/credential`, { credential });
  }, "Credential stored encrypted. It is never shown again.");
}

export async function rotateWebhookSecret(id: string): Promise<ActionState> {
  return runAction(async () => {
    const { data } = await api<{ webhookSecret: string }>(
      "POST",
      `/integrations/${enc(id)}/webhook-secret`,
      {},
    );
    return { value: data.webhookSecret };
  }, "New secret generated. Update the sender: the old one no longer works.");
}

export async function testIntegration(id: string): Promise<ActionState> {
  let outcome = { ok: false, message: "" };
  const result = await runAction(async () => {
    ({ data: outcome } = await api<typeof outcome>("POST", `/integrations/${enc(id)}/test`, {}));
  });
  if (!result.ok) return result;
  return outcome.ok ? { ...result, message: outcome.message } : { error: outcome.message };
}

type Route = { matchField: string; matchValue: string; projectId: string };

/** The page passes the rules it shows; the API replaces the whole ordered list. */
export async function addIntegrationRoute(id: string, current: Route[], _: State, form: FormData) {
  return runAction(async () => {
    const matchField = String(form.get("matchField") ?? "");
    const next = {
      matchField,
      matchValue: matchField === "any" ? "" : String(form.get("matchValue") ?? "").trim(),
      projectId: String(form.get("projectId") ?? ""),
    };
    const routes = integrationRoutesSchema.parse({ routes: [...current, next] });
    await api("PUT", `/integrations/${enc(id)}/routes`, routes);
  }, "Rule added.");
}

export async function removeIntegrationRoute(
  id: string,
  current: Route[],
  index: number,
): Promise<ActionState> {
  return runAction(async () => {
    const routes = integrationRoutesSchema.parse({ routes: current.filter((_, i) => i !== index) });
    await api("PUT", `/integrations/${enc(id)}/routes`, routes);
  }, "Rule removed.");
}

export async function deleteIntegration(id: string): Promise<ActionState> {
  return runAction(() => api("DELETE", `/integrations/${enc(id)}`), "Integration deleted.");
}
