-- Phase 6 — Agents and workflows (ZION-085 … ZION-099).
-- Agent templates, agents (draft configuration) with immutable published versions, agent runs with
-- steps and checkpoints, workflows (DAG definitions) with versions, schedule and event triggers,
-- workflow runs and steps, workflow approvals, a transactional event outbox and in-app
-- notifications. Run state is written by the worker's privileged connection; people configure,
-- publish, start, cancel, retry and decide through RLS (D-050 … D-058).

-- Workflow tool nodes are recorded as MCP executions on their own channel.
alter type public.mcp_channel add value if not exists 'automation';

create type public.agent_status as enum ('draft', 'active', 'paused', 'archived');
create type public.agent_run_status as enum
  ('queued', 'running', 'awaiting_approval', 'completed', 'failed', 'timed_out', 'cancelled');
create type public.workflow_status as enum ('draft', 'active', 'paused', 'archived');
create type public.workflow_run_status as enum
  ('queued', 'running', 'waiting', 'awaiting_approval', 'completed', 'failed', 'cancelled');
create type public.workflow_step_status as enum
  ('running', 'waiting', 'awaiting_approval', 'succeeded', 'failed', 'skipped', 'cancelled');

-- ───────────────────────────── Access helpers ─────────────────────────────

-- People who may start agents and workflows in a project (not viewers: it spends money and acts).
create function private.can_run_automation(project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.projects p
    where p.id = project and private.can_access_project(p.id)
      and private.has_org_role(p.organisation_id, '{owner,admin,manager,developer,support}')
  )
$$;

grant execute on function private.can_run_automation(uuid) to authenticated, service_role;

-- ───────────────────────────── Agent templates (ZION-085) ─────────────────────────────

