/**
 * Privacy policy and terms of service (ZION-109). DRAFTS: they describe how the product actually
 * handles data, but the operating entity, contact details and governing law must be confirmed and
 * the text reviewed by a lawyer before launch (D-066 launch gate).
 */
export const LEGAL_REVIEW_NOTICE =
  "Draft for legal review. This text describes how Zion handles data today but is not yet in force; the operating company, contact details and governing law will be confirmed before launch.";

export const LEGAL_UPDATED = "16 December 2026";

export const PRIVACY_POLICY = `
## Who this policy covers

This policy explains how Zion ("we") handles personal information when you visit the website,
create an account or use the Zion platform. It is written to meet the Protection of Personal
Information Act (POPIA) in South Africa and the EU and UK General Data Protection Regulation (GDPR).

Zion is used by organisations to manage their client projects. For the content an organisation
puts into Zion — client and project records, tickets, documents, conversations — **the
organisation is the responsible party (controller)** and we process it on its behalf as an
**operator (processor)**. For account, billing and website information, we are the responsible
party.

## What we collect

- **Account information:** your name, email address and password (stored only as a hash by our
  authentication service).
- **Organisation content:** whatever members enter or connect: clients, projects, tickets,
  documents, AI conversations, tool results, reports and comments.
- **Usage and security records:** sign-ins, actions recorded in the organisation's audit log, AI
  usage figures (tokens and estimated cost) and service logs with secrets redacted.
- **Billing information:** the plan, subscription status and the payment provider's customer and
  subscription references. Card details go directly to the payment provider; we never receive them.
- **Feedback** you choose to send us.

We do not use advertising or analytics cookies. The website and app set only the cookies needed
to keep you signed in.

## How we use it

To provide and secure the service, authenticate you, enforce the access your organisation grants,
bill the organisation, send service notices, answer feedback and meet legal obligations. We do not
sell personal information and we do not use organisation content to train AI models.

## AI providers you connect

Organisations connect their own OpenAI or Anthropic accounts. When a member uses the AI workspace,
an agent or an investigation, the relevant content is sent to the provider the organisation chose,
under that organisation's agreement with the provider. Zion sends only the context needed for the
request, within the member's access.

## Who we share it with

- Infrastructure providers that host the database, files and services for us.
- The payment provider that processes subscriptions.
- AI providers and MCP servers that **your organisation** configures, when its members use them.
- Authorities, where the law requires it.

Each service provider is bound to process the information only on our instructions and to keep it
secure. Where information leaves South Africa or the European Economic Area, we rely on adequacy
decisions, contractual safeguards or another basis the law allows.

## How long we keep it

- Organisation content: while the organisation exists. An owner can export it at any time and
  schedule its deletion; it is deleted 30 days after the request.
- Audit records follow the organisation's retention setting and are removed 90 days after an
  organisation is deleted. Notifications are kept for at most 180 days.
- Data exports are deleted after 7 days.
- Your account: until you delete it. Records you created in an organisation stay with that
  organisation without your name.

## Security

Isolation between organisations is enforced in the database. Credentials and API keys are
encrypted, access is role-based, sensitive actions need human approval and important changes are
recorded in an append-only log.

## Your rights

You may ask to access, correct or delete your personal information, object to or restrict its
processing, and receive it in a portable format. You can export your account data and delete your
account yourself from **Account** settings. For content held by an organisation, contact that
organisation first; we will assist it.

You may complain to the Information Regulator (South Africa) or your local data protection
authority in the EU or UK.

## Changes

We will post changes here and, for material changes, tell account holders by email or in the app
before they take effect.
`;

export const TERMS = `
## The agreement

These terms govern the use of Zion by an organisation and its members. The person who creates an
organisation accepts them on its behalf and confirms they may do so.

## Accounts and access

Keep sign-in details secure and tell us about unauthorised use. Owners and admins decide who joins
the organisation and with which role, and are responsible for the access they grant.

## Trials, plans and payment

New organisations receive a 14-day trial. Paid plans renew monthly through our payment provider
until cancelled; prices exclude applicable taxes. If a payment fails, the plan keeps working for a
7-day grace period. Cancellation takes effect at the end of the paid period; fees already paid are
not refunded except where the law requires it. Enterprise agreements take precedence over these
terms where they differ.

When a plan is inactive, the organisation's data stays readable and exportable, but creating work,
AI requests and automation are paused.

## Your content and connected services

The organisation keeps all rights in its content and grants us the rights needed to host and
process it to provide the service. The organisation is responsible for having the right to put
client information into Zion, and for its accounts with AI providers, MCP servers and other
connected services, including their costs and terms.

## AI output

AI output can be wrong or incomplete. Zion labels hypotheses and requires human approval for
sensitive actions, but members remain responsible for reviewing output before relying on it or
sending it to anyone.

## Acceptable use

Do not use Zion to break the law, infringe others' rights, access systems without authorisation,
attack or overload the service or others, circumvent limits or security controls, or process
information you have no right to process. We may suspend access that puts the service or others at
risk, and will tell the organisation why unless the law prevents it.

## Availability and changes

We work to keep Zion available and secure but do not guarantee uninterrupted service during the
private beta. We may change features; we will give notice of changes that materially reduce the
service.

## Ending

An owner can cancel the plan, export the data and schedule the organisation's deletion at any
time. We may end the agreement for a serious breach that is not remedied after notice.

## Liability

To the extent the law allows, the service is provided "as is", and our total liability is limited
to the fees the organisation paid in the twelve months before the claim. Neither party is liable
for indirect or consequential loss. Nothing limits liability that cannot be limited by law.

## Governing law

The governing law and courts will be stated here before launch.
`;
