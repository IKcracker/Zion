import type { OrgRole } from "@zion/auth/permissions";

/** Response shapes of the Zion API (camelCase, as serialised by apps/api). */

export interface OrganisationSummary {
  id: string;
  name: string;
  slug: string;
  status: string;
  role: OrgRole;
}

export interface Organisation extends OrganisationSummary {
  logoUrl: string | null;
  industry: string | null;
  companySize: string | null;
  country: string | null;
  timezone: string;
  currency: string;
  plan: string;
  retentionDays: number;
  createdAt: string;
}

export interface Me {
  profile: { id: string; email: string; fullName: string | null; avatarUrl: string | null };
  organisations: OrganisationSummary[];
}

export interface Member {
  userId: string;
  role: OrgRole;
  status: "active" | "suspended";
  email: string;
  fullName: string | null;
  createdAt: string;
}

export interface Invitation {
  id: string;
  email: string;
  role: OrgRole;
  expiresAt: string;
  createdAt: string;
}

export interface Client {
  id: string;
  organisationId: string;
  name: string;
  slug: string;
  description: string;
  industry: string;
  website: string | null;
  primaryContact: string | null;
  contactEmail: string | null;
  accountManagerId: string | null;
  status: "active" | "inactive" | "archived";
  createdAt: string;
  projectCount?: number;
  viewerRole?: OrgRole;
}

export interface Project {
  id: string;
  organisationId: string;
  clientId: string;
  clientName?: string;
  name: string;
  code: string;
  description: string;
  type: string;
  implementationScope: string;
  status: string;
  health: "unknown" | "on_track" | "at_risk" | "off_track";
  startDate: string | null;
  targetDate: string | null;
  managerId: string | null;
  techStack: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ProjectDetail extends Project {
  client: { id: string; name: string; slug: string };
  viewerRole: OrgRole;
  viewerCanManage: boolean;
}

export interface Environment {
  id: string;
  projectId: string;
  name: string;
  kind: "development" | "testing" | "uat" | "production" | "sandbox";
  description: string;
  baseUrl: string | null;
  restricted: boolean;
  productionWritesEnabled: boolean;
}

export interface AssignedMember {
  userId: string;
  email: string;
  fullName: string | null;
  role?: OrgRole;
  createdAt: string;
}

export interface AuditEntry {
  id: string;
  action: string;
  targetType: string;
  targetId: string | null;
  projectId: string | null;
  metadata: Record<string, unknown>;
  requestId: string | null;
  createdAt: string;
  actorId: string | null;
  actorEmail: string | null;
  actorName: string | null;
}

// ── MCP (Phase 2) ──────────────────────────────────────────────
export type McpHealth = "unknown" | "healthy" | "degraded" | "down";

export interface McpConnection {
  id: string;
  organisationId: string;
  projectId: string;
  environmentId: string;
  name: string;
  namespace: string;
  description: string;
  url: string;
  authType: "none" | "bearer" | "api_key";
  status: "draft" | "active" | "disabled";
  timeoutMs: number;
  rateLimitPerMinute: number;
  protocolVersion: string | null;
  serverName: string | null;
  serverVersion: string | null;
  capabilities: Record<string, unknown>;
  instructions: string | null;
  healthStatus: McpHealth;
  lastCheckedAt: string | null;
  lastLatencyMs: number | null;
  lastError: string | null;
  lastDiscoveredAt: string | null;
  toolCount: number;
  createdAt: string;
  projectName: string;
  environmentName: string;
  environmentKind: Environment["kind"];
  credentialKind: "bearer" | "api_key" | null;
  credentialHeader: string | null;
  credentialCreatedAt: string | null;
  credentialRotatedAt: string | null;
  canConfigure: boolean;
}

export interface McpTool {
  id: string;
  connectionId: string;
  name: string;
  namespacedName: string;
  title: string | null;
  description: string | null;
  inputSchema: Record<string, unknown>;
  version: number;
  riskLevel: "low" | "medium" | "high" | "critical";
  operationType: "read" | "write" | "delete" | "execute";
  approvalRequired: boolean;
  policyMode: "default" | "allow" | "approval" | "deny";
  reviewStatus: "pending_review" | "approved" | "rejected" | "changed";
  enabled: boolean;
  reviewedAt: string | null;
  lastDiscoveredAt: string;
  removedAt: string | null;
  effectivePolicy: { outcome: "allow" | "approval" | "deny"; reason: string };
}

export interface McpExecution {
  id: string;
  connectionId: string;
  toolId: string;
  toolName: string;
  toolVersion: number;
  requestedBy: string | null;
  requestedByName: string | null;
  requestedByEmail: string | null;
  channel: "rest" | "gateway";
  status: "denied" | "awaiting_approval" | "running" | "succeeded" | "failed" | "cancelled";
  decision: "allow" | "approval" | "deny";
  decisionCode: string;
  decisionReason: string;
  arguments: Record<string, unknown>;
  errorCode: string | null;
  errorMessage: string | null;
  durationMs: number | null;
  createdAt: string;
}

export interface McpHealthCheck {
  id: string;
  status: McpHealth;
  latencyMs: number | null;
  protocolVersion: string | null;
  error: string | null;
  source: "manual" | "monitor";
  checkedAt: string;
  checkedByName: string | null;
}

export interface ApprovalRequest {
  id: string;
  projectId: string;
  environmentId: string;
  connectionId: string;
  toolId: string;
  executionId: string;
  requestedBy: string | null;
  requestedByName: string | null;
  requestedByEmail: string | null;
  channel: "rest" | "gateway";
  actionSummary: string;
  riskLevel: McpTool["riskLevel"];
  operationType: McpTool["operationType"];
  arguments: Record<string, unknown>;
  argumentsHash: string;
  toolVersion: number;
  policyReason: string;
  status: "pending" | "approved" | "rejected" | "expired" | "executed" | "failed" | "cancelled";
  expiresAt: string;
  decidedAt: string | null;
  decidedByName: string | null;
  rejectionReason: string | null;
  createdAt: string;
  toolName: string;
  projectName: string;
  environmentName: string;
  environmentKind: Environment["kind"];
  canDecide: boolean;
}

export interface McpToken {
  id: string;
  projectId: string;
  environmentId: string;
  userId: string;
  name: string;
  scopes: string[];
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  projectName: string;
  environmentName: string;
  environmentKind: Environment["kind"];
  userName: string | null;
  userEmail: string | null;
}
