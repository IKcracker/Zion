import { isAdminRole } from "@zion/auth/permissions";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Checkbox, Field, Input, Select } from "@zion/ui/components/form";
import { EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  createReportSchedule,
  deleteReportSchedule,
  generateReport,
  setReportScheduleActive,
} from "@/app/commercial-actions";
import { ActionForm } from "@/components/action-form";
import { Disclosure, ListSkeleton, PageHeader } from "@/components/page";
import { ScopeNotice } from "@/components/scope-notice";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace } from "@/lib/data";
import { displayName, formatDate, formatDateTime, label, WEEKDAYS } from "@/lib/format";
import { getScope } from "@/lib/scope";
import { inScope } from "@/lib/scope-shared";
import type { Member, OrganisationPlan, Report, ReportSchedule } from "@/lib/types";

export const metadata: Metadata = { title: "Reports" };

type Props = PageProps<"/w/[orgSlug]/reports">;

export default function ReportsPage({ params }: Props) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Project reports"
        description="Each report is built from recorded activity in the period. An optional AI summary may only restate those figures; it is discarded if it adds any."
      />
      <Suspense fallback={<ListSkeleton rows={6} />}>
        <Reports params={params} />
      </Suspense>
    </div>
  );
}

async function Reports({ params }: Pick<Props, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  const scope = qs({ organisationId: org.id });
  const canSchedule = isAdminRole(org.role) || org.role === "manager" || org.role === "developer";
  const [allReports, allSchedules, work, members, plan] = await Promise.all([
    apiGet<Report[]>(`/reports${scope}`),
    apiGet<ReportSchedule[]>(`/report-schedules${scope}`),
    getScope(org.id),
    canSchedule ? apiGet<Member[]>(`/organisations/${org.id}/members`) : [],
    apiGet<OrganisationPlan>(`/organisations/${org.id}/plan`),
  ]);
  const base = `/w/${org.slug}`;
  // The header's project narrows both lists and starts both forms (D-075).
  const reports = allReports.filter((r) => inScope(work, r));
  const schedules = allSchedules.filter((s) => inScope(work, s));
  const open = work.projects.filter((p) => p.status !== "archived");
  const defaultProject = open.some((p) => p.id === work.projectId) ? work.projectId! : undefined;
  const scheduleLimit = plan.entitlements.find((e) => e.key === "report_schedules");
  const atLimit =
    scheduleLimit?.limit !== null &&
    scheduleLimit?.limit !== undefined &&
    (scheduleLimit.used ?? 0) >= scheduleLimit.limit;

  return (
    <div className="grid gap-6">
      <ScopeNotice
        scope={work}
        organisationId={org.id}
        shown={reports.length + schedules.length}
        total={allReports.length + allSchedules.length}
        noun="reports and schedules"
      />
      <Card>
        <CardHeader>
          <CardTitle>Generate a report</CardTitle>
          <CardDescription>For the period ending now.</CardDescription>
        </CardHeader>
        <CardContent>
          {open.length === 0 ? (
            <EmptyState title="No projects to report on" />
          ) : (
            <ActionForm action={generateReport.bind(null, org.slug)} submitLabel="Generate report">
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Project" htmlFor="report-project">
                  <Select
                    id="report-project"
                    name="projectId"
                    required
                    defaultValue={defaultProject}
                  >
                    {open.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} · {p.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Period" htmlFor="report-days">
                  <Select id="report-days" name="days" defaultValue="7">
                    <option value="1">Last day</option>
                    <option value="7">Last 7 days</option>
                    <option value="30">Last 30 days</option>
                    <option value="90">Last 90 days</option>
                  </Select>
                </Field>
                <Field label="Title (optional)" htmlFor="report-title">
                  <Input id="report-title" name="title" maxLength={200} />
                </Field>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox name="aiSummary" />
                Add an AI summary (uses the organisation&apos;s AI provider and budget)
              </label>
            </ActionForm>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Scheduled reports</CardTitle>
          <CardDescription>
            Generated automatically and announced to the recipients who can see the project.
            {scheduleLimit && scheduleLimit.limit !== null
              ? ` Your plan allows ${scheduleLimit.limit}.`
              : ""}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {schedules.length === 0 ? (
            <EmptyState title="No schedules" />
          ) : (
            <ul className="divide-y divide-border">
              {schedules.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {s.name}{" "}
                      <span className="font-mono text-xs text-muted-foreground">
                        {s.projectCode}
                      </span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {cadence(s)} · next {s.active ? formatDateTime(s.nextRunAt) : "paused"}
                      {s.lastRunAt ? ` · last ${formatDateTime(s.lastRunAt)}` : ""}
                    </p>
                  </div>
                  <StatusBadge tone={s.active ? "success" : "neutral"}>
                    {s.active ? "Active" : "Paused"}
                  </StatusBadge>
                  {s.canManage && (
                    <div className="ml-auto flex gap-2">
                      <ActionForm
                        action={setReportScheduleActive.bind(null, s.id, !s.active)}
                        submitLabel={s.active ? "Pause" : "Resume"}
                        variant="outline"
                        size="sm"
                        inline
                        quiet
                      />
                      <ActionForm
                        action={deleteReportSchedule.bind(null, s.id)}
                        submitLabel="Delete"
                        variant="ghost"
                        size="sm"
                        inline
                        quiet
                        confirm={`Delete the schedule "${s.name}"? Reports it already produced are kept.`}
                      />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canSchedule && open.length > 0 && !atLimit && (
            <Disclosure summary="New schedule">
              <ActionForm
                action={createReportSchedule}
                submitLabel="Create schedule"
                resetOnSuccess
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Project" htmlFor="schedule-project">
                    <Select
                      id="schedule-project"
                      name="projectId"
                      required
                      defaultValue={defaultProject}
                    >
                      {open.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.code} · {p.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Name" htmlFor="schedule-name">
                    <Input
                      id="schedule-name"
                      name="name"
                      required
                      maxLength={120}
                      placeholder="Weekly client update"
                    />
                  </Field>
                  <Field
                    label="Frequency"
                    htmlFor="schedule-frequency"
                    hint="Weekly uses the weekday; monthly uses the day of the month."
                  >
                    <Select id="schedule-frequency" name="frequency" defaultValue="weekly">
                      <option value="daily">Daily</option>
                      <option value="weekly">Weekly</option>
                      <option value="monthly">Monthly</option>
                    </Select>
                  </Field>
                  <Field
                    label="Time"
                    htmlFor="schedule-time"
                    hint="24-hour, in the time zone below."
                  >
                    <Input
                      id="schedule-time"
                      name="timeOfDay"
                      type="time"
                      defaultValue="08:00"
                      required
                    />
                  </Field>
                  <Field label="Weekday" htmlFor="schedule-weekday">
                    <Select id="schedule-weekday" name="dayOfWeek" defaultValue="1">
                      {WEEKDAYS.map((day, i) => (
                        <option key={day} value={i}>
                          {day}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Day of month" htmlFor="schedule-dom" hint="1–28.">
                    <Input
                      id="schedule-dom"
                      name="dayOfMonth"
                      type="number"
                      min={1}
                      max={28}
                      defaultValue={1}
                    />
                  </Field>
                  <Field label="Time zone" htmlFor="schedule-tz" hint="IANA name.">
                    <Input
                      id="schedule-tz"
                      name="timezone"
                      defaultValue={org.timezone}
                      required
                      maxLength={64}
                    />
                  </Field>
                </div>
                <fieldset className="grid gap-2">
                  <legend className="mb-1 text-sm font-medium">Recipients</legend>
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {members
                      .filter((m) => m.status === "active")
                      .map((m) => (
                        <label key={m.userId} className="flex items-center gap-2 text-sm">
                          <Checkbox name="recipients" value={m.userId} />
                          {displayName(m)}
                        </label>
                      ))}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Recipients who cannot see the project are skipped when a report is ready.
                  </p>
                </fieldset>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox name="aiSummary" />
                  Add an AI summary (as you, within your AI budget)
                </label>
              </ActionForm>
            </Disclosure>
          )}
          {canSchedule && atLimit && (
            <p className="text-sm text-muted-foreground">
              The plan&apos;s schedule limit is reached.{" "}
              {org.role === "owner" ? (
                <Link className="link" href={`${base}/settings/billing`}>
                  Change plan
                </Link>
              ) : (
                "An owner can change the plan."
              )}
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Reports</CardTitle>
        </CardHeader>
        <CardContent>
          {reports.length === 0 ? (
            <EmptyState title="No reports yet" description="Generate one above." />
          ) : (
            <ul className="divide-y divide-border">
              {reports.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
                  <Link href={`${base}/reports/${r.id}`} className="min-w-0">
                    <p className="truncate text-sm font-medium hover:underline">{r.title}</p>
                    <p className="text-xs text-muted-foreground">
                      <span className="font-mono">{r.projectCode}</span> ·{" "}
                      {formatDate(r.periodStart)} – {formatDate(r.periodEnd)}
                      {r.scheduleId ? " · scheduled" : ""}
                    </p>
                  </Link>
                  <StatusBadge
                    tone={r.summarySource === "ai" ? "info" : "neutral"}
                    className="ml-auto"
                  >
                    {r.summarySource === "ai" ? "AI summary" : "Facts only"}
                  </StatusBadge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function cadence(s: ReportSchedule) {
  const at = `at ${s.timeOfDay.slice(0, 5)} ${s.timezone}`;
  if (s.frequency === "weekly") return `Every ${WEEKDAYS[s.dayOfWeek ?? 0]} ${at}`;
  if (s.frequency === "monthly") return `Monthly on day ${s.dayOfMonth} ${at}`;
  return `${label(s.frequency)} ${at}`;
}
