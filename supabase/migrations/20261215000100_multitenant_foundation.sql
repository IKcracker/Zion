-- ZION-011 … ZION-025 — Multi-tenant foundation.
-- Organisations, membership, invitations, clients, projects, environments, scoped access and audit.
--
-- Access model (see docs/SECURITY.md):
--   * owner/admin of an organisation: every client, project and environment in it.
--   * other roles: only clients they are members of (client access includes the client's projects)
--     and projects they are members of.
--   * restricted environments (production by default): additionally require environment membership
--     unless owner/admin.
-- Every check resolves relationships from the database. Helper functions are SECURITY DEFINER in the
-- private schema (not exposed by the Data API) so RLS policies never recurse.

-- ───────────────────────────── Types ─────────────────────────────
create type public.org_role as enum ('owner', 'admin', 'manager', 'developer', 'support', 'viewer');
create type public.organisation_status as enum ('active', 'suspended', 'archived');
create type public.member_status as enum ('active', 'suspended');
create type public.client_status as enum ('active', 'inactive', 'archived');
create type public.project_status as enum (
  'planning', 'implementation', 'internal_testing', 'uat', 'live', 'ongoing_support',
  'on_hold', 'cancelled', 'completed', 'archived'
);
create type public.project_health as enum ('unknown', 'on_track', 'at_risk', 'off_track');
create type public.environment_kind as enum ('development', 'testing', 'uat', 'production', 'sandbox');

-- ───────────────────────────── Tables ─────────────────────────────
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text check (char_length(full_name) <= 120),
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.organisations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 100),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$'),
  logo_url text,
  industry text,
  company_size text,
  country text,
  timezone text not null default 'UTC',
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  plan text not null default 'starter',
  status public.organisation_status not null default 'active',
  retention_days integer not null default 365 check (retention_days between 30 and 3650),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.organisation_members (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.org_role not null,
  status public.member_status not null default 'active',
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, user_id)
);
create index organisation_members_user_idx on public.organisation_members (user_id);

create table public.organisation_invitations (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  email text not null check (email = lower(email) and email like '%_@_%'),
  role public.org_role not null check (role <> 'owner'),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  invited_by uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id) on delete set null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index organisation_invitations_pending_idx
  on public.organisation_invitations (organisation_id, email)
  where accepted_at is null and revoked_at is null;

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  description text not null default '' check (char_length(description) <= 2000),
  industry text not null default '',
  website text,
  primary_contact text,
  contact_email text,
  account_manager_id uuid,
  status public.client_status not null default 'active',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (organisation_id, id),
  unique (organisation_id, slug),
  foreign key (organisation_id, account_manager_id)
    references public.organisation_members (organisation_id, user_id) on delete set null (account_manager_id)
);

create table public.client_members (
  organisation_id uuid not null,
  client_id uuid not null,
  user_id uuid not null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (client_id, user_id),
  foreign key (organisation_id, client_id) references public.clients (organisation_id, id) on delete cascade,
  foreign key (organisation_id, user_id)
    references public.organisation_members (organisation_id, user_id) on delete cascade
);
create index client_members_user_idx on public.client_members (user_id);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  client_id uuid not null,
  name text not null check (char_length(name) between 1 and 120),
  code text not null check (code ~ '^[A-Z0-9][A-Z0-9-]{1,15}$'),
  description text not null default '' check (char_length(description) <= 4000),
  type text not null default '',
  implementation_scope text not null default '',
  status public.project_status not null default 'planning',
  health public.project_health not null default 'unknown',
  start_date date,
  target_date date,
  manager_id uuid,
  tech_stack text[] not null default '{}',
  ai_instructions text not null default '' check (char_length(ai_instructions) <= 20000),
  business_rules text not null default '' check (char_length(business_rules) <= 20000),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (organisation_id, id),
  unique (organisation_id, code),
  check (target_date is null or start_date is null or target_date >= start_date),
  foreign key (organisation_id, client_id) references public.clients (organisation_id, id) on delete cascade,
  foreign key (organisation_id, manager_id)
    references public.organisation_members (organisation_id, user_id) on delete set null (manager_id)
);
create index projects_client_idx on public.projects (organisation_id, client_id);

