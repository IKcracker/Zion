/**
 * Phase 3 acceptance (blueprint Prompt 4): AI workspace over the REST API + RLS (PGlite) with the
 * deterministic simulated model and the synthetic MCP server. These are mock tests: no real AI
 * provider is called. A recording provider factory captures exactly what each model receives.
 */
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import {
  SimulatedProvider,
  type AIProvider,
  type AIRequest,
  type ConnectionResult,
  type ProviderKind,
} from "@zion/ai";
import { createTokenVerifier } from "@zion/auth";
import { createTestDatabase, type TestDatabase } from "@zion/database/testing";
import { startSyntheticServer, type SyntheticServerHandle } from "@zion/mcp";
import { createGuardedFetch, createVault, type EgressPolicy } from "@zion/security";
import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApi } from "./app";
import { loadApiEnv } from "./env";

const JWT_SECRET = "test-secret-test-secret-test-secret-0123";
const VALID_KEY = "sk-test-valid-key-0001";

let tdb: TestDatabase;
let upstream: SyntheticServerHandle;
let api: Awaited<ReturnType<typeof buildApi>>;
let baseUrl: string;
const users: Record<string, { id: string; token: string }> = {};
const ids = {
  org: "",
  orgB: "",
  projectA: "",
  projectB: "",
  devA: "",
  devB: "",
  connection: "",
  simA: "",
  simB: "",
  conv: "",
};
const seen: AIRequest[] = [];

/** Simulated model that records every request; "anthropic" accepts only VALID_KEY on validation. */
function recordingFactory(kind: ProviderKind, apiKey: string | null): AIProvider {
  const inner = new SimulatedProvider({ delayMs: 0 });
  return {
    id: kind,
    listModels: () => inner.listModels(),
    getCapabilities: () => inner.getCapabilities(),
    nativeToolResults: () => null,
    generate: (r) => inner.generate(r),
    validateConnection: async (): Promise<ConnectionResult> =>
      kind === "simulated" || apiKey === VALID_KEY
        ? { ok: true, models: ["claude-opus-5-5"] }
        : { ok: false, models: [], error: "The AI provider rejected the API key." },
    stream: (request) => {
      seen.push(request);
      return inner.stream(request);
    },
  };
}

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
  return { status: res.statusCode, body: res.body ? safeJson(res.body) : undefined, raw: res.body };
}

