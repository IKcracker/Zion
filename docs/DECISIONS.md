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