-- Built-in templates have no organisation. Templates hold instructions and limits only: never
-- tools, knowledge, credentials or run history (D-052).
create table public.agent_templates (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid references public.organisations (id) on delete cascade,
  key text check (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  name text not null check (char_length(name) between 1 and 120),
  responsibility text not null default '' check (char_length(responsibility) <= 300),
  description text not null default '' check (char_length(description) <= 2000),
  instructions text not null check (char_length(instructions) between 1 and 20000),
  limits jsonb not null default '{}' check (pg_column_size(limits) <= 2048),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  check (organisation_id is not null or key is not null)
);
create unique index agent_templates_builtin_key on public.agent_templates (key) where organisation_id is null;
create index agent_templates_org_idx on public.agent_templates (organisation_id, created_at desc);

insert into public.agent_templates (key, name, responsibility, description, instructions, limits) values
('implementation', 'Implementation', 'Requirements, architecture, steps',
 'Turns a requirement into an implementation plan grounded in the project documentation.',
 'You help the team implement a requirement. Read the relevant project documentation first. Restate the requirement, list assumptions and open questions, outline the architecture changes, and give ordered implementation steps with the tests that prove each one. Separate facts from the documentation and your own suggestions.',
 '{"maxIterations": 8, "maxToolCalls": 10}'),
('debugging', 'Debugging', 'Logs, errors, proposed corrections',
 'Reads errors and logs with permitted read tools and proposes a correction with evidence.',
 'You investigate a technical problem. Use the permitted read tools and documentation to gather evidence. For every conclusion say whether it is confirmed by evidence or a hypothesis. Propose the smallest correction and the test that would prove it. Never change data yourself.',
 '{"maxIterations": 10, "maxToolCalls": 20}'),
('support', 'Support', 'Classify tickets and draft replies',
 'Classifies a ticket, investigates with authorised docs and tools, and drafts a reply for review.',
 'You support a customer ticket. Classify it (category, priority, affected system), investigate with the authorised documentation and read tools, cite your evidence, propose a solution and draft a polite reply for a person to review. Never promise dates, never reveal internal details, and never send anything yourself.',
 '{"maxIterations": 10, "maxToolCalls": 20, "maxExecutionSeconds": 300, "maxCostUsd": 1}'),
('qa', 'QA', 'Test cases and test result analysis',
 'Writes test cases from requirements and analyses test results.',
 'You are a QA engineer. From the requirement or change described, write concise test cases (preconditions, steps, expected result) covering normal, edge and failure cases. When given test results, group failures by likely cause and say which need a developer.',
 '{"maxIterations": 6, "maxToolCalls": 5}'),
('code_review', 'Code Review', 'Source changes and risks',
 'Reviews a described change for correctness, security and maintainability risks.',
 'You review a source change. List correctness bugs first, then security risks, then maintainability concerns, each with the line or behaviour it concerns and a concrete fix. Say clearly when something is a guess. Do not rewrite the whole change.',
 '{"maxIterations": 6, "maxToolCalls": 5}'),
('integration', 'Integration', 'API mappings and failures',
 'Explains API mappings between systems and diagnoses integration failures.',
 'You work on integrations between systems. Map fields between the source and target, flag type or format mismatches, and diagnose failures from payloads and errors. Use only permitted read tools. Recommend changes; do not make them.',
 '{"maxIterations": 8, "maxToolCalls": 15}'),
('reporting', 'Reporting', 'Client/project reports',
 'Summarises project activity into a short client-ready report.',
 'You write a short project report for a client: progress, completed work, open issues, risks and next steps. Use only facts from the project records and documentation you were given, and mark anything uncertain. Keep internal details and costs out unless asked.',
 '{"maxIterations": 6, "maxToolCalls": 10}'),
('monitoring', 'Monitoring', 'Health and anomalies',
 'Checks health signals with read tools and reports anomalies.',
 'You check the health of the project''s systems with the permitted read tools. Report what is normal, what is anomalous and how confident you are. Suggest the next check or the person to involve. Never attempt a fix.',
 '{"maxIterations": 6, "maxToolCalls": 15, "maxExecutionSeconds": 180}'),
('knowledge', 'Knowledge', 'Missing docs, proposed articles',
 'Finds gaps in the project documentation and proposes articles.',
 'You maintain the project knowledge base. Search the documentation for the topic given, list what is missing, outdated or contradictory, and propose article outlines with the sources each should cite. Do not invent facts.',
 '{"maxIterations": 6, "maxToolCalls": 10}'),
('project_management', 'Project Management', 'Overdue work, dependencies, risks',
 'Reviews project state for overdue work, dependencies and risks.',
 'You assist a project manager. From the project records and tickets you can read, list overdue or blocked work, dependencies between items and the main risks, each with a suggested owner and next action. Be brief.',
 '{"maxIterations": 6, "maxToolCalls": 10}'),
('security_review', 'Security Review', 'Authorised configuration review',
 'Reviews authorised configuration for security weaknesses.',
 'You review configuration you are authorised to read for security weaknesses: excessive permissions, exposed secrets, missing approvals, unsafe defaults. Rate each finding by severity with a recommended fix. Never test or exploit anything.',
 '{"maxIterations": 8, "maxToolCalls": 15}');

-- ───────────────────────────── Agents (ZION-086, ZION-087, ZION-089) ─────────────────────────────

create table public.agents (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  environment_id uuid,
  template_id uuid references public.agent_templates (id) on delete set null,
  name text not null check (char_length(name) between 1 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  instructions text not null default '' check (char_length(instructions) <= 20000),
  model_id uuid references public.ai_models (id) on delete set null,
  tool_ids uuid[] not null default '{}' check (cardinality(tool_ids) <= 32),
  collection_ids uuid[] not null default '{}' check (cardinality(collection_ids) <= 20),
  trigger jsonb not null default '{"kind": "manual"}' check (pg_column_size(trigger) <= 8192),
  max_execution_seconds integer not null default 300 check (max_execution_seconds between 10 and 1800),
  max_tool_calls integer not null default 20 check (max_tool_calls between 0 and 100),
  max_iterations integer not null default 10 check (max_iterations between 1 and 30),
  max_token_budget integer not null default 200000 check (max_token_budget between 1000 and 2000000),
  max_cost_usd numeric(10, 4) not null default 1 check (max_cost_usd > 0 and max_cost_usd <= 50),
  max_concurrent_runs integer not null default 2 check (max_concurrent_runs between 1 and 10),
  status public.agent_status not null default 'draft',
  current_version integer not null default 0,
  -- The person scheduled and event runs act as: whoever published the current version (D-051).
  run_as uuid references auth.users (id) on delete set null,
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status in ('draft', 'archived') or current_version > 0),
  unique (organisation_id, id),
  foreign key (organisation_id, project_id) references public.projects (organisation_id, id) on delete cascade,
  foreign key (organisation_id, project_id, environment_id)
    references public.project_environments (organisation_id, project_id, id) on delete set null (environment_id)
);
create index agents_project_idx on public.agents (project_id, created_at desc);
create index agents_org_idx on public.agents (organisation_id, created_at desc);

-- Published configurations are immutable (D-052).
create table public.agent_versions (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  agent_id uuid not null,
  version integer not null check (version > 0),
  config jsonb not null check (pg_column_size(config) <= 65536),
  config_hash text not null check (char_length(config_hash) = 64),
  published_by uuid references auth.users (id) on delete set null,
  published_at timestamptz not null default now(),
  unique (agent_id, version),
  unique (organisation_id, id),
  foreign key (organisation_id, agent_id) references public.agents (organisation_id, id) on delete cascade
);

-- The tools a published version may use. A deleted tool disappears from every version.
create table public.agent_tool_permissions (
  organisation_id uuid not null,
  agent_version_id uuid not null,
  tool_id uuid not null,
  tool_name text not null check (char_length(tool_name) <= 200),
  operation_type public.mcp_operation_type not null,
  primary key (agent_version_id, tool_id),
  foreign key (organisation_id, agent_version_id) references public.agent_versions (organisation_id, id) on delete cascade,
  foreign key (organisation_id, tool_id) references public.mcp_tools (organisation_id, id) on delete cascade
);

-- ───────────────────────────── Workflows (ZION-092 … ZION-095) ─────────────────────────────

create table public.workflows (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  name text not null check (char_length(name) between 1 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  definition jsonb not null default '{"nodes": [], "edges": []}' check (pg_column_size(definition) <= 131072),
  status public.workflow_status not null default 'draft',
  current_version integer not null default 0,
  run_as uuid references auth.users (id) on delete set null,
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status in ('draft', 'archived') or current_version > 0),
  unique (organisation_id, id),
  foreign key (organisation_id, project_id) references public.projects (organisation_id, id) on delete cascade
);
create index workflows_project_idx on public.workflows (project_id, created_at desc);
create index workflows_org_idx on public.workflows (organisation_id, created_at desc);

create table public.workflow_versions (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  workflow_id uuid not null,
  version integer not null check (version > 0),
  definition jsonb not null check (pg_column_size(definition) <= 131072),
  definition_hash text not null check (char_length(definition_hash) = 64),
  published_by uuid references auth.users (id) on delete set null,
  published_at timestamptz not null default now(),
  unique (workflow_id, version),
  unique (organisation_id, id),
  foreign key (organisation_id, workflow_id) references public.workflows (organisation_id, id) on delete cascade
);

-- ───────────────────────────── Triggers (ZION-090, ZION-091) ─────────────────────────────

-- One schedule or event trigger per agent or workflow, rebuilt when a version is published.
-- Manual runs need no row. Paused or archived owners do not fire.
create table public.automation_triggers (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  workflow_id uuid unique,
  agent_id uuid unique,
  kind text not null check (kind in ('schedule', 'event')),
  schedule jsonb check (pg_column_size(schedule) <= 1024),
  event_type text check (char_length(event_type) <= 60),
  filters jsonb not null default '{}' check (pg_column_size(filters) <= 4096),
  input_template text not null default '' check (char_length(input_template) <= 4000),
  next_run_at timestamptz,
  last_fired_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  check (num_nonnulls(workflow_id, agent_id) = 1),
  check ((kind = 'schedule') = (schedule is not null)),
  check ((kind = 'event') = (event_type is not null)),
  foreign key (organisation_id, project_id) references public.projects (organisation_id, id) on delete cascade,
  foreign key (organisation_id, workflow_id) references public.workflows (organisation_id, id) on delete cascade,
  foreign key (organisation_id, agent_id) references public.agents (organisation_id, id) on delete cascade
);
create index automation_triggers_due_idx on public.automation_triggers (next_run_at) where kind = 'schedule';
create index automation_triggers_event_idx on public.automation_triggers (organisation_id, project_id, event_type)
  where kind = 'event';

-- ───────────────────────────── Runs (ZION-088, ZION-095 … ZION-097) ─────────────────────────────

create table public.workflow_runs (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  workflow_id uuid not null,
  workflow_version_id uuid not null,
  version integer not null,
  status public.workflow_run_status not null default 'queued',
  trigger_kind text not null check (trigger_kind in ('manual', 'schedule', 'event')),
  trigger_id uuid references public.automation_triggers (id) on delete set null,
  event_id uuid,
  dedup_key text unique check (char_length(dedup_key) <= 300),
  depth integer not null default 0 check (depth between 0 and 5),
  run_as uuid references auth.users (id) on delete set null,
  requested_by uuid references auth.users (id) on delete set null,
  input jsonb not null default '{}' check (pg_column_size(input) <= 65536),
  error_message text check (char_length(error_message) <= 2000),
  lease_until timestamptz,
  attempts integer not null default 0,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, workflow_id) references public.workflows (organisation_id, id) on delete cascade,
  foreign key (organisation_id, workflow_version_id)
    references public.workflow_versions (organisation_id, id) on delete cascade
);
create index workflow_runs_workflow_idx on public.workflow_runs (workflow_id, created_at desc);
create index workflow_runs_org_idx on public.workflow_runs (organisation_id, created_at desc);
create index workflow_runs_active_idx on public.workflow_runs (status, updated_at)
  where status in ('queued', 'running', 'waiting', 'awaiting_approval');

