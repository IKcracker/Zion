/**
 * Phase 2 acceptance (blueprint Prompt 3): REST API + MCP gateway + RLS (PGlite) against the
 * deterministic synthetic MCP server. Synthetic fixtures only; nothing touches a real system.
 */
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createTokenVerifier } from "@zion/auth";
import { createTestDatabase, type TestDatabase } from "@zion/database/testing";
import { startSyntheticServer, type SyntheticServerHandle } from "@zion/mcp";
import { createGuardedFetch, createVault, type EgressPolicy } from "@zion/security";
import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApi } from "../../api/src/app";
import { loadApiEnv } from "../../api/src/env";
import { buildGateway, loadGatewayEnv } from "./app";

const JWT_SECRET = "test-secret-test-secret-test-secret-0123";
const MCP_SECRET = "mcp-token-secret-mcp-token-secret-0123456";
const UPSTREAM_TOKEN = "upstream-secret-value-123456";

let tdb: TestDatabase;
let upstream: SyntheticServerHandle;
let api: Awaited<ReturnType<typeof buildApi>>;
let gateway: Awaited<ReturnType<typeof buildGateway>>;
let gatewayUrl: string;
const users: Record<string, { id: string; token: string }> = {};
const ids: Record<string, string> = {};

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
  return { status: res.statusCode, body: res.body ? res.json() : undefined, raw: res.body };
}

async function mcpClient(token: string, projectId: string) {
  const client = new Client({ name: "external-test-client", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${gatewayUrl}/projects/${projectId}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
      reconnectionOptions: {
        maxRetries: 0,
        initialReconnectionDelay: 100,
        maxReconnectionDelay: 100,
        reconnectionDelayGrowFactor: 1,
      },
    }),
  );
  return client;
}

beforeAll(async () => {
  tdb = await createTestDatabase();
  upstream = await startSyntheticServer({ token: UPSTREAM_TOKEN });
  const egress: EgressPolicy = {
    allowedPrivateHosts: [new URL(upstream.url).host],
    maxResponseBytes: 1024 * 1024,
  };
  const mcp = {
    egress,
    fetch: createGuardedFetch(egress),
    vault: createVault([{ id: "t1", key: randomBytes(32) }]),
  };
  api = await buildApi(loadApiEnv({ ZION_MCP_TOKEN_SECRET: MCP_SECRET }), {
    logging: false,
    db: tdb,
    verifyToken: createTokenVerifier({ jwtSecret: JWT_SECRET }),
    mcp,
  });
  gateway = await buildGateway(loadGatewayEnv({ ZION_MCP_TOKEN_SECRET: MCP_SECRET }), {
    logging: false,
    db: tdb,
    mcp,
  });
  await gateway.listen({ host: "127.0.0.1", port: 0 });
  gatewayUrl = `http://127.0.0.1:${(gateway.server.address() as AddressInfo).port}`;

  for (const name of ["alice", "dev", "bob"]) await user(name);
  ids.orgA = (
    await call("alice", "POST", "/organisations", { name: "Acme", slug: "acme-mcp" })
  ).body.data.id;
  ids.orgB = (
    await call("bob", "POST", "/organisations", { name: "Beta", slug: "beta-mcp" })
  ).body.data.id;
  for (const [owner, org, key] of [
    ["alice", ids.orgA, "A"],
    ["bob", ids.orgB, "B"],
  ] as const) {
    const client = await call(owner, "POST", "/clients", {
      organisationId: org,
      name: `Client ${key}`,
    });
    const project = await call(owner, "POST", "/projects", {
      organisationId: org,
      clientId: client.body.data.id,
      code: `MCP${key}`,
      name: `Project ${key}`,
    });
    ids[`project${key}`] = project.body.data.id;
    const envs = await call(owner, "GET", `/projects/${project.body.data.id}/environments`);
    ids[`dev${key}`] = envs.body.data.find((e: { kind: string }) => e.kind === "development").id;
  }
  const invite = await call("alice", "POST", `/organisations/${ids.orgA}/invitations`, {
    email: "dev@example.test",
    role: "developer",
  });
  await call("dev", "POST", "/invitations/accept", { token: invite.body.data.token });
  await call("alice", "POST", `/projects/${ids.projectA}/members`, { userId: users.dev!.id });
}, 60_000);

