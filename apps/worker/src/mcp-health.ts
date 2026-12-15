import type { Pool } from "@zion/database";
import {
  healthFromProbe,
  probeServer,
  recordHealth,
  type RemoteEndpoint,
  type ServerProbe,
} from "@zion/mcp";
import { credentialContext, type GuardedFetch, type Vault } from "@zion/security";

/**
 * Connection health monitor (ZION-039). Runs as a privileged worker (no user session, RLS does not
 * apply), so scope is enforced explicitly: each connection is probed only with its own credential,
 * whose ciphertext is bound to that connection's organisation and credential id, and each result
 * is written back to that connection's own organisation/project/environment.
 */
export interface HealthSweepDeps {
  pool: Pool;
  vault: Vault | null;
  fetch: GuardedFetch;
  concurrency?: number;
}

interface SweepRow {
  id: string;
  organisationId: string;
  projectId: string;
  environmentId: string;
  url: string;
  authType: "none" | "bearer" | "api_key";
  timeoutMs: number;
  credentialId: string | null;
  kind: "bearer" | "api_key" | null;
  headerName: string | null;
  ciphertext: string | null;
}

function endpointFor(row: SweepRow, vault: Vault | null): RemoteEndpoint {
  const base = { url: row.url, timeoutMs: row.timeoutMs, headers: {} as Record<string, string> };
  if (row.authType === "none") return base;
  if (!vault || !row.ciphertext || !row.credentialId) {
    throw new Error("The connection's credential is unavailable.");
  }
  const secret = vault.decrypt(
    row.ciphertext,
    credentialContext(row.organisationId, row.credentialId),
  );
  base.headers =
    row.kind === "bearer"
      ? { authorization: `Bearer ${secret}` }
      : { [(row.headerName ?? "x-api-key").toLowerCase()]: secret };
  return base;
}

export async function sweepConnectionHealth(deps: HealthSweepDeps) {
  const { rows } = await deps.pool.query<SweepRow>(
    `select c.id, c.organisation_id as "organisationId", c.project_id as "projectId",
       c.environment_id as "environmentId", c.url, c.auth_type as "authType", c.timeout_ms as "timeoutMs",
       cr.id as "credentialId", cr.kind, cr.header_name as "headerName", s.ciphertext
     from public.mcp_connections c
     left join public.credential_references cr
       on cr.id = c.credential_id and cr.organisation_id = c.organisation_id
       and cr.environment_id = c.environment_id
     left join private.credential_secrets s on s.credential_id = cr.id
     where c.status = 'active'
     order by c.last_checked_at nulls first
     limit 500`,
  );
  const results = { checked: 0, healthy: 0, degraded: 0, down: 0 };
  const queue = [...rows];
  const run = async () => {
    for (let row = queue.shift(); row; row = queue.shift()) {
      let probe: ServerProbe | null = null;
      let failure: unknown = null;
      try {
        probe = await probeServer(endpointFor(row, deps.vault), deps.fetch);
      } catch (error) {
        failure = error;
      }
      const health = healthFromProbe(probe, failure, row.timeoutMs);
      const client = await deps.pool.connect();
      try {
        await client.query("begin");
        await recordHealth(client, row, health, probe, "monitor", null);
        await client.query("commit");
      } catch (error) {
        await client.query("rollback").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
      results.checked += 1;
      results[health.status] += 1;
    }
  };
  await Promise.all(Array.from({ length: Math.min(deps.concurrency ?? 4, rows.length) }, run));
  return results;
}
