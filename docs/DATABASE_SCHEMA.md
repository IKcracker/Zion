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

| Version          | Name         | Contents                                                                                     |
| ---------------- | ------------ | -------------------------------------------------------------------------------------------- |
| `20261215000000` | `foundation` | `private` schema (no API exposure); `private.set_updated_at()`, `private.prevent_mutation()` |

## Planned inventory

Tables are created only when their phase starts (blueprint §50). In phase order:

- **Phase 1:** `profiles`, `organisations`, `organisation_members`, `organisation_invitations`,
  `roles`, `permissions`, `role_permissions`, `client_members`, `project_members`,
  `environment_members`, `clients`, `client_contacts`, `projects`, `project_environments`,
  `project_settings`, `audit_logs`
- **Phase 2:** `credential_references`, `oauth_connections`, `integration_templates`,
  `integration_connections`, `mcp_connections`, `mcp_capabilities`, `mcp_tools`,
  `mcp_tool_versions`, `mcp_tool_policies`, `mcp_connection_grants`, `mcp_executions`,
  `mcp_health_checks`, `external_client_registrations`, `approval_policies`,
  `approval_requests`, `approval_decisions`
- **Phase 3:** `ai_providers`, `ai_models`, `ai_provider_credentials`, `ai_conversations`,
  `ai_messages`, `ai_message_attachments`, `ai_tool_calls`, `ai_usage`, `usage_limits`
- **Phase 4:** `knowledge_collections`, `knowledge_documents`, `knowledge_document_versions`,
  `knowledge_chunks`, `knowledge_embeddings`, `knowledge_sources`, `knowledge_ingestion_jobs`,
  `knowledge_access_rules`, `project_memories`, `architectural_decisions`
- **Phase 5:** `support_tickets`, `ticket_comments`, `ticket_attachments`,
  `ticket_status_history`, `investigations`, `investigation_findings`, `investigation_evidence`,
  `code_change_proposals`, `proposed_test_cases`, `response_drafts`, `resolution_articles`,
  `repositories`, `tasks`, `task_comments`, `task_dependencies`, `event_inbox`, `event_outbox`
- **Phase 6:** `agent_templates`, `agents`, `agent_versions`, `agent_tool_permissions`,
  `agent_runs`, `agent_run_steps`, `agent_run_checkpoints`, `workflows`, `workflow_versions`,
  `workflow_triggers`, `workflow_runs`, `workflow_run_steps`, `scheduled_jobs`, `notifications`,
  `notification_preferences`
- **Phase 7:** `subscriptions`, `subscription_plans`, `plan_entitlements`, `billing_events`,
  `usage_events`, `reports`, `report_templates`, `report_schedules`, `feature_flags`,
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
