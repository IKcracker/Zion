-- Phase 2 — MCP infrastructure (ZION-026 … ZION-040).
--
-- Credential references and an encrypted secret store, MCP connections, the tool registry with
-- version history, execution logs, approval requests, connection health and external MCP client
-- registrations. Every table is scoped to organisation → project → environment through composite
-- foreign keys, and RLS decides visibility through the Phase 1 access helpers. Secrets are stored
-- only as ciphertext produced by the API (AES-256-GCM); the database never sees plaintext.

create type public.mcp_auth_type as enum ('none', 'bearer', 'api_key');
create type public.mcp_connection_status as enum ('draft', 'active', 'disabled');
create type public.mcp_health_status as enum ('unknown', 'healthy', 'degraded', 'down');
create type public.mcp_operation_type as enum ('read', 'write', 'delete', 'execute');
create type public.mcp_risk_level as enum ('low', 'medium', 'high', 'critical');
create type public.mcp_review_status as enum ('pending_review', 'approved', 'rejected', 'changed');
create type public.mcp_policy_mode as enum ('default', 'allow', 'approval', 'deny');
create type public.mcp_execution_status as enum
  ('denied', 'awaiting_approval', 'running', 'succeeded', 'failed', 'cancelled');
create type public.mcp_channel as enum ('rest', 'gateway');
create type public.approval_status as enum
  ('pending', 'approved', 'rejected', 'expired', 'executed', 'failed', 'cancelled');

-- Composite key target so environment-scoped rows prove the environment belongs to the project.
alter table public.project_environments
  add constraint project_environments_org_project_id_key unique (organisation_id, project_id, id);

-- ───────────────────────────── Credentials (ZION-026) ─────────────────────────────
create table public.credential_references (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  environment_id uuid not null,
  name text not null check (char_length(name) between 1 and 120),
  kind public.mcp_auth_type not null check (kind <> 'none'),
  header_name text check (header_name ~ '^[A-Za-z0-9-]{1,64}$'),
  key_id text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  rotated_at timestamptz,
  unique (organisation_id, id),
  unique (organisation_id, project_id, environment_id, id),
  check ((kind = 'api_key') = (header_name is not null)),
  foreign key (organisation_id, project_id, environment_id)
    references public.project_environments (organisation_id, project_id, id) on delete cascade
);

-- Ciphertext lives outside the exposed schema, with no grants to client roles. It is read only
-- through private.connection_secret (scoped by environment access) or by the privileged worker.
create table private.credential_secrets (
  credential_id uuid primary key references public.credential_references (id) on delete cascade,
  ciphertext text not null,
  updated_at timestamptz not null default now()
);
alter table private.credential_secrets enable row level security;
revoke all on private.credential_secrets from public, anon, authenticated;
grant select, insert, update, delete on private.credential_secrets to service_role;

-- ───────────────────────────── Connections (ZION-028) ─────────────────────────────
create table public.mcp_connections (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  environment_id uuid not null,
  name text not null check (char_length(name) between 1 and 120),
  namespace text not null check (namespace ~ '^[a-z][a-z0-9_]{1,23}$'),
  description text not null default '' check (char_length(description) <= 2000),
  url text not null check (char_length(url) between 8 and 2048),
  transport text not null default 'streamable_http' check (transport = 'streamable_http'),
  auth_type public.mcp_auth_type not null default 'none',
  credential_id uuid,
  status public.mcp_connection_status not null default 'draft',
  timeout_ms integer not null default 15000 check (timeout_ms between 1000 and 60000),
  rate_limit_per_minute integer not null default 60 check (rate_limit_per_minute between 1 and 600),
  protocol_version text,
  server_name text,
  server_version text,
  capabilities jsonb not null default '{}',
  instructions text,
  health_status public.mcp_health_status not null default 'unknown',
  last_checked_at timestamptz,
  last_latency_ms integer,
  last_error text,
  last_discovered_at timestamptz,
  tool_count integer not null default 0,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, project_id, environment_id, id),
  unique (environment_id, namespace),
  foreign key (organisation_id, project_id, environment_id)
    references public.project_environments (organisation_id, project_id, id) on delete cascade,
  -- The credential must belong to the same environment as the connection.
  foreign key (organisation_id, project_id, environment_id, credential_id)
    references public.credential_references (organisation_id, project_id, environment_id, id)
    on delete set null (credential_id)
);
create index mcp_connections_org_idx on public.mcp_connections (organisation_id, name);

