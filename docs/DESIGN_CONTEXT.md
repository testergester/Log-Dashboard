# Edulog Design Context (DashFirebase)

Design-system reference for **DashFirebase**, derived from the Figma community file *Educational Dashboard (Community)* (`Dashboard Lightmode` and `Dashboard Darkmode`). Use this document when authoring new UI or extending existing components so every screen stays visually consistent.

- **Tokens:** `src/design-system/tokens.css`
- **Framework-agnostic CSS:** `src/design-system/components.css` (works in both classic HTML/JS pages and React pages)
- **React wrappers & icons:** `src/design-system/components.jsx`, `src/design-system/icons.jsx`, `src/design-system/index.js`
- **Interactive showcase:** `design-system.html` (`npm run dev` → `/design-system.html`)

---

## 1. Visual Philosophy

1. **Flat surfaces, colour-separated hierarchy.** Cards sit on a soft blue-tinted canvas (`#f0f7ff` in light, `#141414` in dark) with no borders and no drop shadows. Shadows (`--edu-shadow-md`, `--edu-shadow-lg`) are reserved exclusively for floating layers (dropdowns, toasts, modals).
2. **Generous, friendly radii.** Standard cards and list rows use `20px` (`--edu-radius-lg`); outer structural shells (sidebar, right rail, modals) use `30px` (`--edu-radius-xl`); search fields, chips, scrollbars, and switches use full pills (`999px`).
3. **One vibrant primary, four categorical accents.** Electric Blue (`#0077ff` light / `#1a85ff` dark) drives navigation selection, primary actions, charts, and active indicators. Four saturated accents (`blue`, `pink`, `green`, `orange`) code calendar events, upcoming activity cards, student avatars, and stat cards.
4. **Bold, compact typography.** `Open Sans` carries the entire UI with bold (`700`) titles and metadata, keeping dense educational schedules legible at a glance.

---

## 2. Colour System & Theming

Theme switching is controlled by `data-edu-theme="light"` (default) or `data-edu-theme="dark"` on `<html>` or `<EduRoot>`. Never hard-code hex values in component rules; always reference semantic `--edu-*` custom properties.

### Core Surfaces & Text (Extracted from Figma)

| Role | Token | Light | Dark | Usage |
| --- | --- | --- | --- | --- |
| Page canvas | `--edu-color-page` | `#f0f7ff` | `#141414` | Main background behind cards |
| Surface | `--edu-color-surface` | `#ffffff` | `#0d0d0d` | Cards, left sidebar, right rail, modals |
| Muted surface | `--edu-color-surface-muted` | `#f0f7ff` | `#141414` | Active nav row, profile chip, table header, segmented track |
| Track / divider | `--edu-color-track` | `#eeeeee` | `#1e1e1e` | Scrollbar tracks, progress tracks, row dividers |
| Border *(derived)* | `--edu-color-border` | `#e4ebf5` | `#262626` | Inputs, dropdown menus |
| Primary text | `--edu-color-text` | `#333333` | `#d0cece` | Headings, card titles, primary values |
| Secondary text | `--edu-color-text-secondary` | `#666666` | `#a8a6a6` | Calendar dates, message previews, timestamps |
| Muted text | `--edu-color-text-muted` | `#8a8a8a` | `#8a8a8a` | Inactive nav items, metadata, table headers |
| Primary accent | `--edu-color-primary` | `#0077ff` | `#1a85ff` | Active nav bar, hero banner, charts, primary buttons |

### Categorical Accents & Light-Mode Tints (Extracted from Figma)

| Accent | Solid Token | Hex | Light Tint Token | Light Tint | Dark Tint |
| --- | --- | --- | --- | --- | --- |
| Blue (Info / Excused) | `--edu-blue` | `#0077ff` / `#1a85ff` | `--edu-blue-tint` | `#f0f7ff` | `#141414` |
| Pink (Highlight / Guest) | `--edu-pink` | `#ff1d86` | `--edu-pink-tint` | `#fff0f7` | `#141414` |
| Green (Success / Present) | `--edu-green` | `#16d03b` | `--edu-green-tint` | `#f0fff3` | `#141414` |
| Orange (Warning / Late) | `--edu-orange` | `#ff7e3e` | `--edu-orange-tint` | `#fff5f0` | `#141414` |
| Red (Danger / Absent) | `--edu-red` | `#e55858` | `--edu-red-tint` | `#fff1f1` | `#2a1515` |

