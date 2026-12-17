import "server-only";
import type { ScopeGroup } from "@/components/mcp-forms";
import { apiGet, qs } from "./api";
import { label } from "./format";
import type { Environment, Project } from "./types";

/** Project → environment options the caller can see, for the grouped environment picker. */
export async function getScopeGroups(organisationId: string): Promise<ScopeGroup[]> {
  const projects = await apiGet<Project[]>(`/projects${qs({ organisationId })}`);
  const groups = await Promise.all(
    projects.map(async (project) => ({
      project: `${project.code} · ${project.name}`,
      options: (await apiGet<Environment[]>(`/projects/${project.id}/environments`)).map((env) => ({
        value: `${project.id}:${env.id}`,
        // "Production (Production)" reads as a stutter: name the kind only when it differs.
        label:
          env.name.toLowerCase() === env.kind.toLowerCase()
            ? env.name
            : `${env.name} (${label(env.kind)})`,
      })),
    })),
  );
  return groups.filter((group) => group.options.length > 0);
}

/** Roles that may configure MCP somewhere (owners/admins everywhere; managers/developers on
 * assigned projects). The API decides per project. */
export const MAY_CONFIGURE_MCP = ["owner", "admin", "manager", "developer"];
