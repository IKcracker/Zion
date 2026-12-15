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
