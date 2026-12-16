import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Field, Input, Textarea } from "@zion/ui/components/form";
import { EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import { scrollRegion } from "@zion/ui/lib/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createMcpConnection } from "@/app/mcp-actions";
import { ActionForm } from "@/components/action-form";
import { CredentialFields, ScopePicker } from "@/components/mcp-forms";
import { Disclosure, ListSkeleton, PageHeader } from "@/components/page";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace } from "@/lib/data";
import { formatDateTime, label, MCP_HEALTH_TONE, MCP_STATUS_TONE } from "@/lib/format";
import { getScopeGroups, MAY_CONFIGURE_MCP } from "@/lib/mcp";
import type { McpConnection } from "@/lib/types";

export const metadata: Metadata = { title: "MCP Manager" };

type Props = PageProps<"/w/[orgSlug]/mcp">;

export default function McpPage({ params }: Props) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="MCP Manager"
        description="Remote MCP servers registered for your projects. Tools are exposed only after review, and every call goes through Zion's policy engine."
        actions={
          <Suspense>
            <AccessLink params={params} />
          </Suspense>
        }
      />
      <Suspense fallback={<ListSkeleton />}>
        <Connections params={params} />
      </Suspense>
    </div>
  );
}

async function AccessLink({ params }: Pick<Props, "params">) {
  const { orgSlug } = await params;
  return (
    <Link className="text-sm link" href={`/w/${orgSlug}/mcp/access`}>
      MCP access tokens →
    </Link>
  );
}

async function Connections({ params }: Pick<Props, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  const mayConfigure = MAY_CONFIGURE_MCP.includes(org.role);
  const [connections, groups] = await Promise.all([
    apiGet<McpConnection[]>(`/mcp-connections${qs({ organisationId: org.id })}`),
    mayConfigure ? getScopeGroups(org.id) : Promise.resolve([]),
  ]);

  return (
    <div className="grid gap-6">
      {connections.length === 0 ? (
        <EmptyState
          title="No MCP connections"
          description="Register a remote MCP server for a project environment to discover its tools."
        />
      ) : (
        <Card className="overflow-x-auto" {...scrollRegion("MCP connections")}>
          <table className="w-full min-w-200 text-sm">
            <thead className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-5 py-3 font-medium">Connection</th>
                <th className="px-3 py-3 font-medium">Project · environment</th>
                <th className="px-3 py-3 font-medium">Status</th>
                <th className="px-3 py-3 font-medium">Health</th>
                <th className="px-3 py-3 font-medium">Tools</th>
                <th className="px-5 py-3 font-medium">Last test</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {connections.map((c) => (
                <tr key={c.id} className="hover:bg-muted/50">
                  <td className="px-5 py-3">
                    <Link
                      href={`/w/${org.slug}/mcp/${c.id}`}
                      className="font-medium hover:underline"
                    >
                      {c.name}
                    </Link>
                    <p className="font-mono text-xs text-muted-foreground">{c.namespace}__*</p>
                  </td>
                  <td className="px-3 py-3 text-muted-foreground">
                    {c.projectName} · {c.environmentName}
                  </td>
                  <td className="px-3 py-3">
                    <StatusBadge tone={MCP_STATUS_TONE[c.status]}>{label(c.status)}</StatusBadge>
                  </td>
                  <td className="px-3 py-3">
                    <StatusBadge tone={MCP_HEALTH_TONE[c.healthStatus]}>
                      {label(c.healthStatus)}
                    </StatusBadge>
                  </td>
                  <td className="px-3 py-3 text-muted-foreground">{c.toolCount}</td>
                  <td className="px-5 py-3 text-muted-foreground">
                    {formatDateTime(c.lastCheckedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {mayConfigure && groups.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Register a connection</CardTitle>
            <CardDescription>
              Streamable HTTP endpoints only, over https. Private and internal network addresses are
              refused. Credentials are encrypted on the server and never shown again.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Disclosure summary="New MCP connection">
              <ActionForm action={createMcpConnection.bind(null, org.slug)} submitLabel="Register">
                <div className="grid gap-4 sm:grid-cols-2">
                  <ScopePicker groups={groups} />
                  <Field
                    label="Name"
                    htmlFor="mcp-name"
                    hint="Also sets the tool prefix, e.g. Zoho CRM → zoho_crm__"
                  >
                    <Input id="mcp-name" name="name" required maxLength={120} />
                  </Field>
                  <Field label="Endpoint URL" htmlFor="mcp-url">
                    <Input
                      id="mcp-url"
                      name="url"
                      type="url"
                      required
                      placeholder="https://…/mcp"
                    />
                  </Field>
                  <Field label="Tool prefix (optional)" htmlFor="mcp-ns">
                    <Input
                      id="mcp-ns"
                      name="namespace"
                      pattern="[a-z][a-z0-9_]{1,23}"
                      placeholder="zoho_crm"
                    />
                  </Field>
                </div>
                <CredentialFields />
                <div className="grid gap-4 sm:grid-cols-[1fr_10rem_10rem]">
                  <Field label="Description" htmlFor="mcp-desc">
                    <Textarea id="mcp-desc" name="description" rows={2} maxLength={2000} />
                  </Field>
                  <Field label="Timeout (ms)" htmlFor="mcp-timeout">
                    <Input
                      id="mcp-timeout"
                      name="timeoutMs"
                      type="number"
                      min={1000}
                      max={60000}
                      defaultValue={15000}
                    />
                  </Field>
                  <Field label="Calls per minute" htmlFor="mcp-rate">
                    <Input
                      id="mcp-rate"
                      name="rateLimitPerMinute"
                      type="number"
                      min={1}
                      max={600}
                      defaultValue={60}
                    />
                  </Field>
                </div>
              </ActionForm>
            </Disclosure>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
