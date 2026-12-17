# Decisions

Architecture decision records. Status values: **Accepted**, **Proposed** (needs owner review) or
**Superseded**. Never edit an accepted decision in place; add a new one that supersedes it.

## D-001 — Monorepo with pnpm workspaces + Turborepo · Accepted · 2026-12-15

As specified (blueprint §8–9). The create-next-app project moved to `apps/web` with history preserved
(`git mv`). pnpm 12 (current major) with `allowBuilds` limited to `esbuild` and `msgpackr-extract`;
other install scripts stay blocked.

## D-002 — Packages created per phase, not up front · Accepted · 2026-12-15

Blueprint §9 lists 17 packages. Phase 0 creates only those it uses (`config`, `types`,
`observability`, `http`, `database`, `queue`, `ui`). The rest are created when their phase starts,
which keeps empty scaffolding out of the tree. This mirrors "create tables only as their phase
starts" (§50).

## D-003 — Two packages beyond the blueprint list: `@zion/http`, `@zion/queue` · Accepted · 2026-12-15

- `@zion/http`: the API, MCP gateway and worker health server all need the same request IDs,
  helmet, envelopes, error mapping and readiness checks. One implementation keeps REST and MCP
  behaviour identical, as §48 requires.
- `@zion/queue`: the API (producer) and worker (consumer) share Redis connection rules and job
  defaults.

## D-004 — Internal packages ship TypeScript source; Node services run on tsx · Accepted · 2026-12-15

Packages export `src/*.ts` directly. Next.js/Turbopack transpiles them, and Node services run with
`tsx`, so there is no per-package build, watch process or dist drift. Cost: slightly slower cold
start, and production containers need `tsx`. Revisit in Phase 7 (ZION-112) with bundling such as
tsdown if startup or image size matters.

## D-005 — Migrations tested on PGlite, not only Supabase local · Accepted · 2026-12-15

Docker is not always available (not on the primary dev machine today), and full Supabase start is
slow for CI. `@zion/database/testing` applies every migration to in-process Postgres (PGlite) with a
minimal Supabase stand-in (`auth.uid()`, roles), so migration and RLS tests run in plain Vitest.
`supabase db reset` against the real local stack remains the integration check before release. Risk:
the stand-in can drift from real Supabase, so keep it minimal and update it when migrations touch new
Supabase objects.

## D-006 — TypeScript 5.9 pinned (not 7.x) · Accepted · 2026-12-15

TypeScript 7 (native port) is available, but typescript-eslint and the Next.js type plugin target the
5.x API. Revisit once the ecosystem supports 7.

## D-007 — Lean test policy · Accepted · 2026-12-15

Per the project owner's direction, the token and time budget favours building. Each phase gets unit
tests for logic and policies, the critical security tests from SECURITY.md for the surfaces it
introduces, and a small number of integration tests. No exhaustive UI or snapshot suites. Security
tests are never skipped.

## D-008 — Supabase CLI config in JSONC · Accepted · 2026-12-15

Supabase CLI 3.6 generates `supabase/config.jsonc` rather than `config.toml`. The CLI's experimental
"lighter local stack" was not adopted. It is opt-in and would need owner approval.

## D-009 — System roles as an enum plus a code permission matrix · Accepted · 2026-12-15

The blueprint lists `roles`, `permissions` and `role_permissions` tables. Phase 1 needs only the six
system roles of §12, so they are a Postgres enum and the matrix lives in `@zion/auth` (unit-tested), with
RLS helpers encoding the same rules. Tables come in when custom roles are needed (a later phase); the
enum then maps 1:1 onto seeded system roles.

## D-010 — Data path: browser → Next.js server → API → Postgres with RLS · Accepted · 2026-12-15

The browser talks to Supabase only for authentication. All data goes through Next.js Server Components
and Server Actions to the Fastify API, which verifies the Supabase JWT and runs each request in a
transaction with `set local role authenticated` and the caller's claims, so RLS applies even to the
API's own queries. The `anon` role has no table grants, so the public Supabase REST endpoint cannot be
used to bypass the API. Permission checks in the API add 403s and business rules on top of RLS.

## D-011 — Audit by database triggers · Accepted · 2026-12-15

Audit entries are written by a generic trigger, so no code path can forget to audit and direct SQL is
covered too. Entries record the actor (`auth.uid()`), action, target and the API request ID (passed via
`set_config('zion.request_id')`), and record changed column names, never values, to avoid copying
sensitive data. Higher-level events such as sign-in and approvals are logged by the application in
later phases.

## D-012 — Invitations are shared by link in Phase 1 · Accepted · 2026-12-15

No email provider is configured yet. Creating an invitation returns a one-time link that the inviter
shares, and only the token hash is stored. Email delivery joins the notifications work (ZION-108).

## D-013 — Node 26 LTS for development; Node 27 pre-releases unsupported · Accepted · 2026-12-15

Node 27 pre-releases give incoming request headers a null prototype. Next.js 16.5.1's dev runtime
calls `headers.hasOwnProperty(...)`, so every route returns 500 under `next dev` (production
`next start` is unaffected). The repo pins Node 26 LTS in `.nvmrc`, and `engines` is
`>=22.12.0 <27`, so pnpm warns on 27. CI stays on 22. Lift the cap when Next.js supports Node 27. `.nvmrc` holds an exact version (`26.13.1`): NVM for Windows
2.0.1 resolves a major-only `.nvmrc` (`26`) and any `engines` range to the newest installed Node,
including the 27 pre-release. An exact `.nvmrc` takes priority over `engines`.

## D-014 — Root turbo scripts pass `--ui=tui` · Accepted · 2026-12-15

On Windows, turbo 2.11.14's npm launcher (`node_modules/turbo/bin/turbo`) takes over Ctrl+C when
it runs under a package-manager script with an interactive stdin: raw-mode stdin plus an extra pipe
(`__TURBO_WINDOWS_CTRL_C_FD`). In the developer's console that path made every `pnpm dev`,
`pnpm lint` or `pnpm build` exit with `0xC0000409` before printing anything. Calling the turbo
binary directly, running without a console, or passing `--ui=tui` skips that path. The launcher only
checks the CLI flag, not `turbo.json`. Without a terminal (CI) turbo falls back to streamed output.
Remove the flag once a turbo release fixes the launcher.

## D-015 — MCP SDK v2, stateless Streamable HTTP, one server per request · Accepted · 2026-12-15