create table public.project_members (
  organisation_id uuid not null,
  project_id uuid not null,
  user_id uuid not null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (project_id, user_id),
  foreign key (organisation_id, project_id) references public.projects (organisation_id, id) on delete cascade,
  foreign key (organisation_id, user_id)
    references public.organisation_members (organisation_id, user_id) on delete cascade
);
create index project_members_user_idx on public.project_members (user_id);

create table public.project_environments (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  name text not null check (char_length(name) between 1 and 60),
  kind public.environment_kind not null,
  description text not null default '',
  base_url text,
  restricted boolean not null default false,
  production_writes_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  unique (project_id, name),
  check (production_writes_enabled = false or kind = 'production'),
  foreign key (organisation_id, project_id) references public.projects (organisation_id, id) on delete cascade
);

create table public.environment_members (
  organisation_id uuid not null,
  environment_id uuid not null,
  user_id uuid not null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (environment_id, user_id),
  foreign key (organisation_id, environment_id)
    references public.project_environments (organisation_id, id) on delete cascade,
  foreign key (organisation_id, user_id)
    references public.organisation_members (organisation_id, user_id) on delete cascade
);

-- Append-only. No FK on organisation_id so history survives organisation deletion until retention
-- cleanup (maintenance queue) removes it.
create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  actor_id uuid,
  action text not null,
  target_type text not null,
  target_id uuid,
  project_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  request_id text,
  created_at timestamptz not null default now()
);
create index audit_logs_org_created_idx on public.audit_logs (organisation_id, created_at desc, id desc);

-- ───────────────────────────── Access helpers ─────────────────────────────
grant usage on schema private to authenticated, service_role;
alter default privileges in schema private revoke execute on functions from public;

create function private.member_role(org uuid)
returns public.org_role language sql stable security definer set search_path = '' as $$
  select m.role from public.organisation_members m
  where m.organisation_id = org and m.user_id = auth.uid() and m.status = 'active'
$$;

create function private.has_org_role(org uuid, roles public.org_role[])
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.member_role(org) = any (roles), false)
$$;

