import type { PrivilegedDatabase } from "@zion/database";
import { z } from "zod";

/**
 * Operator commands for the private beta (ZION-113, D-065). They run with the service role from a
 * trusted shell (`pnpm --filter @zion/api ops`), never from a request, and every change to an
 * organisation is written to its audit log.
 */
export class OpsError extends Error {}

const emailSchema = z.email().trim().toLowerCase().max(320);
const flagSchema = z.string().regex(/^[a-z][a-z0-9_.]{1,60}$/);
const LIMIT_KEYS = [
  "clients",
  "projects",
  "members",
  "mcp_connections",
  "agents",
  "report_schedules",
];
const FEATURE_KEYS = ["custom_agents", "automated_support", "visual_workflows"];

async function organisationBySlug(db: PrivilegedDatabase, slug: string) {
  const org = (
    await db.query<{ id: string; name: string }>(
      "select id, name from public.organisations where slug = $1",
      [slug],
    )
  ).rows[0];
  if (!org) throw new OpsError(`No organisation with slug "${slug}".`);
  return org;
}

const audit = (
  db: PrivilegedDatabase,
  organisationId: string,
  action: string,
  metadata: Record<string, unknown>,
) =>
  db.query(
    `insert into public.audit_logs (organisation_id, action, target_type, target_id, metadata)
     values ($1, $2, 'organisations', $1, $3)`,
    [organisationId, action, JSON.stringify({ ...metadata, by: "operator" })],
  );

/** Allows an email address to sign up while `signup.invite_only` is on. */
export async function inviteToBeta(db: PrivilegedDatabase, email: string, note = "") {
  const address = emailSchema.parse(email);
  await db.query(
    `insert into public.beta_invitations (email, note) values ($1, $2)
     on conflict (email) do update set note = excluded.note`,
    [address, note.slice(0, 300)],
  );
  return { email: address };
}

/** Sets a flag globally, or for one organisation (`clear` removes the organisation's override). */
export async function setFlag(
  db: PrivilegedDatabase,
  key: string,
  value: "on" | "off" | "clear",
  orgSlug?: string,
) {
  const flag = flagSchema.parse(key);
  const known = await db.query("select 1 from public.feature_flags where key = $1", [flag]);
  if (known.rows.length === 0) throw new OpsError(`Unknown flag "${flag}".`);
  if (!orgSlug) {
    if (value === "clear") throw new OpsError("Only an organisation override can be cleared.");
    await db.query(
      "update public.feature_flags set enabled = $2, updated_at = now() where key = $1",
      [flag, value === "on"],
    );
    return { flag, scope: "global", value };
  }
  const org = await organisationBySlug(db, orgSlug);
  if (value === "clear") {
    await db.query(
      "delete from public.organisation_feature_flags where organisation_id = $1 and flag_key = $2",
      [org.id, flag],
    );
  } else {
    await db.query(
      `insert into public.organisation_feature_flags (organisation_id, flag_key, enabled) values ($1, $2, $3)
       on conflict (organisation_id, flag_key) do update set enabled = excluded.enabled`,
      [org.id, flag, value === "on"],
    );
  }
  await audit(db, org.id, "feature_flag.changed", { flag, value });
  return { flag, scope: orgSlug, value };
}

/**
 * Grants a plan by agreement (enterprise, pilots): provider `manual`, active until `until` (open-ended
 * when omitted), with optional custom limits (`clients=40`, `agents=unlimited`, `custom_agents=on`).
 */
