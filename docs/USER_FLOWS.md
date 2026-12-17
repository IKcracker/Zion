# User flows

The main journeys through Zion, step by step, with the screens they use
([SCREEN_INVENTORY.md](SCREEN_INVENTORY.md)) and where a person, not the AI, must decide.

## 1. Start a trial and set up an organisation

1. `/register`: create an account. In the private beta, sign-up needs an invitation for the
   email address.
2. `/workspaces`: create an organisation (name and slug). The 14-day Professional trial starts.
3. `/w/[org]` Overview shows the **Get set up** checklist:
   1. Create a client.
   2. Create a project.
   3. Connect an AI provider.
   4. Register an MCP server.
   5. Test the connection.
   6. Add project documentation.
   7. Ask a question in the AI Workspace.
   8. Invite a teammate.

   Each step links to its screen, and the checklist disappears when every step is done.

## 2. Client, project and environment

1. Clients → New client, then open it.
2. On the client page → New project: name, code, type, dates and manager.
3. In the project workspace: add environments (development, staging, production), assign
   developers and add documentation.
4. The project's status and health appear in the Overview projects table and under "Needs
   attention" when the project is at risk or off track.
5. To work in one project, pick it in the header (and an environment if you like). MCP servers,
   conversations, agents, workflows, reports, knowledge, execution logs and AI usage then show
   that project, with a notice and "Show all projects"; new items start there. Opening a project page also makes it the working
   project.

## 3. Connect an MCP server

1. MCP Manager → Connect a server opens the wizard:
   - **Server:** environment, name (the tool prefix preview updates as you type), URL (private
     addresses are refused) and an optional prefix.
   - **Authentication:** bearer token, API key header or none.
   - **Limits:** timeout and calls per minute.
   - **Review:** check everything, then Register connection.
2. Credentials are encrypted on the server and never shown again.
3. The connection opens with a setup checklist: Test, Discover tools, Review tools, Activate.
   Each step shows only when the one before it is done.
4. Review each tool: risk class, allowed or needs approval. Production requires approval for
   writes (four-eyes).
5. Health appears on the Health tab, on Overview → Integration health and in the metric strip.

## 4. Ask the AI about a project

1. AI Workspace → New conversation: choose the project, optionally an environment (which allows
   its approved MCP tools), and a model.
2. In the conversation:
   - Type a question and press Enter to send.
   - The reply streams in, with citations to project knowledge.
   - Tool calls appear inline and in the context panel's **Tool timeline**.
3. A tool that needs approval stops the run. **Pending actions** in the context panel and the
   header's approvals indicator link to the Approval Centre.
4. "Remember this" proposes a fact for project memory; it becomes memory only after someone
   verifies it.
5. Switch models from the conversation's settings row without leaving the project.

## 5. Support ticket to customer reply

1. A ticket arrives from an integration (GitHub, Zoho Desk, signed webhook) or
   is created by hand (Support Tickets → New ticket, optionally starting an investigation at
   once). It appears in the inbox under Open; Mine shows tickets assigned to you.
2. Optional AI classification suggests a category and priority; applying it is a person's
   choice.
3. Investigate: the investigation gathers evidence with read-only tools, knowledge and the
   repository. It then lists **verified facts** with evidence references separately from
   **hypotheses**, which are marked not verified.
4. A reply draft is created from the composer's Reply mode (or by the investigation). A person
   edits it and **submits it for approval**. Internal notes and logged customer messages go
   through the same composer.
5. A different owner, admin or manager **approves the exact text** (no self-approval). Only then
   is it sent.
6. Proposed code changes and tests follow the same proposal → review path. The resolution can be
   published to project knowledge.

## 6. Approval Centre

1. The header shows "N to approve" and the Approvals item a badge, both counted for this viewer.
2. Approvals lists tool calls, workflow steps, replies and code proposals. Each shows its risk,
   the requester (person or agent), project, environment (production in red), the exact change
   and its evidence.
3. Approve, or reject with a reason. An expired request cannot be approved. The decision and
   what happened next are kept in the history.

## 7. Agents and workflows

1. AI Agents → from a template or blank: instructions, model, MCP tools, knowledge, project and
   environment, limits (steps, time, tokens, cost) and the approval policy. Publish a version.
2. Test the agent in its playground. Runs appear in Execution Logs, and failures appear in
   Overview → Needs attention.
3. Workflows: chain agent, tool, condition, approval and message steps; trigger them by hand, on
   a schedule or from an event. An approval step pauses the run until a person decides.

## 8. Knowledge

1. Knowledge Base → a collection (organisation, client or project level) → upload PDF, Word,
   Markdown or text files.
2. Each document shows its indexing status and versions. Search is limited to what the viewer
   may see.
3. Project memory and architectural decision records live on the project's knowledge page.

## 9. Billing and data

1. Settings → Billing: the plan, trial end and payment status. Notices appear above every page
   when action is needed.
2. Settings → Data and privacy: export everything, retention, schedule the organisation's
   deletion (30 days, can be cancelled).

## Keyboard paths

- **Ctrl/⌘ K, then type a page name, then Enter:** go anywhere.
- **Ctrl/⌘ B:** collapse the sidebar for a wider work area.
- **Header project switcher:** type to filter, arrow keys to move, Enter to choose, Esc to close.
- **In the Support Desk:** j and k move through the inbox, / searches it, Ctrl/⌘ Enter sends
  from the composer.
- **In the AI Workspace:** Enter sends and Shift+Enter adds a new line. The context panel button
  hides the right panel.