Zion uses the official TypeScript SDK v2 (`@modelcontextprotocol/client` and `/server` 2.5.0) for
both directions. Upstream connections use Streamable HTTP only. The public gateway is stateless
(`createMcpHandler(..., {legacy: "stateless"})`). Every request authenticates, then builds a fresh
`McpServer` holding only the tools that token may see now, so revocation, tool review and policy
changes apply to the next request without session state. Not supported: the legacy HTTP+SSE
transport, stdio servers (never run on the application host) and server-initiated requests
(sampling, elicitation). The SDK negotiated protocol `2025-11-25` in tests.

## D-016 — Credential vault: AES-256-GCM in a private table · Accepted · 2026-12-15

Secrets are encrypted in the API/worker with AES-256-GCM. The additional authenticated data
`zion:credential:<orgId>:<credentialId>` binds each ciphertext to its row, so a ciphertext copied to
another organisation or credential fails to decrypt. Envelopes (`zv1.<keyId>.<iv>.<tag>.<ct>`) live
in `private.credential_secrets`, which has no grants for `anon`/`authenticated`. Writes go through
`private.store_credential_secret` and reads through `private.connection_secret`; both re-check the
caller's role. Keys come from `ZION_VAULT_KEYS` (first key encrypts, all decrypt). Rotate by
prepending a key and re-saving credentials. A managed KMS (Supabase Vault or a cloud KMS) can
replace the env keys before production without schema changes. Credentials are write-only in the
API: nothing returns them, and they never reach the browser.

## D-017 — Egress guard for every upstream MCP request · Accepted · 2026-12-15

All MCP traffic uses `createGuardedFetch` (`@zion/security`). It allows HTTPS only, and its DNS
lookup hook refuses private, loopback, link-local, CGNAT, multicast, reserved, IPv4-mapped and NAT64
addresses at connect time, which also stops DNS rebinding. Redirects are refused, not followed, and
response bodies are capped (`MCP_MAX_RESPONSE_BYTES`). Local development may allow exact `host:port`
pairs over HTTP (`MCP_ALLOWED_PRIVATE_HOSTS`); the allow-list is refused when `NODE_ENV=production`.

## D-018 — External MCP clients use signed project tokens · Accepted · 2026-12-15

External clients (Claude Code, Cursor, the MCP Inspector) authenticate with
`Authorization: Bearer zmcp_<JWT>`. The token is HS256-signed with `ZION_MCP_TOKEN_SECRET`
(issuer `zion`, audience `zion-mcp`, at most 90 days) and bound to user, organisation, project,
environment and scopes (`tools:read`, `actions:propose`). Its `jti` is the
`external_client_registrations` row, which the gateway re-checks on every request, together with
the user's membership, role and environment access, so revocation takes effect immediately. The
token is shown once and never stored. OAuth 2.1 for remote connectors (claude.ai custom connectors
need it) is deferred. It slots in as a second verifier on the same gateway.

## D-019 — Approvals in Phase 2: fixed approver roles, four-eyes in production · Accepted · 2026-12-15

The blueprint's configurable `approval_policies` and multi-step `approval_decisions` belong with
agents and workflows (Phase 6). Phase 2 ships the foundation: owners, admins and managers approve.
In production the requester can never approve their own request. Elsewhere an approver may approve
their own manual request. AI self-approval is impossible because approvals need a signed-in human
(Phase 3 must keep it that way). A request is bound to the tool version, schema hash, canonical
arguments hash, environment and policy version. It is consumed atomically and expires after 24 h.
At approval time the tool, arguments, membership, token registration and current policy are
checked again.

## D-020 — Destructive tools blocked by default · Accepted · 2026-12-15

Tools classified `delete` are denied (`DELETE_BLOCKED`) in every environment. Someone who may configure the
project's MCP (owner/admin, or a manager/developer assigned to the project) can opt a
non-production tool into approval-gated execution with policy mode `approval`. Production deletes
stay denied. Critical-risk tools are always denied. Classification takes the stricter of the
tool-name verb and the server's annotations (annotations can only tighten). Unknown verbs count as
writes. Changed tool definitions are disabled and need review again.

## D-021 — Phase 2 schema trimmed to what is enforced · Accepted · 2026-12-15

From the blueprint's Phase 2 inventory, Zion creates `credential_references`, `mcp_connections`,
`mcp_tools` (with per-tool policy columns instead of a separate `mcp_tool_policies`),
`mcp_tool_versions`, `mcp_executions`, `mcp_health_checks`, `external_client_registrations` and
`approval_requests`. Capabilities live as JSON on the connection. Deferred until a feature uses
them: `oauth_connections` and `integration_templates`/`integration_connections` (no OAuth upstreams
or templates yet), `mcp_capabilities`, `mcp_connection_grants` (access follows project/environment
membership), `approval_policies` and `approval_decisions` (D-019).

## D-022 — Per-connection rate limit counted in Postgres · Accepted · 2026-12-15

Each connection has `rate_limit_per_minute` (default 60). The execution service counts that
connection's executions in the last minute (`private.connection_recent_calls`) before calling
upstream. This needs no Redis on the request path and covers the API and gateway alike. It is
approximate under heavy concurrency. Move it to Redis if traffic warrants.

## D-023 — AI providers per organisation, with the organisation's own keys · Accepted · 2026-12-15

Owners and admins add Anthropic or OpenAI with their own API key in AI settings. The key is
encrypted with the Phase 2 vault (AES-256-GCM, context `ai-provider:<org>:<provider>`) into
`private.ai_provider_secrets`, which no client role can read. It is write-only: admins see only the
last four characters. A provider becomes active only after a successful test, and replacing the key
returns it to draft. There is no platform-wide key yet; Phase 7 billing may add one.

## D-024 — Built-in model catalogue with editable prices · Accepted · 2026-12-15

Zion ships a catalogue (`@zion/ai` `catalogue.ts`) and copies it into the organisation's
`ai_models` when a provider is added. Anthropic: Claude Opus 5.5 (recommended default), Sonnet 5.5,
Haiku 5.5, Fable 5.2. OpenAI: the models in the installed SDK with published prices. Prices are US
dollars per million tokens, from Anthropic's model table (as cached 2026-11-03) and OpenAI's pricing
page (read 2026-12-15, short-context rates; OpenAI context windows are capped at 272K so the short
rate applies). Admins can edit prices. Models outside the catalogue cannot be added yet, so context
window, tool support and price are always known. A provider test records which catalogue models the
key can use.

## D-025 — Anthropic adapter: adaptive thinking, refusal fallback, replay · Accepted · 2026-12-15

