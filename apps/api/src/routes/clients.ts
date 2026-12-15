import type { Queryable } from "@zion/database";
import { HttpError, ok } from "@zion/http";
import {
  assignMemberSchema,
  createClientSchema,
  idSchema,
  organisationScopeQuery,
  slugify,
  updateClientSchema,
} from "@zion/validators";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { callerOf, found, requireMember, requirePermission } from "../lib/access";
import type { ApiDeps } from "../lib/context";
import { archiveClause, many, one, updateSet } from "../lib/sql";

export const CLIENT_COLUMNS = `c.id, c.organisation_id, c.name, c.slug, c.description, c.industry, c.website,
  c.primary_contact, c.contact_email, c.account_manager_id, c.status, c.created_by, c.created_at,
  c.updated_at, c.archived_at`;

const params = z.object({ id: idSchema });
const memberParams = z.object({ id: idSchema, userId: idSchema });

/** Loads a client through RLS (404 when missing or not accessible) plus the caller's org role. */
async function loadClient(tx: Queryable, id: string) {
  const client = found(
    await one<{ id: string; organisationId: string }>(
      tx,
      `select ${CLIENT_COLUMNS} from public.clients c where c.id = $1`,
      [id],
    ),
    "Client",
  );
  const role = await requireMember(tx, client.organisationId);
  return { client, role };
}

export async function clientRoutes(app: FastifyInstance, { db }: ApiDeps) {
  const scoped = <T>(request: FastifyRequest, fn: (tx: Queryable) => Promise<T>) =>
    db.asUser(callerOf(request), fn);

  app.get("/clients", async (request) => {
    const { organisationId } = organisationScopeQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, organisationId);
        return many(
          tx,
          `select ${CLIENT_COLUMNS},
             (select count(*)::int from public.projects p where p.client_id = c.id) as project_count
           from public.clients c where c.organisation_id = $1 order by c.name`,
          [organisationId],
        );
      }),
    );
  });

  app.post("/clients", async (request, reply) => {
    const input = createClientSchema.parse(request.body);
    const slug = input.slug ?? slugify(input.name, 63);
    if (!slug) throw new HttpError(400, "VALIDATION_FAILED", "Provide a slug for this client.");
    const client = await scoped(request, async (tx) => {
      requirePermission(await requireMember(tx, input.organisationId), "clients.create");
      return one(
        tx,
        `insert into public.clients as c (organisation_id, name, slug, description, industry, website,
           primary_contact, contact_email, account_manager_id, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning ${CLIENT_COLUMNS}`,
        [
          input.organisationId,
          input.name,
          slug,
          input.description,
          input.industry,
          input.website ?? null,
          input.primaryContact ?? null,
          input.contactEmail ?? null,
          input.accountManagerId ?? null,
          callerOf(request).userId,
        ],
      );
    });
    return reply.code(201).send(ok(request, client));
  });

  app.get("/clients/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const { client, role } = await loadClient(tx, id);
        return { ...client, viewerRole: role };
      }),
    );
  });

  app.patch("/clients/:id", async (request) => {
    const { id } = params.parse(request.params);
    const input = updateClientSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const { client, role } = await loadClient(tx, id);
        requirePermission(role, "clients.create");
        const { clause, values } = updateSet(
          input,
          [
            "name",
            "slug",
            "description",
            "industry",
            "website",
            "primaryContact",
            "contactEmail",
            "accountManagerId",
            "status",
          ],
          2,
        );
        if (!clause) return client;
        const archived = archiveClause(input.status);
        return one(
          tx,
          `update public.clients c set ${clause}${archived} where c.id = $1 returning ${CLIENT_COLUMNS}`,
          [id, ...values],
        );
      }),
    );
  });

  // ── Client members (access to the client and all its projects) ──
  app.get("/clients/:id/members", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await loadClient(tx, id);
        return many(
          tx,
          `select cm.user_id, cm.created_at, p.email, p.full_name, m.role
           from public.client_members cm
           join public.profiles p on p.id = cm.user_id
           join public.organisation_members m on m.organisation_id = cm.organisation_id and m.user_id = cm.user_id
           where cm.client_id = $1 order by p.full_name nulls last, p.email`,
          [id],
        );
      }),
    );
  });

  app.post("/clients/:id/members", async (request, reply) => {
    const { id } = params.parse(request.params);
    const { userId } = assignMemberSchema.parse(request.body);
    const member = await scoped(request, async (tx) => {
      const { client, role } = await loadClient(tx, id);
      requirePermission(role, "clients.create");
      return one(
        tx,
        `insert into public.client_members (organisation_id, client_id, user_id, created_by)
         values ($1, $2, $3, $4) returning user_id, created_at`,
        [client.organisationId, id, userId, callerOf(request).userId],
      );
    });
    return reply.code(201).send(ok(request, member));
  });

  app.delete("/clients/:id/members/:userId", async (request, reply) => {
    const { id, userId } = memberParams.parse(request.params);
    await scoped(request, async (tx) => {
      const { role } = await loadClient(tx, id);
      requirePermission(role, "clients.create");
      const { rows } = await tx.query(
        "delete from public.client_members where client_id = $1 and user_id = $2 returning user_id",
        [id, userId],
      );
      found(rows[0], "Client member");
    });
    return reply.code(204).send();
  });
}
