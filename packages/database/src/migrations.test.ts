import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadMigrations } from "./index";
import { createTestDatabase, type TestDatabase } from "./testing";

describe("migrations", () => {
  let test: TestDatabase;
  // Applying every migration to PGlite takes a few seconds, longer when test files run in parallel.
  beforeAll(async () => {
    test = await createTestDatabase();
  }, 60_000);
  afterAll(() => test.close());

  it("are well-named and ordered", async () => {
    const migrations = await loadMigrations();
    expect(migrations.length).toBeGreaterThan(0);
    expect(migrations.map((m) => m.version)).toEqual([...migrations.map((m) => m.version)].sort());
  });

  it("apply cleanly and install the shared utilities", async () => {
    await test.db.exec(`
      create schema scratch; set search_path = scratch, public;
      create table t (id int primary key, updated_at timestamptz not null default '2000-01-01');
      create trigger set_updated_at before update on t for each row execute function private.set_updated_at();
      create table log (id int primary key);
      create trigger append_only before update or delete on log for each row execute function private.prevent_mutation();
      insert into t values (1); insert into log values (1);
      update t set id = 1;
    `);
    const { rows } = await test.db.query<{ y: number }>(
      "select extract(year from updated_at)::int as y from scratch.t",
    );
    expect(rows[0]!.y).toBeGreaterThan(2000);
    await expect(test.db.exec("delete from scratch.log")).rejects.toThrow(/append-only/);
  });

  it("enables RLS on every public table", async () => {
    const { rows } = await test.db.query<{ relname: string }>(
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`,
    );
    expect(rows).toEqual([]);
  });

  // S-1 (D-069): Supabase's default privileges must not reach the API roles.
  it("grants the API roles only what the migrations name", async () => {
    const excess = await test.db.query<{ object: string; role: string; privilege: string }>(
      `select c.relname as object, g.rolname as role, a.privilege_type as privilege
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       cross join lateral aclexplode(c.relacl) a join pg_roles g on g.oid = a.grantee
       where n.nspname = 'public' and g.rolname in ('anon', 'authenticated')
         and (g.rolname = 'anon' or a.privilege_type in ('TRUNCATE', 'TRIGGER', 'REFERENCES'))`,
    );
    expect(excess.rows).toEqual([]);

    const can = async (role: string, table: string, column: string, privilege: string) =>
      (
        await test.db.query<{ ok: boolean }>("select has_column_privilege($1, $2, $3, $4) as ok", [
          role,
          `public.${table}`,
          column,
          privilege,
        ])
      ).rows[0]!.ok;
    expect(await can("authenticated", "subscriptions", "external_token", "select")).toBe(false);
    expect(await can("authenticated", "subscriptions", "plan_key", "select")).toBe(true);
    expect(await can("authenticated", "investigations", "result", "update")).toBe(false);
    expect(await can("authenticated", "investigations", "status", "update")).toBe(true);
    expect(await can("authenticated", "organisations", "plan", "update")).toBe(false);

    // Objects created later start with nothing; each migration grants explicitly.
    await test.db.exec("create table public.zz_later (id int primary key)");
    const later = await test.db.query<{ n: number }>(
      `select count(*)::int as n from pg_class c cross join lateral aclexplode(c.relacl) a
       join pg_roles g on g.oid = a.grantee
       where c.oid = 'public.zz_later'::regclass and g.rolname in ('anon', 'authenticated')`,
    );
    expect(later.rows[0]!.n).toBe(0);
    await test.db.exec("drop table public.zz_later");
  });

  // D-069: a signed-in user reaches table data only through the API's scoped transaction, never
  // through the Data API with the same token.
  it("limits every public table to API sessions", async () => {
    const missing = await test.db.query<{ relname: string }>(
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'
         and not exists (select 1 from pg_policy p where p.polrelid = c.oid
                         and p.polname = 'zion_api_only' and not p.polpermissive)`,
    );
    expect(missing.rows).toEqual([]);

    const visible = async (apiSession: boolean) =>
      test.db.transaction(async (tx) => {
        await tx.query("set local role authenticated");
        await tx.query(
          `select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001"}', true),
                  set_config('zion.api_session', $1, true)`,
          [apiSession ? "on" : ""],
        );
        return (
          await tx.query<{ n: number }>("select count(*)::int as n from public.subscription_plans")
        ).rows[0]!.n;
      });
    expect(await visible(true)).toBeGreaterThan(0);
    expect(await visible(false)).toBe(0);
  });
});
