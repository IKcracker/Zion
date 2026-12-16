import { can, MCP_TOKEN_MAX_DAYS, signMcpToken, type OrgRole } from "@zion/auth";
import type { Queryable } from "@zion/database";
import { forbidden, HttpError, ok } from "@zion/http";
import {
  decideApproval,
  discoverTools,
  executeTool,
  namespaceFrom,
  policyFor,
  testConnection,
  type ToolContext,
} from "@zion/mcp";
import {
  assertSafeUrl,
  canApprove,
  credentialContext,
  EgressError,
  redactValue,
  type EgressPolicy,
} from "@zion/security";
import {
  createMcpConnectionSchema,
  createMcpTokenSchema,
  credentialInputSchema,
  executeToolSchema,
  idSchema,
  listApprovalsQuery,
  listExecutionsQuery,
  listMcpConnectionsQuery,
  organisationScopeQuery,
  rejectApprovalSchema,
  updateMcpConnectionSchema,
  updateToolPolicySchema,
} from "@zion/validators";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { callerOf, found, requireMember } from "../lib/access";
import type { ApiDeps } from "../lib/context";
import { decodeCursor, encodeCursor } from "../lib/cursor";
import { many, one, updateSet } from "../lib/sql";

const CONNECTION_COLUMNS = `c.id, c.organisation_id, c.project_id, c.environment_id, c.name, c.namespace,
  c.description, c.url, c.transport, c.auth_type, c.status, c.timeout_ms, c.rate_limit_per_minute,
  c.protocol_version, c.server_name, c.server_version, c.capabilities, c.instructions, c.health_status,
  c.last_checked_at, c.last_latency_ms, c.last_error, c.last_discovered_at, c.tool_count, c.created_by,
  c.created_at, c.updated_at, p.name as project_name, e.name as environment_name,
  e.kind as environment_kind, cr.kind as credential_kind, cr.header_name as credential_header,
  cr.created_at as credential_created_at, cr.rotated_at as credential_rotated_at,
  private.can_configure_mcp(c.organisation_id, c.project_id) as can_configure`;
const CONNECTION_FROM = `from public.mcp_connections c
  join public.projects p on p.id = c.project_id
  join public.project_environments e on e.id = c.environment_id
  left join public.credential_references cr on cr.id = c.credential_id`;

const TOOL_COLUMNS = `t.id, t.connection_id, t.name, t.namespaced_name, t.title, t.description,
  t.input_schema, t.output_schema, t.annotations, t.schema_hash, t.version, t.risk_level,
  t.operation_type, t.approval_required, t.policy_mode, t.review_status, t.enabled, t.reviewed_by,
  t.reviewed_at, t.last_discovered_at, t.removed_at, t.created_at`;

const EXECUTION_COLUMNS = `x.id, x.organisation_id, x.project_id, x.environment_id, x.connection_id,
  x.tool_id, x.tool_name, x.tool_version, x.requested_by, x.channel, x.status, x.decision,
  x.decision_code, x.decision_reason, x.arguments, x.is_error, x.error_code, x.error_message,
  x.request_id, x.started_at, x.finished_at, x.duration_ms, x.created_at,
  rp.full_name as requested_by_name, rp.email as requested_by_email`;

const APPROVAL_COLUMNS = `a.id, a.organisation_id, a.project_id, a.environment_id, a.connection_id,
  a.tool_id, a.execution_id, a.requested_by, a.channel, a.action_summary, a.risk_level,
  a.operation_type, a.arguments, a.arguments_hash, a.tool_version, a.policy_code, a.policy_reason,
  case when a.status = 'pending' and a.expires_at <= now() then 'expired'::public.approval_status
       else a.status end as status,
  a.expires_at, a.decided_by, a.decided_at, a.rejection_reason, a.created_at,
  t.namespaced_name as tool_name, pj.name as project_name, e.name as environment_name,
  e.kind as environment_kind, rp.full_name as requested_by_name, rp.email as requested_by_email,
  dp.full_name as decided_by_name, a.agent_run_id, a.workflow_run_id`;
