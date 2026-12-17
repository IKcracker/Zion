# API specification

REST API served by `apps/api`. Versioned under `/api/v1`, JSON only, with Zod validation. OpenAPI
generation is added with the first resource routes (Phase 1). The public MCP protocol endpoint is
served separately by `apps/mcp-gateway`.

## Conventions

- **Correlation:** send `x-request-id` (`[A-Za-z0-9_.-]{1,128}`) or one is generated. It is echoed in the
  `x-request-id` response header and in `meta.requestId` / `error.requestId`.
- **Success envelope**

  ```json
  {
    "data": { "id": "project_123", "name": "CRM Implementation" },
    "meta": { "requestId": "req_123" }
  }
  ```

- **Error envelope**

  ```json
  {
    "error": {
      "code": "MCP_CONNECTION_FAILED",
      "message": "Unable to initialise the MCP connection.",
      "requestId": "req_456",
      "retryable": true
    }
  }
  ```

- **Error codes in use:** `BAD_REQUEST` (4xx framework errors), `VALIDATION_FAILED` (400, `details`
  lists `{path, message}`), `UNAUTHENTICATED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404),
  `CONFLICT` (409), `RATE_LIMITED` (429, retryable), `INTERNAL_ERROR` (500, retryable, generic
  message), `SERVICE_UNAVAILABLE` (503). Domain codes are added per phase.
- Explicit permission per endpoint; idempotency keys on significant writes and async requests (from
  Phase 1); provider errors preserved with secrets and personal data redacted.

## Implemented endpoints

| Method | Path            | Service      | Purpose                                                                                                      |
| ------ | --------------- | ------------ | ------------------------------------------------------------------------------------------------------------ |
| GET    | `/health`       | all backends | Liveness: `{service, status, version, uptimeSeconds}`                                                        |
| GET    | `/health/ready` | all backends | Readiness: per-dependency `ok \| error \| not_configured`; 503 when any configured check fails               |
| GET    | `/metrics`      | all backends | Prometheus text; only when `METRICS_TOKEN` is set and sent as `Authorization: Bearer`, otherwise 404 (D-073) |
| GET    | `/api/v1`       | api          | API identity: `{name, apiVersion, version}`                                                                  |
| GET    | `/health`       | web          | Frontend liveness                                                                                            |

### Phase 1 (`/api/v1`, all require `Authorization: Bearer <Supabase access token>`)

Missing/invalid token → 401. Resources in organisations the caller does not belong to, and rows RLS
hides, return **404** (existence is never revealed). A member lacking a permission gets **403**.
List endpoints take `?organisationId=` and verify membership server-side.

| Method             | Path                                           | Notes                                                       |
| ------------------ | ---------------------------------------------- | ----------------------------------------------------------- |
| GET, PATCH         | `/me`                                          | Profile + active organisations with role                    |
| GET, POST          | `/organisations`                               | POST creates the org and its owner atomically (201)         |
| GET, PATCH         | `/organisations/:id`                           | PATCH: owner/admin                                          |
| GET                | `/organisations/:id/members`                   | Any member                                                  |
| PATCH, DELETE      | `/organisations/:id/members/:userId`           | owner/admin; only owners touch owners/admins; self-leave ok |
| GET, POST          | `/organisations/:id/invitations`               | owner/admin; POST returns the one-time `token`/`acceptPath` |
| DELETE             | `/organisations/:id/invitations/:invitationId` | Revoke                                                      |
| POST               | `/invitations/accept`                          | `{token}`; invite email must match the caller               |
| GET, POST          | `/clients`                                     | POST: owner/admin/manager                                   |
| GET, PATCH         | `/clients/:id`                                 | `status: archived` archives                                 |
| GET, POST, DELETE  | `/clients/:id/members[/:userId]`               | Client assignment                                           |
| GET, POST          | `/projects`                                    | `?clientId=` filter; POST: owner/admin/manager              |
| GET, PATCH         | `/projects/:id`                                | GET adds `viewerRole`, `viewerCanManage`                    |
| GET, POST, DELETE  | `/projects/:id/members[/:userId]`              | Project assignment                                          |
| GET, POST          | `/projects/:id/environments`                   | Restricted environments: admins only create                 |
| GET                | `/environments?organisationId=`                | Every environment the caller can see (RLS), for the header  |
| GET, PATCH, DELETE | `/environments/:id`                            | Protection flags admin-only; production cannot be deleted   |
| GET, POST, DELETE  | `/environments/:id/members[/:userId]`          | Access to restricted environments                           |
| GET                | `/audit-logs?organisationId=&limit=&cursor=`   | owner/admin; keyset pagination, `meta.nextCursor`           |

### Phase 2 — MCP (`/api/v1`, same auth and 404/403 rules)

Credentials are write-only: no response ever contains one. Upstream failures map to
`MCP_CONNECTION_FAILED` (502), `MCP_TIMEOUT` (504) or `EGRESS_BLOCKED` (400). "Configure" means
owner/admin, or a manager/developer assigned to the project.

| Method     | Path                                                           | Notes                                                                                             |
| ---------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| GET        | `/mcp-connections?organisationId=&projectId=`                  | Connections visible to the caller                                                                 |
| POST       | `/projects/:id/mcp-connections`                                | Configure; `{environmentId, name, url, authType, credential?, timeoutMs?, rateLimitPerMinute?}`   |
| GET, PATCH | `/mcp-connections/:id`                                         | PATCH: configure; changing `url` resets status to `draft`                                         |
| PUT        | `/mcp-connections/:id/credential`                              | Replace the credential (encrypted server-side)                                                    |
| POST       | `/mcp-connections/:id/test`                                    | Initialise + ping; records a health check; returns server info and protocol version               |
| POST       | `/mcp-connections/:id/discover`                                | Lists tools, classifies, namespaces, versions; changed definitions need review again              |
| POST       | `/mcp-connections/:id/activate`                                | 409 unless healthy/degraded and discovered                                                        |
| POST       | `/mcp-connections/:id/disable`                                 | Stops all execution through the connection                                                        |
| GET        | `/mcp-connections/:id/health`                                  | Recent health checks                                                                              |
| GET        | `/mcp-connections/:id/tools`                                   | Tools with `effectivePolicy` for the caller                                                       |
| GET        | `/mcp-tools/:id`                                               | Tool with version history                                                                         |
| PATCH      | `/mcp-tools/:id/policy`                                        | Configure; `{reviewStatus?, enabled?, approvalRequired?, policyMode?}`                            |
| POST       | `/mcp-tools/:id/execute`                                       | `{arguments}` → 200 executed · 202 awaiting approval (`approvalId`) · 403 denied (`details.code`) |
| GET        | `/mcp-executions?organisationId=&connectionId=&limit=&cursor=` | Keyset pagination; redacted arguments and results                                                 |
| GET        | `/mcp-executions/:id`                                          | One execution                                                                                     |
| GET        | `/approvals?organisationId=&status=`                           | Approval requests visible to the caller                                                           |
| GET        | `/approvals/:id`                                               | Adds `canDecide` for the caller                                                                   |
| POST       | `/approvals/:id/approve`                                       | Owner/admin/manager; production four-eyes; re-checks then executes once; replay → 409             |
| POST       | `/approvals/:id/reject`                                        | `{reason}`                                                                                        |
| GET        | `/mcp-tokens?organisationId=`                                  | The caller's external client registrations                                                        |
| POST       | `/projects/:id/mcp-tokens`                                     | `{environmentId, name, scopes, expiresInDays}` → token shown once + `gatewayUrl`                  |
| POST       | `/mcp-tokens/:id/revoke`                                       | Immediate; the gateway re-checks every request                                                    |

### MCP gateway (`apps/mcp-gateway`, port 4100)

`POST|GET|DELETE /mcp` and `/projects/:projectId/mcp` — MCP Streamable HTTP, stateless. Requires
`Authorization: Bearer zmcp_…`. Lists the token's environment's approved, enabled, non-denied tools
as `<namespace>__<tool>` plus `zion__get_action_status`. Approval-required calls return the pending
approval ID instead of executing. 401 carries `WWW-Authenticate: Bearer realm="zion-mcp"`.

### Phase 3 — AI workspace (`/api/v1`, same auth and 404/403 rules)

Provider keys are write-only. "Admin" means owner/admin (`credentials.manage`); "AI users" are
roles with `ai.chat` (everyone except viewers). Provider failures during a reply are reported in
the stream (`PROVIDER_AUTH`, `PROVIDER_RATE_LIMITED`, `PROVIDER_UNAVAILABLE`,
`PROVIDER_TIMEOUT`, `PROVIDER_BAD_REQUEST`, `MODEL_UNAVAILABLE`); an exceeded budget is HTTP 402
`BUDGET_EXCEEDED`.

| Method   | Path                                                  | Notes                                                                                                                                            |
| -------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET      | `/ai/providers?organisationId=`                       | Members; key hint and last error for admins only                                                                                                 |
| POST     | `/ai/providers`                                       | Admin; `{organisationId, kind, name, apiKey?}`; seeds catalogue models; simulated starts active                                                  |
| PATCH    | `/ai/providers/:id`                                   | Admin; `{name?, status?}`; `active` needs a passing test (409 otherwise)                                                                         |
| PUT      | `/ai/providers/:id/credential`                        | Admin; `{apiKey}`; encrypted; provider returns to draft                                                                                          |
| POST     | `/ai/providers/:id/test`                              | Admin; validates the key, records models the key can use, draft → active on success                                                              |
| DELETE   | `/ai/providers/:id`                                   | Admin; 409 while conversations use its models                                                                                                    |
| GET      | `/ai/models?organisationId=`                          | Members; adds `available` (offered for the key) and `usable` (enabled, provider active, allowed here)                                            |
| PATCH    | `/ai/models/:id`                                      | Admin; `{enabled?, isDefault?: true, inputPrice?, outputPrice?, cacheReadPrice?, cacheWritePrice?}`                                              |
| GET, PUT | `/ai/settings?organisationId=` · `/ai/settings`       | Organisation instructions; PUT needs `members.manage`                                                                                            |
| GET      | `/conversations?organisationId=&projectId=&archived=` | Conversations visible to the caller (own, plus ones shared with their projects)                                                                  |
| POST     | `/projects/:id/conversations`                         | AI users with project access; `{environmentId?, modelId?, title?, visibility?, toolsEnabled?}`; model defaults: request → project → organisation |
| GET      | `/conversations/:id`                                  | Adds totals (messages, tokens, cost), `streaming` and `canPost`                                                                                  |
| PATCH    | `/conversations/:id`                                  | Creator; `{title?, modelId?, visibility?, environmentId?, toolsEnabled?, archived?}`                                                             |
| DELETE   | `/conversations/:id`                                  | Creator; 409 while a reply is running                                                                                                            |
| GET      | `/conversations/:id/messages`                         | `{messages, attachments, toolCalls}` in order                                                                                                    |
| POST     | `/conversations/:id/messages`                         | Creator; `{text, attachments?}` → `text/event-stream` (below); 409 if a reply is running; 402 over budget                                        |
| POST     | `/conversations/:id/cancel`                           | Creator; stops the running reply (or closes out an orphaned one) → `{cancelled}`                                                                 |
| GET      | `/usage?organisationId=&projectId=`                   | Month-to-date spend (organisation, own, per project), by model, limits; scope depends on role                                                    |
| PUT      | `/usage-limits`                                       | Admin; `{organisationId, projectId?, monthlyCostUsd, warnPercent?}`; upsert per scope                                                            |
| DELETE   | `/usage-limits/:id`                                   | Admin                                                                                                                                            |

`PATCH /projects/:id` also accepts `defaultAiModelId` (an enabled model of the same organisation,
or `null`).

**Stream events** (`event: <type>` + `data: <json>`; `: keep-alive` comments every 15 s):
`start` (message IDs, model), `text` (delta), `thinking`, `notice`, `tool_call` (call ID,
name), `tool_result` (status `succeeded|awaiting_approval|denied|invalid|failed|skipped`, summary,
approval and execution IDs), `usage` (running tokens and cost), `done`
(`completed|failed|cancelled`, error). The reply is saved before `done` is sent.

**Web route:** `POST /api/conversations/:id/messages` on the web app proxies the stream with the
user's server-side session. It refuses requests whose `Origin` is not the app (403), non-JSON
bodies (415), bodies over 1 MiB (413) and signed-out callers (401).

### Phase 4 — Knowledge (`/api/v1`, same auth and 404/403 rules)

"Writers" of a collection: organisation scope → owners/admins; client scope → admins, or managers
who can reach the client; project scope → admins, managers, or developers assigned to the project.
Readers follow Phase 1 access to the organisation, client or project. Uploads are JSON with the file
as base64 (≤ 10 MB decoded; body limit 15 MB) and are indexed by the worker; the response carries
`queued` (false when Redis is unavailable; the worker's sweep picks the job up later).

| Method | Path                                                | Notes                                                                                                                                                     |
| ------ | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/knowledge/collections?organisationId=&projectId=` | Collections the caller can read (with `projectId`: the ones that apply to that project); `canCreateShared` for admins                                     |
| POST   | `/knowledge/collections`                            | `{organisationId, scope, clientId?, projectId?, name, description?}`; scope fixed after creation                                                          |
| GET    | `/knowledge/collections/:id`                        | Collection, documents with status, `canManage`                                                                                                            |
| PATCH  | `/knowledge/collections/:id`                        | Writers; `{name?, description?}`                                                                                                                          |
| DELETE | `/knowledge/collections/:id`                        | Writers; removes every document, version, file, chunk and vector                                                                                          |
| POST   | `/knowledge/collections/:id/documents`              | Writers; `{title?, category, file: {name, contentBase64}}` or `{title, category, article: {markdown}}`; same file already current → 409                   |
| GET    | `/knowledge/documents/:id`                          | Document, collection, versions, ingestion jobs, chunk previews, article text                                                                              |
| PATCH  | `/knowledge/documents/:id`                          | Writers; `{title?, category?}`                                                                                                                            |
| DELETE | `/knowledge/documents/:id`                          | Writers; the document stops being searchable immediately                                                                                                  |
| POST   | `/knowledge/documents/:id/versions`                 | Writers; new file or article text; the previous version stays searchable until the new one is ready                                                       |
| POST   | `/knowledge/documents/:id/reindex`                  | Writers; 202; 409 while a job is running                                                                                                                  |
| GET    | `/projects/:id/knowledge`                           | Collections that apply to the project, counts, `canUseAi`                                                                                                 |
| POST   | `/projects/:id/knowledge/search`                    | `{query, limit?}` (≤ 20) → ranked chunks with document, version, heading, page, score and `mode` (`hybrid`; `keyword` for viewers or without an embedder) |
| GET    | `/projects/:id/memories?status=`                    | Project memory (proposed, verified, rejected)                                                                                                             |
| POST   | `/projects/:id/memories`                            | AI users; `{statement, details?, environmentId?, sourceMessageId?}` → proposed                                                                            |
| PATCH  | `/memories/:id`                                     | Proposer or project managers; editing the statement or details returns it to proposed                                                                     |
| POST   | `/memories/:id/verify` · `/reject`                  | Project managers/admins; `{note?}`; the proposer cannot verify their own fact unless owner/admin (403)                                                    |
| DELETE | `/memories/:id`                                     | Proposer or project managers                                                                                                                              |
| GET    | `/projects/:id/decisions`                           | Architectural decisions (`ADR-n`)                                                                                                                         |
| POST   | `/projects/:id/decisions`                           | Project managers; `{title, status?, context?, decision?, consequences?}`; numbered per project                                                            |
| PATCH  | `/decisions/:id`                                    | Project managers; fields, `status` (`proposed                                                                                                             | accepted | superseded | deprecated | rejected`), `supersededById` (same project) |

