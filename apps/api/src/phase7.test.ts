/**
 * Phase 7 acceptance (ZION-100 … ZION-113): plans and trial, signed and deduplicated payment
 * events, entitlement enforcement, lapsed subscriptions, reports and schedules, data export and
 * deletion, the private-beta sign-up gate, and a cross-tenant sweep of every API route. Mock
 * tests: PGlite, the simulated AI model and the simulated payment provider.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { gunzipSync } from "node:zlib";

import { budgetState, SimulatedProvider } from "@zion/ai";
import { createTokenVerifier } from "@zion/auth";
import { billingRuntime, billingTick, type SimulatedBillingProvider } from "@zion/billing";
import { createTestDatabase, type TestDatabase } from "@zion/database/testing";
import {
  buildExport,
  grantPlan,
  inviteToBeta,
  listFeedback,
  maintenanceTick,
  pilotMetrics,
  reportTick,
  setFlag,
  type OperationsJob,
} from "@zion/operations";
import { createVault } from "@zion/security";
import type { SupportDeps } from "@zion/support";
import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApi } from "./app";
import { loadApiEnv } from "./env";

const JWT_SECRET = "test-secret-test-secret-test-secret-0123";

let tdb: TestDatabase;
let api: Awaited<ReturnType<typeof buildApi>>;
let ops: SupportDeps;
let payments: SimulatedBillingProvider;
const routes: { method: string; url: string }[] = [];
const users: Record<string, { id: string; token: string }> = {};
const ids = { org: "", client: "", project: "", env: "", template: "", agent: "", report: "" };
const jobs: OperationsJob[] = [];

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

async function call(as: string | null, method: string, url: string, payload?: unknown) {
  const res = await api.inject({
    method: method as "GET",
    url: `/api/v1${url}`,
    headers: as ? { authorization: `Bearer ${users[as]!.token}` } : {},
    payload: payload as object,
  });
  let body;
  try {
    body = res.body ? JSON.parse(res.body) : undefined;
  } catch {
    body = undefined;
  }
  return { status: res.statusCode, body, raw: res.rawPayload, text: res.body };
}

const webhook = (signed: { body: string; headers: Record<string, string> }) =>
  api.inject({
    method: "POST",
    url: "/api/v1/billing/webhooks/simulated",
    headers: { ...signed.headers, "content-type": "application/json" },
    payload: signed.body,
  });

const sql = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
  (await tdb.privileged.query<T>(text, params)).rows;

const plan = async (as = "alice") => (await call(as, "GET", `/organisations/${ids.org}/plan`)).body;

async function pay(planKey: string) {
  const checkout = await call("alice", "POST", `/organisations/${ids.org}/billing/checkout`, {
    planKey,
  });
  expect(checkout.status).toBe(200);
  const done = await call("alice", "POST", "/billing/simulated/complete", {
    reference: checkout.body.data.reference,
  });
  expect(done.body.data.outcome).toBe("applied");
}

beforeAll(async () => {
  tdb = await createTestDatabase();
  const vault = createVault([{ id: "t1", key: randomBytes(32) }]);
  const createProvider = () => new SimulatedProvider({ delayMs: 0 });
  const billing = billingRuntime({
    NODE_ENV: "test",
    BILLING_PROVIDER: "simulated",
    ZION_SIMULATED_BILLING_SECRET: "simulated-billing-secret-0123",
    NEXT_PUBLIC_SITE_URL: "http://localhost:3000",
  });
  payments = billing.providers.simulated as SimulatedBillingProvider;
  ops = {
    db: tdb,
    privileged: tdb.privileged,
    vault,
    mcp: { db: tdb, vault, fetch: globalThis.fetch },
    createProvider,
    simulatedEnabled: true,
  };
  api = await buildApi(loadApiEnv({}), {
    logging: false,
    db: tdb,
    privileged: tdb.privileged,
    verifyToken: createTokenVerifier({ jwtSecret: JWT_SECRET }),
    mcp: { vault },
    ai: { createProvider, simulatedEnabled: true },
    knowledge: { enqueue: async () => false },
    support: { enqueue: async () => false },
    automation: { enqueue: async () => false },
    billing,
    operations: { enqueue: async (job) => Boolean(jobs.push(job)) },
    onRoute: (route) =>
      [route.method].flat().forEach((method) => routes.push({ method, url: route.url })),
  });

  for (const name of ["alice", "mia", "dev", "viewer", "eve"]) await user(name);
  ids.org = (
    await call("alice", "POST", "/organisations", { name: "Acme Launch", slug: "acme-launch" })
  ).body.data.id;
  await call("eve", "POST", "/organisations", { name: "Eve Labs", slug: "eve-labs" });
  ids.client = (
    await call("alice", "POST", "/clients", { organisationId: ids.org, name: "Northwind" })
  ).body.data.id;
  ids.project = (
    await call("alice", "POST", "/projects", {
      organisationId: ids.org,
      clientId: ids.client,
      code: "NW",
      name: "Northwind CRM",
    })
  ).body.data.id;
  ids.env = (await call("alice", "GET", `/projects/${ids.project}/environments`)).body.data[0].id;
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
  ids.template = (
    await call("alice", "GET", `/agent-templates?organisationId=${ids.org}`)
  ).body.data[0].id;
}, 60_000);

afterAll(async () => {
  await api?.close();
  await tdb?.close();
});

describe("Phase 7 acceptance", () => {
  it("publishes plans, starts a trial and shows the plan to members only (ZION-100)", async () => {
    const plans = await call(null, "GET", "/plans");
    expect(plans.body.data.map((p: { key: string }) => p.key)).toEqual([
      "starter",
      "professional",
      "business",
      "enterprise",
    ]);
    const starter = plans.body.data[0];
    expect(starter.monthlyPriceCents).toBe(2900);
    expect(starter.entitlements).toContainEqual({ key: "clients", limit: 5, enabled: true });
    expect((await call(null, "GET", "/platform/status")).body.data).toEqual({
      signupInviteOnly: false,
      selfServeBilling: true,
    });

    const trial = (await plan("viewer")).data;
    expect(trial).toMatchObject({ planKey: "professional", status: "trialing", active: true });
    expect(trial.entitlements).toContainEqual({
      key: "clients",
      limit: 25,
      enabled: true,
      used: 1,
    });
    expect((await call("viewer", "GET", `/organisations/${ids.org}/billing`)).status).toBe(403);
    expect((await call("alice", "GET", `/organisations/${ids.org}/billing`)).status).toBe(200);
    expect((await call("eve", "GET", `/organisations/${ids.org}/plan`)).status).toBe(404);
    // Billing state is not writable by members, even directly.
    await expect(
      tdb.asUser({ userId: users.alice!.id }, (tx) =>
        tx.query("update public.organisations set plan = 'enterprise' where id = $1", [ids.org]),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      tdb.asUser({ userId: users.alice!.id }, (tx) =>
        tx.query("update public.subscriptions set plan_key = 'enterprise'"),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("takes payment only through verified, deduplicated events for our own checkouts (ZION-101)", async () => {
    expect(
      (
        await call("mia", "POST", `/organisations/${ids.org}/billing/checkout`, {
          planKey: "starter",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call("alice", "POST", `/organisations/${ids.org}/billing/checkout`, {
          planKey: "enterprise",
        })
      ).status,
    ).toBe(409);

    // A forged payment for a checkout we never created changes nothing.
    const forged = await webhook(
      payments.sign({ type: "checkout.completed", reference: randomUUID(), planCode: "business" }),
    );
    expect(JSON.parse(forged.body).data.outcome).toBe("unmatched");
    const tampered = payments.sign({ type: "payment.failed", customerId: "x" });
    expect(
      (await webhook({ ...tampered, body: tampered.body.replace('"x"', '"y"') })).statusCode,
    ).toBe(401);

    await pay("starter");
    expect((await plan()).data).toMatchObject({ planKey: "starter", status: "active" });

    // Each delivery applies once; a failed renewal keeps the plan working during grace.
    const failed = payments.sign({
      type: "payment.failed",
      subscriptionId: `sim_sub_${ids.org}`,
    });
    expect(JSON.parse((await webhook(failed)).body).data.outcome).toBe("applied");
    expect(JSON.parse((await webhook(failed)).body).data.outcome).toBe("duplicate");
    expect((await plan()).data).toMatchObject({ status: "past_due", active: true });
    await webhook(
      payments.sign({ type: "payment.succeeded", subscriptionId: `sim_sub_${ids.org}` }),
    );
    expect((await plan()).data).toMatchObject({ status: "active" });
    const owner = await sql<{ n: number }>(
      "select count(*)::int as n from public.notifications where user_id = $1 and kind = 'billing.notice'",
      [users.alice!.id],
    );
    expect(owner[0]!.n).toBeGreaterThanOrEqual(2);
  });

  it("enforces the plan's limits and features in the database (ZION-102)", async () => {
    for (let i = 2; i <= 5; i++) {
      const res = await call("alice", "POST", "/clients", {
        organisationId: ids.org,
        name: `Client ${i}`,
      });
      expect(res.status).toBe(201);
    }
    const sixth = await call("alice", "POST", "/clients", { organisationId: ids.org, name: "Six" });
    expect(sixth.status).toBe(402);
    expect(sixth.body.error).toMatchObject({ code: "PLAN_LIMIT" });
    expect(sixth.body.error.message).toContain("5 clients");
    // Starter: two members (four already, from the trial) — no more invitations.
    const invite = await call("alice", "POST", `/organisations/${ids.org}/invitations`, {
      email: "new@example.test",
      role: "viewer",
    });
    expect(invite.status).toBe(402);
    expect(
      (await call("mia", "POST", `/projects/${ids.project}/workflows`, { name: "Flow" })).status,
    ).toBe(402);
    expect(
      (await call("mia", "POST", `/projects/${ids.project}/agents`, { name: "Custom" })).status,
    ).toBe(402);
    const templated = await call("mia", "POST", `/projects/${ids.project}/agents`, {
      name: "From template",
      templateId: ids.template,
    });
    expect(templated.status).toBe(201);
    ids.agent = templated.body.data.id;
    expect(
      (
        await call("mia", "POST", `/projects/${ids.project}/report-schedules`, {
          name: "Weekly",
          frequency: "weekly",
          timeOfDay: "08:00",
          timezone: "UTC",
          dayOfWeek: 1,
        })
      ).status,
    ).toBe(402);
    const meters = (await plan()).data.entitlements;
    expect(meters).toContainEqual({ key: "clients", limit: 5, enabled: true, used: 5 });
  });

  it("stops new work and AI when the subscription lapses but keeps data readable (D-061)", async () => {
    await sql(
      `update public.subscriptions set status = 'past_due', grace_ends_at = now() - interval '1 minute'
       where organisation_id = $1`,
      [ids.org],
    );
    const tick = await billingTick({ privileged: tdb.privileged, providers: {} });
    expect(tick.ended).toBe(1);
    expect((await plan()).data).toMatchObject({ status: "canceled", active: false });
    expect((await call("alice", "GET", `/clients?organisationId=${ids.org}`)).status).toBe(200);
    expect(
      (await call("alice", "POST", "/clients", { organisationId: ids.org, name: "Late" })).status,
    ).toBe(402);
    const budget = await tdb.asUser({ userId: users.mia!.id }, (tx) =>
      budgetState(tx, ids.org, ids.project),
    );
    expect(budget).toMatchObject({ exceeded: true });
    expect(budget.message).toContain("subscription is not active");

    // Paying again restores everything; cancelling keeps the paid period.
    await pay("business");
    expect((await plan()).data).toMatchObject({ planKey: "business", active: true });
    const cancel = await call("alice", "POST", `/organisations/${ids.org}/billing/cancel`);
    expect(cancel.body.data.outcome).toBe("applied");
    expect((await plan()).data).toMatchObject({ cancelAtPeriodEnd: true, active: true });
    expect((await call("alice", "POST", `/organisations/${ids.org}/billing/cancel`)).status).toBe(
      409,
    );
  });

  it("builds reports from database facts and delivers schedules once (ZION-104, ZION-105)", async () => {
    await sql(
      `insert into public.support_tickets (organisation_id, project_id, number, subject, status, resolved_at)
       values ($1, $2, 1001, 'Login fails', 'resolved', now()), ($1, $2, 1002, 'Slow export', 'open', null),
              ($1, $2, 1003, 'Typo', 'open', null)`,
      [ids.org, ids.project],
    );
    const report = await call("mia", "POST", `/projects/${ids.project}/reports`, {
      days: 7,
      aiSummary: true,
    });
    expect(report.status).toBe(201);
    expect(report.body.data.facts.tickets).toMatchObject({ received: 3, resolved: 1, open: 2 });
    expect(report.body.data.summarySource).toBe("ai");
    ids.report = report.body.data.id;
    expect((await call("viewer", "GET", `/reports/${ids.report}`)).status).toBe(200);
    expect((await call("eve", "GET", `/reports/${ids.report}`)).status).toBe(404);
    const viewerReport = await call("viewer", "POST", `/projects/${ids.project}/reports`, {
      aiSummary: true,
    });
    expect(viewerReport.body.data.summarySource).toBe("facts");
    expect((await call("viewer", "DELETE", `/reports/${ids.report}`)).status).toBe(403);

    const body = {
      name: "Weekly status",
      frequency: "weekly",
      timeOfDay: "08:00",
      timezone: "Africa/Johannesburg",
      dayOfWeek: 1,
      recipients: [users.viewer!.id],
    };
    expect(
      (
        await call("mia", "POST", `/projects/${ids.project}/report-schedules`, {
          ...body,
          recipients: [users.eve!.id],
        })
      ).status,
    ).toBe(400);
    expect(
      (await call("viewer", "POST", `/projects/${ids.project}/report-schedules`, body)).status,
    ).toBe(403);
    const schedule = await call("mia", "POST", `/projects/${ids.project}/report-schedules`, body);
    expect(schedule.status).toBe(201);
    await sql("update public.report_schedules set next_run_at = now() - interval '1 minute'");
    expect(await reportTick(ops)).toEqual({ due: 1, generated: 1 });
    expect(await reportTick(ops)).toEqual({ due: 0, generated: 0 });
    const delivered = await sql(
      "select title from public.notifications where user_id = $1 and kind = 'report.ready'",
      [users.viewer!.id],
    );
    expect(delivered).toHaveLength(1);
  });

  it("exports and deletes data on request without exposing secrets (ZION-110)", async () => {
    expect(
      (
        await call("mia", "POST", "/data-exports", {
          scope: "organisation",
          organisationId: ids.org,
        })
      ).status,
    ).toBe(403);
    const requested = await call("alice", "POST", "/data-exports", {
      scope: "organisation",
      organisationId: ids.org,
    });
    expect(requested.status).toBe(202);
    expect(jobs.at(-1)).toEqual({ name: "data.export", id: requested.body.data.id });
    expect(await buildExport(tdb.privileged, requested.body.data.id)).toMatchObject({
      status: "ready",
    });
    expect((await buildExport(tdb.privileged, requested.body.data.id)).status).toBe("skipped");
    const file = await call("alice", "GET", `/data-exports/${requested.body.data.id}/download`);
    expect(file.status).toBe(200);
    const json = gunzipSync(file.raw).toString("utf8");
    const data = JSON.parse(json);
    expect(data.tables.clients.length).toBeGreaterThanOrEqual(5);
    expect(data.tables.reports.length).toBeGreaterThanOrEqual(1);
    expect(json).not.toMatch(/token_hash|ciphertext|external_token|webhook_secret/);
    expect(
      (await call("eve", "GET", `/data-exports/${requested.body.data.id}/download`)).status,
    ).toBe(404);
    expect(
      (await call("mia", "GET", `/data-exports/${requested.body.data.id}/download`)).status,
    ).toBe(404);

    const mine = await call("viewer", "POST", "/data-exports", { scope: "account" });
    await buildExport(tdb.privileged, mine.body.data.id);
    const own = await call("viewer", "GET", `/data-exports/${mine.body.data.id}/download`);
    expect(JSON.parse(gunzipSync(own.raw).toString("utf8")).profile.email).toBe(
      "viewer@example.test",
    );

    // Account deletion: refused for a sole owner, allowed otherwise.
    expect(
      (await call("alice", "DELETE", "/me", { confirmEmail: "alice@example.test" })).status,
    ).toBe(409);
    expect(
      (await call("viewer", "DELETE", "/me", { confirmEmail: "someone@example.test" })).status,
    ).toBe(400);
    expect(
      (await call("viewer", "DELETE", "/me", { confirmEmail: "viewer@example.test" })).status,
    ).toBe(200);
    expect(await sql("select id from auth.users where id = $1", [users.viewer!.id])).toHaveLength(
      0,
    );

    // Organisation deletion: scheduled, cancellable, read-only meanwhile, then purged.
    const eveOrg = (await call("eve", "GET", "/organisations")).body.data[0];
    expect(
      (
        await call("eve", "POST", `/organisations/${eveOrg.id}/deletion`, {
          confirmSlug: "wrong",
        })
      ).status,
    ).toBe(400);
    const scheduled = await call("eve", "POST", `/organisations/${eveOrg.id}/deletion`, {
      confirmSlug: "eve-labs",
    });
    expect(scheduled.status).toBe(200);
    expect((await call("eve", "GET", `/organisations/${eveOrg.id}/plan`)).body.data.active).toBe(
      false,
    );
    await call("eve", "DELETE", `/organisations/${eveOrg.id}/deletion`);
    expect((await call("eve", "GET", `/organisations/${eveOrg.id}/plan`)).body.data.active).toBe(
      true,
    );
    await call("eve", "POST", `/organisations/${eveOrg.id}/deletion`, { confirmSlug: "eve-labs" });
    await sql(
      "update public.organisations set deletion_scheduled_for = now() - interval '1 minute' where id = $1",
      [eveOrg.id],
    );
    expect((await maintenanceTick(tdb.privileged)).purgedOrganisations).toBe(1);
    expect(
      await sql("select id from public.organisations where id = $1", [eveOrg.id]),
    ).toHaveLength(0);
    expect(
      await sql(
        "select id from public.audit_logs where organisation_id = $1 and action = 'organisation.purged'",
        [eveOrg.id],
      ),
    ).toHaveLength(1);
    // Eve keeps an account with no organisation, which the sweep below uses as the outsider.
    await call("eve", "POST", "/organisations", { name: "Eve Two", slug: "eve-two" });
  });

  it("gates sign-up during the private beta and collects feedback (ZION-108, ZION-113)", async () => {
    await sql("update public.feature_flags set enabled = true where key = 'signup.invite_only'");
    await expect(tdb.createUser("stranger@example.test")).rejects.toThrow(/invitation/);
    await sql("insert into public.beta_invitations (email) values ('guest@example.test')");
    await expect(tdb.createUser("guest@example.test")).resolves.toBeTruthy();
    expect((await call(null, "GET", "/platform/status")).body.data.signupInviteOnly).toBe(true);
    await sql("update public.feature_flags set enabled = false where key = 'signup.invite_only'");

    const feedback = await call("mia", "POST", "/feedback", {
      organisationId: ids.org,
      kind: "idea",
      message: "Weekly reports are useful.",
      rating: 5,
    });
    expect(feedback.status).toBe(201);
    expect(
      (
        await call("eve", "POST", "/feedback", {
          organisationId: ids.org,
          kind: "bug",
          message: "x",
        })
      ).status,
    ).toBe(404);
    const onboarding = (await call("mia", "GET", `/organisations/${ids.org}/onboarding`)).body.data;
    expect(onboarding.steps.find((s: { key: string }) => s.key === "provider").done).toBe(true);
    expect(onboarding.steps.find((s: { key: string }) => s.key === "mcp").done).toBe(false);
    expect(
      (await call("mia", "GET", `/organisations/${ids.org}/features`)).body.data,
    ).toMatchObject({ "billing.self_serve": true, "signup.invite_only": false });
  });

  it("lets operators grant plans, flags and beta access, and read pilot data (ZION-113)", async () => {
    const db = tdb.privileged;
    const opsOrg = (
      await call("mia", "POST", "/organisations", { name: "Ops Labs", slug: "ops-labs" })
    ).body.data.id;
    const granted = await grantPlan(db, "ops-labs", "business", {
      limits: ["clients=1", "custom_agents=off"],
    });
    expect(granted.custom).toEqual({ clients: 1, custom_agents: false });
    const evePlan = (await call("mia", "GET", `/organisations/${opsOrg}/plan`)).body.data;
    expect(evePlan).toMatchObject({ planKey: "business", status: "active", provider: "manual" });
    expect(evePlan.entitlements.find((e: { key: string }) => e.key === "clients").limit).toBe(1);
    expect(
      (await call("mia", "POST", "/clients", { organisationId: opsOrg, name: "One" })).status,
    ).toBe(201);
    expect(
      (await call("mia", "POST", "/clients", { organisationId: opsOrg, name: "Two" })).status,
    ).toBe(402);
    expect((await call("mia", "POST", `/organisations/${opsOrg}/billing/cancel`)).status).toBe(409);
    await expect(
      grantPlan(db, "ops-labs", "business", { limits: ["clients=lots"] }),
    ).rejects.toThrow(/whole number/);

    await setFlag(db, "billing.self_serve", "off", "ops-labs");
    expect(
      (await call("mia", "GET", `/organisations/${opsOrg}/plan`)).body.data.checkout.available,
    ).toBe(false);
    await setFlag(db, "billing.self_serve", "clear", "ops-labs");
    expect(
      (await call("mia", "GET", `/organisations/${opsOrg}/plan`)).body.data.checkout.available,
    ).toBe(true);
    await expect(setFlag(db, "no.such.flag", "on")).rejects.toThrow(/Unknown flag/);

    await inviteToBeta(db, "Pilot@Example.test", "Pilot customer");
    expect(
      await sql("select email from public.beta_invitations where email = 'pilot@example.test'"),
    ).toHaveLength(1);
    expect((await listFeedback(db)).some((f) => f.message === "Weekly reports are useful.")).toBe(
      true,
    );
    const metrics = await pilotMetrics(db);
    expect(metrics).toMatchObject({ days: 14 });
    expect(Number(metrics.organisations)).toBeGreaterThanOrEqual(2);
    expect(
      (
        await sql(
          "select 1 from public.audit_logs where action = 'subscription.granted' and organisation_id = $1",
          [opsOrg],
        )
      ).length,
    ).toBe(1);
  });

  it("never serves another tenant's data on any route (ZION-111)", async () => {
    const schedule = (await sql<{ id: string }>("select id from public.report_schedules"))[0]!.id;
    const exportId = (await sql<{ id: string }>("select id from public.data_exports limit 1"))[0]!
      .id;
    const byPrefix: Record<string, string> = {
      organisations: ids.org,
      clients: ids.client,
      projects: ids.project,
      environments: ids.env,
      agents: ids.agent,
      reports: ids.report,
      "report-schedules": schedule,
      "data-exports": exportId,
    };
    const PUBLIC =
      /^\/api\/v1\/(plans|platform\/status|webhooks\/|billing\/webhooks\/)|^\/api\/v1\/?$/;
    const secured = routes.filter(
      (r) =>
        r.url.startsWith("/api/v1/") &&
        !PUBLIC.test(r.url) &&
        !["HEAD", "OPTIONS"].includes(r.method),
    );
    expect(secured.length).toBeGreaterThan(100);
    const problems: string[] = [];
    for (const route of secured) {
      const segments = route.url.replace("/api/v1", "").split("/");
      const path = segments
        .map((segment, i) => {
          if (!segment.startsWith(":")) return segment;
          if (segment === ":userId") return users.alice!.id;
          return byPrefix[segments[i - 1] ?? ""] ?? randomUUID();
        })
        .join("/");
      const url = `${path}?organisationId=${ids.org}&projectId=${ids.project}&clientId=${ids.client}`;
      const payload = ["POST", "PATCH", "PUT", "DELETE"].includes(route.method)
        ? { organisationId: ids.org, projectId: ids.project, clientId: ids.client }
        : undefined;

      const anonymous = await call(null, route.method, url, payload);
      if (anonymous.status !== 401)
        problems.push(`${route.method} ${route.url}: anonymous ${anonymous.status}`);

      const outsider = await call("eve", route.method, url, payload);
      const leaked = /Acme Launch|acme-launch|Northwind/.test(outsider.text);
      const hasParams = route.url.includes(":");
      if (outsider.status >= 500 || leaked || (hasParams && outsider.status < 400)) {
        problems.push(
          `${route.method} ${route.url}: outsider ${outsider.status}${leaked ? " (leak)" : ""}`,
        );
      }
    }
    expect(problems).toEqual([]);
  });
});
