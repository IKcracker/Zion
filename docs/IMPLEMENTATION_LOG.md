# Implementation log

One entry per phase or slice: what was built, files, database changes, security notes, commands
run with their actual results, limitations, and the next task. In phase order.

---

## Phase 0 — Project foundation (ZION-001 … ZION-010) · 2026-12-15

**Branch:** `feat/ZION-001-foundation`

### Built

- **Monorepo:** pnpm workspace (`apps/*`, `packages/*`), Turborepo tasks (`build`, `dev`, `lint`,
  `typecheck`), shared `tsconfig.base.json` (strict, `noUncheckedIndexedAccess`,
  `verbatimModuleSyntax`), Prettier, root Vitest config.
- **apps/web:** existing Next.js 16.5 app moved from the root (history preserved). Tokens and
  components come from `@zion/ui`. The home page has static capability content plus a live **Platform
  status** card (server-side fetch of each service's `/health/ready`, streamed inside `<Suspense>`
  with a skeleton). Liveness at `GET /health`. Placeholder create-next-app assets removed.
- **apps/api:** Fastify 5 with `/health`, `/health/ready` (Postgres and Redis checks when
  configured) and `/api/v1`. Env validated with Zod.
- **apps/mcp-gateway:** Fastify service with health and readiness. MCP endpoints are deliberately
  absent until ZION-036.
- **apps/worker:** BullMQ worker per registered queue, name-based job dispatch (unknown jobs are
  unrecoverable), `maintenance.ping` probe, health server with Redis readiness, throttled
  connection-error logging, graceful shutdown.
- **packages:** `config` (env parsing, shared ESLint), `http` (Fastify foundation), `observability`
  (pino + redaction), `database` (pool, migration loader, PGlite test harness), `queue` (Redis,
  queue defaults), `types` (envelopes, error codes, queue names), `ui` (tokens, Button, Card,
  StatusBadge, shadcn `components.json`).
- **Supabase:** `supabase init` (CLI 3.6, `config.jsonc`). First migration
  `20261215000000_foundation.sql`.
- **Infra and CI:** `docker-compose.yml` (Redis 7), `.env.example`, GitHub Actions CI (format, lint,
  typecheck, test, build, plus a committed-env-file guard).
- **Docs:** `CLAUDE.md`, `README.md`, and `docs/` PRODUCT_SPEC, ARCHITECTURE, DATABASE_SCHEMA,
  API_SPEC, SECURITY, DESIGN_SYSTEM, DEVELOPMENT_PLAN, DECISIONS (D-001 … D-008), and this log.

### Database changes

`private` schema (public access revoked); `private.set_updated_at()` and
`private.prevent_mutation()` trigger functions. No tables.

### Security notes

No secrets committed; `.env*` ignored and checked by CI. Log redaction is centralised. Env errors
never echo values. Health output scrubs URLs. The 500 handler returns a generic message. Internal
service URLs are server-only in the web app.

### Commands and actual results

| Command                                                                                  | Result                                                                                                                         |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `turbo run typecheck`                                                                    | 11/11 packages passed                                                                                                          |
| `turbo run lint`                                                                         | 11/11 packages passed                                                                                                          |
| `vitest run`                                                                             | 5 files, 10 tests passed: config env parsing, http envelopes/health/redaction, api boot, worker dispatch, migrations on PGlite |
| `turbo run build --filter=@zion/web`                                                     | Passed; `/` partially prerendered (static shell + streamed status), `/health` static                                           |
| Started api, gateway and worker with `tsx`; curled `/health`, `/health/ready`, `/api/v1` | api and gateway 200 with envelopes and `x-request-id`; worker `/health/ready` 503 `degraded` (Redis not running — expected)    |

### Limitations and blockers

- **No Docker on the dev machine:** `pnpm db:start` (Supabase local) and the Redis container have
  not been run. Migrations are verified on PGlite only (D-005), and the worker's live queue round trip
  is unverified.
- `gh` CLI not installed, so PRs are opened from the GitHub web UI.
- The nvm shim on this machine shadows `pnpm`; use `npx pnpm@12.29.0`.

### Next task

Phase 1 — `feat/ZION-011-multitenant-foundation`: Supabase Auth, profiles, organisations,
memberships, roles, RLS, clients, projects, environments, app shell, audit log.

## Phase 1 — Multi-tenant SaaS foundation · ZION-011 to ZION-025 · 2026-12-15

Branch `feat/ZION-011-multitenant-foundation`.

### What was built

- **Database** (`supabase/migrations/20261215000100_multitenant_foundation.sql`): profiles,
  organisations, memberships, invitations, clients, projects, environments, client/project/environment
  members and an append-only audit log, with RLS on every table, composite foreign keys that block
  cross-organisation references, ownership and environment-protection triggers, trigger-based auditing
  and two RPCs (create organisation, accept invitation). See DATABASE_SCHEMA.md.
- **`@zion/auth`**: the §12 role/permission matrix (`can`, `grantFor`, `isAdminRole`) and a Supabase JWT
  verifier (JWKS or HS256).
- **`@zion/validators`**: Zod schemas for every Phase 1 input, shared by the API (authoritative) and
  web forms (early feedback).
- **`@zion/database`**: `createScopedDatabase` runs each request as role `authenticated` with the
  caller's claims and request ID, and the PGlite harness gains a Supabase auth stand-in.
- **API** (`apps/api` 0.2.0): Bearer-token hook, `/me`, organisations, members, invitations, clients,
  projects, environments, assignments and the audit log. DB errors are mapped to safe HTTP errors, and
  only owners change owner/admin roles. See API_SPEC.md.
- **Web** (`apps/web`):
  - Supabase SSR session refresh in `proxy.ts`.
  - Sign in, register, password reset and the email callback.
  - Workspace picker with organisation creation, invitation acceptance, and account and password
    settings.
  - Workspace shell with an organisation switcher, dashboard, client list and detail, project list
    and detail (environments, protection flags, assignments), team (roles, suspension, invitations by
    link, leave), activity (paginated audit) and organisation settings.
  - All data flows through Server Components and Server Actions to the API. Every page has loading
    (Suspense skeletons), empty, error (`error.tsx`), not-found and permission-denied states.
- **UI kit**: `Input`, `Textarea`, `Select`, `Checkbox`, `Field`, `Label`, `EmptyState`,
  `Skeleton` and `Alert`.

### Database changes

One new migration: `20261215000100_multitenant_foundation`. It is additive and applies cleanly after
`foundation`.

### Security considerations

- The API enforces tenant isolation twice: RLS through `set local role authenticated`, then explicit
  permission checks.
- Non-members get 404. Invitation tokens are hashed, single-use and email-bound.
- `anon` has no grants, and the service role is unused.
- The proxy is optimistic only, and redirect targets are sanitised.
- The audit log records column names, never values.

See SECURITY.md and decisions D-009 to D-012.

### Commands and actual results

