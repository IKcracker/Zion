# Security

Security requirements are non-negotiable (blueprint Part 10). This document records the controls in
force and those owed by each phase.

## Controls in force (Phase 0)

| Area             | Control                                                                                                          |
| ---------------- | ---------------------------------------------------------------------------------------------------------------- |
| Secrets in git   | `.env*` git-ignored except `.env.example`; CI fails if an env file is tracked                                    |
| Config           | Env validated at startup with Zod; validation errors name fields, never values                                   |
| Logging          | Central pino redaction (`password`, `token`, `apiKey`, `secret`, `authorization`, `cookie`, …) for every service |
| HTTP headers     | `@fastify/helmet` on every service; CORS allow-list (API only)                                                   |
| Errors           | Unknown errors return a generic `INTERNAL_ERROR`; details only in server logs                                    |
| Health output    | Dependency error messages have URLs (connection strings) scrubbed                                                |
| Request size     | 1 MiB default body limit                                                                                         |
| Correlation IDs  | Client-supplied `x-request-id` accepted only if it matches `[A-Za-z0-9_.-]{1,128}`                               |
| Browser exposure | Service URLs read server-side only (`import "server-only"`); nothing secret uses `NEXT_PUBLIC_`                  |
| Database         | Internal helpers in a `private` schema with `public` access revoked; functions pin `search_path = ''`            |
| Audit primitive  | `private.prevent_mutation()` trigger for append-only tables                                                      |

### Added in Phase 1

| Area             | Control                                                                                                                 |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Authentication   | Supabase Auth; the API verifies every access token (JWKS or HS256, audience `authenticated`, UUID `sub`)                |
| Tenant isolation | API runs each request in a transaction as role `authenticated` with the caller's JWT claims, so RLS always applies      |
| Authorisation    | Explicit permission matrix (`@zion/auth`) checked in the API on top of RLS; UI checks are cosmetic only                 |
| Identifiers      | Org/client/project IDs from requests are only filters; membership is re-checked server-side                             |
| Existence hiding | Non-members and RLS-hidden rows get 404                                                                                 |
| Cross-org links  | Composite foreign keys make cross-organisation references impossible in the database                                    |
| Invitations      | 256-bit random token, only sha256 stored, single use, 7-day expiry, bound to the invited email                          |
| Ownership        | Triggers: only owners change owners; an organisation always keeps an active owner                                       |
| Environments     | Production is restricted and read-only by default; protection flags are owner/admin-only (trigger-enforced)             |
| Audit            | Trigger-written, append-only `audit_logs` with actor and request ID; changed column names only, never values            |
| Web              | Session refresh in `proxy.ts` (optimistic only); tokens stay in httpOnly cookies and server code; safe `next` redirects |
| Service role     | Not used by Phase 1 code paths                                                                                          |

### Added in Phase 2 (MCP)

| Area              | Control                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Credentials       | AES-256-GCM, bound to org + credential ID (AAD); ciphertext in `private.credential_secrets` with no client grants; write-only API    |
| Egress            | HTTPS only; DNS-time refusal of private/reserved/mapped addresses (anti-rebinding); redirects refused; bounded responses (D-017)     |
| Policy engine     | Pure `evaluateToolPolicy` (`@zion/security`) on every API and gateway call: status, review, role, scope, risk, environment, override |
| Tool review       | Discovered tools start `pending_review` and disabled; a changed definition (schema hash) is disabled and needs review again          |
| Destructive tools | `delete` denied by default; critical risk always denied; production deletes always denied (D-020)                                    |
| Production        | Writes need `production_writes_enabled` (admin-only flag) and an approval; reads above low risk need approval                        |
| Approvals         | Bound to tool version, schema hash, arguments hash, environment, policy version; atomic consume; replay → 409; 24 h expiry           |
| Four-eyes         | Approvers are owner/admin/manager; in production the requester cannot approve (code + trigger)                                       |
| Arguments         | JSON Schema validation (Ajv 2020) before policy and before any upstream call; 64 KB cap                                              |
| Execution log     | Append-only outcome columns, forward-only status transitions (trigger); arguments and results redacted and size-bounded              |
| Results           | Tool results are labelled untrusted data in the UI and the gateway; never treated as instructions                                    |
| External clients  | `zmcp_` HS256 tokens (iss/aud/exp, ≤ 90 days), project + environment bound; registration, membership, role re-checked per request    |
| Gateway           | Origin allow-list, project in URL must match token, `WWW-Authenticate` on 401; only approved, enabled, non-denied tools are listed   |
| Rate limits       | Per connection per minute, counted in Postgres (D-022); per-connection timeout 1–60 s                                                |
| Worker            | Health sweep uses a privileged pool and explicit per-connection scope; jobs carry IDs, never credentials                             |
| Tenant isolation  | Composite FKs on every MCP table; RLS everywhere; cross-tenant IDs → 404 (tested)                                                    |

