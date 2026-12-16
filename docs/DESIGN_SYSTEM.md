# Design system

Direction: a premium enterprise developer platform, in the spirit of Linear, GitHub, Vercel and
Stripe. Desktop-first responsive shell, compact searchable tables, clear inline validation, Lucide
icons, simple charts, minimal purposeful motion, subtle borders and shadows, light and dark modes.

## Tokens (working brand choices, subject to review)

Defined once in `packages/ui/src/styles/globals.css` and exposed as Tailwind v4 colours through `@theme`.

| Token              | Light     | Dark      | Tailwind class               |
| ------------------ | --------- | --------- | ---------------------------- |
| `primary`          | `#6366F1` | `#818CF8` | `bg-primary`, `text-primary` |
| `background`       | `#F8FAFC` | `#09090B` | `bg-background`              |
| `surface`          | `#FFFFFF` | `#111113` | `bg-surface`                 |
| `foreground`       | `#0F172A` | `#FAFAFA` | `text-foreground`            |
| `muted`            | `#F1F5F9` | `#1C1C1F` | `bg-muted`                   |
| `muted-foreground` | `#64748B` | `#A1A1AA` | `text-muted-foreground`      |
| `border`           | `#E2E8F0` | `#27272A` | `border-border`              |
| `success`          | `#16A34A` | `#22C55E` | `text-success`               |
| `warning`          | `#D97706` | `#F59E0B` | `text-warning`               |
| `destructive`      | `#DC2626` | `#EF4444` | `text-destructive`           |

Dark mode follows the OS preference. Adding the `dark` class to `<html>` forces dark and `light`
forces light. The `dark:` variant targets the `.dark` class. Fonts are Geist Sans and Geist Mono,
loaded with `next/font`.

## Components (`@zion/ui`)

Import from `@zion/ui/components/<name>`, using shadcn/ui conventions (`cn`, `cva`, `data-slot`,
Radix `Slot` for `asChild`). `packages/ui/components.json` lets the shadcn CLI add components here.

| Component     | Status  | Notes                                                                                                       |
| ------------- | ------- | ----------------------------------------------------------------------------------------------------------- |
| `Button`      | Phase 0 | Variants: default, destructive, outline, secondary, ghost, link. Sizes: sm, default, lg, icon               |
| `Card` family | Phase 0 | `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`. `min-w-0`, so it never widens its grid |
| `StatusBadge` | Phase 0 | Tones: success, warning, error, neutral, info. Always pass a text label                                     |

Planned (blueprint §61): AppShell, Organisation/Project/Environment switchers, SidebarNavigation,
TopNavigation, PageHeader, Breadcrumbs, DataTable, FilterBar, SearchCommand, EmptyState, ErrorState,
LoadingSkeleton, PermissionDenied, MetricCard, ActivityTimeline, ConnectionHealthCard, MCPToolTable,
ToolPermissionEditor, CredentialInput, AIChatPanel, AIMessage, ToolExecutionCard, CodeDiffViewer,
ApprovalRequestCard, DocumentUploader, AgentConfigurationForm, WorkflowCanvas, ExecutionTimeline,
UsageMeter, ConfirmationDialog, AuditLogViewer.

## Rules

- Every data view has loading, empty, error, permission-denied, success and responsive states.
- No fake buttons, non-functional forms or hardcoded production metrics. Synthetic data only in
  fixtures and tests.
- Colour is never the only signal; pair it with text or an icon.
- Uncached data renders inside `<Suspense>` with a skeleton that matches the final layout (Cache
  Components).

## Workspace shell (Phase 8 final check)

- **Navigation** (`apps/web/components/workspace-nav.tsx`) is grouped: Dashboard, then Delivery,
  AI, Oversight and Organisation. The sidebar is sticky and scrolls on its own.
- **Badges** show approvals waiting for a decision and unread notifications. The counts come from
  `GET /organisations/:orgId/attention` and cover only what the signed-in person can see. A badge
  always carries a screen-reader hint ("waiting for a decision", "unread").
- **Small screens** get a Menu button that opens the same navigation as a modal sheet
  (`mobile-menu.tsx`, a native `<dialog>`: focus trap, Escape, backdrop). It replaces the
  sideways-scrolling strip of eighteen links.
- **Dashboard** leads with what is waiting: approvals, open tickets, running investigations and
  unread notifications. A card is outlined in the warning colour only when its number is above
  zero and someone needs to act.
- **Wording:** a project whose health was never set says "Health not set", not "Unknown".
