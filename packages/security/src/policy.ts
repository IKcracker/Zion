import { can, type OrgRole } from "@zion/auth";

/**
 * Central MCP execution policy engine (ZION-034, blueprint §22 and §44). A pure function: every
 * tool call — REST, MCP gateway and (later) agents — is decided here, and model output never
 * feeds into it. Callers must load every input from the database, never from the request.
 */
export const POLICY_VERSION = 1;

export const OPERATION_TYPES = ["read", "write", "delete", "execute"] as const;
export type OperationType = (typeof OPERATION_TYPES)[number];
export const RISK_LEVELS = ["low", "medium", "high", "critical"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];
export const REVIEW_STATUSES = ["pending_review", "approved", "rejected", "changed"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
/** Per-tool override. `allow` can only relax approval in non-production for non-destructive tools. */
export const POLICY_MODES = ["default", "allow", "approval", "deny"] as const;
export type PolicyMode = (typeof POLICY_MODES)[number];

/** Scopes an external MCP client token can carry (blueprint §21). */
export const MCP_SCOPES = ["tools:list", "tools:read", "actions:propose"] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

export type Outcome = "allow" | "approval" | "deny";

export interface PolicyInput {
  role: OrgRole;
  environment: { kind: string; productionWritesEnabled: boolean };
  connectionStatus: string;
  tool: {
    enabled: boolean;
    reviewStatus: ReviewStatus;
    removed: boolean;
    riskLevel: RiskLevel;
    operationType: OperationType;
    approvalRequired: boolean;
    policyMode: PolicyMode;
  };
  /** Present for external MCP clients only; REST calls rely on the session's role. */
  scopes?: readonly string[];
}

export interface PolicyDecision {
  outcome: Outcome;
  code: string;
  reason: string;
  policyVersion: number;
}

const decide = (outcome: Outcome, code: string, reason: string): PolicyDecision => ({
  outcome,
  code,
  reason,
  policyVersion: POLICY_VERSION,
});

const RANK: Record<Outcome, number> = { allow: 0, approval: 1, deny: 2 };
const stricter = (a: PolicyDecision, b: PolicyDecision) =>
  RANK[b.outcome] > RANK[a.outcome] ? b : a;

export function evaluateToolPolicy(input: PolicyInput): PolicyDecision {
  const { tool, environment, role } = input;
  const production = environment.kind === "production";
  const mutating = tool.operationType !== "read";

  // 1. Hard gates: inactive connection, unreviewed/disabled/removed tool, role, token scope.
  if (input.connectionStatus !== "active") {
    return decide("deny", "CONNECTION_INACTIVE", "The MCP connection is not active.");
  }
  if (tool.removed)
    return decide("deny", "TOOL_REMOVED", "The tool is no longer offered by the server.");
  if (tool.reviewStatus !== "approved") {
    return decide("deny", "TOOL_NOT_REVIEWED", "The tool has not been approved for use.");
  }
  if (!tool.enabled) return decide("deny", "TOOL_DISABLED", "The tool is disabled.");
  if (!can(role, mutating ? "tools.write" : "tools.read")) {
    return decide("deny", "ROLE_FORBIDDEN", "Your role cannot use this tool.");
  }
  if (input.scopes) {
    const needed = mutating ? "actions:propose" : "tools:read";
    if (!input.scopes.includes(needed)) {
      return decide("deny", "SCOPE_MISSING", `The access token lacks the "${needed}" scope.`);
    }
  }
  if (tool.riskLevel === "critical") {
    return decide("deny", "CRITICAL_RISK", "Critical-risk tools are blocked.");
  }
  if (tool.policyMode === "deny")
    return decide("deny", "TOOL_POLICY_DENY", "Blocked by the tool policy.");

  // 2. Environment defaults (blueprint §44).
  let decision: PolicyDecision;
  if (production) {
    if (tool.operationType === "delete") {
      return decide("deny", "PRODUCTION_DELETE", "Deleting production records is blocked.");
    }
    if (mutating && !environment.productionWritesEnabled) {
      return decide(
        "deny",
        "PRODUCTION_WRITES_DISABLED",
        "Production is read-only for this project.",
      );
    }
    decision =
      mutating || tool.riskLevel !== "low"
        ? decide("approval", "PRODUCTION_REVIEW", "Production actions require human approval.")
        : decide("allow", "ALLOWED", "Low-risk production read.");
  } else {
    // Deletes are blocked by default; an admin can opt a tool in to approval-gated deletes.
    if (tool.operationType === "delete" && tool.policyMode !== "approval") {
      return decide(
        "deny",
        "DELETE_BLOCKED",
        "Destructive tools are blocked unless an admin requires approval for them.",
      );
    }
    decision =
      mutating || tool.riskLevel === "high"
        ? decide("approval", "CHANGE_REVIEW", "Changes and high-risk tools require human approval.")
        : decide("allow", "ALLOWED", "Authorised read.");
  }

  // 3. Per-tool tightening, then the narrow relaxation.
  if (tool.approvalRequired || tool.policyMode === "approval") {
    decision = stricter(
      decision,
      decide("approval", "TOOL_REQUIRES_APPROVAL", "This tool always requires approval."),
    );
  } else if (
    tool.policyMode === "allow" &&
    decision.outcome === "approval" &&
    !production &&
    tool.operationType !== "delete" &&
    tool.riskLevel !== "high"
  ) {
    decision = decide("allow", "TOOL_POLICY_ALLOW", "Allowed by the tool policy (non-production).");
  }
  return decision;
}

/** Roles that may decide approvals in Phase 2 (configurable approval policies are Phase 6). */
const APPROVER_ROLES: readonly OrgRole[] = ["owner", "admin", "manager"];

/**
 * Who may approve a pending action. Approval happens only through an authenticated human session,
 * never through MCP tokens or model output. In production the requester cannot approve their own
 * action (separation of duties).
 */
export function canApprove(input: {
  approverRole: OrgRole | null;
  approverId: string;
  requesterId: string;
  environmentKind: string;
  /** Requested by an agent or workflow run: a second person must approve everywhere (D-054). */
  automated?: boolean;
}): { ok: true } | { ok: false; reason: string } {
  if (!input.approverRole || !APPROVER_ROLES.includes(input.approverRole)) {
    return { ok: false, reason: "Only owners, admins and managers can decide approvals." };
  }
  if (input.environmentKind === "production" && input.approverId === input.requesterId) {
    return { ok: false, reason: "Production actions must be approved by someone else." };
  }
  if (input.automated && input.approverId === input.requesterId) {
    return {
      ok: false,
      reason: "Automated actions must be approved by someone other than the person they run as.",
    };
  }
  return { ok: true };
}
