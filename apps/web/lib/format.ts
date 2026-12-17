/** Display helpers shared by server-rendered pages. */

const humanise = (value: string) => value.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
// Values that are acronyms read wrong when only the first letter is capitalised ("Uat").
const ACRONYMS: Record<string, string> = { uat: "UAT" };
export const label = (value: string | null | undefined) =>
  value ? (ACRONYMS[value] ?? humanise(value)) : "—";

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

/** "Unknown" alone reads like an error; say what is unknown. */
export const healthLabel = (health: string) =>
  health === "unknown" ? "Health not set" : label(health);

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

/**
 * Compact age for dense lists: "now", "5m", "3h", "2d", then a short date. Rendered on the server and
 * again in the browser, so callers mark the element with suppressHydrationWarning.
 */
export function formatRelative(value: string | null | undefined, now = Date.now()): string {
  if (!value) return "—";
  const seconds = Math.max(0, Math.round((now - new Date(value).getTime()) / 1000));
  if (seconds < 60) return "now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h`;
  if (seconds < 7 * 86_400) return `${Math.floor(seconds / 86_400)}d`;
  return new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** Up to two initials for an avatar: "Ada Lovelace" → "AL", "ops@acme.test" → "O". */
export function initialsOf(name: string | null | undefined): string {
  const words = (name ?? "")
    .replace(/@.*/, "")
    .split(/[\s._-]+/)
    .filter(Boolean);
  return (words.length > 1 ? words[0]![0]! + words[1]![0]! : (words[0]?.[0] ?? "?")).toUpperCase();
}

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

// ── Knowledge ─────────────────────────────
export const KNOWLEDGE_STATUS_TONE: Record<string, Tone> = {
  pending: "info",
  processing: "info",
  ready: "success",
  failed: "error",
  superseded: "neutral",
};
export const MEMORY_TONE: Record<string, Tone> = {
  proposed: "warning",
  verified: "success",
  rejected: "neutral",
};
export const ADR_TONE: Record<string, Tone> = {
  proposed: "warning",
  accepted: "success",
  superseded: "neutral",
  deprecated: "neutral",
  rejected: "neutral",
};
export const SCOPE_LABEL: Record<string, string> = {
  organisation: "Shared with the organisation",
  client: "Client",
  project: "Project",
};
export const formatBytes = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** Indexing state for a document row: the latest job wins while it is queued or running. */
export function documentState(d: {
  status: string;
  jobStatus: string | null;
  jobStage: string | null;
  jobProgress: number | null;
}): { text: string; busy: boolean } {
  if (d.jobStatus === "queued") return { text: "Queued", busy: true };
  if (d.jobStatus === "running") {
    return { text: `${label(d.jobStage ?? "processing")} · ${d.jobProgress ?? 0}%`, busy: true };
  }
  return { text: label(d.status), busy: false };
}

export const TICKET_STATUS_TONE: Record<string, Tone> = {
  open: "info",
  investigating: "info",
  awaiting_review: "warning",
  awaiting_customer: "neutral",
  in_progress: "info",
  resolved: "success",
  closed: "neutral",
};

export const PRIORITY_TONE: Record<string, Tone> = {
  low: "neutral",
  medium: "info",
  high: "warning",
  urgent: "error",
};

export const INVESTIGATION_TONE: Record<string, Tone> = {
  queued: "neutral",
  running: "info",
  completed: "success",
  failed: "error",
  cancelled: "neutral",
};

export const DRAFT_TONE: Record<string, Tone> = {
  draft: "neutral",
  pending_approval: "warning",
  approved: "info",
  rejected: "error",
  sending: "info",
  sent: "success",
  failed: "error",
};

export const PROPOSAL_TONE: Record<string, Tone> = {
  proposed: "warning",
  approved: "info",
  rejected: "neutral",
  opening: "info",
  opened: "success",
  failed: "error",
};

export const FINDING_TONE: Record<string, Tone> = {
  confirmed: "success",
  suspected: "warning",
  unknown: "neutral",
};

export const SOURCE_LABEL: Record<string, string> = {
  manual: "Created in Zion",
  webhook: "Webhook",
  zoho_desk: "Zoho Desk",
  github: "GitHub",
};

// ── Agents and workflows ─────────────────────────────
export const AUTOMATION_STATUS_TONE: Record<string, Tone> = {
  draft: "neutral",
  active: "success",
  paused: "warning",
  archived: "neutral",
};
export const RUN_TONE: Record<string, Tone> = {
  queued: "neutral",
  running: "info",
  waiting: "info",
  awaiting_approval: "warning",
  completed: "success",
  failed: "error",
  timed_out: "error",
  cancelled: "neutral",
};
export const STEP_TONE: Record<string, Tone> = {
  running: "info",
  waiting: "info",
  awaiting_approval: "warning",
  succeeded: "success",
  failed: "error",
  skipped: "neutral",
  cancelled: "neutral",
};
export const ACTIVE_RUN = ["queued", "running", "waiting", "awaiting_approval"];
export const formatDuration = (ms: number) =>
  ms < 1000
    ? `${ms} ms`
    : ms < 60_000
      ? `${(ms / 1000).toFixed(1)} s`
      : `${Math.round(ms / 60_000)} min`;
export const NOTIFICATION_LABEL: Record<string, string> = {
  "approval.requested": "Approval requests",
  "run.failed": "Failed runs",
  "run.completed": "Completed manual runs",
  "workflow.message": "Workflow messages",
  "billing.notice": "Billing notices",
  "report.ready": "Scheduled reports",
  "export.ready": "Data exports",
};

// ── Commercial launch (Phase 7) ─────────────────────
export const ENTITLEMENT_LABEL: Record<string, string> = {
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
/** Limits are numeric; the rest are on/off features. */
export const LIMIT_KEYS = [
  "clients",
  "projects",
  "members",
  "mcp_connections",
  "agents",
  "report_schedules",
];
export const SUBSCRIPTION_TONE: Record<string, Tone> = {
  trialing: "info",
  active: "success",
  past_due: "warning",
  canceled: "error",
};
export const EXPORT_TONE: Record<string, Tone> = {
  queued: "neutral",
  running: "info",
  ready: "success",
  failed: "error",
  expired: "neutral",
};
export const BILLING_OUTCOME_TONE: Record<string, Tone> = {
  applied: "success",
  ignored: "neutral",
  stale: "neutral",
  unmatched: "warning",
};
/** A monthly plan price; null means the plan is arranged by agreement. */
export const formatPrice = (cents: number | null, currency: string) =>
  cents === null
    ? "By agreement"
    : new Intl.NumberFormat("en-US", {
        style: "currency",
        currency,
        maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
      }).format(cents / 100);
export const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

/**
 * A link from an outside system, or undefined unless it is http(s). Stored links come from webhooks
 * and integrations, so a `javascript:` or `data:` value must never reach an href (D-070).
 */
export function webLink(url: string | null | undefined): string | undefined {
  return url && /^https?:\/\//i.test(url) ? url : undefined;
}

/** One audit entry as a sentence: "Project “Apollo” updated (status, health)". */
export function describeAudit(entry: {
  action: string;
  targetType: string;
  metadata: Record<string, unknown>;
}): string {
  const [table, op] = entry.action.split(".");
  const name = typeof entry.metadata.name === "string" ? ` “${entry.metadata.name}”` : "";
  const changed = Array.isArray(entry.metadata.changed)
    ? ` (${(entry.metadata.changed as string[]).map(label).join(", ")})`
    : "";
  const verb = op === "insert" ? "created" : op === "update" ? "updated" : "deleted";
  return `${label(table?.replace(/s$/, "") ?? entry.targetType)}${name} ${verb}${changed}`;
}
