-- Phase 8 final check: deleting an account that left its name on guarded records.
--
-- Columns that name a person are "on delete set null". The foreign key clears them with an UPDATE,
-- which runs each table's guard trigger. Six guards refused that UPDATE, so an account that had
-- sent an AI message, published an agent or workflow, requested a tool call or proposed a project
-- memory could not be deleted at all; and the memory guard put edited_by back, leaving a reference
-- to a user who no longer exists. (Append-only tables were handled in the commercial migration.)
--
-- Each guard now lets a person column become null once that user is gone, and nothing else: while
-- the user exists the old rules hold, so nobody can blank their own name to get round a
-- four-eyes rule.

create function private.user_erased(old_id uuid, new_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select new_id is null and old_id is not null
     and not exists (select 1 from auth.users u where u.id = old_id);
$$;
grant execute on function private.user_erased(uuid, uuid) to authenticated, service_role;

-- ───────────── project memories ─────────────
create or replace function private.guard_project_memory()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.organisation_id, new.project_id, new.source_kind)
       is distinct from (old.organisation_id, old.project_id, old.source_kind)
     or (new.proposed_by is distinct from old.proposed_by
         and not private.user_erased(old.proposed_by, new.proposed_by)) then
    raise exception 'memory scope and source cannot change' using errcode = '42501';
  end if;
  if (new.statement, new.details, new.environment_id) is distinct from (old.statement, old.details, old.environment_id) then
    new.version := old.version + 1;
    new.status := 'proposed';
    new.reviewed_by := null;
    new.reviewed_at := null;
    new.edited_by := auth.uid();
  else
    if not private.user_erased(old.edited_by, new.edited_by) then
      new.edited_by := old.edited_by;
    end if;
    if new.status is distinct from old.status then
      new.reviewed_by := auth.uid();
      new.reviewed_at := now();
    end if;
  end if;
  return new;
end;
$$;

-- ───────────── AI messages ─────────────
create or replace function private.guard_ai_message()
returns trigger language plpgsql set search_path = '' as $$
begin
  if private.user_erased(old.created_by, new.created_by)
     and (to_jsonb(new) - 'created_by') = (to_jsonb(old) - 'created_by') then
    return new;
  end if;
  if old.status <> 'streaming' then
    raise exception 'finished messages are immutable' using errcode = '42501';
  end if;
  if (new.organisation_id, new.conversation_id, new.role, new.created_by, new.created_at, new.seq)
     is distinct from (old.organisation_id, old.conversation_id, old.role, old.created_by, old.created_at, old.seq) then
    raise exception 'message identity cannot change' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- ───────────── agents and workflows ─────────────
-- A deleted run-as person leaves run_as null: triggers skip the automation and a run in flight
-- fails with "the person this runs as no longer exists", until someone publishes it again.
create or replace function private.guard_automation_definition()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  latest integer;
begin
  if tg_op = 'UPDATE' then
    if (new.organisation_id, new.project_id) is distinct from (old.organisation_id, old.project_id)
       or (new.created_by is distinct from old.created_by
           and not private.user_erased(old.created_by, new.created_by)) then
      raise exception 'identity cannot change' using errcode = '42501';
    end if;
    if new.current_version is distinct from old.current_version then
      execute format('select coalesce(max(version), 0) from public.%I where %I = $1', tg_argv[0], tg_argv[1])
        into latest using new.id;
      if new.current_version <> latest then
        raise exception 'publish a version to change the current version' using errcode = '42501';
      end if;
      new.run_as := coalesce(actor, old.run_as);
    elsif new.run_as is distinct from old.run_as
          and not private.user_erased(old.run_as, new.run_as) then
      raise exception 'the run-as person changes only when a version is published' using errcode = '42501';
    end if;
  end if;
  if actor is not null then
    new.updated_by := actor;
  end if;
  return new;
end;
$$;

-- ───────────── tool executions and approvals ─────────────
create or replace function private.guard_execution_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_only_changed(to_jsonb(old), to_jsonb(new),
    array['status', 'result', 'is_error', 'error_code', 'error_message', 'started_at', 'finished_at', 'duration_ms']
      || case when private.user_erased(old.requested_by, new.requested_by)
              then array['requested_by'] else array[]::text[] end);
  if new.status is distinct from old.status and not (
       (old.status = 'awaiting_approval' and new.status in ('running', 'cancelled'))
    or (old.status = 'running' and new.status in ('succeeded', 'failed'))
  ) then
    raise exception 'invalid execution transition % → %', old.status, new.status using errcode = '42501';
  end if;
  return new;
end;
$$;

create or replace function private.guard_approval_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  env_kind public.environment_kind;
begin
  perform private.assert_only_changed(to_jsonb(old), to_jsonb(new),
    array['status', 'decided_by', 'decided_at', 'rejection_reason', 'updated_at']
      || case when private.user_erased(old.requested_by, new.requested_by)
              then array['requested_by'] else array[]::text[] end);
  if new.status is distinct from old.status and not (
       (old.status = 'pending' and new.status in ('approved', 'rejected', 'expired', 'cancelled'))
    or (old.status = 'approved' and new.status in ('executed', 'failed'))
  ) then
    raise exception 'invalid approval transition % → %', old.status, new.status using errcode = '42501';
  end if;
  if auth.uid() is not null and new.status is distinct from old.status then
    if new.status in ('approved', 'rejected') then
      if not private.can_approve(new.organisation_id) then
        raise exception 'only approvers can decide this request' using errcode = '42501';
      end if;
      select kind into env_kind from public.project_environments where id = new.environment_id;
      if new.status = 'approved' and env_kind = 'production' and new.requested_by = auth.uid() then
        raise exception 'production actions must be approved by someone else' using errcode = '42501';
      end if;
      if new.status = 'approved' and (new.agent_run_id is not null or new.workflow_run_id is not null)
         and new.requested_by = auth.uid() then
        raise exception 'automated actions must be approved by someone other than the person they run as'
          using errcode = '42501';
      end if;
      if new.status = 'approved' and old.expires_at <= now() then
        raise exception 'the approval request has expired' using errcode = '42501';
      end if;
      new.decided_by := auth.uid();
      new.decided_at := now();
    elsif new.status = 'cancelled' and old.requested_by is distinct from auth.uid()
          and not private.can_approve(new.organisation_id) then
      raise exception 'only the requester or an approver can cancel' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
