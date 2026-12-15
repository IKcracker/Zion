-- Phase 3 — AI workspace (ZION-041 … ZION-055).
-- Organisation AI providers with encrypted keys, a per-organisation model catalogue with pricing,
-- project-scoped conversations, messages, attachments, tool calls (executed through the Phase 2
-- policy engine), append-only usage records and monthly cost limits.

-- ───────────────────────────── Types ─────────────────────────────

create type public.ai_provider_kind as enum ('anthropic', 'openai', 'simulated');
create type public.ai_provider_status as enum ('draft', 'active', 'disabled');
create type public.ai_message_role as enum ('user', 'assistant');
create type public.ai_message_status as enum ('streaming', 'completed', 'failed', 'cancelled');
create type public.ai_tool_call_status as enum
  ('denied', 'awaiting_approval', 'succeeded', 'failed', 'invalid', 'skipped');
create type public.ai_conversation_visibility as enum ('private', 'project');

-- AI tool calls are recorded as MCP executions on their own channel.
alter type public.mcp_channel add value if not exists 'ai';

-- ───────────────────────────── Providers and models ─────────────────────────────

create table public.ai_providers (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  kind public.ai_provider_kind not null,
  name text not null check (char_length(name) between 1 and 80),
  status public.ai_provider_status not null default 'draft',
  has_credential boolean not null default false,
  key_hint text not null default '' check (char_length(key_hint) <= 12),
  key_id text not null default '',
  available_models text[] not null default '{}',
  last_validated_at timestamptz,
  last_error text check (char_length(last_error) <= 500),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, name)
);

-- AES-256-GCM envelopes produced by the API (bound to organisation + provider). No client grants.
create table private.ai_provider_secrets (
  provider_id uuid primary key references public.ai_providers (id) on delete cascade,
  ciphertext text not null,
  updated_at timestamptz not null default now()
);
alter table private.ai_provider_secrets enable row level security;
revoke all on private.ai_provider_secrets from public, anon, authenticated;
grant select, insert, update, delete on private.ai_provider_secrets to service_role;

-- Prices are USD per million tokens and are estimates: admins may edit them to match contracts.
create table public.ai_models (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  provider_id uuid not null,
  model_id text not null check (model_id ~ '^[A-Za-z0-9._:-]{1,100}$'),
  display_name text not null check (char_length(display_name) between 1 and 100),
  context_window integer not null check (context_window between 1024 and 10000000),
  max_output_tokens integer not null check (max_output_tokens between 256 and 256000),
  supports_tools boolean not null default true,
  input_price numeric(12, 6) not null check (input_price >= 0),
  output_price numeric(12, 6) not null check (output_price >= 0),
  cache_read_price numeric(12, 6) check (cache_read_price >= 0),
  cache_write_price numeric(12, 6) check (cache_write_price >= 0),
  enabled boolean not null default false,
  is_default boolean not null default false check (not is_default or enabled),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  unique (provider_id, model_id),
  foreign key (organisation_id, provider_id)
    references public.ai_providers (organisation_id, id) on delete cascade
);
create unique index ai_models_one_default on public.ai_models (organisation_id) where is_default;

-- Organisation-wide instructions for every conversation, and a project-level default model
-- (the organisation default lives on ai_models.is_default).
alter table public.organisations add column ai_instructions text not null default ''
  check (char_length(ai_instructions) <= 20000);
alter table public.projects add column default_ai_model_id uuid;
alter table public.projects add constraint projects_default_ai_model_fk
  foreign key (organisation_id, default_ai_model_id)
  references public.ai_models (organisation_id, id) on delete set null (default_ai_model_id);

-- ───────────────────────────── Conversations ─────────────────────────────

