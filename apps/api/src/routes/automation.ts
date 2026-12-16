import {
  agentConfigSchema,
  DEFAULT_LIMITS,
  EVENT_FILTER_KEYS,
  EVENT_LABELS,
  EVENT_TYPES,
  nextRunAt,
  sha256,
  triggerSchema,
  type AgentConfig,
  type AutomationJob,
  type TriggerConfig,
} from "@zion/agents";
import type { OrgRole } from "@zion/auth";
import type { Queryable } from "@zion/database";
import { forbidden, HttpError, ok } from "@zion/http";
import { policyFor, TOOL_CONTEXT_SQL, type ToolContext } from "@zion/mcp";
import {
  createAgentSchema,
  createWorkflowSchema,
  decisionNoteSchema,
  listAgentRunsQuery,
  listWorkflowRunsQuery,
  markNotificationsSchema,
  notificationPreferencesSchema,
  notificationsQuery,
  organisationScopeQuery,
  runAgentSchema,
  runWorkflowSchema,
  saveTemplateSchema,
  updateAgentSchema,
  updateWorkflowSchema,
} from "@zion/validators";
import {
  EMPTY_DEFINITION,
  supportTriageExample,
  validateDefinition,
  type WorkflowDefinition,
} from "@zion/workflows";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import { callerOf, found, requireMember } from "../lib/access";
import type { ApiDeps } from "../lib/context";
import { many, one, updateSet } from "../lib/sql";

/**
 * Agents, workflows, runs, workflow approvals, notifications and monitoring (ZION-085 … ZION-099).
 * Everything runs as the caller under RLS; database guards pin the run-as identity to the
 * publisher (D-051), keep versions immutable (D-052) and enforce four-eyes decisions (D-054).
 * Runs execute in the worker.
 */
const params = z.object({ id: z.uuid() });
const orgParams = z.object({ orgId: z.uuid() });

const AGENT_COLUMNS = `a.id, a.organisation_id, a.project_id, p.name as project_name, p.code as project_code,
  a.environment_id, e.name as environment_name, e.kind as environment_kind, a.template_id, tp.name as template_name,
  a.name, a.description, a.instructions, a.model_id, m.display_name as model_name, a.tool_ids, a.collection_ids,
  a.trigger, a.max_execution_seconds, a.max_tool_calls, a.max_iterations, a.max_token_budget,
  a.max_cost_usd::float8 as max_cost_usd, a.max_concurrent_runs, a.status, a.current_version, a.run_as,
  ru.full_name as run_as_name, ru.email as run_as_email, a.created_at, a.updated_at,
  (select r.status from public.agent_runs r where r.agent_id = a.id order by r.created_at desc limit 1) as last_run_status,
  (select r.created_at from public.agent_runs r where r.agent_id = a.id order by r.created_at desc limit 1) as last_run_at`;
const AGENT_FROM = `from public.agents a
  join public.projects p on p.id = a.project_id
  left join public.project_environments e on e.id = a.environment_id
  left join public.agent_templates tp on tp.id = a.template_id
  left join public.ai_models m on m.id = a.model_id
  left join public.profiles ru on ru.id = a.run_as`;

const RUN_COLUMNS = `r.id, r.organisation_id, r.project_id, p.name as project_name, r.agent_id, a.name as agent_name,
  r.version, r.status, r.trigger_kind, r.workflow_run_id, r.workflow_node, r.run_as, ru.full_name as run_as_name,
  r.requested_by, rq.full_name as requested_by_name, r.input, r.input_trusted, r.output, r.error_code, r.error_message,
  r.iterations, r.tool_calls, r.input_tokens, r.output_tokens, r.cost_usd::float8 as cost_usd, r.elapsed_ms,
  r.pending_approval_id, r.depth, r.created_at, r.started_at, r.finished_at, r.updated_at`;
const RUN_FROM = `from public.agent_runs r
  join public.agents a on a.id = r.agent_id
  join public.projects p on p.id = r.project_id
  left join public.profiles ru on ru.id = r.run_as
  left join public.profiles rq on rq.id = r.requested_by`;

const WORKFLOW_COLUMNS = `w.id, w.organisation_id, w.project_id, p.name as project_name, p.code as project_code, w.name,
  w.description, w.status, w.current_version, w.run_as, ru.full_name as run_as_name, w.created_at, w.updated_at,
  (select t.kind || coalesce(':' || t.event_type, '') from public.automation_triggers t where t.workflow_id = w.id) as trigger_summary,
  (select r.status from public.workflow_runs r where r.workflow_id = w.id order by r.created_at desc limit 1) as last_run_status,
  (select r.created_at from public.workflow_runs r where r.workflow_id = w.id order by r.created_at desc limit 1) as last_run_at`;
const WORKFLOW_FROM = `from public.workflows w
  join public.projects p on p.id = w.project_id
  left join public.profiles ru on ru.id = w.run_as`;

const WF_RUN_COLUMNS = `r.id, r.organisation_id, r.project_id, p.name as project_name, r.workflow_id, w.name as workflow_name,
  r.version, r.status, r.trigger_kind, r.depth, r.run_as, ru.full_name as run_as_name, r.requested_by,
  rq.full_name as requested_by_name, r.input, r.error_message, r.created_at, r.started_at, r.finished_at, r.updated_at`;
const WF_RUN_FROM = `from public.workflow_runs r
  join public.workflows w on w.id = r.workflow_id
  join public.projects p on p.id = r.project_id
  left join public.profiles ru on ru.id = r.run_as
  left join public.profiles rq on rq.id = r.requested_by`;

const LIMIT_KEYS = [
  "maxExecutionSeconds",
  "maxToolCalls",
  "maxIterations",
  "maxTokenBudget",
  "maxCostUsd",
  "maxConcurrentRuns",
] as const;

interface AgentRow {
  id: string;
  organisationId: string;
  projectId: string;
  environmentId: string | null;
  name: string;
  description: string;
  instructions: string;
  modelId: string | null;
  toolIds: string[];
  collectionIds: string[];
  trigger: unknown;
  status: string;
  currentVersion: number;
  maxExecutionSeconds: number;
  maxToolCalls: number;
  maxIterations: number;
  maxTokenBudget: number;
  maxCostUsd: number;
  maxConcurrentRuns: number;
}