export async function grantPlan(
  db: PrivilegedDatabase,
  orgSlug: string,
  planKey: string,
  options: { until?: string; limits?: string[] } = {},
) {
  const org = await organisationBySlug(db, orgSlug);
  const plan = await db.query("select 1 from public.subscription_plans where key = $1", [planKey]);
  if (plan.rows.length === 0) throw new OpsError(`Unknown plan "${planKey}".`);
  const until = options.until ? new Date(options.until) : null;
  if (until && (Number.isNaN(until.getTime()) || until.getTime() <= Date.now())) {
    throw new OpsError("--until must be a future date (YYYY-MM-DD).");
  }
  const custom: Record<string, number | boolean | null> = {};
  for (const pair of options.limits ?? []) {
    const [key, raw] = pair.split("=");
    if (key && LIMIT_KEYS.includes(key) && raw !== undefined) {
      if (raw === "unlimited") custom[key] = null;
      else if (/^\d{1,7}$/.test(raw)) custom[key] = Number(raw);
      else throw new OpsError(`${key} must be a whole number or "unlimited".`);
    } else if (key && FEATURE_KEYS.includes(key) && (raw === "on" || raw === "off")) {
      custom[key] = raw === "on";
    } else {
      throw new OpsError(`Unknown entitlement "${pair}".`);
    }
  }
  await db.transaction(async (tx) => {
    await tx.query(
      `insert into public.subscriptions (organisation_id, plan_key, status, provider, current_period_end,
         custom_entitlements, cancel_at_period_end, grace_ends_at, provider_updated_at)
       values ($1, $2, 'active', 'manual', $3, $4, false, null, now())
       on conflict (organisation_id) do update set plan_key = excluded.plan_key, status = 'active',
         provider = 'manual', current_period_end = excluded.current_period_end,
         custom_entitlements = excluded.custom_entitlements, cancel_at_period_end = false,
         grace_ends_at = null, external_subscription_id = null, external_token = null,
         provider_updated_at = now()`,
      [org.id, planKey, until?.toISOString() ?? null, JSON.stringify(custom)],
    );
    await tx.query(
      `insert into public.audit_logs (organisation_id, action, target_type, target_id, metadata)
       values ($1, 'subscription.granted', 'organisations', $1, $2)`,
      [
        org.id,
        JSON.stringify({ planKey, until: until?.toISOString() ?? null, custom, by: "operator" }),
      ],
    );
  });
  return { organisation: org.name, planKey, until: until?.toISOString() ?? null, custom };
}

export async function listFeedback(db: PrivilegedDatabase, days = 14, limit = 50) {
  const { rows } = await db.query<{
    createdAt: string;
    kind: string;
    rating: number | null;
    organisation: string | null;
    author: string | null;
    page: string | null;
    message: string;
  }>(
    `select f.created_at as "createdAt", f.kind, f.rating, o.name as organisation,
       coalesce(p.full_name, p.email) as author, f.page, f.message
     from public.feedback f
     left join public.organisations o on o.id = f.organisation_id
     left join public.profiles p on p.id = f.user_id
     where f.created_at > now() - make_interval(days => $1)
     order by f.created_at desc limit $2`,
    [days, limit],
  );
  return rows;
}

/** Pilot health in one query: adoption, activity, plans and feedback over the last `days`. */
export async function pilotMetrics(db: PrivilegedDatabase, days = 14) {
  const { rows } = await db.query<Record<string, unknown>>(
    `select
       (select count(*)::int from public.organisations where deletion_scheduled_for is null) as organisations,
       (select count(*)::int from public.organisations where created_at > now() - make_interval(days => $1)) as new_organisations,
       (select count(*)::int from public.profiles) as people,
       (select count(distinct organisation_id)::int from public.audit_logs
          where created_at > now() - make_interval(days => $1)) as active_organisations,
       (select count(*)::int from public.ai_conversations where created_at > now() - make_interval(days => $1)) as conversations,
       (select coalesce(sum(cost_usd), 0)::float8 from public.ai_usage where created_at > now() - make_interval(days => $1)) as ai_cost_usd,
       (select count(*)::int from public.mcp_connections where status = 'active') as active_mcp_connections,
       (select count(*)::int from public.knowledge_documents where created_at > now() - make_interval(days => $1)) as documents_added,
       (select count(*)::int from public.support_tickets where created_at > now() - make_interval(days => $1)) as tickets,
       (select count(*)::int from public.agent_runs where created_at > now() - make_interval(days => $1)) as agent_runs,
       (select count(*)::int from public.agent_runs where status in ('failed', 'timed_out')
          and created_at > now() - make_interval(days => $1)) as agent_runs_failed,
       (select count(*)::int from public.workflow_runs where created_at > now() - make_interval(days => $1)) as workflow_runs,
       (select count(*)::int from public.reports where created_at > now() - make_interval(days => $1)) as reports,
       (select count(*)::int from public.feedback where created_at > now() - make_interval(days => $1)) as feedback,
       (select round(avg(rating), 2)::float8 from public.feedback
          where rating is not null and created_at > now() - make_interval(days => $1)) as average_rating,
       (select coalesce(jsonb_object_agg(k, n), '{}') from (
          select plan_key || ':' || status as k, count(*)::int as n from public.subscriptions group by 1) s) as subscriptions`,
    [days],
  );
  return { days, ...rows[0] } as { days: number } & Record<string, unknown>;
}
