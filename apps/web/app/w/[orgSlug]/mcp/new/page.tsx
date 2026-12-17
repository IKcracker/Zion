import { EmptyState } from "@zion/ui/components/states";
import { ArrowLeft, Server } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createMcpConnection } from "@/app/mcp-actions";
import { McpConnectionWizard } from "@/components/mcp-wizard";
import { ListSkeleton, PageHeader, PermissionDenied } from "@/components/page";
import { getWorkspace } from "@/lib/data";
import { getScopeGroups, MAY_CONFIGURE_MCP, scopeValue } from "@/lib/mcp";
import { getScope } from "@/lib/scope";

export const metadata: Metadata = { title: "Connect an MCP server" };

type Props = PageProps<"/w/[orgSlug]/mcp/new">;

export default function NewMcpConnectionPage({ params }: Props) {
  return (
    <div className="mx-auto grid w-full max-w-5xl grid-cols-1 gap-2">
      <Suspense fallback={<ListSkeleton rows={6} />}>
        <Wizard params={params} />
      </Suspense>
    </div>
  );
}

async function Wizard({ params }: Pick<Props, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  const back = (
    <Link
      href={`/w/${orgSlug}/mcp`}
      className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
    >
      <ArrowLeft aria-hidden className="size-3.5" />
      MCP Manager
    </Link>
  );
  if (!MAY_CONFIGURE_MCP.includes(org.role)) {
    return (
      <>
        {back}
        <PermissionDenied what="connect MCP servers" />
      </>
    );
  }
  const [groups, scope] = await Promise.all([getScopeGroups(org.id), getScope(org.id)]);
  return (
    <>
      {back}
      <PageHeader
        title="Connect an MCP server"
        description="Register a remote MCP server for one project environment. Nothing can call it until you have tested it, reviewed its tools and activated it."
      />
      {groups.length === 0 ? (
        <EmptyState
          icon={<Server />}
          title="No environment to connect to"
          description="MCP connections belong to a project environment. Create a project with at least one environment first, or ask to be assigned to one."
        />
      ) : (
        <McpConnectionWizard
          groups={groups}
          defaultScope={scopeValue(scope)}
          action={createMcpConnection.bind(null, orgSlug)}
        />
      )}
    </>
  );
}
