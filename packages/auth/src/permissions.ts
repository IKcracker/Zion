/** System roles (blueprint §12). Custom roles are later scope. Mirrors the `org_role` enum. */
export const ORG_ROLES = ["owner", "admin", "manager", "developer", "support", "viewer"] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

export type Permission =
  | "billing.manage"
  | "members.manage"
  | "clients.create"
  | "projects.manage"
  | "mcp.configure"
  | "tools.read"
  | "tools.write"
  | "ai.chat"
  | "tickets.investigate"
  | "fixes.propose"
  | "actions.approve"
  | "reports.view"
  | "credentials.manage";

/**
 * all      — granted across every resource the member can access
 * assigned — granted only on resources the member is explicitly assigned to
 * policy   — decided per action by the approval policy engine (Phase 2)
 * none     — never granted
 */
export type Grant = "all" | "assigned" | "policy" | "none";

// prettier-ignore
const MATRIX: Record<Permission, Record<OrgRole, Grant>> = {
  "billing.manage":      { owner: "all",    admin: "none",   manager: "none",     developer: "none",     support: "none",     viewer: "none" },
  "members.manage":      { owner: "all",    admin: "all",    manager: "none",     developer: "none",     support: "none",     viewer: "none" },
  "clients.create":      { owner: "all",    admin: "all",    manager: "all",      developer: "none",     support: "none",     viewer: "none" },
  "projects.manage":     { owner: "all",    admin: "all",    manager: "all",      developer: "assigned", support: "none",     viewer: "none" },
  "mcp.configure":       { owner: "all",    admin: "all",    manager: "assigned", developer: "assigned", support: "none",     viewer: "none" },
  "tools.read":          { owner: "all",    admin: "all",    manager: "all",      developer: "all",      support: "all",      viewer: "none" },
  "tools.write":         { owner: "all",    admin: "all",    manager: "all",      developer: "all",      support: "none",     viewer: "none" },
  "ai.chat":             { owner: "all",    admin: "all",    manager: "all",      developer: "all",      support: "all",      viewer: "none" },
  "tickets.investigate": { owner: "all",    admin: "all",    manager: "all",      developer: "all",      support: "all",      viewer: "none" },
  "fixes.propose":       { owner: "all",    admin: "all",    manager: "all",      developer: "all",      support: "none",     viewer: "none" },
  "actions.approve":     { owner: "policy", admin: "policy", manager: "policy",   developer: "policy",   support: "none",     viewer: "none" },
  "reports.view":        { owner: "all",    admin: "all",    manager: "assigned", developer: "assigned", support: "assigned", viewer: "assigned" },
  "credentials.manage":  { owner: "all",    admin: "all",    manager: "none",     developer: "none",     support: "none",     viewer: "none" },
};

export function grantFor(role: OrgRole, permission: Permission): Grant {
  return MATRIX[permission][role];
}

/**
 * Role-level check. Resource access (client/project/environment membership) is checked separately
 * and always applies on top — `all` never means "every project in the organisation".
 * `policy` grants return true here: the approval engine makes the per-action decision.
 */
export function can(
  role: OrgRole | null | undefined,
  permission: Permission,
  options: { assigned?: boolean } = {},
): boolean {
  if (!role) return false;
  const grant = grantFor(role, permission);
  if (grant === "all" || grant === "policy") return true;
  if (grant === "assigned") return options.assigned === true;
  return false;
}

export const isAdminRole = (role: OrgRole | null | undefined) =>
  role === "owner" || role === "admin";
