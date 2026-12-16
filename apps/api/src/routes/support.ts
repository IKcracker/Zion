import { randomBytes } from "node:crypto";

import { can, isAdminRole, type OrgRole } from "@zion/auth";
import type { Queryable } from "@zion/database";
import { forbidden, HttpError, ok } from "@zion/http";
import {
  GitHubClient,
  githubConfigSchema,
  githubCredentialSchema,
  IntegrationError,
  integrationContext,
  ZohoDeskClient,
  zohoConfigSchema,
  zohoCredentialSchema,
} from "@zion/integrations";
import { composeResolutionArticle, investigationResultSchema } from "@zion/support";
import {
  createDebugInvestigationSchema,
  createDraftSchema,
  createIntegrationSchema,
  createTicketSchema,
  decisionNoteSchema,
  evidenceNoteSchema,
  integrationCredentialSchema,
  integrationRoutesSchema,
  listTicketsQuery,
  organisationScopeQuery,
  startInvestigationSchema,
  ticketCommentSchema,
  updateArticleSchema,
  updateDraftSchema,
  updateIntegrationSchema,
  updateProposalSchema,
  updateTicketSchema,
} from "@zion/validators";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import { callerOf, found, requireMember } from "../lib/access";
import type { ApiDeps, SupportJob } from "../lib/context";
import { many, one, updateSet } from "../lib/sql";
import { addVersion } from "./knowledge";

/**
 * Support and debugging routes (ZION-069 … ZION-083). Everything runs as the user under RLS;
 * database guards enforce the approval rules (D-046, D-047) and these checks turn refusals into
 * clear messages. Investigations, classification, delivery and pull requests run in the worker.
 */
const params = z.object({ id: z.uuid() });

const TICKET_COLUMNS = `t.id, t.organisation_id, t.number, t.client_id, cl.name as client_name, t.project_id,
  p.name as project_name, p.code as project_code, t.environment_id, e.name as environment_name,
  t.source, t.integration_id, i.name as integration_name, i.kind as integration_kind, t.external_id,
  t.external_number, t.external_url, t.subject, t.description, t.category, t.priority, t.status,
  t.assigned_to, ap.full_name as assignee_name, ap.email as assignee_email, t.reporter_name, t.reporter_email,
  t.source_fields, t.reported_at, t.resolved_at, t.ai_summary, t.ai_category, t.ai_priority, t.affected_systems,
  t.missing_information, t.classified_at, t.created_at, t.updated_at`;
const TICKET_FROM = `from public.support_tickets t
  left join public.clients cl on cl.id = t.client_id
  left join public.projects p on p.id = t.project_id
  left join public.project_environments e on e.id = t.environment_id
  left join public.integrations i on i.id = t.integration_id
  left join public.profiles ap on ap.id = t.assigned_to`;

const INVESTIGATION_COLUMNS = `v.id, v.organisation_id, v.project_id, p.name as project_name, v.environment_id,
  e.name as environment_name, v.ticket_id, t.number as ticket_number, v.kind, v.title, v.trigger_type, v.status,
  v.requested_by, rp.full_name as requested_by_name, v.summary, v.error_message, v.model_rounds,
  v.input_tokens, v.output_tokens, v.cost_usd::float8 as cost_usd, v.created_at, v.started_at, v.finished_at,
  m.display_name as model_name`;
const INVESTIGATION_FROM = `from public.investigations v
  join public.projects p on p.id = v.project_id
  left join public.project_environments e on e.id = v.environment_id
  left join public.support_tickets t on t.id = v.ticket_id
  left join public.profiles rp on rp.id = v.requested_by
  left join public.ai_models m on m.id = v.model_id`;

const DRAFT_COLUMNS = `d.id, d.organisation_id, d.project_id, d.ticket_id, d.investigation_id, d.body, d.version,
  d.author_kind, d.created_by, d.updated_by, d.delivery, d.status, d.submitted_by, sp.full_name as submitted_by_name,
  d.submitted_at, d.decided_by, dp.full_name as decided_by_name, d.decided_at, d.decision_note, d.sent_at,
  d.external_id, d.error_message, d.created_at, d.updated_at`;
const DRAFT_FROM = `from public.response_drafts d
  left join public.profiles sp on sp.id = d.submitted_by
  left join public.profiles dp on dp.id = d.decided_by`;

const PROPOSAL_COLUMNS = `c.id, c.organisation_id, c.project_id, c.investigation_id, c.ticket_id, c.ordinal, c.file_path,
  c.original_code, c.proposed_code, c.explanation, c.status, c.reviewed_by, rv.full_name as reviewed_by_name,
  c.reviewed_at, c.review_note, c.branch, c.pull_request_url, c.pull_request_number, c.error_message,
  c.created_at, c.updated_at`;
const PROPOSAL_FROM = `from public.code_change_proposals c left join public.profiles rv on rv.id = c.reviewed_by`;

const INTEGRATION_COLUMNS = `i.id, i.organisation_id, i.kind, i.name, i.status, i.client_id, cl.name as client_name,
  i.project_id, p.name as project_name, i.config, i.auto_investigate, i.run_as, ru.full_name as run_as_name,
  i.has_credential, i.has_webhook_secret, i.last_event_at, i.last_error, i.created_at, i.updated_at,
  coalesce((select json_agg(json_build_object('id', r.id, 'matchField', r.match_field, 'matchValue', r.match_value,
    'projectId', r.project_id, 'projectName', rp.name, 'environmentId', r.environment_id) order by r.position)
    from public.integration_routes r join public.projects rp on rp.id = r.project_id
    where r.integration_id = i.id), '[]') as routes`;
const INTEGRATION_FROM = `from public.integrations i
  left join public.clients cl on cl.id = i.client_id
  left join public.projects p on p.id = i.project_id
  left join public.profiles ru on ru.id = i.run_as`;

interface TicketRow {
  id: string;
  organisationId: string;
  number: number;
  projectId: string | null;
  environmentId: string | null;
  subject: string;
  description: string;
  status: string;
  integrationKind: string | null;
  source: string;
  aiCategory: string | null;
  aiPriority: string | null;
}

