import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createMcpHandler, fromJsonSchema, McpServer } from "@modelcontextprotocol/server";
import { toWebRequest, writeWebResponse } from "./http";

/**
 * Deterministic synthetic MCP server (blueprint Prompt 3) for development, demos and tests:
 *  - safe reads:          get_record, search_records
 *  - simulated write:     update_record (changes nothing; records the call)
 *  - destructive tool:    delete_record (classified delete → blocked by policy)
 * It never touches a real system. `calls` lets tests prove a tool did or did not run.
 */
const RECORDS = [
  { id: "rec_001", name: "Acme Ltd", stage: "qualified", owner: "Dana", value: 12000 },
  { id: "rec_002", name: "Globex", stage: "proposal", owner: "Sam", value: 48000 },
  { id: "rec_003", name: "Initech", stage: "won", owner: "Dana", value: 7500 },
  { id: "rec_004", name: "Umbrella", stage: "lost", owner: "Lee", value: 0 },
] as const;

export interface SyntheticCall {
  tool: string;
  arguments: Record<string, unknown>;
}

const text = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value) }],
  structuredContent: value as Record<string, unknown>,
});

export function buildSyntheticMcpServer(calls: SyntheticCall[] = []): McpServer {
  const server = new McpServer(
    { name: "zion-synthetic", version: "1.0.0" },
    { instructions: "Synthetic CRM used to test Zion. Data is fixed and fictional." },
  );
  const log = (tool: string, args: Record<string, unknown>) =>
    calls.push({ tool, arguments: args });

  server.registerTool(
    "get_record",
    {
      title: "Get record",
      description: "Returns one CRM record by id.",
      inputSchema: fromJsonSchema<{ id: string }>({
        type: "object",
        properties: { id: { type: "string", pattern: "^rec_[0-9]{3}$" } },
        required: ["id"],
        additionalProperties: false,
      }),
      annotations: { readOnlyHint: true },
    },
    (args) => {
      log("get_record", args);
      const record = RECORDS.find((r) => r.id === args.id);
      if (!record) return { content: [{ type: "text", text: "Record not found." }], isError: true };
      return text(record);
    },
  );

  server.registerTool(
    "search_records",
    {
      title: "Search records",
      description: "Searches CRM records by name or stage.",
      inputSchema: fromJsonSchema<{ query: string; limit?: number }>({
        type: "object",
        properties: {
          query: { type: "string", minLength: 1, maxLength: 100 },
          limit: { type: "integer", minimum: 1, maximum: 50 },
        },
        required: ["query"],
        additionalProperties: false,
      }),
      annotations: { readOnlyHint: true },
    },
    (args) => {
      log("search_records", args);
      const q = args.query.toLowerCase();
      const results = RECORDS.filter(
        (r) => r.name.toLowerCase().includes(q) || r.stage.includes(q),
      ).slice(0, args.limit ?? 10);
      return text({ results });
    },
  );

  server.registerTool(
    "update_record",
    {
      title: "Update record (simulated)",
      description: "Simulates updating a CRM record. Nothing is changed.",
      inputSchema: fromJsonSchema<{ id: string; stage: string }>({
        type: "object",
        properties: {
          id: { type: "string", pattern: "^rec_[0-9]{3}$" },
          stage: { type: "string", enum: ["qualified", "proposal", "won", "lost"] },
        },
        required: ["id", "stage"],
        additionalProperties: false,
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    (args) => {
      log("update_record", args);
      return text({ simulated: true, id: args.id, stage: args.stage });
    },
  );

  server.registerTool(
    "delete_record",
    {
      title: "Delete record (simulated)",
      description: "Simulates deleting a CRM record. Zion policy blocks it.",
      inputSchema: fromJsonSchema<{ id: string }>({
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
        additionalProperties: false,
      }),
      annotations: { destructiveHint: true },
    },
    (args) => {
      log("delete_record", args);
      return text({ simulated: true, deleted: args.id });
    },
  );

  return server;
}

export interface SyntheticServerHandle {
  url: string;
  calls: SyntheticCall[];
  close(): Promise<void>;
}

/**
 * Serves the synthetic server over Streamable HTTP at `/mcp`. When `token` is set, requests must
 * carry `Authorization: Bearer <token>`. `/redirect` answers 302 (used to test redirect refusal).
 */
export async function startSyntheticServer(
  options: { port?: number; host?: string; token?: string } = {},
): Promise<SyntheticServerHandle> {
  const calls: SyntheticCall[] = [];
  const handler = createMcpHandler(() => buildSyntheticMcpServer(calls), { legacy: "stateless" });
  const host = options.host ?? "127.0.0.1";

  const http: Server = createServer(async (req, res) => {
    try {
      const path = (req.url ?? "/").split("?")[0];
      if (path === "/redirect") {
        res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" }).end();
        return;
      }
      if (path !== "/mcp") {
        res.writeHead(404).end();
        return;
      }
      if (options.token && req.headers.authorization !== `Bearer ${options.token}`) {
        res.writeHead(401, { "www-authenticate": "Bearer" }).end();
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = chunks.length ? Buffer.concat(chunks).toString("utf8") : undefined;
      const request = toWebRequest({
        url: `http://${req.headers.host ?? host}${req.url ?? "/"}`,
        method: req.method ?? "GET",
        headers: req.headers,
        body,
      });
      await writeWebResponse(res, await handler.fetch(request));
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });

  await new Promise<void>((resolve) => http.listen(options.port ?? 0, host, resolve));
  const { port } = http.address() as AddressInfo;
  return {
    url: `http://${host}:${port}/mcp`,
    calls,
    close: async () => {
      await handler.close();
      await new Promise<void>((resolve) => http.close(() => resolve()));
    },
  };
}