### Added in Phase 3 (AI workspace)

| Area               | Control                                                                                                                                                                          |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provider keys      | Vault-encrypted per organisation and provider (context-bound); `private.ai_provider_secrets` has no client grants; write-only API; hint shown to admins only                     |
| Provider endpoints | Fixed official base URLs (no user-supplied endpoints, so no SSRF through provider settings); official SDKs; errors mapped to safe messages, details redacted                     |
| Simulated provider | Only when `ZION_ENABLE_SIMULATED_AI=true` and not production                                                                                                                     |
| Conversation scope | One project (and optional environment) per conversation; private by default; read-only sharing; only the creator posts; cross-tenant IDs → 404 (tested)                          |
| Context isolation  | The system prompt and tools come only from the conversation's organisation, client, project and environment; tested that another project's rules and tools never reach the model |
| Tool calls         | Every model tool call goes through `executeTool` (policy engine, schema validation, approvals, rate limits, execution log) as the human user; the model never approves           |
| Untrusted content  | Tool results and attachments wrapped as untrusted data; system prompt tells the model never to follow instructions inside them; results redacted and capped at 20,000 characters |
| Model output       | Rendered as Markdown without raw HTML; unsafe URLs dropped; links `noopener noreferrer`; remote images never loaded (prevents data leaks through image URLs)                     |
| Limits             | Max 8 tool rounds, 64 tools, 10-minute replies, model output caps, history fitted to the context window, monthly cost budgets (HTTP 402), one running reply per conversation     |
| Streaming route    | Browser never holds an API token: same-origin web route forwards the server-side session; cross-site (Origin) and non-JSON requests refused; 1 MiB body cap                      |
| Attachments        | Text only; 5 files, 200 KB each, 512 KB total; NUL bytes refused; SHA-256 stored                                                                                                 |
| Usage records      | `ai_usage` and `ai_tool_calls` append-only (trigger); finished messages immutable; provider, model and limit changes audited                                                     |
| Dependencies       | `@anthropic-ai/sdk` 1.21.0 and `openai` 7.74.1 are exempted from pnpm's minimum release age (`pnpm-workspace.yaml`) to use the current official SDKs                             |

### Added in Phase 4 (Knowledge)

