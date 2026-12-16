-- Phase 5 — Support and debugging (ZION-069 … ZION-084).
-- Tickets (manual and from integrations), verified webhook deliveries, investigations with evidence,
-- findings, proposed code changes and tests, customer reply drafts with four-eyes approval, and
-- resolution articles. Investigation output, AI classification and delivery state are written only
-- by the worker's privileged connection; people work through RLS.

-- ───────────────────────────── Types ─────────────────────────────

create type public.integration_kind as enum ('webhook', 'zoho_desk', 'github');
create type public.integration_status as enum ('draft', 'active', 'disabled');
create type public.ticket_source as enum ('manual', 'webhook', 'zoho_desk', 'github');
create type public.ticket_status as enum
  ('open', 'investigating', 'awaiting_review', 'awaiting_customer', 'in_progress', 'resolved', 'closed');
create type public.ticket_priority as enum ('low', 'medium', 'high', 'urgent');
create type public.ticket_category as enum
  ('uncategorised', 'bug', 'incident', 'question', 'configuration', 'integration', 'performance',
   'security', 'data', 'feature_request', 'other');
create type public.investigation_status as enum ('queued', 'running', 'completed', 'failed', 'cancelled');
create type public.finding_status as enum ('confirmed', 'suspected', 'unknown');
create type public.evidence_kind as enum ('ticket', 'input', 'knowledge', 'tool_result', 'repository', 'note');
create type public.draft_status as enum
  ('draft', 'pending_approval', 'approved', 'rejected', 'sending', 'sent', 'failed');
create type public.proposal_status as enum ('proposed', 'approved', 'rejected', 'opening', 'opened', 'failed');
create type public.article_status as enum ('draft', 'published', 'discarded');

-- ───────────────────────────── Access helpers ─────────────────────────────

-- People who may work tickets and run investigations in a project (blueprint §12: not viewers).
create function private.can_investigate(project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.projects p
    where p.id = project and private.can_access_project(p.id)
      and private.has_org_role(p.organisation_id, '{owner,admin,manager,developer,support}')
  )
$$;