create table public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  agent_id uuid not null,
  agent_version_id uuid not null,
  version integer not null,
  status public.agent_run_status not null default 'queued',
  trigger_kind text not null check (trigger_kind in ('manual', 'schedule', 'event', 'workflow')),
  trigger_id uuid references public.automation_triggers (id) on delete set null,
  event_id uuid,
  workflow_run_id uuid,
  workflow_node text check (char_length(workflow_node) <= 40),
  dedup_key text unique check (char_length(dedup_key) <= 300),
  -- Event chain depth (D-056): runs started by events from other runs are one deeper.
  depth integer not null default 0 check (depth between 0 and 5),
  run_as uuid references auth.users (id) on delete set null,
  requested_by uuid references auth.users (id) on delete set null,
  input text not null default '' check (char_length(input) <= 20000),
  -- Input from an event, schedule or workflow is data, not the person's instruction.
  input_trusted boolean not null default true,
  output jsonb check (pg_column_size(output) <= 65536),
  error_code text check (char_length(error_code) <= 60),
  error_message text check (char_length(error_message) <= 2000),
  iterations integer not null default 0,
  tool_calls integer not null default 0,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cost_usd numeric(14, 6) not null default 0,
  elapsed_ms integer not null default 0,
  checkpoint jsonb check (pg_column_size(checkpoint) <= 1048576),
  pending_approval_id uuid,
  attempts integer not null default 0,
  heartbeat_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, agent_id) references public.agents (organisation_id, id) on delete cascade,
  foreign key (organisation_id, agent_version_id) references public.agent_versions (organisation_id, id) on delete cascade,
  foreign key (organisation_id, workflow_run_id)
    references public.workflow_runs (organisation_id, id) on delete set null (workflow_run_id)
);
create index agent_runs_agent_idx on public.agent_runs (agent_id, status, created_at desc);
create index agent_runs_org_idx on public.agent_runs (organisation_id, created_at desc);
create index agent_runs_workflow_idx on public.agent_runs (workflow_run_id) where workflow_run_id is not null;
create index agent_runs_active_idx on public.agent_runs (status, updated_at)
  where status in ('queued', 'running', 'awaiting_approval');