The adapter uses the official SDK's streaming Messages API with adaptive thinking (reasoning is not
displayed; the chat shows "Thinking…"), per-model effort and automatic prompt caching. **Server-side
refusal fallback is on** for Opus 5.5, Sonnet 5.5 and Fable 5.2 (`fallbacks: "default"`, beta
`server-side-fallback-2026-07-01`): if a safety classifier declines, Anthropic retries on a fallback
model, and each billed iteration is recorded as its own usage row. Assistant turns are stored
verbatim (`ai_messages.native`) and replayed unchanged to the same provider, with
`prefix_mismatch_behavior: "drop_block"` (beta `thinking-binding-controls-2026-08-01`) so a changed
history drops old reasoning instead of failing. After a switch to another provider, history is
replayed as labelled text. `eager_input_streaming` is not used: partial tool inputs are not shown
and the complete input is validated on the server.

## D-026 — OpenAI adapter uses Chat Completions · Accepted · 2026-12-15

Streaming Chat Completions with function tools and usage in the stream, through the official SDK.
The base URL is fixed (no custom endpoints), so provider configuration cannot be used to reach
internal hosts. The Responses API can replace it later without changing the provider interface.

## D-027 — Simulated provider for development and tests · Accepted · 2026-12-15

A deterministic provider with no network calls, offered only when `ZION_ENABLE_SIMULATED_AI=true`
and `NODE_ENV` is not production. Its replies are fixed, and it understands `/tool <name> <json>`,
`/tools`, `/slow` and `/fail`. The acceptance tests and the local end-to-end check use it. Real
provider calls were verified only for the rejected-key path, because no provider keys were
available.

## D-028 — Conversations are project-scoped and private by default · Accepted · 2026-12-15

A conversation belongs to one project and, optionally, one of its environments. Tools come only from
that environment's MCP tools. Conversations are visible only to their creator unless shared with the
project, which gives read-only access. Only the creator can post, switch models, stop, archive or
delete. Owners and admins see AI usage and cost for the whole organisation, but not the content of
private conversations.

## D-029 — Conversation tool calls use the MCP execution service · Accepted · 2026-12-15

Every tool call a model makes runs through `executeTool` (channel `ai`) as the person who sent the
message. It gets the same schema validation, policy engine, approvals, rate limits and execution log
as the REST API and the gateway. The model is offered only tools the policy would not deny (at most
64). A call that needs approval returns "awaiting approval" to the model and appears in Approvals.
The model cannot approve anything. Results are redacted, cut to 20,000 characters and wrapped as
untrusted data. A reply can make at most 8 rounds of tool calls.

## D-030 — Budgets are monthly cost limits checked before each step · Accepted · 2026-12-15

`usage_limits` holds at most one limit for the organisation and one per project, in US dollars per
calendar month (UTC). The limit is checked before each message and between tool rounds; once
reached, new messages get HTTP 402 `BUDGET_EXCEEDED`. A provider call that has already started is
not interrupted, so spend can exceed a limit by one call. Costs are estimates (tokens × catalogue
price); the provider's invoice is authoritative. Each call is also bounded by the model's output
limit, and history is trimmed to fit the context window.

## D-031 — Streaming over SSE; Stop and disconnect cancel; one API instance · Accepted · 2026-12-15

The API streams server-sent events. The browser reaches them through a same-origin Next.js route
that attaches the user's server-side session (no token in the browser) and refuses cross-site or
non-JSON requests. Stop calls `/cancel`, and closing the page also cancels; the reply is saved as
cancelled with the text streamed so far. Running replies are tracked in the API process, so with
several API instances Stop must reach the instance running the reply. That needs sticky routing or
Redis pub/sub before scaling out. Replies are capped at 10 minutes, and a reply left "streaming" for
15 minutes is marked failed.

## D-032 — Text-only attachments in Phase 3 · Accepted · 2026-12-15

A message can carry up to 5 text files (200 KB each, 512 KB in total). They are stored in
`ai_message_attachments` and sent to the model inline, labelled untrusted. Images, PDFs and file
storage come with the Phase 4 knowledge engine.

## D-033 — Knowledge access follows collection scope · Accepted · 2026-12-15

A collection is shared with the organisation, belongs to one client, or belongs to one project.
Readers: every active member (shared); anyone who can open the client or any of its projects
(client); anyone who can open the project (project). Writers: owners and admins (shared); managers
with access to the client (client); project managers, meaning owners, admins, managers with access
and developers assigned to the project (project). RLS enforces this on every knowledge table. For
retrieval, candidates are also narrowed to the collections that apply to the conversation's project
(shared + its client + itself) before anything is ranked. So an owner who can see two clients still
never gets client B text in a project A conversation. The blueprint's `knowledge_access_rules`
(per-document rules) and `knowledge_sources` (external syncs) are deferred. The collection is the
access boundary in the MVP.

## D-034 — Original files are stored in Postgres, privately · Accepted · 2026-12-15

Uploaded originals (up to 10 MB) live in `private.knowledge_files` (bytea, service role only). The
web app and PostgREST cannot read them. Text of articles and Markdown/text uploads is readable
through a scoped function so an article can be edited, but binary originals are never returned.
Keeping them in the database means one transactional store, deletion by cascade and no second
access model. Before files grow large or numerous, move them to Supabase Storage with private
buckets.

## D-035 — Embeddings from the organisation's OpenAI provider · Accepted · 2026-12-15

Anthropic has no embeddings API. Vector search uses the organisation's active OpenAI provider with
`text-embedding-3-small` (1536 dimensions, $0.02 per million tokens, pricing checked 2026-12-15), or
the deterministic simulated embedder in development. Without either, documents are indexed and
searched by keywords only, and the UI says so. Embedding spend is recorded in `ai_usage` with
`purpose = 'embedding'` and counts toward budgets. Ingestion skips embeddings when the organisation's
monthly limit is used up. Changing the embedder needs a re-index, because vectors are only compared
within one model.

## D-036 — Hybrid retrieval with reciprocal rank fusion · Accepted · 2026-12-15

Search combines Postgres full-text search (any significant term, `ts_rank_cd`) with pgvector cosine
similarity above a per-model threshold (0.25 OpenAI, 0.15 simulated), fused by reciprocal rank
(k = 60). Full-text keeps exact identifiers (error codes, ticket numbers) findable, and vectors
catch paraphrases. The vector scan is exact and filtered by collection (no HNSW index yet), which is
correct for MVP volumes. Add an index when a project reaches roughly 100,000 sections.

