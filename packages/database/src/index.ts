import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import pg from "pg";

export type { Pool, PoolClient } from "pg";
export * from "./scoped";

/** supabase/migrations at the repository root — the single source of schema truth. */
export const MIGRATIONS_DIR = path.resolve(import.meta.dirname, "../../../supabase/migrations");

/** Supabase CLI naming: <14-digit UTC timestamp>_<snake_case_name>.sql */
const MIGRATION_FILE = /^(\d{14})_([a-z0-9_]+)\.sql$/;

export interface Migration {
  version: string;
  name: string;
  file: string;
  sql: string;
}

/** Ordered migrations. Throws on files that break the naming convention or duplicate versions. */
export async function loadMigrations(dir = MIGRATIONS_DIR): Promise<Migration[]> {
  const files = (await readdir(dir)).filter((file) => file.endsWith(".sql")).sort();
  const seen = new Set<string>();
  const migrations: Migration[] = [];
  for (const file of files) {
    const match = MIGRATION_FILE.exec(file);
    if (!match)
      throw new Error(`Migration "${file}" must be named <YYYYMMDDHHMMSS>_<snake_name>.sql`);
    const [, version, name] = match as unknown as [string, string, string];
    if (seen.has(version)) throw new Error(`Duplicate migration version ${version}`);
    seen.add(version);
    migrations.push({ version, name, file, sql: await readFile(path.join(dir, file), "utf8") });
  }
  return migrations;
}

/** Server-side Postgres pool. Never construct this in browser code. */
export function createPool(connectionString: string, options: pg.PoolConfig = {}): pg.Pool {
  return new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: 5000, ...options });
}

/** Readiness check for @zion/http health endpoints. */
export const postgresCheck = (pool: pg.Pool) => async () => {
  await pool.query("select 1");
};
