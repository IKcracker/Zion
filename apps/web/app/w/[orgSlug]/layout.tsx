import { Skeleton } from "@zion/ui/components/states";
import Link from "next/link";
import { Suspense } from "react";
import { PlanNotice } from "@/components/billing";
import { OrgSwitcher } from "@/components/org-switcher";
import { UserMenu } from "@/components/user-menu";
import { WorkspaceNav } from "@/components/workspace-nav";
import { apiGet } from "@/lib/api";
import { getMe, getWorkspace } from "@/lib/data";
import type { OrganisationPlan } from "@/lib/types";

/**
 * Workspace shell. The frame is static; everything that needs the session streams in behind
 * Suspense boundaries, and each page authorises its own data through the API.
 */
export default function WorkspaceLayout({ children, params }: LayoutProps<"/w/[orgSlug]">) {
  return (
    <div className="flex min-h-full flex-1">
      <aside className="hidden w-60 shrink-0 flex-col gap-4 border-r border-border bg-surface p-4 md:flex">
        <Link href="/workspaces" className="px-1 text-lg font-semibold tracking-tight">
          Zion
        </Link>
        <Suspense fallback={<Skeleton className="h-9" />}>
          <Switcher params={params} />
        </Suspense>
        <Suspense fallback={<Skeleton className="h-60" />}>
          <WorkspaceNav />
        </Suspense>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-4 border-b border-border px-4 py-3 md:px-8">
          <Link href="/workspaces" className="font-semibold md:hidden">
            Zion
          </Link>
          <div className="hidden md:block" />
          <Suspense fallback={<Skeleton className="h-8 w-40" />}>
            <UserMenu />
          </Suspense>
        </header>
        <div className="border-b border-border px-2 py-2 md:hidden">
          <Suspense fallback={<Skeleton className="h-9" />}>
            <WorkspaceNav orientation="horizontal" />
          </Suspense>
        </div>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 md:px-8">
          <Suspense fallback={null}>
            <PlanBanner params={params} />
          </Suspense>
          {children}
        </main>
      </div>
    </div>
  );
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
