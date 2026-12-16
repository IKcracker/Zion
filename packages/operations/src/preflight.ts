import type { PrivilegedDatabase } from "@zion/database";

/**
 * Preflight for a staging or production deployment (ZION-125): what must be true of the
 * configuration, the database and Redis before the services start taking traffic. It reads and
 * reports; it changes nothing. Values are never printed, only what is wrong with them.
 */
export type PreflightStatus = "pass" | "warn" | "fail";
export interface PreflightFinding {
  area: "config" | "database" | "redis";
  check: string;
  status: PreflightStatus;
  detail: string;
}
export type PreflightTarget = "staging" | "production";

type Env = Record<string, string | undefined>;

const isLocal = (host: string) =>
  host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".local");

function urlProblem(value: string | undefined, protocols: string[]): string | null {
  if (!value) return "is not set";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "is not a URL";
  }
  if (!protocols.includes(url.protocol)) return `must use ${protocols.join(" or ")}`;
  if (isLocal(url.hostname)) return "points at this machine";
  return null;
}

const csv = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);

/** Looks like a placeholder someone forgot to replace. */
const PLACEHOLDER =
  /change[-_ ]?me|example|placeholder|dev[-_]?only|local[-_]?dev|secret123|^(.)\1+$/i;

export function checkConfiguration(env: Env, target: PreflightTarget): PreflightFinding[] {
  const out: PreflightFinding[] = [];
  const add = (check: string, status: PreflightStatus, detail: string) =>
    out.push({ area: "config", check, status, detail });
  const requireUrl = (name: string, protocols: string[], whenMissing: PreflightStatus = "fail") => {
    const problem = urlProblem(env[name], protocols);
    add(
      name,
      problem ? (env[name] ? "fail" : whenMissing) : "pass",
      problem ? `${name} ${problem}.` : "ok",
    );
  };

  add(
    "NODE_ENV",
    env.NODE_ENV === "production" ? "pass" : "fail",
    env.NODE_ENV === "production"
      ? "production"
      : "NODE_ENV must be production: anything else leaves simulated AI and simulated payments available.",
  );
  add(
    "ZION_ENABLE_SIMULATED_AI",
    env.ZION_ENABLE_SIMULATED_AI === "true" ? "warn" : "pass",
    env.ZION_ENABLE_SIMULATED_AI === "true"
      ? "Set but ignored in production; remove it so the intent is clear."
      : "off",
  );

  // Secrets
  const vaultKeys = csv(env.ZION_VAULT_KEYS);
  const badKey = vaultKeys.findIndex((entry) => {
    const at = entry.indexOf(":");
    return at <= 0 || Buffer.from(entry.slice(at + 1), "base64").length !== 32;
  });
  add(
    "ZION_VAULT_KEYS",
    vaultKeys.length === 0 || badKey !== -1 ? "fail" : "pass",
    vaultKeys.length === 0
      ? "Not set: credentials for MCP servers, AI providers and integrations cannot be stored."
      : badKey !== -1
        ? `Entry ${badKey + 1} is not "<id>:<base64 of 32 bytes>".`
        : `${vaultKeys.length} key${vaultKeys.length === 1 ? "" : "s"}; the first encrypts`,
  );
  const tokenSecret = env.ZION_MCP_TOKEN_SECRET ?? "";
  add(
    "ZION_MCP_TOKEN_SECRET",
    tokenSecret.length < 32 || PLACEHOLDER.test(tokenSecret) ? "fail" : "pass",
    tokenSecret.length < 32
      ? "Not set, or shorter than 32 characters."
      : PLACEHOLDER.test(tokenSecret)
        ? "Looks like a placeholder; generate a random value."
        : "set",
  );
  add(
    "METRICS_TOKEN",
    env.METRICS_TOKEN ? "pass" : "warn",
    env.METRICS_TOKEN
      ? "set"
      : "Not set: the services expose no /metrics, so nothing can alert on them.",
  );

  // Addresses
  requireUrl("DATABASE_URL", ["postgres:", "postgresql:"]);
  const redisProblem = urlProblem(env.REDIS_URL, ["redis:", "rediss:"]);
  add(
    "REDIS_URL",
    redisProblem ? "fail" : env.REDIS_URL!.startsWith("rediss:") ? "pass" : "warn",
    redisProblem
      ? `REDIS_URL ${redisProblem}.`
      : env.REDIS_URL!.startsWith("rediss:")
        ? "TLS"
        : "Not TLS (redis://). Fine on a private network only.",
  );
  requireUrl("SUPABASE_URL", ["https:"]);
  requireUrl("NEXT_PUBLIC_SITE_URL", ["https:"]);
  requireUrl("ZION_MCP_GATEWAY_URL", ["https:"]);
  if (env.SUPABASE_JWT_SECRET)
    add(
      "SUPABASE_JWT_SECRET",
      "warn",
      "The legacy shared secret is set. Hosted projects sign with asymmetric keys; leave this unset so tokens are verified against the project's published keys.",
    );

  // Browser origins
  for (const name of ["CORS_ORIGINS", "MCP_ALLOWED_ORIGINS"] as const) {
    const origins = csv(env[name]);
    const bad = origins.filter((o) => o.includes("*") || urlProblem(o, ["https:"]) !== null);
    add(
      name,
      bad.length > 0 ? "fail" : origins.length === 0 && name === "CORS_ORIGINS" ? "fail" : "pass",
      bad.length > 0
        ? `${bad.length} origin${bad.length === 1 ? " is" : "s are"} not an exact https origin (wildcards, http and localhost are refused).`
        : origins.length === 0
          ? name === "CORS_ORIGINS"
            ? "Not set: the web app's origin must be listed."
            : "none (no browser may call the gateway)"
          : `${origins.length} exact https origin${origins.length === 1 ? "" : "s"}`,
    );
  }
  add(
    "MCP_ALLOWED_PRIVATE_HOSTS",
    csv(env.MCP_ALLOWED_PRIVATE_HOSTS).length > 0 ? "fail" : "pass",
    csv(env.MCP_ALLOWED_PRIVATE_HOSTS).length > 0
      ? "Must be empty: it lets MCP connections reach private addresses over http."
      : "empty",
  );
  const hops = Number(env.TRUST_PROXY_HOPS ?? 0);
  add(
    "TRUST_PROXY_HOPS",
    hops >= 1 ? "pass" : "warn",
    hops >= 1
      ? `${hops} proxy hop${hops === 1 ? "" : "s"} trusted`
      : "0: behind a load balancer every client shares its address, so per-address limits and logs are wrong. Set it to the number of proxies in front.",
  );

  // Payments
  const provider = env.BILLING_PROVIDER ?? "none";
  if (provider === "simulated") {
    add("BILLING_PROVIDER", "fail", "simulated is for development; use paystack or none.");
  } else if (provider === "paystack") {
    const key = env.PAYSTACK_SECRET_KEY ?? "";
    const live = key.startsWith("sk_live_");
    const test = key.startsWith("sk_test_");
    add(
      "PAYSTACK_SECRET_KEY",
      !live && !test
        ? "fail"
        : target === "production" && test
          ? "fail"
          : target === "staging" && live
            ? "fail"
            : "pass",
      !live && !test
        ? "Not set, or not a Paystack secret key."
        : target === "production" && test
          ? "A test key in production: no real payment would be taken."
          : target === "staging" && live
            ? "A live key on staging: tests would charge real cards."
            : live
              ? "live key"
              : "test key",
    );
    add(
      "PAYSTACK_PLAN_CODES",
      env.PAYSTACK_PLAN_CODES ? "pass" : "fail",
      env.PAYSTACK_PLAN_CODES ? "set" : "Not set: checkout cannot map a plan to Paystack.",
    );
  } else {
    add(
      "BILLING_PROVIDER",
      "warn",
      "none: online checkout is off; plans are granted by the operator.",
    );
  }
  return out;
}

