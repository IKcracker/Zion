-- Phase 8 review (D-070), follow-up to 20261219100000_security_review_fixes.

-- ───────────── A-4: whoever last edited a memory's content cannot verify it ─────────────
-- Editing already sends a memory back for review; recording the editor lets the API apply the
-- four-eyes rule to the edit as well as to the original proposal.
alter table public.project_memories add column edited_by uuid references auth.users (id) on delete set null;

create or replace function private.guard_project_memory()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.organisation_id, new.project_id, new.proposed_by, new.source_kind)
     is distinct from (old.organisation_id, old.project_id, old.proposed_by, old.source_kind) then
    raise exception 'memory scope and source cannot change' using errcode = '42501';
  end if;
  if (new.statement, new.details, new.environment_id) is distinct from (old.statement, old.details, old.environment_id) then
    new.version := old.version + 1;
    new.status := 'proposed';
    new.reviewed_by := null;
    new.reviewed_at := null;
    new.edited_by := auth.uid();
  else
    new.edited_by := old.edited_by;
    if new.status is distinct from old.status then
      new.reviewed_by := auth.uid();
      new.reviewed_at := now();
    end if;
  end if;
  return new;
end;
$$;