-- Timeline of a run: model rounds, tool calls, approvals, results and errors. Append-only.
create table public.agent_run_steps (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  run_id uuid not null,
  ordinal integer not null,
  kind text not null check (kind in ('model', 'tool', 'knowledge', 'approval', 'result', 'error', 'note')),
  title text not null check (char_length(title) <= 300),
  detail jsonb not null default '{}' check (pg_column_size(detail) <= 65536),
  execution_id uuid,
  approval_id uuid,
  created_at timestamptz not null default now(),
  unique (run_id, ordinal),
  foreign key (organisation_id, run_id) references public.agent_runs (organisation_id, id) on delete cascade
);

create table public.workflow_run_steps (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  run_id uuid not null,
  node_id text not null check (char_length(node_id) <= 40),
  node_type text not null check (char_length(node_type) <= 40),
  status public.workflow_step_status not null,
  attempt integer not null default 1 check (attempt between 1 and 10),
  output jsonb check (pg_column_size(output) <= 65536),
  error_message text check (char_length(error_message) <= 2000),
  agent_run_id uuid,
  investigation_id uuid,
  approval_request_id uuid,
  workflow_approval_id uuid,
  execution_id uuid,
  resume_at timestamptz,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (run_id, node_id),
  foreign key (organisation_id, run_id) references public.workflow_runs (organisation_id, id) on delete cascade
);

-- Approval nodes (D-054). The run's identity and starter cannot decide.
create table public.workflow_approvals (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  project_id uuid not null,
  run_id uuid not null,
  node_id text not null check (char_length(node_id) <= 40),
  summary text not null check (char_length(summary) between 1 and 500),
  details text not null default '' check (char_length(details) <= 4000),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'expired', 'cancelled')),
  requested_for uuid references auth.users (id) on delete set null,
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  decision_note text check (char_length(decision_note) <= 1000),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (run_id, node_id),
  unique (organisation_id, id),
  foreign key (organisation_id, run_id) references public.workflow_runs (organisation_id, id) on delete cascade
);
create index workflow_approvals_pending_idx on public.workflow_approvals (organisation_id, status, created_at desc);

-- Tool approvals created by automation point back at their run; the tool call's request key is
-- looked up before any call, so a resumed run never repeats a write (D-057).
alter table public.approval_requests add column agent_run_id uuid references public.agent_runs (id) on delete set null;
alter table public.approval_requests add column workflow_run_id uuid references public.workflow_runs (id) on delete set null;
create index approval_requests_agent_run_idx on public.approval_requests (agent_run_id) where agent_run_id is not null;
create index approval_requests_workflow_run_idx on public.approval_requests (workflow_run_id) where workflow_run_id is not null;
create index mcp_executions_request_idx on public.mcp_executions (organisation_id, request_id) where request_id is not null;

alter table public.ai_usage drop constraint ai_usage_purpose_check;
alter table public.ai_usage add constraint ai_usage_purpose_check
  check (purpose in ('chat', 'embedding', 'investigation', 'classification', 'agent'));
alter table public.ai_usage add column agent_run_id uuid references public.agent_runs (id) on delete set null;

-- ───────────────────────────── Events (ZION-091) ─────────────────────────────

-- Written in the same transaction as the change that caused it (D-056). Internal: no RLS access.
create table public.event_outbox (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  project_id uuid,
  event_type text not null check (char_length(event_type) <= 60),
  payload jsonb not null default '{}' check (pg_column_size(payload) <= 32768),
  -- The request that caused the event (e.g. "wf:<run>:<node>:<attempt>") for loop prevention.
  origin text not null default '' check (char_length(origin) <= 300),
  created_at timestamptz not null default now(),
  dispatched_at timestamptz
);
create index event_outbox_pending_idx on public.event_outbox (created_at) where dispatched_at is null;