const APPROVAL_FROM = `from public.approval_requests a
  join public.mcp_tools t on t.id = a.tool_id
  join public.projects pj on pj.id = a.project_id
  join public.project_environments e on e.id = a.environment_id
  left join public.profiles rp on rp.id = a.requested_by
  left join public.profiles dp on dp.id = a.decided_by`;

const params = z.object({ id: idSchema });

interface ConnectionRow {
  id: string;
  organisationId: string;
  projectId: string;
  environmentId: string;
  name: string;
  authType: string;
  credentialKind: string | null;
  healthStatus: string;
  lastDiscoveredAt: string | null;
  canConfigure: boolean;
}

async function loadConnection(tx: Queryable, id: string) {
  const connection = found(
    await one<ConnectionRow>(
      tx,
      `select ${CONNECTION_COLUMNS} ${CONNECTION_FROM} where c.id = $1`,
      [id],
    ),
    "Connection",
  );
  const role = await requireMember(tx, connection.organisationId);
  return { connection, role };
}

async function loadConfigurableConnection(tx: Queryable, id: string) {
  const loaded = await loadConnection(tx, id);
  if (!loaded.connection.canConfigure) throw forbidden();
  return loaded;
}

function checkUrl(url: string, egress: EgressPolicy) {
  try {
    assertSafeUrl(url, egress);
  } catch (error) {
    if (error instanceof EgressError) throw new HttpError(400, "EGRESS_BLOCKED", error.message);
    throw error;
  }
}

/** Effective decision for the caller, shown next to each tool in the registry. */
function withEffectivePolicy(
  tool: Record<string, unknown>,
  ctx: Pick<ToolContext, "connectionStatus" | "environmentKind" | "productionWritesEnabled">,
  role: OrgRole,
) {
  const decision = policyFor(
    {
      ...ctx,
      enabled: tool.enabled,
      reviewStatus: tool.reviewStatus,
      removedAt: tool.removedAt,
      riskLevel: tool.riskLevel,
      operationType: tool.operationType,
      approvalRequired: tool.approvalRequired,
      policyMode: tool.policyMode,
    } as ToolContext,
    role,
  );
  return { ...tool, effectivePolicy: { outcome: decision.outcome, reason: decision.reason } };
}

