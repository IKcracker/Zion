import "server-only";
import type { ScopeGroup } from "@/components/mcp-forms";
import { apiGet, qs } from "./api";
import { label } from "./format";
import type { AiModel, Environment, Project } from "./types";

export const getAiModels = (organisationId: string) =>
  apiGet<AiModel[]>(`/ai/models${qs({ organisationId })}`);

/**
 * Project → "no tools" + environment options for a new conversation. Value is
 * `<projectId>:<environmentId>` or `<projectId>:` for a conversation without MCP tools.
 */
export async function getConversationScopes(organisationId: string): Promise<ScopeGroup[]> {
  const projects = await apiGet<Project[]>(`/projects${qs({ organisationId })}`);
  return Promise.all(
    projects
      .filter((project) => project.status !== "archived")
      .map(async (project) => ({
        project: `${project.code} · ${project.name}`,
        options: [
          { value: `${project.id}:`, label: "Project only (no tools)" },
          ...(await apiGet<Environment[]>(`/projects/${project.id}/environments`)).map((env) => ({
            value: `${project.id}:${env.id}`,
            label: `With tools from ${env.name} (${label(env.kind)})`,
          })),
        ],
      })),
  );
}
