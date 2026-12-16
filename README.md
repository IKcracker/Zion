# Zion

Multi-tenant AI operations, MCP management and intelligent software support platform.

Zion centralises clients, projects, environments, MCP servers, AI providers, persistent project
knowledge, support investigations, agents, workflows and approvals, with strict tenant isolation.
See [docs/PRODUCT_SPEC.md](docs/PRODUCT_SPEC.md).

> **Status:** Phases 0–7 built (foundation, tenancy, MCP, AI workspace, knowledge, support,
> agents and workflows, commercial launch). Not deployed: production needs the launch gates in
> [docs/LAUNCH_RUNBOOK.md](docs/LAUNCH_RUNBOOK.md). See
> [docs/DEVELOPMENT_PLAN.md](docs/DEVELOPMENT_PLAN.md) and
> [docs/IMPLEMENTATION_LOG.md](docs/IMPLEMENTATION_LOG.md).

## Repository

| Path                     | What                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `apps/web`               | Next.js 16 frontend (App Router, Tailwind v4, shadcn/ui)                                                     |
| `apps/api`               | Fastify REST API (`/api/v1`)                                                                                 |
| `apps/mcp-gateway`       | MCP gateway (protocol endpoints arrive in Phase 2)                                                           |
| `apps/worker`            | BullMQ background worker                                                                                     |
| `packages/config`        | Env validation (Zod), shared ESLint config                                                                   |
| `packages/http`          | Shared Fastify foundation: request IDs, envelopes, health                                                    |
| `packages/observability` | Structured logging with secret redaction                                                                     |
| `packages/database`      | Postgres pool, migration loader, PGlite test harness                                                         |
| `packages/queue`         | Redis/BullMQ connection and queue defaults                                                                   |
| `packages/types`         | Shared types (API envelopes, queue names)                                                                    |
| `packages/ui`            | Design tokens and shared React components                                                                    |
| `packages/<domain>`      | Business logic per area: auth, security, mcp, ai, knowledge, support, agents, workflows, billing, operations |
| `scripts/`               | Load test and recovery drill (Phase 7)                                                                       |
| `supabase/`              | Supabase config and SQL migrations                                                                           |
| `docs/`                  | Specification, architecture, security, decisions, log                                                        |

## Prerequisites

- Node.js 22 or 26 LTS (`.nvmrc`: 26; Node 27 pre-releases break `next dev`) and pnpm 12
  (`npm i -g pnpm@12.29.0`; Node ≥ 25 no longer bundles Corepack).
  Do not run `npm install` here: npm cannot read pnpm's `node_modules` layout or `workspace:*` links.
- Docker, for the optional local Supabase stack and Redis

## Local setup

```bash
pnpm install
cp .env.example .env                 # local-only values; never commit .env
docker compose up -d redis           # Redis for the worker
pnpm db:start                        # local Supabase (Postgres, Auth, Storage) — needs Docker
pnpm dev                             # web :3000, api :4000, mcp-gateway :4100, worker :4200
```

Without Docker, everything still starts. API and gateway readiness show their database as
`not_configured` when `DATABASE_URL` is empty. The worker reports `degraded` until Redis is reachable.
For server-side settings in the web app, put them in `apps/web/.env.local`. Next.js reads env files
from the app directory.

### Signing in locally (Phase 1)

