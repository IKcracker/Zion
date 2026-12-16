#!/usr/bin/env node
// API load test (ZION-112). Seeds the blueprint's private-pilot shape (§70: 10 organisations,
// 100 projects) with fresh accounts, then runs concurrent virtual users over a weighted mix of
// reads and writes for a fixed time and reports throughput, latency percentiles and errors.
//
//   node scripts/load/api-load.mjs --env apps/web/.env.local [--api http://localhost:4000]
//        [--orgs 10] [--projects 10] [--users 20] [--seconds 30] [--think 100]
//
// Each virtual user signs in as its own account (the API limits requests per person) and waits
// --think milliseconds between requests.
//
// Run it against staging, never production: it creates accounts and data. Exit code 1 when the
// error rate is at least 1% or the overall p95 exceeds --p95 milliseconds (default 500).
import { readFileSync } from "node:fs";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, value, i, all) => {
    if (value.startsWith("--")) pairs.push([value.slice(2), all[i + 1]]);
    return pairs;
  }, []),
);
const env = Object.fromEntries(
  readFileSync(args.env ?? "apps/web/.env.local", "utf8")
    .split(/\r?\n/)
    .map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);
const SB = env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const API = `${args.api ?? "http://localhost:4000"}/api/v1`;
const ORGS = Number(args.orgs ?? 10);
const PROJECTS = Number(args.projects ?? 10);
const USERS = Number(args.users ?? 20);
const SECONDS = Number(args.seconds ?? 30);
const THINK_MS = Number(args.think ?? 100);
const P95_LIMIT = Number(args.p95 ?? 500);
const run = Date.now().toString(36);

async function signUp(i) {
  const res = await fetch(`${SB}/auth/v1/signup`, {
    method: "POST",
    headers: { apikey: ANON, "content-type": "application/json" },
    body: JSON.stringify({
      email: `load-${run}-${i}@example.test`,
      password: "load-test-password-42",
    }),
  });
  const body = await res.json();
  if (!body.access_token)
    throw new Error(`sign-up failed (${res.status}); is sign-up invite-only?`);
  return body.access_token;
}
const call = async (token, method, path, body) => {
  const started = performance.now();
  try {
    const res = await fetch(API + path, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, ms: performance.now() - started, data: json?.data };
  } catch {
    return { status: 0, ms: performance.now() - started, data: null };
  }
};

// ── Seed ──────────────────────────────────────────────
const seedStart = performance.now();
const tenants = [];
for (let o = 0; o < ORGS; o++) {
  const token = await signUp(o);
  const org = (
    await call(token, "POST", "/organisations", { name: `Load ${o}`, slug: `load-${run}-${o}` })
  ).data;
  const client = (
    await call(token, "POST", "/clients", { organisationId: org.id, name: `Client ${o}` })
  ).data;
  const projects = [];
  for (let p = 0; p < PROJECTS; p++) {
    const project = (
      await call(token, "POST", "/projects", {
        organisationId: org.id,
        clientId: client.id,
        code: `P${p}`,
        name: `Project ${p}`,
      })
    ).data;
    if (project) projects.push(project.id);
  }
  tenants.push({ token, org: org.id, projects });
}
// One account per virtual user: the first owns each organisation, the rest join as admins.
const people = tenants.map((t) => ({ ...t }));
for (let u = ORGS; u < USERS; u++) {
  const tenant = tenants[u % ORGS];
  const token = await signUp(u);
  const email = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).email;
  const invite = (
    await call(tenant.token, "POST", `/organisations/${tenant.org}/invitations`, {
      email,
      role: "admin",
    })
  ).data;
  await call(token, "POST", "/invitations/accept", { token: invite.token });
  people.push({ ...tenant, token });
}
console.log(
  `Seeded ${ORGS} organisations, ${tenants.reduce((n, t) => n + t.projects.length, 0)} projects in ${Math.round(performance.now() - seedStart)} ms`,
);

// ── Mix (weights sum to 100) ──────────────────────────
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const MIX = [
  [20, "GET /me", (t) => call(t.token, "GET", "/me")],
  [15, "GET /organisations/:id/plan", (t) => call(t.token, "GET", `/organisations/${t.org}/plan`)],
  [15, "GET /projects", (t) => call(t.token, "GET", `/projects?organisationId=${t.org}`)],
  [10, "GET /tickets", (t) => call(t.token, "GET", `/tickets?organisationId=${t.org}`)],
  [10, "GET /usage", (t) => call(t.token, "GET", `/usage?organisationId=${t.org}`)],
  [10, "GET /reports", (t) => call(t.token, "GET", `/reports?organisationId=${t.org}`)],
  [5, "GET /notifications", (t) => call(t.token, "GET", `/notifications?organisationId=${t.org}`)],
  [
    10,
    "POST /projects/:id/tickets",
    (t) =>
      call(t.token, "POST", `/projects/${pick(t.projects)}/tickets`, {
        subject: `Load ticket ${Math.random().toString(36).slice(2)}`,
      }),
  ],
  [
    5,
    "POST /projects/:id/reports",
    (t) => call(t.token, "POST", `/projects/${pick(t.projects)}/reports`, { days: 7 }),
  ],
];
const choose = () => {
  let r = Math.random() * 100;
  for (const entry of MIX) if ((r -= entry[0]) < 0) return entry;
  return MIX[0];
};

const samples = new Map(MIX.map(([, name]) => [name, []]));
const errors = new Map();
const deadline = performance.now() + SECONDS * 1000;
const started = performance.now();
await Promise.all(
  Array.from({ length: USERS }, async (_, u) => {
    const tenant = people[u % people.length];
    while (performance.now() < deadline) {
      if (THINK_MS > 0) await new Promise((r) => setTimeout(r, THINK_MS * (0.5 + Math.random())));
      const [, name, fn] = choose();
      const result = await fn(tenant);
      samples.get(name).push(result.ms);
      if (result.status === 0 || result.status >= 400) {
        const key = `${name} → ${result.status}`;
        errors.set(key, (errors.get(key) ?? 0) + 1);
      }
    }
  }),
);
const elapsed = (performance.now() - started) / 1000;

// ── Report ────────────────────────────────────────────
const pct = (values, p) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
};
const all = [...samples.values()].flat();
const errorCount = [...errors.values()].reduce((a, b) => a + b, 0);
const rows = [...samples].map(([name, values]) => ({
  endpoint: name,
  requests: values.length,
  p50: Math.round(pct(values, 50)),
  p95: Math.round(pct(values, 95)),
  p99: Math.round(pct(values, 99)),
  max: Math.round(Math.max(0, ...values)),
}));
console.table(rows);
const summary = {
  users: USERS,
  seconds: Math.round(elapsed),
  requests: all.length,
  rps: Math.round(all.length / elapsed),
  p50: Math.round(pct(all, 50)),
  p95: Math.round(pct(all, 95)),
  p99: Math.round(pct(all, 99)),
  errorRate: all.length ? Number(((errorCount / all.length) * 100).toFixed(2)) : 100,
  errors: Object.fromEntries(errors),
};
console.log(JSON.stringify(summary, null, 2));
const pass = summary.errorRate < 1 && summary.p95 <= P95_LIMIT;
console.log(pass ? "PASS" : `FAIL (error rate < 1% and p95 <= ${P95_LIMIT} ms required)`);
process.exitCode = pass ? 0 : 1;
