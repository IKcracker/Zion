/** Standard REST success envelope (blueprint §53). */
export interface ApiSuccess<T> {
  data: T;
  meta: { requestId: string } & Record<string, unknown>;
}

/** Standard REST error envelope (blueprint §53). Messages must be safe to show to users. */
export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    requestId: string;
    retryable: boolean;
    details?: unknown;
  };
}

/** Error codes grow per phase; keep them SCREAMING_SNAKE and stable once published. */
export type ErrorCode =
  | "BAD_REQUEST"
  | "VALIDATION_FAILED"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR"
  | "SERVICE_UNAVAILABLE"
  | "MCP_CONNECTION_FAILED"
  | "MCP_TIMEOUT"
  | "EGRESS_BLOCKED"
  | "INVALID_ARGUMENTS"
  | "BUDGET_EXCEEDED"
  | "PLAN_LIMIT"
  | "AI_PROVIDER_ERROR";

export type DependencyStatus = "ok" | "error" | "not_configured";

export interface HealthReport {
  service: string;
  status: "ok" | "degraded";
  version: string;
  uptimeSeconds: number;
  checks: Record<string, { status: DependencyStatus; latencyMs?: number; message?: string }>;
}

/** Background queues (blueprint §69). Consumers are registered as their phase lands. */
export const QUEUE_NAMES = [
  "mcp-health",
  "knowledge-ingestion",
  "ai-execution",
  "ticket-investigation",
  "integration-sync",
  "workflow-execution",
  "scheduled-reports",
  "notifications",
  "billing-events",
  "maintenance",
] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];
