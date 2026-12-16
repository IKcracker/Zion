import { createHash, randomBytes } from "node:crypto";
import { isAdminRole } from "@zion/auth";
import type { Queryable } from "@zion/database";
import { forbidden, HttpError, ok } from "@zion/http";
import {
  acceptInvitationSchema,
  createInvitationSchema,
  createOrganisationSchema,
  idSchema,
  listAuditQuery,
  updateMemberSchema,
  updateOrganisationSchema,
  updateProfileSchema,
} from "@zion/validators";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { decodeCursor, encodeCursor } from "../lib/cursor";
import { callerOf, found, requireMember, requirePermission } from "../lib/access";
import type { ApiDeps } from "../lib/context";
import { many, one, updateSet } from "../lib/sql";

const ORG_COLUMNS = `o.id, o.name, o.slug, o.logo_url, o.industry, o.company_size, o.country, o.timezone,
  o.currency, o.plan, o.status, o.retention_days, o.created_at, o.updated_at`;

const orgParams = z.object({ id: idSchema });
const memberParams = z.object({ id: idSchema, userId: idSchema });
const invitationParams = z.object({ id: idSchema, invitationId: idSchema });

const hashToken = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");

/** Admin-level roles may only be granted, changed or removed by owners (blueprint §12). */
async function assertCanChangeMember(
  tx: Queryable,
  organisationId: string,
  callerRole: string,
  userId: string,
  newRole?: string,
) {
  if (callerRole === "owner") return;
  const target = await one<{ role: string }>(
    tx,
    "select role from public.organisation_members where organisation_id = $1 and user_id = $2",
    [organisationId, userId],
  );
  const privileged = ["owner", "admin"];
  if (privileged.includes(target?.role ?? "") || privileged.includes(newRole ?? "")) {
    throw new HttpError(403, "FORBIDDEN", "Only owners can change owners or administrators.");
  }
}

