import { cn } from "@zion/ui/lib/utils";
import { ListFilter } from "lucide-react";
import { ENVIRONMENT_DOT } from "@/lib/scope-shared";
import type { WorkspaceScope } from "@/lib/scope";
import { ClearScopeButton } from "./scope-switcher";

/**
 * Says that a page is narrowed to the header's project (and environment), so a scoped list is
 * never mistaken for everything (D-075). With `shown` and `total` it also says how many items the
 * scope hides, and renders nothing when there is nothing to hide from. Renders nothing unscoped.
 */
export function ScopeNotice({
  scope,
  organisationId,
  shown,
  total,
  noun,
  relation = "in",
  environments = "project-wide",
  className,
}: {
  scope: Pick<WorkspaceScope, "project" | "environment">;
  organisationId: string;
  /** Items left after filtering, out of `total`; leave both out when the API did the filtering. */
  shown?: number;
  total?: number;
  /** Plural, lower case: "servers", "conversations". */
  noun: string;
  /** "in" (the project's own items), "for" (figures), "available to" (shared items too). */
  relation?: string;
  /**
   * How the chosen environment applies: `filtered`, every item belongs to one environment;
   * `project-wide`, items for the whole project stay too; `ignored`, the page has no
   * environments, so it says it covers them all.
   */
  environments?: "filtered" | "project-wide" | "ignored";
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
        Showing{" "}
        {shown !== undefined && total !== undefined && (
          <>
            <span className="tabular-nums">{shown}</span> of{" "}
            <span className="tabular-nums">{total}</span>{" "}
          </>
        )}
        {noun} {relation} <span className="font-medium text-foreground">{project.name}</span>
        {environment &&
          (environments === "ignored" ? (
            <> · all environments</>
          ) : (
            <>
              {" · "}
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                <span
                  aria-hidden
                  className={cn("size-2 rounded-full", ENVIRONMENT_DOT[environment.kind])}
                />
                {environment.name}
              </span>
              {environments === "project-wide" && <>, plus project-wide {noun}</>}
            </>
          ))}
      </span>
      <ClearScopeButton organisationId={organisationId} className="ml-auto">
        Show all projects
      </ClearScopeButton>
    </div>
  );
}
