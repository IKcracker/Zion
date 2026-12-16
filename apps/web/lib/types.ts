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
  aiInstructions: string;
  businessRules: string;
  defaultAiModelId: string | null;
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
  channel: "rest" | "gateway" | "ai" | "automation";
  agentRunId: string | null;
  workflowRunId: string | null;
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

// ── AI workspace (Phase 3) ──────────────────────────────────────
export type AiProviderKind = "anthropic" | "openai" | "simulated";

export interface AiProvider {
  id: string;
  organisationId: string;
  kind: AiProviderKind;
  name: string;
  status: "draft" | "active" | "disabled";
  hasCredential: boolean;
  /** Last four characters of the key; admins only. */
  keyHint: string | null;
  availableModels: string[];
  lastValidatedAt: string | null;
  lastError: string | null;
  enabledModels: number;
  createdAt: string;
}

export interface AiModel {
  id: string;
  providerId: string;
  providerName: string;
  providerKind: AiProviderKind;
  providerStatus: AiProvider["status"];
  modelId: string;
  displayName: string;
  contextWindow: number;
  maxOutputTokens: number;
  supportsTools: boolean;
  inputPrice: number;
  outputPrice: number;
  cacheReadPrice: number | null;
  cacheWritePrice: number | null;
  enabled: boolean;
  isDefault: boolean;
  /** The provider reported this model for the stored key (always true for simulated). */
  available: boolean;
  /** Enabled, provider active, and allowed in this deployment. */
  usable: boolean;
}

export interface Conversation {
  id: string;
  organisationId: string;
  projectId: string;
  projectName: string;
  projectCode: string;
  environmentId: string | null;
  environmentName: string | null;
  environmentKind: string | null;
  modelId: string;
  modelName: string;
  modelKey: string;
  providerKind: AiProviderKind;
  title: string;
  visibility: "private" | "project";
  toolsEnabled: boolean;
  knowledgeEnabled: boolean;
  createdBy: string;
  createdByName: string | null;
  archivedAt: string | null;
  lastMessageAt: string | null;
  createdAt: string;
  isOwner: boolean;
}

export interface ConversationDetail extends Conversation {
  messageCount: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  streaming: boolean | null;
  canPost: boolean;
}

export type ChatPart =
  | { type: "text"; text: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "tool_result"; callId: string; name: string; content: string; isError?: boolean };

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "tool";
  content: string;
  parts: ChatPart[];
  status: "streaming" | "completed" | "failed" | "cancelled";
  stopReason: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  modelName: string | null;
  providerKind: AiProviderKind | null;
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
  createdAt: string;
  completedAt: string | null;
}

export interface ChatAttachment {
  id: string;
  messageId: string;
  fileName: string;
  mediaType: string;
  sizeBytes: number;
}

export interface ChatToolCall {
  id: string;
  messageId: string;
  providerCallId: string;
  toolName: string;
  toolId: string | null;
  executionId: string | null;
  approvalId: string | null;
  status: "denied" | "awaiting_approval" | "succeeded" | "failed" | "invalid" | "skipped";
  decisionCode: string | null;
  summary: string;
  arguments: unknown;
  durationMs: number | null;
  createdAt: string;
}

export interface ConversationHistory {
  messages: ChatMessage[];
  attachments: ChatAttachment[];
  toolCalls: ChatToolCall[];
  sources: ChatSource[];
}

export interface UsageLimit {
  id: string;
  projectId: string | null;
  projectName: string | null;
  monthlyCostUsd: number;
  warnPercent: number;
  updatedAt: string;
}

export interface UsageSummary {
  monthStart: string;
  organisationSpend: number;
  mySpend: number;
  projects: { projectId: string; projectName: string; spend: number }[];
  byModel: {
    providerKind: AiProviderKind;
    modelName: string;
    calls: number;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    costUsd: number;
  }[];
  limits: UsageLimit[];
  /** Expenditure breakdowns (ZION-103) over the rows the caller may see, this month. */
  byClient: { clientId: string; clientName: string; costUsd: number; calls: number }[];
  byPurpose: { purpose: string; costUsd: number; calls: number }[];
  byUser: { userId: string | null; userName: string; costUsd: number; calls: number }[];
  byAgent: { agentId: string; agentName: string; costUsd: number; runs: number }[];
  daily: { day: string; costUsd: number }[];
  scope: "organisation" | "projects" | "self";
  canManageLimits: boolean;
}

// ── Knowledge (Phase 4) ─────────────────────────────

