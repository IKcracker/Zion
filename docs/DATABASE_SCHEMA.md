# Database schema

PostgreSQL on Supabase (Postgres 17 locally). All schema changes are SQL migrations in
`supabase/migrations`, named `<YYYYMMDDHHMMSS>_<snake_name>.sql`. Create a migration with
`pnpm db:new <name>`.

## Standards (blueprint §49)

- `id uuid primary key default gen_random_uuid()`.
- `organisation_id uuid not null` on every tenant-owned table; `project_id` on project-owned tables;
  `environment_id` where applicable.
- Composite foreign keys (e.g. `(organisation_id, project_id)`) so a row cannot reference another
  tenant's parent.
- `created_at` / `updated_at timestamptz not null default now()`. Keep `updated_at` current with
  the `private.set_updated_at()` trigger.
- `created_by` / `updated_by` / `archived_at` where appropriate.
- Execution, audit and approval history is **append-only**, enforced with the
  `private.prevent_mutation()` trigger.
- RLS is enabled on every table in an exposed schema. Privileged workers still enforce scope
  explicitly (see SECURITY.md).
- Index organisation/project filters, statuses, timestamps and external IDs; use cursor pagination.

## Migration testing

`packages/database/src/testing.ts` → `createTestDatabase()` starts an in-process PGlite database,
installs a minimal Supabase stand-in (`auth` schema, `auth.users`, `auth.uid()`, and the roles `anon`,
`authenticated` and `service_role`), then applies every migration in order. `asUser(id, fn)` runs
queries as `authenticated` with `auth.uid() = id`, so RLS policies are exercised without Docker.
`pnpm db:check` runs the migration suite.

Keep the stand-in in step with any Supabase objects that migrations reference.

## Applied migrations

| Version          | Name                     | Contents                                                                                     |
| ---------------- | ------------------------ | -------------------------------------------------------------------------------------------- |
| `20261215000000` | `foundation`             | `private` schema (no API exposure); `private.set_updated_at()`, `private.prevent_mutation()` |
| `20261215000100` | `multitenant_foundation` | Phase 1 tenancy: see below                                                                   |
| `20261215120000` | `mcp_infrastructure`     | Phase 2 MCP, credentials, approvals: see below                                               |
| `20261215180000` | `ai_workspace`           | Phase 3 AI providers, models, conversations, usage, limits: see below                        |
| `20261216090000` | `knowledge_engine`       | Phase 4 collections, documents, chunks, vectors, citations, memory, decisions: see below     |
| `20261216150000` | `support_debugging`      | Phase 5 integrations, tickets, investigations, evidence, replies, code proposals: see below  |
| `20261217090000` | `agents_workflows`       | Phase 6 agents, versions, workflows, triggers, runs, steps, outbox, notifications: see below |

### `multitenant_foundation` (Phase 1)

- **Tables:** `profiles` (1:1 `auth.users`, created by trigger), `organisations`, `organisation_members`
  (role enum `owner|admin|manager|developer|support|viewer`, status `active|suspended`),
  `organisation_invitations` (sha256 token hash only, 7-day expiry, one pending invite per email),
  `clients`, `client_members`, `projects` (status/health enums, `code` unique per org),
  `project_members`, `project_environments` (`restricted`, `production_writes_enabled` only for
  `production`), `environment_members`, `audit_logs` (append-only).
- **Cross-tenant integrity:** child rows carry `organisation_id` and reference parents through composite
  keys `(organisation_id, id)`, so a project can never point at another organisation's client, and
  member rows must reference a member of the same organisation.
- **RLS:** enabled on every table; `anon` has no grants. Policies call `security definer` helpers in
  `private` (`member_role`, `has_org_role`, `is_org_admin`, `client_row_visible`,
  `project_row_visible`, `environment_row_visible`, `can_access_*`). Row predicates take the row's own
  columns so `INSERT … RETURNING` works for rows created in the same statement.
