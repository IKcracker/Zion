/**
 * Phase 5 acceptance (blueprint Prompt 5): an incoming ticket triggers an evidence-based
 * investigation, a structured proposal and a reply draft for approval; nothing reaches a customer
 * or a repository without a second person's approval. Mock tests: PGlite, the simulated model and
 * an in-memory GitHub; worker jobs run inline through the same functions the worker calls.
 */
import { createHmac, randomBytes } from "node:crypto";

import { SimulatedProvider } from "@zion/ai";
import { createTokenVerifier } from "@zion/auth";
import { createTestDatabase, type TestDatabase } from "@zion/database/testing";
import { signGenericWebhook } from "@zion/integrations";
import { createGuardedFetch, createVault, type EgressPolicy } from "@zion/security";
import {
  classifyTicket,
  deliverDraft,
  openPullRequest,
  runInvestigation,
  type SupportDeps,
  type SupportJob,
} from "@zion/support";
import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApi } from "./app";
import { loadApiEnv } from "./env";

const JWT_SECRET = "test-secret-test-secret-test-secret-0123";

let tdb: TestDatabase;
let api: Awaited<ReturnType<typeof buildApi>>;
let deps: SupportDeps;
const users: Record<string, { id: string; token: string }> = {};
const ids = { org: "", projectA: "", projectB: "", github: "", hook: "", ticket: "", draft: "" };
const secrets = { github: "", hook: "" };
const jobs: SupportJob[] = [];

// ───────────── In-memory GitHub (api.github.com only) ─────────────
const github = {
  files: new Map([
    [
      "main:src/orders.ts",
      "export function createOrder(input) {\n  return db.insert(input.id);\n}\n",
    ],
  ]),
  branches: new Map([["main", "c0ffee"]]),
  comments: [] as { issue: string; body: string; id: number }[],
  pulls: [] as { head: string; base: string; draft: boolean; number: number }[],
  calls: [] as string[],
};

const fakeGitHub: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const method = init?.method ?? "GET";
  github.calls.push(`${method} ${url.pathname}`);
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (url.origin !== "https://api.github.com" || !url.pathname.startsWith("/repos/acme/app")) {
    return json(404, { message: "Not Found" });
  }
  const path = decodeURIComponent(url.pathname.slice("/repos/acme/app".length));
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  let m: RegExpExecArray | null;
  if (path === "" && method === "GET")
    return json(200, { default_branch: "main", full_name: "acme/app" });
  if ((m = /^\/contents\/(.+)$/.exec(path))) {
    const ref = url.searchParams.get("ref") ?? "main";
    if (method === "PUT") {
      github.files.set(
        `${body.branch}:${m[1]}`,
        Buffer.from(body.content, "base64").toString("utf8"),
      );
      return json(200, { commit: { sha: "c1" } });
    }
    const text =
      github.files.get(`${ref}:${m[1]}`) ??
      (github.branches.has(ref) ? github.files.get(`main:${m[1]}`) : undefined);
    return text === undefined
      ? json(404, { message: "Not Found" })
      : json(200, {
          type: "file",
          encoding: "base64",
          content: Buffer.from(text).toString("base64"),
          sha: `sha-${ref}`,
        });
  }
  if ((m = /^\/git\/ref\/heads\/(.+)$/.exec(path))) {
    const sha = github.branches.get(m[1]!);
    return sha ? json(200, { object: { sha } }) : json(404, { message: "Not Found" });
  }
  if (path === "/git/refs" && method === "POST") {
    github.branches.set(body.ref.replace("refs/heads/", ""), body.sha);
    return json(201, {});
  }
  if (path === "/pulls" && method === "GET") {
    const head = url.searchParams.get("head");
    return json(
      200,
      github.pulls
        .filter((p) => `acme:${p.head}` === head)
        .map((p) => ({
          number: p.number,
          html_url: `https://github.com/acme/app/pull/${p.number}`,
        })),
    );
  }
  if (path === "/pulls" && method === "POST") {
    const number = 40 + github.pulls.length;
    github.pulls.push({ head: body.head, base: body.base, draft: body.draft, number });
    return json(201, { number, html_url: `https://github.com/acme/app/pull/${number}` });
  }
  if ((m = /^\/issues\/(\d+)\/comments$/.exec(path))) {
    if (method === "GET")
      return json(
        200,
        github.comments.filter((c) => c.issue === m![1]).map((c) => ({ id: c.id, body: c.body })),
      );
    const id = 900 + github.comments.length;
    github.comments.push({ issue: m[1]!, body: body.body, id });
    return json(201, { id });
  }
  return json(404, { message: "Not Found" });
};

