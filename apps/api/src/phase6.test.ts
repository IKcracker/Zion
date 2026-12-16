/**
 * Phase 6 acceptance (ZION-085 … ZION-099): configure agents with permitted tools, publish versions,
 * run them manually and on schedules, run event-driven workflows with conditions and approvals, and
 * recover failed or interrupted runs without repeating external writes. Mock tests: PGlite, the
 * simulated model and the synthetic MCP server; worker jobs run inline through the same functions
 * the worker calls.
 */
import { randomBytes } from "node:crypto";

import { runAgent, type AutomationJob } from "@zion/agents";
import { SimulatedProvider } from "@zion/ai";
import { createTokenVerifier } from "@zion/auth";
import { createTestDatabase, type TestDatabase } from "@zion/database/testing";
import { startSyntheticServer, type SyntheticServerHandle } from "@zion/mcp";
import { createGuardedFetch, createVault, type EgressPolicy } from "@zion/security";
import type { SupportJob } from "@zion/support";
import {
  advanceWorkflowRun,
  automationTick,
  fireSchedules,
  isTransient,
  supportTriageExample,
  type WorkflowDeps,
} from "@zion/workflows";
import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApi } from "./app";
import { loadApiEnv } from "./env";

const JWT_SECRET = "test-secret-test-secret-test-secret-0123";

let tdb: TestDatabase;
let upstream: SyntheticServerHandle;
let api: Awaited<ReturnType<typeof buildApi>>;
let deps: WorkflowDeps;
const users: Record<string, { id: string; token: string }> = {};
const ids = { org: "", project: "", env: "", connection: "", agent: "", workflow: "" };
const tools: Record<string, string> = {};
const jobs: AutomationJob[] = [];
const supportJobs: SupportJob[] = [];

