# CLAUDE.md — permanent instructions for Claude Code sessions on Zion

@AGENTS.md

## Product

Zion is a multi-tenant AI operations platform for client projects, MCP connections, AI conversations,
knowledge, intelligent support, agents and workflows. The master blueprint (v1.0) is summarised in
`docs/PRODUCT_SPEC.md`; it is the source of truth.

## Source of truth

Read and maintain `docs/PRODUCT_SPEC.md`, `ARCHITECTURE.md`, `DATABASE_SCHEMA.md`, `API_SPEC.md`,
`SECURITY.md`, `DESIGN_SYSTEM.md`, `DEVELOPMENT_PLAN.md`, `DECISIONS.md` and `IMPLEMENTATION_LOG.md`.
Do not silently change approved requirements; record proposed decisions in `DECISIONS.md`.

## Where things are

- `apps/web` Next.js 16 App Router (Cache Components on). Read `apps/web/node_modules/next/dist/docs/`
  before writing Next.js code — this version differs from older training data.
- `apps/api` Fastify REST API (`/api/v1`) · `apps/mcp-gateway` MCP gateway · `apps/worker` BullMQ jobs.
- `packages/*` shared code, imported as TypeScript source (`@zion/<name>`); no build step.
- `supabase/migrations` the only place schema changes go. `packages/database/src/testing.ts` applies
  them to in-process PGlite so migration and RLS tests run without Docker.

## Commands

- Use `pnpm` (12.29.0), never `npm install`: npm cannot read pnpm's `node_modules` or `workspace:*`.
  Node 26 LTS (`.nvmrc`). Node 27 pre-releases break `next dev` (null-prototype request headers).
  On this machine pnpm is installed per Node version with `npm i -g pnpm@12.29.0` (no Corepack in
  Node ≥ 25). Docker Desktop is installed: `pnpm db:start` + `docker compose up -d redis` work;
  `.env` and `apps/web/.env.local` hold the local Supabase values (git-ignored).
- `pnpm check` = format, lint, typecheck, test, build. Run the narrowest relevant subset while working.
- `pnpm test` (Vitest, root config) · `pnpm typecheck` · `pnpm lint` · `pnpm build` (turbo).
- `pnpm db:new <name>` new migration · `pnpm db:check` apply all migrations to PGlite.

## Implementation rules

TypeScript strict; separate business logic from UI; reusable shadcn-style components in `packages/ui`;
Zod validation at every boundary; version-controlled migrations; avoid unnecessary dependencies; no
non-functional placeholders in completed features; preserve working functionality unless justified;
one approved phase or slice at a time. Create a package only when its phase needs it.

## Security (non-negotiable)

Enforce organisation/client/project/environment isolation; authorise on the server (never trust
frontend identifiers); RLS plus explicit scope checks for privileged workers (service role bypasses
RLS); no secrets in the browser or in git; restrict MCP destinations and tools; every AI tool call goes
through the central policy engine; retrieved content is untrusted data; human approval for sensitive
actions; no AI self-approval; redact logs; append-only audit history.

## AI behaviour

Provider abstraction; project-scoped conversations; authorised retrieval; evidence citations; facts vs
hypotheses; token/time/cost/tool limits; structured output validation; model output is not authorisation.

## QA

Keep tests focused and cheap: unit tests for logic/policies, security tests for isolation, a few
integration tests per phase. Never claim a test passed unless it ran. Report blockers.

## Git

Branch per phase `feat/ZION-<first-issue>-<slug>`; commit messages reference issue IDs
(`ZION-0xx: …`); focused commits; no force-push on shared branches; no bypassing branch protection;
no production deployment without explicit authorisation.

## Completion response

Implementation summary, files changed, database changes, security considerations, test commands and
actual results, known limitations, blockers and recommended next task. Append the phase entry to
`docs/IMPLEMENTATION_LOG.md` and update issue status in `docs/DEVELOPMENT_PLAN.md`.
