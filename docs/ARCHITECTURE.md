# Architecture

## System overview

```
Web dashboard (apps/web) ─┐
REST clients ─────────────┼─► apps/api (Fastify, /api/v1) ─┐
External MCP clients ─────┴─► apps/mcp-gateway ────────────┤
                                                           ├─► PostgreSQL + pgvector (Supabase, RLS)
                      apps/worker (BullMQ) ◄── Redis ◄─────┤   Supabase Auth · Storage · Vault
                                                           └─► Upstream: OpenAI · Anthropic · MCP servers
                                                               GitHub · Zoho · Jira · custom APIs
```

Every path that reaches data or tools — REST, MCP, workers, retrieval, reporting — goes through
the same identity → membership → project → environment → action authorisation chain (blueprint
§48). Internal AI and external MCP clients share one policy-enforced execution path.

## Services

| Service            | Port | Status (Phase 0)                                                              |
| ------------------ | ---- | ----------------------------------------------------------------------------- |
| `apps/web`         | 3000 | Next.js 16, Cache Components. Home page shows live service status; `/health`. |
| `apps/api`         | 4000 | Fastify; `/health`, `/health/ready` (Postgres, Redis), `/api/v1`.             |
| `apps/mcp-gateway` | 4100 | Fastify; stateless MCP Streamable HTTP for external clients (Phase 2).        |
| `apps/worker`      | 4200 | BullMQ consumers for registered queues; health server with Redis readiness.   |

Long-running work (agent runs, ingestion, investigations) never depends on a frontend request's
lifetime. It is queued with IDs, not credentials, and resolved and authorised again at execution.

## Shared packages (created as phases need them)

| Package               | Responsibility                                                                                           |
| --------------------- | -------------------------------------------------------------------------------------------------------- |
| `@zion/config`        | Zod env validation (fail fast, never echo values); shared ESLint config                                  |
| `@zion/http`          | Fastify foundation: request IDs, helmet, CORS, error/success envelopes, health checks, graceful shutdown |
| `@zion/observability` | pino logger factory with central secret redaction                                                        |
| `@zion/database`      | pg pool, readiness check, migration loader, PGlite test harness                                          |
| `@zion/queue`         | Redis connection, BullMQ queue factory, default retry/retention                                          |
| `@zion/types`         | API envelope types, error codes, health report, queue names                                              |
| `@zion/ui`            | Design tokens (Tailwind v4 `@theme`), shadcn-style components                                            |

Phase 1 added `@zion/auth` (token verification, permission matrix, MCP tokens) and
`@zion/validators` (Zod request schemas). Phase 2 added `@zion/security` (vault, egress guard,
canonical hashing, redaction, policy engine) and `@zion/mcp` (remote client, classification,
argument validation, execution service, synthetic server). Phase 3 added `@zion/ai` (provider
interface; Anthropic, OpenAI and simulated adapters; model catalogue; pricing; context engine; turn
runner; embedders). Phase 4 added `@zion/knowledge` (file type detection, PDF/DOCX/Markdown
extraction, heading-aware chunking, hybrid retrieval, source formatting, the ingestion job). Phase 5
added `@zion/integrations` (webhook verification and parsing for GitHub, Zoho Desk and signed
generic webhooks; routing; GitHub and Zoho Desk REST clients with fixed hosts) and `@zion/support`
(investigation engine, classification, structured-output schemas, reply delivery, draft pull
requests, resolution articles, job definitions). Phase 6 added `@zion/agents` (agent
configuration and limits, triggers and schedules, the checkpointed agent runtime, notifications,
job definitions) and `@zion/workflows` (workflow definition schema and validation, conditions and
templates, the execution engine, the dispatcher for schedules, events, approval expiry and
recovery).

Phase 7 added `@zion/billing` (plans and entitlement keys, the `BillingProvider` interface with the
simulated and Paystack adapters, the pure subscription state machine, event processing, checkout,
cancellation and the billing tick) and `@zion/operations` (report facts, AI summaries checked
against them, schedules; data export, organisation purge, account deletion, maintenance; operator
commands). `@zion/http` gained a per-process rate limiter.

## Code-sharing model

Internal packages export **TypeScript source** (`exports` → `./src/*.ts`). There is no per-package
build:

- **Next.js** (Turbopack) transpiles workspace packages automatically.
- **Node services** run under `tsx` in development and production. Container bundling is revisited
  in the deployment phase (see DECISIONS D-004).
- **Type checking** is `tsc --noEmit` per package, orchestrated by Turborepo.

## Request conventions (all HTTP services)

