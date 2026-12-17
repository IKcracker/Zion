import { isAdminRole, type OrgRole } from "@zion/auth";
import type { Queryable } from "@zion/database";
import { forbidden, HttpError, ok } from "@zion/http";
import {
  assignMemberSchema,
  createEnvironmentSchema,
  createProjectSchema,
  idSchema,
  listProjectsQuery,
  organisationScopeQuery,
  updateEnvironmentSchema,
  updateProjectSchema,
} from "@zion/validators";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { callerOf, found, requireMember, requirePermission } from "../lib/access";
import type { ApiDeps } from "../lib/context";
import { archiveClause, many, one, updateSet } from "../lib/sql";

// Dates are selected as text so they never shift across time zones.
const PROJECT_COLUMNS = `p.id, p.organisation_id, p.client_id, p.name, p.code, p.description, p.type,
  p.implementation_scope, p.status, p.health, p.start_date::text as start_date,
  p.target_date::text as target_date, p.manager_id, p.tech_stack, p.ai_instructions, p.business_rules,
  p.default_ai_model_id, p.created_by, p.created_at, p.updated_at, p.archived_at`;
const ENV_COLUMNS = `e.id, e.organisation_id, e.project_id, e.name, e.kind, e.description, e.base_url,
  e.restricted, e.production_writes_enabled, e.created_at, e.updated_at`;

const params = z.object({ id: idSchema });
const memberParams = z.object({ id: idSchema, userId: idSchema });

interface ProjectRow {
  id: string;
  organisationId: string;
  clientId: string;
}

async function isAssigned(tx: Queryable, projectId: string, userId: string) {
  const { rows } = await tx.query(
    "select 1 from public.project_members where project_id = $1 and user_id = $2",
    [projectId, userId],
  );
  return rows.length > 0;
}

async function loadProject(tx: Queryable, id: string) {
  const project = found(
    await one<ProjectRow>(tx, `select ${PROJECT_COLUMNS} from public.projects p where p.id = $1`, [
      id,
    ]),
    "Project",
  );
  return { project, role: await requireMember(tx, project.organisationId) };
}

/** Managing a project: owner/admin/manager with access, or a developer assigned to it. */
async function requireProjectManager(
  tx: Queryable,
  projectId: string,
  role: OrgRole,
  userId: string,
) {
  requirePermission(role, "projects.manage", {
    assigned: role === "developer" && (await isAssigned(tx, projectId, userId)),
  });
}

/** Member/environment administration stays with owner/admin/manager. */
const requireProjectAdmin = (role: OrgRole) => requirePermission(role, "clients.create");

async function loadEnvironment(tx: Queryable, id: string) {
  const env = found(
    await one<{ id: string; organisationId: string; projectId: string; kind: string }>(
      tx,
      `select ${ENV_COLUMNS} from public.project_environments e where e.id = $1`,
      [id],
    ),
    "Environment",
  );
  return { env, role: await requireMember(tx, env.organisationId) };
}

