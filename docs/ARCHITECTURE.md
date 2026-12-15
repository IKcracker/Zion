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
runner).

Planned per blueprint §9, created when their phase starts: `auth`, `validators` (Phase 1); `mcp`,
`security`, `integrations` (Phase 2); `knowledge` (Phase 4); `agents`, `workflows`
(Phase 6); `billing` (Phase 7).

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
`mcp.health_sweep` on `mcp-health`, scheduled every `MCP_HEALTH_INTERVAL_SECONDS`.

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

## Environments

Local → PR preview → staging → production, each with separate databases and credentials. No real
client data in developer environments without permission and sanitisation.
