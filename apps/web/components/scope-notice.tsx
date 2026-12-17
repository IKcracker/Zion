import { cn } from "@zion/ui/lib/utils";
import { ListFilter } from "lucide-react";
import { ENVIRONMENT_DOT } from "@/lib/scope-shared";
import type { WorkspaceScope } from "@/lib/scope";
import { ClearScopeButton } from "./scope-switcher";

/**
 * Says that a list is narrowed to the header's project and environment, and how many items that
 * hides, so a scoped list is never mistaken for everything (D-075). Renders nothing when the list
 * is not scoped or is empty anyway.
 */
export function ScopeNotice({
  scope,
  organisationId,
  shown,
  total,
  noun,
  projectWide = true,
  className,
}: {
  scope: Pick<WorkspaceScope, "project" | "environment">;
  organisationId: string;
  shown: number;
  total: number;
  /** Plural, lower case: "servers", "conversations". */
  noun: string;
  /** Whether items can belong to the whole project rather than one environment. */
  projectWide?: boolean;
  className?: string;
}) {
  if (!scope.project || total === 0) return null;
  const { project, environment } = scope;
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-border bg-surface px-3 py-2 text-sm text-muted-foreground",
        className,
      )}
    >
      <ListFilter aria-hidden className="size-4 shrink-0" />
      <span>
        Showing <span className="tabular-nums">{shown}</span> of{" "}
        <span className="tabular-nums">{total}</span> {noun} in{" "}
        <span className="font-medium text-foreground">{project.name}</span>
        {environment && (
          <>
            {" · "}
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <span
                aria-hidden
                className={cn("size-2 rounded-full", ENVIRONMENT_DOT[environment.kind])}
              />
              {environment.name}
            </span>
            {projectWide && <>, plus project-wide {noun}</>}
          </>
        )}
      </span>
      <ClearScopeButton organisationId={organisationId} className="ml-auto">
        Show all projects
      </ClearScopeButton>
    </div>
  );
}