## D-037 — Ingestion runs in the worker; extraction is bounded · Accepted · 2026-12-15

The API validates and stores an upload, then queues `knowledge.ingest` on `knowledge-ingestion`.
The worker extracts, chunks, embeds and stores with a privileged connection, scoping every
statement to the job's own organisation and records.

- **Validation:** type comes from the extension and must match the content (PDF signature, DOCX ZIP
  signature, strict UTF-8 without NUL bytes). `.docm` and other types are refused.
- **Extraction:** pdf.js 6.5 (legacy build, no XFA, no font loading, ≤ 500 pages). DOCX is read as
  XML from `word/document.xml` (≤ 40 MB uncompressed, ≤ 200× ratio). Output is capped at 2 million
  characters. There is no OCR and no malware scanning: files are only parsed, never executed or
  served back.
- **Retries:** three attempts with backoff. File problems fail at once. On the last attempt an
  embedding failure falls back to keyword-only indexing.
- **Stuck jobs:** a sweep every 2 minutes re-queues jobs left queued (for example when Redis was
  down at upload time).

## D-038 — Versions replace the index atomically · Accepted · 2026-12-15

Version numbers are assigned by a trigger. Only a document's current version is searchable. When a
newer version finishes indexing, one transaction does all of the following:

- writes the new version's sections and vectors
- makes it current
- deletes every other version's sections and vectors
- marks older versions superseded

If a new version fails, the previous version stays searchable. Deleting a document or collection
removes its originals, versions, sections and vectors by cascade.

## D-039 — Citations reference the index; replay re-reads it · Accepted · 2026-12-15

Up to 6 sections (12,000 characters) are retrieved for each user message. They are placed before the
user's text in an untrusted `<knowledge_sources>` block, numbered for [n] citations. The system
prompt stays unchanged across turns and remains cacheable. `ai_message_sources` stores references
(section, document, version number, score), not the text. When a conversation is replayed, sources
are read again under RLS. A deleted, replaced or no-longer-visible source becomes "[source no
longer available]", so removed text never reaches the model again. Knowledge can be turned off per
conversation.

## D-040 — Project memory needs a second person; decisions are ADRs · Accepted · 2026-12-15