-- ───────────────────────────── Tool registry (ZION-031/032/033) ─────────────────────────────
create table public.mcp_tools (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  environment_id uuid not null,
  connection_id uuid not null,
  name text not null check (char_length(name) between 1 and 256),
  namespaced_name text not null check (namespaced_name ~ '^[a-z0-9_]{1,64}$'),
  title text,
  description text,
  input_schema jsonb not null default '{"type":"object"}',
  output_schema jsonb,
  annotations jsonb,
  schema_hash text not null,
  version integer not null default 1,
  risk_level public.mcp_risk_level not null,
  operation_type public.mcp_operation_type not null,
  approval_required boolean not null default false,
  policy_mode public.mcp_policy_mode not null default 'default',
  review_status public.mcp_review_status not null default 'pending_review',
  enabled boolean not null default false,
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  last_discovered_at timestamptz not null default now(),
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  unique (connection_id, name),
  unique (environment_id, namespaced_name),
  -- Only reviewed tools can be enabled.
  check (not enabled or review_status = 'approved'),
  foreign key (organisation_id, project_id, environment_id, connection_id)
    references public.mcp_connections (organisation_id, project_id, environment_id, id) on delete cascade
);

-- Historical schemas: one row per discovered version, append-only.
create table public.mcp_tool_versions (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  environment_id uuid not null,
  tool_id uuid not null,
  version integer not null,
  schema_hash text not null,
  description text,
  input_schema jsonb not null,
  output_schema jsonb,
  annotations jsonb,
  discovered_at timestamptz not null default now(),
  unique (tool_id, version),
  foreign key (organisation_id, tool_id) references public.mcp_tools (organisation_id, id) on delete cascade
);

-- ───────────────────────────── Executions (ZION-035) ─────────────────────────────
create table public.mcp_executions (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  environment_id uuid not null,
  connection_id uuid not null,
  tool_id uuid not null,
  tool_name text not null,
  tool_version integer not null,
  requested_by uuid references auth.users (id) on delete set null,
  channel public.mcp_channel not null,
  client_registration_id uuid,
  status public.mcp_execution_status not null,
  decision text not null check (decision in ('allow', 'approval', 'deny')),
  decision_code text not null,
  decision_reason text not null,
  policy_version integer not null,
  arguments jsonb not null default '{}', -- redacted copy; exact arguments live on the approval
  arguments_hash text not null,
  result jsonb,
  is_error boolean,
  error_code text,
  error_message text,
  request_id text,
  started_at timestamptz,
  finished_at timestamptz,
  duration_ms integer,
  created_at timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, project_id, environment_id, connection_id)
    references public.mcp_connections (organisation_id, project_id, environment_id, id) on delete cascade,
  foreign key (organisation_id, tool_id) references public.mcp_tools (organisation_id, id) on delete cascade
);
create index mcp_executions_connection_idx on public.mcp_executions (connection_id, created_at desc);
create index mcp_executions_org_idx on public.mcp_executions (organisation_id, created_at desc, id desc);

