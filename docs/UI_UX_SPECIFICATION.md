# UI/UX specification

How Zion's interface is organised and how each main screen behaves. Visual tokens and rules are in
[DESIGN_SYSTEM.md](DESIGN_SYSTEM.md); every route is listed in [SCREEN_INVENTORY.md](SCREEN_INVENTORY.md).

Zion is technology-independent. Zoho Desk and GitHub are two integrations among many; no screen
assumes a particular vendor.

## 1. Principles

1. **The state of the organisation at a glance.** Overview pages lead with what is waiting for
   someone, then the figures, then the records.
2. **Context is always visible.** On every screen you can see the organisation, and the project
   and environment wherever an action depends on them. Production is always marked in red.
3. **The keyboard comes first.** A command palette, shortcuts and full focus visibility.
4. **AI output is a proposal.** Verified facts and hypotheses look different. Drafts stay drafts
   until a person approves them. Approval cards show the exact change.
5. **Dense, not cramped.** 13px tables, bordered panels, one accent colour.

## 2. Application shell

`apps/web/app/w/[orgSlug]/layout.tsx`

| Area                  | Behaviour                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sidebar (desktop)     | 240px, sticky, its own scroll. It collapses to a 52px icon rail with the header button or **Ctrl/⌘ B**. The choice is saved in this browser. In the rail, every item has a tooltip and an accessible name.                                                                                                                                                                                                                                |
| Organisation switcher | Top of the sidebar, a Radix menu: every organisation (with a check on the current one), organisation settings, all workspaces.                                                                                                                                                                                                                                                                                                            |
| Search                | Under the switcher. It opens the command palette (**Ctrl/⌘ K**), which lists every destination plus notifications, data and privacy, feedback, account, workspaces and docs. Arrow keys move through the list, Enter opens and Esc closes.                                                                                                                                                                                                |
| Navigation            | Five groups (§3), each can be folded. Active item: muted fill and an indigo icon. Approvals shows a count badge.                                                                                                                                                                                                                                                                                                                          |
| Sidebar footer        | Help and documentation, Send feedback: the same place on every page (WCAG 3.2.6).                                                                                                                                                                                                                                                                                                                                                         |
| Working scope         | After the sidebar toggle: **project** (searchable popover grouped by client, "All projects", open or manage projects) and, once a project is chosen, **environment** (menu with colour per kind and a lock on restricted ones). Production is tinted red. Lists of project work filter to the scope and say so; new-item forms start from it; a project page is the scope (D-075). On phones both sit in the menu under the organisation. |
| Header                | 48px, sticky, translucent. It holds the sidebar toggle, the working scope, the breadcrumb (group › page › record › sub-page, each a link back) and on the right the **approvals indicator** (shown only when something is waiting), notifications with an unread count and the account menu.                                                                                                                                              |
| Account menu          | Avatar button: name and email, account settings, all workspaces, documentation, sign out.                                                                                                                                                                                                                                                                                                                                                 |
| Mobile (< 768px)      | A menu button opens the same navigation as a Radix sheet; search becomes an icon in the header.                                                                                                                                                                                                                                                                                                                                           |
| Content               | Up to 1280px wide, 24–32px padding. A page can mark itself `data-fullbleed` to take the whole area (the AI Workspace).                                                                                                                                                                                                                                                                                                                    |
| Plan notices          | Trial ending, failed payment or scheduled deletion appear above the page content (D-061).                                                                                                                                                                                                                                                                                                                                                 |

## 3. Navigation

| Group                   | Destinations                                                       |
| ----------------------- | ------------------------------------------------------------------ |
| Workspace               | Overview, Clients, Projects                                        |
| AI Operations           | AI Workspace, AI Agents, MCP Manager, Integrations, Knowledge Base |
| Development and Support | Support Tickets, Debugging Centre, Workflows, Approvals            |
| Monitoring              | Reports, AI Usage, Execution Logs, Activity                        |
| Administration          | Team, Settings, Billing                                            |