// ───────────── Helpers ─────────────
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

async function webhook(id: string, raw: string, headers: Record<string, string>) {
  const res = await api.inject({
    method: "POST",
    url: `/api/v1/webhooks/${id}`,
    headers: { "content-type": "application/json", ...headers },
    payload: raw,
  });
  return { status: res.statusCode, body: JSON.parse(res.body) };
}

const githubSignature = (secret: string, raw: string) =>
  `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;

function genericHeaders(raw: string, offsetSeconds = 0) {
  const ts = String(Math.floor(Date.now() / 1000) + offsetSeconds);
  return { "x-zion-timestamp": ts, "x-zion-signature": signGenericWebhook(secrets.hook, ts, raw) };
}

/** Runs queued worker jobs inline, in order. */
async function drain() {
  while (jobs.length > 0) {
    const job = jobs.shift()!;
    if (job.name === "investigation.run")
      await runInvestigation(deps, job.id, { finalAttempt: true });
    else if (job.name === "ticket.classify") await classifyTicket(deps, job.id, job.actorId);
    else if (job.name === "draft.deliver") await deliverDraft(deps, job.id);
    else await openPullRequest(deps, job.id);
  }
}

beforeAll(async () => {
  tdb = await createTestDatabase();
  const vault = createVault([{ id: "t1", key: randomBytes(32) }]);
  const egress: EgressPolicy = { allowedPrivateHosts: [], maxResponseBytes: 1024 * 1024 };
  const createProvider = () => new SimulatedProvider({ delayMs: 0 });
  deps = {
    db: tdb,
    privileged: tdb.privileged,
    vault,
    mcp: { db: tdb, vault, fetch: createGuardedFetch(egress) },
    createProvider,
    simulatedEnabled: true,
    http: { fetch: fakeGitHub },
  };
  api = await buildApi(loadApiEnv({}), {
    logging: false,
    db: tdb,
    privileged: tdb.privileged,
    verifyToken: createTokenVerifier({ jwtSecret: JWT_SECRET }),
    mcp: { egress, fetch: createGuardedFetch(egress), vault },
    ai: { createProvider, simulatedEnabled: true },
    knowledge: { enqueue: async () => false },
    support: {
      enqueue: async (job) => {
        jobs.push(job);
        return true;
      },
      http: { fetch: fakeGitHub },
    },
  });

  for (const name of ["alice", "mia", "dev", "sam", "carol", "bob"]) await user(name);
  ids.org = (
    await call("alice", "POST", "/organisations", { name: "Acme Support", slug: "acme-support" })
  ).body.data.id;
  await call("bob", "POST", "/organisations", { name: "Other", slug: "other-support" });
  for (const key of ["A", "B"] as const) {
    const client = await call("alice", "POST", "/clients", {
      organisationId: ids.org,
      name: `Client ${key}`,
    });
    const project = await call("alice", "POST", "/projects", {
      organisationId: ids.org,
      clientId: client.body.data.id,
      code: `SUP${key}`,
      name: `Project ${key}`,
    });
    ids[`project${key}`] = project.body.data.id;
  }
  for (const [name, role, project] of [
    ["mia", "manager", ids.projectA],
    ["dev", "developer", ids.projectA],
    ["sam", "support", ids.projectA],
    ["carol", "developer", ids.projectB],
  ] as const) {
    const invite = await call("alice", "POST", `/organisations/${ids.org}/invitations`, {
      email: `${name}@example.test`,
      role,
    });
    await call(name, "POST", "/invitations/accept", { token: invite.body.data.token });
    await call("alice", "POST", `/projects/${project}/members`, { userId: users[name]!.id });
  }
  await call("alice", "POST", "/ai/providers", {
    organisationId: ids.org,
    kind: "simulated",
    name: "Sim",
  });
}, 60_000);

afterAll(async () => {
  await api?.close();
  await tdb?.close();
});

describe("Phase 5 acceptance", () => {
  it("verifies, deduplicates and routes webhook tickets", async () => {
    // Integrations are admin-only; secrets are shown once and never listed.
    const denied = await call("dev", "POST", "/integrations", {
      organisationId: ids.org,
      kind: "webhook",
      name: "X",
    });
    expect(denied.status).toBe(403);
    const gh = await call("alice", "POST", "/integrations", {
      organisationId: ids.org,
      kind: "github",
      name: "App repository",
      projectId: ids.projectA,
      config: { owner: "acme", repo: "app" },
      autoInvestigate: true,
      runAs: users.dev!.id,
    });
    expect(gh.status).toBe(201);
    ids.github = gh.body.data.integration.id;
    secrets.github = gh.body.data.webhookSecret;
    expect(
      (await call("alice", "PATCH", `/integrations/${ids.github}`, { status: "active" })).status,
    ).toBe(409);
    expect(
      (
        await call("alice", "PUT", `/integrations/${ids.github}/credential`, {
          credential: { token: "ghp_test_token_0123456789abcdef" },
        })
      ).status,
    ).toBe(200);
    expect(
      (await call("alice", "PATCH", `/integrations/${ids.github}`, { status: "active" })).status,
    ).toBe(200);
    const listed = JSON.stringify(
      (await call("alice", "GET", `/integrations?organisationId=${ids.org}`)).body,
    );
    expect(listed).not.toContain(secrets.github);
    expect(listed).not.toContain("ghp_test_token_0123456789abcdef");

    const raw = JSON.stringify({
      action: "opened",
      issue: {
        number: 12,
        title: "Orders fail without an ID",
        body: "Creating an order returns 500.",
        html_url: "https://github.com/acme/app/issues/12",
        user: { login: "customer" },
      },
    });
    const headers = { "x-github-event": "issues", "x-github-delivery": "d-1" };
    expect(
      (
        await webhook(ids.github, raw, {
          ...headers,
          "x-hub-signature-256": githubSignature("wrong", raw),
        })
      ).status,
    ).toBe(401);
    const first = await webhook(ids.github, raw, {
      ...headers,
      "x-hub-signature-256": githubSignature(secrets.github, raw),
    });
    expect(first).toMatchObject({ status: 200, body: { data: { accepted: 1 } } });
    const replay = await webhook(ids.github, raw, {
      ...headers,
      "x-hub-signature-256": githubSignature(secrets.github, raw),
    });
    expect(replay.body.data).toMatchObject({ accepted: 0, duplicate: 1 });

    // Generic webhook: explicit routes; anything unmatched waits in triage.
    const hook = await call("alice", "POST", "/integrations", {
      organisationId: ids.org,
      kind: "webhook",
      name: "Portal",
    });
    ids.hook = hook.body.data.integration.id;
    secrets.hook = hook.body.data.webhookSecret;
    await call("alice", "PUT", `/integrations/${ids.hook}/routes`, {
      routes: [
        { matchField: "email_domain", matchValue: "client-a.test", projectId: ids.projectA },
      ],
    });
    await call("alice", "PATCH", `/integrations/${ids.hook}`, { status: "active" });
    const routed = JSON.stringify({
      id: "P-1",
      subject: "Invoice export is empty",
      reporter: { email: "ana@client-a.test" },
    });
    const unknown = JSON.stringify({
      id: "P-2",
      subject: "Cannot log in",
      reporter: { email: "zed@elsewhere.test" },
    });
    expect((await webhook(ids.hook, routed, genericHeaders(routed, -600))).status).toBe(401);
    expect((await webhook(ids.hook, routed, genericHeaders(routed))).body.data.accepted).toBe(1);
    expect((await webhook(ids.hook, unknown, genericHeaders(unknown))).body.data.unmatched).toBe(1);

    const triage = await call("alice", "GET", `/tickets?organisationId=${ids.org}&triage=true`);
    expect(triage.body.data.tickets.map((t: { subject: string }) => t.subject)).toEqual([
      "Cannot log in",
    ]);
    expect(
      (await call("dev", "GET", `/tickets?organisationId=${ids.org}&triage=true`)).body.data
        .tickets,
    ).toHaveLength(0);
    expect((await call("dev", "GET", `/tickets/${triage.body.data.tickets[0].id}`)).status).toBe(
      404,
    );
  });

  it("investigates automatically with cited evidence, a classification and a reply draft", async () => {
    await drain();
    const list = await call(
      "dev",
      "GET",
      `/tickets?organisationId=${ids.org}&projectId=${ids.projectA}`,
    );
    ids.ticket = list.body.data.tickets.find(
      (t: { externalId: string }) => t.externalId === "12",
    ).id;
    const detail = (await call("dev", "GET", `/tickets/${ids.ticket}`)).body.data;
    expect(detail.ticket.status).toBe("awaiting_review");
    expect(detail.ticket.category).toBe("uncategorised"); // AI classification is only a suggestion
    expect(detail.ticket.aiCategory).toBeTruthy();
    const investigation = detail.investigations[0];
    expect(investigation).toMatchObject({ status: "completed", triggerType: "automatic" });

    const full = (await call("dev", "GET", `/investigations/${investigation.id}`)).body.data;
    const labels = full.evidence.map((e: { label: string }) => e.label);
    expect(full.evidence[0]).toMatchObject({ label: "E1", kind: "ticket" });
    for (const finding of full.findings) {
      for (const label of finding.evidenceLabels) expect(labels).toContain(label);
      if (finding.status === "confirmed") expect(finding.evidenceLabels.length).toBeGreaterThan(0);
    }
    expect(full.drafts[0]).toMatchObject({
      authorKind: "ai",
      status: "draft",
      delivery: "external",
    });
    ids.draft = full.drafts[0].id;

    const applied = await call("dev", "POST", `/tickets/${ids.ticket}/apply-classification`);
    expect(applied.body.data.category).toBe(detail.ticket.aiCategory);
    const usage = await tdb.db.query<{ n: number }>(
      "select count(*)::int as n from public.ai_usage where purpose = 'investigation' and investigation_id = $1",
      [investigation.id],
    );
    expect(usage.rows[0]!.n).toBeGreaterThan(0);
  });

  it("needs a second person to approve a reply and sends only the approved text", async () => {
    // Nothing leaves before approval.
    expect(await deliverDraft(deps, ids.draft)).toMatchObject({ status: "skipped" });
    expect((await call("alice", "POST", `/response-drafts/${ids.draft}/send`)).status).toBe(409);
    const text = "Thanks for reporting this. We found the cause and are testing a fix.";
    expect(
      (await call("alice", "PATCH", `/response-drafts/${ids.draft}`, { body: text })).body.data
        .version,
    ).toBe(2);
    expect(
      (await call("alice", "POST", `/response-drafts/${ids.draft}/submit-for-approval`)).body.data
        .status,
    ).toBe("pending_approval");

    expect((await call("alice", "POST", `/response-drafts/${ids.draft}/approve`)).status).toBe(403); // own edit
    expect((await call("dev", "POST", `/response-drafts/${ids.draft}/approve`)).status).toBe(403); // role
    expect((await call("sam", "POST", `/response-drafts/${ids.draft}/approve`)).status).toBe(403); // role
    expect(
      (
        await call("mia", "PATCH", `/response-drafts/${ids.draft}`, {
          body: "Changed while pending",
        })
      ).status,
    ).toBe(403);
    expect(
      (await call("mia", "POST", `/response-drafts/${ids.draft}/approve`)).body.data.status,
    ).toBe("approved");
    expect(
      (
        await call("alice", "PATCH", `/response-drafts/${ids.draft}`, {
          body: "Changed after approval",
        })
      ).status,
    ).toBe(403);

    expect((await call("mia", "POST", `/response-drafts/${ids.draft}/send`)).status).toBe(202);
    await drain();
    expect(github.comments).toHaveLength(1);
    expect(github.comments[0]!.body.startsWith(text)).toBe(true);
    expect(github.comments[0]!.body).toContain(`<!-- zion:reply:${ids.draft} -->`);
    const detail = (await call("dev", "GET", `/tickets/${ids.ticket}`)).body.data;
    expect(detail.ticket.status).toBe("awaiting_customer");
    expect(detail.drafts[0]).toMatchObject({ status: "sent", externalId: "900" });
    expect(
      detail.comments.some(
        (c: { kind: string; body: string }) => c.kind === "reply" && c.body === text,
      ),
    ).toBe(true);
    // A repeated job sends nothing.
    expect(await deliverDraft(deps, ids.draft)).toMatchObject({ status: "skipped" });
    expect(github.comments).toHaveLength(1);
  });

  it("opens a draft pull request only after a reviewer approves the proposal", async () => {
    const started = await call("dev", "POST", `/projects/${ids.projectA}/investigations`, {
      title: "Order creation crashes",
      inputs: {
        error: "TypeError: cannot read properties of undefined (reading 'id')",
        repositoryPath: "src/orders.ts",
      },
    });
    expect(started.status).toBe(202);
    await drain();
    const full = (await call("dev", "GET", `/investigations/${started.body.data.investigationId}`))
      .body.data;
    expect(full.investigation.status).toBe("completed");
    expect(
      full.evidence.some(
        (e: { kind: string; title: string }) =>
          e.kind === "repository" && e.title === "src/orders.ts",
      ),
    ).toBe(true);
    const proposal = full.proposals[0];
    expect(proposal).toMatchObject({ filePath: "src/orders.ts", status: "proposed" });
    expect(github.pulls).toHaveLength(0);

    expect((await call("sam", "POST", `/code-proposals/${proposal.id}/approve`)).status).toBe(403);
    expect((await call("dev", "POST", `/code-proposals/${proposal.id}/approve`)).status).toBe(200);
    await drain();
    const after = (await call("dev", "GET", `/investigations/${started.body.data.investigationId}`))
      .body.data.proposals[0];
    expect(after).toMatchObject({ status: "opened", pullRequestNumber: 40 });
    expect(github.pulls[0]).toMatchObject({ draft: true, base: "main" });
    expect(github.pulls[0]!.head).toMatch(/^zion\/debug-/);
    expect(github.files.get(`${github.pulls[0]!.head}:src/orders.ts`)).toContain(
      proposal.proposedCode,
    );
    expect(github.files.get("main:src/orders.ts")).not.toContain("Zion");
    expect(github.calls.some((c) => c.includes("/merge"))).toBe(false);
    expect(await openPullRequest(deps, proposal.id)).toMatchObject({ status: "skipped" });
  });

  it("keeps tickets inside their tenant and project", async () => {
    expect((await call("carol", "GET", `/tickets/${ids.ticket}`)).status).toBe(404);
    expect((await call("bob", "GET", `/tickets/${ids.ticket}`)).status).toBe(404);
    expect((await call("bob", "GET", `/tickets?organisationId=${ids.org}`)).status).toBe(404);
    const carolList = await call("carol", "GET", `/tickets?organisationId=${ids.org}`);
    expect(carolList.body.data.tickets).toHaveLength(0);
    expect(
      (await call("carol", "POST", `/tickets/${ids.ticket}/comments`, { body: "hi" })).status,
    ).toBe(404);
    expect((await call("bob", "POST", `/response-drafts/${ids.draft}/approve`)).status).toBe(404);
  });

  it("publishes a resolution article into the project's knowledge", async () => {
    expect(
      (await call("dev", "PATCH", `/tickets/${ids.ticket}`, { status: "resolved" })).status,
    ).toBe(200);
    const article = await call("dev", "POST", `/tickets/${ids.ticket}/resolution-article`);
    expect(article.status).toBe(201);
    expect(article.body.data.body).toContain("Thanks for reporting this");
    const published = await call(
      "dev",
      "POST",
      `/resolution-articles/${article.body.data.id}/publish`,
    );
    expect(published.status).toBe(200);
    const doc = await tdb.db.query<{ category: string; name: string }>(
      `select d.category::text as category, c.name from public.knowledge_documents d
       join public.knowledge_collections c on c.id = d.collection_id where d.id = $1`,
      [published.body.data.documentId],
    );
    expect(doc.rows[0]).toEqual({ category: "resolution", name: "Support resolutions" });
    expect(
      (
        await call("dev", "PATCH", `/resolution-articles/${article.body.data.id}`, {
          title: "Changed",
        })
      ).status,
    ).toBe(403);
  });
});