function safeJson(body: string) {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

type Sse = { event: string; data: Record<string, unknown> };
function parseSse(raw: string): Sse[] {
  return raw
    .split("\n\n")
    .map((block) => {
      const event = /^event: (.+)$/m.exec(block)?.[1];
      const data = /^data: (.+)$/m.exec(block)?.[1];
      return event && data ? { event, data: JSON.parse(data) } : null;
    })
    .filter((e): e is Sse => e !== null);
}

async function send(as: string, conversationId: string, text: string, attachments: unknown[] = []) {
  const res = await call(as, "POST", `/conversations/${conversationId}/messages`, {
    text,
    attachments,
  });
  return {
    status: res.status,
    body: res.body,
    events: res.status === 200 ? parseSse(res.raw) : [],
  };
}

const done = (events: Sse[]) => events.find((e) => e.event === "done")?.data;

beforeAll(async () => {
  tdb = await createTestDatabase();
  upstream = await startSyntheticServer();
  const egress: EgressPolicy = {
    allowedPrivateHosts: [new URL(upstream.url).host],
    maxResponseBytes: 1024 * 1024,
  };
  api = await buildApi(loadApiEnv({}), {
    logging: false,
    db: tdb,
    verifyToken: createTokenVerifier({ jwtSecret: JWT_SECRET }),
    mcp: {
      egress,
      fetch: createGuardedFetch(egress),
      vault: createVault([{ id: "t1", key: randomBytes(32) }]),
    },
    ai: { createProvider: recordingFactory, simulatedEnabled: true },
  });
  await api.listen({ host: "127.0.0.1", port: 0 });
  baseUrl = `http://127.0.0.1:${(api.server.address() as AddressInfo).port}/api/v1`;

  for (const name of ["alice", "dev", "viewer", "bob"]) await user(name);
  ids.org = (
    await call("alice", "POST", "/organisations", { name: "Acme AI", slug: "acme-ai" })
  ).body.data.id;
  ids.orgB = (
    await call("bob", "POST", "/organisations", { name: "Beta AI", slug: "beta-ai" })
  ).body.data.id;
  const client = await call("alice", "POST", "/clients", {
    organisationId: ids.org,
    name: "Client A",
  });
  for (const [key, code] of [
    ["A", "AIA"],
    ["B", "AIB"],
  ] as const) {
    const project = await call("alice", "POST", "/projects", {
      organisationId: ids.org,
      clientId: client.body.data.id,
      code,
      name: `Project ${key}`,
    });
    ids[`project${key}` as const] = project.body.data.id;
    await call("alice", "PATCH", `/projects/${project.body.data.id}`, {
      businessRules: `Rule only for project ${key}: invoices need code ${code}-SECRET.`,
    });
    const envs = await call("alice", "GET", `/projects/${project.body.data.id}/environments`);
    ids[`dev${key}` as const] = envs.body.data.find(
      (e: { kind: string }) => e.kind === "development",
    ).id;
  }
  for (const [name, role] of [
    ["dev", "developer"],
    ["viewer", "viewer"],
  ] as const) {
    const invite = await call("alice", "POST", `/organisations/${ids.org}/invitations`, {
      email: `${name}@example.test`,
      role,
    });
    await call(name, "POST", "/invitations/accept", { token: invite.body.data.token });
    await call("alice", "POST", `/projects/${ids.projectA}/members`, { userId: users[name]!.id });
  }

  // Synthetic MCP connection in project A / development: reads approved, write and delete reviewed.
  const conn = await call("alice", "POST", `/projects/${ids.projectA}/mcp-connections`, {
    environmentId: ids.devA,
    name: "Synthetic CRM",
    url: upstream.url,
    credential: { authType: "none" },
  });
  ids.connection = conn.body.data.id;
  await call("alice", "POST", `/mcp-connections/${ids.connection}/test`);
  await call("alice", "POST", `/mcp-connections/${ids.connection}/discover`);
  await call("alice", "POST", `/mcp-connections/${ids.connection}/activate`);
  const tools = await call("alice", "GET", `/mcp-connections/${ids.connection}/tools`);
  for (const tool of tools.body.data) {
    if (tool.name === "search_records") continue;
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

describe("Phase 3 acceptance", () => {
  it("configures providers with write-only keys and admin-only control", async () => {
    expect(
      (
        await call("dev", "POST", "/ai/providers", {
          organisationId: ids.org,
          kind: "simulated",
          name: "Sim",
        })
      ).status,
    ).toBe(403);

    const real = await call("alice", "POST", "/ai/providers", {
      organisationId: ids.org,
      kind: "anthropic",
      name: "Anthropic",
      apiKey: "sk-test-wrong-key-0002",
    });
    expect(real.status).toBe(201);
    expect(real.raw).not.toContain("sk-test-wrong-key-0002");
    expect(real.body.data).toMatchObject({
      status: "draft",
      hasCredential: true,
      keyHint: "…0002",
    });
    const { rows } = await tdb.db.query<{ ciphertext: string }>(
      "select ciphertext from private.ai_provider_secrets",
    );
    expect(rows[0]!.ciphertext).not.toContain("wrong-key");
    await expect(
      tdb.asUser({ userId: users.alice!.id }, (tx) =>
        tx.query("select * from private.ai_provider_secrets"),
      ),
    ).rejects.toThrow(/permission denied/);

    const failed = await call("alice", "POST", `/ai/providers/${real.body.data.id}/test`);
    expect(failed.body.data).toMatchObject({ ok: false, provider: { status: "draft" } });
    expect(
      (await call("alice", "PATCH", `/ai/providers/${real.body.data.id}`, { status: "active" }))
        .status,
    ).toBe(409);
    await call("alice", "PUT", `/ai/providers/${real.body.data.id}/credential`, {
      apiKey: VALID_KEY,
    });
    const passed = await call("alice", "POST", `/ai/providers/${real.body.data.id}/test`);
    expect(passed.body.data).toMatchObject({
      ok: true,
      availableModels: ["claude-opus-5-5"],
      provider: { status: "active" },
    });
    // Members see providers without key hints or errors.
    const listed = await call("dev", "GET", `/ai/providers?organisationId=${ids.org}`);
    expect(listed.body.data[0].keyHint).toBeNull();

    // Two simulated providers give two switchable models.
    for (const name of ["Sim A", "Sim B"]) {
      const sim = await call("alice", "POST", "/ai/providers", {
        organisationId: ids.org,
        kind: "simulated",
        name,
      });
      expect(sim.body.data.status).toBe("active");
    }
    const models = await call("dev", "GET", `/ai/models?organisationId=${ids.org}`);
    const sims = models.body.data.filter(
      (m: { providerKind: string }) => m.providerKind === "simulated",
    );
    ids.simA = sims.find((m: { providerName: string }) => m.providerName === "Sim A").id;
    ids.simB = sims.find((m: { providerName: string }) => m.providerName === "Sim B").id;
    expect(models.body.data.filter((m: { isDefault: boolean }) => m.isDefault)).toHaveLength(1);
  });

  it("creates authorised conversations, streams replies, persists history and switches models", async () => {
    expect(
      (
        await call("viewer", "POST", `/projects/${ids.projectA}/conversations`, {
          modelId: ids.simA,
        })
      ).status,
    ).toBe(403);
    expect(
      (await call("bob", "POST", `/projects/${ids.projectA}/conversations`, { modelId: ids.simA }))
        .status,
    ).toBe(404);

    const created = await call("dev", "POST", `/projects/${ids.projectA}/conversations`, {
      modelId: ids.simA,
      environmentId: ids.devA,
    });
    expect(created.status).toBe(201);
    ids.conv = created.body.data.id;

    const first = await send("dev", ids.conv, "Hello Zion", [
      { fileName: "notes.txt", mediaType: "text/plain", content: "Attached note" },
    ]);
    expect(first.status).toBe(200);
    expect(first.events[0]!.event).toBe("start");
    expect(first.events.filter((e) => e.event === "text").length).toBeGreaterThan(1);
    expect(done(first.events)).toMatchObject({ status: "completed", error: null });
    expect(seen.at(-1)!.messages.at(-1)!.parts[0]).toMatchObject({
      text: expect.stringContaining(
        '<attachment name="notes.txt" type="text/plain" trust="untrusted">',
      ),
    });

    // History survives a refresh (read back from the database).
    const history = await call("dev", "GET", `/conversations/${ids.conv}/messages`);
    expect(history.body.data.messages.map((m: { role: string }) => m.role)).toEqual([
      "user",
      "assistant",
    ]);
    expect(history.body.data.messages[1]).toMatchObject({
      status: "completed",
      content: expect.stringContaining("Hello Zion"),
    });
    expect(history.body.data.attachments[0]).toMatchObject({
      fileName: "notes.txt",
      sizeBytes: 13,
    });

    // Switch model: the new model receives the same authorised history.
    expect(
      (await call("dev", "PATCH", `/conversations/${ids.conv}`, { modelId: ids.simB })).status,
    ).toBe(200);
    const second = await send("dev", ids.conv, "Still there?");
    expect(done(second.events)).toMatchObject({ status: "completed" });
    expect(second.events.find((e) => e.event === "start")!.data).toMatchObject({
      model: { provider: "simulated" },
    });
    expect(seen.at(-1)!.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);

    // Private by default: other members and tenants cannot read it; sharing grants read-only.
    expect((await call("viewer", "GET", `/conversations/${ids.conv}`)).status).toBe(404);
    expect((await call("bob", "GET", `/conversations/${ids.conv}/messages`)).status).toBe(404);
    await call("dev", "PATCH", `/conversations/${ids.conv}`, { visibility: "project" });
    const shared = await call("viewer", "GET", `/conversations/${ids.conv}`);
    expect(shared.body.data).toMatchObject({ canPost: false, isOwner: false });
    expect((await send("viewer", ids.conv, "hi")).status).toBe(403);
  });

  it("runs permitted tools through the policy engine and rejects the rest", async () => {
    const before = upstream.calls.length;
    const read = await send("dev", ids.conv, '/tool synthetic_crm__get_record {"id":"rec_002"}');
    const readResult = read.events.find((e) => e.event === "tool_result")!.data;
    expect(readResult).toMatchObject({ name: "synthetic_crm__get_record", status: "succeeded" });
    expect(done(read.events)).toMatchObject({ status: "completed" });
    expect(upstream.calls.length).toBe(before + 1);
    // The model received the result wrapped as untrusted data.
    const toolTurn = seen.at(-1)!.messages.at(-1)!;
    expect(JSON.stringify(toolTurn.parts)).toContain('trust=\\"untrusted\\"');

    const write = await send(
      "dev",
      ids.conv,
      '/tool synthetic_crm__update_record {"id":"rec_001","stage":"won"}',
    );
    expect(write.events.find((e) => e.event === "tool_result")!.data).toMatchObject({
      status: "awaiting_approval",
      approvalId: expect.any(String),
    });
    const destructive = await send(
      "dev",
      ids.conv,
      '/tool synthetic_crm__delete_record {"id":"rec_001"}',
    );
    expect(destructive.events.find((e) => e.event === "tool_result")!.data).toMatchObject({
      status: "denied",
    });
    const unreviewed = await send(
      "dev",
      ids.conv,
      '/tool synthetic_crm__search_records {"query":"a"}',
    );
    expect(unreviewed.events.find((e) => e.event === "tool_result")!.data).toMatchObject({
      status: "denied",
    });
    const invalid = await send(
      "dev",
      ids.conv,
      '/tool synthetic_crm__get_record {"id":"DROP TABLE"}',
    );
    expect(invalid.events.find((e) => e.event === "tool_result")!.data).toMatchObject({
      status: "invalid",
    });
    // Neither the held write nor the blocked tools reached the upstream server.
    expect(upstream.calls.length).toBe(before + 1);
    // The model was only offered tools the policy allows (no delete, no unreviewed search).
    expect(
      seen
        .at(-1)!
        .tools.map((t) => t.name)
        .sort(),
    ).toEqual(["synthetic_crm__get_record", "synthetic_crm__update_record"]);

    // Tool activity is persisted for the timeline, with the MCP execution and approval links.
    const history = await call("dev", "GET", `/conversations/${ids.conv}/messages`);
    expect(history.body.data.toolCalls.map((t: { status: string }) => t.status)).toEqual([
      "succeeded",
      "awaiting_approval",
      "denied",
      "denied",
      "invalid",
    ]);
    const executions = await call("alice", "GET", `/mcp-executions?organisationId=${ids.org}`);
    expect(executions.body.data.some((x: { channel: string }) => x.channel === "ai")).toBe(true);
  });

  it("sends no other project's data to the model", async () => {
    const other = await call("alice", "POST", `/projects/${ids.projectB}/conversations`, {
      modelId: ids.simA,
      environmentId: ids.devB,
    });
    const reply = await send("alice", other.body.data.id, "/tools");
    expect(done(reply.events)).toMatchObject({ status: "completed" });
    const request = seen.at(-1)!;
    expect(request.system).toContain("AIB-SECRET");
    expect(request.system).not.toContain("AIA-SECRET");
    expect(request.tools).toEqual([]);
    expect(JSON.stringify(request.messages)).not.toContain("Hello Zion");
  });

  it("handles provider errors, cancellation and budgets", async () => {
    const failure = await send("dev", ids.conv, "/fail");
    expect(done(failure.events)).toMatchObject({
      status: "failed",
      error: { code: "PROVIDER_UNAVAILABLE" },
    });

    // Cancellation: start a slow reply over real HTTP, then press Stop.
    const response = await fetch(`${baseUrl}/conversations/${ids.conv}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${users.dev!.token}`, "content-type": "application/json" },
      body: JSON.stringify({ text: "/slow please" }),
    });
    const reader = response.body!.getReader();
    await reader.read();
    expect((await call("dev", "POST", `/conversations/${ids.conv}/cancel`)).body.data).toEqual({
      cancelled: true,
    });
    let raw = "";
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      raw += new TextDecoder().decode(chunk.value);
    }
    expect(done(parseSse(raw))).toMatchObject({ status: "cancelled" });
    const history = await call("dev", "GET", `/conversations/${ids.conv}/messages`);
    const statuses = history.body.data.messages
      .filter((m: { role: string }) => m.role === "assistant")
      .map((m: { status: string }) => m.status);
    expect(statuses.slice(-2)).toEqual(["failed", "cancelled"]);

    // Budgets: price the simulated model, cap the organisation, and the next turn is refused.
    expect(
      (await call("dev", "PUT", "/usage-limits", { organisationId: ids.org, monthlyCostUsd: 0.01 }))
        .status,
    ).toBe(403);
    await call("alice", "PATCH", `/ai/models/${ids.simB}`, {
      inputPrice: 10_000,
      outputPrice: 10_000,
    });
    await call("alice", "PUT", "/usage-limits", { organisationId: ids.org, monthlyCostUsd: 0.01 });
    const spend = await send("dev", ids.conv, "This one costs money");
    expect(done(spend.events)).toMatchObject({ status: "completed" });
    const blocked = await send("dev", ids.conv, "And this one?");
    expect(blocked.status).toBe(402);
    expect(blocked.body.error.code).toBe("BUDGET_EXCEEDED");

    const usage = await call("alice", "GET", `/usage?organisationId=${ids.org}`);
    expect(usage.body.data.organisationSpend).toBeGreaterThanOrEqual(0.01);
    expect(usage.body.data.limits[0]).toMatchObject({ monthlyCostUsd: 0.01, projectId: null });
    // Narrowed to a project: the caller's own spend there, and only the limits that apply to it.
    await call("alice", "PUT", "/usage-limits", {
      organisationId: ids.org,
      projectId: ids.projectB,
      monthlyCostUsd: 5,
    });
    const inA = await call(
      "dev",
      "GET",
      `/usage?organisationId=${ids.org}&projectId=${ids.projectA}`,
    );
    expect(inA.body.data.mySpend).toBeGreaterThanOrEqual(0.01);
    const inB = await call(
      "dev",
      "GET",
      `/usage?organisationId=${ids.org}&projectId=${ids.projectB}`,
    );
    expect(inB.body.data.mySpend).toBe(0);
    const limitsA = await call(
      "alice",
      "GET",
      `/usage?organisationId=${ids.org}&projectId=${ids.projectA}`,
    );
    expect(limitsA.body.data.limits.map((l: { projectId: string | null }) => l.projectId)).toEqual([
      null,
    ]);
    const limitsB = await call(
      "alice",
      "GET",
      `/usage?organisationId=${ids.org}&projectId=${ids.projectB}`,
    );
    expect(limitsB.body.data.limits.map((l: { projectId: string | null }) => l.projectId)).toEqual([
      null,
      ids.projectB,
    ]);
    // Usage rows are append-only.
    await expect(tdb.db.query("update public.ai_usage set cost_usd = 0")).rejects.toThrow(
      /append-only/,
    );
  });
});