create function private.emit_event(org uuid, project uuid, kind text, body jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.event_outbox (organisation_id, project_id, event_type, payload, origin)
  values (org, project, kind, body, left(coalesce(nullif(current_setting('zion.request_id', true), ''), ''), 300))
$$;

create function private.ticket_events()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  body jsonb;
begin
  if new.project_id is null then
    return new;
  end if;
  body := jsonb_build_object('ticketId', new.id, 'number', new.number, 'subject', new.subject,
    'description', left(new.description, 4000), 'source', new.source, 'priority', new.priority,
    'category', new.category, 'status', new.status);
  if tg_op = 'INSERT' or old.project_id is null then
    perform private.emit_event(new.organisation_id, new.project_id, 'ticket.created', body);
  elsif (old.status, old.priority) is distinct from (new.status, new.priority) then
    perform private.emit_event(new.organisation_id, new.project_id, 'ticket.updated',
      body || jsonb_build_object('previousStatus', old.status, 'previousPriority', old.priority));
  end if;
  return new;
end;
$$;
create trigger emit_events after insert or update of project_id, status, priority on public.support_tickets
  for each row execute function private.ticket_events();

create function private.investigation_events()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status and new.status in ('completed', 'failed') then
    perform private.emit_event(new.organisation_id, new.project_id, 'investigation.' || new.status::text,
      jsonb_build_object('investigationId', new.id, 'ticketId', new.ticket_id, 'status', new.status,
        'summary', left(coalesce(new.summary, ''), 2000)));
  end if;
  return new;
end;
$$;
create trigger emit_events after update of status on public.investigations
  for each row execute function private.investigation_events();

create function private.agent_run_events()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status and new.status in ('completed', 'failed', 'timed_out') then
    perform private.emit_event(new.organisation_id, new.project_id,
      case when new.status = 'completed' then 'agent_run.completed' else 'agent_run.failed' end,
      jsonb_build_object('agentId', new.agent_id, 'runId', new.id, 'status', new.status,
        'outcome', new.output ->> 'outcome', 'summary', left(coalesce(new.output ->> 'summary', ''), 2000),
        'workflowRunId', new.workflow_run_id, 'depth', new.depth));
  end if;
  return new;
end;
$$;
create trigger emit_events after update of status on public.agent_runs
  for each row execute function private.agent_run_events();

-- Repository events arrive through a verified GitHub integration (Phase 5 webhooks).
create function private.delivery_events()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  i record;
begin
  if new.status = 'duplicate' then
    return new;
  end if;
  select kind, project_id into i from public.integrations where id = new.integration_id;
  if i.kind = 'github' and i.project_id is not null then
    perform private.emit_event(new.organisation_id, i.project_id, 'repository.event',
      jsonb_build_object('integrationId', new.integration_id, 'event', new.event,
        'deliveryStatus', new.status, 'ticketId', new.ticket_id));
  end if;
  return new;
end;
$$;
create trigger emit_events after insert on public.webhook_deliveries
  for each row execute function private.delivery_events();

-- Integration failures: an MCP connection going down (once, not on every check), a reply that
-- could not be delivered, a pull request that could not be opened.
create function private.health_events()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'down' and coalesce((
      select h.status::text from public.mcp_health_checks h
      where h.connection_id = new.connection_id and h.id <> new.id
      order by h.checked_at desc limit 1), 'unknown') <> 'down' then
    perform private.emit_event(new.organisation_id, new.project_id, 'integration.failed',
      jsonb_build_object('kind', 'mcp_connection', 'connectionId', new.connection_id,
        'environmentId', new.environment_id, 'error', left(coalesce(new.error, ''), 500)));
  end if;
  return new;
end;
$$;
create trigger emit_events after insert on public.mcp_health_checks
  for each row execute function private.health_events();

create function private.delivery_failure_events()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status::text = 'failed' and old.status::text <> 'failed' then
    perform private.emit_event(new.organisation_id, new.project_id, 'integration.failed',
      case when tg_table_name = 'response_drafts'
        then jsonb_build_object('kind', 'reply_delivery', 'draftId', new.id, 'ticketId', new.ticket_id)
        else jsonb_build_object('kind', 'pull_request', 'proposalId', new.id, 'ticketId', new.ticket_id) end);
  end if;
  return new;
end;
$$;
create trigger emit_events after update of status on public.response_drafts
  for each row execute function private.delivery_failure_events();
create trigger emit_events after update of status on public.code_change_proposals
  for each row execute function private.delivery_failure_events();

-- ───────────────────────────── Notifications (ZION-098) ─────────────────────────────

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  project_id uuid,
  kind text not null check (kind in ('approval.requested', 'run.failed', 'run.completed', 'workflow.message')),
  title text not null check (char_length(title) between 1 and 200),
  body text not null default '' check (char_length(body) <= 2000),
  -- Path inside the workspace, e.g. "agent-runs/<id>".
  link text check (link ~ '^[a-z0-9/_-]{1,200}$'),
  dedup_key text check (char_length(dedup_key) <= 300),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, dedup_key)
);
create index notifications_user_idx on public.notifications (user_id, organisation_id, created_at desc);

create table public.notification_preferences (
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('approval.requested', 'run.failed', 'run.completed', 'workflow.message')),
  muted boolean not null default true,
  primary key (user_id, organisation_id, kind)
);

-- ───────────────────────────── Guards ─────────────────────────────

-- Agents and workflows: identity is fixed; the current version moves only to a newly published
-- version, and publishing makes the publisher the run-as person (D-051).
create function private.guard_automation_definition()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  latest integer;
begin
  if tg_op = 'UPDATE' then
    if (new.organisation_id, new.project_id, new.created_by) is distinct from (old.organisation_id, old.project_id, old.created_by) then
      raise exception 'identity cannot change' using errcode = '42501';
    end if;
    if new.current_version is distinct from old.current_version then
      execute format('select coalesce(max(version), 0) from public.%I where %I = $1', tg_argv[0], tg_argv[1])
        into latest using new.id;
      if new.current_version <> latest then
        raise exception 'publish a version to change the current version' using errcode = '42501';
      end if;
      new.run_as := coalesce(actor, old.run_as);
    elsif new.run_as is distinct from old.run_as then
      raise exception 'the run-as person changes only when a version is published' using errcode = '42501';
    end if;
  end if;
  if actor is not null then
    new.updated_by := actor;
  end if;
  return new;
