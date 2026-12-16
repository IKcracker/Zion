import { can } from "@zion/auth";
import type { PrivilegedDatabase, Queryable } from "@zion/database";
import { HttpError, ok } from "@zion/http";
import { generateReport, nextReportRun } from "@zion/operations";
import type { SupportDeps } from "@zion/support";
import {
  generateReportSchema,
  idSchema,
  listReportsQuery,
  reportScheduleSchema,
  updateReportScheduleSchema,
} from "@zion/validators";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import { callerOf, found, requireMember, requirePermission } from "../lib/access";
import type { ApiDeps } from "../lib/context";
import { many, one } from "../lib/sql";

/** Project reports and schedules (ZION-104, ZION-105, D-062). */
const params = z.object({ id: idSchema });

const REPORT_LIST = `select r.id, r.project_id, p.name as project_name, p.code as project_code, r.title,
  r.period_start, r.period_end, r.summary_source, r.schedule_id, r.created_at
  from public.reports r join public.projects p on p.id = r.project_id`;

const SCHEDULE_COLUMNS = `s.id, s.project_id, p.name as project_name, p.code as project_code, s.name, s.frequency,
  s.time_of_day, s.timezone, s.day_of_week, s.day_of_month, s.recipients, s.ai_summary, s.active,
  s.next_run_at, s.last_run_at, s.created_at, private.can_manage_project(s.project_id) as can_manage`;

