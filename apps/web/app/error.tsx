"use client";

import { Button } from "@zion/ui/components/button";
import { EmptyState } from "@zion/ui/components/states";

/**
 * Error state for pages outside a workspace (account, billing, workspaces, invitations, docs).
 * Details stay in server logs; the digest links the two (ZION-118).
 */
export default function AppError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <main id="main" className="mx-auto flex w-full max-w-xl flex-1 items-center px-6 py-16">
      <EmptyState
        title="This page could not be loaded"
        description={
          <>
            Zion may be briefly unavailable. Try again in a moment.
            {error.digest && <span className="block text-xs">Reference: {error.digest}</span>}
          </>
        }
        action={
          <Button variant="outline" onClick={() => retry()}>
            Try again
          </Button>
        }
      />
    </main>
  );
}
