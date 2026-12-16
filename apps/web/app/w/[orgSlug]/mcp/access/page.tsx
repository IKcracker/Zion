import { can, isAdminRole } from "@zion/auth/permissions";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import { scrollRegion } from "@zion/ui/lib/utils";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createMcpToken, revokeMcpToken } from "@/app/mcp-actions";
import { ActionForm } from "@/components/action-form";
import { TokenIssueForm } from "@/components/mcp-forms";
import { ListSkeleton, PageHeader, PermissionDenied } from "@/components/page";
import { apiGet, qs } from "@/lib/api";
import { getMe, getWorkspace } from "@/lib/data";
import { formatDateTime, label } from "@/lib/format";
import { getScopeGroups } from "@/lib/mcp";
import type { McpToken } from "@/lib/types";

export const metadata: Metadata = { title: "MCP access" };

type Props = PageProps<"/w/[orgSlug]/mcp/access">;

export default function AccessPage({ params }: Props) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="MCP access tokens"
        description="Connect external MCP clients such as Claude Code to one project environment through the Zion gateway. Tokens act as you, are limited to their scopes, expire, and can be revoked at any time."
      />
      <Suspense fallback={<ListSkeleton />}>
        <Access params={params} />
      </Suspense>
    </div>
  );
}

function tokenState(token: McpToken) {
  if (token.revokedAt) return { text: "Revoked", tone: "neutral" as const };
  if (new Date(token.expiresAt) <= new Date()) return { text: "Expired", tone: "neutral" as const };
  return { text: "Active", tone: "success" as const };
}

async function Access({ params }: Pick<Props, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  if (!can(org.role, "tools.read")) return <PermissionDenied what="use MCP tools" />;
  const [me, tokens, groups] = await Promise.all([
    getMe(),
    apiGet<McpToken[]>(`/mcp-tokens${qs({ organisationId: org.id })}`),
    getScopeGroups(org.id),
  ]);

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Create a token</CardTitle>
          <CardDescription>
            The client sees only approved, enabled tools for the chosen environment. Changes it
            proposes are held until a person approves them under{" "}
            <Link className="link" href={`/w/${org.slug}/approvals`}>
              Approvals
            </Link>
            .
          </CardDescription>
        </CardHeader>
        <CardContent>
          {groups.length === 0 ? (
            <EmptyState title="No project environments available" />
          ) : (
            <TokenIssueForm
              groups={groups}
              action={createMcpToken}
              canPropose={can(org.role, "tools.write")}
            />
          )}
        </CardContent>
      </Card>

      <Card className="overflow-x-auto" {...scrollRegion("Tool access")}>
        <CardHeader>
          <CardTitle>
            {isAdminRole(org.role) ? "All tokens in this organisation" : "Your tokens"}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {tokens.length === 0 ? (
            <EmptyState title="No tokens yet" />
          ) : (
            <table className="w-full min-w-200 text-sm">
              <thead className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-medium">Name</th>
                  <th className="px-3 py-2 font-medium">Scope</th>
                  <th className="px-3 py-2 font-medium">Owner</th>
                  <th className="px-3 py-2 font-medium">Last used</th>
                  <th className="px-3 py-2 font-medium">Expires</th>
                  <th className="py-2 pl-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border align-top">
                {tokens.map((token) => {
                  const state = tokenState(token);
                  return (
                    <tr key={token.id}>
                      <td className="py-2 pr-3 font-medium">
                        {token.name}
                        <span className="block text-xs font-normal text-muted-foreground">
                          {token.scopes.join(", ")}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">
                        {token.projectName} · {token.environmentName} (
                        {label(token.environmentKind)})
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">
                        {token.userId === me.profile.id ? "You" : token.userName || token.userEmail}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">
                        {formatDateTime(token.lastUsedAt)}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">
                        {formatDateTime(token.expiresAt)}
                      </td>
                      <td className="py-2 pl-3">
                        <div className="flex items-center gap-2">
                          <StatusBadge tone={state.tone}>{state.text}</StatusBadge>
                          {state.text === "Active" && (
                            <ActionForm
                              action={revokeMcpToken.bind(null, token.id)}
                              submitLabel="Revoke"
                              size="sm"
                              variant="outline"
                              confirm={`Revoke “${token.name}”? Clients using it stop working immediately.`}
                              inline
                            />
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