create table public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  project_id uuid not null,
  -- Tools come from MCP connections in this environment; null means no tools.
  environment_id uuid,
  model_id uuid not null,
  title text not null default 'New conversation' check (char_length(title) between 1 and 200),
  visibility public.ai_conversation_visibility not null default 'private',
  tools_enabled boolean not null default true,
  created_by uuid not null references auth.users (id) on delete cascade,
  archived_at timestamptz,
  last_message_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, project_id) references public.projects (organisation_id, id) on delete cascade,
  foreign key (organisation_id, project_id, environment_id)
    references public.project_environments (organisation_id, project_id, id) on delete set null (environment_id),
  foreign key (organisation_id, model_id) references public.ai_models (organisation_id, id)
);
create index ai_conversations_project_idx on public.ai_conversations (project_id, last_message_at desc);
create index ai_conversations_owner_idx on public.ai_conversations (created_by, last_message_at desc);

create table public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  -- Insertion order (several messages share one transaction timestamp).
  seq bigint generated always as identity,
  organisation_id uuid not null,
  conversation_id uuid not null,
  role public.ai_message_role not null,
  content text not null default '' check (char_length(content) <= 200000),
  -- Provider-neutral transcript of the turn: text, tool calls and (untrusted) tool results.
  parts jsonb not null default '[]'::jsonb,
  -- Provider-native messages appended in this turn, replayed verbatim to the same provider so
  -- signed reasoning blocks stay valid. Never shown to users.
  native text,
  provider_kind public.ai_provider_kind,
  model_id uuid,
  model_name text,
  status public.ai_message_status not null default 'completed',
  stop_reason text,
  error_code text,
  error_message text check (char_length(error_message) <= 1000),
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cost_usd numeric(14, 6) not null default 0,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (organisation_id, id),
  foreign key (organisation_id, conversation_id)
    references public.ai_conversations (organisation_id, id) on delete cascade,
  foreign key (organisation_id, model_id) references public.ai_models (organisation_id, id) on delete set null (model_id),
  check (role = 'assistant' or status = 'completed')
);
create index ai_messages_conversation_idx on public.ai_messages (conversation_id, seq);
-- One turn at a time per conversation.
create unique index ai_messages_one_streaming on public.ai_messages (conversation_id) where status = 'streaming';

-- Text attachments only (images, PDFs and office files arrive with the knowledge engine).
create table public.ai_message_attachments (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  message_id uuid not null,
  file_name text not null check (char_length(file_name) between 1 and 200),
  media_type text not null check (char_length(media_type) <= 100),
  size_bytes integer not null check (size_bytes between 0 and 204800),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  content text not null,
  created_at timestamptz not null default now(),
  foreign key (organisation_id, message_id) references public.ai_messages (organisation_id, id) on delete cascade
);
create index ai_message_attachments_message_idx on public.ai_message_attachments (message_id);

create table public.ai_tool_calls (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  conversation_id uuid not null,
  message_id uuid not null,
  provider_call_id text not null check (char_length(provider_call_id) <= 200),
  tool_name text not null check (char_length(tool_name) <= 200),
  tool_id uuid,
  execution_id uuid,
  approval_id uuid,
  status public.ai_tool_call_status not null,
  decision_code text,
  summary text not null default '' check (char_length(summary) <= 2000),
  arguments jsonb,
  duration_ms integer,
  created_at timestamptz not null default now(),
  foreign key (organisation_id, message_id) references public.ai_messages (organisation_id, id) on delete cascade,
  foreign key (organisation_id, conversation_id)
    references public.ai_conversations (organisation_id, id) on delete cascade,
  foreign key (organisation_id, tool_id) references public.mcp_tools (organisation_id, id) on delete set null (tool_id),
  foreign key (organisation_id, execution_id)
    references public.mcp_executions (organisation_id, id) on delete set null (execution_id),
  foreign key (organisation_id, approval_id)
    references public.approval_requests (organisation_id, id) on delete set null (approval_id)
);
create index ai_tool_calls_message_idx on public.ai_tool_calls (message_id, created_at);

-- ───────────────────────────── Usage and limits ─────────────────────────────