/** A knowledge excerpt cited by a user message ([n]); unavailable once deleted, replaced or hidden. */
export interface ChatSource {
  messageId: string;
  n: number;
  documentId: string | null;
  documentTitle: string | null;
  versionNumber: number | null;
  heading: string | null;
  page: number | null;
  available: boolean;
}

export type KnowledgeScope = "organisation" | "client" | "project";
export type KnowledgeStatus = "pending" | "processing" | "ready" | "failed" | "superseded";

export interface KnowledgeCollection {
  id: string;
  organisationId: string;
  scope: KnowledgeScope;
  clientId: string | null;
  clientName: string | null;
  projectId: string | null;
  projectName: string | null;
  name: string;
  description: string;
  documentCount: number;
  canManage: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeDocument {
  id: string;
  collectionId: string;
  title: string;
  category: string;
  sourceKind: "upload" | "article";
  status: KnowledgeStatus;
  errorMessage: string | null;
  chunkCount: number;
  latestVersion: number;
  currentVersion: number | null;
  jobStatus: "queued" | "running" | "succeeded" | "failed" | null;
  jobStage: string | null;
  jobProgress: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeVersion {
  id: string;
  version: number;
  fileName: string;
  mediaType: string;
  sizeBytes: number;
  sha256: string;
  status: KnowledgeStatus;
  charCount: number | null;
  pageCount: number | null;
  chunkCount: number;
  embeddingModel: string | null;
  warning: string | null;
  errorMessage: string | null;
  indexedAt: string | null;
  createdAt: string;
  createdByName: string | null;
}

export interface KnowledgeJob {
  id: string;
  versionId: string;
  reason: "upload" | "reindex";
  status: "queued" | "running" | "succeeded" | "failed";
  stage: string;
  progress: number;
  attempts: number;
  errorMessage: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface KnowledgeChunk {
  ordinal: number;
  heading: string;
  page: number | null;
  content: string;
  tokenCount: number;
  embedded: boolean;
}

export interface KnowledgeDocumentDetail {
  document: KnowledgeDocument & { canManage: boolean };
  collection: KnowledgeCollection;
  versions: KnowledgeVersion[];
  jobs: KnowledgeJob[];
  chunks: KnowledgeChunk[];
  articleText: string | null;
}

export interface KnowledgeResult {
  n: number;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  category: string;
  versionNumber: number;
  fileName: string;
  collectionName: string;
  scope: KnowledgeScope;
  heading: string;
  page: number | null;
  content: string;
  score: number;
}

export interface ProjectMemory {
  id: string;
  projectId: string;
  environmentId: string | null;
  environmentName: string | null;
  statement: string;
  details: string;
  sourceKind: "manual" | "conversation";
  sourceConversationId: string | null;
  status: "proposed" | "verified" | "rejected";
  version: number;
  proposedBy: string | null;
  proposedByName: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string;
  createdAt: string;
  updatedAt: string;
}

export interface ArchitecturalDecision {
  id: string;
  number: number;
  title: string;
  status: "proposed" | "accepted" | "superseded" | "deprecated" | "rejected";
  context: string;
  decision: string;
  consequences: string;
  supersededByNumber: number | null;
  decidedByName: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

// ───────────── Support and debugging (Phase 5) ─────────────
export type TicketStatus =
  | "open"
  | "investigating"
  | "awaiting_review"
  | "awaiting_customer"
  | "in_progress"
  | "resolved"
  | "closed";

export interface Ticket {
  id: string;
  organisationId: string;
  number: number;
  clientName: string | null;
  projectId: string | null;
  projectName: string | null;
  projectCode: string | null;
  environmentId: string | null;
  environmentName: string | null;
  source: "manual" | "webhook" | "zoho_desk" | "github";
  integrationName: string | null;
  integrationKind: string | null;
  externalId: string | null;
  externalNumber: string | null;
  externalUrl: string | null;
  subject: string;
  description: string;
  category: string;
  priority: "low" | "medium" | "high" | "urgent";
  status: TicketStatus;
  assignedTo: string | null;
  assigneeName: string | null;
  reporterName: string | null;
  reporterEmail: string | null;
  reportedAt: string;
  resolvedAt: string | null;
  aiSummary: string | null;
  aiCategory: string | null;
  aiPriority: string | null;
  affectedSystems: string[];
  missingInformation: string[];
  classifiedAt: string | null;
  createdAt: string;
  pendingReplies?: number;
}

export interface Investigation {
  id: string;
  projectId: string;
  projectName: string;
  environmentName: string | null;
  ticketId: string | null;
  ticketNumber: number | null;
  kind: "ticket" | "debug";
  title: string;
  triggerType: "manual" | "automatic";
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  requestedByName: string | null;
  summary: string | null;
  errorMessage: string | null;
  modelRounds: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  modelName: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface ResponseDraft {
  id: string;
  ticketId: string;
  investigationId: string | null;
  body: string;
  version: number;
  authorKind: "ai" | "human";
  delivery: "external" | "manual";
  status: "draft" | "pending_approval" | "approved" | "rejected" | "sending" | "sent" | "failed";
  submittedByName: string | null;
  submittedAt: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  sentAt: string | null;
  errorMessage: string | null;
  createdAt: string;
  canApprove: boolean;
  approvalBlockedReason: string | null;
}

export interface CodeProposal {
  id: string;
  investigationId: string;
  ordinal: number;
  filePath: string | null;
  originalCode: string;
  proposedCode: string;
  explanation: string;
  status: "proposed" | "approved" | "rejected" | "opening" | "opened" | "failed";
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  branch: string | null;
  pullRequestUrl: string | null;
  pullRequestNumber: number | null;
  errorMessage: string | null;
}

export interface TicketDetail {
  ticket: Ticket;
  comments: {
    id: string;
    kind: string;
    body: string;
    authorName: string | null;
    createdAt: string;
  }[];
  history: {
    fromStatus: string | null;
    toStatus: string;
    changedByName: string | null;
    createdAt: string;
  }[];
  investigations: Investigation[];
  drafts: ResponseDraft[];
  articles: {
    id: string;
    title: string;
    body: string;
    status: string;
    knowledgeDocumentId: string | null;
  }[];
  permissions: { work: boolean; investigate: boolean; approve: boolean; triage: boolean };
}

export interface InvestigationDetail {
  investigation: Investigation & { inputs: Record<string, string>; result: unknown };
  evidence: {
    id: string;
    label: string;
    kind: string;
    title: string;
    content: string;
    source: Record<string, unknown>;
    addedByName: string | null;
  }[];
  findings: { ordinal: number; description: string; status: string; evidenceLabels: string[] }[];
  tests: { ordinal: number; description: string }[];
  proposals: CodeProposal[];
  drafts: ResponseDraft[];
  permissions: { reviewFixes: boolean; approveReplies: boolean; github: boolean };
}

export interface Integration {
  id: string;
  kind: "webhook" | "zoho_desk" | "github";
  name: string;
  status: "draft" | "active" | "disabled";
  clientId: string | null;
  clientName: string | null;
  projectId: string | null;
  projectName: string | null;
  config: Record<string, string | undefined>;
  autoInvestigate: boolean;
  runAs: string | null;
  runAsName: string | null;
  hasCredential: boolean;
  hasWebhookSecret: boolean;
  lastEventAt: string | null;
  lastError: string | null;
  routes: {
    id: string;
    matchField: string;
    matchValue: string;
    projectId: string;
    projectName: string;
  }[];
}

export interface SupportPending {
  drafts: (ResponseDraft & { ticketNumber: number; ticketSubject: string })[];
  proposals: (CodeProposal & { investigationTitle: string; canReview: boolean })[];
}

// ── Agents and workflows (Phase 6) ─────────────────────────────
export interface AgentTemplate {
  id: string;
  organisationId: string | null;
  key: string | null;
  name: string;
  responsibility: string;
  description: string;
  instructions: string;
}

export interface AgentTrigger {
  kind: "manual" | "schedule" | "event";
  schedule?:
    | { type: "interval"; minutes: number }
    | { type: "weekly"; time: string; days: number[]; timezone: string };
  event?: string;
  filters?: Record<string, string>;
  input?: string;
}

export interface Agent {
  id: string;
  organisationId: string;
  projectId: string;
  projectName: string;
  projectCode: string;
  environmentId: string | null;
  environmentName: string | null;
  environmentKind: string | null;
  templateName: string | null;
  name: string;
  description: string;
  instructions: string;
  modelId: string | null;
  modelName: string | null;
  toolIds: string[];
  collectionIds: string[];
  trigger: AgentTrigger;
  maxExecutionSeconds: number;
  maxToolCalls: number;
  maxIterations: number;
  maxTokenBudget: number;
  maxCostUsd: number;
  maxConcurrentRuns: number;
  status: "draft" | "active" | "paused" | "archived";
  currentVersion: number;
  runAs: string | null;
  runAsName: string | null;
  lastRunStatus: string | null;
  lastRunAt: string | null;
  updatedAt: string;
}

export interface EventTypeOption {
  id: string;
  label: string;
  filters: string[];
}

export interface AgentRun {
  id: string;
  projectName: string;
  agentId: string;
  agentName: string;
  version: number;
  status: string;
  triggerKind: string;
  workflowRunId: string | null;
  runAsName: string | null;
  requestedByName: string | null;
  input: string;
  inputTrusted: boolean;
  output: { summary: string; outcome: string; details?: string; data?: unknown } | null;
  errorCode: string | null;
  errorMessage: string | null;
  iterations: number;
  toolCalls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  elapsedMs: number;
  pendingApprovalId: string | null;
  depth: number;
  createdAt: string;
  finishedAt: string | null;
}

export interface AgentDetail {
  agent: Agent;
  versions: {
    id: string;
    version: number;
    configHash: string;
    publishedAt: string;
    publishedByName: string | null;
    toolCount: number;
  }[];
  trigger: {
    kind: string;
    nextRunAt: string | null;
    lastFiredAt: string | null;
    eventType: string | null;
  } | null;
  environments: { id: string; name: string; kind: string }[];
  collections: { id: string; name: string; scope: string }[];
  models: { id: string; displayName: string; providerKind: string; isDefault: boolean }[];
  tools: {
    id: string;
    namespacedName: string;
    title: string | null;
    operationType: string;
    riskLevel: string;
    usable: boolean;
    policy: "allow" | "approval" | "deny";
    policyReason: string;
  }[];
  runs: AgentRun[];
  eventTypes: EventTypeOption[];
  permissions: { canEdit: boolean; canRun: boolean };
}

export interface AgentRunDetail {
  run: AgentRun;
  steps: {
    id: string;
    ordinal: number;
    kind: string;
    title: string;
    detail: Record<string, unknown>;
    executionId: string | null;
    approvalId: string | null;
    createdAt: string;
  }[];
  approval: {
    id: string;
    status: string;
    actionSummary: string;
    riskLevel: string;
    expiresAt: string;
  } | null;
  permissions: { canCancel: boolean };
}

export interface WorkflowNodeData {
  id: string;
  type: string;
  label?: string;
  retries?: number;
  position?: { x: number; y: number };
  config: Record<string, unknown>;
}
export interface WorkflowEdgeData {
  from: string;
  to: string;
  branch?: "true" | "false";
}
export interface WorkflowDefinitionData {
  nodes: WorkflowNodeData[];
  edges: WorkflowEdgeData[];
}

export interface Workflow {
  id: string;
  organisationId: string;
  projectId: string;
  projectName: string;
  projectCode: string;
  name: string;
  description: string;
  status: "draft" | "active" | "paused" | "archived";
  currentVersion: number;
  runAsName: string | null;
  triggerSummary: string | null;
  lastRunStatus: string | null;
  lastRunAt: string | null;
  updatedAt: string;
}

export interface WorkflowRun {
  id: string;
  projectName: string;
  workflowId: string;
  workflowName: string;
  version: number;
  status: string;
  triggerKind: string;
  depth: number;
  runAsName: string | null;
  requestedByName: string | null;
  input: Record<string, unknown>;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface WorkflowDetail {
  workflow: Workflow & { definition: WorkflowDefinitionData };
  problems: string[];
  versions: { id: string; version: number; publishedAt: string; publishedByName: string | null }[];
  trigger: {
    kind: string;
    nextRunAt: string | null;
    lastFiredAt: string | null;
    eventType: string | null;
  } | null;
  agents: { id: string; name: string; status: string; currentVersion: number }[];
  tools: {
    id: string;
    namespacedName: string;
    title: string | null;
    operationType: string;
    environmentName: string;
  }[];
  runs: WorkflowRun[];
  eventTypes: EventTypeOption[];
  permissions: { canEdit: boolean; canRun: boolean };
}

export interface WorkflowApproval {
  id: string;
  projectName?: string;
  runId?: string;
  nodeId: string;
  summary: string;
  details: string;
  status: string;
  expiresAt: string;
  createdAt?: string;
  decidedAt: string | null;
  decisionNote: string | null;
  decidedByName?: string | null;
  workflowName?: string;
  runAsName?: string | null;
  canDecide: boolean;
}

export interface WorkflowRunDetail {
  run: WorkflowRun & { definition: WorkflowDefinitionData };
  steps: {
    id: string;
    nodeId: string;
    nodeType: string;
    status: string;
    attempt: number;
    output: Record<string, unknown> | null;
    errorMessage: string | null;
    agentRunId: string | null;
    investigationId: string | null;
    approvalRequestId: string | null;
    workflowApprovalId: string | null;
    executionId: string | null;
    resumeAt: string | null;
    startedAt: string;
    finishedAt: string | null;
  }[];
  approvals: WorkflowApproval[];
  permissions: { canCancel: boolean; canRetry: boolean };
}

export interface AppNotification {
  id: string;
  projectId: string | null;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface AutomationSummary {
  agentRuns: { status: string; count: number; costUsd: number; avgMs: number }[];
  workflowRuns: { status: string; count: number; avgSeconds: number }[];
  failures: {
    kind: "agent" | "workflow";
    id: string;
    name: string;
    errorMessage: string | null;
    finishedAt: string | null;
  }[];
  pendingApprovals: { tools: number; workflow: number };
}

// ── Commercial launch (Phase 7) ─────────────────────

export type SubscriptionStatus = "trialing" | "active" | "past_due" | "canceled";

/** One plan entitlement: a numeric limit (null = unlimited) or an on/off feature. */
export interface Entitlement {
  key: string;
  limit: number | null;
  enabled: boolean;
  used?: number | null;
}

export interface Plan {
  key: string;
  name: string;
  description: string | null;
  monthlyPriceCents: number | null;
  currency: string;
  selfServe: boolean;
  entitlements: Entitlement[];
}

export interface OrganisationPlan {
  planKey: string;
  planName: string;
  status: SubscriptionStatus;
  active: boolean;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  graceEndsAt: string | null;
  cancelAtPeriodEnd: boolean;
  provider: "none" | "simulated" | "paystack" | "manual";
  deletionScheduledFor: string | null;
  entitlements: Entitlement[];
  role: Organisation["role"];
  checkout: { available: boolean; provider: string | null };
}

export interface BillingDetail {
  subscription: { planKey: string; status: SubscriptionStatus; provider: string } | null;
  checkouts: {
    id: string;
    planKey: string;
    provider: string;
    status: "pending" | "completed" | "expired";
    createdAt: string;
    completedAt: string | null;
  }[];
  events: {
    id: string;
    provider: string;
    eventType: string;
    occurredAt: string;
    receivedAt: string;
    outcome: "applied" | "ignored" | "stale" | "unmatched";
    detail: string | null;
  }[];
}

export interface ReportFacts {
  project: { name: string; code: string; client: string; status: string; health: string };
  period: { start: string; end: string; days: number };
  tickets: { received: number; resolved: number; open: number; avgResolutionHours: number | null };
  investigations: { completed: number; failed: number };
  agentRuns: { total: number; completed: number; failed: number; successRate: number | null };
  workflowRuns: { total: number; completed: number; failed: number };
  approvals: { pending: number };
  ai: { costUsd: number; calls: number };
  mcp: { connections: number; unhealthy: number; executions: number; failedExecutions: number };
  knowledge: { documents: number; added: number };
}

export interface Report {
  id: string;
  projectId: string;
  projectName: string;
  projectCode: string;
  title: string;
  periodStart: string;
  periodEnd: string;
  summarySource: "facts" | "ai";
  scheduleId: string | null;
  createdAt: string;
}

export interface ReportDetail extends Report {
  organisationId: string;
  facts: ReportFacts;
  summary: string;
  aiNote: string | null;
  generatedByName: string | null;
  canDelete: boolean;
}

export interface ReportSchedule {
  id: string;
  projectId: string;
  projectName: string;
  projectCode: string;
  name: string;
  frequency: "daily" | "weekly" | "monthly";
  timeOfDay: string;
  timezone: string;
  dayOfWeek: number | null;
  dayOfMonth: number | null;
  recipients: string[];
  aiSummary: boolean;
  active: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  createdAt: string;
  canManage: boolean;
}

export interface DataExport {
  id: string;
  scope: "organisation" | "account";
  organisationId: string | null;
  status: "queued" | "running" | "ready" | "failed" | "expired";
  sizeBytes: number | null;
  sha256: string | null;
  error: string | null;
  expiresAt: string | null;
  createdAt: string;
  completedAt: string | null;
}

/** What is waiting for a person, counted over the records the caller can see. */
export interface Attention {
  unreadNotifications: number;
  toolApprovals: number;
  workflowApprovals: number;
  replyApprovals: number;
  codeProposals: number;
  openTickets: number;
  ticketsAwaitingReview: number;
  runningInvestigations: number;
}

export interface Onboarding {
  steps: { key: string; title: string; done: boolean; href: string }[];
  completed: number;
  total: number;
}

export interface PlatformStatus {
  signupInviteOnly: boolean;
  selfServeBilling: boolean;
}