Not in the sidebar yet, because the screens do not exist: **Tasks**, **Repositories** and
**Security**, plus a combined **System Health** page. They join their groups when built, so
there are no dead links. Notifications live in the header bell and Feedback in the sidebar
footer; both are in the command palette. Detail pages outside their list's path (investigations,
agent runs, workflow runs, documents) highlight their parent list.

## 4. Page anatomy

1. Page header: a `text-xl` title, a one-line description, actions on the right (primary action
   last).
2. Optional view tabs (segmented, link-based) and filters in one row.
3. Content: a panel or table; secondary create forms sit in a collapsible "＋ New …" disclosure
   under the list.
4. States: a skeleton shaped like the content; an empty state with the next action; an error
   with a retry; permission denied with who to ask.

## 5. Overview (dashboard)

`/w/[org]`, in the style of Linear and Vercel.

- **Header:** "Overview", the organisation and role, "Support tickets" and "Ask the AI".
- **Metric strip** (links):
  - active clients;
  - active projects (with the number at risk);
  - MCP servers (healthy of active);
  - open tickets (awaiting review);
  - pending approvals;
  - agent runs in the last 7 days (with failures);
  - AI spend this month, against the organisation budget, with a meter for admins.

  Non-admins see their own spend.

- **Needs attention:** approvals waiting, tickets awaiting review, failed agent and workflow
  runs, projects at risk or off track. When there is nothing: "Nothing needs you right now."
- **Projects:** the six most recently updated, as a compact table (code and name, client,
  status, health, updated).
- **Side column:** setup checklist (until complete), quick actions, integration health (active
  MCP connections, unhealthy first) and recent activity (admins).

Every figure comes from the API under the viewer's scope. A source that fails hides its figure.

## 6. AI Workspace

The list is at `/w/[org]/ai`; a conversation is at `/w/[org]/ai/[id]`, in a three-panel layout.

- **Left, 256px:** new conversation, search, recent conversations with the project code, and
  the current conversation highlighted.
- **Centre:** a header row with the conversation title and project › environment, and a button
  that shows or hides the context panel. Below it:
  - Settings row: model selector (grouped by provider), project knowledge, tools (only with an
    environment), sharing.
  - Messages: user messages in soft bubbles on the right; assistant replies in an open column
    with a model and usage line, markdown, code blocks, tool-call cards, citations and
    "Remember this".
  - Composer, pinned to the bottom: a rounded box with the text area, attach files, the current
    model and a round send button (Stop while a reply streams). Under it, a line on untrusted
    data.
- **Right, 320px, can be hidden** (the choice is saved): project and environment (production
  in red), model, knowledge and tools on or off, visibility, pending actions linking to
  Approvals, retrieved knowledge (documents and versions cited), the tool timeline (status dots,
  summaries, durations) and usage (messages, tokens, cost).
- **Below 1024px** the left panel is hidden (use the list page); below 1280px the right panel
  is hidden.

## 7. Support Desk and Debugging Centre

The Support Desk is three panels, modelled on Plain and Intercom. It fills the page under the
header (`data-fullbleed`).

- **Inbox (left, `tickets/layout.tsx`):** stays in place while tickets change. Views Open,
  Mine, No project (people who triage) and All, each with a count; search; priority and project
  filters. Rows show the priority bars, subject, time, status icon, `#number · who · project`,
  an "Approval" chip when a reply waits for approval, and the assignee's initials. j and k move
  through the list, / focuses search. The open ticket has a primary bar.
- **Conversation (centre):** the description is the first message, from the reporter (or the
  client), then comments, status changes, investigations and reply drafts in time order.
  Internal notes are amber with a lock; customer messages logged by staff are tagged. Customer
  text is labelled as data. The composer at the bottom has three modes: Reply (creates a draft
  for approval), Internal note and Customer message. Ctrl/⌘ Enter sends.
