import { MCP_OPERATION_TYPES, MCP_POLICY_MODES, MCP_RISK_LEVELS } from "@zion/validators";
import { Button } from "@zion/ui/components/button";
import { Checkbox, Field, Input, Select, Textarea } from "@zion/ui/components/form";
import { Alert, EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import { cn, scrollRegion } from "@zion/ui/lib/utils";
import {
  ArrowLeft,
  ArrowRight,
  CircleCheck,
  HeartPulse,
  KeyRound,
  ScrollText,
  Server,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import {
  discoverMcpTools,
  executeMcpTool,
  replaceMcpCredential,
  reviewMcpTool,
  setMcpConnectionStatus,
  testMcpConnection,
  updateMcpConnection,
  updateMcpToolPolicy,
} from "@/app/mcp-actions";
import { ActionForm } from "@/components/action-form";
import { CredentialFields, ToolTryForm } from "@/components/mcp-forms";
import { ListSkeleton, TabNav } from "@/components/page";
import { Panel, PanelEmpty, PanelLink } from "@/components/panel";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace, orNotFound } from "@/lib/data";
import {
  EXECUTION_TONE,
  formatDateTime,
  formatJson,
  formatRelative,
  label,
  MCP_HEALTH_TONE,
  MCP_STATUS_TONE,
  OUTCOME_TONE,
  REVIEW_TONE,
  RISK_TONE,
} from "@/lib/format";
import type { McpConnection, McpExecution, McpHealthCheck, McpTool } from "@/lib/types";

export const metadata: Metadata = { title: "MCP connection" };

type Props = PageProps<"/w/[orgSlug]/mcp/[connectionId]">;

export default function ConnectionPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<ListSkeleton rows={8} />}>
      <ConnectionView params={params} searchParams={searchParams} />
    </Suspense>
  );
}

const TABS = [
  { key: "overview", label: "Overview", manage: false },
  { key: "tools", label: "Tools", manage: false },
  { key: "permissions", label: "Permissions", manage: false },
  { key: "authentication", label: "Authentication", manage: true },
  { key: "executions", label: "Execution logs", manage: false },
  { key: "health", label: "Health", manage: false },
  { key: "settings", label: "Settings", manage: true },
] as const;
type Tab = (typeof TABS)[number]["key"];

/** Minimal arguments skeleton from a tool's input schema (required fields only). */
function exampleArgs(schema: Record<string, unknown>): string {
  const properties = (schema.properties ?? {}) as Record<
    string,
    { type?: string; enum?: unknown[] }
  >;
  const required = Array.isArray(schema.required) ? (schema.required as string[]) : [];
  const sample: Record<string, unknown> = {};
  for (const key of required) {
    const prop = properties[key] ?? {};
    sample[key] =
      prop.enum?.[0] ??
      ({ integer: 1, number: 1, boolean: false, object: {}, array: [] } as Record<string, unknown>)[
        prop.type ?? ""
      ] ??
      "";
  }
  return JSON.stringify(sample, null, 2);
}

const needsReview = (t: McpTool) =>
  !t.removedAt && (t.reviewStatus === "pending_review" || t.reviewStatus === "changed");

function Table({ label: name, children }: { label: string; children: ReactNode }) {
  return (
    <div
      className="overflow-x-auto rounded-lg border border-border bg-surface"
      {...scrollRegion(name)}
    >
      <table className="w-full min-w-200 text-sm">{children}</table>
    </div>
  );
}

function Head({ children }: { children: ReactNode }) {
  return (
    <thead className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
      <tr className="[&>th]:px-3 [&>th]:py-2.5 [&>th]:font-medium [&>th:first-child]:pl-4 [&>th:last-child]:pr-4">
        {children}
      </tr>
    </thead>
  );
}

