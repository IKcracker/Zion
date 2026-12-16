# MVP readiness report · 2026-12-15

Scope: blueprint Phases 0–4 (ZION-001 to ZION-068), the "core MVP". Written for the people doing
the security and functional review that Prompt 5 requires before support agents, production ticket
responses or advanced workflows begin.

## Verdict

**Feature-complete for the MVP journey on the local stack, and not yet production-ready.** Every
step of the blueprint's MVP journey works end to end against local Supabase, Redis, the API, the
worker, the MCP gateway and the web app. Three things stand between this and a pilot with real
clients:

1. The security and functional review below.
2. Live checks with real Anthropic and OpenAI keys (none were available while building).
3. A first CI run and a staging deployment.

Recommendation: hold Phase 5 (autonomous support and debugging) until the review passes.

**Update 2026-12-16:** the product owner chose to start Phase 5 before the review (D-041). Phase 5
adds no autonomous outward action: every customer reply needs a second person's approval, and
code changes stop at draft pull requests. The review should now also cover the Phase 5 surface
listed under "Phase 5 additions to the review" below.

## MVP journey (live, 2026-12-15)

Ran against the local stack with real Supabase Auth, Postgres with pgvector, Redis, the API, the
worker, the web app and the synthetic MCP server. The AI provider and embedder were the built-in
simulated ones. 33/33 checks passed.

| Step                      | Result                                                                                                     |
| ------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Register                  | Two users signed up and signed in through Supabase Auth                                                    |
| Create organisation       | Created                                                                                                    |
| Create client and project | Two clients, one project each; a developer assigned to project A only                                      |
| Configure AI provider     | Simulated provider active (real-key path checked in Phase 3 with a rejected key)                           |
| Connect MCP               | Synthetic MCP server connected; a read tool approved for the environment                                   |
| Upload documentation      | A two-page PDF and a Markdown file uploaded; a spoofed PDF rejected; the worker indexed both (pdf.js)      |
| Ask project question      | Hybrid search found the right document and page; another client's document never appeared                  |
| Execute authorised read   | `get_record` ran through the policy engine as the user and succeeded                                       |
| Receive grounded response | The reply cited `[1]` and the tool result; sources streamed and stored; other clients' text never included |
| Isolation and lifecycle   | 404 across projects and tenants; RLS hides other chunks; new versions and deletion remove old text         |

Evidence for each phase is in [IMPLEMENTATION_LOG.md](IMPLEMENTATION_LOG.md).

## Automated tests

| Suite                                     | Type | Result                    |
| ----------------------------------------- | ---- | ------------------------- |
| `pnpm vitest run` (all packages and apps) | mock | 12 files, 41 tests passed |
| `pnpm db:check` (migrations on PGlite)    | mock | 3/3                       |
| Lint and typecheck (`turbo`, CI mode)     | —    | 34/34 tasks passed        |
| `next build`                              | —    | Passed                    |

"Mock" means in-process Postgres (PGlite) with the simulated AI provider and a synthetic MCP
server. The acceptance tests per phase are `apps/api/src/tenant-isolation.test.ts`,
`apps/mcp-gateway/src/phase2.test.ts`, `apps/api/src/phase3.test.ts` and
`apps/api/src/phase4.test.ts`.

## Security review checklist

Status: **Tested** = covered by an automated or live check; **Review** = needs a reviewer's
judgement or a test not yet written.

| Area                     | Control                                                                                    | Status                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| Tenant isolation         | RLS on every table plus explicit scope checks; cross-tenant IDs return 404                 | Tested (Phases 1–4)                                                            |
| Client/project isolation | Unassigned members can't see projects, production environments or project knowledge        | Tested                                                                         |
| Privileged code          | Worker and gateway use the service role only with explicit per-record scoping              | Review: read `apps/worker/src`, `packages/knowledge/src/ingest.ts`             |
| Secrets                  | MCP credentials and provider keys encrypted (AES-GCM, context-bound); write-only APIs      | Tested; Review: key rotation and a managed key service                         |
| MCP egress               | Private, loopback and metadata addresses blocked, including after redirects                | Tested                                                                         |
| Tool policy              | Every tool call (gateway, web, AI) goes through `executeTool`; writes need approval        | Tested                                                                         |
| Approvals                | Hash re-check, replay refused, no self-approval in production, AI clients can't approve    | Tested; Review: environment access isn't re-checked at approval                |
| AI context               | Only the conversation's project rules, tools, knowledge and verified facts reach the model | Tested                                                                         |
| Prompt injection         | Tool results, attachments and documents wrapped as untrusted; tools come only from policy  | Review: adversarial evaluation with real models is owed                        |
| Model output             | Markdown without HTML; no remote images; safe links                                        | Review: implemented in `apps/web/components/markdown.tsx`, no automated test   |
| Uploads                  | Type by magic bytes, 10 MB cap, bounded PDF/DOCX parsing                                   | Tested; Review: no malware scanning                                            |
| Audit                    | Append-only audit log; usage and tool-call rows immutable                                  | Tested                                                                         |
| Logs                     | Central redaction of secrets in pino logs                                                  | Tested (Phase 0)                                                               |
| Abuse limits             | Budgets, tool-round limits, timeouts, MCP rate limits                                      | Tested; Review: MCP rate limit is approximate                                  |
| Authentication           | Supabase Auth; sessions server-side; browser never holds an API token                      | Tested; Review: MFA, password policy and email templates on the hosted project |

