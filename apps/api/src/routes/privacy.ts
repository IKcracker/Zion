import { BillingError, cancelSubscription, DELETION_GRACE_DAYS } from "@zion/billing";
import type { PrivilegedDatabase, Queryable } from "@zion/database";
import { forbidden, HttpError, notFound, ok } from "@zion/http";
import { AccountDeletionError, deleteAccount } from "@zion/operations";
import {
  dataExportSchema,
  deleteAccountSchema,
  feedbackSchema,
  idSchema,
  listExportsQuery,
} from "@zion/validators";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import { callerOf, found, requireMember } from "../lib/access";
import type { ApiDeps } from "../lib/context";
import { many, one } from "../lib/sql";
import { billingError } from "./billing";

/**
 * Privacy and onboarding (ZION-108, ZION-110, ZION-113): data exports, organisation and account
 * deletion, feedback, feature flags and the getting-started checklist.
 */
const params = z.object({ id: idSchema });
const EXPORT_COLUMNS =
  "id, scope, organisation_id, status, size_bytes, sha256, error, expires_at, created_at, completed_at";

export async function privacyRoutes(app: FastifyInstance, deps: ApiDeps) {
  const scoped = <T>(request: FastifyRequest, fn: (tx: Queryable) => Promise<T>) =>
    deps.db.asUser(callerOf(request), fn);
  const privileged = (): PrivilegedDatabase => {
    if (!deps.privileged) {
      throw new HttpError(503, "SERVICE_UNAVAILABLE", "The database is not configured.", {
        retryable: true,
      });
    }
    return deps.privileged;
  };
  const requireOwner = async (tx: Queryable, organisationId: string) => {
    if ((await requireMember(tx, organisationId)) !== "owner") {
      throw forbidden("Only an owner can do this.");
    }
  };

  // ── Data exports ──────────────────────────────────────────────
  app.get("/data-exports", async (request) => {
    const query = listExportsQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        if (query.scope === "organisation") {
          if (!query.organisationId)
            throw new HttpError(400, "BAD_REQUEST", "organisationId is required.");
          await requireOwner(tx, query.organisationId);
          return many(
            tx,
            `select ${EXPORT_COLUMNS} from public.data_exports
             where scope = 'organisation' and organisation_id = $1 order by created_at desc limit 20`,
            [query.organisationId],
          );
        }
        return many(
          tx,
          `select ${EXPORT_COLUMNS} from public.data_exports
           where scope = 'account' and requested_by = auth.uid() order by created_at desc limit 20`,
        );
      }),
    );
  });

  app.post("/data-exports", async (request, reply) => {
    const input = dataExportSchema.parse(request.body);
    const created = await scoped(request, async (tx) => {
      if (input.scope === "organisation") await requireOwner(tx, input.organisationId);
      return one<{ id: string }>(
        tx,
        `insert into public.data_exports (scope, organisation_id, requested_by) values ($1, $2, auth.uid())
         returning ${EXPORT_COLUMNS}`,
        [input.scope, input.scope === "organisation" ? input.organisationId : null],
      );
    });
    // A queue outage must not lose the request: the hourly maintenance tick builds exports whose
    // job never ran.
    const queued = await deps.operations
      .enqueue({ name: "data.export", id: created!.id })
      .catch((error: unknown) => {
        request.log.warn({ err: (error as Error).message }, "data export not queued");
        return false;
      });
    return reply.code(202).send(ok(request, { ...created, queued }));
  });

  app.get("/data-exports/:id/download", async (request, reply) => {
    const { id } = params.parse(request.params);
    const file = await scoped(request, async (tx) => {
      const { rows } = await tx.query<{ content: Uint8Array | null }>(
        "select private.export_file($1) as content",
        [id],
      );
      return rows[0]?.content ?? null;
    });
    if (!file) throw notFound("Export not found or no longer available.");
    return reply
      .header("content-type", "application/gzip")
      .header("content-disposition", `attachment; filename="zion-export-${id}.json.gz"`)
      .header("cache-control", "no-store")
      .send(Buffer.from(file));
  });

  // ── Organisation deletion ─────────────────────────────────────
  app.post("/organisations/:id/deletion", async (request) => {
    const { id } = params.parse(request.params);
    const { confirmSlug } = z.object({ confirmSlug: z.string().max(60) }).parse(request.body);
    const org = await scoped(request, async (tx) => {
      await requireOwner(tx, id);
      return found(
        await one<{ slug: string }>(tx, "select slug from public.organisations where id = $1", [
          id,
        ]),
        "Organisation",
      );
    });
    if (confirmSlug !== org.slug) {
      throw new HttpError(400, "BAD_REQUEST", "Type the organisation's slug to confirm.");
    }
    // Stop billing first, so a scheduled deletion never renews a paid plan.
    try {
      await cancelSubscription({ privileged: privileged(), providers: deps.billing.providers }, id);
    } catch (error) {
      if (!(error instanceof BillingError && error.kind === "invalid")) throw billingError(error);
    }
    return ok(
      request,
      await scoped(request, (tx) =>
        one(tx, "select private.request_organisation_deletion($1, $2) as scheduled_for", [
          id,
          DELETION_GRACE_DAYS,
        ]),
      ),
    );
  });

  app.delete("/organisations/:id/deletion", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireOwner(tx, id);
        await tx.query("select private.cancel_organisation_deletion($1)", [id]);
        return { id, cancelled: true };
      }),
    );
  });

  // ── Account deletion ──────────────────────────────────────────
  app.delete("/me", async (request) => {
    const { confirmEmail } = deleteAccountSchema.parse(request.body);
    const caller = callerOf(request);
    const profile = await scoped(request, (tx) =>
      one<{ email: string }>(tx, "select email from public.profiles where id = auth.uid()"),
    );
    if (!profile || profile.email.toLowerCase() !== confirmEmail.toLowerCase()) {
      throw new HttpError(400, "BAD_REQUEST", "Type your email address to confirm.");
    }
    try {
      await deleteAccount(privileged(), caller.userId);
    } catch (error) {
      if (error instanceof AccountDeletionError)
        throw new HttpError(409, "CONFLICT", error.message);
      throw error;
    }
    return ok(request, { deleted: true });
  });

  // ── Feedback, flags and onboarding ────────────────────────────
  app.post("/feedback", async (request, reply) => {
    const input = feedbackSchema.parse(request.body);
    const created = await scoped(request, async (tx) => {
      if (input.organisationId) await requireMember(tx, input.organisationId);
      return one(
        tx,
        `insert into public.feedback (organisation_id, user_id, kind, message, page, rating)
         values ($1, auth.uid(), $2, $3, $4, $5) returning id, kind, created_at`,
        [
          input.organisationId ?? null,
          input.kind,
          input.message,
          input.page ?? null,
          input.rating ?? null,
        ],
      );
    });
    return reply.code(201).send(ok(request, created));
  });

  app.get("/organisations/:id/features", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, id);
        const rows = await many<{ key: string; enabled: boolean }>(
          tx,
          "select key, private.feature_enabled(key, $1) as enabled from public.feature_flags order by key",
          [id],
        );
        return Object.fromEntries(rows.map((r) => [r.key, r.enabled]));
      }),
    );
  });

  // Counts only (no rows), so every member sees the organisation's setup progress.
  app.get("/organisations/:id/onboarding", async (request) => {
    const { id } = params.parse(request.params);
    await scoped(request, (tx) => requireMember(tx, id));
    const counts = (
      await privileged().query<Record<string, number>>(
        `select
           (select count(*)::int from public.clients where organisation_id = $1) as clients,
           (select count(*)::int from public.projects where organisation_id = $1) as projects,
           (select count(*)::int from public.ai_providers where organisation_id = $1 and status = 'active') as providers,
           (select count(*)::int from public.mcp_connections where organisation_id = $1) as connections,
           (select count(*)::int from public.mcp_connections where organisation_id = $1 and last_checked_at is not null) as tested,
           (select count(*)::int from public.knowledge_documents where organisation_id = $1) as documents,
           (select count(*)::int from public.ai_conversations where organisation_id = $1) as conversations,
           (select count(*)::int from public.organisation_members where organisation_id = $1 and status = 'active') as members`,
        [id],
      )
    ).rows[0]!;
    const steps = [
      { key: "client", title: "Create a client", done: counts.clients! > 0, href: "clients" },
      { key: "project", title: "Create a project", done: counts.projects! > 0, href: "projects" },
      {
        key: "provider",
        title: "Connect an AI provider",
        done: counts.providers! > 0,
        href: "ai/settings",
      },
      { key: "mcp", title: "Register an MCP server", done: counts.connections! > 0, href: "mcp" },
      { key: "test", title: "Test the MCP connection", done: counts.tested! > 0, href: "mcp" },
      {
        key: "knowledge",
        title: "Add project documentation",
        done: counts.documents! > 0,
        href: "knowledge",
      },
      {
        key: "chat",
        title: "Ask a question in the AI workspace",
        done: counts.conversations! > 0,
        href: "ai",
      },
      { key: "team", title: "Invite a teammate", done: counts.members! > 1, href: "team" },
    ];
    return ok(request, {
      steps,
      completed: steps.filter((s) => s.done).length,
      total: steps.length,
    });
  });
}