- `x-request-id` is accepted if it is well formed (`[A-Za-z0-9_.-]{1,128}`), otherwise generated as
  `req_<uuid>`, and echoed on every response.
- Success: `{ "data": …, "meta": { "requestId": … } }`.
- Error: `{ "error": { "code", "message", "requestId", "retryable", "details?" } }`. Unknown errors
  become `INTERNAL_ERROR` with a generic message. Details are logged server-side only.
- Liveness `GET /health`; readiness `GET /health/ready` returns 503 if any _configured_ dependency
  fails. Error messages in health output have URLs scrubbed.

## Background jobs

Queues follow blueprint §69: `mcp-health`, `knowledge-ingestion`, `ai-execution`,
`ticket-investigation`, `integration-sync`, `workflow-execution`, `scheduled-reports`,
`notifications`, `billing-events`, `maintenance`. A queue gets a consumer only when its phase registers
handlers in `apps/worker/src/processors.ts`. Jobs are dispatched by name, and unknown names fail as
unrecoverable. Defaults are 3 attempts with exponential backoff and bounded retention.

Phase 0 registers `maintenance.ping`, a side-effect-free round-trip probe. Phase 2 registers
`mcp.health_sweep` on `mcp-health`, scheduled every `MCP_HEALTH_INTERVAL_SECONDS`. Phase 4 registers
`knowledge.ingest` on `knowledge-ingestion` (one job per document version; the BullMQ job ID is the
database job ID, so a job is never queued twice) and `knowledge.sweep` every 2 minutes, which
requeues jobs still `queued` after 2 minutes (for example, when Redis was down at upload time).
Phase 5 registers `investigation.run` (3 attempts for provider outages) and `ticket.classify` on
`ticket-investigation`, `draft.deliver` and `proposal.open_pr` (1 attempt each) on
`integration-sync`, and `support.sweep` every 5 minutes, which requeues lost investigations and
approved proposals. Phase 6 registers `agent.run` on `ai-execution` and `workflow.advance` plus
`automation.tick` (every 15 seconds: approval expiry, schedules, outbox events, recovery of lost
jobs) on `workflow-execution`. Phase 7 registers `reports.tick` (every 5 minutes) on `scheduled-reports`, `billing.tick` (every
30 minutes: trial reminders and ends, scheduled cancellations, ended grace periods, abandoned
checkouts, provider refresh near renewal) on `billing-events`, and `data.export` plus
`maintenance.tick` (hourly: retention, expired and lost exports, organisation purges) on
`maintenance`. Jobs carry ids only; each handler claims its row by status, so
duplicates do nothing.

## MCP execution path (Phase 2)

```
web (server action) ─┐
                     ├─> executeTool (@zion/mcp): load tool in caller's RLS scope → validate arguments
external MCP client ─┘   → evaluateToolPolicy → rate limit → deny | approval request | call upstream
   via gateway             (credential decrypted server-side, guarded fetch) → redact → log
approval (human) ──────> decideApproval: lock → re-check version/hash/membership/policy → consume → execute
```

## AI reply path (Phase 3)

```
browser ──POST JSON──> web route /api/conversations/:id/messages (same-origin, session → bearer)
  ──> API POST /conversations/:id/messages ──> prepareTurn (one RLS transaction): conversation owner,
      ai.chat, model usable, budget, fail stale replies, context (org → client → project → environment
      → allowed tools), history fitted to the window, save user message + streaming assistant row
  ──> executeTurn (async generator → SSE): provider.stream ──text/thinking──> client
      ↳ tool calls → executeTool (@zion/mcp, channel "ai") → policy / approval / upstream → untrusted result
      ↳ usage row per call; budget re-checked between tool rounds (max 8)
      ↳ final message saved (text, parts, native replay data, tokens, cost) → done
Stop ──> POST /conversations/:id/cancel ──> AbortController for that reply (in-process, D-031)
```

## Knowledge path (Phase 4)

```
upload (server action, base64 JSON) ──> API POST /knowledge/collections/:id/documents (RLS: collection
  writer) → document + version row (trigger numbers it) → store_knowledge_file (private schema)
  → ingestion job row → commit → enqueue knowledge.ingest {jobId}
worker ──> runIngestionJob (privileged, scoped to the job's organisation): load file → detect type
  (extension + magic bytes) → extract (pdf.js / DOCX XML / Markdown) → chunk (headings, pages,
  overlap) → embed in batches (organisation's OpenAI key or simulated) → one transaction: replace
  this version's chunks and vectors, drop other versions' index, make it current, record usage
question ──> prepareTurn: embed the message → SEARCH_SQL under RLS: candidate collections =
  organisation shared + the project's client + the project, filtered by visibility → full-text
  (ts_rank_cd) and vector (cosine ≥ model threshold) lists → reciprocal rank fusion (k = 60)
  → up to 6 excerpts / 12,000 characters → <knowledge_sources trust="untrusted"> block + citation
  rows → model answers citing [n]; the stream sends a sources event first
```

