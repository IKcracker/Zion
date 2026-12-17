import { Button } from "@zion/ui/components/button";
import { EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import { scrollRegion } from "@zion/ui/lib/utils";
import { KeyRound, Plus, Server } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ListSkeleton, PageHeader, StatStrip } from "@/components/page";
import { ScopeNotice } from "@/components/scope-notice";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace } from "@/lib/data";
import { formatRelative, label, MCP_HEALTH_TONE, MCP_STATUS_TONE } from "@/lib/format";
import { MAY_CONFIGURE_MCP } from "@/lib/mcp";
import { getScope } from "@/lib/scope";
import { inScope } from "@/lib/scope-shared";
import type { McpConnection } from "@/lib/types";

export const metadata: Metadata = { title: "MCP Manager" };

type Props = PageProps<"/w/[orgSlug]/mcp">;

export default function McpPage({ params }: Props) {
  return (
    <Suspense fallback={<ListSkeleton rows={6} />}>
      <Connections params={params} />
    </Suspense>
  );
}

const AUTH_LABEL: Record<McpConnection["authType"], string> = {
  none: "None",
  bearer: "Bearer token",
  api_key: "API key",
};

async function Connections({ params }: Pick<Props, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  const mayConfigure = MAY_CONFIGURE_MCP.includes(org.role);
  const [all, scope] = await Promise.all([
    apiGet<McpConnection[]>(`/mcp-connections${qs({ organisationId: org.id })}`),
    getScope(org.id),
  ]);
  // The header's project and environment narrow the list (D-075); the notice says so.
  const connections = all.filter((c) => inScope(scope, c));
  const base = `/w/${org.slug}/mcp`;
  const active = connections.filter((c) => c.status === "active");
  const healthy = active.filter((c) => c.healthStatus === "healthy").length;
  const failing = connections.filter(
    (c) => c.healthStatus === "down" || c.healthStatus === "degraded",
  ).length;
  const drafts = connections.filter((c) => c.status === "draft").length;
  const tools = connections.reduce((sum, c) => sum + c.toolCount, 0);

  return (
    <div className="grid grid-cols-1 gap-6">
      <PageHeader
        title="MCP Manager"
        description="Remote MCP servers registered for your projects. Tools are exposed only after review, and every call goes through Zion's policy engine."
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href={`${base}/access`}>
                <KeyRound aria-hidden />
                Access tokens
              </Link>
            </Button>
            {mayConfigure && (
              <Button asChild size="sm">
                <Link href={`${base}/new`}>
                  <Plus aria-hidden />
                  Connect a server
                </Link>
              </Button>
            )}
          </>
        }
      />

      <ScopeNotice
        scope={scope}
        organisationId={org.id}
        shown={connections.length}
        total={all.length}
        noun="servers"
        environments="filtered"
      />

      {connections.length === 0 ? (
        <EmptyState
          icon={<Server />}
          title={scope.project ? `No MCP servers in ${scope.project.name}` : "No MCP servers yet"}
          description="Connect a remote MCP server to a project environment. Zion discovers its tools, you review each one, and every call is checked against policy."
          action={
            mayConfigure && (
              <Button asChild size="sm">
                <Link href={`${base}/new`}>
                  <Plus aria-hidden />
                  Connect a server
                </Link>
              </Button>
            )
          }
        />
      ) : (
        <>
          <StatStrip
            label="MCP summary"
            items={[
              { name: "Servers", value: connections.length, note: `${active.length} active` },
              {
                name: "Healthy",
                value: `${healthy}/${active.length}`,
                note: active.length === 0 ? "None active yet" : "Active servers passing checks",
              },
              {
                name: "Failing",
                value: failing,
                note: failing > 0 ? "Down or degraded" : "All checks passing",
                tone: failing > 0 ? "error" : undefined,
              },
              {
                name: "Drafts",
                value: drafts,
                note: drafts > 0 ? "Waiting to be activated" : "Nothing in setup",
                tone: drafts > 0 ? "warning" : undefined,
              },
              { name: "Tools", value: tools, note: "Discovered across servers" },
            ]}
          />

          <div
            className="overflow-x-auto rounded-lg border border-border bg-surface"
            {...scrollRegion("MCP servers")}
          >
            <table className="w-full min-w-220 text-sm">
              <thead className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Server</th>
                  <th className="px-3 py-2.5 font-medium">Environment</th>
                  <th className="px-3 py-2.5 font-medium">Auth</th>
                  <th className="px-3 py-2.5 font-medium">Status</th>
                  <th className="px-3 py-2.5 font-medium">Health</th>
                  <th className="px-3 py-2.5 text-right font-medium">Tools</th>
                  <th className="px-4 py-2.5 text-right font-medium">Checked</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {connections.map((c) => (
                  <tr key={c.id} className="group relative transition-colors hover:bg-muted/40">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted/50 text-muted-foreground">
                          <Server aria-hidden className="size-4" />
                        </span>
                        <span className="grid min-w-0">
                          {/* The stretched link makes the whole row a target. */}
                          <Link
                            href={`${base}/${c.id}`}
                            className="truncate font-medium after:absolute after:inset-0"
                          >
                            {c.name}
                          </Link>
                          <span className="truncate font-mono text-xs text-muted-foreground">
                            {c.namespace}__*
                          </span>
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-muted-foreground">
                          {c.projectName} · {c.environmentName}
                        </span>
                        {c.environmentKind === "production" && (
                          <StatusBadge tone="error">Production</StatusBadge>
                        )}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-muted-foreground">{AUTH_LABEL[c.authType]}</td>
                    <td className="px-3 py-3">
                      <StatusBadge tone={MCP_STATUS_TONE[c.status]}>{label(c.status)}</StatusBadge>
                    </td>
                    <td className="px-3 py-3">
                      <span className="flex items-center gap-2">
                        <StatusBadge tone={MCP_HEALTH_TONE[c.healthStatus]}>
                          {label(c.healthStatus)}
                        </StatusBadge>
                        {c.lastLatencyMs !== null && (
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {c.lastLatencyMs} ms
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">{c.toolCount}</td>
                    <td
                      className="px-4 py-3 text-right text-muted-foreground tabular-nums"
                      suppressHydrationWarning
                    >
                      {c.lastCheckedAt ? formatRelative(c.lastCheckedAt) : "Never"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
