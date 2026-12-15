import type { TokenVerifier } from "@zion/auth";
import type { ScopedDatabase } from "@zion/database";
import type { AIServiceDeps } from "@zion/ai";
import type { McpServiceDeps } from "@zion/mcp";
import type { EgressPolicy } from "@zion/security";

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
}
