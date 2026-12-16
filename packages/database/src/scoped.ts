import type pg from "pg";

/** Minimal query surface shared by node-postgres and PGlite. */
export interface Queryable {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

/** Verified caller identity. Never built from client-supplied identifiers. */
export interface CallerContext {
  userId: string;
  email?: string;
  requestId?: string;
}

/**
 * Database access on behalf of an authenticated user. Every call runs in its own transaction as
 * the `authenticated` role with the caller's JWT claims, so Row Level Security applies even though
 * the server connects with a privileged role. This is the only data path for user requests.
 */
export interface ScopedDatabase {
  asUser<T>(caller: CallerContext, fn: (tx: Queryable) => Promise<T>): Promise<T>;
  ping(): Promise<void>;
  close(): Promise<void>;
}

/**
 * `zion.api_session` marks transactions opened by Zion's own servers. Tenant tables refuse the
 * `authenticated` role without it (D-069), so Supabase's Data API cannot bypass the API's checks:
 * its clients cannot set custom settings.
 */
const SCOPE_SQL =
  "select set_config('request.jwt.claims', $1, true), set_config('zion.request_id', $2, true), set_config('zion.api_session', 'on', true)";

export function scopeParams(caller: CallerContext): [string, string] {
  return [
    JSON.stringify({ sub: caller.userId, role: "authenticated", email: caller.email }),
    caller.requestId ?? "",
  ];
}

/** Statements that put a transaction into the caller's scope. */
export async function enterScope(tx: Queryable, caller: CallerContext) {
  await tx.query("set local role authenticated");
  await tx.query(SCOPE_SQL, scopeParams(caller));
}

export function createScopedDatabase(pool: pg.Pool): ScopedDatabase {
  return {
    async asUser(caller, fn) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        await enterScope(client, caller);
        const result = await fn(client);
        await client.query("commit");
        return result;
      } catch (error) {
        await client.query("rollback").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    async ping() {
      await pool.query("select 1");
    },
    close: () => pool.end(),
  };
}

/**
 * Privileged access for workers (no user session: RLS does not apply). Callers must scope every
 * statement explicitly to the organisation and records the job names.
 */
export interface PrivilegedDatabase extends Queryable {
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
}

export function createPrivilegedDatabase(pool: pg.Pool): PrivilegedDatabase {
  return {
    query: (text, params) => pool.query(text, params) as never,
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const result = await fn(client);
        await client.query("commit");
        return result;
      } catch (error) {
        await client.query("rollback").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