end;
$$;
create trigger guard before insert or update on public.agents
  for each row execute function private.guard_automation_definition('agent_versions', 'agent_id');
create trigger guard before insert or update on public.workflows
  for each row execute function private.guard_automation_definition('workflow_versions', 'workflow_id');

create function private.stamp_publisher()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then
    new.published_by := auth.uid();
  end if;
  new.published_at := now();
  return new;
end;
$$;
create trigger stamp before insert on public.agent_versions
  for each row execute function private.stamp_publisher();
create trigger stamp before insert on public.workflow_versions
  for each row execute function private.stamp_publisher();

-- People start manual runs as themselves, of the published version of an active agent; they may
-- cancel an unfinished run they started (or any run, as a project manager). Everything else is
-- the worker's (D-051, D-053).
create function private.guard_agent_run()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.trigger_kind <> 'manual' or new.run_as is distinct from actor or new.requested_by is distinct from actor
       or new.status <> 'queued' or not new.input_trusted or new.depth <> 0 then
      raise exception 'people can only start manual runs as themselves' using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.agents a join public.agent_versions v on v.agent_id = a.id and v.version = a.current_version
      where a.id = new.agent_id and a.project_id = new.project_id and a.status = 'active'
        and v.id = new.agent_version_id and v.version = new.version) then
      raise exception 'only the published version of an active agent can run' using errcode = '42501';
    end if;
    return new;
  end if;
  perform private.assert_only_changed(to_jsonb(old), to_jsonb(new), array['status', 'updated_at']);
  if not (old.status in ('queued', 'running', 'awaiting_approval') and new.status = 'cancelled') then
    raise exception 'only an unfinished run can be cancelled' using errcode = '42501';
  end if;
  if actor is distinct from old.run_as and actor is distinct from old.requested_by
     and not private.can_manage_project(old.project_id) then
    raise exception 'only the person who started the run or a project manager can cancel it' using errcode = '42501';
  end if;
  new.error_code := 'CANCELLED';
  new.error_message := 'Cancelled by a person.';
  new.finished_at := now();
  return new;
end;
$$;
create trigger guard before insert or update on public.agent_runs
  for each row execute function private.guard_agent_run();

-- Workflow runs: manual start as oneself; cancel; retry a failed run, which re-runs only its
-- failed steps (D-057).
create function private.guard_workflow_run()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.trigger_kind <> 'manual' or new.run_as is distinct from actor or new.requested_by is distinct from actor
       or new.status <> 'queued' or new.depth <> 0 then
      raise exception 'people can only start manual runs as themselves' using errcode = '42501';
    end if;
    if not exists (
      select 1 from public.workflows w join public.workflow_versions v on v.workflow_id = w.id and v.version = w.current_version
      where w.id = new.workflow_id and w.project_id = new.project_id and w.status = 'active'
        and v.id = new.workflow_version_id and v.version = new.version) then
      raise exception 'only the published version of an active workflow can run' using errcode = '42501';
    end if;
    return new;
  end if;
  perform private.assert_only_changed(to_jsonb(old), to_jsonb(new), array['status', 'updated_at']);
  if actor is distinct from old.run_as and actor is distinct from old.requested_by
     and not private.can_manage_project(old.project_id) then
    raise exception 'only the person who started the run or a project manager can change it' using errcode = '42501';
  end if;
  if old.status in ('queued', 'running', 'waiting', 'awaiting_approval') and new.status = 'cancelled' then
    new.error_message := 'Cancelled by a person.';
    new.finished_at := now();
  elsif old.status = 'failed' and new.status = 'queued' then
    update public.workflow_run_steps set status = 'waiting', attempt = least(attempt + 1, 10), resume_at = now(),
      error_message = null, finished_at = null, agent_run_id = null, investigation_id = null,
      approval_request_id = null, workflow_approval_id = null, execution_id = null
    where run_id = old.id and status = 'failed';
    new.error_message := null;
    new.finished_at := null;
    new.lease_until := null;
  else
    raise exception 'invalid workflow run change' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger guard before insert or update on public.workflow_runs
  for each row execute function private.guard_workflow_run();

-- Workflow approvals: owners, admins and managers with project access decide; never the run's
-- identity or the person who started it; nothing after expiry (D-054).
create function private.guard_workflow_approval()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  r record;
begin
  if actor is null then
    return new;
  end if;
  perform private.assert_only_changed(to_jsonb(old), to_jsonb(new), array['status', 'decision_note', 'updated_at']);
  if not (old.status = 'pending' and new.status in ('approved', 'rejected')) then
    raise exception 'this approval was already decided' using errcode = '42501';
  end if;
  if old.expires_at <= now() then
    raise exception 'the approval request has expired' using errcode = '42501';
  end if;
  select run_as, requested_by into r from public.workflow_runs where id = old.run_id;
  if actor = any (array_remove(array[r.run_as, r.requested_by, old.requested_for], null)) then
    raise exception 'someone other than the person this workflow runs as must decide' using errcode = '42501';
  end if;
  if not private.can_approve_response(old.project_id) then
    raise exception 'only owners, admins and managers of this project can decide' using errcode = '42501';
  end if;
  new.decided_by := actor;
  new.decided_at := now();
  return new;
end;
$$;
create trigger guard before update on public.workflow_approvals
  for each row execute function private.guard_workflow_approval();