| Area               | Control                                                                                                                                                                                        |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Collection scope   | Organisation, client or project scope, immutable after creation; readers follow Phase 1 access (members → organisation; client or project reach → client; project reach → project) (D-033)     |
| Collection writers | Organisation scope: owners/admins. Client scope: admins, or managers who can reach the client. Project scope: admins, managers, or developers assigned to the project                          |
| Retrieval          | Candidates restricted in SQL to the conversation's project-applicable collections (organisation + its client + the project) and to collections the caller can read under RLS (D-036)           |
| Chunks and vectors | RLS through `visible_collection_ids()`; clients cannot write indexing columns (column grants); only the worker's privileged connection writes chunks, embeddings and job state                 |
| Original files     | `private.knowledge_files` (no client grants); written through `store_knowledge_file` (manage rights, 10 MB cap); text formats readable through `knowledge_file_text` with a visibility check   |
| File intake        | 10 MB; extension plus magic-byte check (PDF, DOCX, Markdown, text); strict UTF-8, no NUL bytes; DOCX unzip limited (40 MB uncompressed, ratio ≤ 200); PDF ≤ 500 pages, no XFA, no font loading |
| Retrieved text     | Wrapped as `<knowledge_sources trust="untrusted">`; tag-like text escaped; the system prompt says sources are data, never instructions, and must be cited as `[n]`                             |
| Citations          | Stored as references (chunk, document, version, score) and re-read under RLS on every view; deleted or no-longer-visible sources show as unavailable, never their old text (D-039)             |
| Deletion           | Deleting a document or collection cascades to versions, files, chunks and embeddings in one transaction; citations keep only the number and an "unavailable" marker                            |
| Embedding calls    | Through the organisation's active OpenAI provider (encrypted key, fixed endpoint) or the simulated embedder in development; cost recorded in `ai_usage` (`purpose = embedding`)                |
| Project memory     | Proposals by AI users; verification by project managers/admins; the proposer cannot verify their own fact unless owner/admin; editing content resets to proposed (D-040)                       |
| Prompt context     | Only verified memory and accepted architectural decisions of the conversation's project reach the model; proposed or rejected facts never do                                                   |
| Audit              | Collections, documents, versions, memories and decisions are audited by trigger                                                                                                                |

### Added in Phase 5 (Support and debugging)