-- One row per provider call. Append-only; conversation/message ids are plain references so the
-- cost history survives conversation deletion.
create table public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  project_id uuid not null,
  conversation_id uuid,
  message_id uuid,
  user_id uuid references auth.users (id) on delete set null,
  provider_kind public.ai_provider_kind not null,
  model_name text not null check (char_length(model_name) <= 100),
  input_tokens integer not null check (input_tokens >= 0),
  output_tokens integer not null check (output_tokens >= 0),
  cache_read_tokens integer not null default 0 check (cache_read_tokens >= 0),
  cache_write_tokens integer not null default 0 check (cache_write_tokens >= 0),
  cost_usd numeric(14, 6) not null check (cost_usd >= 0),
  created_at timestamptz not null default now(),
  foreign key (organisation_id, project_id) references public.projects (organisation_id, id) on delete cascade
);
create index ai_usage_org_time_idx on public.ai_usage (organisation_id, created_at);
create index ai_usage_project_time_idx on public.ai_usage (project_id, created_at);
create trigger append_only before update on public.ai_usage
  for each row execute function private.prevent_mutation();

-- Monthly cost limits: project_id null = whole organisation.
create table public.usage_limits (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  project_id uuid,
  monthly_cost_usd numeric(12, 2) not null check (monthly_cost_usd > 0),
  warn_percent integer not null default 80 check (warn_percent between 1 and 100),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique nulls not distinct (organisation_id, project_id),
  foreign key (organisation_id, project_id) references public.projects (organisation_id, id) on delete cascade
);

-- ───────────────────────────── Helpers ─────────────────────────────

