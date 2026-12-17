import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Field, Input, Select } from "@zion/ui/components/form";
import { EmptyState } from "@zion/ui/components/states";
import { cn, scrollRegion } from "@zion/ui/lib/utils";
import type { Metadata } from "next";
import { Suspense } from "react";
import { deleteUsageLimit, setUsageLimit } from "@/app/ai-actions";
import { ActionForm } from "@/components/action-form";
import { DailySpendChart } from "@/components/daily-spend-chart";
import { Disclosure, ListSkeleton, PageHeader } from "@/components/page";
import { ScopeNotice } from "@/components/scope-notice";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace } from "@/lib/data";
import { formatDate, formatTokens, formatUsd, label, PROVIDER_LABEL } from "@/lib/format";
import { getScope } from "@/lib/scope";
import type { UsageLimit, UsageSummary } from "@/lib/types";

export const metadata: Metadata = { title: "AI usage" };

type Props = PageProps<"/w/[orgSlug]/usage">;

export default function UsagePage({ params }: Props) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="AI usage"
        description="Estimated AI cost this calendar month (UTC), from token counts and the prices in AI settings. Your provider's invoice is authoritative."
      />
      <Suspense fallback={<ListSkeleton rows={5} />}>
        <Usage params={params} />
      </Suspense>
    </div>
  );
}

