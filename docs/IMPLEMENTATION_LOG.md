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