export async function reportRoutes(app: FastifyInstance, deps: ApiDeps) {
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
  const support = (): SupportDeps => ({
    db: deps.db,
    privileged: privileged(),
    vault: deps.ai.vault,
    mcp: deps.ai.mcp,
    createProvider: deps.ai.createProvider,
    simulatedEnabled: deps.ai.simulatedEnabled,
    createEmbedder: deps.ai.createEmbedder,
  });

  /** The project, if the caller can see it; reports are open to every assigned role (§12). */
  const visibleProject = async (tx: Queryable, projectId: string) => {
    const project = found(
      await one<{ id: string; organisationId: string }>(
        tx,
        "select id, organisation_id from public.projects where id = $1",
        [projectId],
      ),
      "Project",
    );
    const role = await requireMember(tx, project.organisationId);
    requirePermission(role, "reports.view", { assigned: true });
    return { ...project, role };
  };

  const recipientsAreMembers = async (tx: Queryable, org: string, recipients: string[]) => {
    if (recipients.length === 0) return;
    const row = await one<{ n: number }>(
      tx,
      `select count(distinct user_id)::int as n from public.organisation_members
       where organisation_id = $1 and status = 'active' and user_id = any($2::uuid[])`,
      [org, recipients],
    );
    if ((row?.n ?? 0) !== new Set(recipients).size) {
      throw new HttpError(
        400,
        "BAD_REQUEST",
        "Every recipient must be a member of the organisation.",
      );
    }
  };

  app.get("/reports", async (request) => {
    const query = listReportsQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, query.organisationId);
        return many(
          tx,
          `${REPORT_LIST} where r.organisation_id = $1 and ($2::uuid is null or r.project_id = $2)
           order by r.created_at desc limit $3`,
          [query.organisationId, query.projectId ?? null, query.limit],
        );
      }),
    );
  });

  app.get("/reports/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) =>
        found(
          await one(
            tx,
            `select r.id, r.organisation_id, r.project_id, p.name as project_name, p.code as project_code, r.title,
               r.period_start, r.period_end, r.facts, r.summary, r.summary_source, r.ai_note, r.schedule_id,
               r.created_at, coalesce(pr.full_name, pr.email) as generated_by_name,
               private.can_manage_project(r.project_id) as can_delete
             from public.reports r join public.projects p on p.id = r.project_id
             left join public.profiles pr on pr.id = r.generated_by where r.id = $1`,
            [id],
          ),
          "Report",
        ),
      ),
    );
  });

  app.post("/projects/:id/reports", async (request, reply) => {
    const { id } = params.parse(request.params);
    const input = generateReportSchema.parse(request.body ?? {});
    const caller = callerOf(request);
    const project = await scoped(request, (tx) => visibleProject(tx, id));
    const end = new Date();
    const start = new Date(end.getTime() - input.days * 86_400_000);
    const report = await generateReport(support(), {
      organisationId: project.organisationId,
      projectId: id,
      start,
      end,
      title: input.title,
      generatedBy: caller.userId,
      aiAs: input.aiSummary && can(project.role, "ai.chat") ? caller.userId : null,
    });
    return reply.code(201).send(ok(request, report));
  });

  app.delete("/reports/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        found(await one(tx, "select id from public.reports where id = $1", [id]), "Report");
        const deleted = await tx.query("delete from public.reports where id = $1 returning id", [
          id,
        ]);
        if (deleted.rows.length === 0) {
          throw new HttpError(403, "FORBIDDEN", "Only project managers can delete reports.");
        }
        return { id, deleted: true };
      }),
    );
  });

  app.get("/report-schedules", async (request) => {
    const query = listReportsQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, query.organisationId);
        return many(
          tx,
          `select ${SCHEDULE_COLUMNS} from public.report_schedules s join public.projects p on p.id = s.project_id
           where s.organisation_id = $1 and ($2::uuid is null or s.project_id = $2)
           order by s.created_at desc limit $3`,
          [query.organisationId, query.projectId ?? null, query.limit],
        );
      }),
    );
  });

  app.post("/projects/:id/report-schedules", async (request, reply) => {
    const { id } = params.parse(request.params);
    const input = reportScheduleSchema.parse(request.body);
    const schedule = await scoped(request, async (tx) => {
      const project = await visibleProject(tx, id);
      await recipientsAreMembers(tx, project.organisationId, input.recipients);
      const next = nextReportRun(input, new Date());
      const created = await one<{ id: string }>(
        tx,
        `insert into public.report_schedules (organisation_id, project_id, name, frequency, time_of_day, timezone,
           day_of_week, day_of_month, recipients, ai_summary, active, next_run_at, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, auth.uid()) returning id`,
        [
          project.organisationId,
          id,
          input.name,
          input.frequency,
          input.timeOfDay,
          input.timezone,
          input.frequency === "weekly" ? input.dayOfWeek : null,
          input.frequency === "monthly" ? input.dayOfMonth : null,
          input.recipients,
          input.aiSummary,
          input.active,
          next.toISOString(),
        ],
      );
      return one(
        tx,
        `select ${SCHEDULE_COLUMNS} from public.report_schedules s join public.projects p on p.id = s.project_id
         where s.id = $1`,
        [created!.id],
      );
    });
    return reply.code(201).send(ok(request, schedule));
  });

  app.patch("/report-schedules/:id", async (request) => {
    const { id } = params.parse(request.params);
    const input = updateReportScheduleSchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const current = found(
          await one<{
            organisationId: string;
            frequency: "daily" | "weekly" | "monthly";
            timeOfDay: string;
            timezone: string;
            dayOfWeek: number | null;
            dayOfMonth: number | null;
          }>(
            tx,
            `select organisation_id, frequency, time_of_day, timezone, day_of_week, day_of_month
             from public.report_schedules where id = $1`,
            [id],
          ),
          "Schedule",
        );
        const merged = reportScheduleSchema.parse({ name: "x", ...current, ...input });
        if (input.recipients)
          await recipientsAreMembers(tx, current.organisationId, input.recipients);
        const updated = await tx.query(
          `update public.report_schedules set name = coalesce($2, name), frequency = $3, time_of_day = $4,
             timezone = $5, day_of_week = $6, day_of_month = $7, recipients = coalesce($8, recipients),
             ai_summary = coalesce($9, ai_summary), active = coalesce($10, active), next_run_at = $11
           where id = $1 returning id`,
          [
            id,
            input.name ?? null,
            merged.frequency,
            merged.timeOfDay,
            merged.timezone,
            merged.frequency === "weekly" ? merged.dayOfWeek : null,
            merged.frequency === "monthly" ? merged.dayOfMonth : null,
            input.recipients ?? null,
            input.aiSummary ?? null,
            input.active ?? null,
            nextReportRun(merged, new Date()).toISOString(),
          ],
        );
        if (updated.rows.length === 0) {
          throw new HttpError(
            403,
            "FORBIDDEN",
            "Only project managers can change report schedules.",
          );
        }
        return one(
          tx,
          `select ${SCHEDULE_COLUMNS} from public.report_schedules s join public.projects p on p.id = s.project_id
           where s.id = $1`,
          [id],
        );
      }),
    );
  });

  app.delete("/report-schedules/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        found(
          await one(tx, "select id from public.report_schedules where id = $1", [id]),
          "Schedule",
        );
        const deleted = await tx.query(
          "delete from public.report_schedules where id = $1 returning id",
          [id],
        );
        if (deleted.rows.length === 0) {
          throw new HttpError(
            403,
            "FORBIDDEN",
            "Only project managers can delete report schedules.",
          );
        }
        return { id, deleted: true };
      }),
    );
  });
}
