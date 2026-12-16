-- Phase 7 — Commercial launch (ZION-100 … ZION-114). Plans and entitlements, subscriptions and
-- billing events, project reports and schedules, data export and deletion, retention, feature flags,
-- private-beta sign-up and feedback. See DECISIONS D-059 … D-066.

-- ───────────────────────────── Plans and entitlements (ZION-100) ─────────────────────────────

create table public.subscription_plans (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{1,30}$'),
  name text not null check (char_length(name) between 1 and 60),
  description text not null default '' check (char_length(description) <= 300),
  -- null: priced per agreement ("contact us").
  monthly_price_cents integer check (monthly_price_cents >= 0),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  -- false: only granted by an operator (enterprise agreements), never through checkout.
  self_serve boolean not null default true,
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- One row per plan and entitlement. Limits use limit_value (null = unlimited); features use enabled.
create table public.plan_entitlements (
  plan_key text not null references public.subscription_plans (key) on delete cascade,
  key text not null check (key in ('clients', 'projects', 'members', 'mcp_connections', 'agents',
    'report_schedules', 'custom_agents', 'automated_support', 'visual_workflows')),
  limit_value integer check (limit_value >= 0),
  enabled boolean not null default true,
  primary key (plan_key, key)
);

insert into public.subscription_plans (key, name, description, monthly_price_cents, self_serve, sort_order) values
  ('starter', 'Starter', 'For small teams starting with shared project context and MCP connections.', 2900, true, 1),
  ('professional', 'Professional', 'Custom agents, automated support and workflows for growing delivery teams.', 9900, true, 2),
  ('business', 'Business', 'Higher limits and unlimited scheduled reporting for larger organisations.', 29900, true, 3),
  ('enterprise', 'Enterprise', 'Custom limits, agreements and onboarding. Arranged with our team.', null, false, 4);

insert into public.plan_entitlements (plan_key, key, limit_value, enabled) values
  ('starter', 'clients', 5, true), ('starter', 'projects', 10, true), ('starter', 'members', 2, true),
  ('starter', 'mcp_connections', 10, true), ('starter', 'agents', 3, true), ('starter', 'report_schedules', 0, true),
  ('starter', 'custom_agents', null, false), ('starter', 'automated_support', null, false),
  ('starter', 'visual_workflows', null, false),
  ('professional', 'clients', 25, true), ('professional', 'projects', 50, true), ('professional', 'members', 10, true),
  ('professional', 'mcp_connections', 100, true), ('professional', 'agents', 25, true),
  ('professional', 'report_schedules', 5, true), ('professional', 'custom_agents', null, true),
  ('professional', 'automated_support', null, true), ('professional', 'visual_workflows', null, true),
  ('business', 'clients', 100, true), ('business', 'projects', 250, true), ('business', 'members', 30, true),
  ('business', 'mcp_connections', 500, true), ('business', 'agents', null, true),
  ('business', 'report_schedules', null, true), ('business', 'custom_agents', null, true),
  ('business', 'automated_support', null, true), ('business', 'visual_workflows', null, true),
  ('enterprise', 'clients', null, true), ('enterprise', 'projects', null, true), ('enterprise', 'members', null, true),
  ('enterprise', 'mcp_connections', null, true), ('enterprise', 'agents', null, true),
  ('enterprise', 'report_schedules', null, true), ('enterprise', 'custom_agents', null, true),
  ('enterprise', 'automated_support', null, true), ('enterprise', 'visual_workflows', null, true);

-- ───────────────────────────── Subscriptions and billing (ZION-101) ─────────────────────────────

create type public.subscription_status as enum ('trialing', 'active', 'past_due', 'canceled');

-- One per organisation. Written only by the billing processor, operators and definer functions:
-- members never write billing state (D-060).
create table public.subscriptions (
  organisation_id uuid primary key references public.organisations (id) on delete cascade,
  plan_key text not null references public.subscription_plans (key),
  status public.subscription_status not null default 'trialing',
  provider text not null default 'none' check (provider in ('none', 'simulated', 'paystack', 'manual')),
  external_customer_id text check (char_length(external_customer_id) <= 200),
  external_subscription_id text check (char_length(external_subscription_id) <= 200),
  -- Provider token needed to cancel (Paystack email_token). Never selectable by members.
  external_token text check (char_length(external_token) <= 200),
  trial_ends_at timestamptz,
  current_period_end timestamptz,
  grace_ends_at timestamptz,
  cancel_at_period_end boolean not null default false,
  -- Enterprise agreements: {"projects": 1000, "members": null, ...} overrides plan entitlements.
  custom_entitlements jsonb not null default '{}' check (jsonb_typeof(custom_entitlements) = 'object'),
  -- Time of the newest provider event applied; older events are recorded but not applied.
  provider_updated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index subscriptions_external_idx on public.subscriptions (provider, external_subscription_id)
  where external_subscription_id is not null;
create index subscriptions_customer_idx on public.subscriptions (provider, external_customer_id)
  where external_customer_id is not null;

-- A checkout the owner started. Its id is the payment reference, so a payment can only activate the
-- organisation and plan recorded here, never ones named in provider metadata (D-060).
create table public.billing_checkouts (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  plan_key text not null references public.subscription_plans (key),
  provider text not null check (provider in ('simulated', 'paystack')),
  requested_by uuid references auth.users (id) on delete set null,
  external_customer_id text check (char_length(external_customer_id) <= 200),
  status text not null default 'pending' check (status in ('pending', 'completed', 'expired')),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
create index billing_checkouts_org_idx on public.billing_checkouts (organisation_id, created_at desc);

-- Every provider event received, once. external_id is the provider's event id, or the SHA-256 of
-- the signed body when the provider sends none. Normalised fields only: no card or contact data.
create table public.billing_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('simulated', 'paystack', 'manual')),
  external_id text not null check (char_length(external_id) <= 200),
  event_type text not null check (char_length(event_type) <= 80),
  organisation_id uuid references public.organisations (id) on delete set null,
  occurred_at timestamptz,
  received_at timestamptz not null default now(),
  outcome text not null check (outcome in ('applied', 'ignored', 'stale', 'unmatched')),
  detail text check (char_length(detail) <= 500),
  data jsonb not null default '{}' check (pg_column_size(data) <= 8192),
  unique (provider, external_id)
);
create index billing_events_org_idx on public.billing_events (organisation_id, received_at desc);

-- New organisations start a 14-day Professional trial (D-059).
create function private.start_trial()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.subscriptions (organisation_id, plan_key, status, trial_ends_at)
  values (new.id, 'professional', 'trialing', now() + interval '14 days')
  on conflict (organisation_id) do nothing;
  return new;
end;
$$;
create trigger start_trial after insert on public.organisations
  for each row execute function private.start_trial();

insert into public.subscriptions (organisation_id, plan_key, status, trial_ends_at)
select id, 'professional', 'trialing', now() + interval '14 days' from public.organisations
on conflict (organisation_id) do nothing;

-- organisations.plan mirrors the subscription for display; it is never an entitlement source.
create function private.mirror_plan()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.organisations set plan = new.plan_key where id = new.organisation_id and plan <> new.plan_key;
  return new;
end;
$$;
create trigger mirror_plan after insert or update of plan_key on public.subscriptions
  for each row execute function private.mirror_plan();
update public.organisations o set plan = s.plan_key from public.subscriptions s where s.organisation_id = o.id;

-- ───────────────────────────── Organisation deletion (ZION-110) ─────────────────────────────

alter table public.organisations add column deletion_requested_at timestamptz;
alter table public.organisations add column deletion_requested_by uuid references auth.users (id) on delete set null;
alter table public.organisations add column deletion_scheduled_for timestamptz;

-- Members could previously update every organisation column; only the profile fields are theirs
-- (plan, status and deletion are not).
revoke update on public.organisations from authenticated;
grant update (name, logo_url, industry, company_size, country, timezone, currency, retention_days)
  on public.organisations to authenticated;

-- ───────────────────────────── Entitlement engine (ZION-102) ─────────────────────────────

-- Paid, trialing or within grace, and not scheduled for deletion. Everything chargeable or
-- creating new records checks this (D-061).
create function private.subscription_active(org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.subscriptions s join public.organisations o on o.id = s.organisation_id
    where s.organisation_id = org and o.deletion_scheduled_for is null and o.status = 'active'
      and case s.status
        when 'trialing' then s.trial_ends_at > now()
        when 'active' then s.current_period_end is null or s.current_period_end + interval '3 days' > now()
        when 'past_due' then coalesce(s.grace_ends_at, now()) > now()
        else false
      end
  )
$$;

-- Effective limit: custom agreement value, else the plan's. null = unlimited; 0 when inactive.
create function private.entitlement_limit(org uuid, ent text)
returns integer language sql stable security definer set search_path = '' as $$
  select case
    when not private.subscription_active(org) then 0
    when s.custom_entitlements ? ent then (s.custom_entitlements ->> ent)::integer
    else e.limit_value
  end
  from public.subscriptions s
  left join public.plan_entitlements e on e.plan_key = s.plan_key and e.key = ent
  where s.organisation_id = org
$$;

create function private.entitlement_enabled(org uuid, ent text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select private.subscription_active(org) and case
      when s.custom_entitlements ? ent then (s.custom_entitlements ->> ent)::boolean
      else coalesce(e.enabled, false)
    end
    from public.subscriptions s
    left join public.plan_entitlements e on e.plan_key = s.plan_key and e.key = ent
    where s.organisation_id = org
  ), false)