async function Usage({ params }: Pick<Props, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  // With a header project (D-075) the API narrows every figure, the caller's own spend and the
  // limits to that project; the organisation's total stays for context.
  const scope = await getScope(org.id);
  const { projects, project } = scope;
  const usage = await apiGet<UsageSummary>(
    `/usage${qs({ organisationId: org.id, projectId: scope.projectId ?? undefined })}`,
  );
  const projectSpend = new Map(usage.projects.map((p) => [p.projectId, p.spend]));
  const spendFor = (limit: UsageLimit) =>
    limit.projectId ? (projectSpend.get(limit.projectId) ?? 0) : usage.organisationSpend;
  const scopeNote = (
    project
      ? {
          organisation: "All usage in this project.",
          projects: "Usage in this project if you manage it, plus your own.",
          self: "Your own usage in this project.",
        }
      : {
          organisation: "All usage in the organisation.",
          projects: "Usage in the projects you manage, plus your own.",
          self: "Your own usage.",
        }
  )[usage.scope];

  return (
    <div className="grid gap-6">
      <ScopeNotice
        scope={scope}
        organisationId={org.id}
        noun="AI usage"
        relation="for"
        environments="ignored"
      />
      <div className="grid gap-4 sm:grid-cols-3">
        {project ? (
          <>
            <Stat
              label={`${project.name}, this month`}
              value={formatUsd(projectSpend.get(project.id) ?? 0)}
            />
            <Stat label="You, in this project" value={formatUsd(usage.mySpend)} />
            <Stat label="Organisation, this month" value={formatUsd(usage.organisationSpend)} />
          </>
        ) : (
          <>
            <Stat label="Organisation, this month" value={formatUsd(usage.organisationSpend)} />
            <Stat label="You, this month" value={formatUsd(usage.mySpend)} />
            <Stat label="Month started" value={formatDate(usage.monthStart)} />
          </>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Daily spend</CardTitle>
          <CardDescription>{scopeNote} Days are in UTC.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {usage.daily.length === 0 ? (
            <EmptyState title="No AI usage this month" />
          ) : (
            <>
              <DailySpendChart monthStart={usage.monthStart} daily={usage.daily} />
              <Disclosure summary="Show as a table">
                <table className="w-full max-w-sm text-sm">
                  <thead className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="py-2 pr-3 font-medium">Day</th>
                      <th className="py-2 pl-3 text-right font-medium">Est. cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {usage.daily.map((d) => (
                      <tr key={d.day}>
                        <td className="py-1.5 pr-3">{formatDate(d.day)}</td>
                        <td className="py-1.5 pl-3 text-right tabular-nums">
                          {formatUsd(d.costUsd)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Disclosure>
            </>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        {/* One project has one client: the row would only repeat the total. */}
        {!project && (
          <Breakdown
            title="By client"
            rows={usage.byClient.map((r) => ({
              key: r.clientId,
              name: r.clientName,
              detail: `${r.calls} calls`,
              cost: r.costUsd,
            }))}
          />
        )}
        <Breakdown
          title="By purpose"
          rows={usage.byPurpose.map((r) => ({
            key: r.purpose,
            name: label(r.purpose),
            detail: `${r.calls} calls`,
            cost: r.costUsd,
          }))}
        />
        <Breakdown
          title="By person"
          rows={usage.byUser.map((r) => ({
            key: r.userId ?? "former",
            name: r.userName,
            detail: `${r.calls} calls`,
            cost: r.costUsd,
          }))}
        />
        <Breakdown
          title="By agent"
          rows={usage.byAgent.map((r) => ({
            key: r.agentId,
            name: r.agentName,
            detail: `${r.runs} runs`,
            cost: r.costUsd,
          }))}
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Monthly limits</CardTitle>
          <CardDescription>
            When spend reaches a limit, new AI messages in its scope are refused until the next
            month or until an admin raises it. A reply that is already running finishes its current
            step.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {usage.limits.length === 0 ? (
            <EmptyState
              title="No limits set"
              description="Without a limit, AI usage is not capped. Admins can add one below."
            />
          ) : (
            usage.limits.map((limit) => (
              <div key={limit.id} className="grid gap-1.5">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium">{limit.projectName ?? "Whole organisation"}</span>
                  <span className="text-muted-foreground">
                    {formatUsd(spendFor(limit))} of {formatUsd(limit.monthlyCostUsd)} · warning at{" "}
                    {limit.warnPercent}%
                  </span>
                  {usage.canManageLimits && (
                    <ActionForm
                      action={deleteUsageLimit.bind(null, limit.id)}
                      submitLabel="Remove"
                      size="sm"
                      variant="ghost"
                      inline
                      className="ml-auto"
                      confirm="Remove this limit? AI usage in its scope will no longer be capped."
                    />
                  )}
                </div>
                <Meter
                  value={spendFor(limit)}
                  max={limit.monthlyCostUsd}
                  warnAt={limit.warnPercent}
                />
              </div>
            ))
          )}
          {usage.canManageLimits && (
            <Disclosure summary="Set a limit">
              <ActionForm
                action={setUsageLimit.bind(null, org.id)}
                submitLabel="Save limit"
                resetOnSuccess
              >
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field
                    label="Scope"
                    htmlFor="limit-scope"
                    hint="Saving an existing scope replaces its limit."
                  >
                    <Select id="limit-scope" name="projectId" defaultValue={project?.id ?? ""}>
                      <option value="">Whole organisation</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.code} · {p.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Monthly limit (USD)" htmlFor="limit-usd">
                    <Input
                      id="limit-usd"
                      name="monthlyCostUsd"
                      type="number"
                      min={0.01}
                      step="0.01"
                      required
                    />
                  </Field>
                  <Field label="Warn at (%)" htmlFor="limit-warn">
                    <Input
                      id="limit-warn"
                      name="warnPercent"
                      type="number"
                      min={1}
                      max={100}
                      defaultValue={80}
                    />
                  </Field>
                </div>
              </ActionForm>
            </Disclosure>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>By model</CardTitle>
          <CardDescription>{scopeNote}</CardDescription>
        </CardHeader>
        <CardContent>
          {usage.byModel.length === 0 ? (
            <EmptyState title="No AI usage this month" />
          ) : (
            <div className="overflow-x-auto" {...scrollRegion("Usage by model")}>
              <table className="w-full min-w-150 text-sm">
                <thead className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Model</th>
                    <th className="px-3 py-2 text-right font-medium">Calls</th>
                    <th className="px-3 py-2 text-right font-medium">Input</th>
                    <th className="px-3 py-2 text-right font-medium">Cache reads</th>
                    <th className="px-3 py-2 text-right font-medium">Output</th>
                    <th className="py-2 pl-3 text-right font-medium">Est. cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {usage.byModel.map((row) => (
                    <tr key={`${row.providerKind}:${row.modelName}`}>
                      <td className="py-2 pr-3">
                        {row.modelName}{" "}
                        <span className="text-xs text-muted-foreground">
                          {PROVIDER_LABEL[row.providerKind]}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{row.calls}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatTokens(row.inputTokens)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatTokens(row.cacheReadTokens)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatTokens(row.outputTokens)}
                      </td>
                      <td className="py-2 pl-3 text-right tabular-nums">
                        {formatUsd(row.costUsd)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {!project && usage.projects.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>By project</CardTitle>
            <CardDescription>All members&apos; usage in projects you can access.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm">
            {usage.projects.map((p) => (
              <div key={p.projectId} className="flex justify-between gap-4">
                <span>{p.projectName}</span>
                <span className="tabular-nums">{formatUsd(p.spend)}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** A ranked expenditure list; the cost column is the only number that needs comparing. */
function Breakdown({
  title,
  rows,
}: {
  title: string;
  rows: { key: string; name: string; detail: string; cost: number }[];
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No usage this month.</p>
        ) : (
          <ul className="grid gap-2 text-sm">
            {rows.map((r) => (
              <li key={r.key} className="flex items-baseline justify-between gap-4">
                <span className="min-w-0 truncate">
                  {r.name} <span className="text-xs text-muted-foreground">{r.detail}</span>
                </span>
                <span className="tabular-nums">{formatUsd(r.cost)}</span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card className="px-5 py-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
    </Card>
  );
}

function Meter({ value, max, warnAt }: { value: number; max: number; warnAt: number }) {
  const percent = max > 0 ? Math.min(100, (value / max) * 100) : 100;
  return (
    <div
      role="meter"
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-label="Spend against limit"
      className="h-2 overflow-hidden rounded-full bg-muted"
    >
      <div
        className={cn(
          "h-full rounded-full",
          percent >= 100 ? "bg-destructive" : percent >= warnAt ? "bg-warning" : "bg-primary",
        )}
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}