- **Visibility:** owners/admins see everything in the organisation; other members see clients they are
  assigned to (and all their projects) plus projects they are assigned to. Restricted environments
  (production always) are visible to owners/admins and assigned environment members only.
- **Triggers:** new user → profile; new client → creator becomes client member; new project → creator
  becomes project member + Development, Testing, UAT and restricted read-only Production environments;
  member guard (only owners change owners; last owner cannot leave or be demoted); environment guard
  (protection flags owner/admin only, `kind` immutable); generic audit trigger on 9 tables recording
  actor, action, changed column names (never values) and the request ID.
- **RPCs:** `private.create_organisation(name, slug)`, `private.accept_invitation(token)` (email must
  match the signed-in user).
- **Deferred from the blueprint inventory:** `roles`/`permissions`/`role_permissions` (system roles are
  an enum + code matrix; see D-009), `client_contacts`, `project_settings` (fields live on `projects`).

### `mcp_infrastructure` (Phase 2)

- **Enums:** `mcp_auth_type` (`none|bearer|api_key`), `mcp_connection_status`
  (`draft|active|disabled`), `mcp_health_status` (`unknown|healthy|degraded|down`),
  `mcp_operation_type` (`read|write|delete|execute`), `mcp_risk_level` (`low…critical`),
  `mcp_review_status` (`pending_review|approved|rejected|changed`), `mcp_policy_mode`
  (`default|allow|approval|deny`), `mcp_execution_status`
  (`denied|awaiting_approval|running|succeeded|failed|cancelled`), `mcp_channel` (`rest|gateway`),
  `approval_status` (`pending|approved|rejected|expired|executed|failed|cancelled`).
- **Tables:** `credential_references` (metadata only: kind, hint, key ID, rotation time),
  `private.credential_secrets` (AES-GCM envelope; no client grants), `mcp_connections` (scope
  org/project/environment, URL, namespace, status, health, server info, capabilities, timeout, rate
  limit), `mcp_tools` (namespaced name, schema, schema hash, classification, review status, per-tool
  policy columns; `enabled` only when approved), `mcp_tool_versions` (append-only definition
  history), `mcp_executions` (channel `rest|gateway`, arguments hash, redacted arguments/result, policy
  decision and version, status, timing), `approval_requests`
  (bound to tool version, schema hash, arguments hash, environment, policy version; expiry),
  `mcp_health_checks` (source `manual|monitor`), `external_client_registrations` (token `jti`, scopes, expiry, revocation).
- **Integrity:** every table references its scope through composite keys, so a connection, tool,
  execution or approval cannot point at another organisation's project or environment.
  `project_environments` gained a unique `(organisation_id, project_id, id)` for this.
- **Triggers:** connection scope and namespace immutable; tool identity immutable, `reviewed_by` set
  on review; executions may only change outcome columns and move forward; approvals enforce
  transitions, approver role, production four-eyes and expiry; registrations may only be revoked
  (never un-revoked) or touch `last_used_at`; audit rows for configuration changes.
- **Helpers (`private`, `security definer`):** `can_configure_mcp`, `can_approve`,
  `store_credential_secret`, `connection_secret`, `connection_recent_calls`, `registration_active`,
  `assert_only_changed`.
- **RLS:** on every table; reads follow project + environment visibility; writes need configure or
  approver rights.

### `ai_workspace` (Phase 3)

- **Enums:** `ai_provider_kind` (`anthropic|openai|simulated`), `ai_provider_status`
  (`draft|active|disabled`), `ai_message_role` (`user|assistant|tool`), `ai_message_status`
  (`streaming|completed|failed|cancelled`), `ai_tool_call_status`
  (`denied|awaiting_approval|succeeded|failed|invalid|skipped`), `ai_conversation_visibility`
  (`private|project`). `mcp_channel` gained `ai`.