-- ───────────────────────────── Approvals (ZION-038) ─────────────────────────────
create table public.approval_requests (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  environment_id uuid not null,
  connection_id uuid not null,
  tool_id uuid not null,
  execution_id uuid not null unique,
  requested_by uuid references auth.users (id) on delete set null,
  channel public.mcp_channel not null,
  client_registration_id uuid,
  action_type text not null default 'mcp.tool_call',
  action_summary text not null check (char_length(action_summary) <= 500),
  risk_level public.mcp_risk_level not null,
  operation_type public.mcp_operation_type not null,
  arguments jsonb not null,
  arguments_hash text not null,
  tool_version integer not null,
  schema_hash text not null,
  policy_version integer not null,
  policy_code text not null,
  policy_reason text not null,
  status public.approval_status not null default 'pending',
  expires_at timestamptz not null,
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  rejection_reason text check (char_length(rejection_reason) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, project_id, environment_id)
    references public.project_environments (organisation_id, project_id, id) on delete cascade,
  foreign key (organisation_id, tool_id) references public.mcp_tools (organisation_id, id) on delete cascade,
  foreign key (organisation_id, execution_id)
    references public.mcp_executions (organisation_id, id) on delete cascade
);
create index approval_requests_org_idx on public.approval_requests (organisation_id, status, created_at desc);

-- ───────────────────────────── Health (ZION-039) ─────────────────────────────
create table public.mcp_health_checks (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  environment_id uuid not null,
  connection_id uuid not null,
  status public.mcp_health_status not null check (status <> 'unknown'),
  latency_ms integer,
  protocol_version text,
  error text,
  source text not null check (source in ('manual', 'monitor')),
  checked_by uuid references auth.users (id) on delete set null,
  checked_at timestamptz not null default now(),
  foreign key (organisation_id, project_id, environment_id, connection_id)
    references public.mcp_connections (organisation_id, project_id, environment_id, id) on delete cascade
);
create index mcp_health_checks_connection_idx on public.mcp_health_checks (connection_id, checked_at desc);

-- ───────────────────────────── External MCP clients (ZION-037) ─────────────────────────────
-- One row per issued gateway token; the row id is the token's `jti`. Tokens themselves are never
-- stored. Revocation and expiry are checked on every gateway request.
create table public.external_client_registrations (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  environment_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  scopes text[] not null
    check (cardinality(scopes) > 0 and scopes <@ array['tools:list', 'tools:read', 'actions:propose']),
  expires_at timestamptz not null,
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, project_id, environment_id)
    references public.project_environments (organisation_id, project_id, id) on delete cascade,
  foreign key (organisation_id, user_id)
    references public.organisation_members (organisation_id, user_id) on delete cascade
);
create index external_client_registrations_user_idx
  on public.external_client_registrations (user_id, created_at desc);