export async function mcpRoutes(app: FastifyInstance, deps: ApiDeps) {
  const { db, mcp } = deps;
  const scoped = <T>(request: FastifyRequest, fn: (tx: Queryable) => Promise<T>) =>
    db.asUser(callerOf(request), fn);

  /** Encrypts and stores a new credential reference for a connection's environment. */
  async function createCredential(
    tx: Queryable,
    scope: { organisationId: string; projectId: string; environmentId: string; name: string },
    input: { authType: "bearer" | "api_key"; secret: string; headerName?: string },
    userId: string,
  ): Promise<string> {
    if (!mcp.vault) {
      throw new HttpError(503, "SERVICE_UNAVAILABLE", "The credential vault is not configured.");
    }
    const ref = await one<{ id: string }>(
      tx,
      `insert into public.credential_references (organisation_id, project_id, environment_id, name,
         kind, header_name, created_by)
       values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [
        scope.organisationId,
        scope.projectId,
        scope.environmentId,
        `${scope.name} credential`.slice(0, 120),
        input.authType,
        input.authType === "api_key" ? input.headerName : null,
        userId,
      ],
    );
    await storeSecret(tx, scope.organisationId, ref!.id, input.secret);
    return ref!.id;
  }

  async function storeSecret(
    tx: Queryable,
    organisationId: string,
    credentialId: string,
    secret: string,
  ) {
    const sealed = mcp.vault!.encrypt(secret, credentialContext(organisationId, credentialId));
    await tx.query("select private.store_credential_secret($1, $2, $3)", [
      credentialId,
      sealed.envelope,
      sealed.keyId,
    ]);
  }

  // ── Connections (ZION-028) ────────────────────────────────────
  app.get("/mcp-connections", async (request) => {
    const query = listMcpConnectionsQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, query.organisationId);
        return many(
          tx,
          `select ${CONNECTION_COLUMNS} ${CONNECTION_FROM}
           where c.organisation_id = $1 and ($2::uuid is null or c.project_id = $2)
           order by p.name, c.name`,
          [query.organisationId, query.projectId ?? null],
        );
      }),
    );
  });

  app.post("/projects/:id/mcp-connections", async (request, reply) => {
    const { id: projectId } = params.parse(request.params);
    const input = createMcpConnectionSchema.parse(request.body);
    checkUrl(input.url, mcp.egress);
    const caller = callerOf(request);
    const connection = await scoped(request, async (tx) => {
      const env = found(
        await one<{ organisationId: string; projectId: string; id: string }>(
          tx,
          `select id, organisation_id, project_id from public.project_environments
           where id = $1 and project_id = $2`,
          [input.environmentId, projectId],
        ),
        "Environment",
      );
      await requireMember(tx, env.organisationId);
      const allowed = await one<{ ok: boolean }>(
        tx,
        "select private.can_configure_mcp($1, $2) as ok",
        [env.organisationId, projectId],
      );
      if (!allowed?.ok) throw forbidden();
      const scope = {
        organisationId: env.organisationId,
        projectId,
        environmentId: env.id,
        name: input.name,
      };
      const credentialId =
        input.credential.authType === "none"
          ? null
          : await createCredential(tx, scope, input.credential, caller.userId);
      const created = await one<{ id: string }>(
        tx,
        `insert into public.mcp_connections (organisation_id, project_id, environment_id, name,
           namespace, description, url, auth_type, credential_id, timeout_ms, rate_limit_per_minute,
           created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning id`,
        [
          env.organisationId,
          projectId,
          env.id,
          input.name,
          input.namespace ?? namespaceFrom(input.name),
          input.description,
          input.url,
          input.credential.authType,
          credentialId,
          input.timeoutMs,
          input.rateLimitPerMinute,
          caller.userId,
        ],
      );
      return (await loadConnection(tx, created!.id)).connection;
    });
    return reply.code(201).send(ok(request, connection));
  });

  app.get("/mcp-connections/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => (await loadConnection(tx, id)).connection),
    );
  });

  app.patch("/mcp-connections/:id", async (request) => {
    const { id } = params.parse(request.params);
    const input = updateMcpConnectionSchema.parse(request.body);
    if (input.url) checkUrl(input.url, mcp.egress);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const { role } = await loadConfigurableConnection(tx, id);
        if (input.url) {
          // A stored credential is sent to the connection's address: moving it to another host
          // needs someone who may manage credentials (S-5).
          const current = await one<{ url: string; credentialId: string | null }>(
            tx,
            "select url, credential_id from public.mcp_connections where id = $1",
            [id],
          );
          if (
            current?.credentialId &&
            new URL(current.url).host !== new URL(input.url).host &&
            !can(role, "credentials.manage")
          ) {
            throw forbidden(
              "Only owners and admins can move a connection with a stored credential to another host.",
            );
          }
        }
        const { clause, values } = updateSet(input, [
          "name",
          "description",
          "url",
          "timeoutMs",
          "rateLimitPerMinute",
        ]);
        if (clause) {
          // A new endpoint must be tested and activated again.
          const reset = input.url
            ? ", status = 'draft', health_status = 'unknown', last_error = null"
            : "";
          await tx.query(
            `update public.mcp_connections set ${clause}${reset} where id = $${values.length + 1}`,
            [...values, id],
          );
        }
        return (await loadConnection(tx, id)).connection;
      }),
    );
  });

  // Replace or rotate the credential (ZION-026). Write-only: the secret is never returned.
  app.put("/mcp-connections/:id/credential", async (request) => {
    const { id } = params.parse(request.params);
    const input = credentialInputSchema.parse(request.body);
    const caller = callerOf(request);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const { connection } = await loadConfigurableConnection(tx, id);
        const current = await one<{ credentialId: string | null; kind: string | null }>(
          tx,
          `select c.credential_id, cr.kind from public.mcp_connections c
           left join public.credential_references cr on cr.id = c.credential_id where c.id = $1`,
          [id],
        );
        let credentialId: string | null = null;
        if (input.authType !== "none") {
          if (current?.credentialId && current.kind === input.authType) {
            credentialId = current.credentialId;
            await tx.query(
              "update public.credential_references set header_name = $2 where id = $1",
              [credentialId, input.authType === "api_key" ? input.headerName : null],
            );
            if (!mcp.vault) {
              throw new HttpError(
                503,
                "SERVICE_UNAVAILABLE",
                "The credential vault is not configured.",
              );
            }
            await storeSecret(tx, connection.organisationId, credentialId, input.secret);
          } else {
            credentialId = await createCredential(tx, connection, input, caller.userId);
          }
        }
        await tx.query(
          `update public.mcp_connections set auth_type = $2, credential_id = $3,
             health_status = 'unknown' where id = $1`,
          [id, input.authType, credentialId],
        );
        if (current?.credentialId && current.credentialId !== credentialId) {
          await tx.query("delete from public.credential_references where id = $1", [
            current.credentialId,
          ]);
        }
        return (await loadConnection(tx, id)).connection;
      }),
    );
  });

  // ── Test, discover, activate, disable (ZION-029/030/031) ──────
  app.post("/mcp-connections/:id/test", async (request) => {
    const { id } = params.parse(request.params);
    return ok(request, await testConnection(mcp, callerOf(request), id));
  });

  app.post("/mcp-connections/:id/discover", async (request) => {
    const { id } = params.parse(request.params);
    return ok(request, await discoverTools(mcp, callerOf(request), id));
  });

  app.post("/mcp-connections/:id/activate", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const { connection } = await loadConfigurableConnection(tx, id);
        if (connection.healthStatus !== "healthy" && connection.healthStatus !== "degraded") {
          throw new HttpError(
            409,
            "CONFLICT",
            "Run a successful connection test before activating.",
          );
        }
        if (!connection.lastDiscoveredAt) {
          throw new HttpError(409, "CONFLICT", "Discover the server's tools before activating.");
        }
        await tx.query("update public.mcp_connections set status = 'active' where id = $1", [id]);
        return (await loadConnection(tx, id)).connection;
      }),
    );
  });

  app.post("/mcp-connections/:id/disable", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await loadConfigurableConnection(tx, id);
        await tx.query("update public.mcp_connections set status = 'disabled' where id = $1", [id]);
        return (await loadConnection(tx, id)).connection;
      }),
    );
  });

  app.get("/mcp-connections/:id/health", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await loadConnection(tx, id);
        return many(
          tx,
          `select h.id, h.status, h.latency_ms, h.protocol_version, h.error, h.source, h.checked_at,
             p.full_name as checked_by_name
           from public.mcp_health_checks h left join public.profiles p on p.id = h.checked_by
           where h.connection_id = $1 order by h.checked_at desc limit 20`,
          [id],
        );
      }),
    );
  });

  // ── Tool registry and policies (ZION-032/033) ─────────────────
  app.get("/mcp-connections/:id/tools", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const { connection, role } = await loadConnection(tx, id);
        const ctx = await one<
          Pick<ToolContext, "connectionStatus" | "environmentKind" | "productionWritesEnabled">
        >(
          tx,
          `select c.status as connection_status, e.kind as environment_kind,
             e.production_writes_enabled
           from public.mcp_connections c join public.project_environments e on e.id = c.environment_id
           where c.id = $1`,
          [connection.id],
        );
        const tools = await many(
          tx,
          `select ${TOOL_COLUMNS} from public.mcp_tools t where t.connection_id = $1
           order by t.removed_at nulls first, t.namespaced_name`,
          [id],
        );
        return tools.map((tool) => withEffectivePolicy(tool, ctx!, role));
      }),
    );
  });

  app.get("/mcp-tools/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const tool = found(
          await one<{ organisationId: string }>(
            tx,
            `select ${TOOL_COLUMNS}, t.organisation_id from public.mcp_tools t where t.id = $1`,
            [id],
          ),
          "Tool",
        );
        await requireMember(tx, tool.organisationId);
        const versions = await many(
          tx,
          `select version, schema_hash, description, input_schema, output_schema, annotations, discovered_at
           from public.mcp_tool_versions where tool_id = $1 order by version desc limit 20`,
          [id],
        );
        return { ...tool, versions };
      }),
    );
  });

  app.patch("/mcp-tools/:id/policy", async (request) => {
    const { id } = params.parse(request.params);
    const input = updateToolPolicySchema.parse(request.body);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const tool = found(
          await one<{
            organisationId: string;
            projectId: string;
            reviewStatus: string;
            canConfigure: boolean;
          }>(
            tx,
            `select organisation_id, project_id, review_status,
               private.can_configure_mcp(organisation_id, project_id) as can_configure
             from public.mcp_tools where id = $1`,
            [id],
          ),
          "Tool",
        );
        const role = await requireMember(tx, tool.organisationId);
        if (!tool.canConfigure) throw forbidden();
        // Approving a tool, or changing how a reviewed tool is classified, decides whether its
        // calls need approval: owners and admins only (S-4). Others may enable, disable or reject.
        const reclassifies = (
          ["riskLevel", "operationType", "approvalRequired", "policyMode"] as const
        ).some((key) => input[key] !== undefined);
        const reviewStatus = input.reviewStatus ?? tool.reviewStatus;
        if (
          !["owner", "admin"].includes(role) &&
          (input.reviewStatus === "approved" || (reclassifies && reviewStatus === "approved"))
        ) {
          throw forbidden(
            "Only owners and admins can approve a tool or change a reviewed tool's policy.",
          );
        }
        if (input.enabled && reviewStatus !== "approved") {
          throw new HttpError(409, "CONFLICT", "Approve the tool before enabling it.");
        }
        const values = {
          ...input,
          ...(input.reviewStatus === "rejected" ? { enabled: false } : {}),
        };
        const { clause, values: params_ } = updateSet(values, [
          "reviewStatus",
          "enabled",
          "riskLevel",
          "operationType",
          "approvalRequired",
          "policyMode",
        ]);
        await tx.query(`update public.mcp_tools set ${clause} where id = $${params_.length + 1}`, [
          ...params_,
          id,
        ]);
        return one(tx, `select ${TOOL_COLUMNS} from public.mcp_tools t where t.id = $1`, [id]);
      }),
    );
  });

  // ── Execution (ZION-034/035) ──────────────────────────────────
  app.post("/mcp-tools/:id/execute", async (request, reply) => {
    const { id } = params.parse(request.params);
    const input = executeToolSchema.parse(request.body ?? {});
    const outcome = await executeTool(mcp, {
      caller: callerOf(request),
      tool: { toolId: id },
      arguments: input.arguments,
      channel: "rest",
    });
    if (outcome.status === "denied") {
      throw new HttpError(403, "FORBIDDEN", outcome.reason, {
        details: { executionId: outcome.executionId, code: outcome.code },
      });
    }
    return reply
      .code(outcome.status === "awaiting_approval" ? 202 : 200)
      .send(ok(request, outcome));
  });

  app.get("/mcp-executions", async (request) => {
    const query = listExecutionsQuery.parse(request.query);
    return await scoped(request, async (tx) => {
      await requireMember(tx, query.organisationId);
      const values: unknown[] = [
        query.organisationId,
        query.connectionId ?? null,
        query.toolId ?? null,
        query.status ?? null,
        query.limit + 1,
      ];
      let keyset = "";
      if (query.cursor) {
        values.push(...decodeCursor(query.cursor));
        keyset = "and (x.created_at, x.id) < ($6::timestamptz, $7::uuid)";
      }
      const rows = await many<{ id: string; createdAt: Date }>(
        tx,
        `select ${EXECUTION_COLUMNS} from public.mcp_executions x
         left join public.profiles rp on rp.id = x.requested_by
         where x.organisation_id = $1 and ($2::uuid is null or x.connection_id = $2)
           and ($3::uuid is null or x.tool_id = $3)
           and ($4::public.mcp_execution_status is null or x.status = $4) ${keyset}
         order by x.created_at desc, x.id desc limit $5`,
        values,
      );
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      const nextCursor =
        rows.length > query.limit && last ? encodeCursor(last.createdAt, last.id) : null;
      return ok(request, page, { nextCursor });
    });
  });

  app.get("/mcp-executions/:id", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const execution = found(
          await one<{ organisationId: string }>(
            tx,
            `select ${EXECUTION_COLUMNS}, x.result from public.mcp_executions x
             left join public.profiles rp on rp.id = x.requested_by where x.id = $1`,
            [id],
          ),
          "Execution",
        );
        await requireMember(tx, execution.organisationId);
        return execution;
      }),
    );
  });

  // ── Approvals (ZION-038) ──────────────────────────────────────
  const decorateApproval = (row: Record<string, unknown>, role: OrgRole, userId: string) => {
    const canDecide =
      row.status === "pending" &&
      canApprove({
        approverRole: role,
        approverId: userId,
        requesterId: String(row.requestedBy ?? ""),
        environmentKind: String(row.environmentKind),
        automated: Boolean(row.agentRunId || row.workflowRunId),
      }).ok;
    // The approver and the requester see exactly what will run; other members see the arguments
    // with secrets masked (D-070).
    const full = canDecide || row.requestedBy === userId;
    return { ...row, arguments: full ? row.arguments : redactValue(row.arguments), canDecide };
  };

  app.get("/approvals", async (request) => {
    const query = listApprovalsQuery.parse(request.query);
    const caller = callerOf(request);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const role = await requireMember(tx, query.organisationId);
        const rows = await many(
          tx,
          `select ${APPROVAL_COLUMNS} ${APPROVAL_FROM}
           where a.organisation_id = $1 and ($2::text is null or
             (case when a.status = 'pending' and a.expires_at <= now() then 'expired'
                   else a.status::text end) = $2)
           order by (a.status = 'pending' and a.expires_at > now()) desc, a.created_at desc limit $3`,
          [query.organisationId, query.status ?? null, query.limit],
        );
        return rows.map((row) => decorateApproval(row, role, caller.userId));
      }),
    );
  });

  app.get("/approvals/:id", async (request) => {
    const { id } = params.parse(request.params);
    const caller = callerOf(request);
    return ok(
      request,
      await scoped(request, async (tx) => {
        const row = found(
          await one<{ organisationId: string; executionId: string }>(
            tx,
            `select ${APPROVAL_COLUMNS} ${APPROVAL_FROM} where a.id = $1`,
            [id],
          ),
          "Approval request",
        );
        const role = await requireMember(tx, row.organisationId);
        const execution = await one(
          tx,
          `select ${EXECUTION_COLUMNS}, x.result from public.mcp_executions x
           left join public.profiles rp on rp.id = x.requested_by where x.id = $1`,
          [row.executionId],
        );
        return { ...decorateApproval(row, role, caller.userId), execution };
      }),
    );
  });

  // An approval raised by an agent or workflow run resumes that run in the worker (D-054).
  const resume = async (result: { agentRunId?: string | null; workflowRunId?: string | null }) => {
    try {
      if (result.agentRunId)
        await deps.automation.enqueue({ name: "agent.run", id: result.agentRunId });
      else if (result.workflowRunId) {
        await deps.automation.enqueue({ name: "workflow.advance", id: result.workflowRunId });
      }
    } catch (error) {
      app.log.warn({ err: (error as Error).message }, "automation resume not queued");
    }
    return result;
  };

  app.post("/approvals/:id/approve", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await resume(await decideApproval(mcp, callerOf(request), id, { approve: true })),
    );
  });

  app.post("/approvals/:id/reject", async (request) => {
    const { id } = params.parse(request.params);
    const input = rejectApprovalSchema.parse(request.body ?? {});
    return ok(
      request,
      await resume(
        await decideApproval(mcp, callerOf(request), id, {
          approve: false,
          reason: input.reason ?? undefined,
        }),
      ),
    );
  });

  // ── External MCP client tokens (ZION-037) ─────────────────────
  const TOKEN_COLUMNS = `r.id, r.organisation_id, r.project_id, r.environment_id, r.user_id, r.name,
    r.scopes, r.expires_at, r.last_used_at, r.revoked_at, r.created_at, p.name as project_name,
    e.name as environment_name, e.kind as environment_kind, u.full_name as user_name,
    u.email as user_email`;
  const TOKEN_FROM = `from public.external_client_registrations r
    join public.projects p on p.id = r.project_id
    join public.project_environments e on e.id = r.environment_id
    left join public.profiles u on u.id = r.user_id`;

  app.get("/mcp-tokens", async (request) => {
    const query = organisationScopeQuery.parse(request.query);
    return ok(
      request,
      await scoped(request, async (tx) => {
        await requireMember(tx, query.organisationId);
        return many(
          tx,
          `select ${TOKEN_COLUMNS} ${TOKEN_FROM} where r.organisation_id = $1
           order by r.revoked_at nulls first, r.created_at desc limit 200`,
          [query.organisationId],
        );
      }),
    );
  });

  app.post("/projects/:id/mcp-tokens", async (request, reply) => {
    const { id: projectId } = params.parse(request.params);
    const input = createMcpTokenSchema.parse(request.body);
    const secret = deps.mcpTokenSecret;
    if (!secret) {
      throw new HttpError(503, "SERVICE_UNAVAILABLE", "MCP access tokens are not configured.");
    }
    const caller = callerOf(request);
    const created = await scoped(request, async (tx) => {
      const env = found(
        await one<{ organisationId: string }>(
          tx,
          "select organisation_id from public.project_environments where id = $1 and project_id = $2",
          [input.environmentId, projectId],
        ),
        "Environment",
      );
      const role = await requireMember(tx, env.organisationId);
      if (!can(role, "tools.read")) throw forbidden("Your role cannot use MCP tools.");
      if (input.scopes.includes("actions:propose") && !can(role, "tools.write")) {
        throw forbidden("Your role cannot propose actions.");
      }
      const scopes = [...new Set(input.scopes)];
      const registration = await one<{ id: string; expiresAt: Date }>(
        tx,
        `insert into public.external_client_registrations (organisation_id, project_id,
           environment_id, user_id, name, scopes, expires_at)
         values ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $7)) returning id, expires_at`,
        [
          env.organisationId,
          projectId,
          input.environmentId,
          caller.userId,
          input.name,
          scopes,
          Math.min(input.expiresInDays, MCP_TOKEN_MAX_DAYS),
        ],
      );
      const token = await signMcpToken(secret, {
        tokenId: registration!.id,
        userId: caller.userId,
        organisationId: env.organisationId,
        projectId,
        environmentId: input.environmentId,
        scopes,
        expiresAt: new Date(registration!.expiresAt),
      });
      const row = await one(tx, `select ${TOKEN_COLUMNS} ${TOKEN_FROM} where r.id = $1`, [
        registration!.id,
      ]);
      return { registration: row, token };
    });
    // The token is shown once. Only its id (jti) is stored.
    return reply.code(201).send(
      ok(request, {
        ...created,
        gatewayUrl: `${deps.mcpGatewayUrl.replace(/\/+$/, "")}/projects/${projectId}/mcp`,
      }),
    );
  });

  app.post("/mcp-tokens/:id/revoke", async (request) => {
    const { id } = params.parse(request.params);
    return ok(
      request,
      await scoped(request, async (tx) => {
        found(
          await one(
            tx,
            `update public.external_client_registrations set revoked_at = now()
             where id = $1 and revoked_at is null returning id`,
            [id],
          ),
          "Active token",
        );
        return one(tx, `select ${TOKEN_COLUMNS} ${TOKEN_FROM} where r.id = $1`, [id]);
      }),
    );
  });
}
