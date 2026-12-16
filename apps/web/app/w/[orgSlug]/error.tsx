"use client";

import { Button } from "@zion/ui/components/button";
import { EmptyState } from "@zion/ui/components/states";

/** Error state for workspace pages. Details stay in server logs; the digest links the two. */
export default function WorkspaceError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <EmptyState
      title="This page could not be loaded"
      description={
        <>
          The Zion API may be unavailable, or the request failed. Try again in a moment.
          {error.digest && <span className="block text-xs">Reference: {error.digest}</span>}
        </>
      }
      action={
        <Button variant="outline" onClick={() => retry()}>
          Try again
        </Button>
      }
    />
  );
}
