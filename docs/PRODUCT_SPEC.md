# Product specification

Condensed from the Zion master blueprint v1.0 (15 Dec 2026), which remains the authoritative,
detailed source. Prices, capacity targets and schedules there are proposals, not commitments.

## Summary

Zion is a centralised platform for organisations to manage clients, software projects, MCP servers,
AI providers, persistent project knowledge, development tasks, support tickets and intelligent
automation. Project context belongs to the **organisation**, not to one conversation or AI vendor.

**Mission:** enable technology companies to implement, maintain and support software more
efficiently through secure, contextual and interconnected AI infrastructure.

## Principles

1. Client data isolation is non-negotiable.
2. AI receives controlled, persistent project context.
3. Avoid vendor lock-in; integrate existing systems rather than replace them.
4. Sensitive actions need human approval; important actions are traceable.
5. Modular, scalable, API-first architecture.
6. Distinguish verified facts from assumptions.

## Target users

Software agencies, implementation partners (CRM/ERP/accounting), IT support companies, AI automation
agencies, enterprise technology teams and independent developers. **First market:** Zoho
implementation partners (Zoho Desk, GitHub and generic remote MCP first).

## Problems → solutions

| Problem                           | Zion solution                                  |
| --------------------------------- | ---------------------------------------------- |
| Repeated MCP setup across AI apps | Central gateway, reusable connections          |
| Repeated project explanations     | Persistent project knowledge, scoped retrieval |
| Scattered credentials             | Encrypted credential vault                     |
| Slow debugging                    | Evidence-based investigations                  |
| Manual support responses          | AI drafts + human review                       |
| Poor progress visibility          | Automated reports                              |
| Lost knowledge when people leave  | Institutional knowledge, decision history      |
| Multiple AI providers             | Unified provider management                    |
| Cross-client data risk            | Tenant / client / project isolation            |
| Uncontrolled AI actions           | Policy and approval engine                     |

## Domain hierarchy

```
Organisation (tenant) — members, settings, subscription, shared templates
└─ Client
   └─ Project — lifecycle: Planning → Implementation → Internal testing → UAT → Live → Ongoing support
      ├─ Environments: Development / Testing / UAT / Production / Sandbox
      ├─ MCP connections, credentials, agents, conversations
      └─ Knowledge, tasks, tickets, workflows, reports
```

Organisation membership does **not** grant access to every client or project. Each environment has
separate credentials, endpoints, permissions, logs and policies. Production writes are disabled by
default and AI never self-approves.

## Roles (system roles; custom roles later)

| Permission          | Owner  | Admin  | Manager  | Developer | Support  | Viewer   |
| ------------------- | ------ | ------ | -------- | --------- | -------- | -------- |
| Billing             | Yes    | No     | No       | No        | No       | No       |
| Members             | Yes    | Yes    | No       | No        | No       | No       |
| Create clients      | Yes    | Yes    | Yes      | No        | No       | No       |
| Manage projects     | Yes    | Yes    | Yes      | Assigned  | No       | No       |
| Configure MCP       | Yes    | Yes    | Assigned | Assigned  | No       | No       |
| AI chat             | Yes    | Yes    | Yes      | Yes       | Yes      | No       |
| Investigate tickets | Yes    | Yes    | Yes      | Yes       | Yes      | No       |
| Propose fixes       | Yes    | Yes    | Yes      | Yes       | No       | No       |
| Approve actions     | Policy | Policy | Policy   | Policy    | No       | No       |
| Reports             | Yes    | Yes    | Assigned | Assigned  | Assigned | Assigned |
| Credentials         | Yes    | Yes    | No       | No        | No       | No       |

All entries remain subject to client/project/environment membership and action permissions.

## Modules

- **Auth & onboarding:** sign-up/in, verification, Google/Microsoft, reset, MFA, org
  create/join/switch, invitations. Onboarding: account → organisation → client → project → AI
  provider → MCP server → test → AI workspace (optional steps skippable).
- **MCP Manager (core differentiator):** register remote MCP servers (Streamable HTTP; bearer/API
  key/OAuth), discover tools, namespace them (`zoho_crm__get_record`), assign Zion-owned risk levels,
  activate only reviewed tools, expose authorised tools to internal AI and external clients through
  one policy-enforced gateway (`/mcp`, `/projects/{id}/mcp`).
- **AI infrastructure:** provider abstraction (OpenAI, Anthropic; Google later), BYOK, model
  catalogue, AI workspace with streaming, tool timeline, citations; context engine; project memory
  where AI proposes and humans approve durable facts.
- **Knowledge:** org/client/project collections; PDF, DOCX, Markdown, text; async ingestion →
  chunk → embed (pgvector) → access-filtered retrieval with citations; versioning and deletion.
- **Support & debugging:** manual tickets first, then Zoho Desk/GitHub/webhooks; evidence-based
  investigations separating confirmed findings from hypotheses; drafts never sent without approval;
  code changes only via branch → draft PR → human review.
- **Agents:** versioned configurations, immutable run snapshots, server-enforced limits (tool calls,
  time, tokens, cost), approval pauses.
- **Workflows:** project-operations DAG builder (not a general Zapier replacement); versioned,
  deduplicated, retried, dead-lettered.
- **Approvals:** bound to exact canonical arguments, tool version, actor, target and environment;
  atomic one-time consumption.
- **Reporting & cost:** metrics computed from the database (AI summarises, never invents); AI spend
  tracked per org/client/project/user/agent with budgets.
- **Commercial:** BYOK plans (Starter $29 / Professional $99 / Business $299 — hypotheses).

## Core MVP (Phases 0–4)

Register → create organisation → create client → create project → configure AI provider → connect
MCP → upload documentation → ask a project question → execute an authorised read → receive a
grounded response. Do not start visual workflows, autonomous agents or billing before the gateway,
policies and context are stable.

## Open decisions

Name "Zion" confirmed; trademark/domain unverified. Stack, pricing, UI accent, capacity and schedule
are proposals. Main technical uncertainties: MCP external-client compatibility, OAuth, provider
capabilities, investigation reliability and real-world load.