export async function supportRoutes(app: FastifyInstance, deps: ApiDeps) {
  const { db, ai } = deps;
  const scoped = <T>(request: FastifyRequest, fn: (tx: Queryable) => Promise<T>) =>
    db.asUser(callerOf(request), fn);
  /** Queued after commit; the worker claims by status, so a duplicate job does nothing. */
  const enqueue = async (job: SupportJob) => {
    try {
      return await deps.support.enqueue(job);
    } catch (error) {
      app.log.warn({ job: job.name, err: (error as Error).message }, "support job not queued");
      return false;
    }
  };

  const loadTicket = async (tx: Queryable, id: string) =>
    found(
      await one<TicketRow>(tx, `select ${TICKET_COLUMNS} ${TICKET_FROM} where t.id = $1`, [id]),
      "Ticket",
    );

  const canInvestigate = async (tx: Queryable, projectId: string) =>
    (await one<{ ok: boolean }>(tx, "select private.can_investigate($1) as ok", [projectId]))
      ?.ok === true;

  /** The person's model choice must be an enabled model of the organisation (or none). */
  const checkModel = async (
    tx: Queryable,
    organisationId: string,
    modelId: string | null | undefined,
  ) => {
    if (!modelId) return null;
    found(
      await one(
        tx,
        "select id from public.ai_models where id = $1 and organisation_id = $2 and enabled",
        [modelId, organisationId],
      ),
      "Model",
    );
    return modelId;
  };

  const queueInvestigation = async (
    tx: Queryable,
    input: {
      organisationId: string;
      projectId: string;
      environmentId: string | null;
      ticketId: string | null;
      title: string;
      inputs: Record<string, unknown>;
      modelId: string | null;
      userId: string;
    },
  ) => {
    const running = input.ticketId
      ? await one(
          tx,
          "select id from public.investigations where ticket_id = $1 and status in ('queued', 'running')",
          [input.ticketId],
        )
      : undefined;
    if (running)
      throw new HttpError(409, "CONFLICT", "An investigation of this ticket is already running.");
    const created = await one<{ id: string }>(
      tx,
      `insert into public.investigations (organisation_id, project_id, environment_id, ticket_id, kind, title,
         inputs, requested_by, model_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
      [
        input.organisationId,
        input.projectId,
        input.environmentId,
        input.ticketId,
        input.ticketId ? "ticket" : "debug",
        input.title.slice(0, 300),
        JSON.stringify(input.inputs),
        input.userId,
        input.modelId,
      ],
    );
    return created!.id;
  };

  // ───────────── Tickets (ZION-069, ZION-072, ZION-073) ─────────────

  app.get("/tickets", async (request) => {
    const query = listTicketsQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const role = await requireMember(tx, query.organisationId);
        const tickets = await many(
          tx,
          `select ${TICKET_COLUMNS},
             (select count(*) from public.response_drafts d where d.ticket_id = t.id and d.status = 'pending_approval')::int
               as pending_replies
           ${TICKET_FROM}
           where t.organisation_id = $1 and ($2::uuid is null or t.project_id = $2)
             and ($3::text is null or t.status::text = $3)
             and ($4::boolean is null or (t.project_id is null) = $4)
           order by (t.status in ('resolved', 'closed')), t.created_at desc limit 200`,
          [
            query.organisationId,
            query.projectId ?? null,
            query.status ?? null,
            query.triage ? query.triage === "true" : null,
          ],
        );
        return { tickets, canTriage: ["owner", "admin", "manager"].includes(role) };
      }),
    );
  });

  app.post("/projects/:id/tickets", async (request, reply) => {
    const { id } = params.parse(request.params);
    const input = createTicketSchema.parse(request.body);
    const caller = callerOf(request);
    const created = await scoped(request, async (tx) => {
      const project = found(
        await one<{ organisationId: string }>(
          tx,
          "select organisation_id from public.projects where id = $1",
          [id],
        ),
        "Project",
      );
      await requireMember(tx, project.organisationId);
      if (!(await canInvestigate(tx, id)))
        throw forbidden("Your role cannot create tickets in this project.");
      const ticket = (await one<{ id: string; number: number }>(
        tx,
        `insert into public.support_tickets (organisation_id, project_id, environment_id, subject, description,
           category, priority, reporter_name, reporter_email, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id, number`,
        [
          project.organisationId,
          id,
          input.environmentId ?? null,
          input.subject,
          input.description,
          input.category,
          input.priority,
          input.reporterName ?? null,
          input.reporterEmail ?? null,
          caller.userId,
        ],
      ))!;
      const investigationId = input.investigate
        ? await queueInvestigation(tx, {
            organisationId: project.organisationId,
            projectId: id,
            environmentId: input.environmentId ?? null,
            ticketId: ticket.id,
            title: input.subject,
            inputs: {},
            modelId: null,
            userId: caller.userId,
          })
        : null;
      return { ...ticket, investigationId };
    });
    await enqueue({ name: "ticket.classify", id: created.id, actorId: caller.userId });
    if (created.investigationId)
      await enqueue({ name: "investigation.run", id: created.investigationId });
    return reply.code(201).send(ok(request, created));
  });

  app.get("/tickets/:id", async (request) => {
    const { id } = params.parse(request.params);
    const caller = callerOf(request);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const ticket = await loadTicket(tx, id);
        const role = await requireMember(tx, ticket.organisationId);
        const investigate = ticket.projectId ? await canInvestigate(tx, ticket.projectId) : false;
        const approve = ticket.projectId
          ? (
              await one<{ ok: boolean }>(tx, "select private.can_approve_response($1) as ok", [
                ticket.projectId,
              ])
            )?.ok === true
          : false;
        const [comments, history, investigations, drafts, articles] = await Promise.all([
          many(
            tx,
            `select c.id, c.kind, c.body, c.author_id, ap.full_name as author_name, c.external_id, c.created_at
             from public.ticket_comments c left join public.profiles ap on ap.id = c.author_id
             where c.ticket_id = $1 order by c.created_at`,
            [id],
          ),
          many(
            tx,
            `select h.from_status, h.to_status, h.changed_by, cp.full_name as changed_by_name, h.created_at
             from public.ticket_status_history h left join public.profiles cp on cp.id = h.changed_by
             where h.ticket_id = $1 order by h.created_at`,
            [id],
          ),
          many(
            tx,
            `select ${INVESTIGATION_COLUMNS} ${INVESTIGATION_FROM} where v.ticket_id = $1 order by v.created_at desc`,
            [id],
          ),
          many(
            tx,
            `select ${DRAFT_COLUMNS} ${DRAFT_FROM} where d.ticket_id = $1 order by d.created_at desc`,
            [id],
          ),
          many(
            tx,
            `select id, title, body, status, knowledge_document_id, published_at, created_at from public.resolution_articles
             where ticket_id = $1 order by created_at desc`,
            [id],
          ),
        ]);
        return {
          ticket,
          comments,
          history,
          investigations,
          drafts: drafts.map((d) => decorateDraft(d, caller.userId, approve)),
          articles,
          permissions: {
            work:
              investigate || (!ticket.projectId && ["owner", "admin", "manager"].includes(role)),
            investigate,
            approve,
            triage: ["owner", "admin", "manager"].includes(role),
          },
        };
      }),
    );
  });

  app.patch("/tickets/:id", async (request) => {
    const { id } = params.parse(request.params);
    const input = updateTicketSchema.parse(request.body);
    const caller = callerOf(request);
    const result = await scoped(request, async (tx) => {
      const before = await loadTicket(tx, id);
      // A ticket is assigned only to an active member of its own workspace (A-8, D-070).
      if (input.assignedTo) {
        const member = await one(
          tx,
          "select 1 from public.organisation_members where organisation_id = $1 and user_id = $2 and status = 'active'",
          [before.organisationId, input.assignedTo],
        );
        if (!member)
          throw new HttpError(
            400,
            "BAD_REQUEST",
            "The assignee is not a member of this workspace.",
          );
      }
      const moving = input.projectId !== undefined && input.projectId !== before.projectId;
      // An environment belongs to one project; moving the ticket clears it unless a new one is given.
      const patch =
        moving && input.environmentId === undefined ? { ...input, environmentId: null } : input;
      const { clause, values } = updateSet(patch, [
        "subject",
        "description",
        "priority",
        "category",
        "status",
        "assignedTo",
        "environmentId",
        "projectId",
      ]);
      const updated = await one(
        tx,
        `update public.support_tickets set ${clause} where id = $${values.length + 1} returning id`,
        [...values, id],
      );
      if (!updated) throw forbidden("You can't change this ticket.");
      return { ticket: await loadTicket(tx, id), triaged: !before.projectId && !!input.projectId };
    });
    if (result.triaged) await enqueue({ name: "ticket.classify", id, actorId: caller.userId });
    return ok(request, result.ticket);
  });

  app.post("/tickets/:id/comments", async (request, reply) => {
    const { id } = params.parse(request.params);
    const input = ticketCommentSchema.parse(request.body);
    const caller = callerOf(request);
    const comment = await scoped(request, async (tx) => {
      const ticket = await loadTicket(tx, id);
      return one(
        tx,
        `insert into public.ticket_comments (organisation_id, ticket_id, author_id, kind, body)
         values ($1, $2, $3, $4, $5) returning id, kind, body, created_at`,
        [ticket.organisationId, id, caller.userId, input.kind, input.body],
      );
    });
    return reply.code(201).send(ok(request, comment));
  });

  app.post("/tickets/:id/classify", async (request, reply) => {
    const { id } = params.parse(request.params);
    const caller = callerOf(request);
    await scoped(request, async (tx) => {
      const ticket = await loadTicket(tx, id);
      if (!ticket.projectId)
        throw new HttpError(409, "CONFLICT", "Assign the ticket to a project first.");
      if (!(await canInvestigate(tx, ticket.projectId))) throw forbidden();
    });
    const queued = await enqueue({ name: "ticket.classify", id, actorId: caller.userId });
    return reply.code(202).send(ok(request, { queued }));
  });

  app.post("/tickets/:id/apply-classification", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const ticket = await loadTicket(tx, id);
        if (!ticket.aiCategory && !ticket.aiPriority)
          throw new HttpError(409, "CONFLICT", "There is no classification yet.");
        await tx.query(
          `update public.support_tickets set category = coalesce(ai_category, category), priority = coalesce(ai_priority, priority)
           where id = $1`,
          [id],
        );
        return loadTicket(tx, id);
      }),
    );
  });

  app.post("/tickets/:id/investigate", async (request, reply) => {
    const { id } = params.parse(request.params);
    const input = startInvestigationSchema.parse(request.body ?? {});
    const caller = callerOf(request);
    const investigationId = await scoped(request, async (tx) => {
      const ticket = await loadTicket(tx, id);
      if (!ticket.projectId)
        throw new HttpError(409, "CONFLICT", "Assign the ticket to a project first.");
      if (!(await canInvestigate(tx, ticket.projectId)))
        throw forbidden("Your role cannot investigate tickets here.");
      return queueInvestigation(tx, {
        organisationId: ticket.organisationId,
        projectId: ticket.projectId,
        environmentId: input.environmentId ?? ticket.environmentId,
        ticketId: id,
        title: ticket.subject,
        inputs: {},
        modelId: await checkModel(tx, ticket.organisationId, input.modelId),
        userId: caller.userId,
      });
    });
    const queued = await enqueue({ name: "investigation.run", id: investigationId });
    return reply.code(202).send(ok(request, { investigationId, queued }));
  });

  /** Blueprint §57: sends every approved reply of the ticket that is waiting for delivery. */
  app.post("/tickets/:id/sync", async (request, reply) => {
    const { id } = params.parse(request.params);
    const drafts = await scoped(request, async (tx) => {
      await loadTicket(tx, id);
      return many<{ id: string }>(
        tx,
        "select id from public.response_drafts where ticket_id = $1 and status = 'approved' and delivery = 'external'",
        [id],
      );
    });
    for (const d of drafts) await enqueue({ name: "draft.deliver", id: d.id });
    return reply.code(202).send(ok(request, { queued: drafts.length }));
  });

  // ───────────── Investigations and Debugging Centre (ZION-074 … ZION-077) ─────────────

  app.get("/projects/:id/investigations", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const project = found(
          await one<{ organisationId: string }>(
            tx,
            "select organisation_id from public.projects where id = $1",
            [id],
          ),
          "Project",
        );
        await requireMember(tx, project.organisationId);
        return many(
          tx,
          `select ${INVESTIGATION_COLUMNS} ${INVESTIGATION_FROM} where v.project_id = $1 order by v.created_at desc limit 100`,
          [id],
        );
      }),
    );
  });

  app.post("/projects/:id/investigations", async (request, reply) => {
    const { id } = params.parse(request.params);
    const input = createDebugInvestigationSchema.parse(request.body);
    const caller = callerOf(request);
    const investigationId = await scoped(request, async (tx) => {
      const project = found(
        await one<{ organisationId: string }>(
          tx,
          "select organisation_id from public.projects where id = $1",
          [id],
        ),
        "Project",
      );
      await requireMember(tx, project.organisationId);
      if (!(await canInvestigate(tx, id)))
        throw forbidden("Your role cannot investigate in this project.");
      const inputs = Object.fromEntries(
        Object.entries(input.inputs).filter(([, v]) => typeof v === "string" && v.trim() !== ""),
      );
      return queueInvestigation(tx, {
        organisationId: project.organisationId,
        projectId: id,
        environmentId: input.environmentId ?? null,
        ticketId: null,
        title: input.title,
        inputs,
        modelId: await checkModel(tx, project.organisationId, input.modelId),
        userId: caller.userId,
      });
    });
    const queued = await enqueue({ name: "investigation.run", id: investigationId });
    return reply.code(202).send(ok(request, { investigationId, queued }));
  });

  app.get("/investigations/:id", async (request) => {
    const { id } = params.parse(request.params);
    const caller = callerOf(request);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const investigation = found(
          await one<{ projectId: string; organisationId: string }>(
            tx,
            `select ${INVESTIGATION_COLUMNS}, v.inputs, v.result ${INVESTIGATION_FROM} where v.id = $1`,
            [id],
          ),
          "Investigation",
        );
        await requireMember(tx, investigation.organisationId);
        const [evidence, findings, tests, proposals, drafts, review, approve] = await Promise.all([
          many(
            tx,
            `select x.id, x.label, x.kind, x.title, x.content, x.source, x.added_by, ap.full_name as added_by_name, x.created_at
             from public.investigation_evidence x left join public.profiles ap on ap.id = x.added_by
             where x.investigation_id = $1 order by x.created_at, x.label`,
            [id],
          ),
          many(
            tx,
            `select ordinal, description, status, evidence_labels from public.investigation_findings
             where investigation_id = $1 order by ordinal`,
            [id],
          ),
          many(
            tx,
            "select ordinal, description from public.proposed_test_cases where investigation_id = $1 order by ordinal",
            [id],
          ),
          many(
            tx,
            `select ${PROPOSAL_COLUMNS} ${PROPOSAL_FROM} where c.investigation_id = $1 order by c.ordinal`,
            [id],
          ),
          many(
            tx,
            `select ${DRAFT_COLUMNS} ${DRAFT_FROM} where d.investigation_id = $1 order by d.created_at desc`,
            [id],
          ),
          one<{ ok: boolean }>(tx, "select private.can_review_fixes($1) as ok", [
            investigation.projectId,
          ]),
          one<{ ok: boolean }>(tx, "select private.can_approve_response($1) as ok", [
            investigation.projectId,
          ]),
        ]);
        const github = await one<{ ok: boolean }>(
          tx,
          "select private.project_has_github($1) as ok",
          [investigation.projectId],
        );
        return {
          investigation,
          evidence,
          findings,
          tests,
          proposals,
          drafts: drafts.map((d) => decorateDraft(d, caller.userId, approve?.ok === true)),
          permissions: {
            reviewFixes: review?.ok === true,
            approveReplies: approve?.ok === true,
            github: github?.ok === true,
          },
        };
      }),
    );
  });

  for (const action of ["cancel", "retry"] as const) {
    app.post(`/investigations/:id/${action}`, async (request) => {
      const { id } = params.parse(request.params);
      const changed = await scoped(request, (tx) =>
        one<{ id: string }>(
          tx,
          `update public.investigations set status = $2::text::public.investigation_status
           where id = $1 and status::text = any ($3::text[]) returning id`,
          [
            id,
            action === "cancel" ? "cancelled" : "queued",
            action === "cancel" ? ["queued", "running"] : ["failed", "cancelled"],
          ],
        ),
      );
      if (!changed)
        throw new HttpError(
          409,
          "CONFLICT",
          action === "cancel"
            ? "The investigation is not running."
            : "Only a failed or cancelled investigation can run again.",
        );
      if (action === "retry") await enqueue({ name: "investigation.run", id });
      return ok(request, { id, status: action === "cancel" ? "cancelled" : "queued" });
    });
  }

  app.post("/investigations/:id/evidence", async (request, reply) => {
    const { id } = params.parse(request.params);
    const input = evidenceNoteSchema.parse(request.body);
    const caller = callerOf(request);
    const row = await scoped(request, async (tx) => {
      const inv = found(
        await one<{ organisationId: string }>(
          tx,
          "select organisation_id from public.investigations where id = $1",
          [id],
        ),
        "Investigation",
      );
      // Labels are sequential per investigation; a lock keeps two notes from taking the same one.
      await tx.query("select pg_advisory_xact_lock(hashtext('evidence:' || $1::text))", [id]);
      const next = await one<{ n: number }>(
        tx,
        `select coalesce(max(substring(label from 2)::int), 0) + 1 as n from public.investigation_evidence
         where investigation_id = $1`,
        [id],
      );
      return one(
        tx,
        `insert into public.investigation_evidence (organisation_id, investigation_id, label, kind, title, content, added_by)
         values ($1, $2, $3, 'note', $4, $5, $6) returning id, label, kind, title, content, created_at`,
        [inv.organisationId, id, `E${next!.n}`, input.title, input.content, caller.userId],
      );
    });
    return reply.code(201).send(ok(request, row));
  });

  // ───────────── Customer reply drafts and approval (ZION-078 … ZION-080) ─────────────

  app.post("/tickets/:id/response-drafts", async (request, reply) => {
    const { id } = params.parse(request.params);
    const input = createDraftSchema.parse(request.body);
    const caller = callerOf(request);
    const draft = await scoped(request, async (tx) => {
      const ticket = await loadTicket(tx, id);
      if (!ticket.projectId)
        throw new HttpError(409, "CONFLICT", "Assign the ticket to a project first.");
      // The source names the channel; integration rows are visible to triagers only.
      const external = ticket.source === "zoho_desk" || ticket.source === "github";
      return one(
        tx,
        `insert into public.response_drafts (organisation_id, project_id, ticket_id, body, author_kind, created_by, delivery)
         values ($1, $2, $3, $4, 'human', $5, $6) returning id`,
        [
          ticket.organisationId,
          ticket.projectId,
          id,
          input.body,
          caller.userId,
          external ? (input.delivery ?? "external") : "manual",
        ],
      );
    });
    return reply.code(201).send(ok(request, draft));
  });

  const loadDraft = (tx: Queryable, id: string) =>
    one<{ id: string; status: string; delivery: string; projectId: string }>(
      tx,
      `select ${DRAFT_COLUMNS} ${DRAFT_FROM} where d.id = $1`,
      [id],
    ).then((d) => found(d, "Reply"));

  app.patch("/response-drafts/:id", async (request) => {
    const { id } = params.parse(request.params);
    const input = updateDraftSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await loadDraft(tx, id);
        const { clause, values } = updateSet(input, ["body", "delivery"]);
        await tx.query(
          `update public.response_drafts set ${clause} where id = $${values.length + 1}`,
          [...values, id],
        );
        return loadDraft(tx, id);
      }),
    );
  });

  const transition = (action: string, to: string, from: string[], noteAllowed = false) =>
    app.post(`/response-drafts/:id/${action}`, async (request) => {
      const { id } = params.parse(request.params);
      const input = decisionNoteSchema.parse(request.body ?? {});
      return ok(
        request,
        await scoped(request, async (tx) => {
          const draft = await loadDraft(tx, id);
          if (!from.includes(draft.status)) {
            throw new HttpError(
              409,
              "CONFLICT",
              `This reply is ${draft.status.replace("_", " ")}.`,
            );
          }
          await tx.query(
            `update public.response_drafts set status = $2::text::public.draft_status${noteAllowed ? ", decision_note = $3" : ""}
             where id = $1`,
            noteAllowed ? [id, to, input.note ?? null] : [id, to],
          );
          return loadDraft(tx, id);
        }),
      );
    });
  transition("submit-for-approval", "pending_approval", ["draft", "rejected"]);
  transition("withdraw", "draft", ["pending_approval"]);
  transition("approve", "approved", ["pending_approval"], true);
  transition("reject", "rejected", ["pending_approval"], true);

  /** External replies are queued for delivery; manual ones are recorded as sent by the person. */
  app.post("/response-drafts/:id/send", async (request, reply) => {
    const { id } = params.parse(request.params);
    const result = await scoped(request, async (tx) => {
      const draft = await loadDraft(tx, id);
      if (draft.status === "failed") {
        await tx.query("update public.response_drafts set status = 'approved' where id = $1", [id]);
      } else if (draft.status !== "approved") {
        throw new HttpError(409, "CONFLICT", "Only an approved reply can be sent.");
      }
      if (draft.delivery === "manual") {
        await tx.query("update public.response_drafts set status = 'sent' where id = $1", [id]);
        return { queued: false, sent: true };
      }
      return { queued: true, sent: false };
    });
    if (result.queued) result.queued = await enqueue({ name: "draft.deliver", id });
    return reply.code(result.sent ? 200 : 202).send(ok(request, result));
  });

  // ───────────── Proposed code changes and draft pull requests (ZION-077, ZION-083) ─────────────

  const loadProposal = (tx: Queryable, id: string) =>
    one<{ id: string; status: string; projectId: string; organisationId: string }>(
      tx,
      `select ${PROPOSAL_COLUMNS} ${PROPOSAL_FROM} where c.id = $1`,
      [id],
    ).then((p) => found(p, "Proposal"));

  app.patch("/code-proposals/:id", async (request) => {
    const { id } = params.parse(request.params);
    const input = updateProposalSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await loadProposal(tx, id);
        const { clause, values } = updateSet(input, [
          "filePath",
          "originalCode",
          "proposedCode",
          "explanation",
        ]);
        const updated = await one(
          tx,
          `update public.code_change_proposals set ${clause} where id = $${values.length + 1} returning id`,
          [...values, id],
        );
        if (!updated)
          throw forbidden("Only project managers and assigned developers can edit proposals.");
        return loadProposal(tx, id);
      }),
    );
  });

  for (const action of ["approve", "reject"] as const) {
    app.post(`/code-proposals/:id/${action}`, async (request) => {
      const { id } = params.parse(request.params);
      const input = decisionNoteSchema.parse(request.body ?? {});
      const result = await scoped(request, async (tx) => {
        const proposal = await loadProposal(tx, id);
        if (
          proposal.status !== "proposed" &&
          !(action === "approve" && proposal.status === "failed")
        ) {
          throw new HttpError(409, "CONFLICT", `This proposal is ${proposal.status}.`);
        }
        const updated = await one(
          tx,
          `update public.code_change_proposals set status = $2::text::public.proposal_status, review_note = $3
           where id = $1 returning id`,
          [id, action === "approve" ? "approved" : "rejected", input.note ?? null],
        );
        if (!updated)
          throw forbidden("Only project managers and assigned developers can review proposals.");
        // Without an active GitHub integration the approval is recorded and nothing is opened.
        const github = await one<{ ok: boolean }>(
          tx,
          "select private.project_has_github($1) as ok",
          [proposal.projectId],
        );
        return {
          proposal: await loadProposal(tx, id),
          openPr: action === "approve" && github?.ok === true,
        };
      });
      if (result.openPr) await enqueue({ name: "proposal.open_pr", id });
      return ok(request, result.proposal);
    });
  }

  // ───────────── Resolution articles (ZION-081) ─────────────

  app.post("/tickets/:id/resolution-article", async (request, reply) => {
    const { id } = params.parse(request.params);
    const caller = callerOf(request);
    const article = await scoped(request, async (tx) => {
      const ticket = await loadTicket(tx, id);
      if (!ticket.projectId)
        throw new HttpError(409, "CONFLICT", "Assign the ticket to a project first.");
      if (!["resolved", "closed"].includes(ticket.status)) {
        throw new HttpError(
          409,
          "CONFLICT",
          "Resolve the ticket before writing its resolution article.",
        );
      }
      const existing = await one(
        tx,
        "select id from public.resolution_articles where ticket_id = $1 and status = 'draft'",
        [id],
      );
      if (existing)
        throw new HttpError(409, "CONFLICT", "This ticket already has a draft article.");
      const latest = await one<{ result: unknown }>(
        tx,
        "select result from public.investigations where ticket_id = $1 and status = 'completed' order by finished_at desc limit 1",
        [id],
      );
      const parsed = latest ? investigationResultSchema.safeParse(latest.result) : null;
      const replyRow = await one<{ body: string }>(
        tx,
        "select body from public.response_drafts where ticket_id = $1 and status in ('sent', 'approved') order by decided_at desc limit 1",
        [id],
      );
      const composed = composeResolutionArticle({
        ticketNumber: ticket.number,
        subject: ticket.subject,
        description: ticket.description,
        result: parsed?.success ? parsed.data : null,
        reply: replyRow?.body ?? null,
      });
      return one(
        tx,
        `insert into public.resolution_articles (organisation_id, project_id, ticket_id, title, body, created_by)
         values ($1, $2, $3, $4, $5, $6) returning id, title, body, status`,
        [ticket.organisationId, ticket.projectId, id, composed.title, composed.body, caller.userId],
      );
    });
    return reply.code(201).send(ok(request, article));
  });

  const loadArticle = (tx: Queryable, id: string) =>
    one<{
      id: string;
      organisationId: string;
      projectId: string;
      title: string;
      body: string;
      status: string;
    }>(
      tx,
      "select id, organisation_id, project_id, ticket_id, title, body, status, knowledge_document_id from public.resolution_articles where id = $1",
      [id],
    ).then((a) => found(a, "Article"));

  app.patch("/resolution-articles/:id", async (request) => {
    const { id } = params.parse(request.params);
    const input = updateArticleSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await loadArticle(tx, id);
        const { clause, values } = updateSet(input, ["title", "body"]);
        await tx.query(
          `update public.resolution_articles set ${clause} where id = $${values.length + 1}`,
          [...values, id],
        );
        return loadArticle(tx, id);
      }),
    );
  });

  app.post("/resolution-articles/:id/discard", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await loadArticle(tx, id);
        await tx.query(
          "update public.resolution_articles set status = 'discarded' where id = $1 and status = 'draft'",
          [id],
        );
        return loadArticle(tx, id);
      }),
    );
  });

  /** Publishes into the project's "Support resolutions" collection and queues indexing (D-048). */
  app.post("/resolution-articles/:id/publish", async (request) => {
    const { id } = params.parse(request.params);
    const caller = callerOf(request);
    const result = await scoped(request, async (tx) => {
      const article = await loadArticle(tx, id);
      if (article.status !== "draft")
        throw new HttpError(409, "CONFLICT", `This article is ${article.status}.`);
      const allowed = await one<{ ok: boolean }>(
        tx,
        "select private.can_manage_project($1) as ok",
        [article.projectId],
      );
      if (!allowed?.ok)
        throw forbidden(
          "Only project managers and assigned developers can publish to project knowledge.",
        );
      let collection = await one<{ id: string }>(
        tx,
        "select id from public.knowledge_collections where project_id = $1 and scope = 'project' and name = 'Support resolutions'",
        [article.projectId],
      );
      collection ??= await one<{ id: string }>(
        tx,
        `insert into public.knowledge_collections (organisation_id, scope, project_id, name, description, created_by)
         values ($1, 'project', $2, 'Support resolutions', 'Resolution articles from support tickets.', $3) returning id`,
        [article.organisationId, article.projectId, caller.userId],
      );
      const doc = (await one<{ id: string }>(
        tx,
        `insert into public.knowledge_documents (organisation_id, collection_id, title, category, source_kind, created_by)
         values ($1, $2, $3, 'resolution', 'article', $4) returning id`,
        [article.organisationId, collection!.id, article.title, caller.userId],
      ))!;
      const version = await addVersion(
        tx,
        caller.userId,
        {
          id: doc.id,
          organisationId: article.organisationId,
          collectionId: collection!.id,
          title: article.title,
          sourceKind: "article",
        },
        { article: { markdown: article.body } },
      );
      await tx.query(
        "update public.resolution_articles set status = 'published', knowledge_document_id = $2 where id = $1",
        [id, doc.id],
      );
      return { documentId: doc.id, jobId: version.jobId };
    });
    const queued = await deps.knowledge.enqueue(result.jobId).catch(() => false);
    return ok(request, { ...result, queued });
  });

  // ───────────── Pending support decisions (Approvals page) ─────────────

  app.get("/support/pending", async (request) => {
    const query = organisationScopeQuery.parse(request.query);
    const caller = callerOf(request);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, query.organisationId);
        const drafts = await many<Record<string, unknown> & { projectId: string }>(
          tx,
          `select ${DRAFT_COLUMNS}, t.number as ticket_number, t.subject as ticket_subject, private.can_approve_response(d.project_id) as can_approve
           ${DRAFT_FROM} join public.support_tickets t on t.id = d.ticket_id
           where d.organisation_id = $1 and d.status = 'pending_approval' order by d.submitted_at`,
          [query.organisationId],
        );
        const proposals = await many(
          tx,
          `select ${PROPOSAL_COLUMNS}, v.title as investigation_title, private.can_review_fixes(c.project_id) as can_review
           ${PROPOSAL_FROM} join public.investigations v on v.id = c.investigation_id
           where c.organisation_id = $1 and c.status = 'proposed' order by c.created_at`,
          [query.organisationId],
        );
        return {
          drafts: drafts.map((d) => decorateDraft(d, caller.userId, d.canApprove === true)),
          proposals,
        };
      }),
    );
  });

  // ───────────── Integrations (ZION-070, ZION-071, ZION-082) ─────────────

  const integrationConfig = (kind: string, config: Record<string, unknown>) => {
    const schema =
      kind === "zoho_desk"
        ? zohoConfigSchema
        : kind === "github"
          ? githubConfigSchema
          : z.object({});
    const parsed = schema.safeParse(config);
    if (!parsed.success) {
      throw new HttpError(
        400,
        "BAD_REQUEST",
        parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(" "),
      );
    }
    return parsed.data as Record<string, unknown>;
  };

  const requireVault = () => {
    if (!ai.vault)
      throw new HttpError(503, "SERVICE_UNAVAILABLE", "The credential vault is not configured.");
    return ai.vault;
  };

  const loadIntegration = (tx: Queryable, id: string) =>
    one<{
      id: string;
      organisationId: string;
      kind: string;
      status: string;
      config: Record<string, unknown>;
      hasCredential: boolean;
      hasWebhookSecret: boolean;
    }>(tx, `select ${INTEGRATION_COLUMNS} ${INTEGRATION_FROM} where i.id = $1`, [id]).then((i) =>
      found(i, "Integration"),
    );

  const requireAdmin = async (tx: Queryable, organisationId: string) => {
    const role = await requireMember(tx, organisationId);
    if (!isAdminRole(role)) throw forbidden("Only owners and admins manage integrations.");
  };

  /** The "run as" person must be able to investigate (D-044). */
  const checkRunAs = async (
    tx: Queryable,
    organisationId: string,
    userId: string | null | undefined,
  ) => {
    if (!userId) return;
    const member = await one<{ role: string }>(
      tx,
      "select role from public.organisation_members where organisation_id = $1 and user_id = $2 and status = 'active'",
      [organisationId, userId],
    );
    if (!member || !can(member.role as OrgRole, "tickets.investigate")) {
      throw new HttpError(
        400,
        "BAD_REQUEST",
        "Run automatic work as a member who can investigate tickets.",
      );
    }
  };

  const newWebhookSecret = async (tx: Queryable, organisationId: string, integrationId: string) => {
    const vault = requireVault();
    const secret = `zwh_${randomBytes(32).toString("hex")}`;
    const sealed = vault.encrypt(
      secret,
      integrationContext(organisationId, integrationId, "webhook_secret"),
    );
    await tx.query("select private.store_integration_secret($1, 'webhook_secret', $2, $3)", [
      integrationId,
      sealed.envelope,
      sealed.keyId,
    ]);
    return secret;
  };

  app.get("/integrations", async (request) => {
    const query = organisationScopeQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const role = await requireMember(tx, query.organisationId);
        const integrations = await many(
          tx,
          `select ${INTEGRATION_COLUMNS} ${INTEGRATION_FROM} where i.organisation_id = $1 order by i.created_at`,
          [query.organisationId],
        );
        return { integrations, canManage: isAdminRole(role) };
      }),
    );
  });

  app.post("/integrations", async (request, reply) => {
    const input = createIntegrationSchema.parse(request.body);
    const caller = callerOf(request);
    const created = await scoped(request, async (tx) => {
      await requireAdmin(tx, input.organisationId);
      if (input.kind === "github" && !input.projectId)
        throw new HttpError(400, "BAD_REQUEST", "Choose the project the repository belongs to.");
      await checkRunAs(tx, input.organisationId, input.runAs);
      const row = (await one<{ id: string }>(
        tx,
        `insert into public.integrations (organisation_id, kind, name, client_id, project_id, config, auto_investigate, run_as, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
        [
          input.organisationId,
          input.kind,
          input.name,
          input.clientId ?? null,
          input.projectId ?? null,
          JSON.stringify(integrationConfig(input.kind, input.config)),
          input.autoInvestigate,
          input.runAs ?? null,
          caller.userId,
        ],
      ))!;
      // HMAC-signed sources get a secret now; it is shown once.
      const webhookSecret =
        input.kind === "zoho_desk"
          ? null
          : await newWebhookSecret(tx, input.organisationId, row.id);
      return { integration: await loadIntegration(tx, row.id), webhookSecret };
    });
    return reply.code(201).send(ok(request, created));
  });

  app.patch("/integrations/:id", async (request) => {
    const { id } = params.parse(request.params);
    const input = updateIntegrationSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const current = await loadIntegration(tx, id);
        await requireAdmin(tx, current.organisationId);
        await checkRunAs(tx, current.organisationId, input.runAs);
        if (input.status === "active") {
          if (current.kind !== "webhook" && !current.hasCredential) {
            throw new HttpError(
              409,
              "CONFLICT",
              "Add the credential before activating this integration.",
            );
          }
          if (current.kind !== "zoho_desk" && !current.hasWebhookSecret) {
            throw new HttpError(409, "CONFLICT", "Generate a webhook secret first.");
          }
          if (
            current.kind === "zoho_desk" &&
            !zohoConfigSchema.parse({ ...current.config, ...input.config }).webhookId
          ) {
            throw new HttpError(
              409,
              "CONFLICT",
              "Enter the Zoho webhook ID first: Zion checks it on every delivery.",
            );
          }
        }
        const patch: Record<string, unknown> = { ...input };
        if (input.config)
          patch.config = JSON.stringify(
            integrationConfig(current.kind, { ...current.config, ...input.config }),
          );
        const { clause, values } = updateSet(patch, [
          "name",
          "status",
          "clientId",
          "config",
          "autoInvestigate",
          "runAs",
        ]);
        await tx.query(
          `update public.integrations set ${clause} where id = $${values.length + 1}`,
          [...values, id],
        );
        return loadIntegration(tx, id);
      }),
    );
  });

  app.put("/integrations/:id/credential", async (request) => {
    const { id } = params.parse(request.params);
    const input = integrationCredentialSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const current = await loadIntegration(tx, id);
        await requireAdmin(tx, current.organisationId);
        const schema =
          current.kind === "zoho_desk"
            ? zohoCredentialSchema
            : current.kind === "github"
              ? githubCredentialSchema
              : null;
        if (!schema)
          throw new HttpError(400, "BAD_REQUEST", "Generic webhooks have no credential.");
        const parsed = schema.safeParse(input.credential);
        if (!parsed.success)
          throw new HttpError(400, "BAD_REQUEST", "The credential is incomplete.");
        const sealed = requireVault().encrypt(
          JSON.stringify(parsed.data),
          integrationContext(current.organisationId, id, "credential"),
        );
        await tx.query("select private.store_integration_secret($1, 'credential', $2, $3)", [
          id,
          sealed.envelope,
          sealed.keyId,
        ]);
        return loadIntegration(tx, id);
      }),
    );
  });

  app.post("/integrations/:id/webhook-secret", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const current = await loadIntegration(tx, id);
        await requireAdmin(tx, current.organisationId);
        if (current.kind === "zoho_desk")
          throw new HttpError(400, "BAD_REQUEST", "Zoho Desk signs deliveries with its own keys.");
        return { webhookSecret: await newWebhookSecret(tx, current.organisationId, id) };
      }),
    );
  });

  app.post("/integrations/:id/test", async (request) => {
    const { id } = params.parse(request.params);
    const outcome = await scoped(request, async (tx) => {
      const current = await loadIntegration(tx, id);
      await requireAdmin(tx, current.organisationId);
      if (current.kind === "webhook")
        return { current, ok: true, message: "Generic webhooks need no connection test." };
      const secret = await one<{ credential: string | null }>(
        tx,
        "select credential from private.integration_secret($1)",
        [id],
      );
      if (!secret?.credential) return { current, ok: false, message: "Add the credential first." };
      const credential = JSON.parse(
        requireVault().decrypt(
          secret.credential,
          integrationContext(current.organisationId, id, "credential"),
        ),
      );
      try {
        if (current.kind === "github") {
          const repo = await new GitHubClient(
            githubConfigSchema.parse(current.config),
            githubCredentialSchema.parse(credential).token,
            deps.support.http,
          ).repository();
          return {
            current,
            ok: true,
            message: `Connected to ${repo.fullName} (default branch ${repo.defaultBranch}).`,
          };
        }
        await new ZohoDeskClient(
          id,
          zohoConfigSchema.parse(current.config),
          zohoCredentialSchema.parse(credential),
          deps.support.http,
        ).accessToken();
        return { current, ok: true, message: "Zoho accepted the credentials." };
      } catch (error) {
        return {
          current,
          ok: false,
          message:
            error instanceof IntegrationError ? error.message : "The connection test failed.",
        };
      }
    });
    await scoped(request, (tx) =>
      tx.query("update public.integrations set last_error = $2 where id = $1", [
        id,
        outcome.ok ? null : outcome.message,
      ]),
    );
    return ok(request, { ok: outcome.ok, message: outcome.message });
  });

  app.put("/integrations/:id/routes", async (request) => {
    const { id } = params.parse(request.params);
    const input = integrationRoutesSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const current = await loadIntegration(tx, id);
        await requireAdmin(tx, current.organisationId);
        const restriction = await one<{ clientId: string | null }>(
          tx,
          "select client_id from public.integrations where id = $1",
          [id],
        );
        await tx.query("delete from public.integration_routes where integration_id = $1", [id]);
        for (const [position, route] of input.routes.entries()) {
          const project = found(
            await one<{ clientId: string }>(
              tx,
              "select client_id from public.projects where id = $1 and organisation_id = $2",
              [route.projectId, current.organisationId],
            ),
            "Project",
          );
          if (restriction?.clientId && project.clientId !== restriction.clientId) {
            throw new HttpError(
              400,
              "BAD_REQUEST",
              "This integration can only route to its client's projects.",
            );
          }
          await tx.query(
            `insert into public.integration_routes (organisation_id, integration_id, match_field, match_value, project_id, environment_id, position)
             values ($1, $2, $3, $4, $5, $6, $7)`,
            [
              current.organisationId,
              id,
              route.matchField,
              route.matchValue,
              route.projectId,
              route.environmentId ?? null,
              position,
            ],
          );
        }
        return loadIntegration(tx, id);
      }),
    );
  });

  app.get("/integrations/:id/deliveries", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        // An integration the caller cannot see is 404, like every other route (found by the
        // Phase 7 cross-tenant sweep; RLS already hid its deliveries).
        await loadIntegration(tx, id);
        return many(
          tx,
          `select w.id, w.delivery_id, w.event, w.status, w.ticket_id, t.number as ticket_number, w.received_at
           from public.webhook_deliveries w left join public.support_tickets t on t.id = w.ticket_id
           where w.integration_id = $1 order by w.received_at desc limit 50`,
          [id],
        );
      }),
    );
  });

  app.delete("/integrations/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const current = await loadIntegration(tx, id);
        await requireAdmin(tx, current.organisationId);
        await tx.query("delete from public.integrations where id = $1", [id]);
        return { id };
      }),
    );
  });
}

/** Who may act on a reply now; the database enforces the same rules (D-046). */
function decorateDraft(d: Record<string, unknown>, userId: string, approver: boolean) {
  const involved = [d.submittedBy, d.createdBy, d.updatedBy].includes(userId);
  return {
    ...d,
    canApprove: d.status === "pending_approval" && approver && !involved,
    approvalBlockedReason:
      d.status === "pending_approval" && approver && involved
        ? "You wrote, edited or submitted this reply."
        : null,
  };
}