1. `pnpm db:start`, then copy the printed API URL, anon key and JWT secret into `.env`
   (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_URL`,
   `SUPABASE_JWT_SECRET`), and set `DATABASE_URL`. Copy the `NEXT_PUBLIC_*`, `NEXT_PUBLIC_SITE_URL`
   and `ZION_API_URL` lines into `apps/web/.env.local`.
2. `pnpm dev`, open http://localhost:3000/register, then create an organisation. Local auth emails
   (confirmation, reset) are captured by Supabase's mail catcher (Inbucket/Mailpit).
3. Invite teammates from **Team**. The one-time link is shown to you to share.

### MCP connections locally (Phase 2)

1. Set `ZION_VAULT_KEYS` and `ZION_MCP_TOKEN_SECRET` in `.env` (generation commands in
   [.env.example](.env.example)) and keep `MCP_ALLOWED_PRIVATE_HOSTS=127.0.0.1:4300`, then
   `pnpm db:start` (or `pnpm exec supabase migration up` on a running stack) and `pnpm dev`.
2. `pnpm mcp:synthetic` starts a deterministic test MCP server on http://127.0.0.1:4300/mcp
   (two reads, a simulated write, a destructive tool that policy blocks).
3. In Zion open **MCP** → register that URL against a project environment → **Test** →
   **Discover tools** → approve tools → **Activate**. Try a read; writes go to **Approvals**.
4. **MCP → External access** issues a project-scoped token. Connect Claude Code with the command
   shown there:
   `claude mcp add --transport http zion http://localhost:4100/projects/<projectId>/mcp --header "Authorization: Bearer <token>"`.
   Only approved, enabled tools are listed; writes still wait for approval in Zion.

### AI workspace locally (Phase 3)

1. Run `pnpm exec supabase migration up` on a running stack (or `pnpm db:start`), and keep
   `ZION_VAULT_KEYS` set: provider keys are encrypted with it.
2. To try the workspace without a provider account, set `ZION_ENABLE_SIMULATED_AI=true` in `.env`
   and restart `pnpm dev`. In **AI workspace → AI settings**, add the _Simulated_ provider. Its
   replies are fixed; type `/tool <namespace>__<tool> {"id":"rec_001"}` to make it call an MCP
   tool, `/tools` to list the tools it was given, `/slow` for a long reply to stop, `/fail` for a
   provider error.
3. For real models, add **Anthropic** or **OpenAI** in AI settings with an API key from the
   provider's console (for Anthropic: console.anthropic.com → API keys), then **Test**. The key is
   encrypted on the server and never shown again; the provider becomes active when the test
   passes. Enable the models you want and pick a default.
4. Open **AI workspace**, choose a project (and an environment if the assistant should use that
   environment's approved MCP tools) and start a conversation. Project instructions, business
   rules and a default model are on the project page; spend and monthly limits are under **Usage**.

### Knowledge locally (Phase 4)

1. Apply the new migration (`pnpm exec supabase migration up`). Keep the worker running (`pnpm dev`
   starts it): uploads are indexed by the worker through Redis, and a document stays _Queued_
   until it runs.
2. Embeddings need an active **OpenAI** provider in AI settings (`text-embedding-3-small`).
   Anthropic has no embeddings API. Without OpenAI, set `ZION_ENABLE_SIMULATED_AI=true` (read by the
   API and the worker) and add the _Simulated_ provider: it uses a deterministic offline embedder,
   which is good enough for keyword-like matches in development. With neither, search falls back to
   keywords only.
3. Open **Knowledge**, create a collection (shared, client or project), and upload PDF, DOCX,
   Markdown or text files up to 10 MB, or write an article. The document page shows indexing
   progress, versions and chunk previews.
4. On a project, **Knowledge →** has project search, project memory (facts someone else verifies)
   and architectural decisions. Conversations with _Project knowledge_ switched on answer from the
   documents and cite them as `[1]`, `[2]`, with the sources listed under your message.
5. For the whole MVP journey (documents plus an MCP read in one answer), also run
   `pnpm mcp:synthetic` and connect it as in the MCP section above.

### Support locally (Phase 5)

1. Apply the new migration (`pnpm exec supabase migration up`) and keep the worker running:
   investigations, classification, reply delivery and pull requests run there.
2. **Tickets** lists tickets; create one in a project and tick _Start an AI investigation_. With
   `ZION_ENABLE_SIMULATED_AI=true` and the _Simulated_ provider, the investigation completes offline
   with evidence, findings, a proposed change and a reply draft.
3. A reply is edited and submitted by one person and approved by a different owner, admin or
   manager; then _Send reply_ (through GitHub or Zoho Desk) or _Mark as sent_.
4. **Debugging** (Debugging Centre) takes an error, stack trace, code, payload, logs or a repository
   file and runs the same read-only investigation.
5. **Settings → Ticket integrations** (owners and admins): add a signed webhook, GitHub issues or
   Zoho Desk; store the credential; copy the webhook secret (shown once); add routing rules; choose
   who automatic work runs as; activate. External services need a reachable address: set
   `ZION_PUBLIC_API_URL` (for example a tunnel) so the page shows the right webhook URL.
6. A generic webhook can be tried with curl: sign `<timestamp>.<body>` with HMAC-SHA256 using the
   secret and send `X-Zion-Timestamp` and `X-Zion-Signature: sha256=<hex>` to
   `/api/v1/webhooks/<integration id>`.

### Agents and workflows locally (Phase 6)

1. Apply the new migration (`pnpm exec supabase migration up`) and keep the worker running: agent
   runs, workflow steps, schedules and events (a tick every 15 seconds) run there.
2. **Agents → New agent**: pick a project and a template, then choose the model, environment,
   permitted tools (each shows what the policy allows _you_), knowledge collections, trigger and
   limits. _Save draft_, then _Publish_; scheduled and event runs act as the publisher.
3. _Run now_ with a task. With the _Simulated_ provider, `/tool <name> {json}` in the task makes the
   agent call that tool; writes pause until someone other than you approves them under
   **Approvals**.
4. **Workflows → New workflow** and pick an agent to start from the support triage example (new
   ticket → agent → condition → approval → update ticket). Arrange and edit steps on the canvas,
   _Save draft_, fix any listed problems, _Publish_, then create a ticket in that project.
5. **Notifications** shows approval requests and failed runs; mute kinds you don't want.

### Billing, reports and privacy locally (Phase 7)

1. Apply the new migration (`pnpm exec supabase migration up`) and keep the worker running: report
   schedules (every 5 minutes), billing (every 30 minutes), maintenance (hourly) and data exports
   run there.
2. Every new workspace starts a 14-day Professional trial. **Settings → Plan and billing** shows
   usage against the plan's limits; _Choose_ a plan opens the simulated checkout, and _Pay
   (simulated)_ sends a signed event through the same webhook path a real provider would use. Plan
   limits answer 402 and show why.
3. **Reports**: generate a report for a project and period, or add a daily, weekly or monthly
   schedule; scheduled reports arrive as in-app notifications.
4. **Settings → Data and privacy** (owners): export the organisation or schedule its deletion (30
   days, cancellable). **Account** exports or deletes your own data.
5. Private beta, from the repository root (uses `DATABASE_URL`):

   ```bash
   pnpm --filter @zion/api ops flag:set signup.invite_only on
   pnpm --filter @zion/api ops beta:invite person@example.com
   pnpm --filter @zion/api ops pilot:metrics --days 30
   ```

6. Public pages: `/`, `/features`, `/integrations`, `/pricing`, `/docs`, `/status`, `/privacy`,
   `/terms`.

Load test and recovery drill (local stack only; see the scripts' headers):

```bash
node scripts/load/api-load.mjs --env apps/web/.env.local --users 20 --seconds 30
node scripts/recovery/drill.mjs
```

Health endpoints: `GET /health` (liveness) and `GET /health/ready` (dependency readiness) on every
backend service; `GET /health` on the web app. The home page shows live service status.

## Quality checks

```bash
pnpm check        # format:check → lint → typecheck → test → build
pnpm test         # Vitest (unit + migration tests; migrations run on in-process PGlite)
pnpm db:check     # apply every migration to a fresh PGlite database
pnpm --filter @zion/api eval --scripted   # AI evaluation report (also part of pnpm test)
```

To grade a real model, set `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` and run
`pnpm --filter @zion/api eval --provider anthropic --model claude-opus-5-5`. This costs money.
See [docs/AI_EVALUATION.md](docs/AI_EVALUATION.md).

CI (`.github/workflows/ci.yml`) runs the same checks on every pull request.