-- ───────────────────────────── Access helpers ─────────────────────────────
-- Mirrors the `mcp.configure` grant in @zion/auth: owners/admins everywhere they can see,
-- managers and developers only on projects they are assigned to.
create function private.can_configure_mcp(org uuid, project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_org_admin(org)
    or (
      private.has_org_role(org, '{manager,developer}')
      and exists (select 1 from public.project_members pm where pm.project_id = project and pm.user_id = auth.uid())
    )
$$;

-- Approvers in Phase 2: owner, admin, manager (approval policies are Phase 6).
create function private.can_approve(org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_org_role(org, '{owner,admin,manager}')
$$;

-- Stores ciphertext produced by the API. Plaintext never reaches the database.
create function private.store_credential_secret(p_credential uuid, p_ciphertext text, p_key_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c public.credential_references;
begin
  select * into c from public.credential_references where id = p_credential;
  if c.id is null
     or not private.can_configure_mcp(c.organisation_id, c.project_id)
     or not private.can_access_environment(c.environment_id) then
    raise exception 'credential not found' using errcode = '42501';
  end if;
  update private.credential_secrets set ciphertext = p_ciphertext, updated_at = now()
  where credential_id = p_credential;
  if found then
    update public.credential_references set key_id = p_key_id, rotated_at = now() where id = p_credential;
  else
    insert into private.credential_secrets (credential_id, ciphertext) values (p_credential, p_ciphertext);
    update public.credential_references set key_id = p_key_id where id = p_credential;
  end if;
end;
$$;

-- Ciphertext for a connection's credential, for callers who can use tools in its environment.
-- Decryption needs the server-side vault key, so this never exposes a usable secret by itself.
create function private.connection_secret(p_connection uuid)
returns table (credential_id uuid, organisation_id uuid, kind public.mcp_auth_type, header_name text, ciphertext text)
language sql stable security definer set search_path = '' as $$
  select r.id, r.organisation_id, r.kind, r.header_name, s.ciphertext
  from public.mcp_connections c
  join public.credential_references r on r.id = c.credential_id and r.organisation_id = c.organisation_id
  join private.credential_secrets s on s.credential_id = r.id
  where c.id = p_connection
    and private.can_access_environment(c.environment_id)
    and private.has_org_role(c.organisation_id, '{owner,admin,manager,developer,support}')
$$;

-- Upstream calls made through a connection in the last p_seconds (per-connection rate limit).
-- Counts every caller's calls, which RLS alone would hide.
create function private.connection_recent_calls(p_connection uuid, p_seconds integer)
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.mcp_executions e
  where e.connection_id = p_connection
    and e.status in ('running', 'succeeded', 'failed')
    and e.created_at > now() - make_interval(secs => p_seconds)
    and private.can_access_environment(e.environment_id)
$$;

-- Whether a gateway token is still usable (approvers recheck it before executing a request that
-- arrived through that token; RLS would otherwise hide other users' tokens from managers).
create function private.registration_active(p_registration uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.external_client_registrations r
    where r.id = p_registration and r.revoked_at is null and r.expires_at > now()
      and private.is_org_member(r.organisation_id)
  )
$$;

grant execute on function
  private.can_configure_mcp(uuid, uuid), private.can_approve(uuid),
  private.store_credential_secret(uuid, text, text), private.connection_secret(uuid),
  private.connection_recent_calls(uuid, integer), private.registration_active(uuid)
to authenticated, service_role;

-- ───────────────────────────── Guards ─────────────────────────────
-- Raises when a column outside `allowed` changed.
create function private.assert_only_changed(old_row jsonb, new_row jsonb, allowed text[])
returns void language plpgsql immutable set search_path = '' as $$
begin
  if (old_row - allowed) is distinct from (new_row - allowed) then
    raise exception 'this change is not allowed' using errcode = '42501';
  end if;
end;
$$;

create function private.guard_connection_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (new.organisation_id, new.project_id, new.environment_id, new.namespace)
     is distinct from (old.organisation_id, old.project_id, old.environment_id, old.namespace) then
    raise exception 'connection scope and namespace cannot be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger guard_connection_change before update on public.mcp_connections
  for each row execute function private.guard_connection_change();

create function private.guard_tool_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (new.organisation_id, new.project_id, new.environment_id, new.connection_id, new.name)
     is distinct from (old.organisation_id, old.project_id, old.environment_id, old.connection_id, old.name) then
    raise exception 'tool identity cannot be changed' using errcode = '42501';
  end if;
  if new.review_status is distinct from old.review_status and new.review_status in ('approved', 'rejected') then
    new.reviewed_by := auth.uid();
    new.reviewed_at := now();
  end if;
  return new;
end;
$$;
create trigger guard_tool_change before update on public.mcp_tools
  for each row execute function private.guard_tool_change();

-- Executions are history: only the outcome columns move, and only forward.
create function private.guard_execution_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_only_changed(to_jsonb(old), to_jsonb(new),
    array['status', 'result', 'is_error', 'error_code', 'error_message', 'started_at', 'finished_at', 'duration_ms']);
  if new.status is distinct from old.status and not (
       (old.status = 'awaiting_approval' and new.status in ('running', 'cancelled'))
    or (old.status = 'running' and new.status in ('succeeded', 'failed'))
  ) then
    raise exception 'invalid execution transition % → %', old.status, new.status using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger guard_execution_change before update on public.mcp_executions
  for each row execute function private.guard_execution_change();

-- Approvals: exact arguments and bindings are immutable; status moves forward only; deciders must
-- be approvers; in production nobody approves their own request; expired requests cannot be approved.
create function private.guard_approval_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  env_kind public.environment_kind;
begin
  perform private.assert_only_changed(to_jsonb(old), to_jsonb(new),
    array['status', 'decided_by', 'decided_at', 'rejection_reason', 'updated_at']);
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
create trigger guard_approval_change before update on public.approval_requests
  for each row execute function private.guard_approval_change();

create function private.guard_registration_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_only_changed(to_jsonb(old), to_jsonb(new), array['revoked_at', 'revoked_by', 'last_used_at']);
  if old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at then
    raise exception 'a revoked token cannot be restored' using errcode = '42501';
  end if;
  if new.revoked_at is not null and old.revoked_at is null then
    new.revoked_by := auth.uid();
  end if;
  return new;
end;
$$;
create trigger guard_registration_change before update on public.external_client_registrations
  for each row execute function private.guard_registration_change();

create trigger append_only before update on public.mcp_tool_versions
  for each row execute function private.prevent_mutation();
create trigger append_only before update on public.mcp_health_checks
  for each row execute function private.prevent_mutation();

-- updated_at
create trigger set_updated_at before update on public.credential_references
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.mcp_connections
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.mcp_tools
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.approval_requests
  for each row execute function private.set_updated_at();

-- Audit trail. Updates are audited only when configuration, review, policy or decisions change,
-- so health checks and rediscovery timestamps do not flood the log. Executions are their own log.
create trigger audit after insert or delete on public.credential_references
  for each row execute function private.audit_change();
create trigger audit_update after update on public.credential_references
  for each row when (old.name is distinct from new.name or old.rotated_at is distinct from new.rotated_at
    or old.header_name is distinct from new.header_name)
  execute function private.audit_change();

create trigger audit after insert or delete on public.mcp_connections
  for each row execute function private.audit_change();
create trigger audit_update after update on public.mcp_connections
  for each row when ((old.name, old.description, old.url, old.auth_type, old.credential_id, old.status,
    old.timeout_ms, old.rate_limit_per_minute) is distinct from (new.name, new.description, new.url,
    new.auth_type, new.credential_id, new.status, new.timeout_ms, new.rate_limit_per_minute))
  execute function private.audit_change();

create trigger audit after insert or delete on public.mcp_tools
  for each row execute function private.audit_change();
create trigger audit_update after update on public.mcp_tools
  for each row when ((old.review_status, old.enabled, old.risk_level, old.operation_type,
    old.approval_required, old.policy_mode, old.schema_hash) is distinct from (new.review_status,
    new.enabled, new.risk_level, new.operation_type, new.approval_required, new.policy_mode, new.schema_hash))
  execute function private.audit_change();

create trigger audit after insert or update on public.approval_requests
  for each row execute function private.audit_change();

create trigger audit after insert or delete on public.external_client_registrations
  for each row execute function private.audit_change();
create trigger audit_update after update on public.external_client_registrations
  for each row when (old.revoked_at is distinct from new.revoked_at)
  execute function private.audit_change();

-- ───────────────────────────── Privileges and RLS ─────────────────────────────
grant select, insert, update, delete on public.credential_references to authenticated, service_role;
grant select, insert, update on public.mcp_connections, public.mcp_tools, public.mcp_executions,
  public.approval_requests, public.external_client_registrations to authenticated, service_role;
grant select, insert on public.mcp_tool_versions, public.mcp_health_checks to authenticated, service_role;

alter table public.credential_references enable row level security;
alter table public.mcp_connections enable row level security;
alter table public.mcp_tools enable row level security;
alter table public.mcp_tool_versions enable row level security;
alter table public.mcp_executions enable row level security;
alter table public.approval_requests enable row level security;
alter table public.mcp_health_checks enable row level security;
alter table public.external_client_registrations enable row level security;

-- Configuration tables: visible to everyone who can see the environment; changed by configurers.
create policy credential_references_select on public.credential_references for select to authenticated
  using (private.can_access_environment(environment_id));
create policy credential_references_write on public.credential_references for all to authenticated
  using (private.can_configure_mcp(organisation_id, project_id) and private.can_access_environment(environment_id))
  with check (private.can_configure_mcp(organisation_id, project_id) and private.can_access_environment(environment_id));

create policy mcp_connections_select on public.mcp_connections for select to authenticated
  using (private.can_access_environment(environment_id));
create policy mcp_connections_insert on public.mcp_connections for insert to authenticated
  with check (private.can_configure_mcp(organisation_id, project_id) and private.can_access_environment(environment_id));
create policy mcp_connections_update on public.mcp_connections for update to authenticated
  using (private.can_configure_mcp(organisation_id, project_id) and private.can_access_environment(environment_id))
  with check (private.can_configure_mcp(organisation_id, project_id) and private.can_access_environment(environment_id));

create policy mcp_tools_select on public.mcp_tools for select to authenticated
  using (private.can_access_environment(environment_id));
create policy mcp_tools_insert on public.mcp_tools for insert to authenticated
  with check (private.can_configure_mcp(organisation_id, project_id) and private.can_access_environment(environment_id));
create policy mcp_tools_update on public.mcp_tools for update to authenticated
  using (private.can_configure_mcp(organisation_id, project_id) and private.can_access_environment(environment_id))
  with check (private.can_configure_mcp(organisation_id, project_id) and private.can_access_environment(environment_id));

create policy mcp_tool_versions_select on public.mcp_tool_versions for select to authenticated
  using (private.can_access_environment(environment_id));
create policy mcp_tool_versions_insert on public.mcp_tool_versions for insert to authenticated
  with check (private.can_configure_mcp(organisation_id, project_id) and private.can_access_environment(environment_id));

create policy mcp_health_checks_select on public.mcp_health_checks for select to authenticated
  using (private.can_access_environment(environment_id));
create policy mcp_health_checks_insert on public.mcp_health_checks for insert to authenticated
  with check (private.can_configure_mcp(organisation_id, project_id) and private.can_access_environment(environment_id));

-- Executions and approvals: requested as yourself; outcomes recorded by the requester or an approver.
create policy mcp_executions_select on public.mcp_executions for select to authenticated
  using (private.can_access_environment(environment_id));
create policy mcp_executions_insert on public.mcp_executions for insert to authenticated
  with check (requested_by = auth.uid() and private.can_access_environment(environment_id));
create policy mcp_executions_update on public.mcp_executions for update to authenticated
  using (private.can_access_environment(environment_id)
    and (requested_by = auth.uid() or private.can_approve(organisation_id)))
  with check (private.can_access_environment(environment_id));

create policy approval_requests_select on public.approval_requests for select to authenticated
  using (private.can_access_environment(environment_id));
create policy approval_requests_insert on public.approval_requests for insert to authenticated
  with check (requested_by = auth.uid() and status = 'pending' and private.can_access_environment(environment_id));
create policy approval_requests_update on public.approval_requests for update to authenticated
  using (private.can_access_environment(environment_id)
    and (requested_by = auth.uid() or private.can_approve(organisation_id)))
  with check (private.can_access_environment(environment_id));

-- Tokens: you see and issue your own; admins see and revoke everyone's in their organisation.
create policy external_client_registrations_select on public.external_client_registrations for select to authenticated
  using (private.is_org_member(organisation_id) and (user_id = auth.uid() or private.is_org_admin(organisation_id)));
create policy external_client_registrations_insert on public.external_client_registrations for insert to authenticated
  with check (user_id = auth.uid() and revoked_at is null and private.can_access_environment(environment_id));
create policy external_client_registrations_update on public.external_client_registrations for update to authenticated
  using (user_id = auth.uid() or private.is_org_admin(organisation_id))
  with check (user_id = auth.uid() or private.is_org_admin(organisation_id));
