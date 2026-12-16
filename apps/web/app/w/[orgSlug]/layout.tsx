import { Skeleton } from "@zion/ui/components/states";
import { Suspense } from "react";
import { PlanNotice } from "@/components/billing";
import { CommandMenu, CommandMenuTrigger } from "@/components/command-menu";
import { HeaderIndicators } from "@/components/header-indicators";
import { MobileMenu } from "@/components/mobile-menu";
import { OrgSwitcher } from "@/components/org-switcher";
import {
  Sidebar,
  SidebarFooter,
  SidebarProvider,
  SidebarSearch,
  SidebarToggle,
} from "@/components/sidebar";
import { UserMenu } from "@/components/user-menu";
import { WorkspaceBreadcrumbs, WorkspaceNav } from "@/components/workspace-nav";
import { apiGet } from "@/lib/api";
import { getAttention, getMe, getWorkspace } from "@/lib/data";
import type { OrganisationPlan } from "@/lib/types";

/**
 * Workspace shell (docs/UI_UX_SPECIFICATION.md §2): a collapsible sidebar with the organisation
 * switcher, search and grouped navigation; a slim header with the breadcrumb, approvals,
 * notifications and the account menu. The frame is static; everything that needs the session
 * streams in behind Suspense boundaries, and each page authorises its own data through the API.
 */
export default function WorkspaceLayout({ children, params }: LayoutProps<"/w/[orgSlug]">) {
  const navigation = (
    <>
      <Suspense fallback={<Skeleton className="h-9" />}>
        <Switcher params={params} />
      </Suspense>
      <SidebarSearch />
      <div className="pt-2">
        <Suspense fallback={<NavSkeleton />}>
          <Nav params={params} />
        </Suspense>
      </div>
    </>
  );
  return (
    <SidebarProvider>
      {/* These read the URL, which Cache Components resolve at request time. */}
      <Suspense fallback={null}>
        <CommandMenu />
      </Suspense>
      <div className="flex min-h-full flex-1">
        <Sidebar>
          <div className="flex flex-1 flex-col gap-2 overflow-x-hidden overflow-y-auto p-2 pt-3">
            {navigation}
          </div>
          <Suspense fallback={null}>
            <SidebarFooter />
          </Suspense>
        </Sidebar>
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Sticky, so the way back, search and your account stay in reach on long pages. */}
          <header className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b border-border bg-background/85 px-3 backdrop-blur-xl md:px-4">
            <MobileMenu>{navigation}</MobileMenu>
            <SidebarToggle />
            <span aria-hidden className="hidden h-4 w-px bg-border md:block" />
            <div className="min-w-0 flex-1">
              <Suspense fallback={null}>
                <WorkspaceBreadcrumbs />
              </Suspense>
            </div>
            <div className="flex items-center gap-1">
              <div className="md:hidden">
                <CommandMenuTrigger variant="icon" />
              </div>
              <Suspense fallback={null}>
                <Indicators params={params} />
              </Suspense>
              <Suspense fallback={<Skeleton className="size-8 rounded-full" />}>
                <UserMenu />
              </Suspense>
            </div>
          </header>
          {/* A page that marks itself data-fullbleed (the AI Workspace) takes the whole area. */}
          <main
            id="main"
            className="flex-1 px-4 py-6 has-[[data-fullbleed]]:p-0 md:px-8 md:py-8 md:has-[[data-fullbleed]]:p-0"
          >
            <div className="mx-auto w-full max-w-7xl has-[[data-fullbleed]]:max-w-none">
              <Suspense fallback={null}>
                <PlanBanner params={params} />
              </Suspense>
              {children}
            </div>
          </main>
        </div>
      </div>
    </SidebarProvider>
  );
}

function NavSkeleton() {
  return (
    <div className="grid gap-2 px-1">
      {Array.from({ length: 10 }, (_, i) => (
        <Skeleton key={i} className="h-6" />
      ))}
    </div>
  );
}

/** The navigation with its badge: approvals waiting for a decision. */
async function Nav({ params }: Pick<LayoutProps<"/w/[orgSlug]">, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  const attention = await getAttention(org.id).catch(() => null);
  return (
    <WorkspaceNav
      badges={
        attention
          ? {
              "/approvals":
                attention.toolApprovals +
                attention.workflowApprovals +
                attention.replyApprovals +
                attention.codeProposals,
            }
          : {}
      }
    />
  );
}

async function Indicators({ params }: Pick<LayoutProps<"/w/[orgSlug]">, "params">) {
  const { orgSlug } = await params;
  return <HeaderIndicators orgSlug={orgSlug} />;
}

async function Switcher({ params }: Pick<LayoutProps<"/w/[orgSlug]">, "params">) {
  const { orgSlug } = await params;
  const [me, org] = await Promise.all([getMe(), getWorkspace(orgSlug)]);
  return <OrgSwitcher current={org.slug} organisations={me.organisations} />;
}

/** Trial ending, failed payment, inactive plan or scheduled deletion; nothing otherwise (D-061). */
async function PlanBanner({ params }: Pick<LayoutProps<"/w/[orgSlug]">, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  const plan = await apiGet<OrganisationPlan>(`/organisations/${org.id}/plan`).catch(() => null);
  if (!plan) return null;
  return (
    <div className="mb-6 empty:hidden">
      <PlanNotice plan={plan} base={`/w/${org.slug}`} />
    </div>
  );
}
