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

## Phase 5 — Support and debugging (weeks 16–20) · `feat/ZION-069-support-debugging`

| Issue    | Title                           | Status |
| -------- | ------------------------------- | ------ |
| ZION-069 | Support ticket management       | ✅     |
| ZION-070 | Zoho Desk integration           | ✅ (1) |
| ZION-071 | Ticket webhook ingestion        | ✅     |
| ZION-072 | Client/project matching         | ✅     |
| ZION-073 | AI ticket classification        | ✅     |
| ZION-074 | Investigation engine            | ✅     |
| ZION-075 | Evidence management             | ✅     |
| ZION-076 | Debugging Centre                | ✅     |
| ZION-077 | Proposed code fixes             | ✅     |
| ZION-078 | Customer response drafts        | ✅     |
| ZION-079 | Approval interface              | ✅     |
| ZION-080 | Approved ticket synchronisation | ✅ (1) |
| ZION-081 | Resolution knowledge articles   | ✅     |
| ZION-082 | GitHub integration              | ✅ (1) |
| ZION-083 | Draft pull request integration  | ✅ (1) |
| ZION-084 | Support workflow testing        | ✅     |

(1) Built and tested against in-memory GitHub and Zoho endpoints; not yet run against the real
services (no credentials). Zoho's `sendReply` body and non-US Desk hosts are unverified, so Zoho
delivery defaults to a private comment (D-042).

Acceptance (blueprint Prompt 5): an incoming ticket triggers an evidence-based investigation, a
structured proposal and a reply draft for approval, with no customer reply or repository change
without a second person — covered by `apps/api/src/phase5.test.ts` and a live run on local Supabase
with the real worker (21/21). The review gate before Phase 5 was waived by the product owner (D-041);
autonomous agents stay in Phase 6, after review.

## Phase 6 — Agents and workflows (weeks 21–26) · `feat/ZION-085-agents-workflows`

| Issue    | Title                         | Status |
| -------- | ----------------------------- | ------ |
| ZION-085 | Agent templates               | ✅     |
| ZION-086 | Agent Builder                 | ✅     |
| ZION-087 | Agent versioning              | ✅     |
| ZION-088 | Agent runtime                 | ✅ (1) |
| ZION-089 | Agent execution limits        | ✅     |
| ZION-090 | Scheduled triggers            | ✅ (2) |
| ZION-091 | Event triggers                | ✅     |
| ZION-092 | Workflow definitions          | ✅     |
| ZION-093 | Workflow visual editor        | ✅     |
| ZION-094 | Conditional branching         | ✅     |
| ZION-095 | Workflow execution engine     | ✅     |
| ZION-096 | Approval pause/resume         | ✅     |
| ZION-097 | Retry and recovery            | ✅     |
| ZION-098 | Notifications                 | ✅ (3) |
| ZION-099 | Agent and workflow monitoring | ✅     |

(1) Run with the simulated model only; no real model has driven an agent yet, and the adversarial
prompt-injection evaluation is still owed. (2) Interval (≥ 15 minutes) and weekly-in-a-time-zone
schedules; firing was tested with shifted clocks, not by waiting live. (3) In-app only (D-058).

Acceptance (blueprint Prompt 5): agents are configured with permitted tools and knowledge;
workflows are published and run manually and automatically (event and schedule); failed and
interrupted runs recover without duplicate external writes — covered by
`apps/api/src/phase6.test.ts` and a live run on local Supabase with the real worker (25/25). The
review gate before autonomous agents was waived by the product owner (D-050).

## Phase 7 — Commercial launch (weeks 27–30)

ZION-100 … ZION-114: plans, billing provider, entitlements, usage dashboard, reporting, scheduled
reports, marketing site, docs, onboarding guides, privacy/terms, data export/deletion, penetration
testing, load/recovery testing, private beta, production launch — all ⬜