### Dark-Mode Specific Rules
- **Activity cards collapse to neutral:** In dark mode, pastel tints (`--edu-*-tint`) become `#141414` on the `#0d0d0d` right rail, while the circular date badge keeps its saturated accent colour.
- **Leaderboard podium text:** Gold (`#ffd700`), Silver (`#c0c0c0`), and Bronze (`#d9ab7d`) rank rows use white text in light mode (per Figma) and `#141414` dark text in dark mode (per Figma) for legibility.
- **Accessible text on soft tints:** Always use `--edu-color-{success,warning,danger,info}-text` (not the raw neon accent) for small text inside badges and alerts so contrast meets WCAG AA in both themes.

---

## 3. Typography

Fonts are self-hosted in `src/design-system/assets/fonts/` (`Open Sans` 400/600/700, `Poppins` 700) so the app works offline and without external font requests.

| Role | Token | Size | Weight | Tracking / Line Height |
| --- | --- | --- | --- | --- |
| Display / Hero | `--edu-text-2xl` | `35px` | `700` | `-0.03em` / `1.2` |
| KPI / Date Circle | `--edu-text-xl` | `25px` | `700` | normal / `1.2` |
| Section / Sidebar Nav | `--edu-text-lg` | `20px` | `700` | normal / `1.36` |
| Card Title / Body | `--edu-text-md` | `15px` | `700` / `400` | `0.02em` (body) / `1.36` (`1.757` hero) |
| Links / Controls / Table | `--edu-text-sm` | `13px` | `600` / `700` | normal |
| Helper / Badge *(derived)* | `--edu-text-xs` | `12px` | `600` / `700` | normal |
| Metadata / Chapter / Caps | `--edu-text-2xs` | `10px` | `700` | `0.04em` when uppercase |

- **Initials:** Circular avatars use `--edu-font-initials` (`Poppins`, bold, uppercase).
- **Tabular figures:** Numeric table cells (`.is-numeric`), calendar dates, and chart axes use `--edu-font-numeric` and `font-variant-numeric: tabular-nums`.

---

## 4. Layout, Spacing & Radii

- **Base grid:** `4px` increments (`--edu-space-1` = `4px` through `--edu-space-12` = `48px`).
- **Card padding:** `20px` (`--edu-space-5`). **Grid gap between cards:** `24px` (`--edu-space-6`). **Hero padding:** `34px 40px`.
- **Three-column shell (`AppShell`):**
  - Left sidebar: `270px` (`--edu-sidebar-width`), right corners `30px`, nav items `61px` tall with a `6px` left accent bar on the active item.
  - Main canvas: fluid `minmax(0, 1fr)`, `43px 22px 32px` padding.
  - Right rail: `382px` (`--edu-rail-width`), left corners `30px`.
  - Breakpoints: `<= 1200px` drops the right rail below main; `<= 820px` stacks all three regions; `<= 480px` collapses `SearchField` into a `50px` circular icon trigger that expands full-width across `TopBar` on click (`Escape`, close button, or outside click dismisses).
- **Control heights:** `--edu-control-sm` (`32px`), `--edu-control-md` (`42px`), `--edu-control-lg` (`50px` — search bar & profile chip).

---

## 5. Iconography

Two complementary icon sets live in `src/design-system/icons.jsx`:

1. **`<Icon name="..." />` (Figma exports):** Exact Iconly SVGs exported from the Figma file (`home`, `users`, `document`, `bookmark`, `chat`, `setting`, `logout`, `search`, `chevron`, `image`, `file`, `logo`). Rendered via CSS `mask-image` with `background-color: currentColor` so they automatically recolour in light/dark themes and hover/active states.
2. **`<SvgIcon name="..." />` (Derived stroke set):** Drawn on a `24x24` viewBox with `stroke-width: 1.6`, `stroke-linecap: round`, `stroke-linejoin: round` to match Iconly Light Outline (`bell`, `sun`, `moon`, `plus`, `minus`, `close`, `check`, `info`, `warning`, `danger`, `calendar`, `clock`, `location`, `edit`, `trash`, `archive`, `download`, `upload`, `filter`, `more`, `star`, `chart`, `user`, `attendance`, `arrowLeft`, `arrowRight`, `chevronDown`, `chevronRight`, `chevronLeft`, `sparkle`, `book`).

