"use server";

/**
 * Agent and workflow Server Actions (Phase 6). Thin, validated proxies to the Zion API, which
 * re-checks roles, project scope and tool policy; the database pins the run-as person, keeps
 * versions immutable and refuses self-approval.
 */
import {
  createAgentSchema,
  createWorkflowSchema,
  decisionNoteSchema,
  idSchema,
  NOTIFICATION_KINDS,
  notificationPreferencesSchema,
  runAgentSchema,
  runWorkflowSchema,
  saveTemplateSchema,
  updateAgentSchema,
  updateWorkflowSchema,
} from "@zion/validators";
import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/action-state";
import { formObject, runAction } from "@/lib/actions";
import { api } from "@/lib/api";

type State = ActionState | undefined;
const enc = (id: string) => encodeURIComponent(idSchema.parse(id));
const ws = (orgSlug: string) => `/w/${encodeURIComponent(orgSlug)}`;
const text = (form: FormData, field: string) => {
  const value = form.get(field);
  return typeof value === "string" ? value.trim() : "";
};
const queued = (yes: boolean, what: string) =>
  yes ? `${what} started.` : `${what} is queued and starts when the worker is running.`;

// ───────────── Agents ─────────────
export async function createAgent(orgSlug: string, _: State, form: FormData) {
  let id: string | undefined;
  const result = await runAction(async () => {
    const projectId = text(form, "projectId");
    const input = createAgentSchema.parse(
      formObject(form, ["name", "description", "templateId", "environmentId"]),
    );
    ({
      data: { id },
    } = await api<{ id: string }>("POST", `/projects/${enc(projectId)}/agents`, input));
  }, "Agent created.");
  if (id) redirect(`${ws(orgSlug)}/agents/${encodeURIComponent(id)}`);
  return result;
}

/** Builds the trigger object from the configuration form's trigger fields. */
function triggerFrom(form: FormData): Record<string, unknown> {
  const kind = text(form, "triggerKind") || "manual";
  const input = text(form, "triggerInput");
  if (kind === "schedule") {
    const type = text(form, "scheduleType");
    const schedule =
      type === "weekly"
        ? {
            type,
            time: text(form, "scheduleTime"),
            days: form.getAll("scheduleDays").map((d) => Number(d)),
            timezone: text(form, "scheduleTimezone") || "UTC",
          }
        : { type: "interval", minutes: Number(text(form, "scheduleMinutes") || 60) };
    return { kind, schedule, input };
  }
  if (kind === "event") {
    const filters: Record<string, string> = {};
    for (const [key, value] of form.entries()) {
      if (key.startsWith("filter.") && typeof value === "string" && value.trim()) {
        filters[key.slice(7)] = value.trim();
      }
    }
    return { kind, event: text(form, "eventType"), filters, input };
  }
  return { kind: "manual" };
}

export async function updateAgent(agentId: string, _: State, form: FormData) {
  return runAction(async () => {
    const input = updateAgentSchema.parse({
      ...formObject(form, [
        "name",
        "description",
        "instructions",
        "environmentId",
        "modelId",
        "maxExecutionSeconds",
        "maxToolCalls",
        "maxIterations",
        "maxTokenBudget",
        "maxCostUsd",
        "maxConcurrentRuns",
      ]),
      toolIds: form.getAll("toolIds").map(String),
      collectionIds: form.getAll("collectionIds").map(String),
      trigger: triggerFrom(form),
    });
    await api("PATCH", `/agents/${enc(agentId)}`, input);
  }, "Draft saved. Publish to make it the version that runs.");
}

export async function setAgentStatus(agentId: string, status: string): Promise<ActionState> {
  return runAction(
    () => api("PATCH", `/agents/${enc(agentId)}`, updateAgentSchema.parse({ status })),
    "Status changed.",
  );
}

export async function publishAgent(agentId: string): Promise<ActionState> {
  let version = 0;
  const result = await runAction(async () => {
    version = (await api<{ version: number }>("POST", `/agents/${enc(agentId)}/publish`)).data
      .version;
  });
  return result.ok ? { ...result, message: `Published version ${version}.` } : result;
}

export async function runAgentAction(orgSlug: string, agentId: string, _: State, form: FormData) {
  let id: string | undefined;
  const result = await runAction(async () => {
    const input = runAgentSchema.parse(formObject(form, ["input"]));
    const res = await api<{ id: string; queued: boolean }>(
      "POST",
      `/agents/${enc(agentId)}/run`,
      input,
    );
    id = res.data.id;
    return { value: queued(res.data.queued, "Run") };
  });
  if (id) redirect(`${ws(orgSlug)}/agent-runs/${encodeURIComponent(id)}`);
  return result;
}

export async function saveAgentTemplate(agentId: string, _: State, form: FormData) {
  return runAction(async () => {
    const name = text(form, "name");
    await api(
      "POST",
      `/agents/${enc(agentId)}/save-as-template`,
      saveTemplateSchema.parse(name ? { name } : {}),
    );
  }, "Saved as an organisation template (instructions and limits only).");
}

