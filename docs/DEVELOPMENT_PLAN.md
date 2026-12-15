# Development plan

114 issues in 8 phases (blueprint Part 17). Status: ✅ done · 🟡 partial · ⬜ not started.
Each phase gets a branch `feat/ZION-<first issue>-<slug>`, a PR into `main`, and an entry in
[IMPLEMENTATION_LOG.md](IMPLEMENTATION_LOG.md). The next phase starts only after acceptance and
review. The timeline is illustrative, not a commitment.

## Phase 0 — Foundation (weeks 1–2) · branch `feat/ZION-001-foundation`

| Issue    | Task                            | Status | Notes                                                                                                 |
| -------- | ------------------------------- | ------ | ----------------------------------------------------------------------------------------------------- |
| ZION-001 | Turborepo + pnpm workspace      | ✅     | pnpm 12, turbo 2                                                                                      |
| ZION-002 | TypeScript, linting, formatting | ✅     | strict + `noUncheckedIndexedAccess`; ESLint flat; Prettier                                            |
| ZION-003 | Next.js application             | ✅     | moved to `apps/web`; status page; `/health`                                                           |
| ZION-004 | Fastify API                     | ✅     | envelopes, request IDs, health/readiness, `/api/v1`                                                   |
| ZION-005 | Local Supabase                  | 🟡     | `supabase/config.jsonc` committed; `pnpm db:start` needs Docker (not on the dev machine yet)          |
| ZION-006 | Redis + background workers      | ✅     | BullMQ worker, dispatch registry, `docker-compose.yml`. Live Redis round trip not yet run (no Docker) |
| ZION-007 | Migration workflow              | ✅     | `supabase/migrations` + PGlite harness (`pnpm db:check`)                                              |
| ZION-008 | Shared UI library               | ✅     | `@zion/ui` tokens, Button, Card, StatusBadge, shadcn config                                           |
| ZION-009 | CI validation                   | ✅     | `.github/workflows/ci.yml`                                                                            |
| ZION-010 | Architecture docs + CLAUDE.md   | ✅     | `docs/*`, `CLAUDE.md`, `README.md`, `.env.example`                                                    |

**Acceptance:** all services start locally ✅ · migrations execute ✅ (PGlite; Supabase local
pending Docker) · health endpoints respond ✅ · test infrastructure works ✅ · no committed
credentials ✅

## Phase 1 — Multi-tenant SaaS foundation (weeks 3–5) · `feat/ZION-011-multitenant-foundation`

| Issue    | Task                          | Status |
| -------- | ----------------------------- | ------ |
| ZION-011 | Authentication                | ✅     |
| ZION-012 | Registration and verification | ✅     |
| ZION-013 | Organisation creation         | ✅     |
| ZION-014 | Organisation switching        | ✅     |
| ZION-015 | Team invitations              | ✅     |
| ZION-016 | Roles and permissions         | ✅     |
| ZION-017 | Tenant isolation and RLS      | ✅     |
| ZION-018 | Application shell             | ✅     |
| ZION-019 | Organisation dashboard        | ✅     |
| ZION-020 | Client CRUD                   | ✅     |
| ZION-021 | Project CRUD                  | ✅     |
| ZION-022 | Environment management        | ✅     |
| ZION-023 | Project member assignment     | ✅     |
| ZION-024 | Audit logging foundation      | ✅     |
| ZION-025 | Organisation/account settings | ✅     |

**Acceptance:** two organisations manage clients, projects and members with no cross-tenant
access; direct API calls cannot bypass restrictions.

Status: implemented and verified on PGlite plus a production build. Live Supabase sign-up and email
flows await a Docker/Supabase environment (see IMPLEMENTATION_LOG).

## Phase 2 — MCP infrastructure (weeks 6–9) · `feat/ZION-026-mcp-gateway`

| Issue    | Title                              | Status |
| -------- | ---------------------------------- | ------ |
| ZION-026 | Encrypted credential management    | ✅     |
| ZION-027 | Remote MCP client                  | ✅     |
| ZION-028 | Connection registration            | ✅     |
| ZION-029 | Connection testing                 | ✅     |
| ZION-030 | Capability discovery               | ✅     |
| ZION-031 | Tool discovery and namespacing     | ✅     |
| ZION-032 | Tool registry                      | ✅     |
| ZION-033 | Tool-level permissions             | ✅     |
| ZION-034 | Execution policy engine            | ✅     |
| ZION-035 | Execution logs                     | ✅     |
| ZION-036 | Public MCP gateway                 | ✅     |
| ZION-037 | External MCP authentication        | ✅     |
| ZION-038 | Approval engine foundation         | ✅     |
| ZION-039 | Health monitoring                  | ✅     |
| ZION-040 | Compatibility and security testing | ✅     |

