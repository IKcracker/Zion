/**
 * Plans and entitlements (ZION-100, D-059). The database (`subscription_plans`,
 * `plan_entitlements`) is the source of truth and enforces limits in triggers; this module only
 * names the keys and formats them.
 */
export const LIMIT_KEYS = [
  "clients",
  "projects",
  "members",
  "mcp_connections",
  "agents",
  "report_schedules",
] as const;
export const FEATURE_KEYS = ["custom_agents", "automated_support", "visual_workflows"] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];
export type FeatureKey = (typeof FEATURE_KEYS)[number];
export type EntitlementKey = LimitKey | FeatureKey;

export const ENTITLEMENT_LABELS: Record<EntitlementKey, string> = {
  clients: "Clients",
  projects: "Projects",
  members: "Members",
  mcp_connections: "MCP connections",
  agents: "Agents",
  report_schedules: "Scheduled reports",
  custom_agents: "Custom agents",
  automated_support: "Automated support",
  visual_workflows: "Visual workflows",
};

export const isLimitKey = (key: string): key is LimitKey =>
  (LIMIT_KEYS as readonly string[]).includes(key);

export interface Entitlement {
  key: EntitlementKey;
  /** Limits: null = unlimited. Features: unused. */
  limit: number | null;
  enabled: boolean;
  used: number;
}

export interface PlanRow {
  key: string;
  name: string;
  description: string;
  monthlyPriceCents: number | null;
  currency: string;
  selfServe: boolean;
  entitlements: { key: EntitlementKey; limit: number | null; enabled: boolean }[];
}

export const PLAN_SQL = `select p.key, p.name, p.description, p.monthly_price_cents as "monthlyPriceCents",
  p.currency, p.self_serve as "selfServe",
  coalesce((select jsonb_agg(jsonb_build_object('key', e.key, 'limit', e.limit_value, 'enabled', e.enabled)
    order by e.key) from public.plan_entitlements e where e.plan_key = p.key), '[]') as entitlements
  from public.subscription_plans p where p.active order by p.sort_order`;

/** How many grace days a failed renewal keeps a paid plan working (D-061). */
export const PAYMENT_GRACE_DAYS = 7;
/** Days between a deletion request and the purge; owners can cancel meanwhile (D-063). */
export const DELETION_GRACE_DAYS = 30;