**Conversations:** `POST /projects/:id/conversations` and `PATCH /conversations/:id` accept
`knowledgeEnabled` (default true). When it is on, each message is answered with up to six
retrieved excerpts (12,000 characters), and the stream sends a `sources` event before the first
`text`: `[{n, documentId, documentTitle, versionNumber, collectionName, heading, page, score}]`.
`GET /conversations/:id/messages` adds `sources` per user message
(`{messageId, n, documentId, documentTitle, versionNumber, heading, page, available}`), resolved
under RLS when read: sources that were deleted, replaced by a new version or are no longer visible
come back `available: false`.

### Phase 5 — Support and debugging (`/api/v1`, same auth and 404/403 rules)

Roles: tickets are worked by owners, admins, managers, developers and support members who can reach
the project; triage (tickets without a project) by owners, admins and managers; replies approved by
owners, admins and managers with project access who did not write, edit or submit them; code changes
reviewed by project managers and assigned developers; integrations managed by owners and admins.
Investigations, classification, delivery and pull requests run in the worker and return `queued`.

| Method         | Path                                                     | Notes                                                                                                                                                                                               |
| -------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET            | `/tickets?organisationId=&projectId=&status=&triage=`    | Tickets the caller can see (≤ 200), `pendingReplies`, `canTriage`                                                                                                                                   |
| POST           | `/projects/:id/tickets`                                  | `{subject, description?, priority?, category?, environmentId?, reporterName?, reporterEmail?, investigate?}`; queues classification                                                                 |
| GET · PATCH    | `/tickets/:id`                                           | Detail with comments, status history, investigations, replies, articles, `permissions`; PATCH `{status?, priority?, category?, assignedTo?, environmentId?, projectId?}` (moving project: triagers) |
| POST           | `/tickets/:id/comments`                                  | `{body, kind: internal \| customer}`                                                                                                                                                                |
| POST           | `/tickets/:id/classify` · `/apply-classification`        | Queue a new suggestion · copy the suggested category and priority                                                                                                                                   |
| POST           | `/tickets/:id/investigate`                               | `{environmentId?, modelId?}` → 202 `{investigationId, queued}`; 409 while one runs                                                                                                                  |
| POST           | `/tickets/:id/response-drafts`                           | `{body, delivery?}` (human draft)                                                                                                                                                                   |
| POST           | `/tickets/:id/resolution-article`                        | Resolved or closed tickets; composed from the last investigation and the sent reply                                                                                                                 |
| POST           | `/tickets/:id/sync`                                      | Queue delivery of every approved external reply                                                                                                                                                     |
| GET · POST     | `/projects/:id/investigations`                           | Debugging Centre list · `{title, environmentId?, modelId?, inputs: {error?, stackTrace?, code?, payload?, logs?, repositoryPath?, repositoryRef?}}` → 202                                           |
| GET            | `/investigations/:id`                                    | Investigation, evidence (`E1…`), findings, tests, proposals, replies, `permissions`                                                                                                                 |
| POST           | `/investigations/:id/cancel` · `/retry` · `/evidence`    | Cancel queued/running · re-queue failed/cancelled · add a note `{title, content}`                                                                                                                   |
| PATCH          | `/response-drafts/:id`                                   | `{body?, delivery?}` while draft or rejected (new version)                                                                                                                                          |
| POST           | `/response-drafts/:id/submit-for-approval` · `/withdraw` | Draft → pending approval · back to draft                                                                                                                                                            |
| POST           | `/response-drafts/:id/approve` · `/reject`               | `{note?}`; self-approval or wrong role → 403 (database guard)                                                                                                                                       |
| POST           | `/response-drafts/:id/send`                              | Approved (or failed) only: external → 202 queued; manual → recorded as sent                                                                                                                         |
| PATCH          | `/code-proposals/:id`                                    | `{filePath?, originalCode?, proposedCode?, explanation?}`; returns it to proposed                                                                                                                   |
| POST           | `/code-proposals/:id/approve` · `/reject`                | `{note?}`; approval queues a draft pull request when the project has an active GitHub integration                                                                                                   |
| PATCH · POST   | `/resolution-articles/:id` · `/publish` · `/discard`     | Publish (project managers/assigned developers) → "Support resolutions" collection, category `resolution`, queued for indexing                                                                       |
| GET            | `/support/pending?organisationId=`                       | Replies awaiting approval and proposals awaiting review (Approvals page)                                                                                                                            |
| GET · POST     | `/integrations?organisationId=` · `/integrations`        | Admins; create `{organisationId, kind, name, clientId?, projectId?, config, autoInvestigate?, runAs?}` → `webhookSecret` once                                                                       |
| PATCH · DELETE | `/integrations/:id`                                      | `{name?, status?, clientId?, config?, autoInvestigate?, runAs?}`; activation needs the credential/secret (and Zoho webhook ID)                                                                      |
| PUT            | `/integrations/:id/credential`                           | `{credential}`: GitHub `{token}`, Zoho `{clientId, clientSecret, refreshToken}`; stored encrypted                                                                                                   |
| POST           | `/integrations/:id/webhook-secret` · `/test`             | New secret (shown once) · connection test                                                                                                                                                           |
| PUT · GET      | `/integrations/:id/routes` · `/deliveries`               | Ordered rules `[{matchField, matchValue, projectId, environmentId?}]` · last 50 deliveries                                                                                                          |