$$;

-- ───────────────────────────── Reports (ZION-104, ZION-105) ─────────────────────────────

create table public.report_schedules (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  name text not null check (char_length(name) between 1 and 120),
  frequency text not null check (frequency in ('daily', 'weekly', 'monthly')),
  time_of_day text not null default '08:00' check (time_of_day ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  timezone text not null default 'UTC' check (char_length(timezone) between 1 and 64),
  day_of_week integer check (day_of_week between 0 and 6),
  day_of_month integer check (day_of_month between 1 and 28),
  -- Members who receive an in-app notification; access is re-checked at every delivery.
  recipients uuid[] not null default '{}' check (cardinality(recipients) <= 50),
  ai_summary boolean not null default false,
  active boolean not null default true,
  next_run_at timestamptz not null,
  last_run_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (frequency <> 'weekly' or day_of_week is not null),
  check (frequency <> 'monthly' or day_of_month is not null),
  foreign key (organisation_id, project_id) references public.projects (organisation_id, id) on delete cascade
);
create index report_schedules_due_idx on public.report_schedules (next_run_at) where active;
create index report_schedules_project_idx on public.report_schedules (project_id, created_at desc);

-- Generated reports. facts are computed from the database; summary is either written from the
-- facts or an AI summary whose figures were all checked against them (D-062).
create table public.reports (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  schedule_id uuid references public.report_schedules (id) on delete set null,
  title text not null check (char_length(title) between 1 and 200),
  period_start timestamptz not null,
  period_end timestamptz not null check (period_end > period_start),
  facts jsonb not null check (pg_column_size(facts) <= 65536),
  summary text not null check (char_length(summary) <= 8000),
  summary_source text not null default 'facts' check (summary_source in ('facts', 'ai')),
  ai_note text check (char_length(ai_note) <= 500),
  generated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (organisation_id, project_id) references public.projects (organisation_id, id) on delete cascade
);
create index reports_project_idx on public.reports (project_id, created_at desc);
create index reports_org_idx on public.reports (organisation_id, created_at desc);

alter table public.ai_usage drop constraint ai_usage_purpose_check;
alter table public.ai_usage add constraint ai_usage_purpose_check
  check (purpose in ('chat', 'embedding', 'investigation', 'classification', 'agent', 'report'));

-- Usage counted against each limit. Archived records do not count.
create function private.entitlement_usage(org uuid, ent text)
returns integer language sql stable security definer set search_path = '' as $$
  select (case ent
    when 'clients' then (select count(*) from public.clients where organisation_id = org and status <> 'archived')
    when 'projects' then (select count(*) from public.projects where organisation_id = org and status <> 'archived')
    when 'members' then
      (select count(*) from public.organisation_members where organisation_id = org and status = 'active')
      + (select count(*) from public.organisation_invitations where organisation_id = org
           and accepted_at is null and revoked_at is null and expires_at > now())
    when 'mcp_connections' then (select count(*) from public.mcp_connections where organisation_id = org)
    when 'agents' then (select count(*) from public.agents where organisation_id = org and status <> 'archived')
    when 'report_schedules' then (select count(*) from public.report_schedules where organisation_id = org and active)
    else 0
  end)::integer
$$;

-- Plan, status and every entitlement with its usage, for any member (no payment details).
create function private.organisation_plan(org uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
begin
  if auth.uid() is not null and not private.is_org_member(org) then
    return null;
  end if;
  select jsonb_build_object(
    'planKey', s.plan_key, 'planName', p.name, 'status', s.status,
    'active', private.subscription_active(org), 'trialEndsAt', s.trial_ends_at,
    'currentPeriodEnd', s.current_period_end, 'graceEndsAt', s.grace_ends_at,
    'cancelAtPeriodEnd', s.cancel_at_period_end, 'provider', s.provider,
    'deletionScheduledFor', o.deletion_scheduled_for,
    'entitlements', (
      select jsonb_agg(jsonb_build_object(
        'key', e.key,
        'limit', case when s.custom_entitlements ? e.key and e.key in ('clients', 'projects', 'members',
            'mcp_connections', 'agents', 'report_schedules')
          then (s.custom_entitlements ->> e.key)::integer else e.limit_value end,
        'enabled', case when s.custom_entitlements ? e.key and e.key in ('custom_agents', 'automated_support',
            'visual_workflows')
          then (s.custom_entitlements ->> e.key)::boolean else e.enabled end,
        'used', private.entitlement_usage(org, e.key)) order by e.key)
      from public.plan_entitlements e where e.plan_key = s.plan_key))
  into result
  from public.subscriptions s
  join public.subscription_plans p on p.key = s.plan_key
  join public.organisations o on o.id = s.organisation_id
  where s.organisation_id = org;
  return result;
end;
$$;

-- Limit guard: serialised per organisation and entitlement, so two requests cannot both take the
-- last place. Raised as ZB402 (mapped to HTTP 402 PLAN_LIMIT).
create function private.enforce_plan_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  ent text := tg_argv[0];
  org uuid := new.organisation_id;
  lim integer;
  used integer;
  noun text := case ent
    when 'mcp_connections' then 'MCP connections'
    when 'report_schedules' then 'active report schedules'
    when 'members' then 'members (including pending invitations)'
    else ent end;
begin
  perform pg_advisory_xact_lock(hashtext('plan:' || org::text || ':' || ent));
  if not private.subscription_active(org) then
    raise exception 'This organisation''s subscription is not active. The owner can choose a plan in Billing.'
      using errcode = 'ZB402';
  end if;
  lim := private.entitlement_limit(org, ent);
  if lim is null then
    return new;
  end if;
  if tg_table_name = 'organisation_members' then
    -- Accepting an invitation turns a counted invitation into a member: count members only.
    select count(*) into used from public.organisation_members where organisation_id = org and status = 'active';
  else
    used := private.entitlement_usage(org, ent);
  end if;
  if used >= lim then
    raise exception 'Your plan allows % %. The owner can upgrade in Billing.', lim, noun using errcode = 'ZB402';
  end if;
  return new;
end;
$$;

create function private.require_feature(org uuid, feature text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.subscription_active(org) then
    raise exception 'This organisation''s subscription is not active. The owner can choose a plan in Billing.'
      using errcode = 'ZB402';
  end if;
  if not private.entitlement_enabled(org, feature) then
    raise exception '%', case feature
      when 'visual_workflows' then 'Workflows are not included in your plan. The owner can upgrade in Billing.'
      when 'automated_support' then 'Automatic investigation is not included in your plan. The owner can upgrade in Billing.'
      else 'This feature is not included in your plan. The owner can upgrade in Billing.' end
      using errcode = 'ZB402';
  end if;
end;
$$;

create trigger plan_limit before insert on public.clients
  for each row execute function private.enforce_plan_limit('clients');
create trigger plan_limit_restore before update of status on public.clients
  for each row when (old.status = 'archived' and new.status <> 'archived')
  execute function private.enforce_plan_limit('clients');
create trigger plan_limit before insert on public.projects
  for each row execute function private.enforce_plan_limit('projects');
create trigger plan_limit_restore before update of status on public.projects
  for each row when (old.status = 'archived' and new.status <> 'archived')
  execute function private.enforce_plan_limit('projects');
create trigger plan_limit before insert on public.organisation_invitations
  for each row execute function private.enforce_plan_limit('members');
create trigger plan_limit before insert on public.organisation_members
  for each row execute function private.enforce_plan_limit('members');
create trigger plan_limit before insert on public.mcp_connections
  for each row execute function private.enforce_plan_limit('mcp_connections');
create trigger plan_limit before insert on public.agents
  for each row execute function private.enforce_plan_limit('agents');
create trigger plan_limit_restore before update of status on public.agents
  for each row when (old.status = 'archived' and new.status <> 'archived')
  execute function private.enforce_plan_limit('agents');
create trigger plan_limit before insert on public.report_schedules
  for each row when (new.active) execute function private.enforce_plan_limit('report_schedules');
create trigger plan_limit_restore before update of active on public.report_schedules
  for each row when (new.active and not old.active)
  execute function private.enforce_plan_limit('report_schedules');

-- Without custom agents, an agent must use a built-in template's instructions unchanged.
create function private.enforce_agent_plan()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  template_text text;
begin
  if private.entitlement_enabled(new.organisation_id, 'custom_agents') then
    return new;
  end if;
  select t.instructions into template_text from public.agent_templates t
  where t.id = new.template_id and t.organisation_id is null;
  if template_text is null or new.instructions is distinct from template_text then
    raise exception 'Your plan includes agents from the built-in templates only. The owner can upgrade in Billing for custom agents.'
      using errcode = 'ZB402';
  end if;
  return new;
end;
$$;
create trigger plan_feature before insert or update of template_id, instructions on public.agents
  for each row execute function private.enforce_agent_plan();

create function private.enforce_feature()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_feature(new.organisation_id, tg_argv[0]);
  return new;
end;
$$;
create trigger plan_feature before insert on public.workflows
  for each row execute function private.enforce_feature('visual_workflows');
create trigger plan_feature_activate before update of status on public.workflows
  for each row when (new.status = 'active' and old.status <> 'active')
  execute function private.enforce_feature('visual_workflows');
create trigger plan_feature before insert on public.workflow_runs
  for each row execute function private.enforce_feature('visual_workflows');
create trigger plan_feature before insert or update of auto_investigate on public.integrations
  for each row when (new.auto_investigate) execute function private.enforce_feature('automated_support');

-- Chargeable execution stops when the subscription is not active (D-061).
create function private.require_active_subscription()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not private.subscription_active(new.organisation_id) then
    raise exception 'This organisation''s subscription is not active. The owner can choose a plan in Billing.'
      using errcode = 'ZB402';
  end if;
  return new;
end;
$$;
create trigger plan_active before insert on public.agent_runs
  for each row execute function private.require_active_subscription();

-- ───────────────────────────── Data export (ZION-110) ─────────────────────────────

create table public.data_exports (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('organisation', 'account')),
  organisation_id uuid references public.organisations (id) on delete cascade,
  requested_by uuid not null references auth.users (id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'running', 'ready', 'failed', 'expired')),
  size_bytes bigint,
  sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  error text check (char_length(error) <= 500),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  check ((scope = 'organisation') = (organisation_id is not null))
);
create index data_exports_org_idx on public.data_exports (organisation_id, created_at desc);
create index data_exports_user_idx on public.data_exports (requested_by, created_at desc);
-- One export in progress per organisation or account.
create unique index data_exports_one_active on public.data_exports
  (scope, coalesce(organisation_id, requested_by)) where status in ('queued', 'running');

-- gzip-compressed JSON, deleted when the export expires (7 days).
create table private.data_export_files (
  export_id uuid primary key references public.data_exports (id) on delete cascade,
  content bytea not null
);

-- The file, for the person allowed to download it: the requester for an account export, an owner
-- for an organisation export.
create function private.export_file(p_export uuid)
returns bytea language sql stable security definer set search_path = '' as $$
  select f.content from private.data_export_files f
  join public.data_exports e on e.id = f.export_id
  where e.id = p_export and e.status = 'ready' and e.expires_at > now()
    and case e.scope
      when 'account' then e.requested_by = auth.uid()
      else private.has_org_role(e.organisation_id, '{owner}') end
$$;

-- Deletion is scheduled, not immediate: owners can cancel during the grace period (D-063).
create function private.request_organisation_deletion(org uuid, grace_days integer default 30)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  scheduled timestamptz := now() + make_interval(days => greatest(grace_days, 1));
begin
  if not private.has_org_role(org, '{owner}') then
    raise exception 'Only an owner can delete the organisation.' using errcode = '42501';
  end if;
  update public.organisations
  set deletion_requested_at = now(), deletion_requested_by = auth.uid(), deletion_scheduled_for = scheduled
  where id = org and deletion_scheduled_for is null;
  if not found then
    raise exception 'Deletion is already scheduled.' using errcode = '23505';
  end if;
  insert into public.audit_logs (organisation_id, actor_id, action, target_type, target_id, metadata)
  values (org, auth.uid(), 'organisation.deletion_requested', 'organisations', org,
    jsonb_build_object('scheduledFor', scheduled));
  return scheduled;
end;
$$;

create function private.cancel_organisation_deletion(org uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_org_role(org, '{owner}') then
    raise exception 'Only an owner can cancel the deletion.' using errcode = '42501';
  end if;
  update public.organisations
  set deletion_requested_at = null, deletion_requested_by = null, deletion_scheduled_for = null
  where id = org and deletion_scheduled_for is not null;
  insert into public.audit_logs (organisation_id, actor_id, action, target_type, target_id)
  values (org, auth.uid(), 'organisation.deletion_cancelled', 'organisations', org);
end;
$$;

-- Retention (D-064): operational history older than the organisation's retention_days. Business
-- records (clients, projects, tickets, knowledge, conversations) and cost history are kept until
-- deleted. Audit entries of deleted organisations are kept 90 days for incident response.
create function private.apply_retention()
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
  where a.organisation_id = o.id and a.created_at < now() - make_interval(days => o.retention_days);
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

-- Append-only tables keep their rows when a person's account is deleted, but their references to
-- that person are cleared (ON DELETE SET NULL). That cascade is an UPDATE, which the append-only
-- guard refused, so no one with usage, comments or published versions could delete their account.
-- The guard now allows an update that only clears values, made by the database itself (referential
-- actions run as the table owner), never by a signed-in session.
create or replace function private.prevent_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and current_user not in ('authenticated', 'anon') and not exists (
    select 1 from jsonb_each(to_jsonb(new)) n
    where n.value is distinct from (to_jsonb(old) -> n.key) and n.value <> 'null'::jsonb
  ) then
    return new;
  end if;
  raise exception '% on %.% is not allowed: table is append-only', tg_op, tg_table_schema, tg_table_name
    using errcode = 'insufficient_privilege';
end;
$$;

-- ───────────────────────────── Feature flags and private beta (ZION-113) ─────────────────────────────

create table public.feature_flags (
  key text primary key check (key ~ '^[a-z][a-z0-9_.]{1,60}$'),
  description text not null default '' check (char_length(description) <= 300),
  enabled boolean not null default false,
  updated_at timestamptz not null default now()
);
create table public.organisation_feature_flags (
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  flag_key text not null references public.feature_flags (key) on delete cascade,
  enabled boolean not null,
  primary key (organisation_id, flag_key)
);
insert into public.feature_flags (key, description, enabled) values
  ('signup.invite_only', 'Private beta: only invited email addresses can create an account.', false),
  ('billing.self_serve', 'Owners can buy plans through checkout. Off: plans are arranged with the team.', true),
  ('reports.ai_summary', 'Reports may include an AI summary checked against the computed facts.', true);

create function private.feature_enabled(flag text, org uuid default null)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select o.enabled from public.organisation_feature_flags o where o.organisation_id = org and o.flag_key = flag),
    (select f.enabled from public.feature_flags f where f.key = flag),
    false)