export async function checkDatabase(
  db: PrivilegedDatabase,
  migrationFiles: string[],
): Promise<PreflightFinding[]> {
  const out: PreflightFinding[] = [];
  const add = (check: string, status: PreflightStatus, detail: string) =>
    out.push({ area: "database", check, status, detail });
  try {
    await db.query("select 1");
  } catch (error) {
    add(
      "connection",
      "fail",
      `Cannot connect: ${error instanceof Error ? error.message.slice(0, 120) : "error"}`,
    );
    return out;
  }
  add("connection", "pass", "connected");

  const expected = migrationFiles.map((f) => f.slice(0, 14)).sort();
  let applied: string[] = [];
  try {
    applied = (
      await db.query<{ version: string }>(
        "select version from supabase_migrations.schema_migrations",
      )
    ).rows.map((r) => r.version);
  } catch {
    add(
      "migrations",
      "fail",
      "No migration history found: the schema has not been applied with the Supabase CLI.",
    );
  }
  if (applied.length > 0) {
    const pending = expected.filter((v) => !applied.includes(v));
    const unknown = applied.filter((v) => !expected.includes(v));
    add(
      "migrations",
      pending.length > 0 || unknown.length > 0 ? "fail" : "pass",
      pending.length > 0
        ? `${pending.length} not applied, first ${pending[0]}. Apply them before deploying this release.`
        : unknown.length > 0
          ? `${unknown.length} applied here but missing from this release (first ${unknown[0]}): the database is ahead of the code.`
          : `${expected.length} applied`,
    );
  }

  const one = async (sql: string) => Number((await db.query<{ n: number }>(sql)).rows[0]?.n ?? 0);
  const anon = await one(
    `select count(*)::int as n from information_schema.role_table_grants
     where grantee = 'anon' and table_schema = 'public'`,
  );
  add(
    "anonymous access",
    anon === 0 ? "pass" : "fail",
    anon === 0
      ? "the anon role has no table privileges"
      : `the anon role holds ${anon} table privileges`,
  );
  const noRls = await one(
    `select count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`,
  );
  add(
    "row-level security",
    noRls === 0 ? "pass" : "fail",
    noRls === 0 ? "enabled on every public table" : `${noRls} public tables have it off`,
  );
  const noApiOnly = await one(
    `select count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and not exists (
       select 1 from pg_policy p where p.polrelid = c.oid and p.polname = 'zion_api_only' and not p.polpermissive)`,
  );
  add(
    "API-only access (D-069)",
    noApiOnly === 0 ? "pass" : "fail",
    noApiOnly === 0
      ? "every public table refuses the Data API"
      : `${noApiOnly} public tables lack the zion_api_only policy`,
  );
  const plans = await one("select count(*)::int as n from public.subscription_plans");
  add(
    "plans",
    plans > 0 ? "pass" : "fail",
    plans > 0 ? `${plans} plans` : "No plans: nobody could subscribe.",
  );

  const flags = (
    await db.query<{ key: string; enabled: boolean }>(
      "select key, enabled from public.feature_flags where key in ('signup.invite_only', 'billing.self_serve')",
    )
  ).rows;
  const inviteOnly = flags.find((f) => f.key === "signup.invite_only")?.enabled ?? false;
  add(
    "sign-up",
    inviteOnly ? "pass" : "warn",
    inviteOnly
      ? "invite only (private beta)"
      : "Open to anyone. During the private beta turn on signup.invite_only (ops flag:set).",
  );
  return out;
}

