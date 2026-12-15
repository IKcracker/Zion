/**
 * Runs the deterministic synthetic MCP server for local development (`pnpm mcp:synthetic`).
 * Fixed, fictional data; the write and delete tools are simulated and change nothing.
 * Register it in Zion with URL http://127.0.0.1:4300/mcp (allow-listed via MCP_ALLOWED_PRIVATE_HOSTS).
 */
import { startSyntheticServer } from "@zion/mcp";

const port = Number(process.env.SYNTHETIC_MCP_PORT ?? 4300);
const token = process.env.SYNTHETIC_MCP_TOKEN || undefined;
const server = await startSyntheticServer({ port, host: "127.0.0.1", token });
process.stdout.write(
  `Synthetic MCP server listening on ${server.url}${token ? " (bearer token required)" : ""}\n`,
);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void server.close().then(() => process.exit(0)));
}