export async function organisationRoutes(app: FastifyInstance, { db }: ApiDeps) {
  const scoped = <T>(request: FastifyRequest, fn: (tx: Queryable) => Promise<T>) =>
    db.asUser(callerOf(request), fn);

  // ── Current user ──────────────────────────────────────────────
  app.get("/me", async (request) =>
    ok(
      request,
      await scoped(request, async (tx) => {
        const { userId } = callerOf(request);
        const profile = await one(
          tx,
          "select id, email, full_name, avatar_url, created_at from public.profiles where id = $1",
          [userId],
        );
        const organisations = await many(
          tx,
          `select o.id, o.name, o.slug, o.status, m.role from public.organisations o
           join public.organisation_members m on m.organisation_id = o.id
           where m.user_id = $1 and m.status = 'active' order by o.name`,
          [userId],
        );
        return { profile: found(profile, "Profile"), organisations };
      }),
    ),
  );

  app.patch("/me", async (request) => {
    const input = updateProfileSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, (tx) =>
        one(
          tx,
          "update public.profiles set full_name = $2 where id = $1 returning id, email, full_name, avatar_url",
          [callerOf(request).userId, input.fullName ?? null],
        ),
      ),
    );
  });

  // ── Organisations ─────────────────────────────────────────────
  app.get("/organisations", async (request) =>
    ok(
      request,
      await scoped(request, (tx) =>
        many(
          tx,
          `select ${ORG_COLUMNS}, m.role from public.organisations o
           join public.organisation_members m on m.organisation_id = o.id and m.user_id = $1
           where m.status = 'active' order by o.name`,
          [callerOf(request).userId],
        ),
      ),
    ),
  );

  app.post("/organisations", async (request, reply) => {
    const input = createOrganisationSchema.parse(request.body);
    const organisation = await scoped(request, async (tx) => {
      const { rows } = await tx.query<{ id: string }>(
        "select private.create_organisation($1, $2) as id",
        [input.name, input.slug],
      );
      return one(
        tx,
        `select ${ORG_COLUMNS}, 'owner' as role from public.organisations o where o.id = $1`,
        [rows[0]!.id],
      );
    });
    return reply.code(201).send(ok(request, organisation));
  });

  app.get("/organisations/:id", async (request) => {
    const { id } = orgParams.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const role = await requireMember(tx, id);
        const org = await one(
          tx,
          `select ${ORG_COLUMNS} from public.organisations o where o.id = $1`,
          [id],
        );
        return { ...found(org, "Organisation"), role };
      }),
    );
  });

  app.patch("/organisations/:id", async (request) => {
    const { id } = orgParams.parse(request.params);
    const input = updateOrganisationSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const role = await requireMember(tx, id);
        if (!isAdminRole(role)) requirePermission(role, "members.manage");
        // Retention decides when history is deleted, so only an owner changes it (A-5, D-070).
        if (input.retentionDays !== undefined && role !== "owner") {
          const current = await one<{ retentionDays: number }>(
            tx,
            "select retention_days from public.organisations where id = $1",
            [id],
          );
          if (current?.retentionDays !== input.retentionDays) {
            throw forbidden("Only an owner can change data retention.");
          }
        }
        const { clause, values } = updateSet(
          input,
          [
            "name",
            "logoUrl",
            "industry",
            "companySize",
            "country",
            "timezone",
            "currency",
            "retentionDays",
          ],
          2,
        );
        if (!clause)
          return one(tx, `select ${ORG_COLUMNS} from public.organisations o where o.id = $1`, [id]);
        return one(
          tx,
          `update public.organisations o set ${clause} where o.id = $1 returning ${ORG_COLUMNS}`,
          [id, ...values],
        );
      }),
    );
  });

  // ── Members ───────────────────────────────────────────────────
  app.get("/organisations/:id/members", async (request) => {
    const { id } = orgParams.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, id);
        return many(
          tx,
          `select m.user_id, m.role, m.status, m.created_at, p.email, p.full_name
           from public.organisation_members m join public.profiles p on p.id = m.user_id
           where m.organisation_id = $1 order by p.full_name nulls last, p.email`,
          [id],
        );
      }),
    );
  });

  app.patch("/organisations/:id/members/:userId", async (request) => {
    const { id, userId } = memberParams.parse(request.params);
    const input = updateMemberSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const role = await requireMember(tx, id);
        requirePermission(role, "members.manage");
        await assertCanChangeMember(tx, id, role, userId, input.role);
        const { clause, values } = updateSet(input, ["role", "status"], 3);
        if (!clause) throw new HttpError(400, "VALIDATION_FAILED", "Nothing to update.");
        const row = await one(
          tx,
          `update public.organisation_members set ${clause} where organisation_id = $1 and user_id = $2
           returning user_id, role, status`,
          [id, userId, ...values],
        );
        return found(row, "Member");
      }),
    );
  });

  app.delete("/organisations/:id/members/:userId", async (request, reply) => {
    const { id, userId } = memberParams.parse(request.params);
    await scoped(request, async (tx) => {
      const role = await requireMember(tx, id);
      if (userId !== callerOf(request).userId) {
        requirePermission(role, "members.manage");
        await assertCanChangeMember(tx, id, role, userId);
      }
      const { rows } = await tx.query(
        "delete from public.organisation_members where organisation_id = $1 and user_id = $2 returning user_id",
        [id, userId],
      );
      found(rows[0], "Member");
    });
    return reply.code(204).send();
  });

  // ── Invitations ───────────────────────────────────────────────
  app.get("/organisations/:id/invitations", async (request) => {
    const { id } = orgParams.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        requirePermission(await requireMember(tx, id), "members.manage");
        return many(
          tx,
          `select id, email, role, expires_at, created_at from public.organisation_invitations
           where organisation_id = $1 and accepted_at is null and revoked_at is null and expires_at > now()
           order by created_at desc`,
          [id],
        );
      }),
    );
  });

  /**
   * Returns the invitation token exactly once. Only its hash is stored. Email delivery arrives with
   * the notifications service; until then the inviter shares the link.
   */
  app.post("/organisations/:id/invitations", async (request, reply) => {
    const { id } = orgParams.parse(request.params);
    const input = createInvitationSchema.parse(request.body);
    const token = randomBytes(32).toString("base64url");
    const invitation = await scoped(request, async (tx) => {
      const role = await requireMember(tx, id);
      requirePermission(role, "members.manage");
      if (input.role === "admin" && role !== "owner") {
        throw new HttpError(403, "FORBIDDEN", "Only owners can invite administrators.");
      }
      const existing = await one(
        tx,
        `select 1 from public.organisation_members m join public.profiles p on p.id = m.user_id
         where m.organisation_id = $1 and lower(p.email) = $2`,
        [id, input.email],
      );
      if (existing) throw new HttpError(409, "CONFLICT", "This person is already a member.");
      return one(
        tx,
        `insert into public.organisation_invitations (organisation_id, email, role, token_hash, invited_by)
         values ($1, $2, $3, $4, $5) returning id, email, role, expires_at, created_at`,
        [id, input.email, input.role, hashToken(token), callerOf(request).userId],
      );
    });
    return reply.code(201).send(ok(request, { invitation, token, acceptPath: `/invite/${token}` }));
  });

  app.delete("/organisations/:id/invitations/:invitationId", async (request, reply) => {
    const { id, invitationId } = invitationParams.parse(request.params);
    await scoped(request, async (tx) => {
      requirePermission(await requireMember(tx, id), "members.manage");
      const row = await one(
        tx,
        `update public.organisation_invitations set revoked_at = now()
         where id = $2 and organisation_id = $1 and accepted_at is null and revoked_at is null returning id`,
        [id, invitationId],
      );
      found(row, "Invitation");
    });
    return reply.code(204).send();
  });

  app.post("/invitations/accept", async (request) => {
    const { token } = acceptInvitationSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const { rows } = await tx.query<{ id: string }>(
          "select private.accept_invitation($1) as id",
          [token],
        );
        return one(tx, `select o.id, o.name, o.slug from public.organisations o where o.id = $1`, [
          rows[0]!.id,
        ]);
      }),
    );
  });

  // ── Audit log ─────────────────────────────────────────────────
  app.get("/audit-logs", async (request) => {
    const query = listAuditQuery.parse(request.query);
    return await scoped(request, async (tx) => {
      const role = await requireMember(tx, query.organisationId);
      if (!isAdminRole(role)) throw forbidden();
      const params: unknown[] = [query.organisationId, query.limit + 1];
      let keyset = "";
      if (query.cursor) {
        params.push(...decodeCursor(query.cursor));
        keyset = "and (a.created_at, a.id) < ($3::timestamptz, $4::uuid)";
      }
      const rows = await many<{ id: string; createdAt: Date }>(
        tx,
        `select a.id, a.action, a.target_type, a.target_id, a.project_id, a.metadata, a.request_id,
                a.created_at, a.actor_id, p.email as actor_email, p.full_name as actor_name
         from public.audit_logs a left join public.profiles p on p.id = a.actor_id
         where a.organisation_id = $1 ${keyset}
         order by a.created_at desc, a.id desc limit $2`,
        params,
      );
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      const nextCursor =
        rows.length > query.limit && last ? encodeCursor(last.createdAt, last.id) : null;
      return ok(request, page, { nextCursor });
    });
  });
}