$$;

create table public.beta_invitations (
  email text primary key check (email = lower(email) and char_length(email) between 3 and 320),
  note text not null default '' check (char_length(note) <= 300),
  invited_at timestamptz not null default now(),
  used_at timestamptz
);

-- During an invite-only beta, sign-up needs a beta invitation or a pending organisation invitation.
create function private.guard_signup()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  addr text := lower(coalesce(new.email, ''));
begin
  if not private.feature_enabled('signup.invite_only') then
    return new;
  end if;
  if exists (select 1 from public.beta_invitations b where b.email = addr) then
    update public.beta_invitations set used_at = coalesce(used_at, now()) where email = addr;
    return new;
  end if;
  if exists (select 1 from public.organisation_invitations i where lower(i.email) = addr
      and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()) then
    return new;
  end if;
  raise exception 'Sign-up is by invitation during the private beta.' using errcode = 'ZB403';
end;
$$;
create trigger guard_signup before insert on auth.users
  for each row execute function private.guard_signup();

create table public.feedback (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid references public.organisations (id) on delete set null,
  user_id uuid references auth.users (id) on delete set null,
  kind text not null check (kind in ('bug', 'idea', 'praise', 'other')),
  message text not null check (char_length(message) between 1 and 4000),
  page text check (char_length(page) <= 300),
  rating integer check (rating between 1 and 5),
  created_at timestamptz not null default now()
);
create index feedback_created_idx on public.feedback (created_at desc);