-- Owners, admins and managers sort tickets that matched no project.
create function private.can_triage(org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_org_role(org, '{owner,admin,manager}')
$$;

create function private.ticket_row_visible(org uuid, project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when project is null then private.can_triage(org) else private.can_access_project(project) end
$$;

create function private.can_work_ticket(org uuid, project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when project is null then private.can_triage(org) else private.can_investigate(project) end
$$;

-- Customer replies: owners, admins and managers who can reach the project (D-046).
create function private.can_approve_response(project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.projects p
    where p.id = project and private.can_access_project(p.id)
      and private.has_org_role(p.organisation_id, '{owner,admin,manager}')
  )
$$;

-- Code changes: project managers and assigned developers (D-047).
create function private.can_review_fixes(project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can_manage_project(project)
$$;

-- ───────────────────────────── Integrations (ZION-070, ZION-071, ZION-082) ─────────────────────────────

create table public.integrations (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  kind public.integration_kind not null,
  name text not null check (char_length(name) between 1 and 120),
  status public.integration_status not null default 'draft',
  -- Optional restriction: routes may only send tickets to this client's projects.
  client_id uuid,
  -- GitHub: the repository's project (issues land there; draft pull requests open from it).
  project_id uuid,
  -- Non-secret settings (Zoho data centre, portal and webhook IDs; GitHub owner/repo/branch).
  config jsonb not null default '{}' check (jsonb_typeof(config) = 'object' and pg_column_size(config) <= 8192),
  auto_investigate boolean not null default false,
  -- Whose permissions automatic classification and investigation use (D-044).
  run_as uuid references auth.users (id) on delete set null,
  key_id text,
  has_credential boolean not null default false,
  has_webhook_secret boolean not null default false,
  last_event_at timestamptz,
  last_error text check (char_length(last_error) <= 500),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  check (kind <> 'github' or project_id is not null),
  foreign key (organisation_id, client_id) references public.clients (organisation_id, id) on delete cascade,
  foreign key (organisation_id, project_id) references public.projects (organisation_id, id) on delete cascade
);

-- Ciphertext only (vault envelopes bound to organisation + integration). No client grants.
create table private.integration_secrets (
  integration_id uuid primary key references public.integrations (id) on delete cascade,
  credential text,
  webhook_secret text,
  updated_at timestamptz not null default now()
);

create table public.integration_routes (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  integration_id uuid not null,
  match_field text not null check (match_field in ('any', 'email_domain', 'department', 'label', 'project_code')),
  match_value text not null default '' check (char_length(match_value) <= 200),
  project_id uuid not null,
  environment_id uuid,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  check ((match_field = 'any') = (match_value = '')),
  foreign key (organisation_id, integration_id) references public.integrations (organisation_id, id) on delete cascade,
  foreign key (organisation_id, project_id) references public.projects (organisation_id, id) on delete cascade,
  foreign key (organisation_id, project_id, environment_id)
    references public.project_environments (organisation_id, project_id, id) on delete cascade
);
create index integration_routes_integration_idx on public.integration_routes (integration_id, position);

-- ───────────────────────────── Tickets (ZION-069) ─────────────────────────────

create table public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  number integer not null,
  -- Null project: matched no route; waits in triage (never guessed).
  client_id uuid,
  project_id uuid,
  environment_id uuid,
  source public.ticket_source not null default 'manual',
  integration_id uuid,
  external_id text check (char_length(external_id) <= 200),
  external_number text check (char_length(external_number) <= 100),
  external_url text check (char_length(external_url) <= 2000),
  subject text not null check (char_length(subject) between 1 and 300),
  description text not null default '' check (char_length(description) <= 50000),
  category public.ticket_category not null default 'uncategorised',
  priority public.ticket_priority not null default 'medium',
  status public.ticket_status not null default 'open',
  assigned_to uuid references auth.users (id) on delete set null,
  reporter_name text check (char_length(reporter_name) <= 200),
  reporter_email text check (char_length(reporter_email) <= 320),
  -- Routing hints from the source (department, labels), used for triage.
  source_fields jsonb not null default '{}' check (pg_column_size(source_fields) <= 8192),
  reported_at timestamptz not null default now(),
  resolved_at timestamptz,
  -- AI classification (D-049): suggestions, written by the worker only.
  ai_summary text check (char_length(ai_summary) <= 2000),
  ai_category public.ticket_category,
  ai_priority public.ticket_priority,
  affected_systems text[] not null default '{}',
  missing_information text[] not null default '{}',
  classified_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  unique (organisation_id, number),
  unique (integration_id, external_id),
  check (project_id is not null or client_id is null),
  foreign key (organisation_id, integration_id) references public.integrations (organisation_id, id) on delete set null (integration_id),
  foreign key (organisation_id, project_id) references public.projects (organisation_id, id) on delete cascade,
  foreign key (organisation_id, project_id, environment_id)
    references public.project_environments (organisation_id, project_id, id) on delete set null (environment_id)
);
create index support_tickets_project_idx on public.support_tickets (project_id, status, created_at desc);
create index support_tickets_org_idx on public.support_tickets (organisation_id, status, created_at desc);

create table public.ticket_comments (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  ticket_id uuid not null,
  author_id uuid references auth.users (id) on delete set null,
  -- internal: team note · customer: the customer's words · reply: an approved reply that was sent
  kind text not null check (kind in ('internal', 'customer', 'reply', 'system')),
  body text not null check (char_length(body) between 1 and 20000),
  external_id text check (char_length(external_id) <= 200),
  created_at timestamptz not null default now(),
  foreign key (organisation_id, ticket_id) references public.support_tickets (organisation_id, id) on delete cascade
);
create index ticket_comments_ticket_idx on public.ticket_comments (ticket_id, created_at);

create table public.ticket_status_history (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  ticket_id uuid not null,
  from_status public.ticket_status,
  to_status public.ticket_status not null,
  changed_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (organisation_id, ticket_id) references public.support_tickets (organisation_id, id) on delete cascade
);
create index ticket_status_history_ticket_idx on public.ticket_status_history (ticket_id, created_at);

create table public.webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  integration_id uuid not null,
  delivery_id text not null check (char_length(delivery_id) <= 200),
  event text not null default '' check (char_length(event) <= 100),
  status text not null check (status in ('accepted', 'duplicate', 'ignored', 'unmatched')),
  ticket_id uuid,
  received_at timestamptz not null default now(),
  unique (integration_id, delivery_id),
  foreign key (organisation_id, integration_id) references public.integrations (organisation_id, id) on delete cascade,
  foreign key (organisation_id, ticket_id) references public.support_tickets (organisation_id, id) on delete set null (ticket_id)
);

-- ───────────────────────────── Investigations (ZION-074 … ZION-077) ─────────────────────────────

create table public.investigations (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  environment_id uuid,
  ticket_id uuid,
  kind text not null check (kind in ('ticket', 'debug')),
  title text not null check (char_length(title) between 1 and 300),
  -- Debugging Centre inputs (error, stack trace, code, payload, logs, repository file).
  inputs jsonb not null default '{}' check (jsonb_typeof(inputs) = 'object' and pg_column_size(inputs) <= 262144),
  trigger_type text not null default 'manual' check (trigger_type in ('manual', 'automatic')),
  status public.investigation_status not null default 'queued',
  requested_by uuid references auth.users (id) on delete set null,
  model_id uuid references public.ai_models (id) on delete set null,
  summary text check (char_length(summary) <= 4000),
  result jsonb,
  error_message text check (char_length(error_message) <= 1000),
  model_rounds integer not null default 0,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cost_usd numeric(14, 6) not null default 0,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  check ((kind = 'ticket') = (ticket_id is not null)),
  foreign key (organisation_id, project_id) references public.projects (organisation_id, id) on delete cascade,
  foreign key (organisation_id, project_id, environment_id)
    references public.project_environments (organisation_id, project_id, id) on delete cascade,
  foreign key (organisation_id, ticket_id) references public.support_tickets (organisation_id, id) on delete cascade
);
create index investigations_project_idx on public.investigations (project_id, created_at desc);
create index investigations_ticket_idx on public.investigations (ticket_id, created_at desc);

create table public.investigation_evidence (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  investigation_id uuid not null,
  label text not null check (label ~ '^E[0-9]{1,3}$'),
  kind public.evidence_kind not null,
  title text not null check (char_length(title) between 1 and 300),
  content text not null check (char_length(content) <= 20000),
  -- References only: chunk/document IDs, MCP execution ID, repository path and ref.
  source jsonb not null default '{}' check (pg_column_size(source) <= 4096),
  added_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (investigation_id, label),
  foreign key (organisation_id, investigation_id) references public.investigations (organisation_id, id) on delete cascade
);

create table public.investigation_findings (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  investigation_id uuid not null,
  ordinal integer not null,
  description text not null check (char_length(description) between 1 and 4000),
  status public.finding_status not null,
  evidence_labels text[] not null default '{}',
  unique (investigation_id, ordinal),
  foreign key (organisation_id, investigation_id) references public.investigations (organisation_id, id) on delete cascade
);

create table public.code_change_proposals (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  investigation_id uuid not null,
  ticket_id uuid,
  ordinal integer not null,
  file_path text check (char_length(file_path) <= 500),
  original_code text not null default '' check (char_length(original_code) <= 50000),
  proposed_code text not null check (char_length(proposed_code) between 1 and 50000),
  explanation text not null default '' check (char_length(explanation) <= 4000),
  status public.proposal_status not null default 'proposed',
  updated_by uuid references auth.users (id) on delete set null,
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  review_note text check (char_length(review_note) <= 1000),
  integration_id uuid,
  branch text check (char_length(branch) <= 200),
  pull_request_url text check (char_length(pull_request_url) <= 500),
  pull_request_number integer,
  error_message text check (char_length(error_message) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (investigation_id, ordinal),
  foreign key (organisation_id, investigation_id) references public.investigations (organisation_id, id) on delete cascade,
  foreign key (organisation_id, project_id) references public.projects (organisation_id, id) on delete cascade,
  foreign key (organisation_id, ticket_id) references public.support_tickets (organisation_id, id) on delete set null (ticket_id),
  foreign key (organisation_id, integration_id) references public.integrations (organisation_id, id) on delete set null (integration_id)
);

create table public.proposed_test_cases (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  investigation_id uuid not null,
  ordinal integer not null,
  description text not null check (char_length(description) between 1 and 2000),
  unique (investigation_id, ordinal),
  foreign key (organisation_id, investigation_id) references public.investigations (organisation_id, id) on delete cascade
);

-- ───────────────────────────── Replies and articles (ZION-078 … ZION-081) ─────────────────────────────

create table public.response_drafts (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  ticket_id uuid not null,
  investigation_id uuid,
  body text not null check (char_length(body) between 1 and 20000),
  version integer not null default 1,
  author_kind text not null check (author_kind in ('ai', 'human')),
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  -- external: delivered through the ticket's integration · manual: a person sends it themselves
  delivery text not null default 'external' check (delivery in ('external', 'manual')),
  status public.draft_status not null default 'draft',
  submitted_by uuid references auth.users (id) on delete set null,
  submitted_at timestamptz,
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  decision_note text check (char_length(decision_note) <= 1000),
  approved_hash text,
  sent_by uuid references auth.users (id) on delete set null,
  sent_at timestamptz,
  external_id text check (char_length(external_id) <= 200),
  error_message text check (char_length(error_message) <= 1000),
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, ticket_id) references public.support_tickets (organisation_id, id) on delete cascade,
  foreign key (organisation_id, project_id) references public.projects (organisation_id, id) on delete cascade,
  foreign key (organisation_id, investigation_id) references public.investigations (organisation_id, id) on delete set null (investigation_id)
);
create index response_drafts_ticket_idx on public.response_drafts (ticket_id, created_at desc);
create index response_drafts_pending_idx on public.response_drafts (organisation_id, status);

create table public.resolution_articles (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  ticket_id uuid not null,
  title text not null check (char_length(title) between 1 and 200),
  body text not null check (char_length(body) between 1 and 50000),
  status public.article_status not null default 'draft',
  created_by uuid references auth.users (id) on delete set null,
  published_by uuid references auth.users (id) on delete set null,
  published_at timestamptz,
  knowledge_document_id uuid references public.knowledge_documents (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (organisation_id, ticket_id) references public.support_tickets (organisation_id, id) on delete cascade,
  foreign key (organisation_id, project_id) references public.projects (organisation_id, id) on delete cascade
);
create index resolution_articles_ticket_idx on public.resolution_articles (ticket_id);

-- Investigation and classification costs are recorded like chat and embeddings.
alter table public.ai_usage drop constraint ai_usage_purpose_check;
alter table public.ai_usage add constraint ai_usage_purpose_check
  check (purpose in ('chat', 'embedding', 'investigation', 'classification'));
alter table public.ai_usage add column investigation_id uuid references public.investigations (id) on delete set null;

-- ───────────────────────────── Secrets ─────────────────────────────

-- Stores ciphertext produced by the API (admins only). Plaintext never reaches the database.
create function private.store_integration_secret(p_integration uuid, p_field text, p_ciphertext text, p_key_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  i public.integrations;
begin
  select * into i from public.integrations where id = p_integration;
  if i.id is null or not private.is_org_admin(i.organisation_id) or p_field not in ('credential', 'webhook_secret') then
    raise exception 'integration not found' using errcode = '42501';
  end if;
  insert into private.integration_secrets (integration_id) values (p_integration) on conflict do nothing;
  if p_field = 'credential' then
    update private.integration_secrets set credential = p_ciphertext, updated_at = now() where integration_id = p_integration;
    update public.integrations set has_credential = p_ciphertext is not null, key_id = p_key_id where id = p_integration;
  else
    update private.integration_secrets set webhook_secret = p_ciphertext, updated_at = now() where integration_id = p_integration;
    update public.integrations set has_webhook_secret = p_ciphertext is not null, key_id = p_key_id where id = p_integration;
  end if;
end;
$$;

-- Ciphertext for admins testing a connection. Decryption still needs the server-side vault key.
create function private.integration_secret(p_integration uuid)
returns table (organisation_id uuid, credential text, webhook_secret text)
language sql stable security definer set search_path = '' as $$
  select i.organisation_id, s.credential, s.webhook_secret
  from public.integrations i join private.integration_secrets s on s.integration_id = i.id
  where i.id = p_integration and private.is_org_admin(i.organisation_id)
$$;

-- Integration rows are visible to triagers only; project members just learn whether the project
-- has an active GitHub repository (to show "open a draft pull request" and to queue one).
create function private.project_has_github(p_project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can_access_project(p_project) and exists (
    select 1 from public.integrations i
    where i.project_id = p_project and i.kind = 'github' and i.status = 'active'
  )
$$;

grant execute on function private.can_investigate(uuid), private.can_triage(uuid),
  private.ticket_row_visible(uuid, uuid), private.can_work_ticket(uuid, uuid),
  private.can_approve_response(uuid), private.can_review_fixes(uuid),
  private.store_integration_secret(uuid, text, text, text), private.integration_secret(uuid),
  private.project_has_github(uuid)
  to authenticated, service_role;

-- ───────────────────────────── Guards ─────────────────────────────

create function private.guard_integration()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.organisation_id, new.kind) is distinct from (old.organisation_id, old.kind) then
    raise exception 'integration kind cannot change' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger guard before update on public.integrations
  for each row execute function private.guard_integration();

-- Ticket numbers per organisation; client follows the project; resolution time follows status.
create function private.guard_ticket()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext('ticket:' || new.organisation_id::text));
    select coalesce(max(t.number), 0) + 1 into new.number
    from public.support_tickets t where t.organisation_id = new.organisation_id;
  else
    if (new.organisation_id, new.number, new.source, new.external_id)
       is distinct from (old.organisation_id, old.number, old.source, old.external_id) then
      raise exception 'ticket identity cannot change' using errcode = '42501';
    end if;
    if new.project_id is distinct from old.project_id and auth.uid() is not null
       and not private.can_triage(new.organisation_id) then
      raise exception 'only owners, admins and managers can move a ticket to another project' using errcode = '42501';
    end if;
  end if;
  new.client_id := (select p.client_id from public.projects p where p.id = new.project_id);
  if new.status in ('resolved', 'closed') then
    new.resolved_at := coalesce(new.resolved_at, now());
  else
    new.resolved_at := null;
  end if;
  return new;
end;
$$;
create trigger guard before insert or update on public.support_tickets
  for each row execute function private.guard_ticket();

create function private.record_ticket_status()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.ticket_status_history (organisation_id, ticket_id, from_status, to_status, changed_by)
    values (new.organisation_id, new.id, case when tg_op = 'UPDATE' then old.status end, new.status, auth.uid());
  end if;
  return new;
end;
$$;
create trigger record_status after insert or update of status on public.support_tickets
  for each row execute function private.record_ticket_status();

-- A ticket investigation belongs to the ticket's project.
create function private.guard_investigation()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    if new.ticket_id is not null and not exists (
      select 1 from public.support_tickets t where t.id = new.ticket_id and t.project_id = new.project_id
    ) then
      raise exception 'the ticket belongs to another project' using errcode = '23514';
    end if;
    return new;
  end if;
  if (new.organisation_id, new.project_id, new.ticket_id, new.kind, new.inputs, new.trigger_type)
     is distinct from (old.organisation_id, old.project_id, old.ticket_id, old.kind, old.inputs, old.trigger_type) then
    raise exception 'investigation inputs cannot change' using errcode = '42501';
  end if;
  -- People may only cancel a waiting or running investigation, or queue a failed one again.
  if actor is not null and new.status is distinct from old.status and not (
    (old.status in ('queued', 'running') and new.status = 'cancelled')
    or (old.status in ('failed', 'cancelled') and new.status = 'queued')
  ) then
    raise exception 'invalid investigation status change' using errcode = '42501';
  end if;
  if actor is not null and new.status = 'queued' and old.status <> 'queued' then
    new.error_message := null;
    new.finished_at := null;
  end if;
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    new.finished_at := now();
  end if;
  return new;
end;
$$;
create trigger guard before insert or update on public.investigations
  for each row execute function private.guard_investigation();

-- Reply drafts (D-046): edits only while a draft; four eyes; approval bound to the body.
create function private.guard_response_draft()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    if not exists (select 1 from public.support_tickets t where t.id = new.ticket_id and t.project_id = new.project_id) then
      raise exception 'the ticket belongs to another project' using errcode = '23514';
    end if;
    return new;
  end if;
  if (new.organisation_id, new.project_id, new.ticket_id, new.author_kind)
     is distinct from (old.organisation_id, old.project_id, old.ticket_id, old.author_kind) then
    raise exception 'draft identity cannot change' using errcode = '42501';
  end if;
  if (new.body, new.delivery) is distinct from (old.body, old.delivery) then
    if old.status not in ('draft', 'rejected') then
      raise exception 'only a draft can be edited' using errcode = '42501';
    end if;
    if new.body is distinct from old.body then
      new.version := old.version + 1;
      new.updated_by := actor;
    end if;
    if new.status = 'rejected' then
      new.status := 'draft';
    end if;
  end if;
  if new.status is distinct from old.status then
    if old.status in ('draft', 'rejected') and new.status = 'pending_approval' then
      if actor is null then raise exception 'a person must submit a reply' using errcode = '42501'; end if;
      new.submitted_by := actor;
      new.submitted_at := now();
      new.decided_by := null;
      new.decided_at := null;
      new.decision_note := null;
    elsif old.status = 'rejected' and new.status = 'draft' then
      new.decided_by := null;
      new.decided_at := null;
    elsif old.status = 'pending_approval' and new.status = 'draft' then
      if actor is distinct from old.submitted_by and not private.can_approve_response(new.project_id) then
        raise exception 'only the submitter or an approver can withdraw a reply' using errcode = '42501';
      end if;
      new.submitted_by := null;
      new.submitted_at := null;
    elsif old.status = 'pending_approval' and new.status in ('approved', 'rejected') then
      if actor is null then
        raise exception 'only a person can decide on a reply' using errcode = '42501';
      end if;
      if actor = any (array_remove(array[old.submitted_by, old.created_by, old.updated_by], null)) then
        raise exception 'someone other than the author, editor and submitter must approve this reply' using errcode = '42501';
      end if;
      if not private.can_approve_response(new.project_id) then
        raise exception 'only owners, admins and managers of this project can approve replies' using errcode = '42501';
      end if;
      new.decided_by := actor;
      new.decided_at := now();
      new.approved_hash := case when new.status = 'approved'
        then encode(sha256(convert_to(new.body, 'UTF8')), 'hex') end;
    elsif old.status = 'approved' and new.status = 'sending' and actor is null then
      new.attempts := old.attempts + 1;
    elsif old.status = 'approved' and new.status = 'sent' and new.delivery = 'manual' and actor is not null then
      new.sent_by := actor;
      new.sent_at := now();
    elsif old.status = 'sending' and new.status in ('sent', 'failed') and actor is null then
      if new.status = 'sent' then new.sent_at := now(); end if;
    elsif old.status = 'failed' and new.status = 'approved' and actor is not null
          and private.can_approve_response(new.project_id) then
      new.error_message := null;
    else
      raise exception 'invalid reply status change' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
create trigger guard before insert or update on public.response_drafts
  for each row execute function private.guard_response_draft();

-- A sent reply is added to the ticket's conversation.
create function private.record_sent_reply()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'sent' and old.status <> 'sent' then
    insert into public.ticket_comments (organisation_id, ticket_id, author_id, kind, body, external_id)
    values (new.organisation_id, new.ticket_id, coalesce(new.sent_by, new.decided_by), 'reply', new.body, new.external_id);
  end if;
  return new;
end;
$$;
create trigger record_sent after update of status on public.response_drafts
  for each row execute function private.record_sent_reply();

-- Code changes (D-047): edits send a proposal back for review; only the worker opens pull requests.
create function private.guard_code_proposal()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if (new.organisation_id, new.project_id, new.investigation_id, new.ordinal)
     is distinct from (old.organisation_id, old.project_id, old.investigation_id, old.ordinal) then
    raise exception 'proposal identity cannot change' using errcode = '42501';
  end if;
  if (new.file_path, new.original_code, new.proposed_code, new.explanation)
     is distinct from (old.file_path, old.original_code, old.proposed_code, old.explanation) then
    if old.status not in ('proposed', 'rejected', 'failed') then
      raise exception 'an approved proposal cannot be edited' using errcode = '42501';
    end if;
    new.updated_by := actor;
    new.status := 'proposed';
    new.reviewed_by := null;
    new.reviewed_at := null;
  end if;
  if new.status is distinct from old.status and not (new.status = 'proposed' and old.status in ('rejected', 'failed')) then
    if old.status = 'proposed' and new.status in ('approved', 'rejected') and actor is not null
       and private.can_review_fixes(new.project_id) then
      new.reviewed_by := actor;
      new.reviewed_at := now();
    elsif old.status = 'failed' and new.status = 'approved' and actor is not null
          and private.can_review_fixes(new.project_id) then
      new.error_message := null;
    elsif old.status = 'approved' and new.status = 'opening' and actor is null then
      null;
    elsif old.status = 'opening' and new.status in ('opened', 'failed') and actor is null then
      null;
    else
      raise exception 'invalid proposal status change' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
create trigger guard before update on public.code_change_proposals
  for each row execute function private.guard_code_proposal();

create function private.guard_resolution_article()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (new.organisation_id, new.project_id, new.ticket_id)
     is distinct from (old.organisation_id, old.project_id, old.ticket_id) then
    raise exception 'article identity cannot change' using errcode = '42501';
  end if;
  if old.status = 'published' and (new.title, new.body, new.status) is distinct from (old.title, old.body, old.status) then
    raise exception 'a published article is edited in Knowledge' using errcode = '42501';
  end if;
  if new.status = 'published' and old.status <> 'published' then
    if new.knowledge_document_id is null then
      raise exception 'publishing needs the knowledge document' using errcode = '23514';
    end if;
    new.published_by := auth.uid();
    new.published_at := now();
  end if;
  return new;
end;
$$;
create trigger guard before update on public.resolution_articles
  for each row execute function private.guard_resolution_article();

create trigger append_only before update on public.ticket_status_history
  for each row execute function private.prevent_mutation();
create trigger append_only before update on public.ticket_comments
  for each row execute function private.prevent_mutation();

create trigger set_updated_at before update on public.integrations
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.support_tickets
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.investigations
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.code_change_proposals
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.response_drafts
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.resolution_articles
  for each row execute function private.set_updated_at();

create trigger audit after insert or update or delete on public.integrations
  for each row execute function private.audit_change();
create trigger audit after insert or delete on public.integration_routes
  for each row execute function private.audit_change();
create trigger audit after insert or delete on public.support_tickets
  for each row execute function private.audit_change();
create trigger audit_update after update on public.support_tickets
  for each row when ((old.project_id, old.priority, old.category, old.assigned_to)
    is distinct from (new.project_id, new.priority, new.category, new.assigned_to))
  execute function private.audit_change();
create trigger audit after insert on public.investigations
  for each row execute function private.audit_change();
create trigger audit after insert or update of status on public.response_drafts
  for each row execute function private.audit_change();
create trigger audit after update of status on public.code_change_proposals
  for each row execute function private.audit_change();
create trigger audit after update of status on public.resolution_articles
  for each row execute function private.audit_change();

-- ───────────────────────────── Privileges and RLS ─────────────────────────────

grant select, insert, delete on public.integrations to authenticated;
grant update (name, status, client_id, config, auto_investigate, run_as, last_error) on public.integrations to authenticated;
grant select, insert, update, delete on public.integration_routes to authenticated;
grant select on public.webhook_deliveries to authenticated;
grant select, delete on public.support_tickets to authenticated;
grant insert (organisation_id, project_id, environment_id, subject, description, category, priority,
  assigned_to, reporter_name, reporter_email, reported_at, created_by) on public.support_tickets to authenticated;
grant update (project_id, environment_id, subject, description, category, priority, status, assigned_to)
  on public.support_tickets to authenticated;
grant select, insert on public.ticket_comments to authenticated;
grant select on public.ticket_status_history to authenticated;
grant select on public.investigations to authenticated;
grant insert (organisation_id, project_id, environment_id, ticket_id, kind, title, inputs, trigger_type,
  requested_by, model_id) on public.investigations to authenticated;
grant update (status) on public.investigations to authenticated;
grant select on public.investigation_evidence to authenticated;
grant insert (organisation_id, investigation_id, label, kind, title, content, added_by)
  on public.investigation_evidence to authenticated;
grant select on public.investigation_findings, public.proposed_test_cases to authenticated;
grant select on public.code_change_proposals to authenticated;
grant update (file_path, original_code, proposed_code, explanation, status, review_note, integration_id)
  on public.code_change_proposals to authenticated;
grant select on public.response_drafts to authenticated;
grant insert (organisation_id, project_id, ticket_id, investigation_id, body, author_kind, created_by, delivery)
  on public.response_drafts to authenticated;
grant update (body, delivery, status, decision_note) on public.response_drafts to authenticated;
grant select on public.resolution_articles to authenticated;
grant insert (organisation_id, project_id, ticket_id, title, body, created_by) on public.resolution_articles to authenticated;
grant update (title, body, status, knowledge_document_id) on public.resolution_articles to authenticated;
grant all on public.integrations, public.integration_routes, public.webhook_deliveries, public.support_tickets,
  public.ticket_comments, public.ticket_status_history, public.investigations, public.investigation_evidence,
  public.investigation_findings, public.code_change_proposals, public.proposed_test_cases,
  public.response_drafts, public.resolution_articles to service_role;

alter table public.integrations enable row level security;
alter table public.integration_routes enable row level security;
alter table public.webhook_deliveries enable row level security;
alter table public.support_tickets enable row level security;
alter table public.ticket_comments enable row level security;
alter table public.ticket_status_history enable row level security;
alter table public.investigations enable row level security;
alter table public.investigation_evidence enable row level security;
alter table public.investigation_findings enable row level security;
alter table public.code_change_proposals enable row level security;
alter table public.proposed_test_cases enable row level security;
alter table public.response_drafts enable row level security;
alter table public.resolution_articles enable row level security;

create policy integrations_select on public.integrations for select to authenticated
  using (private.can_triage(organisation_id));
create policy integrations_write on public.integrations for all to authenticated
  using (private.is_org_admin(organisation_id)) with check (private.is_org_admin(organisation_id));
create policy integration_routes_select on public.integration_routes for select to authenticated
  using (private.can_triage(organisation_id));
create policy integration_routes_write on public.integration_routes for all to authenticated
  using (private.is_org_admin(organisation_id))
  with check (private.is_org_admin(organisation_id) and private.can_access_project(project_id));
create policy webhook_deliveries_select on public.webhook_deliveries for select to authenticated
  using (private.is_org_admin(organisation_id));

create policy support_tickets_select on public.support_tickets for select to authenticated
  using (private.ticket_row_visible(organisation_id, project_id));
create policy support_tickets_insert on public.support_tickets for insert to authenticated
  with check (created_by = auth.uid() and project_id is not null and private.can_investigate(project_id)
    and (environment_id is null or private.can_access_environment(environment_id)));
create policy support_tickets_update on public.support_tickets for update to authenticated
  using (private.can_work_ticket(organisation_id, project_id))
  with check (private.can_work_ticket(organisation_id, project_id)
    and (environment_id is null or private.can_access_environment(environment_id)));
create policy support_tickets_delete on public.support_tickets for delete to authenticated
  using (private.is_org_admin(organisation_id));

create function private.ticket_visible(p_ticket uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.support_tickets t
    where t.id = p_ticket and private.ticket_row_visible(t.organisation_id, t.project_id))
$$;
create function private.ticket_workable(p_ticket uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.support_tickets t
    where t.id = p_ticket and private.can_work_ticket(t.organisation_id, t.project_id))
$$;
create function private.investigation_visible(p_investigation uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.investigations i
    where i.id = p_investigation and private.can_investigate(i.project_id)
      and (i.environment_id is null or private.can_access_environment(i.environment_id)))
$$;
grant execute on function private.ticket_visible(uuid), private.ticket_workable(uuid),
  private.investigation_visible(uuid) to authenticated, service_role;

create policy ticket_comments_select on public.ticket_comments for select to authenticated
  using (private.ticket_visible(ticket_id));
create policy ticket_comments_insert on public.ticket_comments for insert to authenticated
  with check (author_id = auth.uid() and kind in ('internal', 'customer') and private.ticket_workable(ticket_id));
create policy ticket_status_history_select on public.ticket_status_history for select to authenticated
  using (private.ticket_visible(ticket_id));

create policy investigations_select on public.investigations for select to authenticated
  using (private.can_investigate(project_id)
    and (environment_id is null or private.can_access_environment(environment_id)));
create policy investigations_insert on public.investigations for insert to authenticated
  with check (requested_by = auth.uid() and trigger_type = 'manual' and private.can_investigate(project_id)
    and (environment_id is null or private.can_access_environment(environment_id)));
create policy investigations_update on public.investigations for update to authenticated
  using (private.investigation_visible(id)) with check (private.investigation_visible(id));

create policy investigation_evidence_select on public.investigation_evidence for select to authenticated
  using (private.investigation_visible(investigation_id));
create policy investigation_evidence_insert on public.investigation_evidence for insert to authenticated
  with check (kind = 'note' and added_by = auth.uid() and private.investigation_visible(investigation_id));
create policy investigation_findings_select on public.investigation_findings for select to authenticated
  using (private.investigation_visible(investigation_id));
create policy proposed_test_cases_select on public.proposed_test_cases for select to authenticated
  using (private.investigation_visible(investigation_id));

create policy code_change_proposals_select on public.code_change_proposals for select to authenticated
  using (private.investigation_visible(investigation_id));
create policy code_change_proposals_update on public.code_change_proposals for update to authenticated
  using (private.can_review_fixes(project_id)) with check (private.can_review_fixes(project_id));

create policy response_drafts_select on public.response_drafts for select to authenticated
  using (private.can_investigate(project_id));
create policy response_drafts_insert on public.response_drafts for insert to authenticated
  with check (created_by = auth.uid() and author_kind = 'human' and private.can_investigate(project_id));
create policy response_drafts_update on public.response_drafts for update to authenticated
  using (private.can_investigate(project_id)) with check (private.can_investigate(project_id));

create policy resolution_articles_select on public.resolution_articles for select to authenticated
  using (private.can_investigate(project_id));
create policy resolution_articles_insert on public.resolution_articles for insert to authenticated
  with check (created_by = auth.uid() and private.can_investigate(project_id));
create policy resolution_articles_update on public.resolution_articles for update to authenticated
  using (private.can_investigate(project_id)) with check (private.can_investigate(project_id));
