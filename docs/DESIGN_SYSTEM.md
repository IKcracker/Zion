# Design system

Zion should look like a premium, enterprise-grade platform for technology teams. The target
blend is roughly 70% Linear (density, quiet chrome, keyboard first), 15% Vercel (bordered panels,
metric strips, monochrome surfaces) and 15% Claude (a calm conversation column and a soft
composer). Zion keeps its own identity: an indigo Z mark, indigo used sparingly as the accent,
and zinc neutrals.

Avoid generic admin templates, big gradients, oversized cards, nested rounded boxes and
decoration with no purpose. Prefer compact tables and bordered panels to grids of cards.

Related documents: [UI_UX_SPECIFICATION.md](UI_UX_SPECIFICATION.md) (shell and screens),
[COMPONENT_LIBRARY.md](COMPONENT_LIBRARY.md) (components), [SCREEN_INVENTORY.md](SCREEN_INVENTORY.md)
(every route) and [USER_FLOWS.md](USER_FLOWS.md) (journeys).

## Tokens

Tokens are defined once in `packages/ui/src/styles/globals.css`, and `@theme` exposes them as
Tailwind v4 colours. Components use semantic names only, never raw hex values.

| Token              | Light     | Dark      | Use                                                     |
| ------------------ | --------- | --------- | ------------------------------------------------------- |
| `background`       | `#FAFAFA` | `#09090B` | Page background                                         |
| `sidebar`          | `#F7F7F8` | `#0F0F11` | Sidebar, AI rails, context panels                       |
| `surface`          | `#FFFFFF` | `#18181B` | Panels, cards, inputs                                   |
| `surface-raised`   | `#FFFFFF` | `#202024` | Menus, tooltips, popovers                               |
| `muted`            | `#F4F4F5` | `#232327` | Hover and selected rows, chips, user chat bubbles       |
| `foreground`       | `#18181B` | `#FAFAFA` | Primary text                                            |
| `muted-foreground` | `#52525B` | `#A1A1AA` | Secondary text (meets AA on every surface)              |
| `faint`            | `#71717A` | `#71717A` | Muted text: icons, dots and large text only (see below) |
| `border`           | `#E4E4E7` | `#27272A` | Dividers, panel outlines                                |
| `border-strong`    | `#D4D4D8` | `#3F3F46` | Hover outlines, focused composer                        |
| `primary`          | `#4F46E5` | `#818CF8` | Accent as text, icons and tints                         |
| `brand`            | `#4F46E5` | `#5B5BD6` | Solid accent fill that carries white text               |
| `ring`             | `#6366F1` | `#818CF8` | Focus rings                                             |
| `success`          | `#15803D` | `#34D399` | Success text and dots                                   |
| `warning`          | `#B45309` | `#FBBF24` | Warning text and dots                                   |
| `destructive`      | `#B91C1C` | `#F87171` | Errors, destructive actions                             |

**Accessible variants.** The brief's light accent (`#6366F1`), success (`#16A34A`), warning
(`#D97706`) and error (`#DC2626`) colours measure under 4.5:1 as small text on white. The text
tokens therefore use the next darker step. `#6366F1` stays as the focus ring and in tints. In
dark mode no single indigo reaches 4.5:1 both as text on the page and behind white text, so
`primary` (`#818CF8`) and `brand` (`#5B5BD6`) are separate tokens. `faint` (`#71717A`) falls
below 4.5:1 on dark surfaces, so it never carries body text. `scripts/a11y/audit.mjs` checks
every page in both schemes.

Dark mode follows the OS. Adding `dark` to `<html>` forces dark and `light` forces light. The
`dark:` variant targets `.dark`.

## Typography

- **Fonts:** Geist Sans for the interface and Geist Mono for code, IDs and keys, both loaded
  with `next/font`.
- **App scale:**
  - Page title `text-xl` semibold.
  - Panel title `text-sm` medium.
  - Body and table text `text-[13px]` to `text-sm`.
  - Meta text `text-xs`.
  - The largest heading in the app is the `text-2xl` metric value.
- **Marketing scale:** hero `text-4xl` to `text-7xl` and section headings `text-3xl` to
  `text-4xl`. Only the marketing site uses large type.
- **Numbers:** `tabular-nums` on every metric, count, price, token total and duration.
- **Wrapping:** headings use `text-wrap: balance`, paragraphs `pretty`.

## Spacing, radius, elevation

- **Density:**
  - Navigation rows 30px.
  - Table rows about 40px (`py-2.5`).
  - Panel title rows 44px.
  - Header 48px.
  - Page padding 24–32px.
- **Radius:**
  - `rounded-md` for controls and rows.
  - `rounded-lg` for panels, cards and menus.
  - `rounded-2xl` for the chat composer and chat bubbles only.
- **Elevation:** borders separate things; shadows are reserved for floating layers.
  - `shadow-card` is almost invisible and sits under inputs and buttons.
  - `shadow-elevated` is for menus and the composer.
  - `shadow-float` is for dialogs.
- **Motion:** 150–200 ms colour and opacity transitions, and a 200 ms sidebar width transition.
  `prefers-reduced-motion` turns all of it off.

## Patterns

- **Panel** (`components/panel.tsx`): a bordered section with a slim title row, an optional
  description and a "View all" link. Rows or a table go inside, separated by `divide-y`. Use it
  on overview pages in place of separate cards.
- **Metric strip:** the key figures in one bordered strip with 1px dividers. Each figure is a
  link with an icon, label, value, note and an optional budget meter. A source that is not
  available hides its figure; it never shows a made-up zero.
- **Status chip** (`StatusBadge`): a neutral chip with a coloured dot. The label carries the
  meaning; errors also turn the chip red. Production environments always show a red
  "Production" chip.
- **View tabs** (`ViewTabs`): a segmented control of link tabs, so a view is a shareable URL.
- **Tables:** a quiet header band (`bg-muted/40`), 13px rows and a hover tint. The first column
  links to the record. Columns of lesser importance are hidden on small screens.
- **Empty states:** one sentence plus the next action, inside the panel or page where the data
  would have been.

## Rules

- Every data view has loading, empty, error, permission-denied, success and responsive states.
- No fake buttons, non-functional forms or hardcoded production metrics. Synthetic data appears
  only in fixtures, tests and the marketing illustration, which is labelled as example data.
- Colour is never the only signal; pair it with text or an icon.
- Uncached data renders inside `<Suspense>` with a skeleton shaped like the final layout. With
  Cache Components on, a client component that reads the URL (`useParams`, `usePathname`) also
  needs its own `<Suspense>` boundary.
- Touch targets are at least 44px on coarse pointers (a global rule in `globals.css`).
- Every icon-only control has an accessible name. When a control shows text, that text is part
  of its name (WCAG 2.5.3); don't override it with an unrelated `aria-label`.
