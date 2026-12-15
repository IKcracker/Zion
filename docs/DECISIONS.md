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
