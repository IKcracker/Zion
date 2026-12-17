import type { Environment } from "./types";

/**
 * The working scope (D-075): the project, and optionally the environment, a person is working
 * in. It is a display preference kept in a cookie per organisation, never authorisation: every
 * list still comes from the API, which applies its own access rules, and the scope only narrows
 * what is shown. A stored project or environment the person can no longer see is ignored.
 */
export const scopeCookieName = (organisationId: string) => `zion-scope-${organisationId}`;

/** `projectId` or `projectId.environmentId`; both are UUIDs, so the dot is unambiguous. */
export function encodeScope(projectId: string | null, environmentId: string | null) {
  if (!projectId) return "";
  return environmentId ? `${projectId}.${environmentId}` : projectId;
}

export function decodeScope(value: string | undefined) {
  const [projectId, environmentId] = (value ?? "").split(".");
  return { projectId: projectId || null, environmentId: environmentId || null };
}

export const ENVIRONMENT_KIND_LABEL: Record<Environment["kind"], string> = {
  development: "Development",
  testing: "Testing",
  uat: "UAT",
  production: "Production",
  sandbox: "Sandbox",
};

/** Environment kinds in the order the API sorts them, with the dot colour each one uses. */
export const ENVIRONMENT_DOT: Record<Environment["kind"], string> = {
  development: "bg-success",
  testing: "bg-primary",
  uat: "bg-warning",
  production: "bg-destructive",
  sandbox: "bg-faint",
};

/**
 * Does an item belong to the scope? With a project chosen, only that project's items. With an
 * environment chosen too, that environment's items plus the project's items that are not tied to
 * any one environment (a project-wide conversation, a ticket with no environment).
 */
export function inScope(
  scope: { projectId: string | null; environmentId: string | null },
  item: { projectId?: string | null; environmentId?: string | null },
) {
  if (!scope.projectId) return true;
  if (item.projectId !== scope.projectId) return false;
  if (!scope.environmentId || !item.environmentId) return true;
  return item.environmentId === scope.environmentId;
}
