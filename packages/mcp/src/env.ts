import { csvSchema, z } from "@zion/config";
import {
  createGuardedFetch,
  createVault,
  egressPolicyFromEnv,
  parseVaultKeys,
} from "@zion/security";

const optionalSecret = (min: number) =>
  z.preprocess((v) => (v === "" ? undefined : v), z.string().min(min).optional());

/** MCP settings shared by the API, gateway and worker. Values are never logged. */
export const mcpEnvShape = {
  /** `id:base64key[,id:base64key…]` — the first key encrypts, all keys decrypt (rotation). */
  ZION_VAULT_KEYS: optionalSecret(10),
  /** HS256 secret for external MCP client tokens; the API signs, the gateway verifies. */
  ZION_MCP_TOKEN_SECRET: optionalSecret(32),
  /** Development only: `host:port` entries that may use http and private addresses. */
  MCP_ALLOWED_PRIVATE_HOSTS: csvSchema(""),
  MCP_MAX_RESPONSE_BYTES: z.coerce
    .number()
    .int()
    .min(1024)
    .max(50 * 1024 * 1024)
    .default(2 * 1024 * 1024),
  /** Public base URL of the MCP gateway, shown when tokens are issued. */
  ZION_MCP_GATEWAY_URL: z.url().default("http://localhost:4100"),
};

/** Vault (or null when unconfigured), egress policy and guarded fetch from validated env. */
export function mcpRuntime(env: {
  NODE_ENV?: string;
  ZION_VAULT_KEYS?: string;
  MCP_ALLOWED_PRIVATE_HOSTS?: string[];
  MCP_MAX_RESPONSE_BYTES?: number;
}) {
  const vault = env.ZION_VAULT_KEYS ? createVault(parseVaultKeys(env.ZION_VAULT_KEYS)) : null;
  const egress = egressPolicyFromEnv(env);
  return { vault, egress, fetch: createGuardedFetch(egress) };
}