async function ConnectionView({ params, searchParams }: Props) {
  const { orgSlug, connectionId } = await params;
  const requested = (await searchParams).tab;
  const org = await getWorkspace(orgSlug);
  const id = encodeURIComponent(connectionId);
  const connection = await orNotFound(apiGet<McpConnection>(`/mcp-connections/${id}`));
  const [tools, executions, health] = await Promise.all([
    apiGet<McpTool[]>(`/mcp-connections/${id}/tools`),
    apiGet<McpExecution[]>(
      `/mcp-executions${qs({ organisationId: org.id, connectionId: connection.id, limit: "25" })}`,
    ),
    apiGet<McpHealthCheck[]>(`/mcp-connections/${id}/health`),
  ]);
  const manage = connection.canConfigure;
  const tabs = TABS.filter((t) => manage || !t.manage);
  const tab: Tab = tabs.find((t) => t.key === requested)?.key ?? "overview";
  const href = (key: Tab) =>
    `/w/${org.slug}/mcp/${connection.id}${key === "overview" ? "" : `?tab=${key}`}`;
  const live = tools.filter((t) => !t.removedAt);
  const pending = live.filter(needsReview).length;
  const exposed = live.filter((t) => t.reviewStatus === "approved" && t.enabled).length;
  const runnable = live.filter((t) => t.enabled && t.effectivePolicy.outcome !== "deny");
  const checks = [...health].sort((a, b) => a.checkedAt.localeCompare(b.checkedAt));

  return (
    <div className="grid grid-cols-1 gap-6">
      <div className="grid gap-4">
        <Link
          href={`/w/${org.slug}/mcp`}
          className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft aria-hidden className="size-3.5" />
          MCP Manager
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-muted-foreground shadow-card">
              <Server aria-hidden className="size-5" />
            </span>
            <div className="grid min-w-0 gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-semibold tracking-tight">{connection.name}</h1>
                <StatusBadge tone={MCP_STATUS_TONE[connection.status]}>
                  {label(connection.status)}
                </StatusBadge>
                <StatusBadge tone={MCP_HEALTH_TONE[connection.healthStatus]}>
                  {label(connection.healthStatus)}
                </StatusBadge>
                {connection.environmentKind === "production" && (
                  <StatusBadge tone="error">Production</StatusBadge>
                )}
              </div>
              <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
                <span>
                  {connection.projectName} · {connection.environmentName}
                </span>
                <span aria-hidden>·</span>
                <code className="min-w-0 truncate font-mono text-xs">{connection.url}</code>
              </p>
            </div>
          </div>
          {manage && (
            <div className="flex flex-wrap items-center gap-2">
              <ActionForm
                action={testMcpConnection.bind(null, connection.id)}
                submitLabel="Test connection"
                pendingLabel="Testing…"
                variant="outline"
                size="sm"
                inline
              />
              <ActionForm
                action={discoverMcpTools.bind(null, connection.id)}
                submitLabel="Discover tools"
                pendingLabel="Discovering…"
                variant="outline"
                size="sm"
                inline
              />
              {connection.status !== "active" && (
                <ActionForm
                  action={setMcpConnectionStatus.bind(null, connection.id, "activate")}
                  submitLabel="Activate"
                  size="sm"
                  inline
                />
              )}
            </div>
          )}
        </div>
      </div>

      {connection.lastError && <Alert>Last check failed: {connection.lastError}</Alert>}
      {connection.status === "disabled" && (
        <Alert tone="info">
          This connection is disabled: none of its tools can be called. Activate it to restore
          access.
        </Alert>
      )}

      {manage && (connection.status === "draft" || pending > 0) && (
        <SetupChecklist
          connection={connection}
          tools={live}
          pending={pending}
          exposed={exposed}
          href={href}
        />
      )}

      <div className="min-w-0">
        <TabNav
          label="Connection sections"
          items={tabs.map((t) => ({
            href: href(t.key),
            label: t.label,
            active: tab === t.key,
            count:
              t.key === "tools"
                ? live.length
                : t.key === "executions"
                  ? executions.length
                  : undefined,
            alert: t.key === "tools" && pending > 0,
          }))}
        />

        {tab === "overview" && (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="grid content-start gap-6">
              <Panel id="server-title" title="Server" description="As reported at the last check">
                <dl className="grid grid-cols-2 gap-x-6 gap-y-3 p-4 text-sm sm:grid-cols-3">
                  {[
                    [
                      "Server",
                      connection.serverName
                        ? `${connection.serverName} ${connection.serverVersion ?? ""}`
                        : "Not reported yet",
                    ],
                    ["Protocol", connection.protocolVersion ?? "—"],
                    ["Authentication", label(connection.authType)],
                    ["Last checked", formatDateTime(connection.lastCheckedAt)],
                    [
                      "Latency",
                      connection.lastLatencyMs === null ? "—" : `${connection.lastLatencyMs} ms`,
                    ],
                    ["Last discovery", formatDateTime(connection.lastDiscoveredAt)],
                    ["Timeout", `${connection.timeoutMs.toLocaleString("en-GB")} ms`],
                    ["Rate limit", `${connection.rateLimitPerMinute} calls a minute`],
                    ["Tool prefix", `${connection.namespace}__`],
                  ].map(([term, value]) => (
                    <div key={term} className="grid min-w-0 gap-0.5">
                      <dt className="text-xs text-muted-foreground">{term}</dt>
                      <dd className="truncate tabular-nums">{value}</dd>
                    </div>
                  ))}
                </dl>
                {Object.keys(connection.capabilities ?? {}).length > 0 && (
                  <div className="border-t border-border px-4 py-3 text-sm">
                    <p className="text-xs text-muted-foreground">Capabilities</p>
                    <ul className="mt-1.5 flex flex-wrap gap-1.5">
                      {Object.keys(connection.capabilities).map((cap) => (
                        <li
                          key={cap}
                          className="rounded-md border border-border bg-muted/40 px-1.5 py-0.5 font-mono text-xs"
                        >
                          {cap}
                        </li>
                      ))}
                    </ul>
                    {Object.keys(connection.capabilities).some((cap) => cap !== "tools") && (
                      <p className="mt-2 text-xs text-muted-foreground">
                        Zion uses this server&apos;s tools only. Its other capabilities are listed
                        for reference and are not exposed.
                      </p>
                    )}
                  </div>
                )}
                {connection.instructions && (
                  <details className="border-t border-border px-4 py-3 text-sm">
                    <summary className="cursor-pointer text-muted-foreground">
                      Server instructions (untrusted text from the server)
                    </summary>
                    <pre className="mt-2 rounded-md bg-muted/40 p-3 text-xs whitespace-pre-wrap">
                      {connection.instructions}
                    </pre>
                  </details>
                )}
              </Panel>

              <Panel
                id="calls-title"
                title="Recent calls"
                action={<PanelLink href={href("executions")}>All calls</PanelLink>}
              >
                {executions.length === 0 ? (
                  <PanelEmpty>
                    No calls yet. Calls from conversations, agents, workflows and MCP clients appear
                    here.
                  </PanelEmpty>
                ) : (
                  <ul className="divide-y divide-border">
                    {executions.slice(0, 6).map((x) => (
                      <li key={x.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                        <span className="min-w-0 flex-1 truncate font-mono text-xs">
                          {x.toolName}
                        </span>
                        <span className="hidden max-w-40 truncate text-xs text-muted-foreground sm:block">
                          {x.requestedByName || x.requestedByEmail || "—"}
                        </span>
                        <StatusBadge tone={EXECUTION_TONE[x.status]}>{label(x.status)}</StatusBadge>
                        <span
                          className="w-9 text-right text-xs text-muted-foreground tabular-nums"
                          suppressHydrationWarning
                        >
                          {formatRelative(x.createdAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>

            <div className="grid content-start gap-6">
              <Panel
                id="tools-title"
                title="Tools"
                action={<PanelLink href={href("tools")}>Open</PanelLink>}
              >
                <dl className="grid gap-2 p-4 text-sm">
                  {(
                    [
                      ["Exposed to AI and clients", exposed, false],
                      ["Waiting for review", pending, pending > 0],
                      ["Rejected or disabled", Math.max(0, live.length - exposed - pending), false],
                      ["No longer offered", tools.length - live.length, false],
                    ] as const
                  ).map(([term, value, warn]) => (
                    <div key={term} className="flex items-baseline justify-between gap-2">
                      <dt className="text-muted-foreground">{term}</dt>
                      <dd className={cn("font-medium tabular-nums", warn && "text-warning")}>
                        {value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </Panel>
              <Panel
                id="health-title"
                title="Health"
                action={<PanelLink href={href("health")}>History</PanelLink>}
              >
                <div className="p-4">
                  <HealthBars checks={checks.slice(-24)} />
                </div>
              </Panel>
            </div>
          </div>
        )}

        {tab === "tools" && (
          <div className="grid gap-6">
            {tools.length === 0 ? (
              <EmptyState
                icon={<Wrench />}
                title="No tools yet"
                description={
                  manage
                    ? "Test the connection, then discover its tools. Each new tool waits here for review."
                    : "Nobody has discovered this server's tools yet."
                }
                action={
                  manage && (
                    <ActionForm
                      action={discoverMcpTools.bind(null, connection.id)}
                      submitLabel="Discover tools"
                      pendingLabel="Discovering…"
                      size="sm"
                      inline
                    />
                  )
                }
              />
            ) : (
              <>
                <p className="text-sm text-muted-foreground">
                  Risk is assigned by Zion, not by the server. Only approved, enabled tools are
                  exposed, and a schema change sends a tool back to review.
                </p>
                <Table label="Tool registry">
                  <Head>
                    <th>Tool</th>
                    <th>Operation</th>
                    <th>Risk</th>
                    <th>Review</th>
                    <th>For you</th>
                    {manage && <th className="text-right">Actions</th>}
                  </Head>
                  <tbody className="divide-y divide-border align-top">
                    {tools.map((tool) => (
                      <tr key={tool.id} className={tool.removedAt ? "opacity-60" : undefined}>
                        <td className="max-w-md py-3 pr-3 pl-4">
                          <p className="font-mono text-xs font-medium">{tool.namespacedName}</p>
                          {tool.description && (
                            <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                              {tool.description}
                            </p>
                          )}
                          <p className="mt-1 text-xs text-muted-foreground">
                            v{tool.version}
                            {tool.removedAt
                              ? " · no longer offered by the server"
                              : tool.enabled
                                ? " · enabled"
                                : " · disabled"}
                          </p>
                        </td>
                        <td className="px-3 py-3">{label(tool.operationType)}</td>
                        <td className="px-3 py-3">
                          <StatusBadge tone={RISK_TONE[tool.riskLevel]}>
                            {label(tool.riskLevel)}
                          </StatusBadge>
                        </td>
                        <td className="px-3 py-3">
                          <StatusBadge tone={REVIEW_TONE[tool.reviewStatus]}>
                            {label(tool.reviewStatus)}
                          </StatusBadge>
                        </td>
                        <td className="px-3 py-3" title={tool.effectivePolicy.reason}>
                          <StatusBadge tone={OUTCOME_TONE[tool.effectivePolicy.outcome]}>
                            {label(tool.effectivePolicy.outcome)}
                          </StatusBadge>
                        </td>
                        {manage && (
                          <td className="py-3 pr-4 pl-3">
                            {!tool.removedAt && (
                              <div className="flex flex-wrap justify-end gap-2">
                                {tool.reviewStatus !== "approved" ? (
                                  <>
                                    <ActionForm
                                      action={reviewMcpTool.bind(null, tool.id, {
                                        reviewStatus: "approved",
                                        enabled: true,
                                      })}
                                      submitLabel="Approve & enable"
                                      size="sm"
                                      inline
                                    />
                                    {tool.reviewStatus !== "rejected" && (
                                      <ActionForm
                                        action={reviewMcpTool.bind(null, tool.id, {
                                          reviewStatus: "rejected",
                                        })}
                                        submitLabel="Reject"
                                        size="sm"
                                        variant="outline"
                                        inline
                                      />
                                    )}
                                  </>
                                ) : (
                                  <ActionForm
                                    action={reviewMcpTool.bind(null, tool.id, {
                                      enabled: !tool.enabled,
                                    })}
                                    submitLabel={tool.enabled ? "Disable" : "Enable"}
                                    size="sm"
                                    variant="outline"
                                    inline
                                  />
                                )}
                              </div>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </>
            )}

            {connection.status === "active" && runnable.length > 0 && (
              <Panel
                id="try-title"
                title="Try a tool"
                description="Same policy engine as AI clients; changes wait under Approvals"
              >
                <div className="p-4">
                  <ToolTryForm
                    action={executeMcpTool}
                    tools={runnable.map((t) => ({
                      id: t.id,
                      label: `${t.namespacedName} (${t.effectivePolicy.outcome})`,
                      example: exampleArgs(t.inputSchema),
                    }))}
                  />
                </div>
              </Panel>
            )}
          </div>
        )}

        {tab === "permissions" && (
          <div className="grid gap-4">
            <ul className="grid gap-px overflow-hidden rounded-lg border border-border bg-border text-sm sm:grid-cols-3">
              {(
                [
                  [
                    "Allow",
                    "allow",
                    "Runs at once. Only non-destructive tools outside production.",
                  ],
                  ["Approval", "approval", "Waits until a person approves that exact call."],
                  ["Deny", "deny", "Never runs, whoever asks."],
                ] as const
              ).map(([name, tone, text]) => (
                <li key={name} className="grid gap-1.5 bg-surface p-4">
                  <StatusBadge tone={OUTCOME_TONE[tone]} className="w-fit">
                    {name}
                  </StatusBadge>
                  <p className="text-xs text-muted-foreground">{text}</p>
                </li>
              ))}
            </ul>
            {live.length === 0 ? (
              <EmptyState
                icon={<ShieldCheck />}
                title="No tools to set policy for"
                description="Policies appear here once tools are discovered."
              />
            ) : (
              <Table label="Tool permissions">
                <Head>
                  <th>Tool</th>
                  <th>Operation</th>
                  <th>Risk</th>
                  <th>Mode</th>
                  <th>Approval</th>
                  <th>For you</th>
                </Head>
                <tbody className="divide-y divide-border align-top">
                  {live.map((tool) => (
                    <tr key={tool.id}>
                      <td className="py-3 pr-3 pl-4">
                        <p className="font-mono text-xs font-medium">{tool.namespacedName}</p>
                        {manage && (
                          <details className="mt-1 text-xs">
                            <summary className="cursor-pointer font-medium text-primary">
                              Edit policy
                            </summary>
                            <ActionForm
                              action={updateMcpToolPolicy.bind(null, tool.id)}
                              submitLabel="Save policy"
                              size="sm"
                              className="mt-3 max-w-md gap-3"
                            >
                              <div className="grid gap-3 sm:grid-cols-3">
                                <Field label="Operation" htmlFor={`op-${tool.id}`}>
                                  <Select
                                    id={`op-${tool.id}`}
                                    name="operationType"
                                    defaultValue={tool.operationType}
                                  >
                                    {MCP_OPERATION_TYPES.map((v) => (
                                      <option key={v} value={v}>
                                        {label(v)}
                                      </option>
                                    ))}
                                  </Select>
                                </Field>
                                <Field label="Risk" htmlFor={`risk-${tool.id}`}>
                                  <Select
                                    id={`risk-${tool.id}`}
                                    name="riskLevel"
                                    defaultValue={tool.riskLevel}
                                  >
                                    {MCP_RISK_LEVELS.map((v) => (
                                      <option key={v} value={v}>
                                        {label(v)}
                                      </option>
                                    ))}
                                  </Select>
                                </Field>
                                <Field label="Mode" htmlFor={`mode-${tool.id}`}>
                                  <Select
                                    id={`mode-${tool.id}`}
                                    name="policyMode"
                                    defaultValue={tool.policyMode}
                                  >
                                    {MCP_POLICY_MODES.map((v) => (
                                      <option key={v} value={v}>
                                        {label(v)}
                                      </option>
                                    ))}
                                  </Select>
                                </Field>
                              </div>
                              <label className="flex items-center gap-2">
                                <Checkbox
                                  name="approvalRequired"
                                  defaultChecked={tool.approvalRequired}
                                />
                                Always require approval
                              </label>
                            </ActionForm>
                          </details>
                        )}
                      </td>
                      <td className="px-3 py-3">{label(tool.operationType)}</td>
                      <td className="px-3 py-3">
                        <StatusBadge tone={RISK_TONE[tool.riskLevel]}>
                          {label(tool.riskLevel)}
                        </StatusBadge>
                      </td>
                      <td className="px-3 py-3">{label(tool.policyMode)}</td>
                      <td className="px-3 py-3 text-muted-foreground">
                        {tool.approvalRequired ? "Always" : "By policy"}
                      </td>
                      <td className="py-3 pr-4 pl-3">
                        <StatusBadge tone={OUTCOME_TONE[tool.effectivePolicy.outcome]}>
                          {label(tool.effectivePolicy.outcome)}
                        </StatusBadge>
                        <p className="mt-1 max-w-64 text-xs text-muted-foreground">
                          {tool.effectivePolicy.reason}
                        </p>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </div>
        )}

        {tab === "authentication" && manage && (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
            <Panel
              id="credential-title"
              title="Credential"
              description="Encrypted on the server and never shown again"
            >
              <dl className="grid gap-x-6 gap-y-3 p-4 text-sm sm:grid-cols-2">
                {[
                  ["Method", label(connection.authType)],
                  [
                    "Header",
                    connection.credentialHeader ??
                      (connection.authType === "bearer" ? "Authorization" : "—"),
                  ],
                  [
                    "Stored",
                    connection.credentialKind
                      ? formatDateTime(connection.credentialCreatedAt)
                      : connection.authType === "none"
                        ? "Not needed"
                        : "Missing: add one below",
                  ],
                  ["Last rotated", formatDateTime(connection.credentialRotatedAt)],
                ].map(([term, value]) => (
                  <div key={term} className="grid gap-0.5">
                    <dt className="text-xs text-muted-foreground">{term}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              <div className="border-t border-border p-4">
                <p className="mb-3 text-sm font-medium">Replace or rotate</p>
                <ActionForm
                  action={replaceMcpCredential.bind(null, connection.id)}
                  submitLabel="Store credential"
                  resetOnSuccess
                >
                  <CredentialFields defaultType={connection.authType} />
                </ActionForm>
              </div>
            </Panel>
            <div className="grid h-fit gap-2 rounded-lg border border-border bg-surface p-4 text-sm">
              <KeyRound aria-hidden className="size-4 text-muted-foreground" />
              <p className="font-medium">Calling Zion from an MCP client?</p>
              <p className="text-muted-foreground">
                That uses a Zion access token, not this credential. Tokens are scoped to one project
                environment and expire.
              </p>
              <Link
                href={`/w/${org.slug}/mcp/access`}
                className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
              >
                MCP access tokens
                <ArrowRight aria-hidden className="size-3.5" />
              </Link>
            </div>
          </div>
        )}

        {tab === "executions" &&
          (executions.length === 0 ? (
            <EmptyState
              icon={<ScrollText />}
              title="No calls yet"
              description="Every call is logged here, including denied ones. Arguments are stored redacted."
            />
          ) : (
            <Table label="Execution history">
              <Head>
                <th>When</th>
                <th>Tool</th>
                <th>By</th>
                <th>Status</th>
                <th>Detail</th>
              </Head>
              <tbody className="divide-y divide-border align-top">
                {executions.map((x) => (
                  <tr key={x.id}>
                    <td className="py-2.5 pr-3 pl-4 whitespace-nowrap text-muted-foreground tabular-nums">
                      {formatDateTime(x.createdAt)}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs">{x.toolName}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">
                      {x.requestedByName || x.requestedByEmail || "—"}
                      <span className="block text-xs">
                        {x.channel === "gateway" ? "MCP client" : "Zion"}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge tone={EXECUTION_TONE[x.status]}>{label(x.status)}</StatusBadge>
                      {x.durationMs !== null && (
                        <span className="block pt-1 text-xs text-muted-foreground tabular-nums">
                          {x.durationMs} ms
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-4 pl-3 text-xs text-muted-foreground">
                      {x.errorMessage ?? x.decisionReason}
                      <details>
                        <summary className="cursor-pointer text-primary">Arguments</summary>
                        <pre className="mt-1 overflow-auto rounded bg-muted/40 p-2">
                          {formatJson(x.arguments)}
                        </pre>
                      </details>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ))}

        {tab === "health" && (
          <div className="grid gap-6">
            <Panel
              id="checks-title"
              title="Recent checks"
              description="Manual tests and the background monitor"
            >
              <div className="p-4">
                <HealthBars checks={checks.slice(-48)} />
              </div>
            </Panel>
            {health.length === 0 ? (
              <EmptyState
                icon={<HeartPulse />}
                title="Not checked yet"
                description="Test the connection to record its first health check."
              />
            ) : (
              <Table label="Health checks">
                <Head>
                  <th>Checked</th>
                  <th>By</th>
                  <th>Status</th>
                  <th className="text-right">Latency</th>
                  <th>Error</th>
                </Head>
                <tbody className="divide-y divide-border">
                  {[...checks].reverse().map((h) => (
                    <tr key={h.id}>
                      <td className="py-2.5 pr-3 pl-4 whitespace-nowrap text-muted-foreground tabular-nums">
                        {formatDateTime(h.checkedAt)}
                      </td>
                      <td className="px-3 py-2.5 text-muted-foreground">
                        {h.source === "monitor" ? "Monitor" : (h.checkedByName ?? "Manual")}
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusBadge tone={MCP_HEALTH_TONE[h.status]}>
                          {label(h.status)}
                        </StatusBadge>
                      </td>
                      <td className="px-3 py-2.5 text-right text-muted-foreground tabular-nums">
                        {h.latencyMs === null ? "—" : `${h.latencyMs} ms`}
                      </td>
                      <td className="py-2.5 pr-4 pl-3 text-xs text-destructive">{h.error}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </div>
        )}

        {tab === "settings" && manage && (
          <div className="grid max-w-3xl gap-6">
            <Panel id="general-title" title="General">
              <div className="p-4">
                <ActionForm
                  action={updateMcpConnection.bind(null, connection.id)}
                  submitLabel="Save"
                >
                  <Field label="Name" htmlFor="c-name">
                    <Input
                      id="c-name"
                      name="name"
                      defaultValue={connection.name}
                      required
                      maxLength={120}
                    />
                  </Field>
                  <Field
                    label="Endpoint URL"
                    htmlFor="c-url"
                    hint="Changing the URL returns the connection to draft until it is tested and activated again."
                  >
                    <Input
                      id="c-url"
                      name="url"
                      type="url"
                      defaultValue={connection.url}
                      required
                      className="font-mono text-[13px]"
                    />
                  </Field>
                  <Field label="Description" htmlFor="c-desc">
                    <Textarea
                      id="c-desc"
                      name="description"
                      defaultValue={connection.description}
                      rows={2}
                    />
                  </Field>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Timeout (ms)" htmlFor="c-timeout">
                      <Input
                        id="c-timeout"
                        name="timeoutMs"
                        type="number"
                        min={1000}
                        max={60000}
                        defaultValue={connection.timeoutMs}
                      />
                    </Field>
                    <Field label="Calls per minute" htmlFor="c-rate">
                      <Input
                        id="c-rate"
                        name="rateLimitPerMinute"
                        type="number"
                        min={1}
                        max={600}
                        defaultValue={connection.rateLimitPerMinute}
                      />
                    </Field>
                  </div>
                </ActionForm>
              </div>
            </Panel>
            <section
              aria-labelledby="status-title"
              className={cn(
                "grid gap-3 rounded-lg border p-4",
                connection.status === "active" ? "border-destructive/30" : "border-border",
              )}
            >
              <h2 id="status-title" className="text-sm font-semibold">
                {connection.status === "active" ? "Disable this connection" : "Activate"}
              </h2>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="max-w-xl text-sm text-muted-foreground">
                  {connection.status === "active"
                    ? "Every tool from this server stops working at once, for people, agents, workflows and MCP clients. You can activate it again later."
                    : "Activating makes approved, enabled tools callable under policy. Test the connection first."}
                </p>
                {connection.status === "active" ? (
                  <ActionForm
                    action={setMcpConnectionStatus.bind(null, connection.id, "disable")}
                    submitLabel="Disable connection"
                    variant="destructive"
                    confirm="Every tool from this server stops working immediately."
                    inline
                  />
                ) : (
                  <ActionForm
                    action={setMcpConnectionStatus.bind(null, connection.id, "activate")}
                    submitLabel="Activate"
                    inline
                  />
                )}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The guided half of MCP setup, after the wizard registered the draft. Each step reads the
 * connection's real state, and only the next unfinished step offers its action.
 */
function SetupChecklist({
  connection: c,
  tools,
  pending,
  exposed,
  href,
}: {
  connection: McpConnection;
  tools: McpTool[];
  pending: number;
  exposed: number;
  href: (tab: Tab) => string;
}) {
  const steps: { title: string; done: boolean; detail: string; action: ReactNode }[] = [
    { title: "Register", done: true, detail: "Saved as a draft", action: null },
    {
      title: "Credential",
      done: c.authType === "none" || !!c.credentialKind,
      detail:
        c.authType === "none" ? "Not needed" : c.credentialKind ? "Stored, encrypted" : "Missing",
      action: (
        <Button asChild size="sm">
          <Link href={href("authentication")}>Add credential</Link>
        </Button>
      ),
    },
    {
      title: "Test",
      done: c.healthStatus === "healthy" || c.healthStatus === "degraded",
      detail: c.lastCheckedAt
        ? `${label(c.healthStatus)}${c.lastLatencyMs !== null ? ` · ${c.lastLatencyMs} ms` : ""}`
        : "Not tested yet",
      action: (
        <ActionForm
          action={testMcpConnection.bind(null, c.id)}
          submitLabel="Test connection"
          pendingLabel="Testing…"
          size="sm"
          inline
        />
      ),
    },
    {
      title: "Discover tools",
      done: !!c.lastDiscoveredAt,
      detail: c.lastDiscoveredAt ? `${tools.length} found` : "Not run yet",
      action: (
        <ActionForm
          action={discoverMcpTools.bind(null, c.id)}
          submitLabel="Discover tools"
          pendingLabel="Discovering…"
          size="sm"
          inline
        />
      ),
    },
    {
      title: "Review tools",
      done: tools.length > 0 && pending === 0 && exposed > 0,
      detail:
        pending > 0
          ? `${pending} waiting for review`
          : exposed > 0
            ? `${exposed} approved`
            : "Approve at least one",
      action: (
        <Button asChild size="sm">
          <Link href={href("tools")}>Review tools</Link>
        </Button>
      ),
    },
    {
      title: "Activate",
      done: c.status === "active",
      detail: c.status === "active" ? "Live" : "Tools can't be called yet",
      action: (
        <ActionForm
          action={setMcpConnectionStatus.bind(null, c.id, "activate")}
          submitLabel="Activate"
          size="sm"
          inline
        />
      ),
    },
  ];
  const done = steps.filter((s) => s.done).length;
  const next = steps.findIndex((s) => !s.done);

  return (
    <section
      aria-labelledby="setup-title"
      className="overflow-hidden rounded-lg border border-border bg-surface"
    >
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 id="setup-title" className="text-sm font-semibold">
            Finish setting up {c.name}
          </h2>
          <p className="text-xs text-muted-foreground">
            {done} of {steps.length} done. Nothing can call this server until it is active.
          </p>
        </div>
        <span aria-hidden className="h-1.5 w-32 overflow-hidden rounded-full bg-muted">
          <span
            className="block h-full rounded-full bg-primary"
            style={{ width: `${Math.round((done / steps.length) * 100)}%` }}
          />
        </span>
      </div>
      <ol className="grid grid-cols-2 gap-px bg-border lg:grid-cols-3 xl:grid-cols-6">
        {steps.map((s, index) => (
          <li
            key={s.title}
            aria-current={index === next ? "step" : undefined}
            className={cn(
              "grid content-start gap-1.5 bg-surface p-4",
              index === next && "bg-primary/[0.05]",
            )}
          >
            <span className="flex items-center gap-2 text-[13px] font-medium">
              {s.done ? (
                <CircleCheck aria-hidden className="size-4 text-success" />
              ) : (
                <span
                  aria-hidden
                  className={cn(
                    "flex size-4 items-center justify-center rounded-full border text-[10px] tabular-nums",
                    index === next
                      ? "border-primary text-primary"
                      : "border-border-strong text-muted-foreground",
                  )}
                >
                  {index + 1}
                </span>
              )}
              {s.title}
              {s.done && <span className="sr-only">(done)</span>}
            </span>
            <span className="text-xs text-muted-foreground">{s.detail}</span>
            {index === next && <span className="pt-1">{s.action}</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * Recent checks as a strip of bars (status-page style), oldest on the left. Each bar names its
 * status for screen readers and the sentence above gives the totals, so colour is never the only
 * signal.
 */
function HealthBars({ checks }: { checks: McpHealthCheck[] }) {
  if (checks.length === 0) {
    return <p className="text-sm text-muted-foreground">No checks yet.</p>;
  }
  const healthy = checks.filter((h) => h.status === "healthy").length;
  const latencies = checks
    .map((h) => h.latencyMs)
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);
  const median = latencies.length ? latencies[Math.floor(latencies.length / 2)] : null;
  const fill: Record<string, string> = {
    healthy: "bg-success",
    degraded: "bg-warning",
    down: "bg-destructive",
    unknown: "bg-border-strong",
  };
  return (
    <div className="grid gap-2">
      <p className="text-sm">
        <span className="font-medium tabular-nums">
          {healthy} of {checks.length}
        </span>{" "}
        <span className="text-muted-foreground">
          checks healthy{median !== null ? ` · median ${median} ms` : ""}
        </span>
      </p>
      <ol className="flex h-8 items-stretch gap-0.5" aria-label="Health checks, oldest first">
        {checks.map((h) => (
          <li
            key={h.id}
            title={`${formatDateTime(h.checkedAt)} · ${label(h.status)}${h.latencyMs !== null ? ` · ${h.latencyMs} ms` : ""}`}
            className={cn("max-w-3 min-w-1 flex-1 rounded-sm", fill[h.status] ?? fill.unknown)}
          >
            <span className="sr-only">
              {formatDateTime(h.checkedAt)}: {label(h.status)}
            </span>
          </li>
        ))}
      </ol>
      <p className="flex justify-between text-[11px] text-muted-foreground">
        <span>{formatDateTime(checks[0]!.checkedAt)}</span>
        <span>Latest</span>
      </p>
    </div>
  );
}
