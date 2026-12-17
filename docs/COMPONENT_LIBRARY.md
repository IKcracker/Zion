# Component library

Reusable components, where they live and how to use them. Tokens and visual rules are in
[DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).

- **Primitives** live in `packages/ui` (`@zion/ui/components/<name>`). They are shadcn/ui-style:
  `cn`, `cva`, `data-slot`, Radix (`radix-ui`) for anything interactive. The shadcn CLI can add
  more (`packages/ui/components.json`).
- **Product components** live in `apps/web/components`. They know about Zion's data and routes.

Check here before adding a component. Extend an existing one rather than copying it.

## Primitives (`packages/ui`)

| Component                                                           | Notes                                                                                                                                                               |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Button`                                                            | Variants: default (brand fill), destructive, outline, secondary, ghost, link. Sizes: sm, default, lg, icon. `asChild` for links.                                    |
| `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardContent` | `rounded-lg`, bordered. For forms and single records; overviews use `Panel`.                                                                                        |
| `Input`, `Textarea`, `Select`, `Checkbox`, `Label`, `Field`         | `Field` pairs a label, hint and error. Focus ring `ring/20`; `aria-invalid` turns the field red.                                                                    |
| `DropdownMenu` family                                               | Radix menu: arrow keys, typeahead, focus return. `DropdownMenuItem variant="destructive"`. Put links inside with `asChild`.                                         |
| `Popover`, `PopoverTrigger`, `PopoverContent`, `PopoverClose`       | Radix popover: focus trap, Esc, outside click, focus return. Used for the project switcher's search list.                                                           |
| `Tooltip`, `TooltipTrigger`, `TooltipContent`, `TooltipProvider`    | Radix tooltip. The shell provides `TooltipProvider`. Only for supplementary text, never as the only label.                                                          |
| `Sheet`, `SheetTrigger`, `SheetContent`, `SheetClose`               | Radix dialog that slides in from the left. Unlike a native modal `<dialog>`, Radix menus opened inside it still work. `title` is required (read by screen readers). |
| `Kbd`                                                               | A key, as in "Ctrl K".                                                                                                                                              |
| `StatusBadge`                                                       | A neutral chip with a coloured dot. Tones: success, warning, error, neutral, info. Always pass a text label.                                                        |
| `EmptyState`, `Skeleton`, `Alert`                                   | `EmptyState` takes an optional icon, title, description and action. `Alert` tones: error (default), info, success.                                                  |
| `scrollRegion(label)` (`lib/utils`)                                 | Spread onto a horizontally scrolling container: it gets a name and keyboard focus.                                                                                  |

## Shell (`apps/web/components`)

| Component                                                                                                        | File                    | Notes                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `SidebarProvider`, `Sidebar`, `SidebarToggle`, `SidebarSearch`, `SidebarFooter`, `SidebarExpanded`, `useSidebar` | `sidebar.tsx`           | Collapsed state saved per browser; Ctrl/⌘ B. `SidebarExpanded` forces the full layout (mobile sheet).                                  |
| `WorkspaceNav`, `WorkspaceBreadcrumbs`, `WORKSPACE_SECTIONS`, `locate`                                           | `workspace-nav.tsx`     | The single list of destinations (sidebar, breadcrumb and command palette all read it). The longest matching path wins.                 |
| `OrgSwitcher`, `OrgMark`                                                                                         | `org-switcher.tsx`      | Radix menu of organisations; `OrgMark` is the initial on a brand square.                                                               |
| `CommandMenu`, `CommandMenuTrigger`                                                                              | `command-menu.tsx`      | One palette per page; any trigger opens it through a window event. Combobox and listbox pattern.                                       |
| `HeaderIndicators`                                                                                               | `header-indicators.tsx` | Approvals waiting (only when above zero) and the notifications bell with its unread count.                                             |
| `UserMenu`, `UserMenuDropdown`                                                                                   | `user-menu*.tsx`        | Server part reads the profile; client part is the menu. Sign out submits a form kept outside the menu.                                 |
| `ScopeSwitcher`, `ClearScopeButton`                                                                              | `scope-switcher.tsx`    | Header project (searchable popover, combobox pattern) and environment (menu). Writes the scope cookie and re-renders the page (D-075). |
| `MobileMenu`                                                                                                     | `mobile-menu.tsx`       | The navigation in a `Sheet` below 768px; following a link closes it.                                                                   |
| `AppFrame`                                                                                                       | `app-frame.tsx`         | The frame for pages outside a workspace (account, workspaces).                                                                         |
| `Logo`, `LogoMark`                                                                                               | `logo.tsx`              | The Z mark on a brand square and the word "Zion" (`translate="no"`).                                                                   |

## Page building blocks

| Component                          | File                               | Notes                                                                                                          |
| ---------------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `PageHeader`                       | `page.tsx`                         | Title, description and actions.                                                                                |
| `ViewTabs`                         | `page.tsx`                         | Segmented link tabs, with optional counts.                                                                     |
| `Disclosure`                       | `page.tsx`                         | "＋ New …" collapsible for secondary create forms.                                                             |
| `PermissionDenied`, `ListSkeleton` | `page.tsx`                         | Standard states.                                                                                               |
| `Panel`, `PanelLink`, `PanelEmpty` | `panel.tsx`                        | Bordered section with a title row; the main overview pattern.                                                  |
| `ActionForm`                       | `action-form.tsx`                  | Server-action form: pending spinner, field errors bound to inputs, focus on the first error, `confirm` dialog. |
| `PasswordInput`                    | `password-input.tsx`               | Show and hide toggle with `aria-pressed`.                                                                      |
| `ScopeNotice`                      | `scope-notice.tsx`                 | "Showing n of m … in Project · Environment" with "Show all projects", above a list that follows the scope.     |
| `TabNav`, `StatStrip`              | `page.tsx`                         | Underlined link tabs (`?tab=`, counts, alert dot); a row of summary figures with an optional tone.             |
| `PanelSection`, `PanelRow`         | `side-panel.tsx`                   | Collapsible right-panel section (native `<details>`) and a label/value row. Used by the AI and ticket panels.  |
| `Markdown`, `DocMarkdown`          | `markdown.tsx`, `doc-markdown.tsx` | Safe Markdown rendering for AI replies and docs. Tables and code scroll with `scrollRegion`.                   |

## Feature components

| Area         | Components                                                                                                                                                                                                              | Notes                                                                                        |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| AI Workspace | `AiWorkspaceFrame`, `ConversationRail` (`ai-workspace.tsx`), `ConversationContext` (`ai-context.tsx`), `Chat` (`chat.tsx`)                                                                                              | Three panels. The context panel shows only the conversation's own history.                   |
| Support      | `TicketInbox` (`ticket-inbox.tsx`), `TicketComposer` (`ticket-composer.tsx`), `TicketInvestigationPanel` (`ticket-investigation.tsx`), `TicketStatusIcon`, `PriorityIcon`, `Avatar` (`ticket-icons.tsx`), `support.tsx` | Three-panel desk. The investigation panel separates verified findings from suspected causes. |
| MCP          | `McpConnectionWizard` (`mcp-wizard.tsx`), `mcp-forms.tsx`, `environment-card.tsx`                                                                                                                                       | Four-step wizard; credential (write-only) and policy forms.                                  |
| Knowledge    | `knowledge-forms.tsx`                                                                                                                                                                                                   | Upload and collection forms.                                                                 |
| Automation   | `automation.tsx`, `workflow-editor.tsx`, `workflow-approval.tsx`, `trigger-fields.tsx`                                                                                                                                  | Agents, workflow steps, approvals, triggers.                                                 |
| Billing      | `billing.tsx`, `exports.tsx`                                                                                                                                                                                            | Plan notices, plan cards, data exports.                                                      |
| Usage        | `daily-spend-chart.tsx`                                                                                                                                                                                                 | Simple bar chart (dataviz rules: one hue, labelled axis, table fallback).                    |
| Marketing    | `marketing.tsx` (`Eyebrow`, `SectionHeader`, `PageHero`), `hero-preview.tsx`, `nav-link.tsx`                                                                                                                            | Marketing site only. The hero preview is labelled as an illustration with example data.      |

## Planned

From the brief, added when their screens are built:

- **Code and workflows:** `CodeDiffViewer` (Monaco, side-by-side and unified), `WorkflowCanvas`
  (React Flow).
- **Data views:** `DataTable` (TanStack Table: sort, filter, column visibility, pagination),
  `ChartPanel` (Recharts).
