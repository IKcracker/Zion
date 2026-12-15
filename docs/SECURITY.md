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
- Client A credentials cannot execute in Client B; knowledge retrieval is scoped (Phases 2, 4).
- Agents cannot grant themselves permission; revoked connections stop executing (Phases 2, 6).
- Production writes without approval fail; modified or replayed approvals fail (Phase 2).
- Duplicate webhooks do not create duplicate tickets; retries do not repeat completed writes (Phase 5).
- Malicious document/tool instructions cannot override policy (Phases 3–5).
- MCP redirects to protected network infrastructure are rejected (Phase 2).
- Errors, logs and AI responses do not expose credentials (all; Phase 0 covers logs and health).

## Reporting

Report suspected vulnerabilities privately to the repository owner. Do not open public issues.