Anyone who can use AI may propose a fact, by hand or from an assistant reply ("Save a fact as
project memory"). A project manager or admin other than the proposer verifies or rejects it;
owners and admins may verify their own. Editing a fact sends it back to "proposed", with a new
version number. Only verified facts (≤ 50) and accepted ADRs (≤ 30, decision text ≤ 600 characters)
enter the system prompt. Proposals never do. The assistant cannot propose memory by itself: there
is no tool for it. AI-initiated proposals arrive with agents in Phase 6.

## D-041 — Phase 5 starts before the MVP review, with every outward action behind a human · Accepted · 2026-12-15

Prompt 5 says not to begin autonomous support agents, production ticket responses or advanced
workflows until the MVP security and functional review passes. The owner asked to start Phase 5
before that review. Phase 5 is therefore built so that nothing leaves Zion without a person:
investigations only read (knowledge, and MCP tools whose policy outcome is "allow" for read
operations), customer replies need a second person's approval, and code changes only ever become a
branch and a draft pull request. Autonomous agents stay in Phase 6. The review checklist in
`docs/MVP_READINESS.md` stays open and now also covers Phase 5.

## D-042 — Integrations are direct REST clients with fixed hosts · Accepted · 2026-12-15

Zoho Desk, GitHub and a generic signed webhook are first-class integrations (`integrations`),
separate from MCP connections. Zion calls only fixed official hosts: `api.github.com`, and Zoho's
Accounts and Desk hosts for the chosen data centre. Users never enter URLs, so there is no SSRF path.
Credentials (Zoho OAuth client and refresh token, GitHub fine-grained token) and webhook secrets are
encrypted with the vault, bound to the organisation and integration, in a private table. Only the
US Zoho hosts were confirmed against Zoho's documentation; the other data centres follow Zoho's
documented Accounts host pattern.

## D-043 — Webhooks are verified, deduplicated and routed by explicit rules · Accepted · 2026-12-15

`POST /api/v1/webhooks/:integrationId` needs no session; the integration's secret proves origin:

- generic: `X-Zion-Signature: sha256=<HMAC(secret, timestamp + "." + body)>` with
  `X-Zion-Timestamp` within 5 minutes and `X-Zion-Delivery`;
- GitHub: `X-Hub-Signature-256` (HMAC-SHA256 of the raw body), `X-GitHub-Delivery`;
- Zoho Desk: the `X-ZDesk-JWT` RS256 token, verified against Zoho's JWKS, with `iss` =
  `orgId:<portal>` and `aud` = `webhookId:<id>` matching the integration.

Comparisons are constant-time. Each delivery ID is stored once per integration, and each external
ticket ID once, so repeats create nothing. A ticket goes to the project named by the first matching
route (reporter email domain, Zoho department, GitHub label, project code, or catch-all); without a
match it waits in the triage queue for an owner, admin or manager. Zion never guesses the client.

## D-044 — Investigations run in the worker as a person, and only read · Accepted · 2026-12-15

An investigation runs in the worker (`ticket-investigation` queue) with the permissions of the
person who started it, or of the integration's "run as" person for automatic ones, so RLS, project
access and the policy engine apply exactly as in chat. It gathers evidence (ticket, pasted inputs,
repository file, knowledge and previous resolutions), then lets the model call MCP tools whose
policy outcome is "allow" and whose operation is "read". Writes and approval-gated tools are never
offered. Results are written by the worker's privileged connection, scoped to the investigation, so
nobody can forge AI output through the API. Limits: 6 model rounds, the budget, and a 10-minute
time limit.

## D-045 — Structured output through a submit tool, validated with Zod · Accepted · 2026-12-15

The model returns its result by calling `submit_investigation` (and `submit_classification`) with
JSON. This works the same with every provider that supports tools. The arguments are validated with
Zod. Every evidence ID must exist, and a "confirmed" finding must cite at least one piece of
evidence. Invalid output is returned to the model with the problems listed, at most twice; after
that the investigation fails.

## D-046 — Customer replies need four eyes and are bound to the approved text · Accepted · 2026-12-15

A reply draft (written by the AI or a person) is submitted for approval. An owner, admin or manager
with project access approves it, and the approver must not be its author, last editor or submitter.
Approval stores a SHA-256 of the body, and delivery refuses a body that no longer matches. Delivery
is claimed once (`approved → sending`); a failure is marked for a person to check before retrying,
so a retry never repeats a completed send blindly. For Zoho Desk the default is a private comment
on the ticket for the agent to send. A direct email reply (`sendReply`) is available but its request
format could not be confirmed against Zoho's documentation. GitHub replies are issue comments. For
manual tickets, a person copies the approved reply and marks it as sent.

## D-047 — Code fixes become a branch and a draft pull request, never a merge · Accepted · 2026-12-15

A proposed change names a file, the original snippet and its replacement. A project manager or
assigned developer approves it; the worker then creates a `zion/…` branch from the default branch,
applies the change only if the original snippet occurs exactly once, commits it and opens a draft
pull request. Zion never merges, never pushes to an existing branch and never bypasses branch
protection; CI and human review on GitHub decide what happens next.

## D-048 — Resolution articles are composed, reviewed and indexed like any article · Accepted · 2026-12-15

When a ticket is resolved, Zion composes a resolution article from the latest investigation and
the approved reply, without another AI call. A person edits and publishes it into the project's
"Support resolutions" collection, where it is indexed as category `resolution`. Later
investigations retrieve it as "previous resolutions".

## D-049 — AI classification is a suggestion · Accepted · 2026-12-15

Classification (category, priority, affected systems, missing information, summary) is stored
beside the ticket's own fields. A person applies it with one action. The model never changes a
ticket's priority or status by itself.

## D-050 — Phase 6 starts before the Prompt 5 review gate, with guardrails · Accepted · 2026-12-16

The blueprint (Prompt 5) asks for a security and functional review before autonomous agents and
advanced workflows. The owner asked to start Phase 6 anyway. Recorded as an accepted risk with
these guardrails, which the review should confirm:

- Agents and workflows never send customer messages, merge, deploy or delete. Customer replies
  stay on the Phase 5 path (draft, then a second person approves, D-046).
- Every MCP tool call goes through the central policy engine. Anything it marks for approval
  pauses the run until a person other than the run's identity approves it.
- Workflow nodes that change Zion records (update ticket, create task) must sit behind an
  approval node on every path to them (D-055).
- Every run has hard limits (D-053), and schedules and events cannot fan out without bound
  (D-056).

## D-051 — Agents act as a person, never with more than that person can do · Accepted · 2026-12-16

Every agent run acts as one person (its run-as identity):

- **Manual run:** the person who started it.
- **Scheduled or event run:** the person who published the current version. Publishing records
  who that is, and the database will not change it any other way.

Tool calls, knowledge searches and record changes run under that person's RLS and current role.
A tool is offered only if it is on the published version's list, still enabled, reviewed and on
an active connection, and the policy engine does not deny it for that person. Connections and
tools are reloaded before every call, so a revoked connection stops the next call. Agents have no
tool that edits agents, workflows, policies or members, so they cannot grant themselves
permission. If the run-as person loses access, scheduled and event runs fail.

## D-052 — Immutable published versions; templates carry no tools, knowledge or history · Accepted · 2026-12-16

- **Agents and workflows:** a draft is edited freely. Publishing writes an append-only version
  (configuration plus hash) and moves `current_version`. A run pins the version it started with.
- **Agent tool permissions:** stored per version (`agent_tool_permissions`). Deleting a tool
  removes it from every version.
- **Templates:** the 11 built-in templates (blueprint §38) and organisation templates copy only
  name, description, instructions and limits. Saving an agent as a template never copies tool or
  collection selections, credentials or runs.

## D-053 — Execution limits enforced on the server · Accepted · 2026-12-16

Each agent version carries limits:

| Limit           | Default    |
| --------------- | ---------- |
| Model rounds    | 10         |
| Tool calls      | 20         |
| Active time     | 300 s      |
| Tokens          | 200 000    |
| Cost            | $1 per run |
| Concurrent runs | 2          |

- Database checks cap each limit (30 rounds, 100 calls, 1800 s, 2 M tokens, $50, 10 concurrent).
- The runtime checks every limit before each model call and each tool call, and the
  organisation and project monthly budgets still apply.
- "Active time" leaves out time spent waiting for approval, so a run approved hours later still
  has its budget.
- Exceeding the time limit ends the run as `timed_out`; any other limit ends it as `failed` with a
  `LIMIT_*` code.
- Runs above the concurrency limit wait in the queue.

## D-054 — Approval pause and resume through the existing approval engine · Accepted · 2026-12-16

When the policy engine requires approval for an agent's or workflow's tool call, the normal
approval request is created and linked to the run (`agent_run_id` or `workflow_run_id`). The run
then waits:

- **Approved:** approval executes the exact stored arguments, as before. The run then resumes
  from its checkpoint through the queue.
- **Rejected or expired:** the run ends as `cancelled`.

For automation requests the run-as person cannot approve, in any environment. This is enforced
in `canApprove` and in the approval guard. Workflow approval nodes use `workflow_approvals`, with
the same rule plus "not the person who started the run". The approver must be an owner, admin or
manager with project access.

## D-055 — Workflows are validated DAGs with a closed set of nodes · Accepted · 2026-12-16

A workflow definition is a list of nodes and edges, validated with Zod and graph checks when
saved and again when published:

- one trigger;
- every node reachable;
- no cycles (loops and sub-workflows come later, as blueprint §43 says);
- condition edges labelled `true` or `false`;
- template references only to earlier nodes;
- `update_ticket` and `create_task` unreachable once approval nodes are removed, so they are
  always behind an approval.

| Node type     | What it does                       |
| ------------- | ---------------------------------- |
| trigger       | manual, schedule or event          |
| agent         | runs an agent                      |
| investigate   | Phase 5 investigation engine       |
| tool          | MCP tool through the policy engine |
| knowledge     | knowledge search                   |
| transform     | templated values                   |
| condition     | branches on a value                |
| approval      | waits for a person                 |
| update_ticket | changes a ticket (after approval)  |
| create_task   | creates a ticket (after approval)  |
| notify        | in-app notification                |
| wait          | pauses for a set time              |

Outbound webhooks, email and report generation are not node types. Reports are Phase 7, and an
external call goes through a reviewed MCP tool instead.

## D-056 — Events from a transactional outbox; bounded chains; simple schedules · Accepted · 2026-12-16

- **Outbox:** database triggers write `event_outbox` rows in the same transaction as the change
  (ticket created or updated, investigation finished, agent run finished, repository webhook,
  integration failure), so no event is lost.
- **Dispatch:** the worker dispatches every 15 s. Each event × trigger pair has a unique dedup
  key, so dispatching twice, or a worker restart, never starts a second run.
- **Chains:** an event caused by a workflow run never triggers that same workflow, and chains
  stop at depth 3.
- **Schedules:** every N minutes (at least 15), or weekly at a local time in an IANA time zone.
  Both are computed without a cron dependency. Missed slots are skipped, not back-filled.

## D-057 — Recovery without duplicate external writes · Accepted · 2026-12-16

- **Request keys:** each tool call carries a deterministic request key, stored as the MCP
  execution's `request_id`:
  - agents: `agent:<run>:<round>:<call>`
  - workflows: `wf:<run>:<node>:<attempt>`
- **Before executing:** the runtime looks the key up and reuses an existing outcome (succeeded,
  failed or awaiting approval).
- **Crash during a call:** an execution left `running` is reported as "outcome unknown" and is not
  repeated.
- **Agent checkpoints:** a checkpoint is saved after each model response, before its tool calls
  run, so a resumed run replays the same calls under the same keys.
- **Zion record changes:** workflow nodes that change Zion records do the change and mark the
  step done in one transaction.
- **Retrying a failed workflow run:** only the failed steps run again. Steps that succeeded are
  kept.
- **Automatic recovery:** stale runs and lost jobs are picked up again by the 15 s tick.

## D-058 — In-app notifications only · Accepted · 2026-12-16

Notifications cover approvals awaiting a decision, failed runs, finished manual runs and
workflow `notify` messages:

- **Delivery:** in-app only, because no email provider is configured.
- **Recipients:** approval notices go to project approvers other than the run's identity.
- **Muting:** people can mute each kind. Pending approvals still appear on the Approvals page.

## D-059 — Plans and entitlements live in the database; new organisations get a trial · Accepted · 2026-12-16

- **Plans:** Starter, Professional, Business (blueprint §65 prices and limits) and Enterprise
  (agreement only). `subscription_plans` and `plan_entitlements` are the single source; the
  pricing page and the billing page read them through the API.
- **Interpretation of the blueprint table:** "Agent templates: Limited" on Starter means at most
  3 agents, built from built-in templates with their instructions unchanged; "Custom agents",
  "Automated support" (automatic investigation) and "Visual workflows" are features; "Advanced
  reports" is the number of active report schedules (0 / 5 / unlimited). "Custom permissions",
  white labelling and SSO are shown on the pricing page as not yet available and are not
  enforced.
- **Trial:** every new organisation starts a 14-day Professional trial; organisations that
  existed before this migration got the same trial from the day it ran.
- **Downgrades:** existing records stay; only new ones are refused while over a limit.

## D-060 — Payment provider behind an interface; Paystack proposed; simulated provider locally · Proposed · 2026-12-16

- **Interface:** `BillingProvider` (blueprint §66): `createCheckout`, `getSubscription`,
  `cancelSubscription`, `verifyWebhook`. Entitlements never depend on the provider.
- **Proposed provider: Paystack** — it accepts South African merchants and recurring plans. The
  adapter follows Paystack's published OpenAPI description. The webhook signature (HMAC-SHA512
  of the raw body with the secret key) could not be confirmed against the live docs (they refuse
  automated access) and must be checked with a test-mode account. **Owner decision needed:**
  confirm merchant eligibility, settlement currency (the plans are priced in USD; Paystack plans
  carry their own amount and currency) and fees before enabling it.
