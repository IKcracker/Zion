"use server";

/**
 * Billing, reports, privacy and feedback Server Actions (Phase 7). Thin, validated proxies to the
 * Zion API, which re-checks the caller's role (owners pay, export and delete) and the plan.
 */
import {
  checkoutSchema,
  FEEDBACK_KINDS,
  feedbackSchema,
  generateReportSchema,
  idSchema,
  REPORT_FREQUENCIES,
  reportScheduleSchema,
} from "@zion/validators";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionState } from "@/lib/action-state";
import { checkbox, runAction } from "@/lib/actions";
import { api } from "@/lib/api";
import { getMe } from "@/lib/data";
import { createSupabase } from "@/lib/supabase/server";

type State = ActionState | undefined;
const enc = (id: string) => encodeURIComponent(idSchema.parse(id));
const ws = (orgSlug: string) => `/w/${encodeURIComponent(orgSlug)}`;
const text = (form: FormData, field: string) => {
  const value = form.get(field);
  return typeof value === "string" ? value.trim() : "";
};
const optionalNumber = (form: FormData, field: string) => {
  const value = text(form, field);
  return value === "" ? null : Number(value);
};

// ───────────── Billing ─────────────
export async function startCheckout(organisationId: string, planKey: string): Promise<ActionState> {
  let url: string | undefined;
  const result = await runAction(async () => {
    const input = checkoutSchema.parse({ planKey });
    ({
      data: { url },
    } = await api<{ reference: string; url: string }>(
      "POST",
      `/organisations/${enc(organisationId)}/billing/checkout`,
      input,
    ));
  }, "Opening checkout…");
  // The URL comes from our own API (the provider's hosted page, or the simulator in development).
  if (url && /^https?:\/\//.test(url)) redirect(url);
  return result;
}

export async function cancelSubscription(organisationId: string): Promise<ActionState> {
  return runAction(
    () => api("POST", `/organisations/${enc(organisationId)}/billing/cancel`),
    "The subscription ends at the close of the current period.",
  );
}

export async function refreshBilling(organisationId: string): Promise<ActionState> {
  return runAction(
    () => api("POST", `/organisations/${enc(organisationId)}/billing/refresh`),
    "Billing status refreshed from the provider.",
  );
}

/** Development simulator: sends the signed event through the same path as a provider webhook. */
export async function completeSimulatedCheckout(reference: string): Promise<ActionState> {
  let organisationId: string | undefined;
  const result = await runAction(async () => {
    ({
      data: { organisationId },
    } = await api<{ outcome: string; organisationId?: string }>(
      "POST",
      "/billing/simulated/complete",
      { reference: idSchema.parse(reference) },
    ));
  }, "Payment recorded.");
  if (organisationId) {
    const slug = (await getMe()).organisations.find((o) => o.id === organisationId)?.slug;
    redirect(slug ? `${ws(slug)}/settings/billing` : "/workspaces");
  }
  return result;
}

// ───────────── Reports ─────────────
export async function generateReport(orgSlug: string, _: State, form: FormData) {
  let id: string | undefined;
  const result = await runAction(async () => {
    const projectId = text(form, "projectId");
    const input = generateReportSchema.parse({
      days: text(form, "days") || undefined,
      title: text(form, "title") || undefined,
      aiSummary: checkbox(form, "aiSummary"),
    });
    ({
      data: { id },
    } = await api<{ id: string }>("POST", `/projects/${enc(projectId)}/reports`, input));
  }, "Report generated.");
  if (id) redirect(`${ws(orgSlug)}/reports/${encodeURIComponent(id)}`);
  return result;
}

export async function deleteReport(orgSlug: string, reportId: string): Promise<ActionState> {
  const result = await runAction(
    () => api("DELETE", `/reports/${enc(reportId)}`),
    "Report deleted.",
  );
  if (result.ok) redirect(`${ws(orgSlug)}/reports`);
  return result;
}

function scheduleFrom(form: FormData) {
  const frequency = z.enum(REPORT_FREQUENCIES).parse(text(form, "frequency"));
  return reportScheduleSchema.parse({
    name: text(form, "name"),
    frequency,
    timeOfDay: text(form, "timeOfDay"),
    timezone: text(form, "timezone"),
    // Only the field the frequency uses; an empty select would otherwise coerce to 0.
    dayOfWeek: frequency === "weekly" ? optionalNumber(form, "dayOfWeek") : null,
    dayOfMonth: frequency === "monthly" ? optionalNumber(form, "dayOfMonth") : null,
    recipients: form.getAll("recipients").filter((v): v is string => typeof v === "string"),
    aiSummary: checkbox(form, "aiSummary"),
    active: true,
  });
}

export async function createReportSchedule(_: State, form: FormData) {
  return runAction(async () => {
    const projectId = text(form, "projectId");
    await api("POST", `/projects/${enc(projectId)}/report-schedules`, scheduleFrom(form));
  }, "Schedule created. Recipients are notified when each report is ready.");
}

export async function setReportScheduleActive(
  scheduleId: string,
  active: boolean,
): Promise<ActionState> {
  return runAction(
    () => api("PATCH", `/report-schedules/${enc(scheduleId)}`, { active }),
    active ? "Schedule resumed." : "Schedule paused.",
  );
}

export async function deleteReportSchedule(scheduleId: string): Promise<ActionState> {
  return runAction(
    () => api("DELETE", `/report-schedules/${enc(scheduleId)}`),
    "Schedule deleted.",
  );
}

// ───────────── Data export and deletion ─────────────
export async function requestOrganisationExport(organisationId: string): Promise<ActionState> {
  return runAction(
    () =>
      api("POST", "/data-exports", {
        scope: "organisation",
        organisationId: idSchema.parse(organisationId),
      }),
    "Export requested. You will be notified when it is ready to download.",
  );
}

export async function requestAccountExport(): Promise<ActionState> {
  return runAction(
    () => api("POST", "/data-exports", { scope: "account" }),
    "Export requested. You will be notified when it is ready to download.",
  );
}

export async function requestOrganisationDeletion(
  organisationId: string,
  _: State,
  form: FormData,
) {
  return runAction(
    () =>
      api("POST", `/organisations/${enc(organisationId)}/deletion`, {
        confirmSlug: text(form, "confirmSlug"),
      }),
    "Deletion scheduled. Owners can cancel it until the date shown.",
  );
}

export async function cancelOrganisationDeletion(organisationId: string): Promise<ActionState> {
  return runAction(
    () => api("DELETE", `/organisations/${enc(organisationId)}/deletion`),
    "Deletion cancelled.",
  );
}

export async function deleteMyAccount(_: State, form: FormData) {
  const result = await runAction(
    () => api("DELETE", "/me", { confirmEmail: text(form, "confirmEmail") }),
    "Account deleted.",
  );
  if (result.ok) {
    // The auth user is gone; clear the session cookies too.
    await (await createSupabase()).auth.signOut().catch(() => null);
    redirect("/");
  }
  return result;
}

// ───────────── Feedback ─────────────
export async function sendFeedback(organisationId: string | null, _: State, form: FormData) {
  return runAction(async () => {
    const input = feedbackSchema.parse({
      organisationId: organisationId ?? undefined,
      kind: z.enum(FEEDBACK_KINDS).parse(text(form, "kind")),
      message: text(form, "message"),
      page: text(form, "page") || undefined,
      rating: text(form, "rating") || undefined,
    });
    await api("POST", "/feedback", input);
  }, "Thank you. Your feedback reached the Zion team.");
}
