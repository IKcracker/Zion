/**
 * Phase 1 acceptance: tenant isolation and permissions through the real API + RLS (PGlite).
 * Synthetic fixtures only — two organisations, no real customer data.
 */
import { createTokenVerifier } from "@zion/auth";
import { createTestDatabase, type TestDatabase } from "@zion/database/testing";
import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApi } from "./app";
import { loadApiEnv } from "./env";

const SECRET = "test-secret-test-secret-test-secret-0123";
const key = new TextEncoder().encode(SECRET);

let tdb: TestDatabase;
let api: Awaited<ReturnType<typeof buildApi>>;
const users: Record<string, { id: string; email: string; token: string }> = {};

async function user(name: string) {
  const email = `${name}@example.test`;
  const id = await tdb.createUser(email, name);
  const token = await new SignJWT({ email, role: "authenticated" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(id)
    .setAudience("authenticated")
    .setExpirationTime("10m")
    .sign(key);
  users[name] = { id, email, token };
}

async function call(as: string, method: string, url: string, payload?: unknown) {
  const res = await api.inject({
    method: method as "GET",
    url: `/api/v1${url}`,
    headers: { authorization: `Bearer ${users[as]!.token}` },
    payload: payload as object,
  });
  return { status: res.statusCode, body: res.body ? res.json() : undefined };
}

const ids: Record<string, string> = {};

beforeAll(async () => {
  tdb = await createTestDatabase();
  api = await buildApi(loadApiEnv({}), {
    logging: false,
    db: tdb,
    verifyToken: createTokenVerifier({ jwtSecret: SECRET }),
  });
  for (const name of ["alice", "bob", "dev", "outsider"]) await user(name);

  const a = await call("alice", "POST", "/organisations", { name: "Acme Ops", slug: "acme-ops" });
  const b = await call("bob", "POST", "/organisations", { name: "Beta Corp", slug: "beta-corp" });
  expect(a.status).toBe(201);
  expect(b.status).toBe(201);
  ids.orgA = a.body.data.id;
  ids.orgB = b.body.data.id;

  const c = await call("alice", "POST", "/clients", {
    organisationId: ids.orgA,
    name: "Client One",
  });
  expect(c.status).toBe(201);
  ids.clientA = c.body.data.id;
  const p = await call("alice", "POST", "/projects", {
    organisationId: ids.orgA,
    clientId: ids.clientA,
    code: "ONE",
    name: "Project One",
  });
  expect(p.status).toBe(201);
  ids.projectA = p.body.data.id;
}, 60_000);

afterAll(async () => {
  await api?.close();
  await tdb?.close();
});

describe("tenant isolation (Phase 1 acceptance)", () => {
  it("rejects requests without a valid session", async () => {
    const res = await api.inject({ method: "GET", url: "/api/v1/organisations" });
    expect(res.statusCode).toBe(401);
    const bad = await api.inject({
      method: "GET",
      url: "/api/v1/organisations",
      headers: { authorization: "Bearer not-a-jwt" },
    });
    expect(bad.statusCode).toBe(401);
  });

  it("hides other organisations and their data (404, not 403)", async () => {
    expect((await call("bob", "GET", `/organisations/${ids.orgA}`)).status).toBe(404);
    expect((await call("bob", "GET", `/clients/${ids.clientA}`)).status).toBe(404);
    expect((await call("bob", "GET", `/projects/${ids.projectA}`)).status).toBe(404);
    const list = await call("bob", "GET", "/organisations");
    expect(list.body.data.map((o: { id: string }) => o.id)).toEqual([ids.orgB]);
  });

  it("blocks writes into an organisation the caller does not belong to", async () => {
    const res = await call("bob", "POST", "/clients", { organisationId: ids.orgA, name: "Evil" });
    expect(res.status).toBe(404);
    // A project in org B cannot be attached to a client from org A.
    const cross = await call("bob", "POST", "/projects", {
      organisationId: ids.orgB,
      clientId: ids.clientA,
      code: "X",
      name: "Cross",
    });
    expect([400, 404]).toContain(cross.status);
  });

  it("invites a developer who accepts, then enforces role permissions", async () => {
    const inv = await call("alice", "POST", `/organisations/${ids.orgA}/invitations`, {
      email: users.dev!.email,
      role: "developer",
    });
    expect(inv.status).toBe(201);
    // Someone else cannot redeem an invitation addressed to another email.
    const stolen = await call("outsider", "POST", "/invitations/accept", {
      token: inv.body.data.token,
    });
    expect(stolen.status).toBe(403);
    const accepted = await call("dev", "POST", "/invitations/accept", {
      token: inv.body.data.token,
    });
    expect(accepted.status).toBe(200);

    // Developers cannot create clients and cannot see unassigned projects.
    expect(
      (await call("dev", "POST", "/clients", { organisationId: ids.orgA, name: "Nope" })).status,
    ).toBe(403);
    expect((await call("dev", "GET", `/projects/${ids.projectA}`)).status).toBe(404);
    // The organisation-wide environment list follows the same rules (header scope switcher).
    const orgEnvsBefore = await call("dev", "GET", `/environments?organisationId=${ids.orgA}`);
    expect(orgEnvsBefore.body.data).toEqual([]);
    expect((await call("bob", "GET", `/environments?organisationId=${ids.orgA}`)).status).toBe(404);

    // Once assigned, the project is visible but the restricted Production environment is not.
    expect(
      (await call("alice", "POST", `/projects/${ids.projectA}/members`, { userId: users.dev!.id }))
        .status,
    ).toBe(201);
    expect((await call("dev", "GET", `/projects/${ids.projectA}`)).status).toBe(200);
    const envs = await call("dev", "GET", `/projects/${ids.projectA}/environments`);
    const kinds = envs.body.data.map((e: { kind: string }) => e.kind);
    expect(kinds).toContain("development");
    expect(kinds).not.toContain("production");
    const adminEnvs = await call("alice", "GET", `/projects/${ids.projectA}/environments`);
    expect(adminEnvs.body.data.map((e: { kind: string }) => e.kind)).toContain("production");
    const orgEnvs = await call("dev", "GET", `/environments?organisationId=${ids.orgA}`);
    expect(orgEnvs.body.data.map((e: { kind: string }) => e.kind).sort()).toEqual(
      [...kinds].sort(),
    );
  });

  it("protects the last owner and records an audit trail", async () => {
    const demote = await call(
      "alice",
      "PATCH",
      `/organisations/${ids.orgA}/members/${users.alice!.id}`,
      {
        role: "admin",
      },
    );
    expect(demote.status).toBeGreaterThanOrEqual(400);
    expect((await call("dev", "GET", `/audit-logs?organisationId=${ids.orgA}`)).status).toBe(403);
    const audit = await call("alice", "GET", `/audit-logs?organisationId=${ids.orgA}`);
    expect(audit.status).toBe(200);
    const tables = new Set(audit.body.data.map((r: { targetType: string }) => r.targetType));
    expect(tables).toContain("clients");
    expect(tables).toContain("projects");
  });
});