create function private.is_org_member(org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.member_role(org) is not null
$$;

create function private.is_org_admin(org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_org_role(org, '{owner,admin}')
$$;

-- Row-level predicates take the row's own columns, so policies can evaluate rows that were
-- inserted in the same statement (INSERT … RETURNING), which a lookup by id cannot see.
create function private.client_row_visible(org uuid, client uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_org_admin(org)
    or (
      private.is_org_member(org)
      and exists (select 1 from public.client_members cm where cm.client_id = client and cm.user_id = auth.uid())
    )
$$;

create function private.project_row_visible(org uuid, client uuid, project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_org_admin(org)
    or (
      private.is_org_member(org)
      and (
        exists (select 1 from public.project_members pm where pm.project_id = project and pm.user_id = auth.uid())
        or exists (select 1 from public.client_members cm where cm.client_id = client and cm.user_id = auth.uid())
      )
    )
$$;

create function private.can_access_client(client uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.clients c
    where c.id = client and private.client_row_visible(c.organisation_id, c.id)
  )
$$;

create function private.can_access_project(project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.projects p
    where p.id = project and private.project_row_visible(p.organisation_id, p.client_id, p.id)
  )
$$;

create function private.environment_row_visible(org uuid, project uuid, environment uuid, is_restricted boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can_access_project(project)
    and (
      not is_restricted
      or private.is_org_admin(org)
      or exists (select 1 from public.environment_members em where em.environment_id = environment and em.user_id = auth.uid())
    )
$$;

create function private.can_access_environment(environment uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.project_environments e
    where e.id = environment
      and private.environment_row_visible(e.organisation_id, e.project_id, e.id, e.restricted)
  )
$$;

create function private.shares_organisation(other_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.organisation_members a
    join public.organisation_members b on b.organisation_id = a.organisation_id
    where a.user_id = auth.uid() and a.status = 'active' and b.user_id = other_user
  )
$$;

grant execute on function
  private.member_role(uuid), private.has_org_role(uuid, public.org_role[]), private.is_org_member(uuid),
  private.is_org_admin(uuid), private.can_access_client(uuid), private.can_access_project(uuid),
  private.can_access_environment(uuid), private.shares_organisation(uuid),
  private.client_row_visible(uuid, uuid), private.project_row_visible(uuid, uuid, uuid),
  private.environment_row_visible(uuid, uuid, uuid, boolean)
to authenticated, service_role;

-- ───────────────────────────── Commands (RPC) ─────────────────────────────
-- Creating an organisation must insert the organisation and its first owner atomically.
create function private.create_organisation(p_name text, p_slug text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  org uuid;
begin
  if uid is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  insert into public.organisations (name, slug, created_by) values (p_name, p_slug, uid) returning id into org;
  insert into public.organisation_members (organisation_id, user_id, role) values (org, uid, 'owner');
  return org;
end;
$$;

-- Accepts an invitation addressed to the caller's verified email. The token is never stored; only
-- its SHA-256 hash is.
create function private.accept_invitation(p_token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  caller_email text;
  invite public.organisation_invitations;
begin
  if uid is null then
    raise exception 'authentication required' using errcode = '28000';
  end if;
  select lower(u.email) into caller_email from auth.users u where u.id = uid;

  select * into invite from public.organisation_invitations i
  where i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
  for update;

  if invite.id is null or invite.revoked_at is not null or invite.accepted_at is not null
     or invite.expires_at < now() then
    raise exception 'invitation is invalid or has expired' using errcode = 'P0002';
  end if;
  if invite.email <> caller_email then
    raise exception 'invitation was sent to a different email address' using errcode = '42501';
  end if;
  if exists (select 1 from public.organisation_members m where m.organisation_id = invite.organisation_id and m.user_id = uid) then
    raise exception 'already a member of this organisation' using errcode = '23505';
  end if;

  insert into public.organisation_members (organisation_id, user_id, role, invited_by)
  values (invite.organisation_id, uid, invite.role, invite.invited_by);
  update public.organisation_invitations set accepted_at = now(), accepted_by = uid where id = invite.id;
  return invite.organisation_id;
end;
$$;

grant execute on function private.create_organisation(text, text), private.accept_invitation(text)
to authenticated;

-- ───────────────────────────── Triggers ─────────────────────────────
-- Profiles mirror auth.users.
create function private.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, coalesce(new.email, ''), nullif(new.raw_user_meta_data ->> 'full_name', ''));
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

-- Creators keep access to what they create.
create function private.add_client_creator()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.created_by is not null then
    insert into public.client_members (organisation_id, client_id, user_id, created_by)
    values (new.organisation_id, new.id, new.created_by, new.created_by) on conflict do nothing;
  end if;
  return new;
end;
$$;
create trigger add_client_creator after insert on public.clients
  for each row execute function private.add_client_creator();

-- New projects get their creator as a member and the standard environments.
-- Production starts restricted with writes disabled (blueprint §15).
create function private.init_project()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.created_by is not null then
    insert into public.project_members (organisation_id, project_id, user_id, created_by)
    values (new.organisation_id, new.id, new.created_by, new.created_by) on conflict do nothing;
  end if;
  insert into public.project_environments (organisation_id, project_id, name, kind, restricted)
  values
    (new.organisation_id, new.id, 'Development', 'development', false),
    (new.organisation_id, new.id, 'Testing', 'testing', false),
    (new.organisation_id, new.id, 'UAT', 'uat', false),
    (new.organisation_id, new.id, 'Production', 'production', true);
  return new;
end;
$$;
create trigger init_project after insert on public.projects
  for each row execute function private.init_project();

-- Ownership rules: only owners grant/revoke ownership; an organisation always keeps an active owner.
-- Skipped for cascaded deletes (pg_trigger_depth() > 1), e.g. when the organisation is deleted.
create function private.guard_member_change()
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
    select count(*) into remaining_owners from public.organisation_members
    where organisation_id = old.organisation_id and role = 'owner' and status = 'active' and id <> old.id;
    if remaining_owners = 0 then
      raise exception 'an organisation must keep at least one owner' using errcode = '23514';
    end if;
  end if;
  return coalesce(new, old);
end;
$$;
create trigger guard_member_change before update or delete on public.organisation_members
  for each row execute function private.guard_member_change();

-- Enabling production writes is an owner/admin decision.
create function private.guard_environment_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (new.production_writes_enabled is distinct from old.production_writes_enabled
      or new.restricted is distinct from old.restricted)
     and auth.uid() is not null and not private.is_org_admin(new.organisation_id) then
    raise exception 'only owners and admins can change environment protection' using errcode = '42501';
  end if;
  if new.kind is distinct from old.kind then
    raise exception 'environment kind cannot be changed' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger guard_environment_change before update on public.project_environments
  for each row execute function private.guard_environment_change();

-- Generic audit trail for tenant-scoped tables. Records who did what to which record; for updates
-- only the names of changed columns (never values), so secrets cannot leak into audit history.
create function private.audit_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  rec jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  changed text[];
  org uuid;
begin
  if tg_op = 'UPDATE' then
    select array_agg(n.key order by n.key) into changed
    from jsonb_each(to_jsonb(new)) n
    where n.key <> 'updated_at' and n.value is distinct from (to_jsonb(old) -> n.key);
    if changed is null then
      return new;
    end if;
  end if;
  org := coalesce((rec ->> 'organisation_id')::uuid, case when tg_table_name = 'organisations' then (rec ->> 'id')::uuid end);
  insert into public.audit_logs (organisation_id, actor_id, action, target_type, target_id, project_id, metadata, request_id)
  values (
    org,
    auth.uid(),
    tg_table_name || '.' || lower(tg_op),
    tg_table_name,
    coalesce((rec ->> 'id')::uuid, (rec ->> 'environment_id')::uuid, (rec ->> 'project_id')::uuid, (rec ->> 'client_id')::uuid),
    case when tg_table_name = 'projects' then (rec ->> 'id')::uuid else (rec ->> 'project_id')::uuid end,
    jsonb_strip_nulls(jsonb_build_object(
      'changed', changed,
      'name', rec ->> 'name',
      'role', rec ->> 'role',
      'email', rec ->> 'email',
      'user_id', rec ->> 'user_id'
    )),
    nullif(current_setting('zion.request_id', true), '')
  );
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'organisations', 'organisation_members', 'organisation_invitations', 'clients', 'client_members',
    'projects', 'project_members', 'project_environments', 'environment_members'
  ] loop
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function private.audit_change()', t);
  end loop;
  foreach t in array array['profiles', 'organisations', 'organisation_members', 'clients', 'projects', 'project_environments'] loop
    execute format('create trigger set_updated_at before update on public.%I for each row execute function private.set_updated_at()', t);
  end loop;
end $$;

create trigger append_only before update on public.audit_logs
  for each row execute function private.prevent_mutation();

-- ───────────────────────────── Privileges and RLS ─────────────────────────────
-- anon gets nothing. authenticated gets table privileges, and RLS decides which rows.
revoke all on all tables in schema public from anon;
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on
  public.profiles, public.organisations, public.organisation_members, public.organisation_invitations,
  public.clients, public.client_members, public.projects, public.project_members,
  public.project_environments, public.environment_members
to authenticated, service_role;
grant select on public.audit_logs to authenticated;
grant select, insert, delete on public.audit_logs to service_role;

alter table public.profiles enable row level security;
alter table public.organisations enable row level security;
alter table public.organisation_members enable row level security;
alter table public.organisation_invitations enable row level security;
alter table public.clients enable row level security;
alter table public.client_members enable row level security;
alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.project_environments enable row level security;
alter table public.environment_members enable row level security;
alter table public.audit_logs enable row level security;

-- profiles
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or private.shares_organisation(id));
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- organisations (creation goes through private.create_organisation)
create policy organisations_select on public.organisations for select to authenticated
  using (private.is_org_member(id));
create policy organisations_update on public.organisations for update to authenticated
  using (private.is_org_admin(id)) with check (private.is_org_admin(id));

-- organisation_members (joining goes through create_organisation / accept_invitation)
create policy members_select on public.organisation_members for select to authenticated
  using (private.is_org_member(organisation_id));
create policy members_update on public.organisation_members for update to authenticated
  using (private.is_org_admin(organisation_id)) with check (private.is_org_admin(organisation_id));
create policy members_delete on public.organisation_members for delete to authenticated
  using (private.is_org_admin(organisation_id) or user_id = auth.uid());

-- invitations
create policy invitations_select on public.organisation_invitations for select to authenticated
  using (private.is_org_admin(organisation_id));
create policy invitations_insert on public.organisation_invitations for insert to authenticated
  with check (private.is_org_admin(organisation_id) and invited_by = auth.uid());
create policy invitations_update on public.organisation_invitations for update to authenticated
  using (private.is_org_admin(organisation_id)) with check (private.is_org_admin(organisation_id));

-- clients (no delete: archive instead)
create policy clients_select on public.clients for select to authenticated
  using (private.client_row_visible(organisation_id, id));
create policy clients_insert on public.clients for insert to authenticated
  with check (private.has_org_role(organisation_id, '{owner,admin,manager}') and created_by = auth.uid());
create policy clients_update on public.clients for update to authenticated
  using (private.client_row_visible(organisation_id, id) and private.has_org_role(organisation_id, '{owner,admin,manager}'))
  with check (private.has_org_role(organisation_id, '{owner,admin,manager}'));

create policy client_members_select on public.client_members for select to authenticated
  using (private.can_access_client(client_id));
create policy client_members_insert on public.client_members for insert to authenticated
  with check (private.can_access_client(client_id) and private.has_org_role(organisation_id, '{owner,admin,manager}'));
create policy client_members_delete on public.client_members for delete to authenticated
  using (private.can_access_client(client_id) and private.has_org_role(organisation_id, '{owner,admin,manager}'));

-- projects (no delete: archive instead)
create policy projects_select on public.projects for select to authenticated
  using (private.project_row_visible(organisation_id, client_id, id));
create policy projects_insert on public.projects for insert to authenticated
  with check (
    private.has_org_role(organisation_id, '{owner,admin,manager}')
    and private.can_access_client(client_id)
    and created_by = auth.uid()
  );
create policy projects_update on public.projects for update to authenticated
  using (
    private.project_row_visible(organisation_id, client_id, id)
    and (
      private.has_org_role(organisation_id, '{owner,admin,manager}')
      or (
        private.has_org_role(organisation_id, '{developer}')
        and exists (select 1 from public.project_members pm where pm.project_id = projects.id and pm.user_id = auth.uid())
      )
    )
  )
  with check (private.can_access_client(client_id));

create policy project_members_select on public.project_members for select to authenticated
  using (private.can_access_project(project_id));
create policy project_members_insert on public.project_members for insert to authenticated
  with check (private.can_access_project(project_id) and private.has_org_role(organisation_id, '{owner,admin,manager}'));
create policy project_members_delete on public.project_members for delete to authenticated
  using (private.can_access_project(project_id) and private.has_org_role(organisation_id, '{owner,admin,manager}'));

-- environments
create policy environments_select on public.project_environments for select to authenticated
  using (private.environment_row_visible(organisation_id, project_id, id, restricted));
create policy environments_insert on public.project_environments for insert to authenticated
  with check (private.can_access_project(project_id) and private.has_org_role(organisation_id, '{owner,admin,manager}'));
create policy environments_update on public.project_environments for update to authenticated
  using (private.environment_row_visible(organisation_id, project_id, id, restricted) and private.has_org_role(organisation_id, '{owner,admin,manager}'))
  with check (private.has_org_role(organisation_id, '{owner,admin,manager}'));
create policy environments_delete on public.project_environments for delete to authenticated
  using (private.environment_row_visible(organisation_id, project_id, id, restricted) and private.is_org_admin(organisation_id) and kind <> 'production');

create policy environment_members_select on public.environment_members for select to authenticated
  using (private.can_access_environment(environment_id));
create policy environment_members_insert on public.environment_members for insert to authenticated
  with check (private.can_access_environment(environment_id) and private.has_org_role(organisation_id, '{owner,admin,manager}'));
create policy environment_members_delete on public.environment_members for delete to authenticated
  using (private.can_access_environment(environment_id) and private.has_org_role(organisation_id, '{owner,admin,manager}'));

-- audit (read-only for owners/admins; written by triggers)
create policy audit_logs_select on public.audit_logs for select to authenticated
  using (private.is_org_admin(organisation_id));
