import { EmptyState } from "@zion/ui/components/states";
import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Page not found" };

/** Unknown addresses outside a workspace (ZION-118). */
export default function NotFound() {
  return (
    <main id="main" className="mx-auto flex w-full max-w-xl flex-1 items-center px-6 py-16">
      <EmptyState
        title="Page not found"
        description="This address does not exist. It may have moved, or the link may be wrong."
        action={
          <div className="flex gap-4 text-sm">
            <Link className="link" href="/">
              Home
            </Link>
            <Link className="link" href="/workspaces">
              Your workspaces
            </Link>
          </div>
        }
      />
    </main>
  );
}