**Webhooks (public, signature-authenticated):** `GET /webhooks/:integrationId` → 200 (Zoho
validation); `POST /webhooks/:integrationId` with the raw JSON body. GitHub: `X-Hub-Signature-256`,
`X-GitHub-Event: issues` (opened → ticket; closed/reopened → status), `X-GitHub-Delivery`. Zoho
Desk: `X-ZDesk-JWT`, `Ticket_Add` events. Generic: `X-Zion-Timestamp`, `X-Zion-Signature:
sha256=<hex HMAC-SHA256(secret, "timestamp.body")>`, optional `X-Zion-Delivery`, body
`{id, subject, description?, priority?, reporter?: {name?, email?}, reportedAt?, projectCode?, department?, labels?}`.
Responses: 200 `{processed, accepted, unmatched, duplicate, ignored}`; 401 bad signature; 404 unknown
or disabled integration; draft integrations answer 200 and store nothing.

### Phase 6 — Agents and workflows (`/api/v1`, same auth and 404/403 rules)

Configuration needs a project manager or an assigned developer (`can_manage_project`); running needs
owner, admin, manager, developer or support with project access (`can_run_automation`). Runs are
queued: `POST …/run` answers 202 `{id, queued}`.

| Method         | Path                                                             | Notes                                                                                                                                                          |
| -------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET            | `/agent-templates?organisationId=`                               | 11 built-ins plus organisation templates                                                                                                                       |
| POST · DELETE  | `/agents/:id/save-as-template` · `/agent-templates/:id`          | `{name?}`; copies instructions and limits only · organisation templates only                                                                                   |
| GET            | `/organisations/:orgId/agents?projectId=`                        | Agents with last run                                                                                                                                           |
| GET · POST     | `/projects/:id/agents`                                           | List · `{name, description?, templateId?, environmentId?}` → 201                                                                                               |
| GET            | `/agents/:id`                                                    | Agent, versions, published trigger, environments, collections, models, tools with policy outcome for the caller, recent runs, event types, `permissions`       |
| PATCH · DELETE | `/agents/:id`                                                    | Draft fields, `toolIds`, `collectionIds`, `trigger` (manual · schedule · event), limits, `status` · delete when draft or archived (else 409)                   |
| POST           | `/agents/:id/publish`                                            | Validates the draft; 400 if any tool is unavailable or denied for the publisher → `{version, versionId, agent}`                                                |
| POST           | `/agents/:id/run`                                                | `{input?}`; active agents only (409 otherwise)                                                                                                                 |
| GET            | `/agent-runs?organisationId=&projectId=&agentId=&status=`        | Newest first, `limit` ≤ 100                                                                                                                                    |
| GET · POST     | `/agent-runs/:id` · `/agent-runs/:id/cancel`                     | Run, steps, pending approval, `permissions.canCancel` · cancel unfinished (409 when finished)                                                                  |
| GET            | `/organisations/:orgId/workflows?projectId=`                     | Workflows with trigger summary and last run                                                                                                                    |
| GET · POST     | `/projects/:id/workflows`                                        | List · `{name, description?, exampleAgentId?}` (the support triage example)                                                                                    |
| GET            | `/workflows/:id`                                                 | Workflow with draft `definition`, validation `problems`, versions, trigger, project agents and reviewed tools, recent runs, event types, `permissions`         |
| PATCH · DELETE | `/workflows/:id`                                                 | `{name?, description?, definition?, status?}` → `{workflow, problems}` (400 only for malformed definitions) · delete when draft or archived                    |
| POST           | `/workflows/:id/publish` · `/workflows/:id/run`                  | Publish requires no problems, published project agents and allowed tools · `{input: {…}}`, available as `{{trigger.*}}`                                        |
| GET            | `/workflow-runs?organisationId=&projectId=&workflowId=&status=`  | Newest first                                                                                                                                                   |
| GET            | `/workflow-runs/:id`                                             | Run with its version's definition, steps, approvals (`canDecide`), `permissions` (`canCancel`, `canRetry`)                                                     |
| POST           | `/workflow-runs/:id/cancel` · `/retry`                           | Cancel unfinished · retry a failed run (failed steps only, next attempt)                                                                                       |
| GET            | `/workflow-approvals?organisationId=&status=`                    | With `canDecide`                                                                                                                                               |
| POST           | `/workflow-approvals/:id/approve` · `/reject`                    | `{note?}`; the run-as person, the starter and non-approvers get 403 (database guard)                                                                           |
| GET · POST     | `/notifications?organisationId=&unread=` · `/notifications/read` | `{items, unread}` · `{organisationId, ids? \| all?}`                                                                                                           |
| GET · PUT      | `/notification-preferences`                                      | `{organisationId, muted: kind[]}`                                                                                                                              |
| GET            | `/organisations/:orgId/automation/summary`                       | Seven-day agent and workflow runs by status, cost, durations, recent failures, pending approvals                                                               |
| GET            | `/organisations/:orgId/attention`                                | Counts of what waits for a person, over the records the caller can see: unread notifications, the four kinds of approval, open tickets, running investigations |