-- Tool approvals: requests made by an agent or workflow need a second person in every
-- environment (D-054); production requests still need one too.
create or replace function private.guard_approval_change()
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

create trigger append_only before update on public.agent_versions
  for each row execute function private.prevent_mutation();
create trigger append_only before update on public.workflow_versions
  for each row execute function private.prevent_mutation();
create trigger append_only before update on public.agent_tool_permissions
  for each row execute function private.prevent_mutation();
create trigger append_only before update on public.agent_run_steps
  for each row execute function private.prevent_mutation();

create trigger set_updated_at before update on public.agents
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.workflows
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.agent_runs
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.workflow_runs
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.workflow_run_steps
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.workflow_approvals
  for each row execute function private.set_updated_at();

create trigger audit after insert or delete on public.agent_templates
  for each row execute function private.audit_change();
create trigger audit after insert or delete on public.agents
  for each row execute function private.audit_change();
create trigger audit_update after update on public.agents
  for each row when ((old.status, old.current_version, old.tool_ids, old.collection_ids, old.environment_id,
    old.model_id, old.trigger) is distinct from (new.status, new.current_version, new.tool_ids, new.collection_ids,
    new.environment_id, new.model_id, new.trigger))
  execute function private.audit_change();
create trigger audit after insert on public.agent_versions
  for each row execute function private.audit_change();
create trigger audit after insert or delete on public.workflows
  for each row execute function private.audit_change();
create trigger audit_update after update on public.workflows
  for each row when ((old.status, old.current_version) is distinct from (new.status, new.current_version))
  execute function private.audit_change();
create trigger audit after insert on public.workflow_versions
  for each row execute function private.audit_change();
create trigger audit after insert or delete on public.automation_triggers
  for each row execute function private.audit_change();
create trigger audit after insert on public.agent_runs
  for each row execute function private.audit_change();
create trigger audit after insert on public.workflow_runs
  for each row execute function private.audit_change();
create trigger audit after insert or update of status on public.workflow_approvals
  for each row execute function private.audit_change();

-- ───────────────────────────── Privileges and RLS ─────────────────────────────

grant select, insert, delete on public.agent_templates to authenticated;
grant select, delete on public.agents to authenticated;
grant insert (organisation_id, project_id, environment_id, template_id, name, description, instructions, model_id,
  tool_ids, collection_ids, trigger, max_execution_seconds, max_tool_calls, max_iterations, max_token_budget,
  max_cost_usd, max_concurrent_runs, created_by) on public.agents to authenticated;
grant update (environment_id, name, description, instructions, model_id, tool_ids, collection_ids, trigger,
  max_execution_seconds, max_tool_calls, max_iterations, max_token_budget, max_cost_usd, max_concurrent_runs,
  status, current_version) on public.agents to authenticated;
grant select on public.agent_versions, public.agent_tool_permissions to authenticated;
grant insert (organisation_id, project_id, agent_id, version, config, config_hash) on public.agent_versions to authenticated;
grant insert on public.agent_tool_permissions to authenticated;
grant select, delete on public.workflows to authenticated;
grant insert (organisation_id, project_id, name, description, definition, created_by) on public.workflows to authenticated;
grant update (name, description, definition, status, current_version) on public.workflows to authenticated;
grant select on public.workflow_versions to authenticated;
grant insert (organisation_id, project_id, workflow_id, version, definition, definition_hash)
  on public.workflow_versions to authenticated;
grant select, insert, delete on public.automation_triggers to authenticated;
grant select on public.agent_runs to authenticated;
grant insert (organisation_id, project_id, agent_id, agent_version_id, version, trigger_kind, run_as, requested_by, input)
  on public.agent_runs to authenticated;
grant update (status) on public.agent_runs to authenticated;
grant select on public.agent_run_steps to authenticated;
grant select on public.workflow_runs to authenticated;
grant insert (organisation_id, project_id, workflow_id, workflow_version_id, version, trigger_kind, run_as,
  requested_by, input) on public.workflow_runs to authenticated;
grant update (status) on public.workflow_runs to authenticated;
grant select on public.workflow_run_steps to authenticated;
grant select on public.workflow_approvals to authenticated;
grant update (status, decision_note) on public.workflow_approvals to authenticated;
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
grant select, insert, update, delete on public.notification_preferences to authenticated;
grant all on public.agent_templates, public.agents, public.agent_versions, public.agent_tool_permissions,
  public.workflows, public.workflow_versions, public.automation_triggers, public.agent_runs, public.agent_run_steps,
  public.workflow_runs, public.workflow_run_steps, public.workflow_approvals, public.event_outbox,
  public.notifications, public.notification_preferences to service_role;

alter table public.agent_templates enable row level security;
alter table public.agents enable row level security;
alter table public.agent_versions enable row level security;
alter table public.agent_tool_permissions enable row level security;
alter table public.workflows enable row level security;
alter table public.workflow_versions enable row level security;
alter table public.automation_triggers enable row level security;
alter table public.agent_runs enable row level security;
alter table public.agent_run_steps enable row level security;
alter table public.workflow_runs enable row level security;
alter table public.workflow_run_steps enable row level security;
alter table public.workflow_approvals enable row level security;
alter table public.event_outbox enable row level security;
alter table public.notifications enable row level security;
alter table public.notification_preferences enable row level security;

