import { EmptyState } from "@zion/ui/components/states";
import Link from "next/link";

/** Shown for missing resources and for resources the caller is not allowed to see. */
export default function WorkspaceNotFound() {
  return (
    <EmptyState
      title="Not found"
      description="It does not exist, or you do not have access to it."
      action={
        <Link className="text-sm text-primary hover:underline" href="/workspaces">
          Back to your workspaces
        </Link>
      }
    />
  );
}
