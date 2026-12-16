#!/usr/bin/env node
// Recovery drill (ZION-112) against the LOCAL stack. Two checks:
//
//  1. Backup and restore: dumps the database inside the local Supabase container, restores it into
//     a scratch database, compares row counts of key tables, then drops the scratch database.
//  2. Worker crash: starts its own worker on an isolated Redis database, queues data-export jobs,
//     hard-kills that worker part-way, starts it again and checks every export finishes exactly once.
//     The developer's own worker and Redis database are never touched.
//
//   node scripts/recovery/drill.mjs [--container supabase_db_zion] [--jobs 30]
//
// For staging and production, follow docs/LAUNCH_RUNBOOK.md (managed backups and point-in-time
// recovery); this script only proves the mechanics and measures them on local data.
import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, value, i, all) => {
    if (value.startsWith("--")) pairs.push([value.slice(2), all[i + 1]]);
    return pairs;
  }, []),
);
const CONTAINER = args.container ?? "supabase_db_zion";
const JOBS = Number(args.jobs ?? 30);
const root = resolve(import.meta.dirname, "../..");
const env = Object.fromEntries(
  readFileSync(resolve(root, ".env"), "utf8")
    .split(/\r?\n/)
    .map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);
const results = [];
const check = (name, ok, detail = "") =>
  results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const docker = (...cmd) =>
  execFileSync("docker", ["exec", CONTAINER, ...cmd], { encoding: "utf8" });
const psql = (db, sql) => docker("psql", "-U", "postgres", "-d", db, "-tAc", sql).trim();

// ── 1. Backup and restore ─────────────────────────────
const TABLES = [
  "organisations",
  "projects",
  "subscriptions",
  "ai_messages",
  "knowledge_chunks",
  "audit_logs",
  "reports",
];
const countSql = TABLES.map((t) => `(select count(*) from public.${t})`).join(" || ',' || ");
const before = psql("postgres", `select ${countSql}`);
let t = performance.now();
docker("pg_dump", "-U", "postgres", "-d", "postgres", "-Fc", "-f", "/tmp/zion-drill.dump");
const dumpMs = Math.round(performance.now() - t);
const size = docker("sh", "-c", "du -h /tmp/zion-drill.dump | cut -f1").trim();
psql("postgres", "drop database if exists zion_restore_drill");
psql("postgres", "create database zion_restore_drill");
t = performance.now();
let restoreWarnings = 0;
try {
  docker(
    "pg_restore",
    "-U",
    "postgres",
    "-d",
    "zion_restore_drill",
    "--no-owner",
    "/tmp/zion-drill.dump",
  );
} catch (error) {
  // Platform-managed objects (extensions, roles) may warn; the table comparison decides.
  restoreWarnings = (String(error.stderr).match(/error:/gi) ?? []).length;
}
const restoreMs = Math.round(performance.now() - t);
const after = psql("zion_restore_drill", `select ${countSql}`);
check(
  "Backup restores with identical row counts",
  before === after,
  `${TABLES.join("/")}: ${after}`,
);
check(
  "Backup and restore timings",
  true,
  `dump ${dumpMs} ms, ${size}; restore ${restoreMs} ms; ${restoreWarnings} restore warnings`,
);
psql("postgres", "drop database zion_restore_drill");
docker("rm", "-f", "/tmp/zion-drill.dump");

// ── 2. Worker crash and restart ───────────────────────
const requireFromDb = createRequire(resolve(root, "packages/database/package.json"));
const requireFromWorker = createRequire(resolve(root, "apps/worker/package.json"));
const pg = requireFromDb("pg");
const { Queue } = requireFromWorker("bullmq");
const REDIS_DB = 9;
const redisUrl = `${(env.REDIS_URL ?? "redis://localhost:6379").replace(/\/\d+$/, "")}/${REDIS_DB}`;
const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 2 });
// Organisations made by the load test (slug load-…) without an export in progress.
const targets = (
  await pool.query(
    `select o.id, m.user_id from public.organisations o
     join public.organisation_members m on m.organisation_id = o.id and m.role = 'owner'
     where o.slug like 'load-%' and o.deletion_scheduled_for is null
       and not exists (select 1 from public.data_exports e where e.organisation_id = o.id and e.status in ('queued', 'running'))
     order by o.created_at desc limit $1`,
    [JOBS],
  )
).rows;
if (targets.length < 3)
  throw new Error("Run scripts/load/api-load.mjs first: the drill exports its organisations.");
const ids = [];
for (const t of targets) {
  const row = await pool.query(
    `insert into public.data_exports (scope, organisation_id, requested_by) values ('organisation', $1, $2) returning id`,
    [t.id, t.user_id],
  );
  ids.push(row.rows[0].id);
}
const queue = new Queue("maintenance", { connection: { url: redisUrl } });
await queue.obliterate({ force: true }).catch(() => null);
for (const id of ids) {
  await queue.add("data.export", { id }, { jobId: `data.export-${id}`, attempts: 3 });
}

const startWorker = () =>
  spawn(process.execPath, ["--env-file=../../.env", "--import", "tsx", "src/index.ts"], {
    cwd: resolve(root, "apps/worker"),
    env: {
      ...process.env,
      REDIS_URL: redisUrl,
      WORKER_HEALTH_PORT: "4299",
      WORKER_CONCURRENCY: "5",
      LOG_LEVEL: "warn",
    },
    stdio: "ignore",
  });
const statuses = async () => {
  const { rows } = await pool.query(
    "select status, count(*)::int as n from public.data_exports where id = any($1::uuid[]) group by status",
    [ids],
  );
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
};
let worker = startWorker();
// Hard-kill the drill's own worker as soon as the first export is done.
for (let i = 0; i < 600; i++) {
  if (((await statuses()).ready ?? 0) >= 1) break;
  await sleep(100);
}
worker.kill("SIGKILL");
await sleep(1000);
const atCrash = await statuses();
const restart = performance.now();
worker = startWorker();
let final = atCrash;
// Interrupted jobs return after their lock expires (about 30 s).
for (let i = 0; i < 90; i++) {
  final = await statuses();
  if ((final.ready ?? 0) + (final.failed ?? 0) === ids.length) break;
  await sleep(1000);
}
const recoveredMs = Math.round(performance.now() - restart);
worker.kill("SIGKILL");
check(
  "Every export finished after a hard worker kill",
  final.ready === ids.length,
  `${ids.length} jobs; at kill ${JSON.stringify(atCrash)}; after restart ${JSON.stringify(final)} in ${recoveredMs} ms`,
);
const files = await pool.query(
  "select count(*)::int as n from private.data_export_files where export_id = any($1::uuid[])",
  [ids],
);
check(
  "Each export stored exactly once",
  files.rows[0].n === ids.length,
  `${files.rows[0].n} files`,
);
await queue.obliterate({ force: true }).catch(() => null);
await queue.close();
await pool.end();

console.log(results.join("\n"));
console.log(`${results.filter((r) => r.startsWith("PASS")).length}/${results.length} passed`);
process.exitCode = results.every((r) => r.startsWith("PASS")) ? 0 : 1;