-- Mirrors `ai.chat` in @zion/auth: viewers cannot run models (it spends money).
create function private.can_use_ai(org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_org_role(org, '{owner,admin,manager,developer,support}')
$$;

-- Conversations are private to their creator unless shared with the project. Either way the
-- viewer must still reach the project and, when set, the tool environment.
create function private.conversation_row_visible(owner uuid, vis public.ai_conversation_visibility,
  project uuid, environment uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can_access_project(project)
    and (environment is null or private.can_access_environment(environment))
    and (owner = auth.uid() or vis = 'project')
$$;

create function private.conversation_visible(conv uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select private.conversation_row_visible(c.created_by, c.visibility, c.project_id, c.environment_id)
    from public.ai_conversations c where c.id = conv), false)
$$;

create function private.owns_conversation(conv uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.ai_conversations c
    where c.id = conv and c.created_by = auth.uid() and private.can_access_project(c.project_id)
      and (c.environment_id is null or private.can_access_environment(c.environment_id))
      and private.can_use_ai(c.organisation_id)
  )
$$;

-- Stores ciphertext produced by the API. Plaintext never reaches the database.
create function private.store_ai_provider_secret(p_provider uuid, p_ciphertext text, p_key_id text, p_hint text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  p public.ai_providers;
begin
  select * into p from public.ai_providers where id = p_provider;
  if p.id is null or not private.is_org_admin(p.organisation_id) then
    raise exception 'provider not found' using errcode = '42501';
  end if;
  insert into private.ai_provider_secrets (provider_id, ciphertext) values (p_provider, p_ciphertext)
  on conflict (provider_id) do update set ciphertext = excluded.ciphertext, updated_at = now();
  -- A new key must be validated again before the provider is used.
  update public.ai_providers
  set has_credential = true, key_id = p_key_id, key_hint = left(p_hint, 12), status = 'draft',
      available_models = '{}', last_validated_at = null, last_error = null
  where id = p_provider;
end;
$$;

-- Ciphertext for a provider: admins (to validate) and AI users once the provider is active.
-- Decryption needs the server-side vault key, so this never exposes a usable secret by itself.
create function private.ai_provider_secret(p_provider uuid)
returns table (organisation_id uuid, kind public.ai_provider_kind, ciphertext text)
language sql stable security definer set search_path = '' as $$
  select p.organisation_id, p.kind, s.ciphertext
  from public.ai_providers p
  join private.ai_provider_secrets s on s.provider_id = p.id
  where p.id = p_provider
    and (private.is_org_admin(p.organisation_id)
      or (p.status = 'active' and private.can_use_ai(p.organisation_id)))
$$;

-- Month-to-date spend for budget checks. Counts every member's usage (RLS alone would hide
-- other people's rows), but only for callers who can use AI in that project.
create function private.ai_month_spend(p_project uuid)
returns table (organisation_spend numeric, project_spend numeric)
language sql stable security definer set search_path = '' as $$
  with p as (
    select pr.organisation_id, pr.id from public.projects pr
    where pr.id = p_project and private.can_access_project(pr.id) and private.can_use_ai(pr.organisation_id)
  ), month as (select date_trunc('month', now()) as since)
  select
    coalesce((select sum(u.cost_usd) from public.ai_usage u, p, month
      where u.organisation_id = p.organisation_id and u.created_at >= month.since), 0),
    coalesce((select sum(u.cost_usd) from public.ai_usage u, p, month
      where u.project_id = p.id and u.created_at >= month.since), 0)
  from p
$$;

-- Month-to-date spend for usage meters: organisation total and per visible project.
create function private.ai_org_month_spend(org uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(u.cost_usd), 0) from public.ai_usage u
  where u.organisation_id = org and u.created_at >= date_trunc('month', now())
    and private.is_org_member(org)
$$;

create function private.ai_month_spend_by_project(org uuid)
returns table (project_id uuid, spend numeric)
language sql stable security definer set search_path = '' as $$
  select u.project_id, sum(u.cost_usd) from public.ai_usage u
  where u.organisation_id = org and u.created_at >= date_trunc('month', now())
    and private.is_org_member(org) and private.can_access_project(u.project_id)
  group by u.project_id
$$;

grant execute on function private.can_use_ai(uuid), private.ai_org_month_spend(uuid),
  private.ai_month_spend_by_project(uuid), private.conversation_row_visible(uuid, public.ai_conversation_visibility, uuid, uuid),
  private.conversation_visible(uuid), private.owns_conversation(uuid),
  private.store_ai_provider_secret(uuid, text, text, text), private.ai_provider_secret(uuid),
  private.ai_month_spend(uuid) to authenticated, service_role;

-- ───────────────────────────── Guards ─────────────────────────────

-- Conversation scope is fixed at creation; the tool environment must belong to the project.
create function private.guard_ai_conversation()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.organisation_id, new.project_id, new.created_by)
     is distinct from (old.organisation_id, old.project_id, old.created_by) then
    raise exception 'conversation scope and owner cannot change' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' or new.model_id is distinct from old.model_id then
    if not exists (select 1 from public.ai_models m
                   where m.id = new.model_id and m.organisation_id = new.organisation_id and m.enabled) then
      raise exception 'model is not enabled' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
create trigger guard before insert or update on public.ai_conversations
  for each row execute function private.guard_ai_conversation();

-- Messages are history: once finished they never change; a streaming turn may only finish.
create function private.guard_ai_message()
returns trigger language plpgsql set search_path = '' as $$
begin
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
create trigger guard before update on public.ai_messages
  for each row execute function private.guard_ai_message();

create trigger append_only before update on public.ai_message_attachments
  for each row execute function private.prevent_mutation();
create trigger append_only before update on public.ai_tool_calls
  for each row execute function private.prevent_mutation();

create trigger set_updated_at before update on public.ai_providers
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.ai_models
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.ai_conversations
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.usage_limits
  for each row execute function private.set_updated_at();

-- Configuration changes are audited; conversation content is not copied into the audit log.
create trigger audit after insert or delete on public.ai_providers
  for each row execute function private.audit_change();
create trigger audit_update after update on public.ai_providers
  for each row when ((old.name, old.status, old.key_id, old.has_credential)
    is distinct from (new.name, new.status, new.key_id, new.has_credential))
  execute function private.audit_change();
create trigger audit after insert or update or delete on public.ai_models
  for each row execute function private.audit_change();
create trigger audit after insert or update or delete on public.usage_limits
  for each row execute function private.audit_change();

-- ───────────────────────────── Privileges and RLS ─────────────────────────────

grant select, insert, update, delete on public.ai_providers, public.ai_models, public.usage_limits,
  public.ai_conversations to authenticated, service_role;
grant select, insert, update on public.ai_messages to authenticated, service_role;
grant select, insert on public.ai_message_attachments, public.ai_tool_calls, public.ai_usage
  to authenticated, service_role;

alter table public.ai_providers enable row level security;
alter table public.ai_models enable row level security;
alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;
alter table public.ai_message_attachments enable row level security;
alter table public.ai_tool_calls enable row level security;
alter table public.ai_usage enable row level security;
alter table public.usage_limits enable row level security;

-- Providers and models: every member sees them (no secrets here); admins change them.
create policy ai_providers_select on public.ai_providers for select to authenticated
  using (private.is_org_member(organisation_id));
create policy ai_providers_write on public.ai_providers for all to authenticated
  using (private.is_org_admin(organisation_id)) with check (private.is_org_admin(organisation_id));

create policy ai_models_select on public.ai_models for select to authenticated
  using (private.is_org_member(organisation_id));
create policy ai_models_write on public.ai_models for all to authenticated
  using (private.is_org_admin(organisation_id)) with check (private.is_org_admin(organisation_id));

create policy usage_limits_select on public.usage_limits for select to authenticated
  using (private.is_org_member(organisation_id)
    and (project_id is null or private.can_access_project(project_id)));
create policy usage_limits_write on public.usage_limits for all to authenticated
  using (private.is_org_admin(organisation_id)) with check (private.is_org_admin(organisation_id));

-- Conversations: the creator writes; sharing with the project grants read access only.
create policy ai_conversations_select on public.ai_conversations for select to authenticated
  using (private.conversation_row_visible(created_by, visibility, project_id, environment_id));
create policy ai_conversations_insert on public.ai_conversations for insert to authenticated
  with check (created_by = auth.uid() and private.can_use_ai(organisation_id)
    and private.conversation_row_visible(created_by, visibility, project_id, environment_id));
create policy ai_conversations_update on public.ai_conversations for update to authenticated
  using (created_by = auth.uid() and private.conversation_row_visible(created_by, visibility, project_id, environment_id))
  with check (created_by = auth.uid() and private.conversation_row_visible(created_by, visibility, project_id, environment_id));
create policy ai_conversations_delete on public.ai_conversations for delete to authenticated
  using (created_by = auth.uid() and private.can_access_project(project_id));

create policy ai_messages_select on public.ai_messages for select to authenticated
  using (private.conversation_visible(conversation_id));
create policy ai_messages_insert on public.ai_messages for insert to authenticated
  with check (private.owns_conversation(conversation_id) and created_by = auth.uid());
create policy ai_messages_update on public.ai_messages for update to authenticated
  using (private.owns_conversation(conversation_id)) with check (private.owns_conversation(conversation_id));

create policy ai_message_attachments_select on public.ai_message_attachments for select to authenticated
  using (exists (select 1 from public.ai_messages m where m.id = message_id
    and private.conversation_visible(m.conversation_id)));
create policy ai_message_attachments_insert on public.ai_message_attachments for insert to authenticated
  with check (exists (select 1 from public.ai_messages m where m.id = message_id
    and m.organisation_id = ai_message_attachments.organisation_id
    and private.owns_conversation(m.conversation_id)));

create policy ai_tool_calls_select on public.ai_tool_calls for select to authenticated
  using (private.conversation_visible(conversation_id));
create policy ai_tool_calls_insert on public.ai_tool_calls for insert to authenticated
  with check (private.owns_conversation(conversation_id));

-- Usage: you see your own; owners/admins see the organisation's; managers see their projects'.
create policy ai_usage_select on public.ai_usage for select to authenticated
  using (user_id = auth.uid() or private.is_org_admin(organisation_id)
    or (private.has_org_role(organisation_id, '{manager}') and private.can_access_project(project_id)));
create policy ai_usage_insert on public.ai_usage for insert to authenticated
  with check (user_id = auth.uid() and private.can_use_ai(organisation_id)
    and private.can_access_project(project_id));
