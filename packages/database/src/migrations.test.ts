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
});