/** The part of an ioredis client this needs. */
export interface PreflightRedis {
  ping(): Promise<string>;
  config(action: "GET", parameter: string): Promise<unknown>;
}

export async function checkRedis(redis: PreflightRedis): Promise<PreflightFinding[]> {
  const out: PreflightFinding[] = [];
  const add = (check: string, status: PreflightStatus, detail: string) =>
    out.push({ area: "redis", check, status, detail });
  try {
    await redis.ping();
  } catch (error) {
    add(
      "connection",
      "fail",
      `Cannot connect: ${error instanceof Error ? error.message.slice(0, 120) : "error"}`,
    );
    return out;
  }
  add("connection", "pass", "connected");
  try {
    const reply = (await redis.config("GET", "maxmemory-policy")) as string[];
    const policy = reply?.[1];
    add(
      "eviction policy",
      policy === "noeviction" ? "pass" : "fail",
      policy === "noeviction"
        ? "noeviction"
        : `${policy ?? "unknown"}: queues need noeviction, or Redis may drop jobs when memory is full.`,
    );
  } catch {
    add(
      "eviction policy",
      "warn",
      "Could not be read (CONFIG is often disabled on managed Redis); confirm noeviction in the provider's settings.",
    );
  }
  return out;
}

export function formatPreflight(findings: PreflightFinding[]): string {
  const mark = { pass: "ok  ", warn: "WARN", fail: "FAIL" } as const;
  const lines = findings.map(
    (f) => `${mark[f.status]}  ${f.area.padEnd(8)} ${f.check.padEnd(26)} ${f.detail}`,
  );
  const fails = findings.filter((f) => f.status === "fail").length;
  const warns = findings.filter((f) => f.status === "warn").length;
  lines.push(
    "",
    fails > 0
      ? `Not ready: ${fails} failed, ${warns} to review.`
      : warns > 0
        ? `Ready, with ${warns} to review.`
        : "Ready.",
  );
  return lines.join("\n");
}
