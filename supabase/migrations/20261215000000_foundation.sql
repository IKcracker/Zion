-- ZION-007 — Migration workflow foundation.
-- Shared database utilities used by every later phase. Tables are created only when their
-- phase starts (blueprint §50); this migration adds no tenant data.

-- Internal helpers live in a schema not exposed through the Supabase Data API.
create schema if not exists private;
revoke all on schema private from public;

-- Keeps updated_at current. Attach with:
--   create trigger set_updated_at before update on <table>
--     for each row execute function private.set_updated_at();
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Enforces append-only history (audit logs, executions, approval decisions — blueprint §49).
-- Attach with:
--   create trigger append_only before update or delete on <table>
--     for each row execute function private.prevent_mutation();
create or replace function private.prevent_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% on %.% is not allowed: table is append-only', tg_op, tg_table_schema, tg_table_name
    using errcode = 'insufficient_privilege';
end;
$$;
