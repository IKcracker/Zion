# Development plan

114 issues in 8 phases (blueprint Part 17), plus Phase 8 (ZION-115 to ZION-121, D-068) and Phase 9 (ZION-122 to ZION-128, D-073 to D-075). Status: ✅ done · 🟡 partial · ⬜ not started.
Each phase gets a branch `feat/ZION-<first issue>-<slug>`, a PR into `main`, and an entry in
[IMPLEMENTATION_LOG.md](IMPLEMENTATION_LOG.md). The next phase starts only after acceptance and
review. The timeline is illustrative, not a commitment.

## Phase 0 — Foundation (weeks 1–2) · branch `feat/ZION-001-foundation`

| Issue    | Task                            | Status | Notes                                                                                   |
| -------- | ------------------------------- | ------ | --------------------------------------------------------------------------------------- |
| ZION-001 | Turborepo + pnpm workspace      | ✅     | pnpm 12, turbo 2                                                                        |
| ZION-002 | TypeScript, linting, formatting | ✅     | strict + `noUncheckedIndexedAccess`; ESLint flat; Prettier                              |
| ZION-003 | Next.js application             | ✅     | moved to `apps/web`; status page; `/health`                                             |
| ZION-004 | Fastify API                     | ✅     | envelopes, request IDs, health/readiness, `/api/v1`                                     |
| ZION-005 | Local Supabase                  | ✅     | `supabase/config.jsonc`; `pnpm db:start` on Docker Desktop (installed during Phase 1)   |
| ZION-006 | Redis + background workers      | ✅     | BullMQ worker, dispatch registry, `docker-compose.yml`; live Redis used from Phase 1 on |
| ZION-007 | Migration workflow              | ✅     | `supabase/migrations` + PGlite harness (`pnpm db:check`)                                |
| ZION-008 | Shared UI library               | ✅     | `@zion/ui` tokens, Button, Card, StatusBadge, shadcn config                             |
| ZION-009 | CI validation                   | ✅     | `.github/workflows/ci.yml`                                                              |
| ZION-010 | Architecture docs + CLAUDE.md   | ✅     | `docs/*`, `CLAUDE.md`, `README.md`, `.env.example`                                      |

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

## Phase 7 — Commercial launch (weeks 27–30) · `feat/ZION-100-commercial-launch`

| Issue                                                                                             | Title                | Status |
| ------------------------------------------------------------------------------------------------- | -------------------- | ------ |
| ZION-100                                                                                          | Plans                | ✅     |
| ZION-101                                                                                          | Billing provider     | 🟡 (1) |
| ZION-102                                                                                          | Entitlements         | ✅     |
| ZION-103                                                                                          | Usage dashboard      | ✅     |
| ZION-104                                                                                          | Project reporting    | ✅     |
| ZION-105                                                                                          | Scheduled reporting  | ✅ (2) |
| ZION-106                                                                                          | Marketing website    | ✅     |
| ZION-107                                                                                          | Product docs         | ✅     |
| ZION-108                                                                                          | Onboarding guides    | ✅     |
| ZION-109                                                                                          | Privacy and terms    | 🟡 (3) |
| ZION-110                                                                                          | Export and deletion  | ✅     |
| ZION-111                                                                                          | Security and pentest | 🟡 (4) |
| (5) An independent review of the Phase 8 changes (seven findings, all fixed) and a browser review |
| of 32 pages at desktop and phone sizes (D-072, `IMPLEMENTATION_LOG.md`).                          |
| ZION-112                                                                                          | Load and recovery    | 🟡 (5) |
| ZION-113                                                                                          | Private beta         | 🟡 (6) |
| ZION-114                                                                                          | Production launch    | ⬜ (7) |