- **Context (right):** the AI investigation splits **Verified** findings (each with `[E#]`
  evidence links) from **Suspected · not yet proven** causes, then affected systems, suggested
  resolution (risk and whether it needs approval), proposed code changes, recommended tests,
  conflicting evidence and missing information. Below it: the customer reply's approval state,
  ticket details (project, status, priority, category, assignee) and the AI triage suggestion.
- **Narrow screens:** the inbox and the ticket are separate pages with a back link. Below
  1280 px the context panel moves under the conversation, with a link to it in the header.
- **Investigation page:** facts with evidence references and hypotheses (dashed, "not verified")
  shown separately; proposed code changes and tests; approval status.

## 8. MCP Manager

Modelled on Portkey and Composio: infrastructure, not an app store.

- **List (`/mcp`):** a summary strip (servers, healthy, failing, drafts, tools) and a table
  with environment (production marked), auth, status, health and latency, tool count and last
  check. "Connect a server" opens the wizard; "Access tokens" goes to `/mcp/access`.
- **Wizard (`/mcp/new`):** four steps in one form: Server (environment, name with a live
  tool-prefix preview, URL, prefix, description), Authentication (bearer, API key header or
  none, with a write-only secret), Limits (timeout, calls per minute) and Review. Each step
  validates before moving on; Enter moves forward; server errors link back to the step that
  holds the field. Registering creates a draft connection.
- **Connection (`/mcp/[id]`):** while a connection is a draft or has tools to review, a setup
  checklist shows Register → Credential → Test → Discover tools → Review tools → Activate from
  the connection's real state, with only the next step's action. Tabs: Overview, Tools,
  Permissions, Authentication and Settings (people who configure MCP), Execution logs, Health
  (status bars, oldest first, with a healthy count and median latency).
- **No Resources tab:** the gateway exposes tools only. The Overview lists the server's
  declared capabilities and says so.

## 9. Interaction requirements

- **Keyboard:**
  - Ctrl/⌘ K for the command palette.
  - Ctrl/⌘ B for the sidebar.
  - Enter sends a chat message and Shift+Enter adds a new line.
  - Esc closes dialogs and menus.
  - Every Radix menu supports arrow keys and typeahead.
- **Confirmation:** destructive and irreversible actions open a styled confirm dialog naming the
  action. Destructive variants show a warning icon.
- **Forms:** visible labels; errors next to the field (`aria-invalid` and `aria-describedby`);
  focus moves to the first invalid field; a spinner on the submit button while pending.
- **Feedback:** success and error alerts in context; status chips update after the action.
- **Responsive:** desktop is the main experience. Tablets get the collapsed rail by choice.
  Phones get the sheet navigation, hidden table columns and no horizontal scrolling (checked at
  390px).

## 10. Libraries from the brief

The brief lists TanStack Table, React Hook Form, Recharts, React Flow, Monaco Editor and the
Vercel AI SDK. None is installed yet, by design (CLAUDE.md: avoid unnecessary dependencies,
implement only the approved phase):

- **Tables:** today's server-rendered tables are small and filtered on the server. TanStack Table
  arrives with client-side sorting and column controls.
- **Forms:** forms use server actions with Zod validation and `ActionForm`. React Hook Form adds
  little until forms validate on the client.
- **Charts:** usage and reports use simple bars and meters. Recharts arrives with time-series
  analytics (DESIGN_SYSTEM charts must follow the dataviz rules).
- **Workflows and code:** React Flow (the workflow canvas) and Monaco (diff and code viewers) belong
  to the Workflow Builder and Code Review stages and are recorded as planned in
  [SCREEN_INVENTORY.md](SCREEN_INVENTORY.md).
- **Chat streaming:** it uses Zion's own provider abstraction and SSE (ARCHITECTURE.md). The
  Vercel AI SDK would duplicate it.
