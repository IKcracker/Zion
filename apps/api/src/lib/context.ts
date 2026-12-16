import type { TokenVerifier } from "@zion/auth";
import type { PrivilegedDatabase, ScopedDatabase } from "@zion/database";
import type { AutomationJob } from "@zion/agents";
import type { BillingRuntime } from "@zion/billing";
import type { OperationsJob } from "@zion/operations";
import type { AIServiceDeps } from "@zion/ai";
import type { HttpOptions } from "@zion/integrations";
import type { McpServiceDeps } from "@zion/mcp";
import type { EgressPolicy } from "@zion/security";
import type { SupportJob } from "@zion/support";

export type { SupportJob };

/** Dependencies shared by every route module. */
export interface ApiDeps {
  db: ScopedDatabase;
  verifyToken: TokenVerifier;
  /** MCP service: vault (null when unconfigured), guarded fetch and the same scoped database. */
  mcp: McpServiceDeps & { egress: EgressPolicy };
  /** Signs external MCP client tokens; undefined disables token issuance (503). */
  mcpTokenSecret?: string;
  mcpGatewayUrl: string;
  /** AI workspace: providers, turn runner (shares the MCP policy path for tool calls). */
  ai: AIServiceDeps;
  /** Queues an ingestion job by id; resolves false when no queue is configured. */
  knowledge: { enqueue(jobId: string): Promise<boolean> };
  /** Support engine: queues worker jobs; `http` reaches fake GitHub / Zoho in tests. */
  support: { enqueue(job: SupportJob): Promise<boolean>; http?: HttpOptions };
  /** Agents and workflows: queues run jobs for the worker; resolves false without a queue. */
  automation: { enqueue(job: AutomationJob): Promise<boolean> };
  /** Billing, report and privacy work that has no session (scoped explicitly); null without a database. */
  privileged: PrivilegedDatabase | null;
  /** Payment providers and which one runs checkout (D-060). */
  billing: BillingRuntime;
  /** Data exports and other operations jobs; resolves false without a queue. */
  operations: { enqueue(job: OperationsJob): Promise<boolean> };
}

/**
 * Webhook ingestion has no person behind it: it writes with the privileged connection, scoped
 * explicitly to the integration named in the URL after its signature has been verified (D-043).
 */
export interface WebhookDeps {
  privileged: PrivilegedDatabase | null;
  vault: AIServiceDeps["vault"];
  support: ApiDeps["support"];
}
