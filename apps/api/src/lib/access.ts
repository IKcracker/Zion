import { can, type OrgRole, type Permission } from "@zion/auth";
import type { CallerContext, Queryable } from "@zion/database";
import { forbidden, notFound, unauthenticated } from "@zion/http";
import type { FastifyRequest } from "fastify";

declare module "fastify" {
  interface FastifyRequest {
    caller?: CallerContext;
  }
}

/** The verified caller. Set by the authentication hook; never derived from request input. */
export function callerOf(request: FastifyRequest): CallerContext {
  if (!request.caller) throw unauthenticated();
  return request.caller;
}

/** Caller's active role in an organisation, resolved from the database (RLS-independent). */
export async function memberRole(tx: Queryable, organisationId: string): Promise<OrgRole | null> {
  const { rows } = await tx.query<{ role: OrgRole | null }>(
    "select private.member_role($1) as role",
    [organisationId],
  );
  return rows[0]?.role ?? null;
}

/**
 * Requires active membership. Non-members get 404 rather than 403, so the existence of other
 * tenants' organisations is never revealed.
 */
export async function requireMember(tx: Queryable, organisationId: string): Promise<OrgRole> {
  const role = await memberRole(tx, organisationId);
  if (!role) throw notFound("Organisation not found.");
  return role;
}

export function requirePermission(
  role: OrgRole,
  permission: Permission,
  options: { assigned?: boolean } = {},
): void {
  if (!can(role, permission, options)) throw forbidden();
}

/** Resource lookups go through RLS: invisible rows and missing rows are both 404. */
export function found<T>(row: T | undefined, what: string): T {
  if (!row) throw notFound(`${what} not found.`);
  return row;
}
