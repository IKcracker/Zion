import "server-only";
import type { ScopeGroup } from "@/components/mcp-forms";
import { getScope } from "./scope";
import { ENVIRONMENT_KIND_LABEL } from "./scope-shared";

/** Project → environment options the caller can see, for the grouped environment picker. */
export async function getScopeGroups(organisationId: string): Promise<ScopeGroup[]> {
  const { projects, environments } = await getScope(organisationId);
  return projects
    .map((project) => ({
      project: `${project.code} · ${project.name}`,
      options: environments
        .filter((env) => env.projectId === project.id)
        .map((env) => {
          const kind = ENVIRONMENT_KIND_LABEL[env.kind];
          // "Production (Production)" reads as a stutter: name the kind only when it differs.
          return {
            value: `${project.id}:${env.id}`,
            label:
              env.name.toLowerCase() === kind.toLowerCase() ? env.name : `${env.name} (${kind})`,
          };
        }),
    }))
    .filter((group) => group.options.length > 0);
}

/** The picker value for the header's scope, when it names an environment the picker offers. */
export function scopeValue(scope: { projectId: string | null; environmentId: string | null }) {
  return scope.projectId && scope.environmentId ? `${scope.projectId}:${scope.environmentId}` : "";
}

/** Roles that may configure MCP somewhere (owners/admins everywhere; managers/developers on
 * assigned projects). The API decides per project. */
export const MAY_CONFIGURE_MCP = ["owner", "admin", "manager", "developer"];