-- ───────────────────────────── Notifications ─────────────────────────────

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in
  ('approval.requested', 'run.failed', 'run.completed', 'workflow.message', 'billing.notice',
   'report.ready', 'export.ready'));
alter table public.notification_preferences drop constraint notification_preferences_kind_check;
alter table public.notification_preferences add constraint notification_preferences_kind_check check (kind in
  ('approval.requested', 'run.failed', 'run.completed', 'workflow.message', 'billing.notice',
   'report.ready', 'export.ready'));

-- ───────────────────────────── Triggers, audit, privileges, RLS ─────────────────────────────

create trigger set_updated_at before update on public.subscriptions
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.report_schedules
  for each row execute function private.set_updated_at();
create trigger append_only before update on public.billing_events
  for each row execute function private.prevent_mutation();
create trigger append_only before update on public.reports
  for each row execute function private.prevent_mutation();

create trigger audit after insert or update on public.subscriptions
  for each row execute function private.audit_change();
create trigger audit after insert or update or delete on public.report_schedules
  for each row execute function private.audit_change();
create trigger audit after insert or delete on public.reports
  for each row execute function private.audit_change();
-- Account exports belong to no organisation, and the audit log is per organisation.
create trigger audit after insert on public.data_exports
  for each row when (new.organisation_id is not null) execute function private.audit_change();