afterAll(async () => {
  await gateway?.close();
  await api?.close();
  await upstream?.close();
  await tdb?.close();
});

describe("Phase 2 acceptance", () => {
  it("registers, tests and discovers a connection without exposing credentials", async () => {
    const blocked = await call("alice", "POST", `/projects/${ids.projectA}/mcp-connections`, {
      environmentId: ids.devA,
      name: "Metadata",
      url: "https://169.254.169.254/latest",
      credential: { authType: "none" },
    });
    expect(blocked.status).toBe(400);
    expect(blocked.body.error.code).toBe("EGRESS_BLOCKED");

    const created = await call("alice", "POST", `/projects/${ids.projectA}/mcp-connections`, {
      environmentId: ids.devA,
      name: "Synthetic CRM",
      url: upstream.url,
      credential: { authType: "bearer", secret: UPSTREAM_TOKEN },
    });
    expect(created.status).toBe(201);
    expect(created.raw).not.toContain(UPSTREAM_TOKEN);
    ids.connection = created.body.data.id;
    expect(created.body.data.namespace).toBe("synthetic_crm");

    // Ciphertext only, and unreadable to application users.
    const { rows } = await tdb.db.query<{ ciphertext: string }>(
      "select ciphertext from private.credential_secrets",
    );
    expect(rows[0]!.ciphertext).not.toContain(UPSTREAM_TOKEN);
    await expect(
      tdb.asUser({ userId: users.alice!.id }, (tx) =>
        tx.query("select * from private.credential_secrets"),
      ),
    ).rejects.toThrow(/permission denied/);

    const test = await call("alice", "POST", `/mcp-connections/${ids.connection}/test`);
    expect(test.body.data).toMatchObject({ status: "healthy", serverName: "zion-synthetic" });
    expect(
      (await call("alice", "POST", `/mcp-connections/${ids.connection}/activate`)).status,
    ).toBe(409);
    const discovered = await call("alice", "POST", `/mcp-connections/${ids.connection}/discover`);
    expect(discovered.body.data).toMatchObject({ added: 4, toolCount: 4 });
    expect(
      (await call("alice", "POST", `/mcp-connections/${ids.connection}/activate`)).status,
    ).toBe(200);

    const tools = await call("dev", "GET", `/mcp-connections/${ids.connection}/tools`);
    expect(tools.body.data).toHaveLength(4);
    for (const tool of tools.body.data) {
      expect(tool).toMatchObject({ reviewStatus: "pending_review", enabled: false });
      ids[tool.name] = tool.id;
    }
    // Review: approve three of the four tools; search_records stays unreviewed.
    for (const name of ["get_record", "update_record", "delete_record"]) {
      const res = await call("alice", "PATCH", `/mcp-tools/${ids[name]}/policy`, {
        reviewStatus: "approved",
        enabled: true,
      });
      expect(res.status).toBe(200);
    }
  });

  it("runs authorised reads, holds writes for approval and blocks destructive tools", async () => {
    const read = await call("dev", "POST", `/mcp-tools/${ids.get_record}/execute`, {
      arguments: { id: "rec_002" },
    });
    expect(read.status).toBe(200);
    expect(read.body.data.result.structuredContent).toMatchObject({ name: "Globex" });

    const invalid = await call("dev", "POST", `/mcp-tools/${ids.get_record}/execute`, {
      arguments: { id: "DROP TABLE" },
    });
    expect(invalid.body.error.code).toBe("INVALID_ARGUMENTS");

    const unreviewed = await call("dev", "POST", `/mcp-tools/${ids.search_records}/execute`, {
      arguments: { query: "a" },
    });
    expect(unreviewed.status).toBe(403);
    expect(unreviewed.body.error.details.code).toBe("TOOL_NOT_REVIEWED");

    const destructive = await call("dev", "POST", `/mcp-tools/${ids.delete_record}/execute`, {
      arguments: { id: "rec_001" },
    });
    expect(destructive.body.error.details.code).toBe("DELETE_BLOCKED");

    const write = await call("dev", "POST", `/mcp-tools/${ids.update_record}/execute`, {
      arguments: { id: "rec_001", stage: "won" },
    });
    expect(write.status).toBe(202);
    expect(write.body.data.status).toBe("awaiting_approval");
    expect(upstream.calls.map((c) => c.tool)).toEqual(["get_record"]);

    const approvalId = write.body.data.approvalId;
    expect((await call("dev", "POST", `/approvals/${approvalId}/approve`)).status).toBe(403);
    const approved = await call("alice", "POST", `/approvals/${approvalId}/approve`);
    expect(approved.body.data).toMatchObject({ status: "executed" });
    expect(upstream.calls.at(-1)).toEqual({
      tool: "update_record",
      arguments: { id: "rec_001", stage: "won" },
    });
    // Consumed exactly once: no replay.
    expect((await call("alice", "POST", `/approvals/${approvalId}/approve`)).status).toBe(409);

    const history = await call("alice", "GET", `/mcp-executions?organisationId=${ids.orgA}`);
    const statuses = history.body.data.map((x: { status: string }) => x.status);
    expect(statuses).toEqual(expect.arrayContaining(["succeeded", "denied"]));
  });

  it("keeps other tenants out", async () => {
    expect((await call("bob", "GET", `/mcp-connections/${ids.connection}`)).status).toBe(404);
    expect(
      (
        await call("bob", "POST", `/mcp-tools/${ids.get_record}/execute`, {
          arguments: { id: "rec_001" },
        })
      ).status,
    ).toBe(404);
    expect((await call("bob", "GET", `/approvals?organisationId=${ids.orgA}`)).status).toBe(404);
    expect(
      (
        await call("bob", "POST", `/projects/${ids.projectA}/mcp-connections`, {
          environmentId: ids.devA,
          name: "Intruder",
          url: upstream.url,
          credential: { authType: "none" },
        })
      ).status,
    ).toBe(404);
  });

  it("serves an external MCP client through the gateway and honours revocation", async () => {
    const unauthenticated = await fetch(`${gatewayUrl}/mcp`, { method: "POST", body: "{}" });
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.headers.get("www-authenticate")).toMatch(/^Bearer/);

    const issued = await call("dev", "POST", `/projects/${ids.projectA}/mcp-tokens`, {
      environmentId: ids.devA,
      name: "Claude Code",
      scopes: ["tools:list", "tools:read", "actions:propose"],
    });
    expect(issued.status).toBe(201);
    const token: string = issued.body.data.token;
    expect(token.startsWith("zmcp_")).toBe(true);

    // Cross-project: a token for project A cannot be used on project B's endpoint.
    await expect(mcpClient(token, ids.projectB!)).rejects.toThrow();

    const client = await mcpClient(token, ids.projectA!);
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual([
      "synthetic_crm__get_record",
      "synthetic_crm__update_record",
      "zion__get_action_status",
    ]);
    const read = await client.callTool({
      name: "synthetic_crm__get_record",
      arguments: { id: "rec_003" },
    });
    expect(read.structuredContent).toMatchObject({ name: "Initech" });

    const before = upstream.calls.length;
    const write = await client.callTool({
      name: "synthetic_crm__update_record",
      arguments: { id: "rec_004", stage: "won" },
    });
    expect(write.structuredContent).toMatchObject({ status: "awaiting_approval" });
    expect(upstream.calls.length).toBe(before);
    const actionId = (write.structuredContent as { actionId: string }).actionId;
    const status = await client.callTool({
      name: "zion__get_action_status",
      arguments: { actionId },
    });
    expect(status.structuredContent).toMatchObject({ status: "pending" });
    await client.close();

    expect(
      (await call("dev", "POST", `/mcp-tokens/${issued.body.data.registration.id}/revoke`)).status,
    ).toBe(200);
    await expect(mcpClient(token, ids.projectA!)).rejects.toThrow();
    // An approval requested through a revoked token is cancelled at approval time, not executed.
    const decided = await call("alice", "POST", `/approvals/${actionId}/approve`);
    expect(decided.body.data.status).toBe("cancelled");
    expect(upstream.calls.length).toBe(before);
  });
});
