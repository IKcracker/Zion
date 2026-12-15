import { PGlite } from "@electric-sql/pglite";
import { loadMigrations } from "./index";

/**
 * Minimal stand-in for the parts of Supabase that migrations depend on (auth schema, roles,
 * auth.uid()). Lets migrations and RLS policies be exercised in-process with PGlite — no Docker.
 * Keep it in step with any Supabase objects referenced by migrations.
 */
const SUPABASE_STUB = /* sql */ `
  create schema if not exists extensions;
  create schema if not exists auth;
  do $$ begin
    if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
    if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
    if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
  end $$;
  create table if not exists auth.users (
    id uuid primary key default gen_random_uuid(),
    email text unique,
    raw_user_meta_data jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
  );
  create or replace function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  grant usage on schema auth to anon, authenticated, service_role;
`;

export interface TestDatabase {
  db: PGlite;
  /** Run `fn` as the `authenticated` role with auth.uid() = userId (RLS applies). */
  asUser<T>(userId: string, fn: (db: PGlite) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Fresh in-memory Postgres with every migration applied. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const db = new PGlite();
  await db.exec(SUPABASE_STUB);
  for (const migration of await loadMigrations()) {
    try {
      await db.exec(migration.sql);
    } catch (error) {
      throw new Error(`Migration ${migration.file} failed: ${(error as Error).message}`, {
        cause: error,
      });
    }
  }
  return {
    db,
    async asUser(userId, fn) {
      await db.exec(
        `set role authenticated; select set_config('request.jwt.claim.sub', '${userId.replace(/[^0-9a-f-]/gi, "")}', false);`,
      );
      try {
        return await fn(db);
      } finally {
        await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
      }
    },
    close: () => db.close(),
  };
}
