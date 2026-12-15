import {
  Client,
  StreamableHTTPClientTransport,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/client";
import { EgressError, redactText, type GuardedFetch } from "@zion/security";

/**
 * Remote MCP client (ZION-027): official SDK v2, Streamable HTTP transport, version negotiation
 * handled by the SDK. Every request goes through the guarded fetch (SSRF, redirects, size), and
 * each operation opens and closes its own short-lived session — no long-lived upstream state.
 */
export const ZION_CLIENT_INFO = { name: "zion-mcp-gateway", version: "0.2.0" } as const;

export interface RemoteEndpoint {
  url: string;
  /** Auth headers built from the decrypted credential; never logged or persisted. */
  headers: Record<string, string>;
  timeoutMs: number;
}

export class McpRemoteError extends Error {
  override name = "McpRemoteError";
  constructor(
    readonly code: "MCP_CONNECTION_FAILED" | "MCP_TIMEOUT" | "EGRESS_BLOCKED" | "MCP_TOOL_FAILED",
    message: string,
  ) {
    super(message);
  }
}

/** Maps transport/SDK failures to safe, user-facing errors (no upstream bodies or secrets). */
export function toRemoteError(error: unknown): McpRemoteError {
  if (error instanceof McpRemoteError) return error;
  const cause = error instanceof Error ? (error.cause ?? error) : error;
  if (error instanceof EgressError || cause instanceof EgressError) {
    return new McpRemoteError("EGRESS_BLOCKED", (cause as EgressError).message);
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/timed? ?out|timeout|aborted/i.test(message)) {
    return new McpRemoteError("MCP_TIMEOUT", "The MCP server did not respond in time.");
  }
  if (/\b401\b|unauthori[sz]ed/i.test(message)) {
    return new McpRemoteError("MCP_CONNECTION_FAILED", "The MCP server rejected the credentials.");
  }
  if (/\b403\b|forbidden/i.test(message)) {
    return new McpRemoteError("MCP_CONNECTION_FAILED", "The MCP server refused access.");
  }
  return new McpRemoteError(
    "MCP_CONNECTION_FAILED",
    `Unable to initialise the MCP connection: ${redactText(message).slice(0, 200)}`,
  );
}

export async function withRemoteClient<T>(
  endpoint: RemoteEndpoint,
  fetch: GuardedFetch,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  const transport = new StreamableHTTPClientTransport(new URL(endpoint.url), {
    fetch,
    requestInit: { headers: endpoint.headers },
    reconnectionOptions: {
      maxRetries: 0,
      initialReconnectionDelay: 1000,
      maxReconnectionDelay: 1000,
      reconnectionDelayGrowFactor: 1,
    },
  });
  const client = new Client({ ...ZION_CLIENT_INFO }, { capabilities: {} });
  try {
    await client.connect(transport, { timeout: endpoint.timeoutMs });
    return await fn(client);
  } catch (error) {
    throw toRemoteError(error);
  } finally {
    await client.close().catch(() => undefined);
  }
}

export interface ServerProbe {
  protocolVersion: string | null;
  serverName: string | null;
  serverVersion: string | null;
  capabilities: Record<string, unknown>;
  instructions: string | null;
  latencyMs: number;
}

function describe(client: Client, startedAt: number): ServerProbe {
  const info = client.getServerVersion();
  return {
    protocolVersion: client.getNegotiatedProtocolVersion() ?? null,
    serverName: info?.name ?? null,
    serverVersion: info?.version ?? null,
    capabilities: (client.getServerCapabilities() ?? {}) as Record<string, unknown>,
    // Server instructions are untrusted text: bounded here, never fed to policy decisions.
    instructions: client.getInstructions()?.slice(0, 4000) ?? null,
    latencyMs: Date.now() - startedAt,
  };
}

/** Connection test (ZION-029): initialise + ping. */
export function probeServer(endpoint: RemoteEndpoint, fetch: GuardedFetch): Promise<ServerProbe> {
  const startedAt = Date.now();
  return withRemoteClient(endpoint, fetch, async (client) => {
    await client.ping({ timeout: endpoint.timeoutMs });
    return describe(client, startedAt);
  });
}

export const MAX_DISCOVERED_TOOLS = 500;

/** Capability and tool discovery (ZION-030/031). */
export function discoverServer(
  endpoint: RemoteEndpoint,
  fetch: GuardedFetch,
): Promise<ServerProbe & { tools: Tool[] }> {
  const startedAt = Date.now();
  return withRemoteClient(endpoint, fetch, async (client) => {
    const probe = describe(client, startedAt);
    const tools = probe.capabilities.tools
      ? (await client.listTools(undefined, { timeout: endpoint.timeoutMs })).tools
      : [];
    if (tools.length > MAX_DISCOVERED_TOOLS) {
      throw new McpRemoteError(
        "MCP_CONNECTION_FAILED",
        `The server offers ${tools.length} tools; at most ${MAX_DISCOVERED_TOOLS} are supported.`,
      );
    }
    return { ...probe, latencyMs: Date.now() - startedAt, tools };
  });
}

export function callRemoteTool(
  endpoint: RemoteEndpoint,
  fetch: GuardedFetch,
  name: string,
  args: Record<string, unknown>,
): Promise<CallToolResult> {
  return withRemoteClient(endpoint, fetch, (client) =>
    client.callTool(
      { name, arguments: args },
      { timeout: endpoint.timeoutMs, maxTotalTimeout: endpoint.timeoutMs },
    ),
  );
}

export type { CallToolResult, Tool };
