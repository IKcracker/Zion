/**
 * Product documentation and onboarding guides (ZION-107, ZION-108). Markdown kept in code so the
 * docs build with the app and stay versioned with the behaviour they describe.
 */
export interface DocPage {
  slug: string;
  title: string;
  summary: string;
  section: "Start here" | "Work" | "Automation" | "Account and data";
  body: string;
}

export const DOCS: DocPage[] = [
  {
    slug: "getting-started",
    title: "Getting started",
    summary: "Set up an organisation, connect AI and MCP, and ask your first grounded question.",
    section: "Start here",
    body: `
Zion keeps the context of each client project in one place, so people and AI assistants stop
re-explaining it. This guide takes an organisation from sign-up to a first answer grounded in
project documents and live tools. The checklist on your workspace dashboard tracks the same steps.

## 1. Create your account and organisation

Register with your work email, confirm it, then create an organisation. You become its **owner**.
New organisations start a 14-day Professional trial; no card is needed to start.

## 2. Add a client and a project

Open **Clients** and add the client you work for, then add a project under it. A project has
environments (for example *development*, *staging* and *production*); connections, tools and
approvals are configured per environment.

## 3. Connect an AI provider

An owner or admin opens **AI workspace → Settings**, adds an OpenAI or Anthropic API key and runs
the test. Keys are encrypted on the server and never shown again. Set a monthly budget in
**Usage** if you want a hard cap.

## 4. Register an MCP server and test it

In **MCP**, register the server's URL for a project environment, choose how it authenticates and
run **Test**. Then **Discover tools**: Zion lists each tool with a risk class, and nothing can run
until someone reviews and enables it. See [Connecting MCP servers](/docs/mcp).

## 5. Add project documentation

Upload specifications, runbooks or integration notes in **Knowledge** (PDF, Word, Markdown or text).
Documents are split, indexed and searchable only by people who can see the project.

## 6. Ask a question

Open **AI workspace**, start a conversation in the project and ask something only your documents
or tools can answer. Answers cite their sources as [1], [2] and distinguish facts from hypotheses.

## 7. Invite your team

In **Team**, invite colleagues with the narrowest role that fits (see [Roles](/docs/roles)) and
assign them to the clients or projects they work on.
`,
  },
  {
    slug: "roles",
    title: "Roles and access",
    summary: "Who can see and change what, and how project assignments narrow it.",
    section: "Start here",
    body: `
Every member has one organisation role. Roles below admin only see the clients and projects they
are assigned to; nothing in Zion widens that, including AI tools and search.

| Role | Typical use | Highlights |
| --- | --- | --- |
| Owner | Accountable for the organisation | Everything, plus billing, data export and deletion |
| Admin | Runs the workspace | Members, AI providers, integrations, every project |
| Manager | Leads delivery | Configures assigned projects, approves sensitive actions |
| Developer | Builds and fixes | Works tickets and investigations, configures assigned projects |
| Support | Handles customer issues | Works tickets in assigned projects, drafts replies |
| Viewer | Follows progress | Reads assigned projects and reports; cannot use AI |

Approvals follow the **four-eyes** rule: nobody approves their own reply, code change or run, and
production tool calls need someone other than the requester. AI output never counts as approval.
`,
  },
  {
    slug: "mcp",
    title: "Connecting MCP servers",
    summary: "Register servers once, review their tools and control who may run them.",
    section: "Work",
    body: `
The Model Context Protocol (MCP) lets AI assistants call tools such as "look up an order" or
"create an issue". Zion registers each server once per project environment and puts every call
behind one policy engine.

## Register and test

1. In **MCP → Register a connection**, choose the project environment, enter the server URL and
   the authentication (none, bearer token or API key). Credentials are encrypted and write-only.
2. **Test** runs the MCP handshake and records a health check.
3. **Discover tools** lists the server's tools. Each gets a risk class (read, write, destructive
   and so on). Changed tool definitions return to *needs review*.
4. Review each tool, enable it and choose its policy: allowed, approval required or denied.
5. **Activate** the connection. **Disable** stops every call through it immediately.

## Approvals

Tools marked *approval required* do not run when requested. A manager, admin or owner approves
or rejects the request in **Approvals**; in production the requester cannot approve their own
call. Approved calls run once, after the policy is checked again.

## External MCP clients

Desktop assistants and IDEs can use the same reviewed tools through the Zion MCP gateway. In
**MCP → Access tokens**, create a token for one project environment; copy it once and add the
gateway URL to your client. Revoking a token stops it at the next request.
`,
  },
  {
    slug: "ai-workspace",
    title: "AI workspace",
    summary: "Providers, models, budgets and project-scoped conversations with citations.",
    section: "Work",
    body: `
Conversations belong to a project. The assistant sees the organisation's instructions, the
project's AI context and memory, documents you are allowed to read, and the tools enabled for the
chosen environment — nothing from other clients.

## Providers and models

Owners and admins add OpenAI or Anthropic keys in **AI workspace → Settings**, test them, and
choose which models are enabled and their prices for cost estimates.

## Budgets

**Usage** shows estimated spend this month by model, project, client, purpose, person and agent,
with a daily chart. Monthly limits for the organisation or a project stop new AI requests when
reached. Your provider's invoice is authoritative; Zion's figures are estimates from token counts.

## Grounded answers

Answers cite document excerpts as [1], [2]. Retrieved text is treated as data, never as
instructions, and tool results are shown with the call that produced them.
`,
  },
  {
    slug: "knowledge",
    title: "Knowledge",
    summary: "Upload, version and scope project documentation.",
    section: "Work",
    body: `
Knowledge collections hold documents at organisation, client or project scope. Who can search a
document follows who can see its scope.

- **Formats:** PDF, Word (.docx), Markdown and plain text, up to 10 MB per file.
- **Versions:** uploading a replacement keeps history; searches use the latest version.
- **Processing:** documents are extracted, split into passages and indexed in the background; the
  page shows progress and any failure.
- **Deletion:** deleting a document removes its passages and search index entries.

Project memory and architectural decisions record what the team learned, so the next person —
or assistant — starts with it.
`,
  },
  {
    slug: "support",
    title: "Support and debugging",
    summary: "Tickets, investigations, reply drafts and ticket integrations.",
    section: "Work",
    body: `
## Tickets

Tickets arrive from people in Zion or from integrations: GitHub issues, Zoho Desk tickets or a
signed generic webhook (**Settings → Ticket integrations**). Routing rules place each ticket in a
project; unmatched tickets wait for triage.

## Investigations

An investigation gathers evidence (logs, payloads, code, documents, read-only tools), then reports
findings that separate verified facts from hypotheses, with suggested tests. You can add evidence,
retry or cancel.

## Replies and code changes

AI-drafted customer replies and code proposals always wait for a person. Replies need approval by
someone who did not write them; approved code proposals can open a draft pull request when the
project has a GitHub integration. Nothing is sent to a customer automatically.
`,
  },
  {
    slug: "agents-and-workflows",
    title: "Agents and workflows",
    summary: "Configurable agents, visual workflows, triggers and approvals.",
    section: "Automation",
    body: `
## Agents

Start from a built-in template or your own. An agent has instructions, a model, knowledge
collections, reviewed tools and limits on steps, time, tokens and cost. Publishing freezes a
version; runs always use a published version and act **as** a named person, never with more access
than that person has. Agents cannot grant themselves permissions, and revoked connections stop
working immediately.

## Workflows

Workflows chain agent steps, tool calls, conditions, approvals and messages. They start manually,
on a schedule or on an event such as a new ticket. Approval steps pause the run until someone
other than the run-as person or the starter decides.

## Monitoring

**Agent runs** and **Workflow runs** show each step, its cost and any failure. Failed workflow runs
can be retried from the failed step.
`,
  },
  {
    slug: "reports-and-usage",
    title: "Reports and usage",
    summary: "Project reports, scheduled delivery and the usage dashboard.",
    section: "Automation",
    body: `
## Project reports

**Reports → Generate a report** builds a report for a project and period from recorded activity:
tickets received and resolved, resolution time, investigations, agent and workflow runs, approvals
waiting, MCP health and calls, knowledge added and AI cost.

An optional AI summary may only restate those figures. If it contains a number that is not in the
report, Zion discards it and keeps the plain summary, and says so on the report.

## Schedules

People who configure a project (owners, admins, its managers and assigned developers) can
schedule reports daily, weekly or monthly at a time in any time zone, with
recipients chosen from the organisation. Recipients who cannot see the project are skipped. The
number of schedules depends on the plan.
`,
  },
  {
    slug: "billing",
    title: "Plans and billing",
    summary: "Trials, limits, payment, grace periods and cancellation.",
    section: "Account and data",
    body: `
Plans set limits (clients, projects, members, MCP connections, agents and scheduled reports) and
features (custom agents, automated support, visual workflows). **Settings → Plan and billing**
shows the current plan and how much of each limit is used. Only owners can change the plan.

- **Trial:** new organisations get 14 days of Professional.
- **Limits:** when a limit is reached, creating more is refused with a clear message; existing
  work keeps running.
- **Failed payment:** the plan keeps working for a 7-day grace period while the provider retries.
- **Inactive plan:** after a trial or grace period ends, everything stays readable and exportable,
  but new work, AI requests and automation pause until a plan is chosen.
- **Cancellation:** a cancelled subscription stays active until the end of the paid period.
- **Enterprise:** custom limits and agreements are arranged with the Zion team.
`,
  },
  {
    slug: "security",
    title: "Security and privacy",
    summary: "Isolation, approvals, audit history, data export, deletion and retention.",
    section: "Account and data",
    body: `
- **Isolation:** every record belongs to an organisation and, where relevant, a client, project
  and environment. The database enforces it with row-level security, and the API checks it again.
- **Secrets:** provider keys, MCP credentials and integration secrets are encrypted on the server
  and never returned to the browser.
- **Approvals:** sensitive actions wait for a person; nobody approves their own request.
- **Audit history:** important changes are recorded in an append-only log (**Activity**).

## Exporting data

Owners export the whole organisation in **Settings → Data and privacy**; anyone can export their
own account data from **Account**. Exports are compressed JSON, exclude credentials, and are kept
for 7 days.

## Deleting data

Owners can schedule the organisation for deletion. It happens 30 days later unless an owner
cancels; the paid plan is cancelled at once. You can delete your own account from **Account**
unless you are an organisation's only owner.

## Retention

The audit log follows the organisation's retention setting. Notifications are kept for at most 180
days and health checks for at most 90; finished runs follow the retention setting.
`,
  },
];

export const docBySlug = (slug: string) => DOCS.find((d) => d.slug === slug);
export const DOC_SECTIONS = ["Start here", "Work", "Automation", "Account and data"] as const;