- **Simulated provider:** local development and tests use signed simulated events through the
  same webhook path. It refuses to start in production.
- **Safety rules:** signatures are verified over the exact bytes received; every event is stored
  once (`billing_events`, unique per provider and event id, or the SHA-256 of the body when the
  provider sends no id); a payment can activate only the organisation and plan of a checkout we
  created (our checkout id is the payment reference), never ones named in metadata; events older
  than the last one applied are recorded as stale; after a subscription event the provider's own
  state is fetched and applied.
- **Manual agreements:** enterprise and invoiced customers are set by an operator
  (`pnpm --filter @zion/api ops plan:grant`), with `provider = manual`.

## D-061 — What happens when a subscription is not active · Accepted · 2026-12-16

- **Active means:** trialing before the trial ends; active until the paid period ends plus 3
  days; past due within 7 days' grace; never while the organisation is scheduled for deletion.
- **Not active:** data stays readable and exportable. Creating clients, projects, members, MCP
  connections, agents, workflows and report schedules is refused (HTTP 402, `PLAN_LIMIT`), and
  so are AI calls, agent runs and workflow runs. Scheduled and event automations are skipped.
- **Enforcement:** database triggers (limits are serialised per organisation with an advisory
  lock), so the API, PostgREST and workers are all covered; the AI budget check adds the same
  rule for model calls.

## D-062 — Reports: facts from the database, AI summary only if its figures check out · Accepted · 2026-12-16

- **Facts:** computed by SQL for one project and period (tickets, investigations, agent and
  workflow runs, pending approvals, AI cost, MCP health and calls, knowledge).
- **Summary:** always written from the facts. An optional AI summary (the requester's model and
  budget, `ai_usage.purpose = report`) replaces it only if every number in it appears in the
  facts; otherwise it is discarded and the reason is shown. Numbers written as words are not
  checked.
- **Schedules:** daily, weekly or monthly at a local time; one report per slot
  (compare-and-set); recipients are notified in-app only while they can still see the project.
- **Report templates** (blueprint table list) are not a separate table: the schedule holds the
  configuration.

## D-063 — Data export and deletion · Accepted · 2026-12-16

- **Exports:** owners export the organisation; anyone can export their own account data. The
  worker writes gzip-compressed JSON to `private.data_export_files` (no object storage is in use
  yet), downloadable for 7 days. Only the public schema is read, so credentials, API keys and
  webhook secrets are never exported; token hashes and search vectors are left out.
- **Organisation deletion:** an owner schedules it; the purge runs 30 days later and can be
  cancelled until then. While scheduled, the organisation is read-only and its paid
  subscription is cancelled with the provider.
- **Account deletion:** refused while the person is an organisation's only owner; otherwise the
  account is deleted and their memberships with it. Records they authored follow each table's
  existing rule (kept without the author, or deleted with them).

## D-064 — Retention policy · Accepted · 2026-12-16

`organisations.retention_days` (30–3650, default 365) now drives a daily cleanup of operational
history: audit entries, finished agent and workflow runs, notifications (at most 180 days), MCP
health checks (at most 90 days) and dispatched events (30 days). Business records — clients,
projects, tickets, knowledge, conversations — and cost history are kept until people delete
them. Audit entries of deleted organisations are kept 90 days for incident response.