export async function projectRoutes(app: FastifyInstance, { db }: ApiDeps) {
  const scoped = <T>(request: FastifyRequest, fn: (tx: Queryable) => Promise<T>) =>
    db.asUser(callerOf(request), fn);

  // ── Projects ──────────────────────────────────────────────────
  app.get("/projects", async (request) => {
    const query = listProjectsQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, query.organisationId);
        return many(
          tx,
          `select ${PROJECT_COLUMNS}, c.name as client_name from public.projects p
           join public.clients c on c.id = p.client_id
           where p.organisation_id = $1 and ($2::uuid is null or p.client_id = $2)
           order by p.name`,
          [query.organisationId, query.clientId ?? null],
        );
      }),
    );
  });

  app.post("/projects", async (request, reply) => {
    const input = createProjectSchema.parse(request.body);
    const project = await scoped(request, async (tx) => {
      requireProjectAdmin(await requireMember(tx, input.organisationId));
      // The client must be visible to the caller (RLS) and belong to the same organisation.
      found(
        await one(tx, "select 1 from public.clients where id = $1 and organisation_id = $2", [
          input.clientId,
          input.organisationId,
        ]),
        "Client",
      );
      return one(
        tx,
        `insert into public.projects as p (organisation_id, client_id, name, code, description, type,
           implementation_scope, start_date, target_date, manager_id, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning ${PROJECT_COLUMNS}`,
        [
          input.organisationId,
          input.clientId,
          input.name,
          input.code,
          input.description,
          input.type,
          input.implementationScope,
          input.startDate ?? null,
          input.targetDate ?? null,
          input.managerId ?? null,
          callerOf(request).userId,
        ],
      );
    });
    return reply.code(201).send(ok(request, project));
  });

  app.get("/projects/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const { project, role } = await loadProject(tx, id);
        const client = await one(tx, "select id, name, slug from public.clients where id = $1", [
          project.clientId,
        ]);
        const assigned = await isAssigned(tx, id, callerOf(request).userId);
        const canManage =
          ["owner", "admin", "manager"].includes(role) || (role === "developer" && assigned);
        return { ...project, client, viewerRole: role, viewerCanManage: canManage };
      }),
    );
  });

  app.patch("/projects/:id", async (request) => {
    const { id } = params.parse(request.params);
    const input = updateProjectSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const { project, role } = await loadProject(tx, id);
        await requireProjectManager(tx, id, role, callerOf(request).userId);
        if (input.defaultAiModelId) {
          const model = await one(
            tx,
            "select id from public.ai_models where id = $1 and organisation_id = $2 and enabled",
            [input.defaultAiModelId, project.organisationId],
          );
          if (!model) throw new HttpError(400, "BAD_REQUEST", "Choose an enabled AI model.");
        }
        const { clause, values } = updateSet(
          input,
          [
            "name",
            "code",
            "description",
            "type",
            "implementationScope",
            "startDate",
            "targetDate",
            "managerId",
            "status",
            "health",
            "techStack",
            "aiInstructions",
            "businessRules",
            "defaultAiModelId",
          ],
          2,
        );
        if (!clause) return project;
        const archived = archiveClause(input.status);
        return one(
          tx,
          `update public.projects p set ${clause}${archived} where p.id = $1 returning ${PROJECT_COLUMNS}`,
          [id, ...values],
        );
      }),
    );
  });

  // ── Project members ───────────────────────────────────────────
  app.get("/projects/:id/members", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await loadProject(tx, id);
        return many(
          tx,
          `select pm.user_id, pm.created_at, p.email, p.full_name, m.role
           from public.project_members pm
           join public.profiles p on p.id = pm.user_id
           join public.organisation_members m on m.organisation_id = pm.organisation_id and m.user_id = pm.user_id
           where pm.project_id = $1 order by p.full_name nulls last, p.email`,
          [id],
        );
      }),
    );
  });

  app.post("/projects/:id/members", async (request, reply) => {
    const { id } = params.parse(request.params);
    const { userId } = assignMemberSchema.parse(request.body);
    const member = await scoped(request, async (tx) => {
      const { project, role } = await loadProject(tx, id);
      requireProjectAdmin(role);
      return one(
        tx,
        `insert into public.project_members (organisation_id, project_id, user_id, created_by)
         values ($1, $2, $3, $4) returning user_id, created_at`,
        [project.organisationId, id, userId, callerOf(request).userId],
      );
    });
    return reply.code(201).send(ok(request, member));
  });

  app.delete("/projects/:id/members/:userId", async (request, reply) => {
    const { id, userId } = memberParams.parse(request.params);
    await scoped(request, async (tx) => {
      requireProjectAdmin((await loadProject(tx, id)).role);
      const { rows } = await tx.query(
        "delete from public.project_members where project_id = $1 and user_id = $2 returning user_id",
        [id, userId],
      );
      found(rows[0], "Project member");
    });
    return reply.code(204).send();
  });

  // ── Environments ──────────────────────────────────────────────
  // Every environment the caller can see in the organisation, for the header's scope switcher.
  // RLS applies the same rules as the per-project list: hidden projects and restricted
  // environments the caller is not a member of are left out.
  app.get("/environments", async (request) => {
    const query = organisationScopeQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, query.organisationId);
        return many(
          tx,
          `select ${ENV_COLUMNS} from public.project_environments e where e.organisation_id = $1
           order by e.project_id, array_position(array['development','testing','uat','production','sandbox']::public.environment_kind[], e.kind), e.name`,
          [query.organisationId],
        );
      }),
    );
  });

  app.get("/projects/:id/environments", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await loadProject(tx, id);
        // RLS hides restricted environments the caller is not a member of.
        return many(
          tx,
          `select ${ENV_COLUMNS} from public.project_environments e where e.project_id = $1
           order by array_position(array['development','testing','uat','production','sandbox']::public.environment_kind[], e.kind), e.name`,
          [id],
        );
      }),
    );
  });

  app.post("/projects/:id/environments", async (request, reply) => {
    const { id } = params.parse(request.params);
    const input = createEnvironmentSchema.parse(request.body);
    const env = await scoped(request, async (tx) => {
      const { project, role } = await loadProject(tx, id);
      requireProjectAdmin(role);
      const restricted = input.kind === "production" ? true : input.restricted;
      if (restricted && !isAdminRole(role))
        throw forbidden("Only owners and admins can create restricted environments.");
      return one(
        tx,
        `insert into public.project_environments as e (organisation_id, project_id, name, kind, description, base_url, restricted)
         values ($1, $2, $3, $4, $5, $6, $7) returning ${ENV_COLUMNS}`,
        [
          project.organisationId,
          id,
          input.name,
          input.kind,
          input.description,
          input.baseUrl ?? null,
          restricted,
        ],
      );
    });
    return reply.code(201).send(ok(request, env));
  });

  app.get("/environments/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(request, await scoped(request, async (tx) => (await loadEnvironment(tx, id)).env));
  });

  app.patch("/environments/:id", async (request) => {
    const { id } = params.parse(request.params);
    const input = updateEnvironmentSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const { env, role } = await loadEnvironment(tx, id);
        requireProjectAdmin(role);
        if (
          (input.restricted !== undefined || input.productionWritesEnabled !== undefined) &&
          !isAdminRole(role)
        ) {
          throw forbidden("Only owners and admins can change environment protection.");
        }
        const { clause, values } = updateSet(
          input,
          ["name", "description", "baseUrl", "restricted", "productionWritesEnabled"],
          2,
        );
        if (!clause) return env;
        return one(
          tx,
          `update public.project_environments e set ${clause} where e.id = $1 returning ${ENV_COLUMNS}`,
          [id, ...values],
        );
      }),
    );
  });

  app.delete("/environments/:id", async (request, reply) => {
    const { id } = params.parse(request.params);
    await scoped(request, async (tx) => {
      const { env, role } = await loadEnvironment(tx, id);
      if (!isAdminRole(role) || env.kind === "production") {
        throw forbidden("Only owners and admins can delete non-production environments.");
      }
      await tx.query("delete from public.project_environments where id = $1", [id]);
    });
    return reply.code(204).send();
  });

  // ── Environment members (access to restricted environments) ──
  app.get("/environments/:id/members", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await loadEnvironment(tx, id);
        return many(
          tx,
          `select em.user_id, em.created_at, p.email, p.full_name from public.environment_members em
           join public.profiles p on p.id = em.user_id where em.environment_id = $1
           order by p.full_name nulls last, p.email`,
          [id],
        );
      }),
    );
  });

  app.post("/environments/:id/members", async (request, reply) => {
    const { id } = params.parse(request.params);
    const { userId } = assignMemberSchema.parse(request.body);
    const member = await scoped(request, async (tx) => {
      const { env, role } = await loadEnvironment(tx, id);
      requireProjectAdmin(role);
      return one(
        tx,
        `insert into public.environment_members (organisation_id, environment_id, user_id, created_by)
         values ($1, $2, $3, $4) returning user_id, created_at`,
        [env.organisationId, id, userId, callerOf(request).userId],
      );
    });
    return reply.code(201).send(ok(request, member));
  });

  app.delete("/environments/:id/members/:userId", async (request, reply) => {
    const { id, userId } = memberParams.parse(request.params);
    await scoped(request, async (tx) => {
      requireProjectAdmin((await loadEnvironment(tx, id)).role);
      const { rows } = await tx.query(
        "delete from public.environment_members where environment_id = $1 and user_id = $2 returning user_id",
        [id, userId],
      );
      found(rows[0], "Environment member");
    });
    return reply.code(204).send();
  });
}
