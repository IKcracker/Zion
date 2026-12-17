import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { apiGet, qs } from "./api";
import { decodeScope, scopeCookieName } from "./scope-shared";
import type { Environment, Project } from "./types";

export interface WorkspaceScope {
  /** Every project and environment the person can see, for the switchers and form defaults. */
  projects: Project[];
  environments: Environment[];
  project: Project | null;
  environment: Environment | null;
  /** Ids for `inScope`: null when nothing is chosen. */
  projectId: string | null;
  environmentId: string | null;
}

/**
 * The person's working scope in this organisation (D-075), checked against what the API lets
 * them see. Two requests, shared by the header and the page in one render.
 */
export const getScope = cache(async (organisationId: string): Promise<WorkspaceScope> => {
  const [projects, environments, jar] = await Promise.all([
    apiGet<Project[]>(`/projects${qs({ organisationId })}`),
    apiGet<Environment[]>(`/environments${qs({ organisationId })}`),
    cookies(),
  ]);
  const stored = decodeScope(jar.get(scopeCookieName(organisationId))?.value);
  const project = projects.find((p) => p.id === stored.projectId) ?? null;
  const environment =
    (project &&
      environments.find((e) => e.id === stored.environmentId && e.projectId === project.id)) ||
    null;
  return {
    projects,
    environments,
    project,
    environment,
    projectId: project?.id ?? null,
    environmentId: environment?.id ?? null,
  };
});