**Acceptance:** register a remote MCP server, discover tools, approve selected tools, execute an
authorised read, connect a compatible external client; blocked operations fail safely.

Status: implemented and verified on PGlite and on local Supabase (end-to-end, 23/23), including an
MCP SDK client through the gateway. Not yet tried from Claude Code itself or against a third-party
remote MCP server (see IMPLEMENTATION_LOG).

## Phase 3 — AI Workspace (weeks 10–12) · `feat/ZION-041-ai-workspace`

| Issue    | Title                                    | Status |
| -------- | ---------------------------------------- | ------ |
| ZION-041 | AI provider abstraction                  | ✅     |
| ZION-042 | OpenAI adapter                           | ✅     |
| ZION-043 | Anthropic adapter                        | ✅     |
| ZION-044 | Provider credentials                     | ✅     |
| ZION-045 | Model catalogue                          | ✅     |
| ZION-046 | Conversation database                    | ✅     |
| ZION-047 | AI chat interface                        | ✅     |
| ZION-048 | Streaming responses                      | ✅     |
| ZION-049 | Tool execution through the policy engine | ✅     |
| ZION-050 | Tool execution timeline                  | ✅     |
| ZION-051 | Model switching                          | ✅     |
| ZION-052 | Conversation history                     | ✅     |
| ZION-053 | Context engine                           | ✅     |
| ZION-054 | AI usage tracking                        | ✅     |
| ZION-055 | AI budget enforcement                    | ✅     |

Acceptance (blueprint Prompt 4): all 12 criteria covered by `apps/api/src/phase3.test.ts`
(simulated provider + synthetic MCP server) and a live check on local Supabase; see the
implementation log. Live calls to Anthropic/OpenAI were verified only for a rejected key.

## Phase 4 — Knowledge engine, core MVP complete (weeks 13–15) · `feat/ZION-056-knowledge-engine`

| Issue    | Title                           | Status |
| -------- | ------------------------------- | ------ |
| ZION-056 | Knowledge collections           | ✅     |
| ZION-057 | Document upload                 | ✅     |
| ZION-058 | Asynchronous text extraction    | ✅     |
| ZION-059 | Document chunking               | ✅     |
| ZION-060 | Embedding generation            | ✅     |
| ZION-061 | Vector retrieval                | ✅     |
| ZION-062 | Tenant-filtered semantic search | ✅     |
| ZION-063 | Knowledge citations             | ✅     |
| ZION-064 | Document versioning             | ✅     |
| ZION-065 | Re-indexing and deletion        | ✅     |
| ZION-066 | Project memory                  | ✅     |
| ZION-067 | Architectural decision records  | ✅     |
| ZION-068 | Context retrieval testing       | ✅     |

Acceptance (blueprint Prompt 5): authorised retrieval with citations, deletion and cross-project
isolation are covered by `apps/api/src/phase4.test.ts` and by the live MVP journey on local
Supabase (33/33); see the implementation log and `docs/MVP_READINESS.md`. Real OpenAI embeddings
were not called (no key); the simulated embedder was used.

## Phase 5 — Support and debugging (weeks 16–20)

ZION-069 … ZION-084: tickets, Zoho Desk, webhooks, matching, classification, investigation engine,
evidence, Debugging Centre, proposed fixes, response drafts, approval UI, sync, resolution articles,
GitHub, draft PRs, support workflow testing — all ⬜

## Phase 6 — Agents and workflows (weeks 21–26)

ZION-085 … ZION-099: templates, builder, versioning, runtime, limits, scheduled/event triggers,
workflow definitions, visual editor, branching, execution engine, approval pause/resume,
retry/recovery, notifications, monitoring — all ⬜

## Phase 7 — Commercial launch (weeks 27–30)

ZION-100 … ZION-114: plans, billing provider, entitlements, usage dashboard, reporting, scheduled
reports, marketing site, docs, onboarding guides, privacy/terms, data export/deletion, penetration
testing, load/recovery testing, private beta, production launch — all ⬜