## Functional review checklist

Click through each in the web app with two accounts (an owner and an assigned developer):

- [ ] Sign up, confirm email, sign in, reset password (emails appear in local Mailpit).
- [ ] Create an organisation, invite a member with the copied link, change roles, remove a member.
- [ ] Create clients, projects and environments; assign the developer to one project.
- [ ] Add an MCP connection, test it, approve one read tool, run it from the web, request a write
      and approve it as the owner.
- [ ] Add an AI provider (real key if possible), pick a default model, set a monthly limit.
- [ ] Create a knowledge collection for each scope; upload a PDF, a DOCX and a Markdown file; add a
      new version; re-index; delete.
- [ ] Ask a project question in a conversation; check that the sources and `[n]` citations are
      right and that another client's documents never show up.
- [ ] Save a fact from chat as project memory; verify it as the other account; record an ADR.
- [ ] Check Usage and the audit log for every change above.

## Phase 5 additions to the review

- Public webhook endpoint (`/api/v1/webhooks/:id`): signature checks per kind, the raw-body limit,
  deduplication, routing to triage, and draft integrations storing nothing.
- Integration secrets: vault encryption, shown once, never listed; integration rows hidden from
  people below manager.
- Investigations: run as the requester (or the integration's run-as member); read-only,
  policy-allowed tools only; untrusted evidence; validated output written only by the worker.
- Reply approval: four eyes, the approved-text hash, worker-only delivery states, idempotent
  delivery.
- Code changes: reviewer roles, draft pull requests on new branches only, refused workflow paths,
  no merge.
- Real GitHub (fine-grained token on a sandbox repository) and Zoho Desk (sandbox portal) runs.
  These were tested against fakes only. Zoho's reply format and non-US hosts are unverified.

## Phase 6 additions to the review

Phase 6 was started before the review (D-050). Add to the checklist:

- Run identity: manual runs as the starter, published runs as the publisher; what happens when the
  publisher leaves the project, loses a role or is removed (runs fail, triggers keep firing until
  someone re-publishes or pauses).
- Tool permissions: intersection of the version and current policy, reloaded per call; the
  publisher cannot grant a denied tool; revoked connections stop use.
- Approvals: the run-as person and the starter cannot approve automation requests in any
  environment; rejection and expiry cancel the run.
- Workflow guards: approvals in front of ticket updates and task creation on every path; no
  outbound messages; definition validation on save and publish.
- Loops and fan-out: outbox origins, self-trigger suppression, depth limit 3, the 15-minute
  schedule floor, missed slots skipped.
- Idempotency: request keys, the "unknown outcome is not repeated" rule, retry of failed steps only.
- An adversarial evaluation with real models: event and ticket text that tries to make an agent
  call tools, change its instructions or approve something.

## Phase 7 additions to the review

Phase 7 was also built before the review. Add to the checklist:

- Entitlements: every limit and feature trigger (clients, projects including restores,
  invitations, members, MCP connections, agents, report schedules; workflows, auto-investigation,
  custom agents) and what an inactive subscription stops (D-061).
- Billing: webhook signature over raw bytes, event deduplication, checkout matching by our own
  reference, stale events; the Paystack adapter in its test mode before any real payment (D-060).
- Reports: facts under the requester's access; the AI summary number check; schedule recipients
  re-checked at delivery.
- Privacy: export contents (no secrets), owner-only organisation export and deletion, the 30-day
  purge, account deletion rules, retention cleanup (D-063, D-064).
- Beta: invite-only sign-up trigger, the operator CLI's use of the service role.
- The rate limit and security headers (D-067); the missing Content-Security-Policy.

## Phase 8 review results (2026-12-16)

The security and functional review owed since D-041 and D-050 is done, internally (D-068). It does
not replace the external penetration test.

- **Security:** 25 findings: 1 critical, 6 high, 6 medium, 11 low and 1 bug. 24 are fixed with
  tests; 1 is accepted for now (A-7). The table is in `docs/SECURITY.md`. The critical one: Supabase's
  default privileges had made every column grant meaningless (D-069).
- **AI evaluation (§82):** nine scenarios with 44 system checks run in CI with a scripted,
  misbehaving model: 44/44 pass. Turning the wrapper escaping off makes the injection scenarios
  fail, so the checks do catch a breakout. The evaluation found three of the fixes above
  (E-1 to E-3). A real model has not been graded yet: `pnpm --filter @zion/api eval` needs a key
  and a reviewer (`docs/AI_EVALUATION.md`).
- **Functional:** every workspace page already had loading, empty, error, not-found and
  permission states. Pages outside workspaces now have their own error, global-error and 404
  pages, and "Try again" re-fetches. A source scan found no icon-only button without a label and
  no image without alt text. No automated browser accessibility audit (axe) was run.
- **Content-Security-Policy:** in place, inline scripts allowed (D-071). It was not checked in a
  browser for violations; the rendered public pages load nothing from other origins.

## Gaps before production

**Not yet tested live:**

- Anthropic and OpenAI replies, streaming, tool use, refusal fallback and caching with real keys.
- OpenAI embeddings (`text-embedding-3-small`).
- Real third-party MCP servers.
- GitHub and Zoho Desk (Phase 5 clients were tested against in-memory fakes).
- CI on GitHub and a hosted Supabase project.

**Known limitations, by area:**

- **Accounts:** invitation links are copied by hand (no invitation emails); only the six built-in
  roles.
- **MCP:** external clients use fixed tokens, not OAuth (claude.ai connectors can't connect); no
  legacy SSE transport; approval doesn't re-check environment access; vault keys come from `.env`.
- **AI:** approved tool results aren't posted back into the conversation; leaving the page stops a
  reply; Stop needs a single API instance; chat attachments are text only; costs are estimates.
- **Agents and workflows (Phase 6):** in-app notifications only (no email or chat); simple
  schedules (interval or weekly); no visual diff between versions; no per-step timeout for MCP tool
  calls beyond the connection's; agent runs are not streamed live (the page refreshes).
- **Support (Phase 5):** single-file code changes; no ticket attachments or comment sync after
  creation; generic webhooks have no reply channel; personal access tokens instead of a GitHub App.
- **Knowledge:** no OCR or malware scanning; exact vector search (no HNSW index); original files in
  Postgres; per-document access rules and external sync sources deferred; question embedding
  happens inside the request transaction.

- **Commercial (Phase 7):** payments tested with the simulated provider only (Paystack needs the
  owner's decision and a test-mode check); privacy policy and terms are drafts for legal review;
  in-app report delivery only; no platform-admin UI (operator CLI); the CSP allows inline scripts (D-071);
  public routes need edge rate limits; a subscription stays set to cancel after a deletion is
  cancelled (resubscribe from billing).

**Operations:** no staging environment, backups, monitoring or alerting have been set up; no
deployment has been made. The launch runbook (`docs/LAUNCH_RUNBOOK.md`) lists what each needs;
load and recovery tests have run against the local stack only.

## Branches and merge order

Each phase is a branch built on the previous one. Merge in order, each after review and CI:

1. `feat/ZION-001-foundation`
2. `feat/ZION-011-multitenant-foundation`
3. `feat/ZION-026-mcp-gateway`
4. `feat/ZION-041-ai-workspace`
5. `feat/ZION-056-knowledge-engine`
6. `feat/ZION-069-support-debugging`
7. `feat/ZION-085-agents-workflows`
8. `feat/ZION-100-commercial-launch`
9. `feat/ZION-115-review-ai-evaluation`

## Recommended next steps

1. Run the live-model evaluation with real Anthropic and OpenAI keys and have a person mark each
   scenario acceptable or not (target 90%); repeat the MVP journey with those keys.
2. Merge the nine branches in order through CI; set up staging on a hosted Supabase project with
   `public` removed from the Data API's exposed schemas.
3. Commission the external penetration test with `docs/SECURITY.md` (Phase 8 review) as input.
4. Confirm Paystack (D-060) and test its webhook in test mode; arrange legal review.
5. Load and recovery tests on staging, then a private beta. Production launch only with the
   owner's explicit approval (D-066, `docs/LAUNCH_RUNBOOK.md`).
