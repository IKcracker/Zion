import { Skeleton } from "@zion/ui/components/states";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { Logo } from "./logo";
import { UserMenu } from "./user-menu";

/** Minimal signed-in frame for pages outside a workspace (workspace picker, invites, account). */
export function AppFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="flex items-center justify-between gap-4 border-b border-border px-4 py-3 md:px-8">
        <Link href="/workspaces" aria-label="Zion: all workspaces" className="rounded-sm">
          <Logo />
        </Link>
        <Suspense fallback={<Skeleton className="h-8 w-40" />}>
          <UserMenu />
        </Suspense>
      </header>
      <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
        {children}
      </main>
    </div>
  );
}
