-- Phase 8 — Security review fixes (ZION-117, D-069, D-070).

-- ───────────── S-2 root cause: only Zion's servers act as a signed-in person ─────────────
-- Zion's API and workers open every per-person transaction with zion.api_session = 'on'
-- (packages/database enterScope). Supabase's Data API (PostgREST, GraphQL) also runs requests as
-- the authenticated role, but its clients cannot set custom settings. A restrictive policy on every
-- public table therefore refuses the authenticated role outside Zion's servers, so nobody can write
-- rows the API would never write (forged approvals or executions, unvalidated workflow versions,
-- member changes that skip the API's rules). Tables added later need the same policy; a test checks.

create function private.via_api()
returns boolean language sql stable set search_path = '' as $$
  select coalesce(current_setting('zion.api_session', true), '') = 'on'
$$;
grant execute on function private.via_api() to authenticated, service_role;

do $$
declare t record;
begin
  for t in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
  loop
    execute format(
      'create policy zion_api_only on public.%I as restrictive for all to authenticated
         using (private.via_api()) with check (private.via_api())', t.relname);
  end loop;
end $$;

-- ───────────── S-2: approvals and executions belong to their tool's environment ─────────────
create function private.check_tool_scope()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.tool_id is not null and not exists (
    select 1 from public.mcp_tools t
    where t.id = new.tool_id and t.environment_id = new.environment_id
      and t.organisation_id = new.organisation_id and t.connection_id = new.connection_id
  ) then
    raise exception 'the tool does not belong to this environment' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger check_tool_scope before insert or update of tool_id, environment_id, connection_id
  on public.approval_requests for each row execute function private.check_tool_scope();
create trigger check_tool_scope before insert or update of tool_id, environment_id, connection_id
  on public.mcp_executions for each row execute function private.check_tool_scope();

-- ───────────── S-4: approving or reclassifying a reviewed tool is an owner/admin decision ─────────────
-- Discovery only lowers trust (a changed tool becomes 'changed' and disabled), so it is unaffected.
create function private.guard_tool_review()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not private.is_org_admin(new.organisation_id)
     and new.review_status = 'approved'
     and (old.review_status is distinct from 'approved'
          or new.operation_type is distinct from old.operation_type
          or new.risk_level is distinct from old.risk_level
          or new.approval_required is distinct from old.approval_required
          or new.policy_mode is distinct from old.policy_mode) then
    raise exception 'only owners and admins can approve a tool or change a reviewed tool''s policy'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger guard_tool_review before update on public.mcp_tools
  for each row execute function private.guard_tool_review();

-- ───────────── A-6: the last owner cannot be removed by two changes at once ─────────────
create or replace function private.guard_member_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  touches_owner boolean;
  remaining_owners integer;
begin
  if pg_trigger_depth() > 1 or auth.uid() is null then
    return coalesce(new, old);
  end if;
  touches_owner := old.role = 'owner' or (tg_op = 'UPDATE' and new.role = 'owner');
  if tg_op = 'UPDATE' and new.role = old.role and new.status = old.status then
    return new;
  end if;
  if touches_owner and private.member_role(old.organisation_id) is distinct from 'owner'
     and not (tg_op = 'DELETE' and old.user_id = auth.uid()) then
    raise exception 'only an owner can change ownership' using errcode = '42501';
  end if;
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner' or new.status <> 'active') then
    -- Serialise owner changes per organisation so two at once cannot remove the last owner (A-6).
    perform pg_advisory_xact_lock(hashtextextended('organisation-owners:' || old.organisation_id::text, 0));
    select count(*) into remaining_owners from public.organisation_members
    where organisation_id = old.organisation_id and role = 'owner' and status = 'active' and id <> old.id;
    if remaining_owners = 0 then
      raise exception 'an organisation must keep at least one owner' using errcode = '23514';
    end if;
  end if;
  return coalesce(new, old);
end;
$$;

-- ───────────── A-5: audit history outlives retention settings; retention is an owner setting ─────────────
create or replace function private.apply_retention()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  n_audit integer;
  n_orphans integer;
  n_notifications integer;
  n_health integer;
  n_events integer;
  n_agent_runs integer;
  n_workflow_runs integer;
begin
  delete from public.audit_logs a using public.organisations o
  where a.organisation_id = o.id
    and a.created_at < now() - make_interval(days => greatest(o.retention_days, 365));
  get diagnostics n_audit = row_count;
  delete from public.audit_logs a where a.created_at < now() - interval '90 days'
    and not exists (select 1 from public.organisations o where o.id = a.organisation_id);
  get diagnostics n_orphans = row_count;
  delete from public.notifications x using public.organisations o
  where x.organisation_id = o.id and x.created_at < now() - make_interval(days => least(o.retention_days, 180));
  get diagnostics n_notifications = row_count;
  delete from public.mcp_health_checks x using public.organisations o
  where x.organisation_id = o.id and x.checked_at < now() - make_interval(days => least(o.retention_days, 90));
  get diagnostics n_health = row_count;
  delete from public.event_outbox x
  where x.dispatched_at is not null and x.created_at < now() - interval '30 days';
  get diagnostics n_events = row_count;
  delete from public.agent_runs x using public.organisations o
  where x.organisation_id = o.id and x.status in ('completed', 'failed', 'timed_out', 'cancelled')
    and x.created_at < now() - make_interval(days => o.retention_days);
  get diagnostics n_agent_runs = row_count;
  delete from public.workflow_runs x using public.organisations o
  where x.organisation_id = o.id and x.status in ('completed', 'failed', 'cancelled')
    and x.created_at < now() - make_interval(days => o.retention_days);
  get diagnostics n_workflow_runs = row_count;
  return jsonb_build_object('auditLogs', n_audit, 'deletedOrganisationAudit', n_orphans,
    'notifications', n_notifications, 'healthChecks', n_health, 'events', n_events,
    'agentRuns', n_agent_runs, 'workflowRuns', n_workflow_runs);
end;
$$;

create function private.guard_retention_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.retention_days is distinct from old.retention_days and auth.uid() is not null
     and private.member_role(new.id) is distinct from 'owner' then
    raise exception 'only an owner can change data retention' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger guard_retention_change before update of retention_days on public.organisations
  for each row execute function private.guard_retention_change();

-- ───────────── Regression from Phase 7: organisation AI instructions are editable again ─────────────
grant update (ai_instructions) on public.organisations to authenticated;