async function user(name: string) {
  const email = `${name}@example.test`;
  const id = await tdb.createUser(email, name);
  const token = await new SignJWT({ email, role: "authenticated" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(id)
    .setAudience("authenticated")
    .setExpirationTime("10m")
    .sign(new TextEncoder().encode(JWT_SECRET));
  users[name] = { id, token };
}

async function call(as: string, method: string, url: string, payload?: unknown) {
  const res = await api.inject({
    method: method as "GET",
    url: `/api/v1${url}`,
    headers: { authorization: `Bearer ${users[as]!.token}` },
    payload: payload as object,
  });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : undefined };
}

/** Runs queued worker jobs inline, in order. */
async function drain() {
  for (let i = 0; i < 100 && jobs.length > 0; i++) {
    const job = jobs.shift()!;
    if (job.name === "agent.run") await runAgent(deps, job.id, { finalAttempt: true });
    else await advanceWorkflowRun(deps, job.id);
  }
}

const sql = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
  (await tdb.privileged.query<T>(text, params)).rows;

const executionsFor = async (prefix: string) =>
  Number(
    (
      await sql<{ n: number }>(
        "select count(*)::int as n from public.mcp_executions where request_id like $1",
        [`${prefix}%`],
      )
    )[0]!.n,
  );

async function runAgentNow(as: string, agentId: string, input: string) {
  const res = await call(as, "POST", `/agents/${agentId}/run`, { input });
  expect(res.status).toBe(202);
  await drain();
  return (await call(as, "GET", `/agent-runs/${res.body.data.id}`)).body.data;
}

beforeAll(async () => {
  tdb = await createTestDatabase();
  upstream = await startSyntheticServer();
  const vault = createVault([{ id: "t1", key: randomBytes(32) }]);
  const egress: EgressPolicy = {
    allowedPrivateHosts: [new URL(upstream.url).host],
    maxResponseBytes: 1024 * 1024,
  };
  const createProvider = () => new SimulatedProvider({ delayMs: 0 });
  deps = {
    db: tdb,
    privileged: tdb.privileged,
    vault,
    mcp: { db: tdb, vault, fetch: createGuardedFetch(egress) },
    createProvider,
    simulatedEnabled: true,
    enqueue: async (job) => jobs.push(job),
    enqueueSupport: async (job) => supportJobs.push(job),
  };
  api = await buildApi(loadApiEnv({}), {
    logging: false,
    db: tdb,
    privileged: tdb.privileged,
    verifyToken: createTokenVerifier({ jwtSecret: JWT_SECRET }),
    mcp: { egress, fetch: createGuardedFetch(egress), vault },
    ai: { createProvider, simulatedEnabled: true },
    knowledge: { enqueue: async () => false },
    support: { enqueue: async (job) => Boolean(supportJobs.push(job)) },
    automation: { enqueue: async (job) => Boolean(jobs.push(job)) },
  });

  for (const name of ["alice", "mia", "dev", "viewer", "bob"]) await user(name);
  ids.org = (
    await call("alice", "POST", "/organisations", { name: "Acme Ops", slug: "acme-ops" })
  ).body.data.id;
  await call("bob", "POST", "/organisations", { name: "Other", slug: "other-ops" });
  const client = await call("alice", "POST", "/clients", { organisationId: ids.org, name: "C" });
  ids.project = (
    await call("alice", "POST", "/projects", {
      organisationId: ids.org,
      clientId: client.body.data.id,
      code: "OPS",
      name: "Operations",
    })
  ).body.data.id;
  const envs = await call("alice", "GET", `/projects/${ids.project}/environments`);
  ids.env = envs.body.data.find((e: { kind: string }) => e.kind === "development").id;
  for (const [name, role] of [
    ["mia", "manager"],
    ["dev", "developer"],
    ["viewer", "viewer"],
  ] as const) {
    const invite = await call("alice", "POST", `/organisations/${ids.org}/invitations`, {
      email: `${name}@example.test`,
      role,
    });
    await call(name, "POST", "/invitations/accept", { token: invite.body.data.token });
    await call("alice", "POST", `/projects/${ids.project}/members`, { userId: users[name]!.id });
  }
  await call("alice", "POST", "/ai/providers", {
    organisationId: ids.org,
    kind: "simulated",
    name: "Sim",
  });
  const conn = await call("alice", "POST", `/projects/${ids.project}/mcp-connections`, {
    environmentId: ids.env,
    name: "Synthetic CRM",
    url: upstream.url,
    credential: { authType: "none" },
  });
  ids.connection = conn.body.data.id;
  await call("alice", "POST", `/mcp-connections/${ids.connection}/test`);
  await call("alice", "POST", `/mcp-connections/${ids.connection}/discover`);
  await call("alice", "POST", `/mcp-connections/${ids.connection}/activate`);
  for (const tool of (await call("alice", "GET", `/mcp-connections/${ids.connection}/tools`)).body
    .data) {
    tools[tool.name] = tool.id;
    await call("alice", "PATCH", `/mcp-tools/${tool.id}/policy`, {
      reviewStatus: "approved",
      enabled: true,
    });
  }
}, 60_000);

afterAll(async () => {
  await api?.close();
  await upstream?.close();
  await tdb?.close();
});

describe("Phase 6 acceptance", () => {
  it("builds agents from templates and publishes immutable, policy-checked versions", async () => {
    const templates = await call("dev", "GET", `/agent-templates?organisationId=${ids.org}`);
    expect(templates.body.data).toHaveLength(11);
    const support = templates.body.data.find((t: { key: string }) => t.key === "support");

    // Project managers and assigned developers configure agents; viewers cannot.
    const body = { name: "Ops agent", templateId: support.id, environmentId: ids.env };
    expect((await call("viewer", "POST", `/projects/${ids.project}/agents`, body)).status).toBe(
      403,
    );
    const created = await call("mia", "POST", `/projects/${ids.project}/agents`, body);
    expect(created.status).toBe(201);
    ids.agent = created.body.data.id;
    expect((await call("bob", "GET", `/agents/${ids.agent}`)).status).toBe(404);

    // An agent cannot have more than its publisher may do: deletes are blocked by policy.
    await call("mia", "PATCH", `/agents/${ids.agent}`, {
      toolIds: [tools.get_record, tools.update_record, tools.delete_record],
    });
    const denied = await call("mia", "POST", `/agents/${ids.agent}/publish`);
    expect(denied.status).toBe(400);
    expect(denied.body.error.message).toContain("delete_record");

    await call("mia", "PATCH", `/agents/${ids.agent}`, {
      toolIds: [tools.get_record, tools.update_record],
    });
    const published = await call("mia", "POST", `/agents/${ids.agent}/publish`);
    expect(published.body.data).toMatchObject({ version: 1, agent: { status: "active" } });
    const detail = (await call("mia", "GET", `/agents/${ids.agent}`)).body.data;
    expect(detail.versions[0]).toMatchObject({ version: 1, toolCount: 2 });
    expect(detail.agent.runAs).toBe(users.mia!.id);
    // Versions are immutable.
    await expect(
      tdb.asUser({ userId: users.mia!.id, requestId: "t" }, (tx) =>
        tx.query("update public.agent_versions set config = '{}' where agent_id = $1", [ids.agent]),
      ),
    ).rejects.toThrow();
    expect((await call("viewer", "POST", `/agents/${ids.agent}/run`, {})).status).toBe(403);
  });

  it("pauses for approval, refuses self-approval and resumes without repeating the write", async () => {
    const started = await call("mia", "POST", `/agents/${ids.agent}/run`, {
      input: '/tool synthetic_crm__update_record {"id":"rec_001","stage":"won"}',
    });
    await drain();
    const runId = started.body.data.id;
    let run = (await call("mia", "GET", `/agent-runs/${runId}`)).body.data;
    expect(run.run.status).toBe("awaiting_approval");
    const approvalId = run.approval.id;

    // The person the agent acts as cannot approve its actions (D-054).
    expect((await call("mia", "POST", `/approvals/${approvalId}/approve`)).status).toBe(403);
    const inbox = (await call("alice", "GET", `/notifications?organisationId=${ids.org}`)).body
      .data;
    expect(inbox.items.map((n: { kind: string }) => n.kind)).toContain("approval.requested");

    expect((await call("alice", "POST", `/approvals/${approvalId}/approve`)).status).toBe(200);
    await drain();
    run = (await call("mia", "GET", `/agent-runs/${runId}`)).body.data;
    expect(run.run).toMatchObject({ status: "completed", output: { outcome: "success" } });
    expect(run.steps.map((s: { kind: string }) => s.kind)).toEqual(
      expect.arrayContaining(["model", "approval", "tool", "result"]),
    );

    // A duplicate job (lost acknowledgement, worker restart) does nothing.
    await runAgent(deps, runId, { finalAttempt: true });
    expect(await executionsFor(`agent:${runId}`)).toBe(1);

    const read = await call("alice", "POST", "/notifications/read", {
      organisationId: ids.org,
      all: true,
    });
    expect(read.body.data.updated).toBeGreaterThan(0);
    expect(
      (await call("alice", "GET", `/notifications?organisationId=${ids.org}`)).body.data.unread,
    ).toBe(0);
  });

  it("enforces limits and stops using tools on a revoked connection", async () => {
    await call("mia", "PATCH", `/agents/${ids.agent}`, { maxToolCalls: 0 });
    expect((await call("mia", "POST", `/agents/${ids.agent}/publish`)).body.data.version).toBe(2);
    const limited = await runAgentNow(
      "mia",
      ids.agent,
      '/tool synthetic_crm__get_record {"id":"rec_002"}',
    );
    expect(limited.run).toMatchObject({ status: "failed", errorCode: "LIMIT_TOOL_CALLS" });

    await call("mia", "PATCH", `/agents/${ids.agent}`, { maxToolCalls: 20 });
    await call("mia", "POST", `/agents/${ids.agent}/publish`);
    await call("alice", "POST", `/mcp-connections/${ids.connection}/disable`);
    const revoked = await runAgentNow(
      "mia",
      ids.agent,
      '/tool synthetic_crm__get_record {"id":"rec_002"}',
    );
    expect(revoked.run.status).toBe("completed");
    expect(JSON.stringify(revoked.steps)).toContain("is not available to this agent");
    expect(await executionsFor(`agent:${revoked.run.id}`)).toBe(0);
    await call("alice", "POST", `/mcp-connections/${ids.connection}/activate`);
  });

  it("runs an event-triggered workflow through a condition and a four-eyes approval", async () => {
    const created = await call("mia", "POST", `/projects/${ids.project}/workflows`, {
      name: "Support triage",
      exampleAgentId: ids.agent,
    });
    ids.workflow = created.body.data.id;
    // Guarded nodes must sit behind an approval.
    const unsafe = supportTriageExample(ids.agent);
    unsafe.edges = unsafe.edges.map((e) =>
      e.to === "review"
        ? { ...e, to: "update" }
        : e.from === "review"
          ? { ...e, from: "update", to: "review" }
          : e,
    );
    const saved = await call("mia", "PATCH", `/workflows/${ids.workflow}`, { definition: unsafe });
    expect(saved.body.data.problems.join(" ")).toMatch(/approval/i);
    expect((await call("mia", "POST", `/workflows/${ids.workflow}/publish`)).status).toBe(400);
    await call("mia", "PATCH", `/workflows/${ids.workflow}`, {
      definition: supportTriageExample(ids.agent),
    });
    expect((await call("mia", "POST", `/workflows/${ids.workflow}/publish`)).status).toBe(200);

    const ticket = await call("dev", "POST", `/projects/${ids.project}/tickets`, {
      subject: "Orders page is slow",
      description: "Takes 20 seconds to load.",
    });
    expect(ticket.status).toBe(201);
    const ticketId = ticket.body.data.id;
    await automationTick(deps);
    await automationTick(deps); // the event is dispatched once
    await drain();
    const runs = await sql<{ id: string; status: string }>(
      "select id, status::text as status from public.workflow_runs where workflow_id = $1",
      [ids.workflow],
    );
    expect(runs).toHaveLength(1);
    const runId = runs[0]!.id;
    let detail = (await call("mia", "GET", `/workflow-runs/${runId}`)).body.data;
    expect(detail.run.status).toBe("awaiting_approval");
    const approval = detail.approvals[0];
    expect(approval.canDecide).toBe(false); // mia is the run-as person

    expect((await call("mia", "POST", `/workflow-approvals/${approval.id}/approve`)).status).toBe(
      403,
    );
    expect((await call("alice", "POST", `/workflow-approvals/${approval.id}/approve`)).status).toBe(
      200,
    );
    await drain();
    detail = (await call("mia", "GET", `/workflow-runs/${runId}`)).body.data;
    expect(detail.run.status).toBe("completed");
    const byNode = Object.fromEntries(
      detail.steps.map((s: { nodeId: string; status: string }) => [s.nodeId, s.status]),
    );
    expect(byNode).toMatchObject({
      investigate: "succeeded",
      enough_evidence: "succeeded",
      review: "succeeded",
      update: "succeeded",
      ask_for_info: "skipped",
    });
    const updated = await sql<{ status: string; comments: number }>(
      `select t.status::text as status,
         (select count(*)::int from public.ticket_comments c where c.ticket_id = t.id) as comments
       from public.support_tickets t where t.id = $1`,
      [ticketId],
    );
    expect(updated[0]).toMatchObject({ status: "in_progress", comments: 1 });
  });

  it("retries only failed steps and recovers an interrupted run without repeating calls", async () => {
    const definition = {
      nodes: [
        { id: "start", type: "trigger", config: { kind: "manual" } },
        {
          id: "first",
          type: "tool",
          config: { toolId: tools.get_record, arguments: { id: "rec_002" } },
        },
        {
          id: "second",
          type: "tool",
          config: { toolId: tools.get_record, arguments: { id: "{{trigger.recordId}}" } },
        },
      ],
      edges: [
        { from: "start", to: "first" },
        { from: "first", to: "second" },
      ],
    };
    const wf = await call("mia", "POST", `/projects/${ids.project}/workflows`, { name: "Lookup" });
    await call("mia", "PATCH", `/workflows/${wf.body.data.id}`, { definition });
    await call("mia", "POST", `/workflows/${wf.body.data.id}/publish`);

    const bad = await call("dev", "POST", `/workflows/${wf.body.data.id}/run`, {
      input: { recordId: "rec_404" },
    });
    await drain();
    const badId = bad.body.data.id;
    expect((await call("dev", "GET", `/workflow-runs/${badId}`)).body.data.run.status).toBe(
      "failed",
    );
    expect((await call("dev", "POST", `/workflow-runs/${badId}/retry`)).status).toBe(200);
    await drain();
    const retried = (await call("dev", "GET", `/workflow-runs/${badId}`)).body.data;
    expect(retried.steps.find((s: { nodeId: string }) => s.nodeId === "second").attempt).toBe(2);
    expect(await executionsFor(`wf:${badId}:first:`)).toBe(1);
    expect(await executionsFor(`wf:${badId}:second:`)).toBe(2);

    // A worker dies after the tool returned but before the step was recorded.
    const good = await call("dev", "POST", `/workflows/${wf.body.data.id}/run`, {
      input: { recordId: "rec_003" },
    });
    await drain();
    const goodId = good.body.data.id;
    await sql(
      "update public.workflow_run_steps set status = 'running', finished_at = null where run_id = $1 and node_id = 'second'",
      [goodId],
    );
    await sql(
      "update public.workflow_runs set status = 'running', finished_at = null, lease_until = now() - interval '1 second' where id = $1",
      [goodId],
    );
    await advanceWorkflowRun(deps, goodId);
    const recovered = (await call("dev", "GET", `/workflow-runs/${goodId}`)).body.data;
    expect(recovered.run.status).toBe("completed");
    expect(await executionsFor(`wf:${goodId}:second:`)).toBe(1);
  });

  it("fires a schedule once per slot as the publisher, with untrusted input", async () => {
    const created = await call("mia", "POST", `/projects/${ids.project}/agents`, {
      name: "Reporter",
    });
    const agentId = created.body.data.id;
    await call("mia", "PATCH", `/agents/${agentId}`, {
      instructions: "Summarise yesterday's activity.",
      trigger: { kind: "schedule", schedule: { type: "interval", minutes: 60 }, input: "daily" },
    });
    expect((await call("mia", "POST", `/agents/${agentId}/publish`)).status).toBe(200);
    const later = new Date(Date.now() + 61 * 60_000);
    await fireSchedules(deps, later);
    await fireSchedules(deps, later);
    await drain();
    const runs = await sql<{
      triggerKind: string;
      runAs: string;
      inputTrusted: boolean;
      status: string;
    }>(
      `select trigger_kind as "triggerKind", run_as as "runAs", input_trusted as "inputTrusted", status::text as status
       from public.agent_runs where agent_id = $1`,
      [agentId],
    );
    expect(runs).toEqual([
      { triggerKind: "schedule", runAs: users.mia!.id, inputTrusted: false, status: "completed" },
    ]);

    const summary = await call("alice", "GET", `/organisations/${ids.org}/automation/summary`);
    expect(summary.body.data.agentRuns.length).toBeGreaterThan(0);
    expect((await call("bob", "GET", `/organisations/${ids.org}/automation/summary`)).status).toBe(
      404,
    );

    // Navigation badges and the dashboard: counts over what the caller can see, members only.
    const attention = await call("alice", "GET", `/organisations/${ids.org}/attention`);
    expect(attention.status).toBe(200);
    for (const key of [
      "unreadNotifications",
      "toolApprovals",
      "workflowApprovals",
      "replyApprovals",
      "codeProposals",
      "openTickets",
      "ticketsAwaitingReview",
      "runningInvestigations",
    ])
      expect(attention.body.data[key]).toBeGreaterThanOrEqual(0);
    expect((await call("bob", "GET", `/organisations/${ids.org}/attention`)).status).toBe(404);
  });

  it("retries a trigger after a passing failure and gives up on a refusal", () => {
    expect(isTransient(Object.assign(new Error("deadlock detected"), { code: "40P01" }))).toBe(
      true,
    );
    expect(isTransient(Object.assign(new Error("terminating"), { code: "57P01" }))).toBe(true);
    expect(isTransient(new Error("Connection is closed."))).toBe(true); // the queue, no SQLSTATE
    expect(isTransient(Object.assign(new Error("plan"), { code: "ZB402" }))).toBe(false);
    expect(isTransient(Object.assign(new Error("denied"), { code: "42501" }))).toBe(false);
  });

  it("lets the person automations run as delete their account", async () => {
    const before = await sql<{ n: number }>(
      "select count(*)::int as n from public.agents where run_as = $1 or created_by = $1",
      [users.mia!.id],
    );
    expect(before[0]!.n).toBeGreaterThan(0);
    // The foreign keys clear her name from agents, workflows, runs, approvals and tool calls.
    await sql("delete from auth.users where id = $1", [users.mia!.id]);
    const left = await sql<{ n: number }>(
      `select (select count(*) from public.agents where run_as = $1 or created_by = $1)
            + (select count(*) from public.workflows where run_as = $1 or created_by = $1)
            + (select count(*) from public.mcp_executions where requested_by = $1)
            + (select count(*) from public.approval_requests where requested_by = $1)
            + (select count(*) from public.ai_messages where created_by = $1) as n`,
      [users.mia!.id],
    );
    expect(Number(left[0]!.n)).toBe(0);
    // Her schedules no longer fire: nobody to run as until someone publishes again.
    expect(await fireSchedules(deps, new Date(Date.now() + 3 * 60 * 60_000))).toBe(0);
  });
});
