# Launch runbook (ZION-113, ZION-114)

How Zion moves from a private beta on staging to production. **Nothing in this document has been
deployed.** Production needs the owner's explicit approval after every gate below is met (D-066).

## 1. Go / no-go gates

| #   | Gate                                                                        | Evidence                                                      | Status                                       |
| --- | --------------------------------------------------------------------------- | ------------------------------------------------------------- | -------------------------------------------- |
| 1   | Security and functional review owed since D-050 (autonomous agents)         | `docs/SECURITY.md` Phase 8 review; findings fixed or accepted | Done internally (D-068); owner sign-off open |
| 2   | External penetration test of web, API, MCP gateway and webhooks             | Report; critical/high findings fixed and retested             | Open                                         |
| 3   | Legal review of the privacy policy and terms (`apps/web/lib/legal.ts`)      | Approved text; operating entity, contact and governing law    | Open                                         |
| 4   | Payment provider confirmed (D-060) and tested in its test mode              | Merchant approval; webhook signature verified; plan codes     | Open (owner decision)                        |
| 5   | Load test on staging at the pilot target (§70)                              | `scripts/load/api-load.mjs` output; p95 ≤ 500 ms, < 1% errors | Local run only                               |
| 6   | Recovery drill on staging: restore from backup, kill and restart the worker | `scripts/recovery/drill.mjs` locally; staging restore notes   | Local run only                               |
| 7   | Private beta with pilot customers; feedback reviewed                        | `ops feedback:list`, `ops pilot:metrics`; decisions logged    | Not started                                  |
| 8   | Owner's explicit release approval                                           | Written approval naming the release                           | Not given                                    |
| 9   | AI evaluation with a real model and a reviewer's verdicts (§82)             | `pnpm --filter @zion/api eval` report; ≥ 90% acceptable       | Scripted run only                            |

## 2. Services and environments

| Service       | Source             | Start                                          | Health                           |
| ------------- | ------------------ | ---------------------------------------------- | -------------------------------- |
| Web           | `apps/web`         | `pnpm --filter @zion/web build && next start`  | `GET /health`                    |
| API           | `apps/api`         | `pnpm --filter @zion/api start` (tsx, D-004)   | `GET /health`                    |
| MCP gateway   | `apps/mcp-gateway` | `pnpm --filter @zion/mcp-gateway start`        | `GET /health`                    |
| Worker        | `apps/worker`      | `pnpm --filter @zion/worker start`             | `GET :WORKER_HEALTH_PORT/health` |
| Postgres/Auth | Supabase project   | managed; migrations from `supabase/migrations` | Supabase dashboard               |
| Redis         | managed Redis 7+   | persistence on (AOF), `noeviction`             | provider metrics                 |

**Supabase Data API (D-069).** Zion reads and writes table data only through its own API. In
each hosted project, remove `public` from the Data API's exposed schemas (Project Settings →
Data API) so PostgREST serves none of it. The `zion_api_only` policies already refuse table data
to PostgREST requests, and removing the schema adds a second layer. Supabase Auth keeps working.

Environments: **local** (Docker Supabase, simulated AI and payments), **staging** (managed
Supabase project and Redis, real providers in test mode, invite-only sign-up), **production**
(separate Supabase project, Redis and secrets; nothing shared with staging).

### Environment matrix

| Variable                                                  | Web | API | Gateway | Worker | Notes                                        |
| --------------------------------------------------------- | --- | --- | ------- | ------ | -------------------------------------------- |
| `NODE_ENV=production`                                     | ✓   | ✓   | ✓       | ✓      | Turns off simulated AI and simulated billing |
| `DATABASE_URL`                                            |     | ✓   | ✓       | ✓      | Pooled connection; service role              |
| `REDIS_URL`                                               |     | ✓   |         | ✓      | TLS URL in production                        |
| `SUPABASE_URL`, `SUPABASE_JWT_SECRET`                     |     | ✓   |         |        | Token verification                           |
| `NEXT_PUBLIC_SUPABASE_URL`, `…_ANON_KEY`                  | ✓   |     |         |        | Public by design                             |
| `NEXT_PUBLIC_SITE_URL`                                    | ✓   | ✓   |         | ✓      | Auth links, checkout callback                |
| `ZION_API_URL`, `ZION_MCP_GATEWAY_URL`, `ZION_WORKER_URL` | ✓   |     |         |        | Internal addresses                           |
| `ZION_PUBLIC_API_URL`                                     | ✓   |     |         |        | Webhook address shown to admins              |
| `CORS_ORIGINS`, `MCP_ALLOWED_ORIGINS`                     |     | ✓   | ✓       |        | Exact origins only                           |
| `ZION_VAULT_KEYS`                                         |     | ✓   | ✓       | ✓      | Secret; same key list on all three           |
| `ZION_MCP_TOKEN_SECRET`                                   |     | ✓   | ✓       |        | Secret; rotating revokes every MCP token     |
| `BILLING_PROVIDER`, `PAYSTACK_*`                          |     | ✓   |         | ✓      | Secret key server-side only                  |
| `WORKER_CONCURRENCY`, `MCP_HEALTH_INTERVAL_SECONDS`       |     |     |         | ✓      | Tune from queue depth                        |

