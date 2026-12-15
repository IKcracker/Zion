# API specification

REST API served by `apps/api`. Versioned under `/api/v1`, JSON only, with Zod validation. OpenAPI
generation is added with the first resource routes (Phase 1). The public MCP protocol endpoint is
served separately by `apps/mcp-gateway`.

## Conventions

- **Correlation:** send `x-request-id` (`[A-Za-z0-9_.-]{1,128}`) or one is generated. It is echoed in the
  `x-request-id` response header and in `meta.requestId` / `error.requestId`.
- **Success envelope**

  ```json
  {
    "data": { "id": "project_123", "name": "CRM Implementation" },
    "meta": { "requestId": "req_123" }
  }
  ```

- **Error envelope**

  ```json
  {
    "error": {
      "code": "MCP_CONNECTION_FAILED",
      "message": "Unable to initialise the MCP connection.",
      "requestId": "req_456",
      "retryable": true
    }
  }
  ```

- **Error codes in use:** `BAD_REQUEST` (4xx framework errors), `VALIDATION_FAILED` (400, `details`
  lists `{path, message}`), `UNAUTHENTICATED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404),
  `CONFLICT` (409), `RATE_LIMITED` (429, retryable), `INTERNAL_ERROR` (500, retryable, generic
  message), `SERVICE_UNAVAILABLE` (503). Domain codes are added per phase.
- Explicit permission per endpoint; idempotency keys on significant writes and async requests (from
  Phase 1); provider errors preserved with secrets and personal data redacted.

## Implemented endpoints

| Method | Path            | Service      | Purpose                                                                                        |
| ------ | --------------- | ------------ | ---------------------------------------------------------------------------------------------- |
| GET    | `/health`       | all backends | Liveness: `{service, status, version, uptimeSeconds}`                                          |
| GET    | `/health/ready` | all backends | Readiness: per-dependency `ok \| error \| not_configured`; 503 when any configured check fails |
| GET    | `/api/v1`       | api          | API identity: `{name, apiVersion, version}`                                                    |
| GET    | `/health`       | web          | Frontend liveness                                                                              |

### Phase 1 (`/api/v1`, all require `Authorization: Bearer <Supabase access token>`)

Missing/invalid token → 401. Resources in organisations the caller does not belong to, and rows RLS
hides, return **404** (existence is never revealed). A member lacking a permission gets **403**.
List endpoints take `?organisationId=` and verify membership server-side.

| Method             | Path                                           | Notes                                                       |
| ------------------ | ---------------------------------------------- | ----------------------------------------------------------- |
| GET, PATCH         | `/me`                                          | Profile + active organisations with role                    |
| GET, POST          | `/organisations`                               | POST creates the org and its owner atomically (201)         |
| GET, PATCH         | `/organisations/:id`                           | PATCH: owner/admin                                          |
| GET                | `/organisations/:id/members`                   | Any member                                                  |
| PATCH, DELETE      | `/organisations/:id/members/:userId`           | owner/admin; only owners touch owners/admins; self-leave ok |
| GET, POST          | `/organisations/:id/invitations`               | owner/admin; POST returns the one-time `token`/`acceptPath` |
| DELETE             | `/organisations/:id/invitations/:invitationId` | Revoke                                                      |
| POST               | `/invitations/accept`                          | `{token}`; invite email must match the caller               |
| GET, POST          | `/clients`                                     | POST: owner/admin/manager                                   |
| GET, PATCH         | `/clients/:id`                                 | `status: archived` archives                                 |
| GET, POST, DELETE  | `/clients/:id/members[/:userId]`               | Client assignment                                           |
| GET, POST          | `/projects`                                    | `?clientId=` filter; POST: owner/admin/manager              |
| GET, PATCH         | `/projects/:id`                                | GET adds `viewerRole`, `viewerCanManage`                    |
| GET, POST, DELETE  | `/projects/:id/members[/:userId]`              | Project assignment                                          |
| GET, POST          | `/projects/:id/environments`                   | Restricted environments: admins only create                 |
| GET, PATCH, DELETE | `/environments/:id`                            | Protection flags admin-only; production cannot be deleted   |
| GET, POST, DELETE  | `/environments/:id/members[/:userId]`          | Access to restricted environments                           |
| GET                | `/audit-logs?organisationId=&limit=&cursor=`   | owner/admin; keyset pagination, `meta.nextCursor`           |

## Planned endpoints

From the blueprint, §54–57:

- **Phase 2:** `/projects/:id/mcp-connections`, `/mcp-connections/:id[/test|/discover|/activate|/disable|/tools]`,
  `/mcp-tools/:id/policy`, `/mcp-tools/:id/execute`, `/mcp-executions[/:id]`,
  `/integrations/…`, `/approvals[/:id][/approve|/reject]`
- **Phase 3:** `/ai/providers[/:id/test]`, `/ai/models`, `/projects/:id/conversations`,
  `/conversations/:id/messages`, `/conversations/:id/cancel`, `/usage`
- **Phase 4:** `/projects/:id/knowledge`, `/projects/:id/knowledge/documents`,
  `/knowledge/documents/:id[/reindex]`, `/projects/:id/knowledge/search`
- **Phase 5–7:** tickets, investigations, response drafts, webhooks, agents, agent runs, workflows,
  reports

Chat responses stream. Long-running investigations and agent runs return job identifiers.
