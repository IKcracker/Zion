import { MCP_OPERATION_TYPES, MCP_POLICY_MODES, MCP_RISK_LEVELS } from "@zion/validators";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Checkbox, Field, Input, Select, Textarea } from "@zion/ui/components/form";
import { Alert, EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import { scrollRegion } from "@zion/ui/lib/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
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
import { Disclosure, ListSkeleton, PageHeader } from "@/components/page";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace, orNotFound } from "@/lib/data";
import {
  EXECUTION_TONE,
  formatDateTime,
  formatJson,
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

export default function ConnectionPage({ params }: Props) {
  return (
    <Suspense fallback={<ListSkeleton rows={8} />}>
      <ConnectionView params={params} />
    </Suspense>
  );
}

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

async function ConnectionView({ params }: Pick<Props, "params">) {
  const { orgSlug, connectionId } = await params;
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
  const runnable = tools.filter(
    (t) => t.enabled && !t.removedAt && t.effectivePolicy.outcome !== "deny",
  );

  return (
    <div className="grid gap-6">
      <PageHeader
        title={connection.name}
        description={
          <>
            <Link href={`/w/${org.slug}/mcp`} className="hover:underline">
              MCP connections
            </Link>{" "}
            · {connection.projectName} · {connection.environmentName} (
            {label(connection.environmentKind)}) ·{" "}
            <span className="font-mono text-xs">{connection.url}</span>
          </>
        }
        actions={
          <div className="flex gap-2">
            <StatusBadge tone={MCP_STATUS_TONE[connection.status]}>
              {label(connection.status)}
            </StatusBadge>
            <StatusBadge tone={MCP_HEALTH_TONE[connection.healthStatus]}>
              {label(connection.healthStatus)}
            </StatusBadge>
          </div>
        }
      />

      {manage && (
        <div className="flex flex-wrap items-start gap-3">
          <ActionForm
            action={testMcpConnection.bind(null, connection.id)}
            submitLabel="Test connection"
            pendingLabel="Testing…"
            inline
          />
          <ActionForm
            action={discoverMcpTools.bind(null, connection.id)}
            submitLabel="Discover tools"
            pendingLabel="Discovering…"
            variant="outline"
            inline
          />
          {connection.status === "active" ? (
            <ActionForm
              action={setMcpConnectionStatus.bind(null, connection.id, "disable")}
              submitLabel="Disable"
              variant="outline"
              confirm="Disable this connection? Its tools stop working immediately."
              inline
            />
          ) : (
            <ActionForm
              action={setMcpConnectionStatus.bind(null, connection.id, "activate")}
              submitLabel="Activate"
              variant="outline"
              inline
            />
          )}
        </div>
      )}
      {connection.lastError && <Alert>Last check failed: {connection.lastError}</Alert>}

      <Card>
        <CardHeader>
          <CardTitle>Server</CardTitle>
          <CardDescription>Reported by the server at the last test or discovery.</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
            {[
              [
                "Server",
                connection.serverName
                  ? `${connection.serverName} ${connection.serverVersion ?? ""}`
                  : "—",
              ],
              ["Protocol", connection.protocolVersion ?? "—"],
              ["Authentication", label(connection.authType)],
              ["Last checked", formatDateTime(connection.lastCheckedAt)],
              [
                "Latency",
                connection.lastLatencyMs === null ? "—" : `${connection.lastLatencyMs} ms`,
              ],
              ["Last discovery", formatDateTime(connection.lastDiscoveredAt)],
              ["Capabilities", Object.keys(connection.capabilities ?? {}).join(", ") || "—"],
              ["Timeout", `${connection.timeoutMs} ms`],
              ["Rate limit", `${connection.rateLimitPerMinute} calls/min`],
            ].map(([term, value]) => (
              <div key={term}>
                <dt className="text-xs text-muted-foreground">{term}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {connection.instructions && (
            <details className="mt-4 text-sm">
              <summary className="cursor-pointer text-muted-foreground">
                Server instructions (untrusted text from the server)
              </summary>
              <pre className="mt-2 whitespace-pre-wrap rounded-md bg-muted/40 p-3 text-xs">
                {connection.instructions}
              </pre>
            </details>
          )}
        </CardContent>
      </Card>

      <Card className="overflow-x-auto" {...scrollRegion("Tool registry")}>
        <CardHeader>
          <CardTitle>Tool registry</CardTitle>
          <CardDescription>
            Risk is assigned by Zion, not by the server. Only approved, enabled tools are exposed;
            schema changes send a tool back to review. “For you” shows what would happen if you
            called it now.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {tools.length === 0 ? (
            <EmptyState
              title="No tools yet"
              description="Test the connection, then discover its tools."
            />
          ) : (
            <table className="w-full min-w-200 text-sm">
              <thead className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-medium">Tool</th>
                  <th className="px-3 py-2 font-medium">Operation</th>
                  <th className="px-3 py-2 font-medium">Risk</th>
                  <th className="px-3 py-2 font-medium">Review</th>
                  <th className="px-3 py-2 font-medium">For you</th>
                  {manage && <th className="py-2 pl-3 font-medium">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border align-top">
                {tools.map((tool) => (
                  <tr key={tool.id} className={tool.removedAt ? "opacity-60" : undefined}>
                    <td className="max-w-md py-3 pr-3">
                      <p className="font-mono text-xs font-medium">{tool.namespacedName}</p>
                      {tool.description && (
                        <p className="mt-1 line-clamp-3 text-xs text-muted-foreground">
                          {tool.description}
                        </p>
                      )}
                      <p className="mt-1 text-xs text-muted-foreground">
                        v{tool.version}
                        {tool.removedAt && " · no longer offered by the server"}
                        {tool.enabled ? " · enabled" : " · disabled"}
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
                      <td className="py-3 pl-3">
                        <div className="grid gap-2">
                          {!tool.removedAt && (
                            <div className="flex flex-wrap gap-2">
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
                          <details className="text-xs">
                            <summary className="cursor-pointer text-primary">Policy</summary>
                            <ActionForm
                              action={updateMcpToolPolicy.bind(null, tool.id)}
                              submitLabel="Save policy"
                              size="sm"
                              className="mt-2 gap-2"
                            >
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
                              <Field
                                label="Mode"
                                htmlFor={`mode-${tool.id}`}
                                hint="Allow only relaxes approval for non-destructive tools outside production."
                              >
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
                              <label className="flex items-center gap-2">
                                <Checkbox
                                  name="approvalRequired"
                                  defaultChecked={tool.approvalRequired}
                                />
                                Always require approval
                              </label>
                            </ActionForm>
                          </details>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {connection.status === "active" && runnable.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Try a tool</CardTitle>
            <CardDescription>
              Runs through the same policy engine as AI clients. Changes are held for approval and
              appear under Approvals.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ToolTryForm
              action={executeMcpTool}
              tools={runnable.map((t) => ({
                id: t.id,
                label: `${t.namespacedName} (${t.effectivePolicy.outcome})`,
                example: exampleArgs(t.inputSchema),
              }))}
            />
          </CardContent>
        </Card>
      )}

      <Card className="overflow-x-auto" {...scrollRegion("Execution history")}>
        <CardHeader>
          <CardTitle>Execution history</CardTitle>
          <CardDescription>
            Every call, including denied ones. Arguments are stored redacted.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {executions.length === 0 ? (
            <EmptyState title="No executions yet" />
          ) : (
            <table className="w-full min-w-200 text-sm">
              <thead className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-medium">When</th>
                  <th className="px-3 py-2 font-medium">Tool</th>
                  <th className="px-3 py-2 font-medium">By</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="py-2 pl-3 font-medium">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border align-top">
                {executions.map((x) => (
                  <tr key={x.id}>
                    <td className="py-2 pr-3 whitespace-nowrap text-muted-foreground">
                      {formatDateTime(x.createdAt)}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs">{x.toolName}</td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {x.requestedByName || x.requestedByEmail || "—"}
                      <span className="block text-xs">
                        {x.channel === "gateway" ? "MCP client" : "Zion"}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <StatusBadge tone={EXECUTION_TONE[x.status]}>{label(x.status)}</StatusBadge>
                      {x.durationMs !== null && (
                        <span className="block text-xs text-muted-foreground">
                          {x.durationMs} ms
                        </span>
                      )}
                    </td>
                    <td className="py-2 pl-3 text-xs text-muted-foreground">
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
            </table>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Health checks</CardTitle>
            <CardDescription>Manual tests and the background monitor.</CardDescription>
          </CardHeader>
          <CardContent>
            {health.length === 0 ? (
              <EmptyState title="Not checked yet" />
            ) : (
              <ul className="divide-y divide-border text-sm">
                {health.map((h) => (
                  <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="text-muted-foreground">
                      {formatDateTime(h.checkedAt)} ·{" "}
                      {h.source === "monitor" ? "Monitor" : (h.checkedByName ?? "Manual")}
                    </span>
                    <span className="flex items-center gap-2">
                      {h.latencyMs !== null && (
                        <span className="text-xs text-muted-foreground">{h.latencyMs} ms</span>
                      )}
                      <StatusBadge tone={MCP_HEALTH_TONE[h.status]}>{label(h.status)}</StatusBadge>
                    </span>
                    {h.error && <p className="w-full text-xs text-destructive">{h.error}</p>}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        {manage && (
          <Card>
            <CardHeader>
              <CardTitle>Configuration</CardTitle>
              <CardDescription>
                Credential:{" "}
                {connection.credentialKind
                  ? `${label(connection.credentialKind)}${connection.credentialHeader ? ` (${connection.credentialHeader})` : ""}, stored ${formatDateTime(connection.credentialCreatedAt)}${connection.credentialRotatedAt ? `, rotated ${formatDateTime(connection.credentialRotatedAt)}` : ""}`
                  : connection.authType === "none"
                    ? "none"
                    : "missing — add one below"}
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
              <Disclosure summary="Edit settings">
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
              </Disclosure>
              <Disclosure summary="Replace or rotate credential">
                <ActionForm
                  action={replaceMcpCredential.bind(null, connection.id)}
                  submitLabel="Store credential"
                  resetOnSuccess
                >
                  <CredentialFields defaultType={connection.authType} />
                </ActionForm>
              </Disclosure>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