Secrets live in the hosting platform's secret store, never in git or images. `MCP_ALLOWED_PRIVATE_HOSTS`
and `ZION_ENABLE_SIMULATED_AI` must be empty or false in production.

## 3. Deploying a release (staging first, then production)

1. Tag the release from `main` after CI (`pnpm check`) passes.
2. **Database:** take an on-demand backup, then apply migrations with `supabase db push` against
   the target project. Migrations are forward-only; a fix is a new migration.
3. **Services:** deploy the worker first (it tolerates new columns), then the API and gateway,
   then the web app. Each must report healthy before the next.
4. **Smoke test:** health endpoints; sign in; open a workspace; billing page; generate a report;
   request and download an account export; an MCP tool call through the gateway with a test token.
5. Watch error rates, latency and queue depth for 30 minutes before announcing.

### Rollback

Redeploy the previous release's images. Because migrations are additive, the previous code runs
against the new schema; if a migration itself is faulty, ship a corrective migration. Behaviour can
also be switched off without a deploy:

- `pnpm --filter @zion/api ops flag:set billing.self_serve off` stops new checkouts.
- `pnpm --filter @zion/api ops flag:set signup.invite_only on` closes sign-up.
- `pnpm --filter @zion/api ops flag:set reports.ai_summary off` stops AI report summaries.

## 4. Private beta operations

```sh
pnpm --filter @zion/api ops flag:set signup.invite_only on
pnpm --filter @zion/api ops beta:invite person@pilot.example "Pilot: Contoso"
pnpm --filter @zion/api ops plan:grant contoso business --until 2027-03-31 clients=40
pnpm --filter @zion/api ops feedback:list --days 7
pnpm --filter @zion/api ops pilot:metrics --days 7
```

Review feedback and pilot metrics weekly; record product decisions in `docs/DECISIONS.md`.
Exit criteria for the beta: gate 7 above, no open critical defects, and pilot owners able to set up
a project (client → project → AI → MCP → knowledge → grounded answer) without help.

## 5. Backups and recovery

- **Database:** enable the provider's daily backups and point-in-time recovery on staging and
  production. Target: lose at most 15 minutes of data (RPO), restore within 4 hours (RTO); both to
  be confirmed by the staging drill.
- **Redis:** holds queues only. After a Redis loss, scheduled jobs are recreated when the worker
  starts; exports still queued are built by the hourly maintenance tick; ticket and knowledge jobs
  can be re-queued from their records (retry buttons in the app).
- **Drill:** `node scripts/recovery/drill.mjs` proves dump/restore and worker crash recovery on the
  local stack. On staging, restore the latest backup into a new project, point a staging copy of
  the API at it, and run the smoke test; record timings here.

## 6. Incident response

| Severity | Examples                                                  | Response               |
| -------- | --------------------------------------------------------- | ---------------------- |
| SEV1     | Cross-tenant data exposure, credential leak, total outage | Immediately, all hands |
| SEV2     | A major feature down, payments failing, data loss risk    | Within 1 hour          |
| SEV3     | Degraded performance, a single integration failing        | Next business day      |

First actions by type:

- **Suspected data exposure:** close sign-up, preserve logs and audit history, identify affected
  organisations from `audit_logs`, fix, then notify affected owners and, where required, the
  Information Regulator (POPIA s22) and EU/UK authorities within 72 hours.
- **Leaked secret:** rotate it — prepend a new key to `ZION_VAULT_KEYS` and re-save credentials;
  rotate `ZION_MCP_TOKEN_SECRET` (revokes all MCP tokens); rotate provider and Paystack keys in
  their dashboards.
- **Misbehaving MCP server or agent:** disable the connection or archive the agent; revoke tokens.
- **Payment provider outage:** subscriptions keep working through the grace period; turn off
  `billing.self_serve` if checkouts fail.

After every SEV1/SEV2: a written review within five working days, with actions tracked as issues.

## 7. Monitoring

Health endpoints on every service; API error rate and p95 latency; BullMQ queue depth and failed
jobs per queue; Postgres connections, slow queries and storage; Redis memory; AI spend per
organisation (Usage page); billing events with outcome `unmatched`.