grant select on public.subscription_plans, public.plan_entitlements, public.feature_flags to authenticated;
grant select (organisation_id, plan_key, status, provider, trial_ends_at, current_period_end, grace_ends_at,
  cancel_at_period_end, custom_entitlements, created_at, updated_at) on public.subscriptions to authenticated;
grant select (id, organisation_id, plan_key, provider, status, created_at, completed_at)
  on public.billing_checkouts to authenticated;
grant select (id, provider, event_type, organisation_id, occurred_at, received_at, outcome, detail)
  on public.billing_events to authenticated;
grant select, delete on public.report_schedules to authenticated;
grant insert (organisation_id, project_id, name, frequency, time_of_day, timezone, day_of_week, day_of_month,
  recipients, ai_summary, active, next_run_at, created_by) on public.report_schedules to authenticated;
grant update (name, frequency, time_of_day, timezone, day_of_week, day_of_month, recipients, ai_summary, active,
  next_run_at) on public.report_schedules to authenticated;
grant select, delete on public.reports to authenticated;
grant select on public.data_exports to authenticated;
grant insert (scope, organisation_id, requested_by) on public.data_exports to authenticated;
grant select on public.organisation_feature_flags to authenticated;
grant select, insert on public.feedback to authenticated;
grant all on public.subscription_plans, public.plan_entitlements, public.subscriptions, public.billing_checkouts,
  public.billing_events, public.report_schedules, public.reports, public.data_exports, public.feature_flags,
  public.organisation_feature_flags, public.beta_invitations, public.feedback to service_role;