MCP approvals raised by agents or workflows appear in `/approvals` with `channel: "automation"`,
`agentRunId` or `workflowRunId`; deciding one queues the run to resume. API version 0.7.0.

### Phase 7 — Commercial launch (`/api/v1`, same auth and 404/403 rules)

Plan limits and inactive subscriptions are enforced by the database and surface as **402
`PLAN_LIMIT`** with a message naming the limit. Owners manage billing, exports and deletion; every
member sees the plan. API version 0.8.0.

| Method                | Path                                                       | Notes                                                                                                                                     |
| --------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| GET                   | `/plans` · `/platform/status`                              | **Public.** Active plans with entitlements · `{signupInviteOnly, selfServeBilling}`                                                       |
| GET                   | `/organisations/:id/plan`                                  | Members; plan, status, dates, entitlements with `used`, `checkout: {available, provider}`                                                 |
| GET                   | `/organisations/:id/billing`                               | Owner; subscription, last checkouts and billing events                                                                                    |
| POST                  | `/organisations/:id/billing/checkout`                      | Owner; `{planKey}` → `{reference, url}` (provider's hosted page); 409 while deletion is scheduled                                         |
| POST                  | `/organisations/:id/billing/cancel` · `/refresh`           | Owner; cancel at period end (409 for trials and agreements) · re-read the provider's state                                                |
| POST                  | `/billing/simulated/complete`                              | Development only; owner of the checkout; `{reference}` → signed event through the webhook path                                            |
| POST                  | `/billing/webhooks/:provider`                              | **Public, signature-authenticated** (`simulated`: `x-zion-signature`; `paystack`: `x-paystack-signature`); 401 bad signature; `{outcome}` |
| GET · GET             | `/reports?organisationId=&projectId=` · `/reports/:id`     | Reports on visible projects · detail with `facts`, `summary`, `summarySource`, `aiNote`, `canDelete`                                      |
| POST · DELETE         | `/projects/:id/reports` · `/reports/:id`                   | `{days?, title?, aiSummary?}` → 201 · project managers                                                                                    |
| GET                   | `/report-schedules?organisationId=&projectId=`             | With `canManage`                                                                                                                          |
| POST · PATCH · DELETE | `/projects/:id/report-schedules` · `/report-schedules/:id` | `{name, frequency, timeOfDay, timezone, dayOfWeek?, dayOfMonth?, recipients[], aiSummary, active}`; recipients must be members            |
| GET · POST            | `/data-exports?scope=&organisationId=` · `/data-exports`   | `{scope: organisation, organisationId}` (owner) or `{scope: account}` → 202 `{…, queued}`; one active per scope                           |
| GET                   | `/data-exports/:id/download`                               | `application/gzip`; the requester (account) or an owner (organisation); 404 after expiry                                                  |
| POST · DELETE         | `/organisations/:id/deletion`                              | Owner; `{confirmSlug}` schedules deletion in 30 days and cancels billing · cancel the deletion                                            |
| DELETE                | `/me`                                                      | `{confirmEmail}`; 409 while the caller is an organisation's only owner                                                                    |
| POST                  | `/feedback`                                                | `{organisationId?, kind, message, page?, rating?}` → 201                                                                                  |
| GET · GET             | `/organisations/:id/features` · `/onboarding`              | Members; effective flags · setup checklist (counts only)                                                                                  |

`GET /usage` also returns `byClient`, `byPurpose`, `byUser` (top 20), `byAgent` and `daily` for the rows the
caller may see.

**Operator CLI** (not HTTP): `pnpm --filter @zion/api ops beta:invite | flag:set | plan:grant |
feedback:list | pilot:metrics` with `DATABASE_URL` (see `docs/LAUNCH_RUNBOOK.md`).

### Phase 8 review changes (D-070)

- `PATCH /mcp-tools/:id/policy`: 403 unless owner or admin when approving a tool or changing a
  reviewed tool's risk, operation type, approval or policy mode.
- `PATCH /mcp-connections/:id`: 403 when moving a connection with a stored credential to another
  host without `credentials.manage`.
- `POST /approvals/:id/approve|reject`: 409 when the request no longer matches its tool's
  environment. `GET /approvals` returns redacted `arguments` to members who cannot decide the
  request and did not raise it.
- `PATCH /organisations/:id`: 403 when someone other than an owner changes `retentionDays`.
- `PATCH /tickets/:id`: 400 when `assignedTo` is not an active member.
- `POST /memories/:id/verify`: 403 for whoever last edited the memory (owners and admins excepted).
- Investigation results gain `conflicts`: a list of `{description, evidenceIds}`, at least two
  ids each.
- `PUT /ai/settings` works again (Phase 7 regression).

## Planned endpoints

From the blueprint, §54–57:

- **Phase 2 (deferred):** `/integrations/…` (templates and OAuth upstreams, D-021)
- **Later:** platform-admin UI for the operator commands; usage-based billing

Chat responses stream. Long-running investigations and agent runs return job identifiers.