Verified project memory and accepted architectural decisions are added to the system prompt as
project facts. Citations store references only and are re-resolved under RLS whenever a
conversation is read (D-039).

## Support path (Phase 5)

```
webhook ──> POST /api/v1/webhooks/:id (public; raw body) → verify (GitHub HMAC · Zoho JWT · generic
  HMAC + timestamp) → privileged transaction per delivery: dedupe → route (rules → project code →
  GitHub project → triage) → ticket → automatic investigation row (as the integration's run-as
  member) → commit → enqueue ticket.classify / investigation.run
worker ──> runInvestigation: claim (queued → running) → as the person, under RLS: role and budget
  checks, model, project context, evidence (ticket, inputs, knowledge excerpts, repository file)
  and read-only policy-allowed tools → model rounds (≤ 6; tool results become evidence) → submit
  tool → Zod validation (evidence must exist; confirmed findings cite it) → privileged write of
  findings, tests, proposals and an AI reply draft → ticket awaiting review
people ──> edit → submit → a different approver approves (sha256 of the text stored) → send →
  draft.deliver claims approved → sending, checks the hash, posts (GitHub comment with a marker ·
  Zoho private comment or reply) → sent; reviewer approves a proposal → proposal.open_pr: new
  branch from the default branch → commit the change → draft pull request (never merged)
```

## Automation path (Phase 6)

```
publish ──> PATCH draft → POST /agents|workflows/:id/publish: validate (agent config · workflow DAG,
  approvals before guarded nodes) → publisher's policy may not deny any tool → immutable version
  (+ tool permissions) → current_version, run_as := publisher → automation_triggers row
start ──> manual (POST …/run, as the caller, RLS) · schedule (tick: compare-and-set next_run_at,
  dedup "schedule:<trigger>:<slot>") · event (row trigger → event_outbox with the causing request →
  tick: match org/project/type/filters, skip self and depth > 3, dedup "event:<event>:<trigger>")
agent.run ──> claim (queued · stale running · awaiting approval) → as run_as: can_run_automation,
  budget, model, tools = version ∩ reviewed/enabled/active ∩ policy → loop: pending calls (request
  key looked up first; policy → allow · approval → pause, notify approvers · deny) → limits → one
  model round → checkpoint → … → submit_result (Zod) → completed · failed · timed_out → events,
  notifications, parent workflow.advance
workflow.advance ──> lease (120 s) → passes in topological order: start step (recorded first) →
  agent · investigate · tool · knowledge · transform · condition · approval · update_ticket ·
  create_task · notify · wait → succeeded | waiting | awaiting_approval | failed (retry with backoff
  within the node's retries) → completed · failed · cancelled; record changes commit with their step
```

## Commercial path (Phase 7)

```
checkout ──> owner → POST …/billing/checkout → billing_checkouts row (id = reference) → provider's
  hosted page → provider webhook → verify signature over raw bytes → billing_events (unique id;
  duplicate → nothing) → match our checkout / subscription → stale? record only → transition
  (pure) → subscriptions → refresh from provider → owners notified
limits ──> every insert that counts (clients, projects, members, …) → trigger: advisory lock →
  subscription_active? → used < limit? → else ZB402 → API 402 PLAN_LIMIT
reports ──> facts = SQL aggregates for one project and period → optional AI summary as the person
  (budget, model, submit_summary tool) → any figure not in the facts → discard → reports row;
  schedules: reports.tick claims next_run_at (compare-and-set), checks each recipient's access
exports ──> POST /data-exports → row (queued) → maintenance queue (job id = export id) → claim →
  public tables by information_schema minus secrets → gzip → private file, 7 days → notify
```

## Untrusted text and the evaluation harness (Phase 8)

Text that people outside the team can influence reaches a model only inside a block marked
`trust="untrusted"`. That covers ticket text and titles, documents, tool results, attachments and
event input. `untrustedBlock()` in `@zion/knowledge` escapes every Zion wrapper tag inside it,
so the text cannot close its block. `apps/api/src/evals` runs the §82 scenarios through the
real API and worker functions with a scripted or real model (`docs/AI_EVALUATION.md`).
Database access: table data only through the API's scoped transaction (D-069).

## Environments

Local → PR preview → staging → production, each with separate databases and credentials. No real
client data in developer environments without permission and sanitisation.