grant all on private.data_export_files to service_role;

grant execute on function private.subscription_active(uuid), private.entitlement_limit(uuid, text),
  private.entitlement_enabled(uuid, text), private.entitlement_usage(uuid, text),
  private.organisation_plan(uuid), private.require_feature(uuid, text), private.export_file(uuid),
  private.request_organisation_deletion(uuid, integer), private.cancel_organisation_deletion(uuid),
  private.feature_enabled(text, uuid) to authenticated, service_role;
grant execute on function private.apply_retention() to service_role;

alter table public.subscription_plans enable row level security;
alter table public.plan_entitlements enable row level security;
alter table public.subscriptions enable row level security;
alter table public.billing_checkouts enable row level security;
alter table public.billing_events enable row level security;
alter table public.report_schedules enable row level security;
alter table public.reports enable row level security;
alter table public.data_exports enable row level security;
alter table public.feature_flags enable row level security;
alter table public.organisation_feature_flags enable row level security;
alter table public.beta_invitations enable row level security;
alter table public.feedback enable row level security;

create policy subscription_plans_select on public.subscription_plans for select to authenticated using (active);
create policy plan_entitlements_select on public.plan_entitlements for select to authenticated using (true);
create policy subscriptions_select on public.subscriptions for select to authenticated
  using (private.has_org_role(organisation_id, '{owner}'));
