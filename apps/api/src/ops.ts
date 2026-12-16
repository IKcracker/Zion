/**
 * Operator CLI for the private beta (ZION-113, D-065): `pnpm --filter @zion/api ops <command>`.
 * Uses DATABASE_URL with the service role from a trusted shell; nothing here is reachable over HTTP.
 */
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPool, createPrivilegedDatabase } from "@zion/database";
import { createRedis } from "@zion/queue";
import {
  checkConfiguration,
  checkDatabase,
  checkRedis,
  formatPreflight,
  grantPlan,
  inviteToBeta,
  listFeedback,
  OpsError,
  pilotMetrics,
  setFlag,
} from "@zion/operations";

const USAGE = `Usage: pnpm --filter @zion/api ops <command>

  beta:invite <email> [note]                 allow an address to sign up during the beta
  flag:set <flag> on|off [--org <slug>]      set a flag globally or for one organisation
  flag:set <flag> clear --org <slug>         remove an organisation's override
  plan:grant <org-slug> <plan> [--until YYYY-MM-DD] [limit=value ...]
                                             grant a plan by agreement, e.g. clients=40 agents=unlimited
  feedback:list [--days 14]                  recent feedback
  pilot:metrics [--days 14]                  adoption and activity across organisations
  preflight [--target staging|production]    check configuration, database and Redis before a
                                             deployment takes traffic; exits 1 when not ready`;

/** Reads only; run it with the environment the services will start with. */
async function preflight(target: "staging" | "production") {
  const findings = checkConfiguration(process.env, target);
  const migrations = readdirSync(
    fileURLToPath(new URL("../../../supabase/migrations", import.meta.url)),
  ).filter((f) => f.endsWith(".sql"));
  if (process.env.DATABASE_URL) {
    const pool = createPool(process.env.DATABASE_URL, { max: 1 });
    try {
      findings.push(...(await checkDatabase(createPrivilegedDatabase(pool), migrations)));
    } finally {
      await pool.end();
    }
  }
  if (process.env.REDIS_URL) {
    const redis = createRedis(process.env.REDIS_URL);
    redis.on("error", () => {});
    try {
      findings.push(
        ...(await Promise.race([
          checkRedis(redis),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("Redis did not answer within 5 seconds")), 5000),
          ),
        ]).catch((error: Error) => [
          {
            area: "redis" as const,
            check: "connection",
            status: "fail" as const,
            detail: error.message,
          },
        ])),
      );
    } finally {
      redis.disconnect();
    }
  }
  process.stdout.write(`${formatPreflight(findings)}\n`);
  if (findings.some((f) => f.status === "fail")) process.exitCode = 1;
}

function option(args: string[], name: string) {
  const at = args.indexOf(name);
  if (at === -1) return undefined;
  const value = args[at + 1];
  args.splice(at, 2);
  return value;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === "help" || command === "--help") {
    process.stdout.write(`${USAGE}
`);
    return;
  }
  if (command === "preflight") {
    const target = option(args, "--target") ?? "production";
    if (target !== "staging" && target !== "production")
      throw new OpsError("preflight --target staging|production");
    await preflight(target);
    return;
  }
  if (!process.env.DATABASE_URL) throw new OpsError("DATABASE_URL is not set.");
  const pool = createPool(process.env.DATABASE_URL, { max: 2 });
  const db = createPrivilegedDatabase(pool);
  try {
    const days = Number(option(args, "--days") ?? 14);
    let result: unknown;
    switch (command) {
      case "beta:invite":
        if (!args[0]) throw new OpsError("Give an email address.");
        result = await inviteToBeta(db, args[0], args.slice(1).join(" "));
        break;
      case "flag:set": {
        const org = option(args, "--org");
        const [flag, value] = args;
        if (!flag || !["on", "off", "clear"].includes(value ?? "")) {
          throw new OpsError("flag:set <flag> on|off|clear [--org <slug>]");
        }
        result = await setFlag(db, flag, value as "on" | "off" | "clear", org);
        break;
      }
      case "plan:grant": {
        const until = option(args, "--until");
        const [slug, plan, ...limits] = args;
        if (!slug || !plan) throw new OpsError("plan:grant <org-slug> <plan> [--until] [limits]");
        result = await grantPlan(db, slug, plan, { until, limits });
        break;
      }
      case "feedback:list":
        result = await listFeedback(db, days);
        break;
      case "pilot:metrics":
        result = await pilotMetrics(db, days);
        break;
      default:
        throw new OpsError(`Unknown command "${command}".\n\n${USAGE}`);
    }
    process.stdout.write(`${JSON.stringify(result, null, 2)}
`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof OpsError ? error.message : String(error)}
`);
  process.exitCode = 1;
});