When adding a new icon, follow the `24x24` grid, `1.6px` stroke, and rounded corners (`rx="2"` to `3.5"`).

---

## 6. Component Inventory

### Extracted Directly from Figma
- **Shell & Chrome:** `AppShell`, `Sidebar`, `NavItem`, `Logo`, `Rail`, `TopBar`, `SearchField`, `ThemeToggle`, `IconButton`, `ProfileChip`
- **Data Display:** `Hero`, `Card`, `AreaChart`, `ProgressRing`, `ProgressItem`, `RankRow`, `MessageItem`, `Chip`, `Calendar`, `ActivityCard`, `Avatar`, `CountBadge`, `ScrollArea`, `FilterSelect`, `LinkButton`

### Derived for DashFirebase Workflows (Non-Existing in Figma)
- **Actions:** `Button` (`primary`, `secondary`, `outline`, `ghost`, `success`, `danger-soft`, `danger`; `sm`/`md`/`lg`; `pill`, `block`, `loading`)
- **Forms:** `Field` (auto-wired `id`, `aria-describedby`, `aria-invalid`, counter), `Input` (optional leading icon), `Textarea`, `Select`, `Checkbox` (supports `indeterminate`), `Radio`, `Switch`
- **Teaching Controls:**
  - `SegmentedControl` & `AttendanceToggle` — maps Present (`green`), Late (`orange`), Absent (`red`), Excused (`blue`) to the dashboard's categorical accents.
  - `Stepper` — compact pill stepper for participation points (`-1`, `0`, `+1`), automatically disabled when a student is Absent or Excused.
  - `Rating` — 1–5 star lesson rating using `--edu-gold` (`#ffd700`).
  - `LessonStatusBadge` — maps `Done`, `Late`, `Skipped`, `Cancelled` to semantic status badges.
- **Navigation:** `Tabs` (underline & pill variants, arrow-key roving focus), `Breadcrumbs`, `Pagination` (circular active buttons matching Calendar), `Menu` (dropdown with keyboard Escape & outside-click close)
- **Data Display:** `Table` (sticky muted header, tabular numerics, hover & selected row states), `WeekCalendar` (time-grid weekly schedule with circular date headers, categorical accent event blocks with soft colored accent shadows instead of left stripes, logged status dot, and current-time indicator), `StatCard` (KPI tile using the `50px` circular accent badge from `ActivityCard`), `LinearProgress`, `Badge`, `Divider`
- **Feedback:** `Alert`, `ToastProvider` / `useToast`, `Modal` (built on native `<dialog>` with backdrop blur and focus trapping), `Tooltip` (CSS-only `data-edu-tooltip`), `EmptyState`, `Skeleton`, `Spinner`

---

## 7. Authoring Rules for Future Components

Follow this checklist whenever adding a new component to `src/design-system/`:

1. **Scope & naming:** Prefix every CSS class with `.edu-` (BEM modifiers `.edu-foo--bar`, elements `.edu-foo__baz`, states `.is-active` or `[aria-*]`). Never style bare HTML elements outside `.edu`.
2. **Framework-agnostic first:** Write all visuals in `components.css` using semantic `--edu-*` tokens so classic HTML pages (`index.html`, `analysis.html`) can adopt a component by applying classes, and keep `components.jsx` a thin React wrapper.
3. **Zero hardcoded colours:** Every colour, radius, spacing step, font size, and transition duration must reference a token in `tokens.css`.
4. **Test both themes & avoid left-side accent stripes:** Verify contrast and surface separation under both `[data-edu-theme="light"]` and `[data-edu-theme="dark"]`. Remember that light-mode tinted backgrounds collapse to `#141414` in dark mode. Do not use hard left-side colored border stripes on cards, alerts, or nav items; use soft colored shadows (`color-mix(in srgb, <accent> …, transparent)`) in the component's assigned accent color instead.
5. **Accessibility by default:**
   - Visible focus ring (`3px solid var(--edu-color-focus)` via `:focus-visible`).
   - Native semantics (`<button>`, `<dialog>`, `role="tablist"`, `role="radiogroup"`, `aria-current`, `aria-live`).
   - Respect `prefers-reduced-motion` (tokens zero out `--edu-duration*` automatically).
6. **Document in the showcase:** Add a live interactive example of any new component to `src/design-system/showcase.jsx` so it can be visually inspected in light and dark mode.
