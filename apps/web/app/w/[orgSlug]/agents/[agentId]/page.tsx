import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Checkbox, Field, Input, Select, Textarea } from "@zion/ui/components/form";
import { Alert } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  deleteAgent,
  publishAgent,
  runAgentAction,
  saveAgentTemplate,
  setAgentStatus,
  updateAgent,
} from "@/app/automation-actions";
import { ActionForm } from "@/components/action-form";
import { AgentRunList } from "@/components/automation";
import { Disclosure, ListSkeleton, PageHeader } from "@/components/page";
import { TriggerFields } from "@/components/trigger-fields";
import { apiGet } from "@/lib/api";
import { orNotFound } from "@/lib/data";
import {
  AUTOMATION_STATUS_TONE,
  formatDateTime,
  label,
  OUTCOME_TONE,
  RISK_TONE,
} from "@/lib/format";
import type { AgentDetail } from "@/lib/types";

export const metadata: Metadata = { title: "Agent" };

type Props = PageProps<"/w/[orgSlug]/agents/[agentId]">;

export default function AgentPage({ params }: Props) {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <AgentView params={params} />
    </Suspense>
  );
}

const LIMITS = [
  { name: "maxIterations", label: "Model rounds", min: 1, max: 30, step: 1 },
  { name: "maxToolCalls", label: "Tool calls", min: 0, max: 100, step: 1 },
  { name: "maxExecutionSeconds", label: "Active time (seconds)", min: 10, max: 1800, step: 1 },
  { name: "maxTokenBudget", label: "Token budget", min: 1000, max: 2_000_000, step: 1000 },
  { name: "maxCostUsd", label: "Cost limit (USD)", min: 0.01, max: 50, step: 0.01 },
  { name: "maxConcurrentRuns", label: "Concurrent runs", min: 1, max: 10, step: 1 },
] as const;

