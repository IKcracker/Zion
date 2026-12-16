-- Phase 8 — Security review finding S-1 (ZION-117, D-069).
--
-- Supabase gives anon and authenticated ALL privileges on every new table, sequence and function in
-- public (default privileges of the postgres role). Earlier migrations granted precise table and
-- column privileges but never removed those defaults, so on Supabase every table carried full
-- table-level grants, which make column grants meaningless: through the REST API a signed-in person
-- could read columns meant to stay hidden (for example the provider token on subscriptions) and
-- write columns meant to be read-only, limited only by RLS and triggers.
--
-- This migration removes every privilege anon and authenticated hold in public, grants back exactly
-- what the migrations intended (generated from a database without Supabase's defaults), and stops
-- the defaults applying to objects created later: each migration grants what it needs explicitly.

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated;

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;

-- anon: nothing. Public pages read plans and status through the API.

-- authenticated: table privileges, then column privileges. RLS and triggers still apply to every row.
grant select on public.agent_run_steps to authenticated;
grant select on public.agent_runs to authenticated;
grant delete, insert, select on public.agent_templates to authenticated;
grant insert, select on public.agent_tool_permissions to authenticated;
grant select on public.agent_versions to authenticated;
grant delete, select on public.agents to authenticated;
grant delete, insert, select, update on public.ai_conversations to authenticated;
grant insert, select on public.ai_message_attachments to authenticated;
grant insert, select on public.ai_message_sources to authenticated;
grant insert, select, update on public.ai_messages to authenticated;
grant delete, insert, select, update on public.ai_models to authenticated;
grant delete, insert, select, update on public.ai_providers to authenticated;
grant insert, select on public.ai_tool_calls to authenticated;
grant insert, select on public.ai_usage to authenticated;
grant insert, select, update on public.approval_requests to authenticated;
grant delete, insert, select, update on public.architectural_decisions to authenticated;
grant select on public.audit_logs to authenticated;
grant delete, insert, select on public.automation_triggers to authenticated;
grant delete, insert, select, update on public.client_members to authenticated;
grant delete, insert, select, update on public.clients to authenticated;
grant select on public.code_change_proposals to authenticated;
grant delete, insert, select, update on public.credential_references to authenticated;
grant select on public.data_exports to authenticated;
grant delete, insert, select, update on public.environment_members to authenticated;
grant insert, select, update on public.external_client_registrations to authenticated;
grant select on public.feature_flags to authenticated;
grant insert, select on public.feedback to authenticated;
grant delete, insert, select, update on public.integration_routes to authenticated;
grant delete, insert, select on public.integrations to authenticated;
grant select on public.investigation_evidence to authenticated;
grant select on public.investigation_findings to authenticated;
grant select on public.investigations to authenticated;
grant select on public.knowledge_chunks to authenticated;
grant delete, insert, select, update on public.knowledge_collections to authenticated;
grant select on public.knowledge_document_versions to authenticated;
grant delete, select on public.knowledge_documents to authenticated;
grant select on public.knowledge_embeddings to authenticated;
grant select on public.knowledge_ingestion_jobs to authenticated;
grant insert, select, update on public.mcp_connections to authenticated;
grant insert, select, update on public.mcp_executions to authenticated;
grant insert, select on public.mcp_health_checks to authenticated;
grant insert, select on public.mcp_tool_versions to authenticated;
grant insert, select, update on public.mcp_tools to authenticated;
grant delete, insert, select, update on public.notification_preferences to authenticated;
grant select on public.notifications to authenticated;
grant select on public.organisation_feature_flags to authenticated;
grant delete, insert, select, update on public.organisation_invitations to authenticated;
grant delete, insert, select, update on public.organisation_members to authenticated;
grant delete, insert, select on public.organisations to authenticated;
grant select on public.plan_entitlements to authenticated;
grant delete, insert, select, update on public.profiles to authenticated;
grant delete, insert, select, update on public.project_environments to authenticated;
grant delete, insert, select, update on public.project_members to authenticated;
grant delete, insert, select, update on public.project_memories to authenticated;
grant delete, insert, select, update on public.projects to authenticated;
grant select on public.proposed_test_cases to authenticated;
grant delete, select on public.report_schedules to authenticated;
grant delete, select on public.reports to authenticated;
grant select on public.resolution_articles to authenticated;
grant select on public.response_drafts to authenticated;
grant select on public.subscription_plans to authenticated;
grant delete, select on public.support_tickets to authenticated;
grant insert, select on public.ticket_comments to authenticated;
grant select on public.ticket_status_history to authenticated;
grant delete, insert, select, update on public.usage_limits to authenticated;
grant select on public.webhook_deliveries to authenticated;
grant select on public.workflow_approvals to authenticated;
grant select on public.workflow_run_steps to authenticated;
grant select on public.workflow_runs to authenticated;
grant select on public.workflow_versions to authenticated;
grant delete, select on public.workflows to authenticated;
grant insert (organisation_id, project_id, agent_id, agent_version_id, version, trigger_kind, run_as, requested_by, input) on public.agent_runs to authenticated;
grant update (status) on public.agent_runs to authenticated;
grant insert (organisation_id, project_id, agent_id, version, config, config_hash) on public.agent_versions to authenticated;
grant insert (organisation_id, project_id, environment_id, template_id, name, description, instructions, model_id, tool_ids, collection_ids, trigger, max_execution_seconds, max_tool_calls, max_iterations, max_token_budget, max_cost_usd, max_concurrent_runs, created_by) on public.agents to authenticated;
grant update (environment_id, name, description, instructions, model_id, tool_ids, collection_ids, trigger, max_execution_seconds, max_tool_calls, max_iterations, max_token_budget, max_cost_usd, max_concurrent_runs, status, current_version) on public.agents to authenticated;
grant select (id, organisation_id, plan_key, provider, status, created_at, completed_at) on public.billing_checkouts to authenticated;
grant select (id, provider, event_type, organisation_id, occurred_at, received_at, outcome, detail) on public.billing_events to authenticated;
grant update (file_path, original_code, proposed_code, explanation, status, review_note, integration_id) on public.code_change_proposals to authenticated;
grant insert (scope, organisation_id, requested_by) on public.data_exports to authenticated;
grant update (name, status, client_id, config, auto_investigate, run_as, last_error) on public.integrations to authenticated;
grant insert (organisation_id, investigation_id, label, kind, title, content, added_by) on public.investigation_evidence to authenticated;
grant insert (organisation_id, project_id, environment_id, ticket_id, kind, title, inputs, trigger_type, requested_by, model_id) on public.investigations to authenticated;
grant update (status) on public.investigations to authenticated;
grant insert (organisation_id, collection_id, document_id, version, source_kind, file_name, media_type, size_bytes, sha256, created_by) on public.knowledge_document_versions to authenticated;
grant insert (organisation_id, collection_id, title, category, source_kind, created_by) on public.knowledge_documents to authenticated;
grant update (title, category) on public.knowledge_documents to authenticated;
grant insert (organisation_id, collection_id, document_id, version_id, reason, created_by) on public.knowledge_ingestion_jobs to authenticated;
grant update (read_at) on public.notifications to authenticated;
grant update (name, logo_url, industry, company_size, country, timezone, currency, retention_days) on public.organisations to authenticated;
grant insert (organisation_id, project_id, name, frequency, time_of_day, timezone, day_of_week, day_of_month, recipients, ai_summary, active, next_run_at, created_by) on public.report_schedules to authenticated;
grant update (name, frequency, time_of_day, timezone, day_of_week, day_of_month, recipients, ai_summary, active, next_run_at) on public.report_schedules to authenticated;
grant insert (organisation_id, project_id, ticket_id, title, body, created_by) on public.resolution_articles to authenticated;
grant update (title, body, status, knowledge_document_id) on public.resolution_articles to authenticated;
grant insert (organisation_id, project_id, ticket_id, investigation_id, body, author_kind, created_by, delivery) on public.response_drafts to authenticated;
grant update (body, delivery, status, decision_note) on public.response_drafts to authenticated;
grant select (organisation_id, plan_key, status, provider, trial_ends_at, current_period_end, grace_ends_at, cancel_at_period_end, custom_entitlements, created_at, updated_at) on public.subscriptions to authenticated;
grant insert (organisation_id, project_id, environment_id, subject, description, category, priority, assigned_to, reporter_name, reporter_email, reported_at, created_by) on public.support_tickets to authenticated;
grant update (project_id, environment_id, subject, description, category, priority, status, assigned_to) on public.support_tickets to authenticated;
grant update (status, decision_note) on public.workflow_approvals to authenticated;
grant insert (organisation_id, project_id, workflow_id, workflow_version_id, version, trigger_kind, run_as, requested_by, input) on public.workflow_runs to authenticated;
grant update (status) on public.workflow_runs to authenticated;
grant insert (organisation_id, project_id, workflow_id, version, definition, definition_hash) on public.workflow_versions to authenticated;
grant insert (organisation_id, project_id, name, description, definition, created_by) on public.workflows to authenticated;
grant update (name, description, definition, status, current_version) on public.workflows to authenticated;