## D-065 — Private beta controls · Accepted · 2026-12-16

- **Feature flags:** global flags with per-organisation overrides: `signup.invite_only`,
  `billing.self_serve`, `reports.ai_summary`.
- **Invite-only sign-up:** a trigger on `auth.users` refuses new accounts unless the email has a
  beta invitation or a pending organisation invitation.
- **Feedback:** members send feedback from the app; operators read it with the ops CLI.
- **Operator tooling:** no platform-admin UI yet; `pnpm --filter @zion/api ops` manages beta
  invitations, flags, plan grants, feedback and pilot metrics with the database URL.

## D-066 — Launch gates · Accepted · 2026-12-16

Production launch (ZION-114) needs, in order: the security and functional review owed since
D-050; an external penetration test; legal review of the privacy policy and terms; a confirmed
payment provider (D-060) tested in its test mode; load and recovery tests against staging; pilot
feedback; and the owner's explicit release approval. Nothing is deployed to production without
that approval.

## D-067 — Per-person API rate limit; exports recover from crashes · Accepted · 2026-12-16

- **Rate limit:** the API allows each signed-in person `API_RATE_LIMIT_PER_MINUTE` requests a
  minute (default 600, 0 turns it off), counted per process in memory with a fixed window;
  over the limit it answers 429 `RATE_LIMITED` with `Retry-After`. With several API instances the
  effective limit is per instance. Public routes (plans, platform status, billing webhooks, MCP
  and ticket webhooks) are not counted here: the edge (load balancer or CDN) limits them by IP
  before launch (`docs/LAUNCH_RUNBOOK.md`).
- **Export recovery:** the export job id is the export id (BullMQ refuses `:` in custom ids, so
  the queue key is `data.export-<id>`). A redelivered job (a worker crashed mid-build) may
  reclaim its `running` export; the file is written with an upsert, and a failure is recorded
  only while the export is still running, so a late duplicate cannot fail a finished export. The
  hourly maintenance tick builds exports still queued after 10 minutes (the request succeeded
  but the queue was unavailable).

## D-068 — Phase 8: review and AI evaluation · Accepted · 2026-12-16

The blueprint's eight phases (0–7) are built. Before any launch gate, Phase 8 does the review
owed since D-041 and D-050 and the §82 AI evaluation: ZION-115 evaluation framework, ZION-116
adversarial injection evaluation, ZION-117 security review and fixes, ZION-118 functional
review, ZION-119 Content-Security-Policy, ZION-120 review report and launch-gate update. The
review is internal (code reading by three independent reviewers plus checks against the local
stack); it does not replace the external penetration test in D-066.

## D-069 — The API roles get only what migrations grant; table data only through the API · Accepted · 2026-12-16

- **Grants:** Supabase's default privileges gave `anon` and `authenticated` every privilege on
  every new public table, sequence and function, so the column-level grants written since
  Phase 1 had no effect (a signed-in user could read `subscriptions.external_token` or rewrite
  `investigations.result`). `20261219090000_harden_grants` revokes everything from both roles,
  stops the defaults for future objects and re-grants exactly what the migrations declare. `anon`
  has nothing. Each later migration grants explicitly.
- **API-only data access:** the Supabase Data API (PostgREST) accepts the same user token as
  Zion's API but skips its checks (role rules, approvals, validation). Every public table now has
  a restrictive policy `zion_api_only` that passes only inside the API's scoped transaction,
  which sets `zion.api_session`. Clients cannot set that setting through PostgREST. Zion's web
  app uses Supabase only for sign-in. In hosted projects, also remove `public` from the Data
  API's exposed schemas (`docs/LAUNCH_RUNBOOK.md`).
- **Tests:** the PGlite stub reproduces Supabase's default privileges, so the migration tests
  fail if a migration leaves a table open.

## D-070 — Phase 0–7 security review fixes · Accepted · 2026-12-16

The findings and their fixes are listed in `docs/SECURITY.md` (Phase 8 review). The rules that
came out of them:

- An approval is decided against the tool's own environment and organisation; database
  triggers refuse approvals and executions whose tool does not match.
- An agent or workflow replays a tool result only from its own earlier execution: same
  requester, channel, tool and key.
- Only owners and admins approve a tool or change a reviewed tool's risk, operation type or
  approval policy. Moving a connection that has a stored credential to another host needs
  `credentials.manage`.
- The worker re-validates a stored workflow definition, refuses tools or agents from other
  projects and holds a renewed, fenced lease.
- Tool output is redacted before it reaches a model or a stored step. Approval arguments are
  shown in full only to people who can decide the request and to the requester.
- Untrusted text cannot close its wrapper: every Zion wrapper tag inside it is escaped. A ticket's
  title and text sit inside the evidence block.
- One tenant's failure does not stop the automation tick. An account export contains only the
  person's current organisations. A payment customer id matches only one organisation.
- Removing an owner takes an organisation-wide lock. Audit history is kept at least 365 days.
  Only an owner changes data retention. Whoever last edited a memory cannot verify it. Ticket
  assignees must be workspace members. Links from outside systems must be http(s).
- A retried investigation replaces its own earlier evidence (retries had always failed).

## D-071 — Content-Security-Policy without nonces · Accepted · 2026-12-16

The web app sends a CSP on every response (`apps/web/next.config.ts`). It covers sources of
scripts, styles, images, fonts and connections, plus frames, plugins, base URI and form targets.
All of these are limited to Zion's own origin, and form posts may also go to the payment
provider's hosted checkout. Inline scripts are allowed (`'unsafe-inline'`). Cache Components
serve prerendered shells, and Next.js applies nonces only during per-request rendering, so a
nonce policy would mean turning static shells off. Next's hash-based alternative (SRI) is
experimental. Both trade-offs should be revisited after launch. Development adds `'unsafe-eval'`
for React's debugging.

## D-072 — Final check: account deletion through guards, trigger retries · Accepted · 2026-12-16

**Deleting an account.** Columns that name a person are `on delete set null`. The foreign key
clears them with an UPDATE, and that UPDATE runs the table's guard trigger. Six guards refused it
(AI messages, agents, workflows, tool executions, approvals, project memories), so anyone who had
used those features could not delete their account. Each guard now accepts one extra change: a
person column becoming null **once that user no longer exists** (`private.user_erased`). While
the user exists the old rules hold, so nobody can blank their own name to get round a four-eyes
rule. An agent or workflow whose run-as person is deleted keeps `run_as` null: its triggers are
skipped and a run in flight fails with a clear message, until someone publishes it again.

