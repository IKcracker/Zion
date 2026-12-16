import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { loadMigrations } from "./index";
import { enterScope, type PrivilegedDatabase, type Queryable, type ScopedDatabase } from "./scoped";

/**
 * Minimal stand-in for the parts of Supabase that migrations depend on (auth schema, roles,
 * auth.uid()). Lets migrations and RLS policies be exercised in-process with PGlite — no Docker.
 * auth.uid() matches Supabase: request.jwt.claim.sub, else request.jwt.claims ->> 'sub'.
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
    select coalesce(
      nullif(current_setting('request.jwt.claim.sub', true), ''),
      (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
    )::uuid
  $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant usage on schema extensions to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  -- Supabase's default privileges: every new object in public is granted to the API roles. Kept here
  -- so tests see what a real project sees; the harden_grants migration removes them (D-069).
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`;

export interface TestDatabase extends ScopedDatabase {
  /** Superuser connection (bypasses RLS) — for fixtures and assertions only. */
  db: PGlite;
  /** The same connection as a worker's privileged database (RLS does not apply). */
  privileged: PrivilegedDatabase;
  /** Creates an auth user (and, via trigger, a profile). Returns its id. */
  createUser(email: string, fullName?: string): Promise<string>;
}

/** Fresh in-memory Postgres with every migration applied. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const db = new PGlite({ extensions: { vector } });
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
    privileged: {
      query: (text, params) => db.query(text, params) as never,
      transaction: (fn) => db.transaction((tx) => fn(tx as unknown as Queryable)),
    },
    async createUser(email, fullName) {
      const id = randomUUID();
      await db.query("insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)", [
        id,
        email.toLowerCase(),
        JSON.stringify(fullName ? { full_name: fullName } : {}),
      ]);
      return id;
    },
    asUser(caller, fn) {
      return db.transaction(async (tx) => {
        const scoped = tx as unknown as Queryable;
        await enterScope(scoped, caller);
        return fn(scoped);
      });
    },
    async ping() {
      await db.query("select 1");
    },
    close: () => db.close(),
  };
}