async function AgentView({ params }: Pick<Props, "params">) {
  const { orgSlug, agentId } = await params;
  const detail = await orNotFound(apiGet<AgentDetail>(`/agents/${encodeURIComponent(agentId)}`));
  const { agent, permissions } = detail;
  const editable = permissions.canEdit && agent.status !== "archived";
  const latest = detail.versions[0];

  return (
    <div className="grid gap-6">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {agent.name}
            <StatusBadge tone={AUTOMATION_STATUS_TONE[agent.status]}>
              {label(agent.status)}
            </StatusBadge>
          </span>
        }
        description={
          <>
            {agent.projectCode} · {agent.projectName} ·{" "}
            {agent.currentVersion
              ? `version ${agent.currentVersion}, runs as ${agent.runAsName ?? "—"} on schedules and events`
              : "not published yet"}
            {agent.templateName && ` · from “${agent.templateName}”`}
          </>
        }
        actions={
          <Link className="text-sm text-primary hover:underline" href={`/w/${orgSlug}/agents`}>
            ← Agents
          </Link>
        }
      />

      {permissions.canEdit && (
        <div className="flex flex-wrap gap-2">
          {agent.status !== "archived" && (
            <ActionForm
              action={publishAgent.bind(null, agent.id)}
              submitLabel={agent.currentVersion ? "Publish new version" : "Publish"}
              inline
            />
          )}
          {agent.status === "active" && (
            <ActionForm
              action={setAgentStatus.bind(null, agent.id, "paused")}
              submitLabel="Pause"
              variant="outline"
              inline
            />
          )}
          {agent.status === "paused" && (
            <ActionForm
              action={setAgentStatus.bind(null, agent.id, "active")}
              submitLabel="Resume"
              variant="outline"
              inline
            />
          )}
          {agent.status !== "archived" ? (
            <ActionForm
              action={setAgentStatus.bind(null, agent.id, "archived")}
              submitLabel="Archive"
              variant="outline"
              confirm="Archive this agent? Its triggers stop."
              inline
            />
          ) : (
            <>
              <ActionForm
                action={setAgentStatus.bind(
                  null,
                  agent.id,
                  agent.currentVersion ? "paused" : "draft",
                )}
                submitLabel="Restore"
                variant="outline"
                inline
              />
              <ActionForm
                action={deleteAgent.bind(null, orgSlug, agent.id)}
                submitLabel="Delete"
                variant="outline"
                confirm="Delete this agent and its run history?"
                inline
              />
            </>
          )}
        </div>
      )}

      {permissions.canRun && (
        <Card>
          <CardHeader>
            <CardTitle>Run now</CardTitle>
            <CardDescription>
              Runs version {agent.currentVersion} as you, with your current permissions.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ActionForm
              action={runAgentAction.bind(null, orgSlug, agent.id)}
              submitLabel="Run agent"
            >
              <Field label="Task" htmlFor="input">
                <Textarea
                  id="input"
                  name="input"
                  rows={3}
                  maxLength={20000}
                  placeholder="What should the agent do?"
                />
              </Field>
            </ActionForm>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Configuration (draft)</CardTitle>
          <CardDescription>
            Saved changes take effect when you publish. Tools are re-checked against the current
            policy on every call, so revoking a tool or connection stops the agent using it
            immediately.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm action={updateAgent.bind(null, agent.id)} submitLabel="Save draft">
            <fieldset disabled={!editable} className="grid gap-4">
              <div className="grid gap-4 md:grid-cols-2">
                <Field label="Name" htmlFor="name">
                  <Input id="name" name="name" required maxLength={120} defaultValue={agent.name} />
                </Field>
                <Field
                  label="Model"
                  htmlFor="modelId"
                  hint="Defaults to the organisation's default model."
                >
                  <Select id="modelId" name="modelId" defaultValue={agent.modelId ?? ""}>
                    <option value="">Organisation default</option>
                    {detail.models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName} ({label(m.providerKind)})
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <Field label="Description" htmlFor="description">
                <Input
                  id="description"
                  name="description"
                  maxLength={2000}
                  defaultValue={agent.description}
                />
              </Field>
              <Field
                label="Instructions"
                htmlFor="instructions"
                hint="What the agent is responsible for and how it should work."
              >
                <Textarea
                  id="instructions"
                  name="instructions"
                  rows={8}
                  maxLength={20000}
                  defaultValue={agent.instructions}
                />
              </Field>
              <Field
                label="Environment"
                htmlFor="environmentId"
                hint="Tools come from one environment. Changing it clears the selected tools."
              >
                <Select
                  id="environmentId"
                  name="environmentId"
                  defaultValue={agent.environmentId ?? ""}
                >
                  <option value="">None (no tools)</option>
                  {detail.environments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name} ({label(e.kind)})
                    </option>
                  ))}
                </Select>
              </Field>

              <div className="grid gap-2">
                <p className="text-sm font-medium">Permitted tools</p>
                {detail.tools.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    {agent.environmentId
                      ? "No tools in this environment."
                      : "Choose an environment and save to list its tools."}
                  </p>
                )}
                {detail.tools.map((t) => (
                  <label key={t.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <Checkbox
                      name="toolIds"
                      value={t.id}
                      defaultChecked={agent.toolIds.includes(t.id)}
                      disabled={!t.usable || t.policy === "deny"}
                    />
                    <span className="font-mono text-xs">{t.namespacedName}</span>
                    <StatusBadge tone={RISK_TONE[t.riskLevel]}>
                      {label(t.operationType)}
                    </StatusBadge>
                    <StatusBadge tone={OUTCOME_TONE[t.policy]}>
                      {t.policy === "approval"
                        ? "needs approval"
                        : t.policy === "deny"
                          ? "blocked"
                          : "allowed"}
                    </StatusBadge>
                    {(!t.usable || t.policy === "deny") && (
                      <span className="text-xs text-muted-foreground">
                        {t.usable ? t.policyReason : "Not reviewed or not enabled."}
                      </span>
                    )}
                  </label>
                ))}
              </div>

              <div className="grid gap-2">
                <p className="text-sm font-medium">Knowledge collections</p>
                {detail.collections.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    No collections apply to this project.
                  </p>
                )}
                {detail.collections.map((c) => (
                  <label key={c.id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      name="collectionIds"
                      value={c.id}
                      defaultChecked={agent.collectionIds.includes(c.id)}
                    />
                    {c.name}{" "}
                    <span className="text-xs text-muted-foreground">({label(c.scope)})</span>
                  </label>
                ))}
              </div>

              <TriggerFields
                value={agent.trigger}
                eventTypes={detail.eventTypes}
                disabled={!editable}
              />

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {LIMITS.map((l) => (
                  <Field key={l.name} label={l.label} htmlFor={l.name}>
                    <Input
                      id={l.name}
                      name={l.name}
                      type="number"
                      min={l.min}
                      max={l.max}
                      step={l.step}
                      defaultValue={agent[l.name]}
                    />
                  </Field>
                ))}
              </div>
            </fieldset>
          </ActionForm>
        </CardContent>
      </Card>

      {detail.trigger && (
        <Alert tone="info">
          Published trigger: {label(detail.trigger.kind)}
          {detail.trigger.eventType && ` on ${detail.trigger.eventType}`}
          {detail.trigger.nextRunAt && ` · next run ${formatDateTime(detail.trigger.nextRunAt)}`}
          {detail.trigger.lastFiredAt &&
            ` · last fired ${formatDateTime(detail.trigger.lastFiredAt)}`}
          {agent.status !== "active" && " · not firing while the agent is not active"}
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Recent runs</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <AgentRunList runs={detail.runs} orgSlug={orgSlug} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Versions</CardTitle>
          <CardDescription>
            Published versions are immutable; runs record the version they used.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-1 text-sm">
          {detail.versions.length === 0 && (
            <p className="text-muted-foreground">Not published yet.</p>
          )}
          {detail.versions.map((v) => (
            <p key={v.id}>
              <span className="font-medium">v{v.version}</span>{" "}
              <span className="text-muted-foreground">
                · {formatDateTime(v.publishedAt)} by {v.publishedByName ?? "—"} · {v.toolCount} tool
                {v.toolCount === 1 ? "" : "s"} ·{" "}
                <span className="font-mono text-xs">{v.configHash.slice(0, 12)}</span>
                {v === latest && agent.currentVersion === v.version ? " · current" : ""}
              </span>
            </p>
          ))}
        </CardContent>
      </Card>

      {permissions.canEdit && agent.instructions.trim() && (
        <Disclosure summary="Save as an organisation template">
          <ActionForm
            action={saveAgentTemplate.bind(null, agent.id)}
            submitLabel="Save template"
            resetOnSuccess
          >
            <Field
              label="Template name"
              htmlFor="tpl-name"
              hint="Copies instructions and limits only."
            >
              <Input id="tpl-name" name="name" maxLength={120} placeholder={agent.name} />
            </Field>
          </ActionForm>
        </Disclosure>
      )}
    </div>
  );
}