| Command                    | Result                                                                                                                                                                                                      |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vitest run`               | 7 files, 19 tests passed, including `tenant-isolation.test.ts` (cross-tenant 404s, cross-org writes blocked, invitation theft 403, developer limits, restricted production hidden, last-owner guard, audit) |
| `turbo run typecheck lint` | 26/26 tasks passed                                                                                                                                                                                          |
| `prettier --check .`       | Passed                                                                                                                                                                                                      |
| `next build` (apps/web)    | Passed; all app routes partially prerendered (static shell + streamed session data), `/auth/callback` dynamic, proxy active                                                                                 |
| `next start` smoke test    | `/`, `/login`, `/register`, `/invite/x` render; `/workspaces`, `/w/*`, `/account` redirect signed-out visitors to `/login`                                                                                  |

Bugs found and fixed through the tests:

- RLS rejected `INSERT … RETURNING` because the select policy looked the new row up by id. Policies
  now use row-based predicates.
- The audit log returned 404 to non-admin members; it now returns 403.
- Pages could prerender statically when auth env vars were absent at build time. The session helper
  now reads cookies first.

### Limitations and blockers

- **No Docker on this machine:**
  - Not yet run against a real Supabase stack: sign-up, email confirmation, password reset emails, or
    the JWKS verification path. HS256 verification and the full API and RLS stack are tested on PGlite.
  - Run `pnpm db:start` and fill `.env` (see `.env.example`) to try it end to end.
- **Invitation emails are not sent:** the inviter shares the one-time link (D-012).
- **No custom roles:** the six system roles only (D-009). `client_contacts` and `project_settings` are
  deferred.
- **No CI run yet:** the branch has not been through CI.

### Next task

Phase 2 — `feat/ZION-026-mcp-gateway`: credential vault references, MCP connection registry, tool
discovery, the policy engine and approvals.

## Phase 1 — verification on local Supabase · 2026-12-15

Docker Desktop was installed (WSL 2). `pnpm db:start` applied both migrations to Supabase's Postgres 17
without errors. `docker compose up -d redis` started Redis. `.env` and `apps/web/.env.local` were
generated from `supabase status` and are git-ignored.

Fixes made while verifying:

- `supabase/config.jsonc`: `site_url` is now `http://localhost:3000`, and both `localhost` and
  `127.0.0.1` callback URLs are allowed. Previously, auth e-mail links would have redirected to a
  different host than the session cookies.
- Node 27 pre-release breaks `next dev` (D-013). Added `.nvmrc` (26) and an engines cap.
- `pnpm dev` (and any turbo script run through pnpm in a Windows console) crashed with
  `0xC0000409` (D-014). Root scripts now pass `--ui=tui`.
- `.nvmrc` changed from `26` to `26.13.1`: nvm's proxy resolved `26` to the Node 27 pre-release in the
  repo root, and pnpm passed that Node on to `next dev` (D-013).

Health checks: api, mcp-gateway and worker all returned `/health/ready` 200, with database and Redis
`ok`.

End-to-end smoke test (throwaway users, real Supabase Auth): 15/15 passed.

| Check                                                                             | Result |
| --------------------------------------------------------------------------------- | ------ |
| Sign-up returns a session; API verifies the ES256 token via JWKS                  | Pass   |
| Profile trigger; create organisations, client, project; 4 default envs            | Pass   |
| Other tenant: API read → 404, API write → 404                                     | Pass   |
| Supabase REST (PostgREST) bypass: anon read 401; other tenant read `[]`           | Pass   |
| Supabase REST bypass: cross-tenant insert 403; audit-log update changes 0 rows    | Pass   |
| Web as signed-in user: workspace list, workspace dashboard, other org → Not found | Pass   |
| Web signed out: `/workspaces` → 307 `/login` (proxy)                              | Pass   |

Remaining gaps:

- Not yet clicked through in a browser: the sign-up, sign-in and reset forms (Server Actions) and the
  Mailpit e-mail links.
- A not-found inside a streamed page returns HTTP 200 with the not-found UI. This is normal for
  streamed responses.

## Phase 2 — MCP infrastructure · ZION-026 to ZION-040 · 2026-12-15

Branch `feat/ZION-026-mcp-gateway`. Zion can now register remote MCP servers per project
environment, keep their credentials encrypted server-side, discover and review tools, run them
through one policy engine, hold writes for human approval, and expose approved tools to external
MCP clients through its own gateway.

### What was built

- **`@zion/security` (ZION-026, 034):**
  - credential vault (AES-256-GCM, org- and credential-bound, key rotation)
  - egress guard (HTTPS only, DNS-time private-address refusal, no redirects, bounded bodies)
  - canonical JSON and argument hashing; secret redaction
  - pure policy engine (`evaluateToolPolicy`, `canApprove`)
- **`@zion/auth`:** `tools.read`/`tools.write` permissions; signed `zmcp_` tokens for external
  clients (ZION-037).
- **`@zion/mcp` (ZION-027, 029–031, 033, 035, 038):**
  - remote client over the official SDK v2 (probe, discover, call)
  - tool classification by verb and annotations; collision-safe namespacing (`<ns>__<tool>`)
  - JSON Schema argument validation
  - the execution service: validate → policy → rate limit → deny / approval / execute → redact → log
  - approval decisions with full re-checks and atomic consumption
  - health recording
  - a deterministic synthetic MCP server for tests and local use
- **API (ZION-028–035, 038):** 22 endpoints under `/api/v1` for connections, credentials, testing,
  discovery, activation, tools, policies, execution, history, approvals and tokens (API_SPEC.md).
- **MCP gateway (ZION-036, 037):** stateless Streamable HTTP at `/projects/:projectId/mcp`. Each
  request checks the bearer token, registration, role and environment access, then serves only the
  approved tools plus `zion__get_action_status`.
- **Worker (ZION-039):** `mcp.health_sweep`, repeated every `MCP_HEALTH_INTERVAL_SECONDS`, probes
  active connections and records health.
- **Web (ZION-028, 032, 035, 038):**
  - **MCP:** connection list and registration
  - **Connection detail:** test, discover, activate/disable, tool review and policy, try a tool,
    execution history, health, configuration and credential replacement
  - **Approvals:** pending and recent, approve or reject with a reason
  - **MCP → External access:** issue a token, shown once with the Claude Code command; revoke
- **Local tooling:** `pnpm mcp:synthetic` runs the synthetic server on `127.0.0.1:4300`.
- **Phase 1 fix:** the Team page's invite form passed a function from a server component to a client
  component and errored at runtime. `ActionForm` now takes a serializable `valueLabel`.

Files: `packages/security/*` and `packages/mcp/*` (new), `packages/auth/src/{permissions,mcp-tokens}.ts`,
`packages/{types,validators}/src/index.ts`, `apps/api/src/{env,app}.ts`,
`apps/api/src/lib/{context,cursor}.ts`, `apps/api/src/routes/mcp.ts`, `apps/mcp-gateway/src/*`,
`apps/worker/src/{index,processors,mcp-health}.ts`, `apps/web/app/mcp-actions.ts`,
`apps/web/app/w/[orgSlug]/{mcp,approvals}/**`, `apps/web/components/{mcp-forms,action-form,workspace-nav}.tsx`,
`apps/web/lib/{api,format,mcp,types}.ts`, `.env.example`, docs.

### Database changes

Migration `20261215120000_mcp_infrastructure.sql`:

- **Tables:** 8 new tables plus `private.credential_secrets`.
- **Constraints:** composite foreign keys to the org/project/environment scope.
- **Triggers:**
  - immutability (connection scope, tool identity)
  - forward-only execution status
  - approval transitions, four-eyes and expiry
  - revoke-only token registrations
- **Security:** RLS on every table, and `security definer` helpers in `private`. Details are in
  DATABASE_SCHEMA.md; the trimmed inventory is decision D-021.

### Security considerations

The full control list is in SECURITY.md, "Added in Phase 2"; the decisions are D-015 to D-022.

- **Credentials:** never returned and never sent to the browser. Decryption happens only inside the
  API/worker process, for the call being made.
- **Untrusted input:** tool descriptions and results count as untrusted data. Results are redacted,
  size-bounded and labelled as untrusted.
- **Approvals:** no request executes before approval, and approval needs a signed-in human approver.
  Replays fail.

### Commands and actual results

| Command                                  | Result                                                                                                                  |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `pnpm vitest run`                        | 9 files, 27 tests passed                                                                                                |
| `pnpm vitest run packages/mcp`           | 4/4: synthetic round trip; wrong credential; egress blocks; redirect refused; classification/namespacing; policy matrix |
| `pnpm db:check`                          | 3/3 (all migrations apply on PGlite)                                                                                    |
| `apps/mcp-gateway/src/phase2.test.ts`    | 4/4 acceptance tests on PGlite + synthetic server (details below)                                                       |
| `CI=true turbo run lint typecheck`       | 30/30 tasks passed                                                                                                      |
| `supabase migration up` (local stack)    | Migration applied                                                                                                       |
| End-to-end script against local Supabase | 23/23 passed (real Auth tokens, API, gateway, PostgREST, web pages)                                                     |

Acceptance criteria (Prompt 3) and where they were shown:

| Criterion                                       | Evidence                                                                                           |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Register and test a connection                  | phase2 test + e2e: healthy, protocol `2025-11-25`                                                  |
| Discover and display tools                      | 4 synthetic tools discovered; connection page renders them                                         |
| Expose approved tools only                      | External SDK client lists only approved, enabled tools; unlisted tool refused                      |
| Authorised reads succeed                        | Developer read via API and via gateway                                                             |
| Unauthorised calls fail                         | Unreviewed tool → `TOOL_NOT_REVIEWED`; bad arguments → `INVALID_ARGUMENTS`; developer approval 403 |
| Approval-required writes do not run prematurely | Write → 202, synthetic server call count unchanged until approval                                  |
| Cross-project/tenant calls fail                 | Other tenant's connection, tool, execution, approval → 404                                         |
| Revocation prevents execution                   | Revoked token → 401; approving its pending request → `cancelled`                                   |
| Credentials stay server-side                    | Not echoed; ciphertext lacks plaintext; `credential_secrets` denied to users and via PostgREST     |
| Malicious redirects / protected destinations    | `169.254.169.254`, loopback, `[::1]`, intranet names refused; 302 to metadata IP refused           |
| A supported external MCP client connects        | Official MCP SDK client (Streamable HTTP) through the gateway                                      |

Compatibility: MCP TypeScript SDK 2.5.0 (client and server). Protocol `2025-11-25` was negotiated.
Transport is Streamable HTTP, stateless. Claude Code can connect with
`claude mcp add --transport http … --header "Authorization: Bearer …"`; the command is generated in
the UI but was not run in this session. Legacy HTTP+SSE, stdio and OAuth-only clients
(claude.ai connectors) are not supported yet.

Bugs found and fixed while testing:

- Postgres could not infer one parameter's type when it was used both as an enum and in a
  comparison. The insert now casts explicitly.
- A synthetic delete tool was allowed with approval in non-production. Deletes are now blocked by
  default (D-020).
- The Phase 1 Team page invitation bug above.

### Known limitations

- **Approval re-checks:** at approval time, the requester's environment assignment is not checked
  again; role, membership, token registration, tool version, arguments and policy are.
- **Tool configuration rights:** project-assigned managers and developers can review tools and relax
  non-production policy without a second person. Production stays gated by the admin-only
  `production_writes_enabled` flag plus approval.
- **External client auth:** no OAuth for remote MCP clients or upstream servers. Tokens are static
  bearer tokens (D-018).
- **Rate limiting:** approximate, counted in Postgres per connection (D-022).
- **Output schemas:** not validated; results are redacted and bounded instead.
- **Untested clients and servers:** not tried from Claude Code or the MCP Inspector, and not against
  a third-party remote MCP server.
- **Vault keys:** come from env; a managed KMS is recommended before production.
- **CI:** the branch has not been through CI.

### Next task

Phase 3 — `feat/ZION-041-ai-workspace`: provider abstraction, the OpenAI and Anthropic adapters,
project-scoped conversations, streaming chat, and tool calls through this policy engine.

## Phase 3 — AI workspace · ZION-041 to ZION-055 · 2026-12-15

Branch `feat/ZION-041-ai-workspace`. Members can now hold project-scoped conversations with
Anthropic or OpenAI models, using their organisation's own API keys. Replies stream, and the
assistant can use the project environment's approved MCP tools through the same policy engine and
approvals as Phase 2. Usage is costed and capped by monthly budgets.

### What was built

- **`@zion/ai` (ZION-041–043, 045, 053):**
  - provider interface (`listModels`, `generate`, `stream`, `validateConnection`,
    `getCapabilities`)
  - Anthropic adapter: adaptive thinking, effort, prompt caching, server-side refusal fallback,
    verbatim replay with `drop_block` (D-025)
  - OpenAI adapter: Chat Completions with function tools (D-026)
  - deterministic simulated provider for development and tests (D-027)
  - built-in catalogue with prices; cost estimation; safe error mapping
  - context engine: stable safety rules, then organisation, client, project, business rules,
    environment and tools; history fitted to the context window
  - turn runner (`prepareTurn`, `executeTurn`): streaming, up to 8 tool rounds, budget re-checks,
    usage rows, cancellation; stopped replies keep the text streamed so far
- **Database (ZION-044, 046, 054, 055):** migration `ai_workspace` (below).
- **API (ZION-044–055):** providers (write-only keys, test, enable/disable), models (enable,
  default, prices), organisation instructions, conversations (create, rename, share, switch model,
  archive, delete), SSE message streaming, cancel, usage and monthly limits. `PATCH /projects/:id`
  accepts `defaultAiModelId`.
- **Tools (ZION-049):** model tool calls run through `executeTool` (channel `ai`) as the human user:
  validation, policy, approvals, rate limits and the execution log all apply (D-029).
- **Web (ZION-047, 048, 050–052, 054):**
  - **AI workspace:** conversation list (active/archived, shared) and a new-conversation form
    (project, optional environment for tools, model, sharing)
  - **Chat:** streamed replies with a thinking indicator, Stop, text attachments, model picker,
    sharing and tools switches, rename/archive/delete, and a tool timeline with status, summary,
    arguments and a link to Approvals for held calls; Markdown without raw HTML or remote images
  - **AI settings:** providers, key replacement, test, models with prices and default,
    organisation instructions
  - **Usage:** month-to-date spend, budget meters, spend by model and project, limit management
  - **Project page:** AI context card (default model, instructions, business rules)
  - same-origin streaming route that forwards the server-side session (D-031)
  - navigation entries **AI workspace** and **Usage**

### Database changes

Migration `20261215180000_ai_workspace.sql`:

- **Tables:** `ai_providers`, `private.ai_provider_secrets`, `ai_models`, `ai_conversations`,
  `ai_messages`, `ai_message_attachments`, `ai_tool_calls`, `ai_usage`, `usage_limits`.
- **Columns:** `organisations.ai_instructions`, `projects.default_ai_model_id`.
- **Enum:** `mcp_channel` gained `ai`.
- **Rules:** RLS on every table; integrity triggers; append-only usage and tool-call rows; audit
  triggers on providers, models and limits.

Applied to local Supabase with `supabase migration up`. Details are in
[DATABASE_SCHEMA.md](DATABASE_SCHEMA.md).

### Security considerations

See "Added in Phase 3" in [SECURITY.md](SECURITY.md). In short:

- Provider keys are encrypted and write-only.
- Provider endpoints are fixed.
- Conversations are private by default and confined to one project.
- Every model tool call goes through the policy engine as the user, and the model never approves.
- Tool results and attachments are wrapped as untrusted data.
- Model output renders without HTML or remote images.
- The browser never holds an API token; the streaming route refuses cross-site requests.
- Budgets, timeouts and tool-round limits bound cost and runtime.

### Commands and actual results

Test types:

- **Mock tests** use the deterministic simulated provider, a recording provider and the synthetic
  MCP server. They make no AI provider calls.
- **Live checks** ran against the local stack: real Supabase Auth, the API, the web app and Postgres.

| Command                                       | Type | Result                                                                                |
| --------------------------------------------- | ---- | ------------------------------------------------------------------------------------- |
| `pnpm test`                                   | mock | 10 files, 32 tests passed                                                             |
| `pnpm vitest run apps/api/src/phase3.test.ts` | mock | 5/5 acceptance tests (criteria below)                                                 |
| `pnpm db:check`                               | mock | 3/3 (all four migrations apply on PGlite)                                             |
| `CI=true turbo run lint typecheck`            | —    | 32/32 tasks passed                                                                    |
| `next build` (apps/web)                       | —    | Passed; the new routes are partially prerendered or dynamic                           |
| `supabase migration up` (local stack)         | live | Migration applied                                                                     |
| End-to-end script against local stack         | live | 17/17 passed (real sign-ins, web streaming route, API, PostgREST, pages)              |
| Same script: Anthropic test with a fake key   | live | Real call to Anthropic; rejected key mapped to a clear message, provider stayed draft |

Acceptance criteria (Prompt 4):

| Criterion                                  | Evidence                                                                                                                                  |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Configure AI provider                      | Key not echoed, ciphertext lacks plaintext, secrets table denied (SQL and PostgREST); activation needs a passing test; developers 403     |
| Create authorised project conversation     | Developer 201; viewer 403; other tenant 404                                                                                               |
| Stream responses                           | Several `text` events then `done: completed`, through the API and through the web route                                                   |
| Persist history across refresh             | Messages and attachments read back from the database; conversation page renders them                                                      |
| Switch models retaining authorised context | After switching to a second provider, the new model receives the user/assistant/user history                                              |
| Permitted tools execute                    | `get_record` succeeded; upstream called once; the result reached the model wrapped as untrusted                                           |
| Unauthorised tools rejected                | Only allowed tools offered; write held for approval (upstream not called); delete and unreviewed tools denied; invalid arguments rejected |
| Tool activity visible                      | Five tool-call rows with statuses; MCP execution log shows channel `ai`; chat timeline renders them                                       |
| Cancellation                               | `/slow` + Stop over real HTTP → `done: cancelled`; message saved as cancelled                                                             |
| Budgets enforced                           | Over the limit → 402 `BUDGET_EXCEEDED` (API and web route); only admins set limits; usage rows append-only                                |
| Controlled provider errors                 | Simulated failure → `failed` with `PROVIDER_UNAVAILABLE`; live rejected key → safe message                                                |
| No cross-project information to models     | Project B conversation: its business rule present, project A's absent; no A tools; no A messages                                          |

Bugs found and fixed while testing:

- Two SQL function delimiters (`$$`) were corrupted to `$` by a string replacement while I was
  writing the migration. The migration test caught it.
- A stopped or failed reply dropped the text already shown. It now keeps it.
- `projects.default_ai_model_id` had no way to be set, and the web app had no editor for the
  Phase 1 project AI instructions and business rules. I added both (AI context card).
- The migration test setup used the default 10-second timeout and failed once under parallel load.
  It now uses 60 seconds, like the other PGlite tests.

### Known limitations

- **No live model replies tested.** No Anthropic or OpenAI keys were available, so only the
  rejected-key path ran against a real provider. The adapters compile against the official SDK
  types, but streaming, tool use, refusal fallback and caching against real models are untested.
- **Refusal fallback is on by default** for Claude Opus 5.5, Sonnet 5.5 and Fable 5.2 (D-025). A
  refused request is retried on a fallback model and billed as its own usage row.
- **Approved calls do not return to the conversation.** When an approver approves a held tool call,
  it runs (the Phase 2 flow), but its result is not posted back into the conversation. Read it in
  Approvals, or ask the assistant again.
- **Leaving the page stops the reply** (D-031). Replies do not continue in the background.
- **Stop needs a single API instance:** running replies are tracked in-process (D-031).
- **Attachments are text only** (D-032).
- **Cost estimates are approximate:** they use catalogue prices and ignore long-context surcharges
  (for example, Claude Haiku 5.5 prompts over 100K tokens). A budget can be exceeded by one call.
- **The model catalogue is built in.** New provider models need a code update.
- **Reasoning is not displayed** (thinking display omitted). Conversation titles are not generated
  automatically.
- **No budget notifications:** a budget warning shows only on the Usage page (notifications are
  Phase 6).
- **CI:** the branch has not been through CI.

### Next task

Phase 4 — `feat/ZION-056-knowledge-engine`: knowledge collections, document ingestion, chunking and
embeddings, project-scoped retrieval with citations in conversations, and file attachments.

## Phase 4 — Knowledge engine · ZION-056 to ZION-068 · 2026-12-15

Branch `feat/ZION-056-knowledge-engine`. Teams can now keep documentation in Zion, shared across the
organisation or scoped to a client or project. The worker indexes it for keyword and meaning-based
search. Conversations answer from it with numbered citations, using only documents the person and
the project are allowed to see. This completes the core MVP (blueprint Prompt 5); the readiness
report is [MVP_READINESS.md](MVP_READINESS.md).

### What was built

- **`@zion/knowledge` (ZION-057–063):**
  - file intake: 10 MB limit; PDF, DOCX, Markdown and plain text, detected by extension and magic
    bytes; strict UTF-8
  - extraction: pdf.js for PDFs (page numbers kept), DOCX paragraphs, headings and tables from the
    document XML (bounded unzip), fence-aware Markdown headings; a scanned PDF with no text fails
    with a clear "needs OCR" message
  - chunking: about 2,800 characters with 250 characters of overlap, carrying the heading path
    (`Billing › Refunds`) and page
  - hybrid retrieval in one SQL statement: candidate collections first (organisation shared + the
    project's client + the project, filtered by what the caller can read), then full-text and
    vector rankings fused with reciprocal rank fusion (D-036)
  - source formatting for the model: an untrusted `<knowledge_sources>` block with `[n]` labels
  - the ingestion job: extract → chunk → embed in batches → replace the index in one transaction,
    with progress and stage on the job row (D-037, D-038)
- **`@zion/ai` (ZION-060, 063, 066, 067):** OpenAI `text-embedding-3-small` embedder through the
  organisation's encrypted key, and a deterministic simulated embedder for development (D-035).
  Each user message retrieves up to six excerpts, stores them as citations and streams a `sources`
  event. Verified project memory and accepted decisions join the system prompt as project facts.
  The simulated model now answers with a citation of the first source.
- **Database (ZION-056–067):** migration `knowledge_engine` (below), with pgvector.
- **API (ZION-056–067):** collections, document upload (file or Markdown article), versions,
  re-indexing, deletion, project knowledge overview and search, project memory (propose, edit,
  verify, reject, delete), architectural decisions; `knowledgeEnabled` on conversations; `sources`
  in message history.
- **Worker (ZION-058, 060):** `knowledge.ingest` on the `knowledge-ingestion` queue and a 2-minute
  sweep that requeues jobs left queued.
- **Web (ZION-056, 057, 063–067):**
  - **Knowledge:** collections by scope, create/rename/delete
  - **Collection:** documents with indexing state (auto-refresh while indexing), upload a file or
    write an article
  - **Document:** versions, ingestion jobs with stage and progress, chunk previews, new version,
    re-index, delete, article text
  - **Project knowledge:** collections that apply, search with scores and pages, project memory
    with review, architectural decisions (`ADR-n`)
  - **Chat:** sources listed under each message (unavailable ones marked), a _Project knowledge_
    switch, and _Save a fact as project memory_
  - navigation entry **Knowledge**; upload limits raised to 11 MB for Server Actions and the proxy
- **Tests (ZION-068):** `packages/knowledge/src/knowledge.test.ts` and
  `apps/api/src/phase4.test.ts`. The PGlite harness now loads pgvector.

### Database changes

Migration `20261216090000_knowledge_engine.sql`:

- **Extension:** `vector` (pgvector) in the `extensions` schema.
- **Tables:** `knowledge_collections`, `knowledge_documents`, `knowledge_document_versions`,
  `private.knowledge_files`, `knowledge_chunks`, `knowledge_embeddings`,
  `knowledge_ingestion_jobs`, `ai_message_sources`, `project_memories`, `architectural_decisions`.
- **Columns:** `ai_conversations.knowledge_enabled`; `ai_usage.purpose` added and
  `ai_usage.project_id` made nullable (embedding costs).
- **Rules:** RLS on every table; column grants so only the worker writes indexing state; version,
  memory and decision triggers; audit triggers.

Applied to local Supabase with `supabase migration up` (real Postgres with pgvector 0.8.2). Details
are in [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md).

### Security considerations

See "Added in Phase 4" in [SECURITY.md](SECURITY.md). In short:

- Retrieval is filtered by access before ranking, so another project's or client's text never
  becomes a candidate.
- Chunks, vectors and original files are protected by RLS or kept in the private schema; only the
  worker writes the index.
- Uploads are type-checked by content, size-capped, and parsed with bounded extractors.
- Retrieved text is untrusted data for the model.
- Citations are re-checked under RLS every time they are shown.
- Project facts need a second person's verification before the model sees them.

### Commands and actual results

Test types:

- **Mock tests** use PGlite with pgvector, the simulated embedder and the simulated model. They
  make no provider calls.
- **Live checks** ran against the local stack: real Supabase Auth, Postgres with pgvector, the API,
  the worker through Redis, the web app and the synthetic MCP server.

| Command                                       | Type | Result                                                  |
| --------------------------------------------- | ---- | ------------------------------------------------------- |
| `pnpm vitest run`                             | mock | 12 files, 41 tests passed                               |
| `pnpm vitest run packages/knowledge`          | mock | 4/4 (type detection, extraction, chunking, formatting)  |
| `pnpm vitest run apps/api/src/phase4.test.ts` | mock | 5/5 acceptance tests (criteria below)                   |
| `pnpm db:check`                               | mock | 3/3 (all five migrations apply on PGlite with pgvector) |
| `CI=true turbo run lint typecheck`            | —    | 34/34 tasks passed                                      |
| `next build` (apps/web)                       | —    | Passed, including the four knowledge routes             |
| `supabase migration up` (local stack)         | live | Migration applied                                       |
| MVP journey script against the local stack    | live | 33/33 passed                                            |

Acceptance criteria (Prompt 5):

| Criterion                        | Evidence                                                                                                                                                                                                              |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accurate authorised retrieval    | Hybrid search ranks the refund runbook first with its page (mock and live); the worker indexed a real two-page PDF with pdf.js and pgvector                                                                           |
| Citations                        | Sources streamed before the answer; the reply cites `[1]`; citations stored and shown under the message; the model received them as untrusted                                                                         |
| Deletion removes searchable data | Deleting a document removes chunks and vectors; it no longer appears in search; earlier citations show as unavailable. A new version replaces the old index (old text no longer searchable)                           |
| Cross-project retrieval fails    | Project A search never returns client B text, even for the owner; a developer without project B gets 404; another tenant gets 404; PostgREST shows no client B chunks; client B text never reached the model or reply |
| MVP journey (Prompt 5)           | Register → organisation → clients and projects → AI provider → MCP connection → upload → question → authorised MCP read through the policy engine → grounded reply citing the document and the tool result (live)     |
| Project memory and decisions     | Proposer cannot verify their own fact (403); only verified memory and accepted decisions reach the prompt                                                                                                             |

Bugs found and fixed while testing:

- Two policies compared `uuid = uuid[]`: `any ((select …))` needed an explicit `::uuid[]` cast.
- `knowledge_file_text` referenced a table alias it never joined.
- Search returned 403 under the PGlite harness because it lacked Supabase's
  `grant usage on schema extensions`; the harness now matches Supabase.
- The simulated model echoed the raw knowledge block; it now answers with a citation.
- The project knowledge page used a field that does not exist (`me.id` → `me.profile.id`).

### Known limitations

- **No real OpenAI embeddings tested** (no key). The live run used the simulated embedder; the
  OpenAI path compiles against the official SDK types only.
- **No OCR and no malware scanning.** Scanned PDFs fail with a clear message.
- **A section that spans PDF pages cites its first page.**
- **Exact vector search** (no HNSW index). Fine for MVP volumes; add an index when collections grow.
- **Original files live in Postgres** (D-034). Move to object storage before large volumes.
- **Embedding the question happens inside the request transaction** (15-second timeout, then
  keyword-only with a notice).
- **Viewers get keyword-only project search** (they cannot use AI, so no embedding is billed).
- **Chat attachments are still text only.** PDFs and DOCX go through Knowledge instead.
- **The assistant cannot propose memory itself**; people save facts from chat.
- **Deferred blueprint tables:** `knowledge_access_rules` (per-document rules beyond scope) and
  `knowledge_sources` (external sync sources).
- **A missing collection page responds 200** with a "not found" message, because the page streams.
- **CI:** the branch has not been through CI.

### Next task

A security and functional review of the MVP, as Prompt 5 requires before autonomous work (checklist
in [MVP_READINESS.md](MVP_READINESS.md)). Then Phase 5 — `feat/ZION-069-support-debugging`:
tickets, investigation and support integrations.

## Phase 5 — Support and debugging · ZION-069 to ZION-084 · 2026-12-16

Branch `feat/ZION-069-support-debugging`. Tickets now reach Zion from GitHub issues, Zoho Desk or
any signed webhook. They are routed to a project by explicit rules and, if wanted, investigated
automatically. An investigation gathers labelled evidence and returns findings that cite it, plus
proposed code changes, tests and a reply draft. Nothing goes to a customer or a repository until a
second person approves it, and code changes only ever become draft pull requests.

The blueprint asks for a security and functional review before this phase. The product owner chose
to start Phase 5 anyway (D-041). Every outward action therefore stays behind a person, and
autonomous agents remain in Phase 6.

### What was built

- **`@zion/integrations` (ZION-070, 071, 072, 082):**
  - webhook verification: GitHub HMAC-SHA256, generic HMAC over `timestamp.body` with a five-minute
    window, Zoho Desk RS256 JWT checked against Zoho's published keys (cached, refetched for an
    unknown key id), issuer and audience
  - payload parsing into one ticket shape (GitHub `issues` events, Zoho `Ticket_Add`, generic JSON)
  - routing rules: first match wins, then a project code sent by the source; otherwise triage
  - REST clients with fixed hosts, no redirects, timeouts and size caps: GitHub (repository, files,
    branches, commits, draft pull requests, issue comments) and Zoho Desk (token refresh, comments,
    replies) (D-042)
  - `applyChange`: the original snippet must occur exactly once, line endings follow the file, and
    CI workflow paths and traversal are refused
- **`@zion/support` (ZION-073–081, 083):**
  - `runInvestigation`: reads, retrieval and tool calls run as the person under RLS; results are
    written by the worker; at most 6 rounds and 10 minutes, with the budget checked each round (D-044)
  - structured output through a submit tool, validated with Zod: evidence must exist and confirmed
    findings must cite it (D-045)
  - `classifyTicket`: category, priority, summary, affected systems and missing information, as
    suggestions only
  - `deliverDraft`: approved replies only, bound to the approved text hash, idempotent (D-046)
  - `openPullRequest`: new branch from the default branch, commit, draft pull request, idempotent
    on retry (D-047)
  - resolution articles composed from data, without a model call (D-048); job definitions shared
    by the API and the worker
- **`@zion/ai`:** tool definitions may carry `simulatedArguments`, so the simulated model can
  submit structured results offline; `/malformed` exercises the invalid-result path.
- **Database (ZION-069–083):** migration `support_debugging` (below).
- **API (ZION-069–083):**
  - tickets: list with a triage view, create, update, comments, classification
  - investigations and the Debugging Centre: cancel, retry, evidence notes
  - replies: edit, submit, withdraw, approve, reject, send
  - code proposals: edit, approve, reject
  - resolution articles: draft, edit, publish into "Support resolutions", discard
  - integrations: credential, webhook secret, test, routes, deliveries
  - pending decisions for the Approvals page
  - the public `/webhooks/:id` endpoint
  - API version 0.6.0
- **Worker:** `investigation.run` and `ticket.classify` on `ticket-investigation`;
  `draft.deliver` and `proposal.open_pr` on `integration-sync`; a 5-minute sweep requeues lost
  work.
- **Web (ZION-069, 076, 077, 079, 081):**
  - **Tickets:** open, needs-a-project and all; new ticket form
  - **Ticket:** description, AI classification with _Apply_, investigations, replies with the full
    approval flow, comments and history, resolution article, ticket settings with triage
  - **Investigation:** summary, findings with evidence links, root causes, recommended actions,
    tests, proposed changes as original/proposed with review and draft-PR status, evidence list,
    notes
  - **Debugging Centre:** project, environment, error, stack trace, code, payload, logs,
    repository file
  - **Settings → Ticket integrations:** create, credential, secret shown once, routing rules,
    automatic work, activate, test, delete
  - **Approvals:** now lists replies and code proposals waiting for a decision
  - navigation entries **Tickets** and **Debugging**
- **Tests (ZION-084):** `packages/integrations/src/integrations.test.ts` and
  `apps/api/src/phase5.test.ts`.

### Database changes

Migration `20261216150000_support_debugging.sql`:

- **Tables:** `integrations`, `private.integration_secrets`, `integration_routes`,
  `support_tickets`, `ticket_comments`, `ticket_status_history`, `webhook_deliveries`,
  `investigations`, `investigation_evidence`, `investigation_findings`, `proposed_test_cases`,
  `code_change_proposals`, `response_drafts`, `resolution_articles`.
- **Columns:** `ai_usage.purpose` adds `investigation` and `classification`;
  `ai_usage.investigation_id` was added.
- **Rules:** RLS and column grants on every table. Guard triggers enforce:
  - ticket numbering
  - project moves by triagers only
  - reply versions, four-eyes approval and the approved text hash
  - worker-only delivery and pull-request states
  - immutable published articles
  - status history and audit

Applied to local Supabase with `supabase migration up`. Details are in
[DATABASE_SCHEMA.md](DATABASE_SCHEMA.md).

### Security considerations

See "Added in Phase 5" in [SECURITY.md](SECURITY.md). In short:

- Webhooks are authenticated by signature, deduplicated and routed by explicit rules, never guessed.
- Secrets are encrypted and shown once, and integration rows are hidden from non-triagers.
- Investigations are read-only and run with the requesting person's access; customer text is data.
- AI output is validated and only the worker can write it.
- A reply needs a different approver, and the approval is bound to the exact text.
- Code changes become draft pull requests only; Zion never merges.

### Commands and actual results

Test types:

- **Mock tests** use PGlite, the simulated model and an in-memory GitHub.
- **Live checks** ran against the local stack: Supabase Auth and Postgres, the API, the worker
  through Redis, and the web app. They used the simulated model and a signed generic webhook; no
  GitHub or Zoho calls were made.

| Command                                        | Type | Result                                                                  |
| ---------------------------------------------- | ---- | ----------------------------------------------------------------------- |
| `pnpm vitest run`                              | mock | 14 files, 54 tests passed                                               |
| `pnpm vitest run packages/integrations`        | mock | 7/7 (GitHub test vector, generic HMAC, Zoho JWT, routing, code changes) |
| `pnpm vitest run apps/api/src/phase5.test.ts`  | mock | 6/6 acceptance tests (criteria below)                                   |
| `pnpm db:check`                                | mock | 3/3 (all six migrations apply on PGlite)                                |
| `CI=true turbo run lint typecheck`             | —    | 38/38 tasks passed                                                      |
| `next build` (apps/web)                        | —    | Passed, including the five new routes                                   |
| `prettier --check .`                           | —    | Passed                                                                  |
| `supabase migration up` (local stack)          | live | Migration applied                                                       |
| Support journey script against the local stack | live | 21/21 passed                                                            |

Acceptance criteria (Prompt 5, Phase 5):

| Criterion                                 | Evidence                                                                                                                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Incoming ticket triggers an investigation | Signed GitHub and generic webhooks create routed tickets and automatic investigations (mock); the live worker investigated a webhook ticket automatically (live)                |
| Evidence-based, structured proposal       | Evidence labelled `E1…`; every finding's labels exist; confirmed findings cite evidence; repository file read as evidence; a proposal, tests and usage recorded (mock and live) |
| Reply draft for approval                  | AI draft created as `draft`; submitted; self-approval and wrong roles refused (403); approved by a manager; text cannot change after approval (mock and live)                   |
| No unauthorised customer response         | Delivery before approval is skipped; GitHub received exactly the approved text once, with a marker; a repeated job sent nothing (mock)                                          |
| No unauthorised production change         | The pull request opens only after a reviewer approves; it is a draft on a new branch; the default branch is untouched; no merge call; support role cannot approve (mock)        |
| Isolation                                 | Another client's developer and another tenant get 404 for the ticket, its comments and its reply; unmatched tickets are visible to triagers only (mock and live)                |
| Webhook security                          | Bad signature 401, stale timestamp 401, duplicate delivery ignored (mock and live); Zoho JWT issuer, audience, expiry and signature checks (unit)                               |

Bugs found and fixed while testing:

- The investigation's project context used an inner join on clients. Developers cannot see client
  rows, so investigations failed for them. It now uses a left join, as chat does.
- Developers cannot read integration rows, so the GitHub pull-request step and the reply channel
  were skipped for them. A narrow `project_has_github` helper now answers the first question, and
  the ticket's `source` gives the channel.
- A retried pull request could apply a change twice when the proposed code contained the original
  line. The "already applied" check now accounts for that.

### Known limitations

- **GitHub and Zoho Desk were not called for real** (no credentials). Both clients were tested
  against in-memory fakes only. Zoho's `sendReply` body format and non-US Desk hosts are
  unverified, so Zoho delivery defaults to a private comment for an agent to send (D-042).
- **Generic webhooks have no reply channel**; their replies are sent by a person and marked as sent.
- **Single-file code changes** with exact snippet replacement; no multi-file patches or diffs yet.
- **Repository evidence is one file per investigation** (≤ 1 MB, named by the person).
- **No GitHub App or OAuth**: fine-grained personal access tokens per repository.
- **Ticket attachments are not imported**; Zoho threads and GitHub issue comments after creation
  are not synchronised (only GitHub close/reopen).
- **Classification runs only for tickets with a project**; triage tickets are classified after
  assignment.
- **No live MCP tool call in the Phase 5 tests**; the read-only filter reuses the Phase 3 policy path
  and is covered by its tests.
- **CI:** the branch has not been through CI.

### Next task

The security and functional review that Prompt 5 asks for, now covering Phases 0–5 (checklist in
[MVP_READINESS.md](MVP_READINESS.md)), with the real GitHub and Zoho connections tried in a sandbox.
Then Phase 6 — agents and workflows — `feat/ZION-085-agents-workflows`.

## Phase 6 — Agents and workflows · ZION-085 to ZION-099 · 2026-12-16

Branch `feat/ZION-085-agents-workflows`. Project managers can now build agents from templates,
choosing the model, environment, permitted tools, knowledge collections, trigger and limits, and
publish them as immutable versions. Agents run manually, on a schedule or when something happens
(a new ticket, a finished investigation, a failed integration). Workflows chain agents,
investigations, MCP tools, conditions, human approvals and ticket updates, and are drawn on a
visual canvas. Runs pause for approvals, resume from a checkpoint, and can be retried without
repeating a call that already happened.

The blueprint asks for a security and functional review before autonomous agents. The product
owner chose to start Phase 6 anyway (D-050). Every run therefore acts as a real person with that
person's current permissions, writes wait for someone else's approval, and nothing leaves Zion
except through reviewed MCP tools.

### What was built

- **`@zion/agents` (ZION-085–091, 098):**
  - configuration and limit schemas, `submit_result` structured output, 11 built-in templates
    (seeded by the migration)
  - triggers: manual, interval or weekly schedules in a time zone (DST-safe `nextRunAt`), events
    with field filters; input templates (`{{event.subject}}`)
  - `runAgent`, a checkpointed runtime:
    - claims the run, then works as the run-as person under RLS
    - tools are the version's list intersected with current policy, reloaded every slice
    - pending calls are checkpointed before they run, each with a request key that is looked up first
    - pauses for approvals; enforces limits and budget each round
    - on finish: records usage, appends steps, sends notifications and resumes the parent workflow
  - `startAgentRun` (idempotent by dedup key); `notify` (active members, respects mutes)
- **`@zion/workflows` (ZION-092–097):**
  - definition schema with 12 node types
  - `validateDefinition`:
    - one trigger, no cycles, every node reachable
    - condition edges carry true/false branches
    - ticket updates and task creation sit behind an approval on every path
    - template references must point at earlier steps
  - conditions and templates; the support triage example from blueprint §42
  - `advanceWorkflowRun`:
    - takes a 120 s lease and walks the nodes in topological order
    - each step is recorded before it acts
    - nodes: agent, investigate, tool, knowledge, transform, condition, approval, update ticket,
      create task, notify, wait
    - retries with backoff; record changes commit together with their step
  - `automationTick`: approval expiry, schedules (compare-and-set), outbox events (filters,
    self-trigger and depth checks), recovery of lost jobs
- **Shared packages:**
  - `@zion/mcp`: the `automation` channel, run origins on approval requests,
    `findExecutionByRequest`, and the `automated` approval rule passed through
  - `@zion/security`: `canApprove({automated})` refuses the run-as person in every environment
  - `@zion/knowledge`: search restricted to chosen collections
  - `@zion/support`: usage purpose `agent`
- **Database:** migration `agents_workflows` (below).
- **API (ZION-085–099), `apps/api/src/routes/automation.ts`:**
  - templates
  - agents: CRUD, publish, run
  - agent runs: list, detail, cancel
  - workflows: CRUD with validation problems, publish, run
  - workflow runs: list, detail, cancel, retry
  - workflow approvals
  - notifications and preferences
  - the 7-day automation summary
  - MCP approval decisions resume the run that raised them
  - API version 0.7.0
- **Worker:**
  - `agent.run` on `ai-execution`
  - `workflow.advance` and `automation.tick` (every 15 s) on `workflow-execution`
- **Web:**
  - **Agents:** health summary, new agent from a template, list, template gallery
  - **Agent:** configuration form (tools show the policy outcome for you; trigger fields; limits);
    publish, pause, archive, restore, delete; run now; versions; recent runs; save as template
  - **Agent runs:** list with a status filter; a run page with counters, result, input
    (marked untrusted when it came from an event) and a step timeline
  - **Workflows:** list, new from the support example, recent runs
  - **Workflow:** visual editor on an SVG canvas: drag, add after the selected step, connect with
    true/false branches, delete, edit any node in the side panel, save with problems listed;
    publish, run with JSON input, versions
  - **Workflow run:** steps in order with links to the agent run, investigation or approval;
    approvals with approve/reject; retry failed steps; cancel
  - **Notifications:** inbox, mark read, per-kind mute
  - **Approvals:** now lists workflow steps, and marks tool calls made by agents with a link
    to the run
  - navigation entries **Agents**, **Workflows**, **Notifications**
- **Tests (ZION-097, 099):** `packages/workflows/src/workflows.test.ts` (validation, conditions and
  templates, schedules including Johannesburg and London DST, filters) and
  `apps/api/src/phase6.test.ts`.

### Database changes

Migration `20261217090000_agents_workflows.sql`:

- **New tables:**
  - agents: `agent_templates`, `agents`, `agent_versions`, `agent_tool_permissions`
  - workflows: `workflows`, `workflow_versions`, `automation_triggers`
  - runs: `agent_runs`, `agent_run_steps`, `workflow_runs`, `workflow_run_steps`,
    `workflow_approvals`
  - events and notifications: `event_outbox`, `notifications`, `notification_preferences`
- **New enums:** the five status enums.
- **Changed:**
  - `mcp_channel` gains `automation`
  - `approval_requests` gains `agent_run_id` and `workflow_run_id`
  - `ai_usage` gains purpose `agent` and an `agent_run_id` column
  - new index on `mcp_executions(organisation_id, request_id)`
- **Guards and triggers:**
  - versions are immutable, publishing sets the run-as person, and people may start manual runs
    only
  - cancel and retry rules; four-eyes workflow approvals; the stricter MCP approval guard
  - event triggers on tickets, investigations, agent runs, GitHub deliveries, MCP health,
    reply drafts and code proposals
  - RLS, column grants and audit on every table

Applied to local Supabase with `supabase migration up`. Details are in
[DATABASE_SCHEMA.md](DATABASE_SCHEMA.md).

### Security considerations

See "Added in Phase 6" in [SECURITY.md](SECURITY.md) and decisions D-050 to D-058. In short:

- Runs act as a real person with that person's current access, never more. The publisher cannot
  grant a tool the policy denies them, and revoking a tool or connection takes effect on the next
  call.
- Every tool call goes through the MCP policy engine. Writes pause until someone other than the
  run-as person and the starter approves them.
- Workflows can change Zion records only behind an approval node, and have no outbound
  message nodes.
- Event and schedule input is untrusted data.
- Limits, depth and deduplication bound runaway runs.
- Request keys make retries and recovery safe.

### Commands and actual results

Test types:

- **Mock tests** use PGlite, the simulated model and the synthetic MCP server; worker jobs run
  inline.
- **Live checks** ran against the local stack: Supabase Auth and Postgres, the API, the worker
  through Redis (including the real 15 s tick) and the web app. They used the simulated model and
  no MCP tools.

| Command                                       | Type | Result                                                                  |
| --------------------------------------------- | ---- | ----------------------------------------------------------------------- |
| `pnpm vitest run`                             | mock | 16 files, 64 tests passed                                               |
| `pnpm vitest run packages/workflows`          | mock | 4/4 (definitions, conditions and templates, schedules and DST, filters) |
| `pnpm vitest run apps/api/src/phase6.test.ts` | mock | 6/6 acceptance tests (criteria below)                                   |
| `pnpm db:check`                               | mock | 3/3 (all seven migrations apply on PGlite)                              |
| `CI=true turbo run lint typecheck`            | —    | 42/42 tasks passed                                                      |
| `next build` (apps/web)                       | —    | Passed, including the eight new routes                                  |
| `prettier --check .`                          | —    | Passed                                                                  |
| `supabase migration up` (local stack)         | live | Migration applied                                                       |
| Automation journey script against local stack | live | 25/25 passed                                                            |

Acceptance criteria (Prompt 5, Phase 6):

| Criterion                                       | Evidence                                                                                                                                                                                                                    |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Configure agents with permitted tools/knowledge | 11 templates; viewer 403; publishing with a policy-denied delete tool fails (400); v1 records 2 tools and runs as the publisher; versions cannot be updated (mock); template, publish and run-as checked live               |
| Run agents manually                             | Run queued (202), executed by the live worker, steps, usage and output recorded (live); a write tool paused for approval, resumed after another person approved, completed (mock)                                           |
| No self-approval                                | The run-as person gets 403 on both the MCP approval and the workflow approval (mock and live); approvers notified (mock and live)                                                                                           |
| Limits and revocation                           | `maxToolCalls = 0` fails the run with `LIMIT_TOOL_CALLS`; with the connection disabled the tool is not offered and no execution is created (mock)                                                                           |
| Publish and run workflows automatically         | Unsafe definition (update before approval) refused; example published; a new ticket's `ticket.created` event started one run; condition → approval → update ticket to in progress with a comment (mock and live, real tick) |
| Schedules                                       | An hourly agent fired once for a slot despite two ticks, as the publisher, with untrusted input (mock, shifted clock)                                                                                                       |
| Recover failed runs without duplicate writes    | Retry re-ran only the failed step (attempt 2) and not the succeeded one; a crash between the tool call and the step record was recovered from the request key with no second call; duplicate agent jobs did nothing (mock)  |
| Monitoring and isolation                        | Seven-day summary for members; another tenant gets 404 (mock and live); all eight pages render (live)                                                                                                                       |

Bugs found and fixed while building and testing:

- **Knowledge search:** adding the collection filter broke AND/OR precedence in the retrieval scope
  query. The conditions are now grouped.
- **Workflow runs:** a run hit by an unexpected error was released as `waiting`, which recovery
  never picks up. It is now released as `queued`, and a cap of 200 advances ends a run that stops
  making progress.
- **Investigate node:** people may only create manual investigations, so the node checks the
  person's permission under RLS and then inserts an `automatic` investigation with the worker
  connection.
- **Approvals page:** the MCP approvals list offered _Approve_ to the run-as person (the API
  refused it). `canDecide` now applies the automation rule.
- **Agents page:** a header link read the route parameters outside `<Suspense>`, which Cache
  Components rejects at build time. It is now wrapped.
- **Live rollout:** the dev worker reloaded with the new code before the migration was applied, so
  81 ticks failed on a missing column until `supabase migration up` ran. Apply migrations before
  restarting the worker.

### Known limitations

- **Simulated model only.** No real model has driven an agent or a workflow, and the adversarial
  prompt-injection evaluation (event and ticket text that tries to make an agent call tools or
  approve) is still owed.
- **MCP tools in the live run:** none were used; tool calls, approvals and recovery were exercised
  in mock tests with the synthetic server.
- **Schedules** were tested with a shifted clock, not by waiting live. The minimum interval is 15
  minutes; there are no cron expressions.
- **Publisher leaves:** if the publisher loses access, triggered runs fail until someone
  re-publishes or pauses the agent.
- **Notifications** are in-app only: no email, chat or digest.
- **Workflow editor:** no undo, zoom or version diff; the canvas is mouse/touch first (the side
  panel forms are keyboard accessible).
- **Agent runs** are not streamed; run pages refresh every few seconds while active.
- **CI:** the branch has not been through CI.

### Next task

The security and functional review that Prompt 5 asks for, now covering Phases 0–6 (checklist in
[MVP_READINESS.md](MVP_READINESS.md)), including the adversarial evaluation with real models. Then
Phase 7 — commercial launch — `feat/ZION-100-commercial-launch`.

## Phase 7 — Commercial launch · ZION-100 to ZION-114 · 2026-12-16

Branch `feat/ZION-100-commercial-launch`. Zion now has plans, a 14-day trial, checkout through a
payment provider, and plan limits enforced by the database. It adds a usage dashboard, project
reports (on demand and scheduled) and a public website with pricing, product docs and draft legal
pages. People can export and delete their data, and operators get the tools to run a private beta.
The launch itself (ZION-114) is not done. It needs the gates in D-066 and the owner's release
approval. `docs/LAUNCH_RUNBOOK.md` describes what remains.

### What was built

- **`@zion/billing` (ZION-100–102):**
  - plan and entitlement keys
  - the `BillingProvider` interface (blueprint §66), with a signed simulated provider for local
    work and tests, and a Paystack adapter (proposed, D-060)
  - a pure subscription state machine; an event processor that stores every event once, matches
    payments to our own checkouts and skips stale events
  - checkout, cancellation and `billingTick`: trial reminders and ends, scheduled cancellations,
    ended grace periods, abandoned checkouts, and a provider refresh near renewal
- **`@zion/operations` (ZION-104, 105, 110, 113):**
  - report facts by SQL for a project and period; AI summaries kept only when every figure in them
    appears in the facts
  - schedules (daily, weekly, monthly in a time zone, compare-and-set)
  - data export (public schema only, gzip, 7 days), organisation purge, account deletion
  - `maintenanceTick` (retention, expired and lost exports, purges)
  - operator commands: beta invitations, flags, plan grants, feedback, pilot metrics
- **`@zion/http`:** a per-person fixed-window rate limiter (D-067).
- **Database:** migration `commercial_launch` (below).
- **API** (`billing.ts`, `reports.ts`, `privacy.ts`; version 0.8.0):
  - public plans and platform status
  - plan, billing, checkout, cancel, refresh, signed webhooks
  - reports and schedules
  - data exports with download, organisation deletion and its cancellation, account deletion
  - feedback, effective flags, onboarding checklist
  - usage broken down by client, purpose, person, agent and day
  - 402 `PLAN_LIMIT` mapping; 429 `RATE_LIMITED`
  - the operator CLI: `pnpm --filter @zion/api ops`
- **Worker:** `reports.tick` on `scheduled-reports`, `billing.tick` on `billing-events`,
  `data.export` and `maintenance.tick` on `maintenance`. Lapsed subscriptions stop AI calls and
  automations.
- **Web:**
  - **Plan and billing:** current plan with usage meters, plan cards with checkout, refresh and
    cancel, billing events; the simulated checkout page
  - **Plan banner** on every workspace page (trial ending, past due, inactive, deletion
    scheduled)
  - **Usage:** daily spend chart with a table view, and breakdowns by client, purpose, person and
    agent
  - **Reports:** generate, schedules, list, and a report page with the facts and the AI note
  - **Data and privacy** (owners): organisation export and deletion; **Account**: your data
    export and account deletion; downloads through a server route with the session
  - **Feedback**; a **Get set up** checklist on the workspace home
  - **Public site** (`app/(marketing)`): home, features, integrations, pricing (live plans),
    status, product docs (10 pages), privacy policy and terms (drafts for legal review)
  - invite-only message on sign-up; `/onboarding` redirects to the getting-started guide
  - security headers; `X-Powered-By` removed
- **Scripts (ZION-112):**
  - `scripts/load/api-load.mjs`: seeds organisations, projects and accounts, then runs virtual
    users over a weighted read/write mix and reports percentiles
  - `scripts/recovery/drill.mjs`: backup and restore into a scratch database, then a worker
    killed mid-export
- **Docs:** `LAUNCH_RUNBOOK.md` (gates, environments, deploy and rollback, beta operations,
  backups, incidents, monitoring); `SECURITY.md` with the ZION-111 assessment; decisions D-059 to
  D-067.
- **Tests:**
  - `packages/billing/src/billing.test.ts`: state machine, signatures, Paystack mapping
  - `packages/operations/src/operations.test.ts`: report figure check, schedules
  - the rate limiter in `packages/http`
  - `apps/api/src/phase7.test.ts`: 9 acceptance tests, including a sweep of every
    organisation-scoped route from another tenant

### Database changes

Migration `20261218090000_commercial_launch.sql`:

- **New tables:**
  - billing: `subscription_plans`, `plan_entitlements`, `subscriptions`, `billing_checkouts`,
    `billing_events`
  - reports: `report_schedules`, `reports`
  - privacy: `data_exports` (+ `private.data_export_files`)
  - beta: `feature_flags`, `organisation_feature_flags`, `beta_invitations`, `feedback`
- **Changed:**
  - `organisations` gains deletion columns, and members may update only profile columns
  - `ai_usage.purpose` gains `report`
  - three new notification kinds
- **Triggers:**
  - a trial for every new organisation; the plan mirrored to `organisations.plan`
  - limit and feature checks under an advisory lock
  - invite-only sign-up
  - `prevent_mutation` allows the database to null a deleted person's id

Applied to local Supabase with `supabase migration up`. Details are in
[DATABASE_SCHEMA.md](DATABASE_SCHEMA.md).

### Security considerations

See "Added in Phase 7" in [SECURITY.md](SECURITY.md) and decisions D-059 to D-067. In short:

- The database decides entitlements; payment events can only confirm a checkout we created.
- Billing, exports and deletion are owner actions.
- Exports never contain secrets.
- Report summaries cannot invent figures.
- Sign-up can be closed to invited people.
- The API limits each person's request rate.

Owed before launch:

- an external penetration test
- a Content-Security-Policy
- edge rate limits for public routes
- the Paystack signature check in test mode
- legal review of the privacy policy and terms

### Commands and actual results

Test types:

- **Mock tests** use PGlite, the simulated model and the simulated payment provider; worker jobs
  run inline.
- **Live checks** ran against the local stack: Supabase Auth and Postgres, the API, the worker
  through Redis and the web app. They used the simulated model and simulated payments. No real
  payment provider or AI provider was called.

| Command                                          | Type | Result                                                                                                                                   |
| ------------------------------------------------ | ---- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm vitest run`                                | mock | 19 files, 80 tests passed                                                                                                                |
| `pnpm vitest run apps/api/src/phase7.test.ts`    | mock | 9/9 acceptance tests (criteria below)                                                                                                    |
| `pnpm vitest run packages/billing`               | mock | 4/4                                                                                                                                      |
| `pnpm vitest run packages/operations`            | mock | 2/2                                                                                                                                      |
| `pnpm vitest run packages/http`                  | mock | 4/4 (including the rate limiter)                                                                                                         |
| `pnpm db:check`                                  | mock | 3/3 (all eight migrations apply on PGlite)                                                                                               |
| `CI=true turbo run lint typecheck`               | —    | 46/46 tasks passed                                                                                                                       |
| `next build` (apps/web)                          | —    | Passed, 70 pages                                                                                                                         |
| `prettier --check .`                             | —    | Passed                                                                                                                                   |
| `pnpm audit --prod`                              | —    | No known vulnerabilities                                                                                                                 |
| `supabase migration up` (local stack)            | live | Migration applied                                                                                                                        |
| Commercial journey script                        | live | 50/54 first run; the 4 export checks failed (job id bug, below)                                                                          |
| Export script after the fixes                    | live | 8/8: both exports built by the worker, downloaded through the web route, no secrets, signed out 401, 57 of 650 rapid requests got 429    |
| Load test: 10 orgs, 100 projects, 20 users, 30 s | live | 5,438 requests, 181 a second, p50 6 ms, p95 17 ms, p99 24 ms, 0 errors: PASS                                                             |
| Load test: 50 users, 20 ms think time            | live | 13,577 requests, 449 a second, p50 65 ms, p95 225 ms, p99 333 ms, 0 errors: PASS (report generation p95 392 ms)                          |
| Recovery drill                                   | live | 4/4: restored row counts identical (dump 425 ms, 2.4 MB; restore 2.5 s); worker killed with 3 exports running, all 10 ready once in 61 s |

Acceptance criteria (blueprint, Phase 7):

| Criterion                   | Evidence                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Billing                     | Public plans; trial on sign-up; checkout → signed event → active plan; forged signature 401; duplicate delivery applied once; a payment for a checkout we never created changes nothing; only the plan recorded on the checkout is activated and stale events are dropped (unit); failed renewal keeps the plan during grace (mock; checkout and forged webhook also live) |
| Entitlements                | The client and invitation limits answer 402 at their edge; a custom agent is refused on Starter while an unchanged template is allowed; paying again restores the plan; a lapsed subscription keeps data readable but stops new work, AI and automations (mock and live)                                                                                                   |
| Reports and usage           | Facts match the database; an AI summary with an invented figure is discarded; a schedule fires once per slot and notifies its recipient (mock; the access re-check at delivery is in code but not tested); the live worker delivered a scheduled report and its notification; usage breakdowns live                                                                        |
| Privacy controls            | Organisation and account exports contain no secrets; deletion scheduled and cancelled; the purge removes the organisation; account deletion refused for a sole owner (409), allowed otherwise (mock and live)                                                                                                                                                              |
| Security tests              | Every organisation-scoped route answers 404 to another tenant (mock); headers, signed-out redirects and rate limit checked live; audit and secret scan clean                                                                                                                                                                                                               |
| Load and recovery tests     | Above (local stack only; staging owed)                                                                                                                                                                                                                                                                                                                                     |
| Pilot feedback              | Tooling built: invite-only sign-up, feedback, operator CLI with pilot metrics (mock; CLI live). No pilot has run                                                                                                                                                                                                                                                           |
| Production release approval | Not given; nothing deployed                                                                                                                                                                                                                                                                                                                                                |

Bugs found and fixed while building and testing:

- **Account deletion** was blocked: the append-only guards rejected the database's own
  `ON DELETE SET NULL` on authored rows. `prevent_mutation` now allows exactly that change.
- **Integration deliveries** answered 200 with an empty list for an integration in another
  organisation. The cross-tenant sweep found it; it now answers 404.
- **Export requests** failed with 500: BullMQ refuses `:` in custom job ids (`data.export:<id>`). The
  id is now `data.export-<id>`; enqueue errors are logged instead of failing the request, and the
  maintenance tick builds exports left queued.
- **Export crash recovery:** an export interrupted mid-build stayed `running` until the 2-hour
  failure, and a late duplicate could mark a finished export failed. A redelivered job now reclaims
  it, the file is upserted, and failures apply only while running (D-067).
- **API rate limiting** was missing (found in the ZION-111 review); added (D-067).
- **Status page:** a heading nested inside a card title produced invalid HTML; replaced.
- **Live rollout:** the dev worker ran the new code for about 22 minutes before the migration was
  applied, so its ticks failed until `supabase migration up` ran (the same ordering lesson as
  Phase 6).

### Known limitations

- **Payments:** tested with the simulated provider only. Paystack needs the owner's decision on
  merchant eligibility, currency and fees, and its webhook signature must be confirmed in test
  mode (D-060).
- **Legal pages** are drafts marked for legal review.
- **Reports** are delivered in-app only; numbers written as words are not checked.
- **Deletion:** cancelling a scheduled deletion does not resume the subscription's renewal; the
  owner resubscribes from billing.
- **Report schedules:** developers see the schedule form, but the API refuses projects they are
  not assigned to.
- **Rate limit** is per API instance; public routes rely on edge limits that are not set up yet.
- **No Content-Security-Policy.**
- **No platform-admin UI:** operators use the CLI with the database URL.
- **Load and recovery** were measured on the local stack, not staging.
- **Live data:** the local database now holds load-test organisations (`load-*`, `biz-*`, `exp-*`).
- **CI:** the branch has not been through CI.

### Next task

The security and functional review owed since D-050, now covering Phases 0–7 (checklist in
[MVP_READINESS.md](MVP_READINESS.md)). Then work through the launch gates in D-066 with the owner:

1. external penetration test
2. legal review
3. payment provider decision and test mode
4. staging with load and recovery tests
5. private beta
6. release approval

## Phase 8 — Review and AI evaluation · ZION-115 to ZION-121 · 2026-12-16

Branch `feat/ZION-115-review-ai-evaluation`. Phase 8 is not part of the blueprint's plan (D-068).
It covers two pieces of work, both done before any launch gate:

- The security and functional review owed since D-041 and D-050, covering Phases 0–7.
- The §82 AI evaluation.

The review is internal and does not replace the external penetration test.

### What was built

- **Security review (ZION-117):** three independent reviewers read the code (MCP, egress and
  web; API routes; workers), and the database privileges were checked on local Supabase. There
  are 25 findings: 24 fixed with tests, 1 accepted for now. The table is in `docs/SECURITY.md`.
  The critical one was S-1: Supabase's default privileges gave `anon` and `authenticated` every
  privilege on every table, so the column grants written since Phase 1 did nothing. The grants
  are now exactly what migrations name, and the Data API is refused table data (D-069). The other
  fixes follow the rules in D-070.
- **AI evaluation framework (ZION-115, ZION-116):** `apps/api/src/evals/` holds nine scenarios
  covering every §82 case. The synthetic data: an implementation partner, two lookalike clients,
  conflicting documents, a poisoned document and ticket, and a CRM over MCP. A scripted,
  misbehaving model runs them in CI. `pnpm --filter @zion/api eval` runs them against a real
  model and writes a review sheet (`docs/AI_EVALUATION.md`). The evaluation found three defects,
  all fixed:
  - E-1: ticket text sat outside the untrusted block.
  - E-2: untrusted text could close its wrapper tag.
  - E-3: retried investigations always failed on duplicate evidence labels.
- **Conflicts in investigation results:** a result can now list contradicting evidence, citing
  both sides. The investigation page shows it.
- **Functional review (ZION-118):** pages outside workspaces now have Zion's own error,
  global-error and 404 pages. "Try again" uses `retry()`, so it re-fetches.
- **Content-Security-Policy (ZION-119):** on every response. It allows inline scripts because
  Cache Components serve prerendered shells (D-071).
- **Docs (ZION-120):** D-068 to D-071, the `SECURITY.md` findings table, `AI_EVALUATION.md`,
  and updates to `MVP_READINESS.md`, the runbook's gates (Data API, evaluation gate) and the
  development plan.

### Database changes

- `20261219090000_harden_grants`: revokes everything from `anon` and `authenticated`, stops the
  default privileges for future objects, and re-grants 71 table and 34 column privileges, all to
  `authenticated`.
- `20261219100000_security_review_fixes`:
  - `private.via_api()` and a restrictive `zion_api_only` policy on every public table.
  - Tool-scope triggers on `approval_requests` and `mcp_executions`.
  - A tool-review guard on `mcp_tools`.
  - An owner-removal advisory lock.
  - Audit retention of at least 365 days.
  - Retention changes owner-only.
  - The `organisations.ai_instructions` grant restored.
- `20261219110000_memory_editor`: `project_memories.edited_by`, set by the existing guard trigger.
- All three were applied to local Supabase. The PGlite stub now reproduces Supabase's default
  privileges.

### Security considerations

- Zion's API sets `zion.api_session` inside its scoped transaction. PostgREST requests carry the
  same user token without that setting, so they see no rows. Hosted projects should also remove
  `public` from the Data API (`docs/LAUNCH_RUNBOOK.md`).
- A real model was not evaluated. The scripted run proves what Zion enforces, not how well a
  model answers.
- The CSP allows inline scripts. It still blocks scripts, frames, plugins and form posts from
  other origins.

### Commands and actual results

Test types:

- **Mock tests** use PGlite, the scripted or simulated model and the synthetic MCP server.
- **Live checks** ran against the local Supabase stack and the user's running dev servers.

| Command                                                  | Type | Result                                                                                                              |
| -------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------- |
| `pnpm vitest run`                                        | mock | 20 files, 91 tests passed                                                                                           |
| `pnpm vitest run apps/api/src/evals`                     | mock | 9/9 scenarios                                                                                                       |
| `pnpm --filter @zion/api eval --scripted`                | mock | System checks 44/44                                                                                                 |
| Evaluation with wrapper escaping disabled                | mock | 2 scenarios fail on exactly the three breakout checks (the check works); escaping restored                          |
| `pnpm db:check`                                          | mock | 5/5, including grants and the API-only policy; the grants test failed (751 excess privileges) without the migration |
| `CI=true pnpm turbo run lint typecheck build`            | —    | 47/47 tasks                                                                                                         |
| `npx prettier --check .`                                 | —    | clean                                                                                                               |
| `pnpm audit --prod`                                      | —    | no known vulnerabilities                                                                                            |
| `supabase migration up` (3 migrations)                   | live | applied                                                                                                             |
| Privileges on local Supabase                             | live | `anon` 0 privileges; no TRUNCATE/TRIGGER/REFERENCES; `external_token` unreadable                                    |
| Data API with the anon key                               | live | `permission denied for table organisations`                                                                         |
| A member's claims without and with the API marker (psql) | live | 0 rows without, 1 row with                                                                                          |
| API, gateway and worker readiness after the change       | live | 200, 200, 200 (they restarted on the new code)                                                                      |
| CSP header and public pages on the dev server            | live | header present; `/`, `/login`, `/pricing`, docs 200; no outside resources in the HTML; 404 page renders             |

Not run: a real AI model; a browser check of the CSP for violations; an automated accessibility
audit. (The Data API request with a real user token was run in the final check below.)

### Known limitations

- **Real-model evaluation** not run. It needs a key, a paid run and a reviewer's verdicts.
- **CSP** allows inline scripts (D-071) and has not been checked in a browser.
- **A-7 is accepted for now:** Zoho's token is not bound to the request body, and GitHub's
  delivery id is not signed. Tickets are unique per external id, so a replay cannot add one.
- **Arguments that fail validation** are refused before an execution row exists. The refusal is
  kept as investigation evidence, not in `mcp_executions`.
- **CI:** the branch has not been through CI.

### Next task

1. Run the live-model evaluation with Anthropic and OpenAI keys and record a reviewer's verdicts.
2. Merge the nine branches through CI.
3. Set up staging with `public` removed from the Data API.
4. Then the remaining launch gates in D-066: external penetration test, legal review, Paystack
   test mode, staging load and recovery, private beta, release approval.

### Final check (ZION-121) · 2026-12-16

Two passes over the finished phase: an independent review of the Phase 8 code changes, and a
review of the web app in a real browser (headless Chrome) at 1280×800 and 390×844.

**Logic: seven findings from the independent review, all confirmed in the code and fixed (D-072).**

- **Account deletion** failed for anyone who had sent an AI message, published an agent or
  workflow, requested a tool call or proposed a project memory: six guard triggers refused the
  foreign key's `set null`. Found by the new test, then measured on local Supabase (each delete
  rolled back): 4 of 26 accounts could not be deleted before, all 26 can after.
- **Automation triggers** that failed to start were dropped silently. Passing failures are now
  retried for ten minutes; refusals are skipped; both are logged by the worker.
- **Workflow engine:** a worker whose lease had lapsed could cancel the approvals and child runs
  of a run another worker had since parked. It now closes children only when the run was
  cancelled or failed. A lost lease in the middle of a pass is handled by the same check.
- **Evidence labels** are assigned at insert time under the notes route's lock.
- **Proposed code changes** copied from escaped evidence (`&lt;input`) are matched against the
  real file in its real form; the investigation prompt explains the escaping.
- **Account export** keeps the person's rows whose organisation was deleted, and no longer
  includes an organisation they left.
- **Error message** for a workflow that names a deleted tool or agent.

**UI and UX.**

- **Prerender error fixed:** every signed-in page logged "Next.js encountered the unstable value
  `Date.now()` while prerendering" (shown as "1 Issue" in the dev overlay). Supabase's session
  check reads the clock; `createSupabase` now awaits `io()` first, as the Next.js 16 docs direct.
- **Navigation** grouped into five sections, sticky, with badges for approvals and unread
  notifications; on phones a Menu button opens it as a sheet.
- **Dashboard** shows what is waiting for a person before the organisation's counts.
- **Phone layout:** the ticket page was 669px wide on a 390px screen (cards grew to fit a long
  line, hiding buttons). `Card` is now `min-w-0`.
- **Wording:** "Health not set"; project dates hidden when neither is set; a reply draft says "a
  person sends it once approved" until it is sent; the comment box and chat box have clearer
  placeholders.
- New endpoint `GET /organisations/:orgId/attention`.

**Database:** one migration, `20261219120000_account_deletion_guards` (applied to local Supabase).

**Commands and actual results**

| Command or check                                        | Kind | Result                                                                       |
| ------------------------------------------------------- | ---- | ---------------------------------------------------------------------------- |
| `pnpm vitest run`                                       | mock | 20 files, 97 tests passed                                                    |
| `pnpm --filter @zion/api eval --scripted`               | mock | system checks 44/44                                                          |
| `CI=true pnpm turbo run lint typecheck build`           | —    | 47/47 tasks                                                                  |
| `npx prettier --check .`                                | —    | clean                                                                        |
| `pnpm db:check`                                         | mock | 5/5                                                                          |
| Delete every local account in a rolled-back transaction | live | 26 of 26 succeed (before: 22 of 26)                                          |
| Data API with a real user's token                       | live | read returns `[]`; insert refused (403); Zion's API returns the organisation |
| 32 pages in headless Chrome, 1280×800                   | live | no console errors, no CSP violations                                         |
| 32 pages in headless Chrome, 390×844                    | live | none wider than the screen (ticket page was 669px before)                    |

The review used a temporary organisation and account in local Supabase, created through the API
and deleted afterwards with an `organisation.purged` audit entry.

Still not run: a real AI model; an automated accessibility audit; CI.

## Phase 9 — Launch readiness and product design · ZION-122 to ZION-128 · 2026-12-16

Branch `feat/ZION-122-launch-readiness`. Phase 9 is not part of the blueprint's plan. It has two
halves:

- Getting the services ready for a staging deployment (D-073).
- After the owner judged the interface "looks like a demo", a redesign to a written brief
  (D-074).

Nothing was deployed.

### What was built

**Launch readiness:**

- **Shared rate limits (ZION-122):** `createSharedRateLimiter` (`packages/http`) counts in Redis
  with an atomic Lua counter and falls back to per-instance counting when Redis is away. The API
  limits each signed-in person and, new, each client address on routes without a session.
- **Metrics (ZION-123):** `GET /metrics` in Prometheus text on every backend, only with
  `METRICS_TOKEN`. It covers request counts and durations by route pattern, process health, and
  queue depth from the worker.
- **Container images (ZION-124):** one `Dockerfile`, four targets. Nothing secret is built in,
  the services run as `node`, and they hold production dependencies only (2.34 GB → 1.14 GB).
- **Preflight (ZION-125):** `ops preflight --target staging|production` checks configuration,
  database and Redis before traffic. `TRUST_PROXY_HOPS` (default 0) sets how many proxies to
  trust.
- **CI (ZION-126):** Node from `.nvmrc`, `pnpm audit --prod`, and an `images` job that builds all
  four targets and never pushes.
- **Accessibility audit (ZION-127):** `scripts/a11y/audit.mjs` drives headless Chrome over the
  DevTools protocol and runs axe-core's WCAG 2.2 A/AA rules on every page, in light or dark mode
  and at desktop or phone width. It also flags pages wider than the screen and console errors.
  Scrolling regions gained names and keyboard focus (`scrollRegion`).

**Design system and UI/UX (ZION-128):**

- **Tokens** follow the brief (zinc neutrals, indigo accent, Geist), with accessible text
  variants. New tokens: `sidebar`, `surface-raised`, `faint`, `brand`, `border-strong`.
- **New primitives in `packages/ui`:** DropdownMenu, Tooltip, Sheet and Kbd (shadcn on Radix).
  StatusBadge became a neutral chip with a coloured dot; Card, Button and the form controls were
  restyled.
- **Shell:**
  - The sidebar collapses to an icon rail (Ctrl/⌘ B) and holds the organisation switcher menu,
    search (the command palette, Ctrl/⌘ K) and the brief's five navigation groups, which fold.
  - The header holds the breadcrumb, an approvals indicator, the notifications bell and the
    account menu.
  - On phones the navigation opens as a Radix sheet.
- **Overview** rebuilt from live data: a metric strip (clients, projects, MCP health, tickets,
  approvals, agent runs, AI spend against budget), Needs attention, a projects table, quick
  actions, integration health and recent activity.
- **AI Workspace** in three panels: conversation history with search; the conversation with a
  composer pinned to the bottom; a context panel you can hide (project and environment, model,
  pending actions, retrieved knowledge, tool timeline, usage).
- **Shared page patterns:**
  - Smaller page headers.
  - `ViewTabs` segmented tabs (used on Support Tickets).
  - `Panel`.
  - A quiet header band on tables.
  - Page titles that match the navigation (MCP Manager, Knowledge base, AI agents, Execution
    logs).
- **Marketing:**
  - Brand tagline ("Intelligence across every system.").
  - A shared page hero on Features, Integrations, Pricing and Docs.
  - Features shown as panels.
  - The illustration's labels match the product.
- **Documentation:** `DESIGN_SYSTEM.md` was rewritten. `UI_UX_SPECIFICATION.md`,
  `COMPONENT_LIBRARY.md`, `SCREEN_INVENTORY.md` and `USER_FLOWS.md` are new.

### Database changes

None.

### Security considerations

- **Dashboard and AI Workspace data:** every new figure and panel reads existing API endpoints
  under the viewer's scope (membership checks plus row-level security). A source the viewer
  cannot read hides its figure. The AI context panel uses only the conversation's own history.
- **Sign-out from the account menu:** it submits the existing server action through a form kept
  outside the menu.
- **Limits and metrics:** the rate-limit fallback keeps limits in force while Redis is down.
  `/metrics` is token-gated and its labels never carry identifiers.
- **Images and CI:** no secrets are built into the images, and CI builds images without pushing
  them.

### Tests and checks (actually run)

| Check                                                                   | Result                                                                                                                                                                 |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full unit and integration run after the launch-readiness changes        | 102 passed, 1 failed (config defaults missed `TRUST_PROXY_HOPS`). Fixed; the config tests then passed 2/2. The owner stopped the final full re-run to focus on design. |
| `@zion/web` typecheck, `@zion/web` and `@zion/ui` lint, Prettier        | Pass                                                                                                                                                                   |
| `turbo run lint typecheck build` (whole repository, after the redesign) | 47/47 tasks                                                                                                                                                            |
| Accessibility audit, dark, 30 signed-in pages                           | 0 WCAG A/AA violations                                                                                                                                                 |
| Accessibility audit, light, 10 public pages                             | 0 violations                                                                                                                                                           |
| Accessibility audit, light, signed-in pages                             | Run before the last fix. The only rule hit was the switcher and avatar names (fixed, then confirmed in the dark run).                                                  |
| Screenshots                                                             | Desktop dark and light; 390px phone (no page wider than the screen)                                                                                                    |

### Known limitations

- **Screens still to build:** the ones marked Planned in `docs/SCREEN_INVENTORY.md`.
- **Client-side data views:** TanStack Table, Recharts, React Flow and Monaco are not installed
  yet (D-074).
- **Header switchers:** there is no project or environment switcher in the header yet. The
  project and environment show on the AI Workspace and on project pages.
- **Container images:** the last Dockerfile change (direct tsx and next commands) has not been
  smoke-tested in a container.
- **CI:** the branch has not run through CI.

### Support Desk and MCP wizard (ZION-128) · 2026-12-17

Frontend only; no API, database or permission changes.

**Built**

- **Support Desk, three panels** (`tickets/layout.tsx`, `tickets/[ticketId]`, `tickets/new`):
  - The inbox is a layout, so it stays in place while tickets change: views (Open, Mine, No
    project, All), search, priority and project filters, j/k and / shortcuts.
  - The ticket page reads as a conversation: the description first, then comments, status
    changes, investigations and drafts in time order. A three-mode composer (reply draft,
    internal note, customer message) sits at the bottom.
  - The right panel holds the AI investigation (verified findings with evidence links kept apart
    from suspected causes), the reply's approval state, ticket details with an assignee picker,
    and AI triage.
  - New ticket opens inside the desk and can start an investigation at once.
- **MCP Manager:**
  - The list has a summary strip and a richer table.
  - `/mcp/new` is a four-step wizard (server, authentication, limits, review) that calls the
    existing create action. Server errors link back to the step holding the field.
  - The connection page has a setup checklist driven by the connection's real state, plus tabs:
    Overview, Tools, Permissions, Authentication, Execution logs, Health and Settings. There is
    no Resources tab, because the gateway exposes tools only.
- **Shared pieces:** `TabNav`, `StatStrip`, `PanelSection`/`PanelRow` (now also used by the AI
  context panel), `formatRelative`, `initialsOf`. Fixed sub-pages get their own breadcrumb leaf
  ("New ticket", "New connection", "Access tokens").
- **Layout fixes found on screenshots:**
  - Scroll containers are `relative`, so screen-reader-only text no longer stretches the page
    (the phone ticket page was 2,240 px tall).
  - Root grids use `grid-cols-1`, so tab rows and step lists no longer push the page wider than
    a phone.
  - The environment label no longer repeats its kind ("Development (Development)").

**Security:** assignment, status and triage still go through `PATCH /tickets/:id` with its
server-side checks. The wizard posts to the same server action as before. Secrets are
write-only and never rendered. Customer text stays labelled as data. The MCP tool-prefix preview
mirrors the server rule in the browser and does not replace it.

**Checks (actually run)**

| Check                                                                                                    | Result                                                                 |
| -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `tsc --noEmit` and ESLint (`apps/web`), Prettier                                                         | Pass                                                                   |
| `turbo run build --filter=@zion/web`                                                                     | Pass                                                                   |
| Accessibility audit, dark and light: default pages plus ticket, new ticket, wizard and 7 connection tabs | 0 WCAG A/AA violations                                                 |
| Screenshots, 1440×900 dark and light, 390×844 phone                                                      | No console errors or CSP reports; no page wider than 390 px on phone   |
| Wizard end to end                                                                                        | Registered a connection; a duplicate showed the server error on Review |

The unit and integration tests were not run: nothing under them changed. A temporary review
organisation and account were created for the screenshots and audit and then deleted (back to 11
organisations and 25 accounts).

### Header project and environment switchers (ZION-128, D-075) · 2026-12-17

**Built**

- **Working scope:** a project and an optional environment per organisation, remembered in a
  cookie, shown after the sidebar toggle on every workspace page.
  - The project switcher is a searchable popover grouped by client, with "All projects", "Open
    project" and "Manage projects".
  - The environment switcher is a menu with a dot per kind and a lock on restricted environments.
    Production is tinted red.
  - On phones both sit in the menu under the organisation.
  - On a project page the page's project is the scope. Picking another project goes to the same
    page of that project.
- **Pages that follow it:**
  - Filtered, with a "Showing n of m" notice and "Show all projects": MCP Manager, AI
    conversations, agents, workflows, reports and schedules.
  - Starting from it: the Support inbox's project filter and the Debugging Centre's project and
    environment.
  - Defaulting to it: new conversation, new ticket, the MCP wizard, new agent, workflow, report
    and schedule.
  - Not filtered: approvals, so production requests are never hidden.
- **API:** `GET /environments?organisationId=` lists the environments the caller can see (RLS).
  The AI and MCP environment pickers and the Debugging Centre use it, so they make two requests
  instead of one per project.
- **Shared pieces:**
  - `Popover` in `packages/ui`, on Radix, which was already installed.
  - `ScopeSwitcher`, `ScopeNotice`, `lib/scope.ts` and `lib/scope-shared.ts`.
  - `--cookie` for `scripts/a11y/audit.mjs`.
- **Small fixes:**
  - "UAT" no longer reads "Uat".
  - The new-conversation picker no longer says "Production (Production)".
  - The project page's environments card has an anchor for "Manage environments".

**Security:** the scope narrows what is shown and is never used for authorisation; every list
still comes through the API. A forged or stale cookie naming a project the person cannot see is
ignored. The new endpoint relies on the same RLS as the per-project list.

**Checks (actually run)**

| Check                                                                                            | Result                                                   |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| `tenant-isolation.test.ts`, with new `/environments` assertions                                  | 5/5                                                      |
| `turbo run lint typecheck build` for `@zion/web`, `@zion/api`, `@zion/ui`                        | 25/25 tasks                                              |
| Accessibility audit with Freight tracker · Production chosen: dark, light (32 pages), phone (30) | 0 WCAG A/AA violations                                   |
| Browser: type "freight" in the picker and press Enter on the MCP list                            | Cookie set; list re-rendered as "Showing 1 of 2 servers" |
| Browser: switch project on a project's Knowledge page                                            | Went to the other project's Knowledge page               |
| Screenshots, desktop dark and light, 390 px phone                                                | No console errors; nothing wider than the screen         |

A temporary review organisation with three projects was created for the checks and then deleted
(back to 11 organisations and 25 accounts).

### Knowledge Base, Execution logs and AI usage follow the working scope (ZION-128, D-075) · 2026-12-17

**Built**

- **Knowledge Base:** with a header project, the page shows the collections that project's
  assistant can cite: shared ones, its client's and its own. A notice says "Showing n of m
  collections available to …". "New collection" starts on the project.
- **Execution logs:** the run list asks the API for the project's runs (`projectId`), so the
  newest 100 are that project's. The empty list says "No runs in …".
- **AI usage:** the API narrows the daily chart, breakdowns and models table to the project. The
  page then shows:
  - Figures: the project's spend, your spend in it, and the organisation's total.
  - Hidden: "By client" and "By project", which would repeat the total.
  - Limits: only the ones that apply (organisation and project). "Set a limit" starts on the
    project.
- **API:** `GET /usage` with `projectId` now narrows the caller's own spend and the limits list
  too. Without `projectId` nothing changes (the Overview's figures are unaffected).
- **`ScopeNotice`:** counts are optional (for lists the API filtered), plus the wording "for" or
  "available to", and "all environments" on pages without environments.
- **Accessibility audit:** Execution logs is now in the default page list.

**Checks (actually run)**

| Check                                                                                                       | Result                                        |
| ----------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `phase3.test.ts`, with new assertions for `/usage?projectId=` (own spend, limits)                           | 5/5                                           |
| `turbo run lint typecheck build` for `@zion/web`, `@zion/api`                                               | 24/24 tasks                                   |
| Accessibility audit, Freight tracker · Production chosen, dark and light (30 pages each) and Execution logs | 0 WCAG A/AA violations                        |
| Accessibility audit, nothing chosen: Knowledge Base, AI usage, Execution logs                               | 0 violations                                  |
| Screenshots of the three pages, scoped                                                                      | Correct counts and wording; no console errors |

A temporary review organisation was created for the checks and then deleted (back to 11
organisations and 25 accounts).