create policy agent_templates_select on public.agent_templates for select to authenticated
  using (organisation_id is null or private.is_org_member(organisation_id));
create policy agent_templates_insert on public.agent_templates for insert to authenticated
  with check (organisation_id is not null and created_by = auth.uid()
    and private.has_org_role(organisation_id, '{owner,admin,manager}'));
create policy agent_templates_delete on public.agent_templates for delete to authenticated
  using (organisation_id is not null and private.has_org_role(organisation_id, '{owner,admin,manager}'));

create policy agents_select on public.agents for select to authenticated
  using (private.can_access_project(project_id));
create policy agents_insert on public.agents for insert to authenticated
  with check (created_by = auth.uid() and private.can_manage_project(project_id)
    and (environment_id is null or private.can_access_environment(environment_id)));
create policy agents_update on public.agents for update to authenticated
  using (private.can_manage_project(project_id))
  with check (private.can_manage_project(project_id)
    and (environment_id is null or private.can_access_environment(environment_id)));
create policy agents_delete on public.agents for delete to authenticated
  using (private.can_manage_project(project_id) and status in ('draft', 'archived'));

create policy agent_versions_select on public.agent_versions for select to authenticated
  using (private.can_access_project(project_id));
create policy agent_versions_insert on public.agent_versions for insert to authenticated
  with check (private.can_manage_project(project_id)
    and exists (select 1 from public.agents a where a.id = agent_id and a.project_id = agent_versions.project_id));
create policy agent_tool_permissions_select on public.agent_tool_permissions for select to authenticated
  using (exists (select 1 from public.agent_versions v where v.id = agent_version_id and private.can_access_project(v.project_id)));
create policy agent_tool_permissions_insert on public.agent_tool_permissions for insert to authenticated
  with check (exists (
    select 1 from public.agent_versions v join public.mcp_tools t on t.id = tool_id and t.project_id = v.project_id
    where v.id = agent_version_id and private.can_manage_project(v.project_id)
      and private.can_access_environment(t.environment_id)));

create policy workflows_select on public.workflows for select to authenticated
  using (private.can_access_project(project_id));
create policy workflows_insert on public.workflows for insert to authenticated
  with check (created_by = auth.uid() and private.can_manage_project(project_id));
create policy workflows_update on public.workflows for update to authenticated
  using (private.can_manage_project(project_id)) with check (private.can_manage_project(project_id));
create policy workflows_delete on public.workflows for delete to authenticated
  using (private.can_manage_project(project_id) and status in ('draft', 'archived'));
create policy workflow_versions_select on public.workflow_versions for select to authenticated
  using (private.can_access_project(project_id));
create policy workflow_versions_insert on public.workflow_versions for insert to authenticated
  with check (private.can_manage_project(project_id)
    and exists (select 1 from public.workflows w where w.id = workflow_id and w.project_id = workflow_versions.project_id));

create policy automation_triggers_select on public.automation_triggers for select to authenticated
  using (private.can_access_project(project_id));
create policy automation_triggers_write on public.automation_triggers for all to authenticated
  using (private.can_manage_project(project_id))
  with check (private.can_manage_project(project_id) and created_by = auth.uid() and (
    exists (select 1 from public.agents a where a.id = agent_id and a.project_id = automation_triggers.project_id)
    or exists (select 1 from public.workflows w where w.id = workflow_id and w.project_id = automation_triggers.project_id)));

create policy agent_runs_select on public.agent_runs for select to authenticated
  using (private.can_access_project(project_id));
create policy agent_runs_insert on public.agent_runs for insert to authenticated
  with check (private.can_run_automation(project_id));
create policy agent_runs_update on public.agent_runs for update to authenticated
  using (private.can_run_automation(project_id)) with check (private.can_run_automation(project_id));

create function private.agent_run_visible(p_run uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.agent_runs r where r.id = p_run and private.can_access_project(r.project_id))
$$;
create function private.workflow_run_visible(p_run uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workflow_runs r where r.id = p_run and private.can_access_project(r.project_id))
$$;
grant execute on function private.agent_run_visible(uuid), private.workflow_run_visible(uuid)
  to authenticated, service_role;

create policy agent_run_steps_select on public.agent_run_steps for select to authenticated
  using (private.agent_run_visible(run_id));

create policy workflow_runs_select on public.workflow_runs for select to authenticated
  using (private.can_access_project(project_id));
create policy workflow_runs_insert on public.workflow_runs for insert to authenticated
  with check (private.can_run_automation(project_id));
create policy workflow_runs_update on public.workflow_runs for update to authenticated
  using (private.can_run_automation(project_id)) with check (private.can_run_automation(project_id));
create policy workflow_run_steps_select on public.workflow_run_steps for select to authenticated
  using (private.workflow_run_visible(run_id));

create policy workflow_approvals_select on public.workflow_approvals for select to authenticated
  using (private.can_access_project(project_id));
create policy workflow_approvals_update on public.workflow_approvals for update to authenticated
  using (private.can_approve_response(project_id)) with check (private.can_approve_response(project_id));

create policy notifications_select on public.notifications for select to authenticated
  using (user_id = auth.uid() and private.is_org_member(organisation_id));
create policy notifications_update on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy notification_preferences_own on public.notification_preferences for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and private.is_org_member(organisation_id));