interface WorkflowRow {
  id: string;
  organisationId: string;
  projectId: string;
  name: string;
  status: string;
  currentVersion: number;
  definition: unknown;
}

export async function automationRoutes(app: FastifyInstance, deps: ApiDeps) {
  const { db } = deps;
  const scoped = <T>(request: FastifyRequest, fn: (tx: Queryable) => Promise<T>) =>
    db.asUser(callerOf(request), fn);
  const enqueue = async (job: AutomationJob) => {
    try {
      return await deps.automation.enqueue(job);
    } catch (error) {
      app.log.warn({ job: job.name, err: (error as Error).message }, "automation job not queued");
      return false;
    }
  };
  const check = async (tx: Queryable, fn: string, projectId: string) =>
    (await one<{ ok: boolean }>(tx, `select private.${fn}($1) as ok`, [projectId]))?.ok === true;
  const requireManage = async (tx: Queryable, projectId: string) => {
    if (!(await check(tx, "can_manage_project", projectId))) {
      throw forbidden(
        "Only project managers and assigned developers can change agents and workflows.",
      );
    }
  };
  const loadProject = async (tx: Queryable, id: string) =>
    found(
      await one<{ id: string; organisationId: string }>(
        tx,
        "select id, organisation_id from public.projects where id = $1",
        [id],
      ),
      "Project",
    );
  const loadAgent = async (tx: Queryable, id: string) =>
    found(
      await one<AgentRow>(tx, `select ${AGENT_COLUMNS} ${AGENT_FROM} where a.id = $1`, [id]),
      "Agent",
    );
  const loadWorkflow = async (tx: Queryable, id: string) =>
    found(
      await one<WorkflowRow>(
        tx,
        "select id, organisation_id, project_id, name, status, current_version, definition from public.workflows where id = $1",
        [id],
      ),
      "Workflow",
    );

  /** Tools the publisher may grant: in the project, reviewed, enabled and not denied for them. */
  const checkTools = async (
    tx: Queryable,
    role: OrgRole,
    projectId: string,
    toolIds: string[],
    environmentId: string | null,
  ) => {
    if (toolIds.length === 0) return [] as ToolContext[];
    const tools = await tx.query<ToolContext>(
      `${TOOL_CONTEXT_SQL} where t.id = any ($1::uuid[]) and t.project_id = $2`,
      [toolIds, projectId],
    );
    const byId = new Map(tools.rows.map((t) => [t.id, t]));
    const problems: string[] = [];
    for (const id of toolIds) {
      const t = byId.get(id);
      if (!t) problems.push("A selected tool is not available in this project.");
      else if (environmentId && t.environmentId !== environmentId)
        problems.push(`${t.namespacedName} belongs to another environment.`);
      else if (
        t.reviewStatus !== "approved" ||
        !t.enabled ||
        t.removedAt ||
        t.connectionStatus !== "active"
      )
        problems.push(`${t.namespacedName} is not reviewed, enabled and on an active connection.`);
      else if (policyFor(t, role).outcome === "deny")
        problems.push(
          `${t.namespacedName}: ${policyFor(t, role).reason} An agent cannot have more than you can do.`,
        );
    }
    if (problems.length > 0)
      throw new HttpError(400, "VALIDATION_FAILED", [...new Set(problems)].join(" "));
    return toolIds.map((id) => byId.get(id)!);
  };

  const syncTrigger = async (
    tx: Queryable,
    owner: { kind: "agent" | "workflow"; id: string; organisationId: string; projectId: string },
    trigger: TriggerConfig,
    userId: string,
  ) => {
    await tx.query(`delete from public.automation_triggers where ${owner.kind}_id = $1`, [
      owner.id,
    ]);
    if (trigger.kind === "manual") return;
    await tx.query(
      `insert into public.automation_triggers (organisation_id, project_id, ${owner.kind}_id, kind, schedule, event_type,
         filters, input_template, next_run_at, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        owner.organisationId,
        owner.projectId,
        owner.id,
        trigger.kind,
        trigger.kind === "schedule" ? JSON.stringify(trigger.schedule) : null,
        trigger.kind === "event" ? trigger.event : null,
        JSON.stringify(trigger.kind === "event" ? trigger.filters : {}),
        trigger.input ?? "",
        trigger.kind === "schedule" ? nextRunAt(trigger.schedule, new Date()).toISOString() : null,
        userId,
      ],
    );
  };

  // ───────────────────────────── Templates (ZION-085) ─────────────────────────────

  app.get("/agent-templates", async (request) => {
    const { organisationId } = organisationScopeQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, organisationId);
        return many(
          tx,
          `select id, organisation_id, key, name, responsibility, description, instructions, limits, created_at
           from public.agent_templates where organisation_id is null or organisation_id = $1
           order by organisation_id nulls first, name`,
          [organisationId],
        );
      }),
    );
  });

  app.post("/agents/:id/save-as-template", async (request, reply) => {
    const { id } = params.parse(request.params);
    const input = saveTemplateSchema.parse(request.body ?? {});
    const created = await scoped(request, async (tx) => {
      const agent = await loadAgent(tx, id);
      if (!agent.instructions.trim())
        throw new HttpError(400, "VALIDATION_FAILED", "Write instructions first.");
      // Instructions and limits only: never tools, knowledge, credentials or runs (D-052).
      return one(
        tx,
        `insert into public.agent_templates (organisation_id, name, description, instructions, limits, created_by)
         values ($1, $2, $3, $4, $5, $6) returning id, name`,
        [
          agent.organisationId,
          input.name ?? agent.name,
          agent.description,
          agent.instructions,
          JSON.stringify(Object.fromEntries(LIMIT_KEYS.map((k) => [k, agent[k]]))),
          callerOf(request).userId,
        ],
      );
    });
    return reply.code(201).send(ok(request, created));
  });

  app.delete("/agent-templates/:id", async (request) => {
    const { id } = params.parse(request.params);
    await scoped(request, async (tx) => {
      const { rows } = await tx.query(
        "delete from public.agent_templates where id = $1 and organisation_id is not null returning id",
        [id],
      );
      found(rows[0], "Template");
    });
    return ok(request, { deleted: true });
  });

  // ───────────────────────────── Agents (ZION-086, ZION-087, ZION-089) ─────────────────────────────

  app.get("/organisations/:orgId/agents", async (request) => {
    const { orgId } = orgParams.parse(request.params);
    const query = z.object({ projectId: z.uuid().optional() }).parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, orgId);
        return many(
          tx,
          `select ${AGENT_COLUMNS} ${AGENT_FROM} where a.organisation_id = $1 and ($2::uuid is null or a.project_id = $2)
           order by a.status = 'archived', a.updated_at desc limit 200`,
          [orgId, query.projectId ?? null],
        );
      }),
    );
  });

  app.get("/projects/:id/agents", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await loadProject(tx, id);
        return many(
          tx,
          `select ${AGENT_COLUMNS} ${AGENT_FROM} where a.project_id = $1 order by a.updated_at desc`,
          [id],
        );
      }),
    );
  });

  app.post("/projects/:id/agents", async (request, reply) => {
    const { id } = params.parse(request.params);
    const input = createAgentSchema.parse(request.body);
    const created = await scoped(request, async (tx) => {
      const project = await loadProject(tx, id);
      await requireManage(tx, id);
      const template = input.templateId
        ? found(
            await one<{
              instructions: string;
              description: string;
              limits: Record<string, number>;
            }>(
              tx,
              "select instructions, description, limits from public.agent_templates where id = $1",
              [input.templateId],
            ),
            "Template",
          )
        : null;
      const limits = { ...DEFAULT_LIMITS, ...(template?.limits ?? {}) };
      return one<{ id: string }>(
        tx,
        `insert into public.agents (organisation_id, project_id, environment_id, template_id, name, description, instructions,
           max_execution_seconds, max_tool_calls, max_iterations, max_token_budget, max_cost_usd, max_concurrent_runs, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) returning id`,
        [
          project.organisationId,
          id,
          input.environmentId ?? null,
          input.templateId ?? null,
          input.name,
          input.description || template?.description || "",
          template?.instructions ?? "",
          limits.maxExecutionSeconds,
          limits.maxToolCalls,
          limits.maxIterations,
          limits.maxTokenBudget,
          limits.maxCostUsd,
          limits.maxConcurrentRuns,
          callerOf(request).userId,
        ],
      );
    });
    return reply.code(201).send(ok(request, created));
  });

  app.get("/agents/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const agent = await loadAgent(tx, id);
        const role = await requireMember(tx, agent.organisationId);
        const [versions, trigger, environments, collections, models, runs, canEdit, canRun] =
          await Promise.all([
            many(
              tx,
              `select v.id, v.version, v.config_hash, v.published_at, v.published_by, pb.full_name as published_by_name,
               (select count(*)::int from public.agent_tool_permissions tp where tp.agent_version_id = v.id) as tool_count
             from public.agent_versions v left join public.profiles pb on pb.id = v.published_by
             where v.agent_id = $1 order by v.version desc limit 20`,
              [id],
            ),
            one(
              tx,
              `select kind, schedule, event_type, filters, input_template, next_run_at, last_fired_at
             from public.automation_triggers where agent_id = $1`,
              [id],
            ),
            many(
              tx,
              "select id, name, kind from public.project_environments where project_id = $1 order by created_at",
              [agent.projectId],
            ),
            many(
              tx,
              `select c.id, c.name, c.scope from public.knowledge_collections c
             join public.projects p on p.id = $1 and p.organisation_id = c.organisation_id
             where c.scope = 'organisation' or (c.scope = 'client' and c.client_id = p.client_id)
               or (c.scope = 'project' and c.project_id = p.id)
             order by c.scope, c.name`,
              [agent.projectId],
            ),
            many(
              tx,
              `select m.id, m.display_name, pr.kind as provider_kind, m.is_default from public.ai_models m
             join public.ai_providers pr on pr.id = m.provider_id
             where m.organisation_id = $1 and m.enabled and pr.status = 'active' order by m.display_name`,
              [agent.organisationId],
            ),
            many(
              tx,
              `select ${RUN_COLUMNS} ${RUN_FROM} where r.agent_id = $1 order by r.created_at desc limit 10`,
              [id],
            ),
            check(tx, "can_manage_project", agent.projectId),
            check(tx, "can_run_automation", agent.projectId),
          ]);
        const tools = agent.environmentId
          ? (
              await tx.query<ToolContext>(
                `${TOOL_CONTEXT_SQL} where t.environment_id = $1 and t.removed_at is null order by t.namespaced_name limit 200`,
                [agent.environmentId],
              )
            ).rows.map((t) => {
              const decision = policyFor(t, role);
              return {
                id: t.id,
                namespacedName: t.namespacedName,
                title: t.title,
                operationType: t.operationType,
                riskLevel: t.riskLevel,
                usable:
                  t.reviewStatus === "approved" && t.enabled && t.connectionStatus === "active",
                policy: decision.outcome,
                policyReason: decision.reason,
              };
            })
          : [];
        return {
          agent,
          versions,
          trigger: trigger ?? null,
          environments,
          collections,
          models,
          tools,
          runs,
          eventTypes: EVENT_TYPES.map((e) => ({
            id: e,
            label: EVENT_LABELS[e],
            filters: EVENT_FILTER_KEYS[e],
          })),
          permissions: { canEdit, canRun: canRun && agent.status === "active" },
        };
      }),
    );
  });

  app.patch("/agents/:id", async (request) => {
    const { id } = params.parse(request.params);
    const input = updateAgentSchema.parse(request.body);
    if (input.trigger !== undefined) {
      const parsed = triggerSchema.safeParse(input.trigger);
      if (!parsed.success) {
        throw new HttpError(
          400,
          "VALIDATION_FAILED",
          parsed.error.issues.map((i) => i.message).join(" "),
        );
      }
      input.trigger = parsed.data as never;
    }
    return ok(
      request,
      await scoped(request, async (tx) => {
        const agent = await loadAgent(tx, id);
        await requireManage(tx, agent.projectId);
        const values: Record<string, unknown> = { ...input };
        if (input.trigger !== undefined) values.trigger = JSON.stringify(input.trigger);
        if (
          input.environmentId !== undefined &&
          input.environmentId !== agent.environmentId &&
          input.toolIds === undefined
        ) {
          values.toolIds = []; // tools belong to one environment
        }
        const { clause, values: args } = updateSet(values, [
          "name",
          "description",
          "instructions",
          "environmentId",
          "modelId",
          "toolIds",
          "collectionIds",
          "trigger",
          "status",
          ...LIMIT_KEYS,
        ]);
        await tx.query(`update public.agents set ${clause} where id = $${args.length + 1}`, [
          ...args,
          id,
        ]);
        return loadAgent(tx, id);
      }),
    );
  });

  app.delete("/agents/:id", async (request) => {
    const { id } = params.parse(request.params);
    await scoped(request, async (tx) => {
      const agent = await loadAgent(tx, id);
      await requireManage(tx, agent.projectId);
      const { rows } = await tx.query("delete from public.agents where id = $1 returning id", [id]);
      if (rows.length === 0)
        throw new HttpError(409, "CONFLICT", "Archive the agent before deleting it.");
    });
    return ok(request, { deleted: true });
  });

  app.post("/agents/:id/publish", async (request) => {
    const { id } = params.parse(request.params);
    const caller = callerOf(request);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const agent = await loadAgent(tx, id);
        const role = await requireMember(tx, agent.organisationId);
        await requireManage(tx, agent.projectId);
        if (agent.status === "archived")
          throw new HttpError(409, "CONFLICT", "Restore the agent before publishing.");
        const parsed = agentConfigSchema.safeParse({
          name: agent.name,
          instructions: agent.instructions,
          modelId: agent.modelId,
          environmentId: agent.environmentId,
          toolIds: agent.toolIds,
          collectionIds: agent.collectionIds,
          trigger: agent.trigger,
          limits: Object.fromEntries(LIMIT_KEYS.map((k) => [k, Number(agent[k])])),
        });
        if (!parsed.success) {
          throw new HttpError(
            400,
            "VALIDATION_FAILED",
            parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(" "),
          );
        }
        const config: AgentConfig = parsed.data;
        if (config.toolIds.length > 0 && !config.environmentId) {
          throw new HttpError(
            400,
            "VALIDATION_FAILED",
            "Choose the environment whose tools the agent may use.",
          );
        }
        if (
          config.environmentId &&
          !(await one(tx, "select id from public.project_environments where id = $1", [
            config.environmentId,
          ]))
        ) {
          throw new HttpError(
            400,
            "VALIDATION_FAILED",
            "You cannot reach the agent's environment.",
          );
        }
        const tools = await checkTools(
          tx,
          role,
          agent.projectId,
          config.toolIds,
          config.environmentId,
        );
        if (config.collectionIds.length > 0) {
          const visible = await many<{ id: string }>(
            tx,
            `select c.id from public.knowledge_collections c join public.projects p on p.id = $2 and p.organisation_id = c.organisation_id
             where c.id = any ($1::uuid[]) and (c.scope = 'organisation' or (c.scope = 'client' and c.client_id = p.client_id)
               or (c.scope = 'project' and c.project_id = p.id))`,
            [config.collectionIds, agent.projectId],
          );
          if (visible.length !== new Set(config.collectionIds).size) {
            throw new HttpError(
              400,
              "VALIDATION_FAILED",
              "A selected knowledge collection does not apply to this project.",
            );
          }
        }
        if (
          config.modelId &&
          !(await one(tx, "select id from public.ai_models where id = $1 and enabled", [
            config.modelId,
          ]))
        ) {
          throw new HttpError(400, "VALIDATION_FAILED", "The chosen model is not enabled.");
        }
        const version = (await one<{ id: string; version: number }>(
          tx,
          `insert into public.agent_versions (organisation_id, project_id, agent_id, version, config, config_hash)
           values ($1, $2, $3, (select coalesce(max(version), 0) + 1 from public.agent_versions where agent_id = $3), $4, $5)
           returning id, version`,
          [agent.organisationId, agent.projectId, id, JSON.stringify(config), sha256(config)],
        ))!;
        for (const t of tools) {
          await tx.query(
            `insert into public.agent_tool_permissions (organisation_id, agent_version_id, tool_id, tool_name, operation_type)
             values ($1, $2, $3, $4, $5)`,
            [agent.organisationId, version.id, t.id, t.namespacedName, t.operationType],
          );
        }
        await tx.query(
          `update public.agents set current_version = $2,
             status = case when status = 'draft' then 'active'::public.agent_status else status end where id = $1`,
          [id, version.version],
        );
        await syncTrigger(
          tx,
          { kind: "agent", id, organisationId: agent.organisationId, projectId: agent.projectId },
          config.trigger,
          caller.userId,
        );
        return { version: version.version, versionId: version.id, agent: await loadAgent(tx, id) };
      }),
    );
  });

  app.post("/agents/:id/run", async (request, reply) => {
    const { id } = params.parse(request.params);
    const input = runAgentSchema.parse(request.body ?? {});
    const caller = callerOf(request);
    const run = await scoped(request, async (tx) => {
      const agent = await loadAgent(tx, id);
      if (!(await check(tx, "can_run_automation", agent.projectId))) {
        throw forbidden("Your role cannot run agents in this project.");
      }
      if (agent.status !== "active")
        throw new HttpError(409, "CONFLICT", "Publish the agent (or resume it) before running it.");
      const version = found(
        await one<{ id: string }>(
          tx,
          "select id from public.agent_versions where agent_id = $1 and version = $2",
          [id, agent.currentVersion],
        ),
        "Version",
      );
      return one<{ id: string }>(
        tx,
        `insert into public.agent_runs (organisation_id, project_id, agent_id, agent_version_id, version, trigger_kind,
           run_as, requested_by, input) values ($1, $2, $3, $4, $5, 'manual', $6, $6, $7) returning id`,
        [
          agent.organisationId,
          agent.projectId,
          id,
          version.id,
          agent.currentVersion,
          caller.userId,
          input.input,
        ],
      );
    });
    const queued = await enqueue({ name: "agent.run", id: run!.id });
    return reply.code(202).send(ok(request, { id: run!.id, queued }));
  });

  // ───────────────────────────── Agent runs (ZION-088, ZION-099) ─────────────────────────────

  app.get("/agent-runs", async (request) => {
    const q = listAgentRunsQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, q.organisationId);
        return many(
          tx,
          `select ${RUN_COLUMNS} ${RUN_FROM}
           where r.organisation_id = $1 and ($2::uuid is null or r.project_id = $2) and ($3::uuid is null or r.agent_id = $3)
             and ($4::text is null or r.status::text = $4)
           order by r.created_at desc limit $5`,
          [q.organisationId, q.projectId ?? null, q.agentId ?? null, q.status ?? null, q.limit],
        );
      }),
    );
  });

  app.get("/agent-runs/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const run = found(
          await one<{
            projectId: string;
            pendingApprovalId: string | null;
            runAs: string | null;
            requestedBy: string | null;
            status: string;
          }>(tx, `select ${RUN_COLUMNS} ${RUN_FROM} where r.id = $1`, [id]),
          "Run",
        );
        const [steps, approval, canManage] = await Promise.all([
          many(
            tx,
            `select id, ordinal, kind, title, detail, execution_id, approval_id, created_at
             from public.agent_run_steps where run_id = $1 order by ordinal`,
            [id],
          ),
          run.pendingApprovalId
            ? one(
                tx,
                `select id, status, action_summary, risk_level, expires_at from public.approval_requests where id = $1`,
                [run.pendingApprovalId],
              )
            : Promise.resolve(undefined),
          check(tx, "can_manage_project", run.projectId),
        ]);
        const userId = callerOf(request).userId;
        return {
          run,
          steps,
          approval: approval ?? null,
          permissions: {
            canCancel:
              ["queued", "running", "awaiting_approval"].includes(run.status) &&
              (canManage || run.runAs === userId || run.requestedBy === userId),
          },
        };
      }),
    );
  });

  app.post("/agent-runs/:id/cancel", async (request) => {
    const { id } = params.parse(request.params);
    await scoped(request, async (tx) => {
      found(await one(tx, "select id from public.agent_runs where id = $1", [id]), "Run");
      const { rows } = await tx.query(
        `update public.agent_runs set status = 'cancelled'
         where id = $1 and status in ('queued', 'running', 'awaiting_approval') returning id`,
        [id],
      );
      if (rows.length === 0) throw new HttpError(409, "CONFLICT", "The run has already finished.");
    });
    await enqueue({ name: "agent.run", id });
    return ok(request, { cancelled: true });
  });

  // ───────────────────────────── Workflows (ZION-092 … ZION-095) ─────────────────────────────

  app.get("/organisations/:orgId/workflows", async (request) => {
    const { orgId } = orgParams.parse(request.params);
    const query = z.object({ projectId: z.uuid().optional() }).parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, orgId);
        return many(
          tx,
          `select ${WORKFLOW_COLUMNS} ${WORKFLOW_FROM} where w.organisation_id = $1 and ($2::uuid is null or w.project_id = $2)
           order by w.status = 'archived', w.updated_at desc limit 200`,
          [orgId, query.projectId ?? null],
        );
      }),
    );
  });

  app.get("/projects/:id/workflows", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await loadProject(tx, id);
        return many(
          tx,
          `select ${WORKFLOW_COLUMNS} ${WORKFLOW_FROM} where w.project_id = $1 order by w.updated_at desc`,
          [id],
        );
      }),
    );
  });

  app.post("/projects/:id/workflows", async (request, reply) => {
    const { id } = params.parse(request.params);
    const input = createWorkflowSchema.parse(request.body);
    const created = await scoped(request, async (tx) => {
      const project = await loadProject(tx, id);
      await requireManage(tx, id);
      let definition: WorkflowDefinition = EMPTY_DEFINITION;
      if (input.exampleAgentId) {
        found(
          await one(tx, "select id from public.agents where id = $1 and project_id = $2", [
            input.exampleAgentId,
            id,
          ]),
          "Agent",
        );
        definition = supportTriageExample(input.exampleAgentId);
      }
      return one<{ id: string }>(
        tx,
        `insert into public.workflows (organisation_id, project_id, name, description, definition, created_by)
         values ($1, $2, $3, $4, $5, $6) returning id`,
        [
          project.organisationId,
          id,
          input.name,
          input.description,
          JSON.stringify(definition),
          callerOf(request).userId,
        ],
      );
    });
    return reply.code(201).send(ok(request, created));
  });

  app.get("/workflows/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const workflow = found(
          await one<WorkflowRow & Record<string, unknown>>(
            tx,
            `select ${WORKFLOW_COLUMNS}, w.definition ${WORKFLOW_FROM} where w.id = $1`,
            [id],
          ),
          "Workflow",
        );
        const [versions, trigger, agents, tools, runs, canEdit, canRun] = await Promise.all([
          many(
            tx,
            `select v.id, v.version, v.definition_hash, v.published_at, pb.full_name as published_by_name
             from public.workflow_versions v left join public.profiles pb on pb.id = v.published_by
             where v.workflow_id = $1 order by v.version desc limit 20`,
            [id],
          ),
          one(
            tx,
            `select kind, schedule, event_type, filters, next_run_at, last_fired_at from public.automation_triggers where workflow_id = $1`,
            [id],
          ),
          many(
            tx,
            `select id, name, status, current_version from public.agents where project_id = $1 and status <> 'archived' order by name`,
            [workflow.projectId],
          ),
          many(
            tx,
            `select t.id, t.namespaced_name, t.title, t.operation_type, t.risk_level, e.name as environment_name, t.input_schema
             from public.mcp_tools t join public.project_environments e on e.id = t.environment_id
             join public.mcp_connections c on c.id = t.connection_id
             where t.project_id = $1 and t.review_status = 'approved' and t.enabled and t.removed_at is null and c.status = 'active'
             order by t.namespaced_name limit 200`,
            [workflow.projectId],
          ),
          many(
            tx,
            `select ${WF_RUN_COLUMNS} ${WF_RUN_FROM} where r.workflow_id = $1 order by r.created_at desc limit 10`,
            [id],
          ),
          check(tx, "can_manage_project", workflow.projectId),
          check(tx, "can_run_automation", workflow.projectId),
        ]);
        return {
          workflow,
          problems: validateDefinition(workflow.definition).problems,
          versions,
          trigger: trigger ?? null,
          agents,
          tools,
          runs,
          eventTypes: EVENT_TYPES.map((e) => ({
            id: e,
            label: EVENT_LABELS[e],
            filters: EVENT_FILTER_KEYS[e],
          })),
          permissions: { canEdit, canRun: canRun && workflow.status === "active" },
        };
      }),
    );
  });

  app.patch("/workflows/:id", async (request) => {
    const { id } = params.parse(request.params);
    const input = updateWorkflowSchema.parse(request.body);
    let problems: string[] = [];
    const values: Record<string, unknown> = { ...input };
    if (input.definition !== undefined) {
      const checked = validateDefinition(input.definition);
      if (!checked.definition)
        throw new HttpError(400, "VALIDATION_FAILED", checked.problems.join(" "));
      problems = checked.problems;
      values.definition = JSON.stringify(checked.definition);
    }
    return ok(
      request,
      await scoped(request, async (tx) => {
        const workflow = await loadWorkflow(tx, id);
        await requireManage(tx, workflow.projectId);
        const { clause, values: args } = updateSet(values, [
          "name",
          "description",
          "definition",
          "status",
        ]);
        await tx.query(`update public.workflows set ${clause} where id = $${args.length + 1}`, [
          ...args,
          id,
        ]);
        return { workflow: await loadWorkflow(tx, id), problems };
      }),
    );
  });

  app.delete("/workflows/:id", async (request) => {
    const { id } = params.parse(request.params);
    await scoped(request, async (tx) => {
      const workflow = await loadWorkflow(tx, id);
      await requireManage(tx, workflow.projectId);
      const { rows } = await tx.query("delete from public.workflows where id = $1 returning id", [
        id,
      ]);
      if (rows.length === 0)
        throw new HttpError(409, "CONFLICT", "Archive the workflow before deleting it.");
    });
    return ok(request, { deleted: true });
  });

  app.post("/workflows/:id/publish", async (request) => {
    const { id } = params.parse(request.params);
    const caller = callerOf(request);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const workflow = await loadWorkflow(tx, id);
        const role = await requireMember(tx, workflow.organisationId);
        await requireManage(tx, workflow.projectId);
        if (workflow.status === "archived")
          throw new HttpError(409, "CONFLICT", "Restore the workflow before publishing.");
        const checked = validateDefinition(workflow.definition);
        if (!checked.definition || checked.problems.length > 0) {
          throw new HttpError(400, "VALIDATION_FAILED", checked.problems.join(" "));
        }
        const def = checked.definition;
        const problems: string[] = [];
        for (const node of def.nodes) {
          if (node.type === "agent") {
            const agent = await one<{ status: string; currentVersion: number }>(
              tx,
              "select status, current_version from public.agents where id = $1 and project_id = $2",
              [node.config.agentId, workflow.projectId],
            );
            if (!agent || agent.currentVersion === 0 || agent.status === "archived") {
              problems.push(
                `"${node.label ?? node.id}" needs a published agent from this project.`,
              );
            }
          }
        }
        const toolIds = def.nodes.flatMap((n) => (n.type === "tool" ? [n.config.toolId] : []));
        if (problems.length > 0) throw new HttpError(400, "VALIDATION_FAILED", problems.join(" "));
        await checkTools(tx, role, workflow.projectId, [...new Set(toolIds)], null);
        const version = (await one<{ id: string; version: number }>(
          tx,
          `insert into public.workflow_versions (organisation_id, project_id, workflow_id, version, definition, definition_hash)
           values ($1, $2, $3, (select coalesce(max(version), 0) + 1 from public.workflow_versions where workflow_id = $3), $4, $5)
           returning id, version`,
          [workflow.organisationId, workflow.projectId, id, JSON.stringify(def), sha256(def)],
        ))!;
        await tx.query(
          `update public.workflows set current_version = $2,
             status = case when status = 'draft' then 'active'::public.workflow_status else status end where id = $1`,
          [id, version.version],
        );
        const trigger = def.nodes.find((n) => n.type === "trigger")!;
        if (trigger.type === "trigger") {
          await syncTrigger(
            tx,
            {
              kind: "workflow",
              id,
              organisationId: workflow.organisationId,
              projectId: workflow.projectId,
            },
            trigger.config,
            caller.userId,
          );
        }
        return { version: version.version, versionId: version.id };
      }),
    );
  });

  app.post("/workflows/:id/run", async (request, reply) => {
    const { id } = params.parse(request.params);
    const input = runWorkflowSchema.parse(request.body ?? {});
    const caller = callerOf(request);
    const run = await scoped(request, async (tx) => {
      const workflow = await loadWorkflow(tx, id);
      if (!(await check(tx, "can_run_automation", workflow.projectId))) {
        throw forbidden("Your role cannot run workflows in this project.");
      }
      if (workflow.status !== "active")
        throw new HttpError(409, "CONFLICT", "Publish the workflow (or resume it) first.");
      const version = found(
        await one<{ id: string }>(
          tx,
          "select id from public.workflow_versions where workflow_id = $1 and version = $2",
          [id, workflow.currentVersion],
        ),
        "Version",
      );
      return one<{ id: string }>(
        tx,
        `insert into public.workflow_runs (organisation_id, project_id, workflow_id, workflow_version_id, version,
           trigger_kind, run_as, requested_by, input) values ($1, $2, $3, $4, $5, 'manual', $6, $6, $7) returning id`,
        [
          workflow.organisationId,
          workflow.projectId,
          id,
          version.id,
          workflow.currentVersion,
          caller.userId,
          JSON.stringify({ event: "manual", ...input.input }),
        ],
      );
    });
    const queued = await enqueue({ name: "workflow.advance", id: run!.id });
    return reply.code(202).send(ok(request, { id: run!.id, queued }));
  });

  // ───────────────────────────── Workflow runs (ZION-095 … ZION-097, ZION-099) ─────────────────────────────

  app.get("/workflow-runs", async (request) => {
    const q = listWorkflowRunsQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, q.organisationId);
        return many(
          tx,
          `select ${WF_RUN_COLUMNS} ${WF_RUN_FROM}
           where r.organisation_id = $1 and ($2::uuid is null or r.project_id = $2) and ($3::uuid is null or r.workflow_id = $3)
             and ($4::text is null or r.status::text = $4)
           order by r.created_at desc limit $5`,
          [q.organisationId, q.projectId ?? null, q.workflowId ?? null, q.status ?? null, q.limit],
        );
      }),
    );
  });

  app.get("/workflow-runs/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const run = found(
          await one<{
            projectId: string;
            status: string;
            runAs: string | null;
            requestedBy: string | null;
          }>(
            tx,
            `select ${WF_RUN_COLUMNS}, v.definition ${WF_RUN_FROM}
             join public.workflow_versions v on v.id = r.workflow_version_id where r.id = $1`,
            [id],
          ),
          "Run",
        );
        const [steps, approvals, canManage, canApprove] = await Promise.all([
          many(
            tx,
            `select id, node_id, node_type, status, attempt, output, error_message, agent_run_id, investigation_id,
               approval_request_id, workflow_approval_id, execution_id, resume_at, started_at, finished_at
             from public.workflow_run_steps where run_id = $1 order by started_at`,
            [id],
          ),
          many(
            tx,
            `select a.id, a.node_id, a.summary, a.details, a.status, a.expires_at, a.decided_at, a.decision_note,
               dp.full_name as decided_by_name
             from public.workflow_approvals a left join public.profiles dp on dp.id = a.decided_by where a.run_id = $1`,
            [id],
          ),
          check(tx, "can_manage_project", run.projectId),
          check(tx, "can_approve_response", run.projectId),
        ]);
        const userId = callerOf(request).userId;
        const involved = run.runAs === userId || run.requestedBy === userId;
        return {
          run,
          steps,
          approvals: approvals.map((a) => ({ ...a, canDecide: canApprove && !involved })),
          permissions: {
            canCancel:
              ["queued", "running", "waiting", "awaiting_approval"].includes(run.status) &&
              (canManage || involved),
            canRetry: run.status === "failed" && (canManage || involved),
          },
        };
      }),
    );
  });

  const changeRun =
    (to: "cancelled" | "queued", from: string[], message: string) =>
    async (request: FastifyRequest) => {
      const { id } = params.parse(request.params);
      await scoped(request, async (tx) => {
        found(await one(tx, "select id from public.workflow_runs where id = $1", [id]), "Run");
        const { rows } = await tx.query(
          `update public.workflow_runs set status = $2::text::public.workflow_run_status
         where id = $1 and status::text = any ($3::text[]) returning id`,
          [id, to, from],
        );
        if (rows.length === 0) throw new HttpError(409, "CONFLICT", message);
      });
      await enqueue({ name: "workflow.advance", id });
      return ok(request, { status: to });
    };
  app.post(
    "/workflow-runs/:id/cancel",
    changeRun(
      "cancelled",
      ["queued", "running", "waiting", "awaiting_approval"],
      "The run has already finished.",
    ),
  );
  app.post(
    "/workflow-runs/:id/retry",
    changeRun("queued", ["failed"], "Only a failed run can be retried."),
  );

  // ───────────────────────────── Workflow approvals (ZION-096) ─────────────────────────────

  app.get("/workflow-approvals", async (request) => {
    const q = organisationScopeQuery
      .extend({
        status: z.enum(["pending", "approved", "rejected", "expired", "cancelled"]).optional(),
      })
      .parse(request.query);
    const userId = callerOf(request).userId;
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, q.organisationId);
        const rows = await many<{
          projectId: string;
          runAs: string | null;
          requestedBy: string | null;
          status: string;
        }>(
          tx,
          `select a.id, a.project_id, p.name as project_name, a.run_id, a.node_id, a.summary, a.details, a.status,
             a.expires_at, a.created_at, a.decided_at, a.decision_note, w.name as workflow_name, r.run_as, r.requested_by,
             ru.full_name as run_as_name, private.can_approve_response(a.project_id) as can_approve
           from public.workflow_approvals a
           join public.workflow_runs r on r.id = a.run_id
           join public.workflows w on w.id = r.workflow_id
           join public.projects p on p.id = a.project_id
           left join public.profiles ru on ru.id = r.run_as
           where a.organisation_id = $1 and ($2::text is null or a.status = $2)
           order by a.created_at desc limit 100`,
          [q.organisationId, q.status ?? null],
        );
        return rows.map((r) => ({
          ...r,
          canDecide:
            (r as unknown as { canApprove: boolean }).canApprove &&
            r.runAs !== userId &&
            r.requestedBy !== userId &&
            r.status === "pending",
        }));
      }),
    );
  });

  const decide = (status: "approved" | "rejected") => async (request: FastifyRequest) => {
    const { id } = params.parse(request.params);
    const { note } = decisionNoteSchema.parse(request.body ?? {});
    const runId = await scoped(request, async (tx) => {
      const a = found(
        await one<{ runId: string; status: string }>(
          tx,
          "select run_id, status from public.workflow_approvals where id = $1",
          [id],
        ),
        "Approval",
      );
      if (a.status !== "pending")
        throw new HttpError(409, "CONFLICT", "This approval was already decided.");
      await tx.query(
        "update public.workflow_approvals set status = $2, decision_note = $3 where id = $1",
        [id, status, note ?? null],
      );
      return a.runId;
    });
    await enqueue({ name: "workflow.advance", id: runId });
    return ok(request, { status });
  };
  app.post("/workflow-approvals/:id/approve", decide("approved"));
  app.post("/workflow-approvals/:id/reject", decide("rejected"));

  // ───────────────────────────── Notifications (ZION-098) ─────────────────────────────

  app.get("/notifications", async (request) => {
    const q = notificationsQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, q.organisationId);
        const [items, unread] = await Promise.all([
          many(
            tx,
            `select id, project_id, kind, title, body, link, read_at, created_at from public.notifications
             where organisation_id = $1 and ($2::boolean is null or (read_at is null) = $2)
             order by created_at desc limit $3`,
            [q.organisationId, q.unread === undefined ? null : q.unread === "true", q.limit],
          ),
          one<{ n: number }>(
            tx,
            "select count(*)::int as n from public.notifications where organisation_id = $1 and read_at is null",
            [q.organisationId],
          ),
        ]);
        return { items, unread: unread?.n ?? 0 };
      }),
    );
  });

  app.post("/notifications/read", async (request) => {
    const input = markNotificationsSchema.parse(request.body);
    const updated = await scoped(request, async (tx) => {
      await requireMember(tx, input.organisationId);
      const { rows } = await tx.query(
        `update public.notifications set read_at = now()
         where organisation_id = $1 and read_at is null and ($2::boolean or id = any ($3::uuid[])) returning id`,
        [input.organisationId, input.all === true, input.ids ?? []],
      );
      return rows.length;
    });
    return ok(request, { updated });
  });

  app.get("/notification-preferences", async (request) => {
    const { organisationId } = organisationScopeQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, organisationId);
        const rows = await many<{ kind: string }>(
          tx,
          "select kind from public.notification_preferences where organisation_id = $1 and muted",
          [organisationId],
        );
        return { muted: rows.map((r) => r.kind) };
      }),
    );
  });

  app.put("/notification-preferences", async (request) => {
    const input = notificationPreferencesSchema.parse(request.body);
    const userId = callerOf(request).userId;
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, input.organisationId);
        await tx.query(
          "delete from public.notification_preferences where organisation_id = $1 and user_id = $2",
          [input.organisationId, userId],
        );
        for (const kind of new Set(input.muted)) {
          await tx.query(
            "insert into public.notification_preferences (organisation_id, user_id, kind, muted) values ($1, $2, $3, true)",
            [input.organisationId, userId, kind],
          );
        }
        return { muted: [...new Set(input.muted)] };
      }),
    );
  });

  // ───────────────────────────── Monitoring (ZION-099) ─────────────────────────────

  app.get("/organisations/:orgId/automation/summary", async (request) => {
    const { orgId } = orgParams.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, orgId);
        const [agentRuns, workflowRuns, failures, pending] = await Promise.all([
          many(
            tx,
            `select status, count(*)::int as count, coalesce(sum(cost_usd), 0)::float8 as cost_usd,
               coalesce(avg(elapsed_ms) filter (where finished_at is not null), 0)::float8 as avg_ms
             from public.agent_runs where organisation_id = $1 and created_at > now() - interval '7 days' group by status`,
            [orgId],
          ),
          many(
            tx,
            `select status, count(*)::int as count,
               coalesce(avg(extract(epoch from finished_at - started_at)) filter (where finished_at is not null), 0)::float8 as avg_seconds
             from public.workflow_runs where organisation_id = $1 and created_at > now() - interval '7 days' group by status`,
            [orgId],
          ),
          many(
            tx,
            `(select 'agent' as kind, r.id, a.name, r.error_message, r.finished_at from public.agent_runs r
               join public.agents a on a.id = r.agent_id
               where r.organisation_id = $1 and r.status in ('failed', 'timed_out') order by r.finished_at desc nulls last limit 5)
             union all
             (select 'workflow' as kind, r.id, w.name, r.error_message, r.finished_at from public.workflow_runs r
               join public.workflows w on w.id = r.workflow_id
               where r.organisation_id = $1 and r.status = 'failed' order by r.finished_at desc nulls last limit 5)`,
            [orgId],
          ),
          one<{ tools: number; workflow: number }>(
            tx,
            `select (select count(*)::int from public.approval_requests where organisation_id = $1 and status = 'pending'
                       and (agent_run_id is not null or workflow_run_id is not null)) as tools,
                    (select count(*)::int from public.workflow_approvals where organisation_id = $1 and status = 'pending') as workflow`,
            [orgId],
          ),
        ]);
        return {
          agentRuns,
          workflowRuns,
          failures,
          pendingApprovals: pending ?? { tools: 0, workflow: 0 },
        };
      }),
    );
  });

  /**
   * What is waiting for a person in this organisation: counts for the navigation badges and the
   * dashboard. Counted as the caller, so each number covers only the records they can see.
   */
  app.get("/organisations/:orgId/attention", async (request) => {
    const { orgId } = orgParams.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, orgId);
        return one(
          tx,
          `select
             (select count(*)::int from public.notifications where organisation_id = $1 and read_at is null) as unread_notifications,
             (select count(*)::int from public.approval_requests where organisation_id = $1 and status = 'pending') as tool_approvals,
             (select count(*)::int from public.workflow_approvals where organisation_id = $1 and status = 'pending') as workflow_approvals,
             (select count(*)::int from public.response_drafts where organisation_id = $1 and status = 'pending_approval') as reply_approvals,
             (select count(*)::int from public.code_change_proposals where organisation_id = $1 and status = 'proposed') as code_proposals,
             (select count(*)::int from public.support_tickets where organisation_id = $1 and status not in ('resolved', 'closed')) as open_tickets,
             (select count(*)::int from public.support_tickets where organisation_id = $1 and status = 'awaiting_review') as tickets_awaiting_review,
             (select count(*)::int from public.investigations where organisation_id = $1 and status in ('queued', 'running')) as running_investigations`,
          [orgId],
        );
      }),
    );
  });
}
