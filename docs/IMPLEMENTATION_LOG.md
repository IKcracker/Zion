# Implementation log

One entry per phase or slice: what was built, files, database changes, security notes, commands
run with their actual results, limitations, and the next task. Newest first.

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
