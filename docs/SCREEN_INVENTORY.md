# Screen inventory

Every route in `apps/web/app` and the screens the brief asks for that are not built yet. Status:

- **Redesigned:** rebuilt in the 2026-12-16 redesign.
- **Restyled:** inherits the new shell, tokens, header, tables and chips; layout unchanged.
- **Planned:** not built; not linked from the navigation.

Every built screen has loading (Suspense skeleton), empty, error (route `error.tsx`) and
permission-denied states. `audit.mjs` checks the signed-in screens for accessibility in both
colour schemes.

## Public

| Route                   | Screen               | Status                                |
| ----------------------- | -------------------- | ------------------------------------- |
| `/`                     | Home                 | Redesigned                            |
| `/features`             | Features             | Redesigned                            |
| `/integrations`         | Integration overview | Restyled (new page hero)              |
| `/pricing`              | Pricing and plan FAQ | Redesigned                            |
| `/docs`, `/docs/[slug]` | Documentation        | Restyled (new page hero on the index) |
| `/status`               | Platform status      | Restyled                              |
| `/privacy`, `/terms`    | Legal                | Restyled                              |

## Authentication and account

| Route                           | Screen                                  | Status     |
| ------------------------------- | --------------------------------------- | ---------- |
| `/login`                        | Sign in                                 | Redesigned |
| `/register`                     | Create account (invite-only beta aware) | Redesigned |
| `/forgot-password`              | Reset password                          | Redesigned |
| `/invite/[token]`               | Accept invitation                       | Restyled   |
| `/workspaces`                   | Workspace picker, create organisation   | Restyled   |
| `/account`, `/account/password` | Personal settings, password             | Restyled   |
| `/billing/simulated-checkout`   | Test-mode checkout (development only)   | Restyled   |

## Workspace (`/w/[org]/…`)

| Group                   | Route                              | Screen                                      | Status                          |
| ----------------------- | ---------------------------------- | ------------------------------------------- | ------------------------------- |
| Workspace               | `` (root)                          | Overview dashboard                          | Redesigned                      |
|                         | `/clients`, `/clients/[id]`        | Client list, client detail                  | Restyled                        |
|                         | `/projects`, `/projects/[id]`      | Project list, project workspace             | Restyled                        |
|                         | `/projects/[id]/knowledge`         | Project knowledge and memory                | Restyled                        |
| AI Operations           | `/ai`                              | Conversation list, new conversation         | Restyled                        |
|                         | `/ai/[id]`                         | AI Workspace (three panels)                 | Redesigned                      |
|                         | `/ai/settings`                     | AI providers, models, budgets               | Restyled                        |
|                         | `/agents`, `/agents/[id]`          | Agent list, agent configuration and test    | Restyled                        |
|                         | `/mcp`, `/mcp/[id]`, `/mcp/access` | MCP Manager, connection, gateway tokens     | Restyled                        |
|                         | `/settings/integrations`           | Integrations (ticket sources, GitHub)       | Restyled                        |
|                         | `/knowledge`, `/knowledge/[id]`    | Knowledge Base, collection                  | Restyled                        |
|                         | `/knowledge/documents/[id]`        | Document, versions, indexing status         | Restyled                        |
| Development and Support | `/tickets`, `/tickets/[id]`        | Support inbox, ticket                       | Restyled (view tabs redesigned) |
|                         | `/debugging`                       | Debugging Centre                            | Restyled                        |
|                         | `/investigations/[id]`             | Investigation: facts, hypotheses, proposals | Restyled                        |
|                         | `/workflows`, `/workflows/[id]`    | Workflow list, step editor                  | Restyled                        |
|                         | `/workflow-runs/[id]`              | Workflow run                                | Restyled                        |
|                         | `/approvals`                       | Approval Centre                             | Restyled                        |
| Monitoring              | `/reports`, `/reports/[id]`        | Reports, schedules, report                  | Restyled                        |
|                         | `/usage`                           | AI usage and budgets                        | Restyled                        |
|                         | `/agent-runs`, `/agent-runs/[id]`  | Execution logs, run detail                  | Restyled                        |
|                         | `/activity`                        | Audit log (admins)                          | Restyled                        |
| Administration          | `/team`                            | Members, invitations, roles, assignments    | Restyled                        |
|                         | `/settings`                        | Organisation settings                       | Restyled                        |
|                         | `/settings/billing`                | Plan, subscription, invoices                | Restyled                        |
|                         | `/settings/data`                   | Data export, retention, deletion            | Restyled                        |
| Other                   | `/notifications`                   | Notifications (header bell)                 | Restyled                        |
|                         | `/feedback`                        | Beta feedback (sidebar footer)              | Restyled                        |

## Planned

From the brief; each waits for its backend phase:

- **Workspace:**
  - Tasks, with milestones and requirements inside projects.
  - A project switcher and environment switcher in the header.
- **Development and Support:**
  - Repositories (connected repositories and code browser).
  - Support Desk as a three-panel inbox (list | conversation | AI investigation).
  - Code Review with side-by-side and unified diffs (Monaco).
  - Workflow Builder canvas with a node library, validation and versions (React Flow).
- **MCP Manager:**
  - Guided connection wizard.
  - Tabbed connection detail.
  - Resources view.
- **Integration catalogue:** searchable, by category, marking each integration as available,
  connected or planned.
- **Monitoring:**
  - System Health (services, queues, integrations).
  - Analytics with date, client, project and environment filters and charts (Recharts).
- **Administration:**
  - Security (policies, sessions, credentials overview).
  - Custom roles and permissions.
- **Client detail tabs:** Contacts, Reports, Team and Settings, added to the client page.