export async function deleteAgent(orgSlug: string, agentId: string): Promise<ActionState> {
  const result = await runAction(() => api("DELETE", `/agents/${enc(agentId)}`));
  if (result.ok) redirect(`${ws(orgSlug)}/agents`);
  return result;
}

export async function cancelAgentRun(runId: string): Promise<ActionState> {
  return runAction(() => api("POST", `/agent-runs/${enc(runId)}/cancel`), "Run cancelled.");
}

// ───────────── Workflows ─────────────
export async function createWorkflow(orgSlug: string, _: State, form: FormData) {
  let id: string | undefined;
  const result = await runAction(async () => {
    const projectId = text(form, "projectId");
    const input = createWorkflowSchema.parse(
      formObject(form, ["name", "description", "exampleAgentId"]),
    );
    ({
      data: { id },
    } = await api<{ id: string }>("POST", `/projects/${enc(projectId)}/workflows`, input));
  }, "Workflow created.");
  if (id) redirect(`${ws(orgSlug)}/workflows/${encodeURIComponent(id)}`);
  return result;
}

/** Called by the visual editor. Returns the validation problems that block publishing. */
export async function saveWorkflowDefinition(
  workflowId: string,
  definition: unknown,
): Promise<ActionState & { problems?: string[] }> {
  let problems: string[] = [];
  const result = await runAction(async () => {
    const input = updateWorkflowSchema.parse({ definition });
    problems = (await api<{ problems: string[] }>("PATCH", `/workflows/${enc(workflowId)}`, input))
      .data.problems;
  }, "Draft saved.");
  return { ...result, problems };
}

export async function updateWorkflowDetails(workflowId: string, _: State, form: FormData) {
  return runAction(
    () =>
      api(
        "PATCH",
        `/workflows/${enc(workflowId)}`,
        updateWorkflowSchema.parse(formObject(form, ["name", "description"])),
      ),
    "Saved.",
  );
}

export async function setWorkflowStatus(workflowId: string, status: string): Promise<ActionState> {
  return runAction(
    () => api("PATCH", `/workflows/${enc(workflowId)}`, updateWorkflowSchema.parse({ status })),
    "Status changed.",
  );
}

export async function publishWorkflow(workflowId: string): Promise<ActionState> {
  let version = 0;
  const result = await runAction(async () => {
    version = (await api<{ version: number }>("POST", `/workflows/${enc(workflowId)}/publish`)).data
      .version;
  });
  return result.ok ? { ...result, message: `Published version ${version}.` } : result;
}

export async function runWorkflowAction(
  orgSlug: string,
  workflowId: string,
  _: State,
  form: FormData,
) {
  const raw = text(form, "input");
  let input: unknown = {};
  try {
    input = raw ? JSON.parse(raw) : {};
  } catch {
    return { error: 'Run input must be a JSON object, e.g. {"recordId": "rec_001"}.' };
  }
  let id: string | undefined;
  const result = await runAction(async () => {
    const body = runWorkflowSchema.parse({ input });
    id = (await api<{ id: string }>("POST", `/workflows/${enc(workflowId)}/run`, body)).data.id;
  });
  if (id) redirect(`${ws(orgSlug)}/workflow-runs/${encodeURIComponent(id)}`);
  return result;
}

export async function deleteWorkflow(orgSlug: string, workflowId: string): Promise<ActionState> {
  const result = await runAction(() => api("DELETE", `/workflows/${enc(workflowId)}`));
  if (result.ok) redirect(`${ws(orgSlug)}/workflows`);
  return result;
}

export async function cancelWorkflowRun(runId: string): Promise<ActionState> {
  return runAction(() => api("POST", `/workflow-runs/${enc(runId)}/cancel`), "Run cancelled.");
}

export async function retryWorkflowRun(runId: string): Promise<ActionState> {
  return runAction(
    () => api("POST", `/workflow-runs/${enc(runId)}/retry`),
    "Retrying the failed steps; completed steps are not repeated.",
  );
}

export async function decideWorkflowApproval(
  approvalId: string,
  decision: "approve" | "reject",
  _: State,
  form: FormData,
) {
  return runAction(
    () =>
      api(
        "POST",
        `/workflow-approvals/${enc(approvalId)}/${decision}`,
        decisionNoteSchema.parse({ note: text(form, "note") || undefined }),
      ),
    decision === "approve"
      ? "Approved; the workflow continues."
      : "Rejected; the run is cancelled.",
  );
}

// ───────────── Notifications ─────────────
export async function markNotificationsRead(
  organisationId: string,
  ids: string[] | "all",
): Promise<ActionState> {
  return runAction(
    () =>
      api("POST", "/notifications/read", {
        organisationId: idSchema.parse(organisationId),
        ...(ids === "all" ? { all: true } : { ids: ids.map((id) => idSchema.parse(id)) }),
      }),
    "Marked as read.",
  );
}

export async function saveNotificationPreferences(
  organisationId: string,
  _: State,
  form: FormData,
) {
  return runAction(async () => {
    const muted = NOTIFICATION_KINDS.filter((kind) => form.get(`notify.${kind}`) !== "on");
    await api(
      "PUT",
      "/notification-preferences",
      notificationPreferencesSchema.parse({ organisationId, muted }),
    );
  }, "Preferences saved.");
}
