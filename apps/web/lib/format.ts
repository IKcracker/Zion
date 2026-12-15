/** Display helpers shared by server-rendered pages. */

const humanise = (value: string) => value.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
export const label = (value: string | null | undefined) => (value ? humanise(value) : "—");

export const ROLE_LABEL: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  manager: "Project manager",
  developer: "Developer",
  support: "Support",
  viewer: "Viewer",
};

export type Tone = "success" | "warning" | "error" | "neutral" | "info";

export const HEALTH_TONE: Record<string, Tone> = {
  on_track: "success",
  at_risk: "warning",
  off_track: "error",
  unknown: "neutral",
};

export function statusTone(status: string): Tone {
  if (["active", "live", "completed", "ongoing_support"].includes(status)) return "success";
  if (["on_hold", "inactive", "uat", "internal_testing"].includes(status)) return "warning";
  if (["cancelled", "archived", "suspended"].includes(status)) return "neutral";
  return "info";
}

const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
const dateTimeFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

export const formatDate = (value: string | null | undefined) =>
  value ? dateFormat.format(new Date(value)) : "—";
export const formatDateTime = (value: string | null | undefined) =>
  value ? `${dateTimeFormat.format(new Date(value))} UTC` : "—";

export const displayName = (person: { fullName: string | null; email: string }) =>
  person.fullName || person.email;

export const MCP_HEALTH_TONE: Record<string, Tone> = {
  healthy: "success",
  degraded: "warning",
  down: "error",
  unknown: "neutral",
};
export const MCP_STATUS_TONE: Record<string, Tone> = {
  active: "success",
  draft: "info",
  disabled: "neutral",
};
export const RISK_TONE: Record<string, Tone> = {
  low: "success",
  medium: "info",
  high: "warning",
  critical: "error",
};
export const REVIEW_TONE: Record<string, Tone> = {
  approved: "success",
  pending_review: "info",
  changed: "warning",
  rejected: "neutral",
};
export const OUTCOME_TONE: Record<string, Tone> = {
  allow: "success",
  approval: "warning",
  deny: "error",
};
export const EXECUTION_TONE: Record<string, Tone> = {
  succeeded: "success",
  running: "info",
  awaiting_approval: "warning",
  denied: "error",
  failed: "error",
  cancelled: "neutral",
};
export const APPROVAL_TONE: Record<string, Tone> = {
  pending: "warning",
  approved: "info",
  executed: "success",
  rejected: "neutral",
  expired: "neutral",
  cancelled: "neutral",
  failed: "error",
};

export const formatJson = (value: unknown) => JSON.stringify(value ?? {}, null, 2);

// ── AI workspace (Phase 3) ──────────────────────────────────────
const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});
const usdSmall = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumSignificantDigits: 2,
});
/** Dollars, keeping two significant digits for sub-cent amounts (estimates, not invoices). */
export const formatUsd = (value: number) =>
  value > 0 && value < 0.01 ? usdSmall.format(value) : usd.format(value);
export const formatTokens = (value: number) =>
  value >= 1_000_000
    ? `${(value / 1_000_000).toFixed(1)}M`
    : value >= 1_000
      ? `${(value / 1_000).toFixed(1)}k`
      : String(value);
export const PROVIDER_LABEL: Record<string, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  simulated: "Simulated (development)",
};
export const PROVIDER_STATUS_TONE: Record<string, Tone> = {
  active: "success",
  draft: "info",
  disabled: "neutral",
};
export const TOOL_CALL_TONE: Record<string, Tone> = {
  succeeded: "success",
  awaiting_approval: "warning",
  denied: "error",
  failed: "error",
  invalid: "error",
  skipped: "neutral",
};