(1) The provider interface, the simulated provider and the Paystack adapter are built; payments
were tested end to end with the simulated provider only. Paystack needs the owner's decision on
merchant eligibility, currency and fees, and its webhook signature must be confirmed in test mode
(D-060). (2) In-app delivery only; no email (D-058). (3) Drafts marked for legal review. (4)
Internal assessment done (`docs/SECURITY.md`); the external penetration test is owed. (5) Load
and recovery tests pass against the local stack (`scripts/load`, `scripts/recovery`); they must
be repeated on staging. (6) Invite-only sign-up, flags, feedback and the operator CLI are built; the
pilot itself has not run. (7) Blocked on the launch gates (D-066) and the owner's explicit
approval; the runbook is `docs/LAUNCH_RUNBOOK.md`.

Acceptance (blueprint): billing and entitlements are complete and enforced by the database; privacy
controls (export, deletion, retention) work; security, load and recovery tests have run locally —
covered by `apps/api/src/phase7.test.ts` and live runs on local Supabase with the real worker
(commercial 50/54 then exports 8/8 after the fixes, load PASS at 449 requests a second, recovery
drill 4/4). Pilot feedback and the production release approval are still owed.

## Phase 8 — Review and AI evaluation · `feat/ZION-115-review-ai-evaluation`

Not in the blueprint's plan: the review owed since D-041 and D-050 and the §82 evaluation, before
any launch gate (D-068).

| Issue    | Title                            | Status |
| -------- | -------------------------------- | ------ |
| ZION-115 | AI evaluation framework          | 🟡 (1) |
| ZION-116 | Adversarial injection evaluation | ✅     |
| ZION-117 | Security review and fixes        | ✅ (2) |
| ZION-118 | Functional review                | ✅ (3) |
| ZION-119 | Content-Security-Policy          | ✅ (4) |
| ZION-120 | Review report and launch gates   | ✅     |
| ZION-121 | Final check: logic and UI/UX     | ✅ (5) |

(1) Nine scenarios, 44 system checks, run in CI with a scripted model. Grading a real model needs
a key, a paid run and a reviewer (`docs/AI_EVALUATION.md`). (2) 25 findings, 24 fixed, 1 accepted
for now (`docs/SECURITY.md`). The external penetration test is still owed (ZION-111). (3) Error,
global-error and 404 pages outside workspaces; no automated browser accessibility audit. (4)
Inline scripts allowed (D-071); not yet checked in a browser for violations.

Acceptance: the review is recorded with every finding fixed or accepted, and the evaluation's
system checks pass 44/44 in CI. Both are covered by `apps/api/src/evals/evals.test.ts` and the
migration tests, and the database fixes were applied to local Supabase and checked there. Still
owed: a real-model evaluation and the owner's sign-off on the review.

## Phase 9 — Launch readiness and product design · `feat/ZION-122-launch-readiness`

Not in the blueprint's plan. It prepares staging (D-073) and turns the interface into a
consistent product design (D-074), before the launch gates in D-066.

| Issue    | Title                                      | Status |
| -------- | ------------------------------------------ | ------ |
| ZION-122 | Shared rate limits, public-route limits    | ✅     |
| ZION-123 | Metrics endpoint and queue gauges          | ✅     |
| ZION-124 | Container images                           | 🟡 (1) |
| ZION-125 | Deployment preflight                       | ✅     |
| ZION-126 | CI: Node version, dependency audit, images | 🟡 (2) |
| ZION-127 | Automated accessibility audit              | ✅     |
| ZION-128 | Design system and UI/UX redesign           | 🟡 (3) |

(1) The images build (1.14 GB each for the services). The last change, running tsx and next
directly as the `node` user, has not been smoke-tested in a container. (2) The workflow is
written but has not run on GitHub yet. (3) The shell, Overview, AI Workspace, marketing pages, design
documentation, the three-panel Support Desk, the MCP wizard and tabbed connection page, and the
header project and environment switchers (D-075) are done. The screens marked Planned in `docs/SCREEN_INVENTORY.md` are not (Tasks, Repositories,
code diff, workflow canvas, analytics).