**Automation triggers that fail to start.** A failure is now sorted into two kinds. A passing
failure (lost connection, deadlock, lock timeout, the queue being away) leaves the event
undispatched, or puts the schedule slot back, and the next tick fires it again; the run's dedup
key makes a repeat harmless. This is retried for ten minutes, then dropped. A refusal (a plan
that no longer includes workflows, a refused write) is skipped at once. Both are logged by the
worker; before, both were dropped silently.

**Evidence labels** are assigned by the database at insert time under the same lock the notes
route uses, so a note added during a run cannot take the label the worker was about to use.

**Wrapper-tag escaping stays as it is** (D-070): every Zion wrapper tag in untrusted text is
escaped, opening tags included. The cost is that source code such as `<input>` or `<Ticket>`
reads `&lt;input` to the model. The prompt now says so, and when a proposed code change was
copied in the escaped form, delivery matches it against the real file in its real form.

## D-073 — Launch readiness: shared limits, metrics, proxies, images · Accepted · 2026-12-16

**Rate limits are shared through Redis and fail open to per-instance counting.** The per-person
limit (ZION-111) and a new per-address limit on routes without a session
(`API_PUBLIC_RATE_LIMIT_PER_MINUTE`: webhooks, public plans, sign-up checks) count in Redis, so
they hold across API instances. When Redis is slow or away, each instance counts in memory and
logs a warning at most once a minute. A Redis outage must not take the API down. Edge limits at
the load balancer or CDN stay the first line (LAUNCH_RUNBOOK).

**`/metrics` exists only with a token.** Prometheus text with request counts and durations by
route pattern (never by URL, so no record ids or tenant names), process health and queue depth
for the worker. Without `METRICS_TOKEN` the route is not registered. A wrong token gets the same
404 as a missing route, so the endpoint cannot be discovered.

**Proxy trust is explicit.** `TRUST_PROXY_HOPS` (default 0) is the number of proxies in front of a
service. With 0 the socket address is the client. Trusting every hop would let a client choose
its own address and escape the per-address limit.

**Images:** one Dockerfile with four targets. Nothing secret is built in. Each image installs only
its own apps' production dependencies, runs as `node` and starts tsx or next directly. CI builds
the images and never pushes them. Nothing is deployed without the owner's authorisation.

## D-074 — Design system and UI/UX redesign · Accepted · 2026-12-16

The owner judged the interface not ready to launch ("looks like a demo") and supplied a design
brief: about 70% Linear, 15% Vercel and 15% Claude, with given dark and light palettes and Geist.
The brief is recorded in `docs/DESIGN_SYSTEM.md` and `docs/UI_UX_SPECIFICATION.md`.

- **Palette:** the brief's palette is adopted. Where a brief colour misses WCAG AA as small text
  (light accent, success, warning; dark muted), the text token uses the next darker step and the
  brief value stays for rings, tints and dots. Separate `primary` (text) and `brand` (fill)
  tokens are needed because no single indigo passes both ways in dark mode.
- **Shell:** collapsible sidebar, organisation switcher, command palette, breadcrumb,
  approvals and notification indicators, account menu. Menus, tooltips and the mobile sheet use
  Radix through shadcn-style primitives in `packages/ui`. Radix was already a dependency, so
  nothing new was installed.
- **Navigation:** the brief's five groups, listing only screens that exist. Tasks, Repositories,
  Security and System Health stay out until they are built (no dead links).
- **Overview:** a metric strip and panels built from live API data. A source the viewer cannot
  read hides its figure rather than showing zero.
- **AI Workspace:** a three-panel layout with a context panel built only from the conversation's
  own history.
- **Libraries not added yet:** TanStack Table, React Hook Form, Recharts, React Flow, Monaco and
  the Vercel AI SDK, each until its screen is built (UI_UX_SPECIFICATION §10). The AI SDK would
  duplicate the provider abstraction.

## D-075 — Header project and environment switchers: a remembered working scope · Accepted · 2026-12-17

The brief asks for a project switcher and an environment switcher in the header, with the
selected client, project and environment visible at all times. A switcher that changed nothing
would be a non-functional control, so the choice has to do something.

**Choice: a working scope, as in Sentry and Datadog.** The person picks a project, and optionally
one of its environments. Zion remembers the choice per organisation in a cookie
(`zion-scope-<organisation id>`, a year, `SameSite=Lax`). Then:

- **Lists of project work filter to it:** MCP servers, AI conversations, agents, workflows,
  reports and schedules. A notice above each list says how many items are shown out of how many,
  and has a "Show all projects" button. With an environment chosen, items in that environment
  are kept, plus items for the whole project (a conversation without tools, a ticket with no
  environment).
- **Pages with their own project control start from it:** the Support inbox's project filter and
  the Debugging Centre's project and environment.
- **New-item forms default to it:** new conversation, new ticket, the MCP wizard, new agent,
  workflow, report and schedule.
- **Project pages:** the page's project is the scope. Picking another project goes to the same
  page of that project, and opening a project page makes it the remembered project, as in Vercel
  and Linear.
- **Approvals are not filtered:** an approver must not miss a production request because of an
  earlier choice.
- **Overview and organisation pages are not filtered:** administration is not filtered either.
- **Added the same day: Knowledge Base, Execution logs and AI usage.**
  - **Knowledge Base** shows what the project's assistant can cite: shared collections, the
    project's client's collections and its own.
  - **Execution logs and AI usage** are filtered by the API (`projectId`), so a busy
    organisation's newest 100 runs cannot crowd the project's runs out. On AI usage, the caller's
    own spend and the limits list (the organisation's and the project's) follow the project too.
    The organisation's total stays as context.
  - **Environments:** none of the three record one, so the notice says "all environments".

**The scope is a preference, never authorisation.** Pages still fetch through the API, which
applies its own rules, and the scope only narrows what comes back. A stored project or
environment the person can no longer see is ignored. The browser writes the cookie, so no server
action is needed.

**Why not the address bar?** `?project=` on every link would have to be carried through every
page and form. A shared link does not carry the scope; the person opening it sees their own
scope, and the notice says so.

**API:** `GET /environments?organisationId=` lists every environment the caller can see. RLS
applies the same rules as `/projects/:id/environments`. The header, the AI and MCP pickers and
the Debugging Centre now make two requests instead of one per project.