create policy billing_checkouts_select on public.billing_checkouts for select to authenticated
  using (private.has_org_role(organisation_id, '{owner}'));
create policy billing_events_select on public.billing_events for select to authenticated
  using (organisation_id is not null and private.has_org_role(organisation_id, '{owner}'));

create policy report_schedules_select on public.report_schedules for select to authenticated
  using (private.can_access_project(project_id));
create policy report_schedules_insert on public.report_schedules for insert to authenticated
  with check (created_by = auth.uid() and private.can_manage_project(project_id));
create policy report_schedules_update on public.report_schedules for update to authenticated
  using (private.can_manage_project(project_id)) with check (private.can_manage_project(project_id));
create policy report_schedules_delete on public.report_schedules for delete to authenticated
  using (private.can_manage_project(project_id));
create policy reports_select on public.reports for select to authenticated
  using (private.can_access_project(project_id));
create policy reports_delete on public.reports for delete to authenticated
  using (private.can_manage_project(project_id));

create policy data_exports_select on public.data_exports for select to authenticated
  using (case scope when 'account' then requested_by = auth.uid()
    else private.has_org_role(organisation_id, '{owner}') end);
create policy data_exports_insert on public.data_exports for insert to authenticated
  with check (requested_by = auth.uid() and case scope when 'account' then organisation_id is null
    else private.has_org_role(organisation_id, '{owner}') end);

create policy feature_flags_select on public.feature_flags for select to authenticated using (true);
create policy organisation_feature_flags_select on public.organisation_feature_flags for select to authenticated
  using (private.is_org_member(organisation_id));
create policy feedback_select on public.feedback for select to authenticated using (user_id = auth.uid());
create policy feedback_insert on public.feedback for insert to authenticated
  with check (user_id = auth.uid() and (organisation_id is null or private.is_org_member(organisation_id)));