- **Tables:** `ai_providers` (kind, name, status, key hint and key ID, models the key can use, last
  test), `private.ai_provider_secrets` (AES-GCM envelope; no client grants), `ai_models` (catalogue
  copy per provider: context window, output limit, tool support, editable USD/MTok prices, enabled,
  one default per organisation), `ai_conversations` (project, optional environment, model, title,
  visibility, tools switch, creator, archive time), `ai_messages` (ordered by an identity `seq`;
  text content, neutral `parts` JSON, verbatim provider `native` text for replay, status, stop
  reason, error, tokens, cost), `ai_message_attachments` (text only, ≤ 200 KB, SHA-256),
  `ai_tool_calls` (append-only; links to the MCP tool, execution and approval), `ai_usage`
  (append-only, one row per provider call or fallback iteration), `usage_limits` (monthly USD per
  organisation or project, `unique nulls not distinct`).
- **Columns added:** `organisations.ai_instructions` (organisation-wide instructions) and
  `projects.default_ai_model_id` (composite FK, so a project can only point at its own
  organisation's models; cleared if the model is deleted).
- **Integrity:** at most one `streaming` assistant message per conversation (partial unique
  index); only streaming messages can change; conversation scope and creator immutable; a
  conversation can only be created with, or moved to, an enabled model.
- **Helpers (`private`, `security definer`):** `can_use_ai`, `conversation_row_visible`,
  `conversation_visible`, `owns_conversation`, `store_ai_provider_secret` (admins; returns the
  provider to draft), `ai_provider_secret` (admins, or AI users once active), `ai_month_spend`,
  `ai_org_month_spend`, `ai_month_spend_by_project`.
- **RLS:** providers, models and limits readable by members, written by owners/admins;
  conversations, messages, attachments and tool calls follow the conversation (creator, or project
  members when shared); usage rows visible to their user, owners/admins, and managers of the
  project; audit rows for provider, model and limit changes.

### `knowledge_engine` (Phase 4)

- **Extension:** `vector` (pgvector) in the `extensions` schema. Vector columns are
  `extensions.vector(1536)` and queries use `operator(extensions.<=>)` (cosine distance).
- **Enums:** `knowledge_scope` (`organisation|client|project`), `knowledge_category` (requirements,
  scope, architecture, api, integration, process, sop, deployment, testing, known_issues,
  troubleshooting, resolution, training, decision, other), `knowledge_source_kind`
  (`upload|article`), `knowledge_status` (`pending|processing|ready|failed|superseded`),
  `knowledge_job_status`, `memory_status` (`proposed|verified|rejected`), `adr_status`
  (`proposed|accepted|superseded|deprecated|rejected`).
- **Tables:**
  - `knowledge_collections`: scope with a check that exactly the right client/project column is
    set; names unique per scope target (`unique nulls not distinct`).
  - `knowledge_documents`: title, category, source kind, `current_version_id` (the version being
    searched), `latest_version`, status, chunk count, last error.
  - `knowledge_document_versions`: version number (assigned by trigger), file name, media type,
    size (≤ 10 MB), SHA-256, status, character/page/chunk counts, embedding model, warning, error,
    `indexed_at`.
  - `private.knowledge_files`: original bytes (`bytea`), one row per version; no client grants.
  - `knowledge_chunks`: version, ordinal, heading path, page, content, token estimate, and a
    generated English `tsvector` over heading and content (GIN index).
  - `knowledge_embeddings`: `(chunk_id, model)` key and the vector.
  - `knowledge_ingestion_jobs`: reason (`upload|reindex`), status, stage, progress, attempts, error.
  - `ai_message_sources`: citation `[n]` of a user message → chunk and document (both
    `on delete set null`), version number, score.
  - `project_memories`: statement, details, optional environment, source message, status,
    version, proposer, reviewer and review note.
  - `architectural_decisions`: per-project number, title, status, context, decision,
    consequences, `superseded_by` (same project), decided by/at.
- **Columns changed:** `ai_conversations.knowledge_enabled` (default true); `ai_usage.project_id`
  is nullable and `ai_usage.purpose` (`chat|embedding`) was added, so indexing costs are recorded.
- **Integrity:** `on_knowledge_version_insert` numbers versions and marks the document pending;
  collection scope is immutable; editing a memory's text bumps its version and returns it to
  proposed; a status change records the reviewer; decision numbers are assigned under an advisory
  lock; accepting a decision records who decided.
- **Helpers (`private`, `security definer`):** `can_manage_project`, `collection_row_visible`,
  `can_manage_collection`, `manages_collection`, `visible_collection_ids` (computed once per
  statement for chunk and vector policies), `store_knowledge_file`, `knowledge_file_text`.
- **RLS:** collections, documents, versions, chunks, vectors and jobs readable by people who can read
  the collection; documents and versions writable by collection writers; indexing columns (status,
  counts, current version), chunks and vectors written only by the worker's privileged connection;
  jobs are created by writers and advanced by the worker. Citations follow their conversation. Memory is readable by project members and
  reviewed by project managers; decisions are written by project managers. Audit triggers on
  collections, documents, versions, memories and decisions.

### `support_debugging` (Phase 5)

- **Enums:** `integration_kind` (`webhook|zoho_desk|github`), `integration_status`
  (`draft|active|disabled`), `ticket_source`, `ticket_status` (open, investigating, awaiting_review,
  awaiting_customer, in_progress, resolved, closed), `ticket_priority`, `ticket_category`,
  `investigation_status`, `finding_status` (`confirmed|suspected|unknown`), `evidence_kind`,
  `draft_status` (draft, pending_approval, approved, rejected, sending, sent, failed),
  `proposal_status` (proposed, approved, rejected, opening, opened, failed), `article_status`.
- **Tables:**
  - `integrations`: kind (immutable), name, status, optional client restriction, project
    (required for GitHub), `config` (no secrets), `auto_investigate`, `run_as`, `has_credential`,
    `has_webhook_secret`, last event and error.
  - `private.integration_secrets`: vault envelopes for the credential and the webhook secret; no
    client grants; written by `store_integration_secret` (admins), read by `integration_secret`.
  - `integration_routes`: ordered rules (`any|email_domain|department|label|project_code` →
    project, optional environment).
  - `support_tickets`: per-organisation number (trigger, advisory lock), project (null = triage),
    client (set from the project), environment, source, integration and external id/number/url
    (unique per integration), subject, description, category, priority, status, assignee,
    reporter, `source_fields`, AI suggestion columns (`ai_summary`, `ai_category`,
    `ai_priority`, `affected_systems`, `missing_information`, `classified_at`).
  - `ticket_comments` (internal, customer, reply, system; never updated) and
    `ticket_status_history` (written by trigger; never updated).
  - `webhook_deliveries`: `(integration_id, delivery_id)` unique; outcome and ticket.
  - `investigations`: kind (`ticket|debug`), inputs, trigger (`manual|automatic`), status,
    requester, model, summary, validated `result`, error, rounds, tokens, cost, attempts, timing.
  - `investigation_evidence` (`E1…` labels, kind, title, content ≤ 20,000 characters, source),
    `investigation_findings` (status and cited labels), `proposed_test_cases`.
  - `code_change_proposals`: file path, original and proposed code, explanation, status, reviewer,
    note, integration, branch, pull request URL and number, error.
  - `response_drafts`: body, version, author (`ai|human`), delivery (`external|manual`), status,
    submitter, decider, note, `approved_hash`, sent by/at, external id, error, attempts.
  - `resolution_articles`: title, body, status, publisher, `knowledge_document_id`.
- **Columns changed:** `ai_usage.purpose` adds `investigation` and `classification`;
  `ai_usage.investigation_id` was added.
- **Integrity (triggers):** ticket identity (number, source, external id) is immutable and only
  triagers move tickets between projects; investigations and replies must belong to their ticket's
  project; people may only cancel or re-queue investigations; replies are edited only while draft or
  rejected (version + 1), approved only by someone else with the approver role, bound to
  `sha256(body)` at approval, and moved to sending/sent/failed only by the worker (manual delivery
  excepted); a sent reply adds a `reply` comment; proposals return to proposed when edited and
  are opened only by the worker; published articles are immutable.
- **Helpers (`private`, `security definer`):** `can_investigate`, `can_triage`,
  `ticket_row_visible`, `can_work_ticket`, `can_approve_response`, `can_review_fixes`,
  `project_has_github`, `ticket_visible`, `ticket_workable`, `investigation_visible`,
  `store_integration_secret`, `integration_secret`.
- **RLS:** integrations and routes readable by triagers, written by admins; tickets readable by
  people who can work their project (triage tickets by triagers); investigations, evidence,
  findings, tests, proposals, replies and articles follow their project; AI-result and delivery
  columns are not granted to clients (only the worker's privileged connection writes them);
  people may add evidence of kind `note` only. Audit triggers on the main tables.

### `agents_workflows` (Phase 6)

- **Enums:** `agent_status` and `workflow_status` (draft, active, paused, archived),
  `agent_run_status` (queued, running, awaiting_approval, completed, failed, timed_out, cancelled),
  `workflow_run_status` (queued, running, waiting, awaiting_approval, completed, failed, cancelled),
  `workflow_step_status`; `mcp_channel` adds `automation`.
- **Tables:**
  - `agent_templates`: 11 built-ins (`organisation_id` null, unique `key`) and organisation templates;
    instructions, responsibility, limits.
  - `agents`: draft configuration (instructions, model, environment, `tool_ids`, `collection_ids`,
    `trigger`, six limit columns with caps), `status`, `current_version`, `run_as`.
  - `agent_versions` (immutable `config` + `config_hash`, publisher) and `agent_tool_permissions`
    (version × tool, name and operation; cascades when the tool is deleted).
  - `workflows` (draft `definition`, status, `current_version`, `run_as`) and `workflow_versions`.
  - `automation_triggers`: one per agent or workflow; `schedule` or `event_type` + `filters`, input
    template, `next_run_at`, `last_fired_at`.
  - `agent_runs`: version, status, trigger kind (manual, schedule, event, workflow), parent workflow run
    and node, `dedup_key` (unique), `depth`, `run_as`, `requested_by`, input and `input_trusted`,
    output, error, counters, cost, `elapsed_ms`, `checkpoint`, pending approval, heartbeat.
  - `agent_run_steps` (append-only timeline: model, tool, knowledge, approval, result, error, note).
  - `workflow_runs` (version, status, trigger, `dedup_key`, depth, run-as, input, lease, attempts) and
    `workflow_run_steps` (one per node: status, attempt, output, error, links to the child agent run,
    investigation, MCP approval, workflow approval or execution, `resume_at`).
  - `workflow_approvals`: one per approval node and run; summary, details, status, decider, note,
    expiry.
  - `event_outbox`: organisation, project, type, payload, the causing request (`origin`), dispatched
    time; no client access.
  - `notifications` (per person; kind, title, body, workspace-relative link, `dedup_key`, read time)
    and `notification_preferences` (muted kinds).
- **Columns changed:** `approval_requests` adds `agent_run_id` and `workflow_run_id`; `ai_usage.purpose`
  adds `agent` and `ai_usage.agent_run_id` was added; index on `mcp_executions(organisation_id,
request_id)` for request-key lookups.
- **Integrity (triggers):** identity columns fixed; `current_version` may only become the latest
  version, and publishing sets `run_as` to the publisher; versions stamped with the publisher; people
  insert only manual runs, as themselves, queued, depth 0, for the active agent's or workflow's
  current version, and may only cancel unfinished runs (or retry a failed workflow run, which resets
  its failed steps); workflow approvals move from pending to approved/rejected only, before expiry,
  by an approver who is not the run-as person, the starter or the person asked; MCP approvals
  raised by automation cannot be approved by their requester. Events emitted by trigger:
  `ticket.created`, `ticket.updated`, `investigation.completed|failed`, `agent_run.completed|failed`,
  `repository.event`, `integration.failed`.
- **Helpers (`private`):** `can_run_automation`, `agent_run_visible`, `workflow_run_visible`,
  `emit_event`.
- **RLS:** read by project access; agents, workflows, versions and triggers written by people who
  can manage the project; runs inserted by people who can run automation; workflow approvals
  decided by approvers; notifications and preferences are the person's own; the outbox, run output,
  counters and steps are written only by the worker's privileged connection. Audit triggers on
  agents, versions, workflows, triggers, runs and approvals.

### `commercial_launch` (Phase 7)

- **Enum:** `subscription_status` (trialing, active, past_due, canceled).
- **Tables:**
  - `subscription_plans` (key, name, description, `monthly_price_cents` — null means by agreement —
    currency, `self_serve`, order) and `plan_entitlements` (plan × key: `limit_value`, null =
    unlimited; `enabled`). Seeded: starter, professional, business, enterprise. Limit keys: clients,
    projects, members, mcp_connections, agents, report_schedules; features: custom_agents,
    automated_support, visual_workflows.
  - `subscriptions` (one per organisation): plan, status, provider (none, simulated, paystack,
    manual), external customer/subscription ids and token (never granted to members), trial end,
    period end, grace end, `cancel_at_period_end`, `custom_entitlements` (agreements),
    `provider_updated_at` (stale events are not applied).
  - `billing_checkouts` (id = payment reference; organisation, plan, provider, requester, status) and
    `billing_events` (unique per provider and external id; type, organisation, outcome applied ·
    ignored · stale · unmatched, detail, payload).
  - `report_schedules` (project, frequency, time of day, time zone, weekday or day of month,
    recipients, AI summary, active, next and last run) and `reports` (append-only: period, `facts`
    jsonb, summary, `summary_source` facts | ai, `ai_note`, schedule, generated by).
  - `data_exports` (scope organisation | account, status queued · running · ready · failed · expired,
    size, SHA-256, expiry; one active export per scope) with the gzip file in
    `private.data_export_files`.
  - `feature_flags` with `organisation_feature_flags` overrides; `beta_invitations`; `feedback`.
- **Columns changed:** `organisations` adds `deletion_requested_at`, `deletion_requested_by`,
  `deletion_scheduled_for`, and members may update only profile columns (not plan or status);
  `ai_usage.purpose` adds `report`; notification kinds add `billing.notice`, `report.ready`,
  `export.ready`.
- **Triggers:** a new organisation starts a 14-day Professional trial; the subscription's plan is
  mirrored to `organisations.plan`; plan limits on clients, projects (including restoring archived
  ones), invitations, members, MCP connections, agents and report schedules, under an advisory lock
  (error `ZB402`); features on workflows, workflow runs, ticket auto-investigation and custom agents
  (a built-in template with unchanged instructions is not custom); agent runs need an active
  subscription; invite-only sign-up on `auth.users` (`ZB403`); `prevent_mutation` now lets the
  database null a deleted person's id on append-only rows.
- **Helpers (`private`):** `subscription_active`, `entitlement_limit`, `entitlement_enabled`,
  `entitlement_usage`, `organisation_plan` (members), `feature_enabled`, `export_file`,
  `request_organisation_deletion`, `cancel_organisation_deletion` (owners), `apply_retention`.
- **RLS:** plans public; subscription read by members (without the token), checkouts and events by
  owners; reports and schedules by project access, schedules written by project managers; exports by
  their requester or, for organisations, owners; flags readable, written only by the service role;
  feedback inserted by the author.

### Phase 8 review (D-069, D-070)

- **Privileges:** `anon` has none. `authenticated` has only the table and column grants that
  migrations name (`20261219090000_harden_grants`). Default privileges no longer reach either
  role, so each new migration grants explicitly. `migrations.test.ts` checks this.
- **API-only access:** every public table has a restrictive policy `zion_api_only`. It passes
  only when `private.via_api()` is true, which needs `zion.api_session = 'on'`, set by the
  API's scoped transaction. New tables need the policy too, and the migration test checks it.
- **Account deletion (D-072, `20261219120000_account_deletion_guards`):** the guards on
  `ai_messages`, `agents`, `workflows`, `mcp_executions`, `approval_requests` and
  `project_memories` let a person column become null once that user is gone
  (`private.user_erased(old, new)`), and nothing else.
- **Triggers:** `check_tool_scope` on `approval_requests` and `mcp_executions` (the tool must
  match the environment, organisation and connection); `guard_tool_review` on `mcp_tools`;
  `guard_retention_change` on `organisations` (owner only). `guard_member_change` now takes an
  organisation-wide advisory lock. `apply_retention` keeps audit entries at least 365 days.
- **Columns:** `project_memories.edited_by` (whoever last changed the content; set by the
  guard trigger).

## Planned inventory

Tables are created only when their phase starts (blueprint §50). In phase order:

- **Phase 1:** `profiles`, `organisations`, `organisation_members`, `organisation_invitations`,
  `roles`, `permissions`, `role_permissions`, `client_members`, `project_members`,
  `environment_members`, `clients`, `client_contacts`, `projects`, `project_environments`,
  `project_settings`, `audit_logs`
- **Phase 2 (created as above; the rest deferred per D-021):** `credential_references`, `oauth_connections`, `integration_templates`,
  `integration_connections`, `mcp_connections`, `mcp_capabilities`, `mcp_tools`,
  `mcp_tool_versions`, `mcp_tool_policies`, `mcp_connection_grants`, `mcp_executions`,
  `mcp_health_checks`, `external_client_registrations`, `approval_policies`,
  `approval_requests`, `approval_decisions`
- **Phase 3 (created as above; `ai_provider_credentials` is `private.ai_provider_secrets`):**
  `ai_providers`, `ai_models`, `ai_provider_credentials`, `ai_conversations`, `ai_messages`,
  `ai_message_attachments`, `ai_tool_calls`, `ai_usage`, `usage_limits`
- **Phase 4:** `knowledge_collections`, `knowledge_documents`, `knowledge_document_versions`,
  `knowledge_chunks`, `knowledge_embeddings`, `knowledge_sources`, `knowledge_ingestion_jobs`,
  `knowledge_access_rules`, `project_memories`, `architectural_decisions`
- **Phase 5:** `support_tickets`, `ticket_comments`, `ticket_attachments`,
  `ticket_status_history`, `investigations`, `investigation_findings`, `investigation_evidence`,
  `code_change_proposals`, `proposed_test_cases`, `response_drafts`, `resolution_articles`,
  `repositories`, `tasks`, `task_comments`, `task_dependencies`, `event_inbox`, `event_outbox`
- **Phase 6 (created as above; checkpoints are a column on `agent_runs`, triggers and schedules
  share `automation_triggers`):** `agent_templates`, `agents`, `agent_versions`,
  `agent_tool_permissions`, `agent_runs`, `agent_run_steps`, `agent_run_checkpoints`, `workflows`,
  `workflow_versions`, `workflow_triggers`, `workflow_runs`, `workflow_run_steps`, `scheduled_jobs`,
  `notifications`, `notification_preferences`
- **Phase 7 (created as above; usage comes from `ai_usage` and entitlement counts, report templates are
  the fixed fact set):** `subscriptions`, `subscription_plans`, `plan_entitlements`, `billing_events`,
  `reports`, `report_schedules`, `feature_flags`. Deferred: `usage_events`, `report_templates`,
  `project_requirements`, `project_milestones`

## Main relationships

```
Organisation 1:N Members, Clients
Client       1:N Projects
Project      1:N Environments, MCP connections, Knowledge, Tickets, Conversations, Agents, Workflows, Approvals
MCP connection 1:N Tools, Tool versions, Executions
Agent        1:N Versions, Runs; Run 1:N Steps, Tool calls
Document     1:N Versions; Version 1:N Chunks / Embeddings
Ticket       1:N Investigations, Drafts, Comments, Status history
Workflow     1:N Versions, Runs; Run 1:N Steps
```
