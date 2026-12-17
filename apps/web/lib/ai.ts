import "server-only";
import type { ScopeGroup } from "@/components/mcp-forms";
import { apiGet, qs } from "./api";
import { getScope } from "./scope";
import { ENVIRONMENT_KIND_LABEL } from "./scope-shared";
import type { AiModel } from "./types";

export const getAiModels = (organisationId: string) =>
  apiGet<AiModel[]>(`/ai/models${qs({ organisationId })}`);

/**
 * Project → "no tools" + environment options for a new conversation. Value is
 * `<projectId>:<environmentId>` or `<projectId>:` for a conversation without MCP tools.
 */
export async function getConversationScopes(organisationId: string): Promise<ScopeGroup[]> {
  const { projects, environments } = await getScope(organisationId);
  return projects
    .filter((project) => project.status !== "archived")
    .map((project) => ({
      project: `${project.code} · ${project.name}`,
      options: [
        { value: `${project.id}:`, label: "Project only (no tools)" },
        ...environments
          .filter((env) => env.projectId === project.id)
          .map((env) => {
            const kind = ENVIRONMENT_KIND_LABEL[env.kind];
            const name =
              env.name.toLowerCase() === kind.toLowerCase() ? env.name : `${env.name} (${kind})`;
            return { value: `${project.id}:${env.id}`, label: `With tools from ${name}` };
          }),
      ],
    }));
}