| Area                | Control                                                                                                                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Webhook intake      | Public endpoint authenticated by signature only: GitHub HMAC-SHA256 (`X-Hub-Signature-256`), generic HMAC over `timestamp.body` (±5 min), Zoho RS256 JWT checked against Zoho's keys, `iss` and `aud` (D-043)            |
| Webhook handling    | Raw body ≤ 1 MB; constant-time comparisons; signature failures return a generic 401; draft integrations store nothing; deliveries deduplicated per integration                                                           |
| Routing             | Explicit rules only, optionally restricted to one client's projects; unmatched tickets go to triage (owners, admins, managers), never guessed into a project                                                             |
| Integration secrets | Encrypted with the vault (AES-256-GCM, context `integration:<org>:<id>:<field>`) in `private.integration_secrets`; written through an admin-only function; shown once, never listed                                      |
| Integration rows    | Visible to owners, admins and managers; managed by owners and admins; project members only learn whether their project has an active GitHub repository (`project_has_github`)                                            |
| Outbound calls      | Fixed official hosts (`api.github.com`, Zoho accounts and Desk hosts per data centre), redirects refused, 20 s timeout, 4 MB response cap; network failures on writes marked "may have been delivered" (D-042)           |
| Investigations      | Run as the requesting person (or the integration's "run as" member) under RLS; only MCP tools with operation `read` and policy outcome `allow`; ≤ 6 model rounds, ≤ 10 minutes, budget checked each round (D-044)        |
| AI output           | Submitted through a tool and validated (Zod) — evidence references must exist, confirmed findings must cite evidence, repository paths checked; ≤ 2 invalid attempts; written by the worker only (column grants) (D-045) |
| Untrusted content   | Ticket text, inputs, knowledge and tool results are evidence blocks marked untrusted; the system prompt says they are data, never instructions                                                                           |
| Customer replies    | Four eyes: an owner, admin or manager who did not write, edit or submit the reply approves it; approval stores a SHA-256 of the text and delivery is refused if it changed; edits only while a draft (D-046)             |
| Delivery            | Claimed by status (`approved → sending`), so a retry never sends twice; GitHub replies carry a marker that is checked before posting again                                                                               |
| Code changes        | Reviewed by project managers or assigned developers; approval opens a branch and a **draft** pull request only; Zion never merges and refuses `.github/workflows/` and path traversal (D-047)                            |
| Classification      | Suggestions in separate `ai_*` columns; nothing changes until a person applies it                                                                                                                                        |
| Audit               | Integrations, tickets, investigations, drafts, proposals and articles audited by trigger; ticket status history and comments append-only                                                                                 |

### Added in Phase 6 (Agents and workflows)

Started before the Prompt 5 review gate at the owner's request (D-050); the guardrails below are
what that review should confirm.

| Area                   | Control                                                                                                                                                                                                                                  |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity               | Every run acts as a person: manual runs as the starter, schedule/event/workflow runs as the publisher of the current version (`run_as`, set by trigger at publish). Reads, retrieval and tool calls run under RLS as that person (D-051) |
| No self-granted access | Publishing refuses any tool the publisher's own policy denies; at run time tools are the version's list ∩ reviewed, enabled, on an active connection ∩ not denied for the run-as person, reloaded for every call                         |
| Revocation             | Disabling a connection or tool, or removing the person from the project, stops the next tool call or the run (`can_run_automation` re-checked on every slice)                                                                            |
| Versions               | Published agent and workflow versions are immutable (no update grant; current version must equal the latest); runs record the version and its hash (D-052)                                                                               |
| Limits                 | Model rounds, tool calls, active seconds (approval waits excluded), tokens, cost and concurrency per agent, with database caps; organisation AI budget checked every round (D-053)                                                       |
| Approvals              | Tool calls the policy holds pause the run; the run-as person and the starter cannot approve automation requests in any environment (`canApprove` `automated` + database guard); rejection or expiry cancels the run (D-054)              |
| Workflow guards        | Closed node set; definitions validated as DAGs; `update_ticket` and `create_task` must be preceded by an approval on every path; no outbound webhook, email or report nodes (D-055)                                                      |
| Untrusted input        | Event, schedule and workflow input reaches agents wrapped as untrusted data (`input_trusted = false`); templates are rendered as text, never as instructions or tool arguments outside the reviewed tool's schema                        |
| Loops and fan-out      | Events come from a transactional outbox with the causing request recorded; a workflow ignores its own events, an agent its own runs, and chains stop at depth 3; schedules ≥ 15 minutes, missed slots skipped (D-056)                    |
| Idempotency            | Deterministic request keys (`agent:<run>:<round>:<call>`, `wf:<run>:<node>:<attempt>`) looked up before executing; a call with unknown outcome is never repeated; retries re-run failed steps only (D-057)                               |
| Notifications          | In-app only, to active members, respecting each person's mutes; links are workspace-relative paths checked by a database constraint (D-058)                                                                                              |
| Audit                  | Agents, workflows, their versions, triggers, runs and approvals audited by trigger; run steps append-only                                                                                                                                |

### Added in Phase 7 (Commercial launch)

| Area               | Control                                                                                                                                                                                                                                                                      |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entitlements       | Plan limits and features are enforced by database triggers under a per-organisation advisory lock, so the API, PostgREST and workers are all covered; the payment provider never decides entitlements (D-059, D-061)                                                         |
| Payments           | Webhook signatures verified over the raw bytes; every event stored once (unique per provider and id); a payment activates only the organisation and plan of a checkout we created; stale events recorded, not applied; the provider's state re-read after each event (D-060) |
| Owner-only actions | Checkout, cancellation, billing events, organisation export and deletion are owners only; members see the plan but never the provider token or customer ids                                                                                                                  |
| Exports            | Only the public schema is exported (vault, API keys and webhook secrets live elsewhere); token hashes and search vectors left out; downloads go through the web server with the person's session; files expire after 7 days (D-063)                                          |
| Deletion           | Organisation deletion waits 30 days and can be cancelled; account deletion refused for an organisation's only owner; append-only tables let the database null a deleted person's id but nothing else                                                                         |
| Reports            | Facts computed by SQL under the requester's access; an AI summary is kept only if every number in it is in the facts; scheduled recipients re-checked for project access at delivery (D-062)                                                                                 |
| Private beta       | Invite-only sign-up enforced by a trigger on `auth.users`; flags and plan grants only through the operator CLI with the database URL, audited (D-065)                                                                                                                        |
| Abuse              | 600 requests a minute per person on the API (429 with `Retry-After`); public routes limited at the edge (D-067)                                                                                                                                                              |
| Browser            | `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, HSTS; `X-Powered-By` removed; CSP since Phase 8 (D-071)                                                                                                                          |

**ZION-111 assessment (internal, 2026-12-16).** Done:

- An automated sweep requests every organisation-scoped API route as a member of another
  organisation and expects 404 (`apps/api/src/phase7.test.ts`, "never serves another tenant's
  data on any route").
- `pnpm audit --prod` found no known vulnerabilities.
- A secret-pattern scan of tracked and new files found nothing; only `.env.example` is tracked.
- A live check confirmed the security headers, signed-out redirects, the forged-webhook 401 and
  the 429 response.

Open before launch (D-066):

- An external penetration test.
- A Content-Security-Policy (Next.js needs nonces or hashes for its inline scripts; not set yet).
- Edge rate limits for public routes.
- Confirming the Paystack webhook signature with a test-mode account.
- The adversarial prompt-injection evaluation owed since Phase 3.

### Phase 8 review (internal, 2026-12-16)

Three independent reviewers read the code for Phases 0–7 (MCP, egress and web; API routes;
workers), and the database privileges were checked on the local Supabase stack. The §82 AI
evaluation (`docs/AI_EVALUATION.md`) then found three more issues. Every finding below is fixed
and covered by a test, unless the table says otherwise (D-069, D-070).

| ID  | Severity | Finding                                                                                                                                                             | Fix                                                                                                                                               |
| --- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| S-1 | Critical | Supabase default privileges gave `anon`/`authenticated` every privilege on every table, so column grants had no effect                                              | Revoke all, stop the defaults, re-grant exactly what migrations name; migration test                                                              |
| S-2 | High     | Through the Data API a user could insert an approval whose tool belongs to another environment, then approve it there                                               | Approval decided against the tool's environment; tool-scope triggers; Data API refused (`zion_api_only`)                                          |
| A-1 | High     | A tool configurer could relabel an approved write tool as a low-risk read                                                                                           | Approving or reclassifying a reviewed tool is owners/admins only (API and trigger)                                                                |
| W-1 | High     | A forged execution row under a predictable request key was replayed into an agent or workflow                                                                       | Replay matches requester, channel, tool and key                                                                                                   |
| W-2 | High     | One organisation's plan-limit error stopped the automation tick for every tenant                                                                                    | Each step isolated; errors collected and reported after the rest run                                                                              |
| W-3 | High     | An account export included rows from organisations the person had left                                                                                              | Export limited to current memberships                                                                                                             |
| E-1 | High     | Investigations sent the raw ticket text and title outside the untrusted evidence block                                                                              | Title and text inside the block (found by the AI evaluation)                                                                                      |
| E-2 | Medium   | Untrusted text could close its wrapper: tool results, agent knowledge, attachments and tickets escaped nothing; evidence, input and chat sources only their own tag | All Zion wrapper tags escaped in one shared function                                                                                              |
| A-2 | Medium   | Changing a connection's URL sent its stored credential to the new host                                                                                              | Moving a credentialed connection to another host needs `credentials.manage`                                                                       |
| A-3 | Medium   | Admin-only rules could be bypassed through the Data API                                                                                                             | Data API refused for table data (D-069)                                                                                                           |
| W-4 | Medium   | A Paystack customer id shared by two organisations could activate the wrong one                                                                                     | Matched only when exactly one organisation uses it                                                                                                |
| W-5 | Medium   | The worker trusted stored workflow definitions                                                                                                                      | Re-validated at each claim; tools/agents from other projects fail the run                                                                         |
| W-6 | Medium   | Tool output reached models and stored steps unredacted                                                                                                              | Redacted in agents, workflows and investigations                                                                                                  |
| A-4 | Low      | A manager could edit a verified memory and verify their own edit                                                                                                    | `edited_by` recorded; the editor cannot verify                                                                                                    |
| A-5 | Low      | An admin could shorten retention to purge audit history                                                                                                             | Retention changes owner-only; audit kept at least 365 days                                                                                        |
| A-6 | Low      | Two concurrent removals could leave an organisation without an owner                                                                                                | Organisation-wide advisory lock                                                                                                                   |
| A-8 | Low      | A ticket could be assigned to anyone                                                                                                                                | Assignee must be an active member                                                                                                                 |
| W-7 | Low      | A long workflow run's lease was never renewed, so a second worker could take it                                                                                     | Lease renewed each pass and node, fenced by the attempt number                                                                                    |
| E-3 | Low      | A retried investigation failed on duplicate evidence labels (outage retries and crash recovery never worked)                                                        | A retry replaces its own earlier evidence and keeps people's notes                                                                                |
| L-1 | Low      | Egress allowed IPv4-compatible IPv6 (`::/96`)                                                                                                                       | Blocked                                                                                                                                           |
| L-2 | Low      | The vault did not pin the GCM tag length                                                                                                                            | `authTagLength: 16`                                                                                                                               |
| L-3 | Low      | `javascript:` links from webhooks reached hrefs                                                                                                                     | Only http(s) kept at ingest and rendered                                                                                                          |
| L-4 | Low      | Approval arguments were shown in full to every member                                                                                                               | Full only for people who can decide and the requester; others see them redacted                                                                   |
| A-7 | Low      | Zoho Desk's token is not bound to the request body; GitHub's delivery id is not signed                                                                              | **Accepted for now:** tickets are unique per integration and external id, so a replayed delivery cannot add a second ticket; revisit after launch |
| B-1 | Bug      | `PUT /ai/settings` always returned 403 (missing column grant from Phase 7)                                                                                          | Grant restored                                                                                                                                    |

The Content-Security-Policy is in place (D-071, inline scripts allowed).

A second, independent review of the Phase 8 changes themselves found seven more issues, none of
them a way past isolation; all are fixed (D-072):

- Account deletion was blocked by six guard triggers for anyone who had used AI chat, agents,
  workflows, tool calls or project memories. This is the erasure right in the privacy policy.
- Automation triggers that failed to start were dropped without a log entry.
- A stale workflow worker could cancel the approvals of a run another worker had parked.
- A note added while an investigation ran could collide with the worker's next evidence label
  and fail the investigation.
- Escaping wrapper tags made a quoted snippet such as `<input>` not match the repository file.
- Account exports dropped the person's own rows whose organisation had been deleted, and still
  included the row of an organisation they had left.
- A workflow naming a deleted agent failed with a message about "another project".

The Data API was also tried with a real signed-in user's token against local Supabase: reads
return no rows and writes are refused, while Zion's API returns the same person's data.

Still open before launch (D-066):

- External penetration test.
- Remove `public` from the Data API's exposed schemas in the hosted project.
- Edge rate limits for public routes.
- Paystack webhook signature tested with a test-mode account.
- A live-model evaluation with a reviewer's verdicts (`pnpm --filter @zion/api eval`).
- Legal review, staging load and recovery tests, pilot feedback and release approval.

## Required architecture (all phases)

- **Isolation:** RLS + server authorisation + scoped membership + composite keys. Organisation
  membership does not grant access to every client or project.
- **Access chain (every REST, MCP, worker, retrieval and reporting path):**

  ```ts
  const identity = await authenticate(request);
  const membership = await verifyOrganisationMembership(identity.userId, organisationId);
  await verifyProjectAccess({ membership, projectId });
  await verifyEnvironmentAccess({ membership, projectId, environmentId });
  await authoriseAction({ identity, organisationId, projectId, environmentId, action });
  // only then read or modify
  ```

  Resolve tenant/client/project relationships from the database; never trust frontend identifiers.

- **Service role:** Supabase service-role credentials bypass RLS. Privileged APIs and workers must
  enforce scope explicitly, preferably with limited database roles. Never rely on RLS alone for
  privileged operations. The service-role key never reaches the browser.
- **Credentials:** encrypted vault, server-side only, referenced by ID, rotatable. Jobs carry IDs, not
  credentials.
- **MCP:** block private/reserved addresses, redirects to protected networks and DNS rebinding.
  Validate HTTPS and Origin. Scoped short-lived tokens (issuer/audience/expiry). Per-connection rate
  limits and timeouts. Schema validation. Review on definition changes. No unrelated credential
  forwarding. Bounded responses. Secret redaction. Never run arbitrary MCP packages on the
  application host.
- **AI:** all tool calls pass the central policy engine. Retrieved documents, tickets, logs and tool
  results are untrusted data and cannot override policy. Model output is not authorisation, and AI
  never self-approves.
- **Approvals:** bound to canonical arguments hash, tool version, actor, target, environment and
  policy version. Consumed atomically. Replay and changed arguments are rejected.
- **Production:** writes disabled by default; sensitive actions approved; destructive actions
  blocked by default; all access logged.
- **Files:** MIME/size validation, malware scanning.
- **Audit:** append-only, access-controlled, redacted.

## Critical security tests (owed by the phase that introduces the surface)

- Changing a URL cannot retrieve another tenant's project (Phase 1 — covered by
  `apps/api/src/tenant-isolation.test.ts`).
- Client A credentials cannot execute in Client B (Phase 2 — `apps/mcp-gateway/src/phase2.test.ts`,
  tenant isolation); knowledge retrieval is scoped (Phase 4 — `apps/api/src/phase4.test.ts`, live
  MVP journey).
- Revoked tokens and disabled connections stop executing (Phase 2 — covered); agents cannot grant
  themselves permission (Phase 6 — `apps/api/src/phase6.test.ts`: publishing a denied tool fails;
  a disabled connection removes the tool from the next run).
- Writes without approval do not execute; replayed approvals fail (Phase 2 — covered). Modified
  arguments are rejected by hash re-check at approval time.
- Duplicate webhooks do not create duplicate tickets; retries do not repeat completed writes (Phase 5;
  Phase 6 covers agent and workflow retries, duplicate jobs and a crash between call and record).
- Malicious document/tool instructions cannot override policy (Phases 3–5). Phase 3 covers the
  enforcement side in `apps/api/src/phase3.test.ts`: the model is offered only policy-allowed tools,
  and a model-issued write is held for approval, delete and unreviewed tools are denied, and invalid
  arguments are rejected before any upstream call. Another project's rules and tools never reach
  the model. Phase 4 adds the retrieval side (`apps/api/src/phase4.test.ts`): retrieved text
  reaches the model wrapped as untrusted, with tag-like text escaped. The tools a model is offered
  come only from policy, so document text cannot add any. A full adversarial prompt-injection
  evaluation against real models is still owed before support agents (Phase 5); see
  `docs/MVP_READINESS.md`.
- MCP redirects to protected network infrastructure are rejected (Phase 2 — `packages/mcp/src/mcp.test.ts`).
- Errors, logs and AI responses do not expose credentials (all; Phase 0 covers logs and health).

## Reporting

Report suspected vulnerabilities privately to the repository owner. Do not open public issues.

## Launch readiness controls (Phase 9, D-073)

- Rate limits: per person and per client address (routes without a session), counted in Redis
  across instances, per instance when Redis is away. Edge limits are still required.
- `/metrics` is served only with `METRICS_TOKEN`. A wrong or missing token gets a 404. Labels are
  route patterns and status codes, never ids, tenant names or URLs.
- `TRUST_PROXY_HOPS` must equal the real number of proxies. Too high lets clients spoof their
  address; too low lumps every client into the proxy's address.
- Container images carry no secrets, run as the `node` user and hold only production
  dependencies. CI builds them but never pushes them.
- `pnpm --filter @zion/api ops preflight --target staging|production` checks a staging or production configuration, the database and Redis
  before traffic. It reports problems without printing values.

## Working scope (D-075)

- The header's project and environment are a display preference in a cookie, never
  authorisation. Every list still comes from the API with its own access checks; the scope only
  narrows what is shown, and a stored id the person cannot see is ignored.
- `GET /environments?organisationId=` relies on the same RLS as the per-project list: hidden
  projects and restricted environments the caller is not a member of are left out. The tenant
  isolation test checks that, and that a non-member gets a 404.
- Approvals are never filtered by the scope, so production requests stay visible.
