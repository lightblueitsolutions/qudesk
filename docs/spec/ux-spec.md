# QuDesk: UX and visual specification

This file decides how every QuDesk screen looks, moves and behaves. The context files decide **what** QuDesk does (features, rules, data, permissions). This file decides **how it is presented**. Together they leave the builder no visual or interaction decision to make.

A clickable reference prototype exists: the "QuDesk Prototype" page in the project files (`prototype/index.html`). Where this file and the prototype differ, **this file wins**. The prototype uses made-up sample data for the demo tenant.

> **Changed on 2 January 2027 (D-0490, D-0491).** The owner froze a new prototype, and the screens follow its look. For colours, letters, sizes, the left menu, the top bar, the arrangement of each page, the TV's letters and tables on a phone, D-0490 and D-0491 win over sections 1 to 6 and 10 of this file; the values themselves are in `app/styles/ds/tokens.css` and `app/styles/`. Behaviour, copy, keyboard, live data, forms, accessibility and routes stay as written here.

---

## 0. How to use this file

### 0.1 Scope

- Every pixel, colour, font, spacing, component, state, motion, layout, piece of interface copy style and keyboard behaviour is defined here.
- Features, flows, permissions, settings, validations and data come only from `context/01` to `context/10`. This file never adds a feature, a setting or a field. Where a screen below lists content, that content is taken from the context files; if a context file is later changed, the screen follows it using the patterns in this file.

### 0.2 Precedence

1. `context/07-platform-standards.md` wins on security, privacy, data and engineering.
2. **This file wins on every visual, layout and interaction question**, including where `07` section 3.4 (app shell) and 3.5 (clock) describe placement or defaults. The specific overrides are:
   - The user's photo, first name and employee ID sit at the **bottom of the left menu**, not in the top bar (`07` 3.4 placed the name and employee ID in the top bar).
   - The clock shows **the date as well as the time** by default (`07` 3.5 and `05` section 2 list "no date" as the default). The registry default for "Clock: date" becomes **shown**. All other clock options stay tenant settings exactly as `05` lists them.
   - Sign out is an icon button in the profile row at the bottom of the left menu. It stays always visible, posts a server action and asks for no confirmation, exactly as `07` requires.
   - The top-left of the app shows the **QuDesk logo**, not the tenant's logo (`07` 3.4 says "the logo"; the owner decided it is QuDesk's). The tenant's uploaded logo is still used on everything visitors see: the TV, prints and booking-link pages.
   - Each staff member can switch between light and dark themes (`07` section 1 says dark follows the device; that stays the starting choice). This adds one per-user preference, recorded in `05` section 2.
   - Users who can see more than one location get an **All {location_plural}** screen as their home page, comparing locations (section 10.0). It is added to the screens list in `04` section 4.
3. Then the rest of the context files, as `instructions.md` orders them.

Record each override above as a decision-log row in phase 0 ("UX spec overrides 07 3.4 placement and 3.5 date default").

### 0.3 Rule words

- **Must** means build exactly this.
- **Never** means it is forbidden.
- Numbers are exact. "16 px" means 16 px, not "about 16".
- Where a value is given as a token (`--space-3`), use the token, never the raw number, in code.

### 0.4 What the builder still decides

Only these, each logged in the decision log:

- internal component file names and folder structure (a suggested layout is in section 14);
- the exact SVG of an icon if Lucide lacks one named here (use the closest Lucide icon and log it);
- sample copy for an error that no section here covers, following section 11.

Nothing else. If a screen state is not described, compose it only from the components and patterns in sections 5 to 9 and log what you did.

---

## 1. Design principles

These decide any gap, in this order.

1. **The counter comes first.** A front-desk employee on about ₹20,000 a month must be able to use every counter screen from a one-page SOP. One big action per screen, centred in its panel. The dangerous action is never the big button.
2. **Dense, aligned, no dead space.** Every page fills the viewport height. Panels share edges and run to the same bottom line. Gaps are small and identical everywhere (12 px between panels, 16 px around the page). No decorative padding, no empty hero areas, no illustrations.
3. **Corporate, not decorative.** Flat surfaces, 1 px hairlines, 4 px corners, one navy primary colour, grey neutrals. No gradients, no glow, no glassmorphism, no emoji, no illustrations, no purple, no oversized rounded cards, no drop shadows on resting surfaces.
4. **Numbers are the interface.** Tokens, times, counts and durations use the monospaced face with tabular figures, so columns align and ticking clocks never shift.
5. **Live means calm.** Data updates in place without layout jumps. A changed row flashes once. Nothing slides, bounces or pulses.
6. **The owner is remote.** Every monitoring screen reads correctly on a phone in one hand.
7. **Colour carries meaning only.** Colour is used for state (fill bands, status, alerts) and the primary action. Never for decoration.
8. **Same pattern everywhere.** The same thing looks and behaves the same on every screen and at every branch.

---

## 2. Foundations (design tokens)

All tokens are CSS custom properties on `:root`, exposed to Tailwind through `theme.extend` (section 14). Components use tokens only. A CI lint (stylelint plus a grep) fails on raw hex colours, raw `px` font sizes or raw spacing values in `components/` and `app/`, outside the token file.

### 2.1 Colour: neutrals and surfaces (light theme)

| Token | Hex | Use |
| --- | --- | --- |
| `--canvas` | `#F4F5F7` | App background behind panels |
| `--surface` | `#FFFFFF` | Panels, sidebar, top bar, dialogs, inputs |
| `--sunk` | `#F8F9FA` | Table header row, hover rows, input add-ons, footer strip of dialogs, inactive chips |
| `--hover-row` | `#FAFBFC` | Table row hover |
| `--ink` | `#0E1726` | Primary text, headings, figures |
| `--ink-2` | `#3B4757` | Secondary text, body in lists, nav item text |
| `--ink-3` | `#667085` | Labels, meta text, table header text, captions |
| `--ink-4` | `#98A2B3` | Disabled text, placeholders, tertiary meta, group labels |
| `--line` | `#E4E7EC` | All hairlines: panel borders, row dividers, separators |
| `--line-2` | `#D0D5DD` | Input borders, secondary button borders, stronger dividers |
| `--scrim` | `rgba(14,23,38,.42)` | Behind dialogs and the phone drawer |

### 2.2 Colour: primary (product default theme colour)

| Token | Hex | Use |
| --- | --- | --- |
| `--primary` | `#1D3A5F` | Primary buttons, big action, active nav marker, selected tab underline, focus ring, links, primary chart series |
| `--primary-hover` | `#16304F` | Hover and pressed of primary |
| `--primary-subtle` | `#EAF0F6` | Selected row, active nav background, selected option, info banner |
| `--primary-border` | `#D3DFEC` | Border of info banner and of selected-state count pills |
| `--on-primary` | `#FFFFFF` | Text and icons on primary |

**Tenant theme colour.** `05` section 2 lets an organisation set a theme colour. When set:

- It replaces `--primary` only. `--primary-hover` is computed as the same hue with lightness reduced by 6 points (OKLCH). `--primary-subtle` is `color-mix(in oklch, var(--primary) 9%, white)`. `--primary-border` is `color-mix(in oklch, var(--primary) 20%, white)`.
- The settings form must refuse a colour whose contrast with white is below 4.5:1 and show: "This colour is too light for white text. Pick a darker shade." The server refuses it too.
- The theme colour never changes neutrals, status colours, fill bands, the TV display or printed output.

### 2.3 Colour: status

| Token | Text / icon | Background | Border | Use |
| --- | --- | --- | --- | --- |
| Success `--ok` | `#17754A` | `#E7F4ED` | `#B7DEC8` | On pace, Online, Collected, saved |
| Warning `--warn` | `#93620A` | `#FBF2DF` | `#EDD49B` | Called (recall), overrun, soft-cap override, offline less than 5 min |
| Danger `--bad` | `#B42318` | `#FDECEA` | `#F1B8B2` | Missed, hard cap reached, errors, TV offline, sign out icon, destructive buttons |
| Info | `--primary` | `--primary-subtle` | `--primary-border` | Prompts (wait gap), Returning, Online badge, neutral notices |
| Neutral | `--ink-2` | `--sunk` | `--line` | Walk-in, Booked, counter name chips |

Status text colours are used only on their own background or on white. Every status also carries a word; colour is never the only signal.

### 2.4 Colour: fill bands (fixed, `05` #18 and #19)

Used for bracket fill and hall occupancy only. Never themeable.

| Band | Range | Token | Hex | Label text |
| --- | --- | --- | --- | --- |
| Green | under 10% | `--fill-green` | `#2E8B57` | quiet |
| Blue | 10 to 40% | `--fill-blue` | `#2F6FB5` | 10–40% |
| Amber | 40 to 70% | `--fill-amber` | `#D18F0F` | 40–70% |
| Red | 70 to 99% | `--fill-red` | `#C8372D` | 70–99% |
| Black | 100% and above | `--fill-black` | `#101418` | full |

- A band is shown as a 4 px bar along the bottom edge of a bracket cell or chip, or as the fill of a progress bar, or as the fill of an occupied seat. Text is never placed on a band colour except on the TV.
- Every band display has its percentage written beside it.

### 2.5 Colour: data visualisation

| Token | Hex | Use |
| --- | --- | --- |
| `--chart-1` | `= --primary` | Highlighted series (the provider or branch in focus) |
| `--chart-2` | `#9AA8BA` | Second series, comparison |
| `--chart-3` | `#5E7391` | Third series |
| `--chart-4` | `#C9D2DE` | Fourth series and "other" |
| `--chart-forecast` | `--ink-3` dashed 1 px outline, no fill | Forecast or expected values |
| `--chart-grid` | `--line` | Gridlines |

More than four series are never drawn in one chart. Use small multiples (one small chart per provider) instead.

### 2.6 Dark theme (staff screens)

Staff screens have a light and a dark theme. On a user's first sign-in on a device the theme follows the device (`prefers-color-scheme`, as `07` section 1 requires). After that the user's own choice wins: the theme switch in the top bar (section 4.6) and the Appearance setting in My profile (section 10.16) save it to the user's profile (`users.theme`: `light` or `dark`), so it follows them to every device. The dark theme switches these tokens only:

| Token | Dark hex |
| --- | --- |
| `--canvas` | `#0F141B` |
| `--surface` | `#161C25` |
| `--sunk` | `#1B232E` |
| `--hover-row` | `#1A212B` |
| `--ink` | `#E8EDF3` |
| `--ink-2` | `#C3CCD8` |
| `--ink-3` | `#8E9AAB` |
| `--ink-4` | `#647084` |
| `--line` | `#262F3B` |
| `--line-2` | `#334050` |
| `--primary` | `#4F7CB0` (or the tenant colour lightened until it reaches 4.5:1 against `--surface`) |
| `--primary-hover` | `#6690C0` |
| `--primary-subtle` | `#1C2A3C` |
| `--primary-border` | `#2B4060` |
| status backgrounds | the light hex mixed 20% into `--surface`; status text keeps a lightness of at least 70 (OKLCH) |

Fill bands keep their hex in dark. The theme is applied as a class on `<html>` rendered by the server from the user's saved choice, so there is no flash of the wrong theme. Printed output and the public booking link are always light. The TV is always dark (section 10.9).

### 2.7 Typography

Fonts, self-hosted through `next/font/google` (no runtime request to Google):

- **Inter** (400, 500, 600, 700) for everything on staff screens: text, figures, tokens, times and the clock. Chosen because it is the easiest face to read at small sizes on cheap counter monitors; the owner rejected a more distinctive face as hard to read. Fallback: `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`.
- **Figures style.** Wherever this file says "mono" or "figures", it means Inter with `font-feature-settings: "tnum" 1, "cv11" 1` (tabular figures so columns line up and ticking clocks never shift; single-storey `a` disambiguation off; `cv11` gives an open `1`). There is **no monospaced font anywhere** in QuDesk.
- **Noto Sans Malayalam** (400, 600) for Malayalam strings on visitor-facing surfaces (TV, prints, booking link). Loaded only on those routes.
- `-webkit-font-smoothing: antialiased`. Letter spacing 0 everywhere except the token sizes below.

Type scale (the only sizes allowed):

| Token | Size / line height | Weight | Style | Use |
| --- | --- | --- | --- | --- |
| `--t-caption` | 12 / 16 | 400 or 500 | Text | Meta text, badges, group labels, sub-item type line, helper text |
| `--t-small` | 13 / 18 | 500 | Text | Table headers, form labels, filter controls |
| `--t-table` | 14 / 20 | 400 or 500 | Text or figures | Table cells, list rows, buttons, banners |
| `--t-body` | 15 / 22 | 400 | Text | Default body, nav items, inputs, dialog text |
| `--t-counter` | 16 / 24 | 400 or 600 | Text | Text on counter screens (provider, touchpoint, pipeline), large buttons |
| `--t-h3` | 15 / 22 | 600 | Text | Panel titles |
| `--t-h2` | 17 / 24 | 600 | Text | Dialog titles |
| `--t-h1` | 18 / 24 | 600 | Text | Page title in the top bar |
| `--t-fig-s` | 18 / 24 | 600 | Figures | Stats strips, top bar clock time |
| `--t-fig-m` | 26 / 32 | 600 | Figures | KPI strip figures |
| `--t-fig-l` | 32 / 38 | 500 | Figures | Stopwatch on counter screens, touchpoint search input |
| `--t-ref` | 40 / 46 | 600 | Figures | Booking reference after confirm |
| `--t-token` | clamp(64px, 9vw, 112px) / 1 | 700, tracking -0.03em | Figures | Current token on provider screens |
| `--t-token-xl` | 120 / 120 | 700, tracking -0.03em | Figures | Token screen after check-in |
| TV sizes | section 10.9 | | | TV only |

Rules:

- Sentence case everywhere: "Book token", "Booked, not checked in". Never title case, never all capitals, never letter-spaced capitals.
- No italic in the interface.
- Bold (600) is used for names in lists, panel titles and figures. Never bold whole sentences.
- Minimum size on any staff screen is 12 px. 12 px is only for meta text, never for something a person must act on.
- Long text truncates with an ellipsis on one line in tables, nav items and titles, with the full text in a native `title` tooltip.

### 2.8 Spacing

A 4 px base. Only these values exist:

| Token | px | Typical use |
| --- | --- | --- |
| `--space-1` | 4 | Icon to count pill, badge padding block |
| `--space-2` | 8 | Gap between buttons, inline gaps |
| `--space-3` | 12 | Gap between icon and label in nav, list row gaps |
| `--space-4` | 16 | Gap between panels, panel body padding, panel header padding, dialog body padding |
| `--space-5` | 20 | Counter-screen action area padding |
| `--space-6` | 24 | Page padding around the workspace area, TV padding |
| `--space-8` | 32 | TV only |

Exceptions fixed here: table cell horizontal padding is 14 px; nav item horizontal padding is 10 px.

The owner asked for screens that are "a bit less congested, not very spacious". These values are that balance: compared with the first draft every row is about 25% taller and every gap 4 to 8 px wider. Do not loosen them further and do not tighten them.

### 2.9 Radius, borders, elevation, layers

- Radius (softly rounded, never pill-shaped panels): `--r-control` = 6 px for buttons, inputs, selects, chips, option chips, menu items, tabs' focus ring and table selection; `--r-panel` = 8 px for panels, KPI strips, cards, menus, the profile row and side sheets; `--r-dialog` = 12 px for dialogs and the sign-in card; badges and count pills are fully rounded (11 px on a 22 px badge). Avatars, status dots and the clock dot are circles.
- Borders: 1 px solid. Panels use `--line`. Inputs and secondary buttons use `--line-2`.
- Elevation: resting surfaces have **no shadow**. Only three shadows exist:
  - `--shadow-menu`: `0 4px 12px rgba(14,23,38,.12)` for dropdowns, popovers, tooltips;
  - `--shadow-dialog`: `0 20px 48px rgba(14,23,38,.28)` for dialogs;
  - `--shadow-toast`: `0 8px 24px rgba(14,23,38,.22)` for the Undo bar and toasts.
- Layers (`z-index`): content 0, sticky table headers 1, top bar 20, sidebar 30, Undo bar and toasts 40, dialog scrim and dialog 50, phone drawer overlay 55, phone drawer 60, tooltip 70.

### 2.10 Iconography

- **Lucide** icons (`lucide-react`), stroke width 1.6, round caps and joins, `currentColor`.
- Sizes: 16 px inside buttons, chips and inputs; 18 px in navigation, top bar and banners; 24 px in the touchpoint search field. Nowhere else.
- An icon is always paired with a visible label, except icon buttons in the top bar, sidebar header and profile row, which carry `aria-label` and a tooltip.
- Fixed icon map (Lucide names):

| Meaning | Icon |
| --- | --- |
| Today | `home` |
| Workspaces group | `layers` |
| Front desk counter | `monitor` |
| Queue operator (hall desk) | `users` |
| Service counter | `user` |
| Touchpoint | `circle-check` |
| Pipeline entry | `arrow-right-to-line` |
| Pipeline stages | `columns-3` |
| Live view | `activity` |
| Bookings | `calendar` |
| Visitors register | `book-user` |
| Reports | `chart-column` |
| Display preview | `tv` |
| Settings | `settings` |
| Sign out | `log-out` |
| Collapse / expand menu | `panel-left` |
| Phone menu | `menu` |
| Location picker | `map-pin` |
| Printer | `printer` |
| Refresh | `refresh-cw` |
| Notifications | `bell` |
| Search | `search` |
| Add / Book token | `plus` |
| Walk-in | `footprints` |
| Message operators | `message-square` |
| WhatsApp (wa.me) | `phone` |
| Overrun, time | `clock` |
| Close | `x` |
| Expand group | `chevron-down` |
| Route arrow | `arrow-right` |
| Undo | `undo-2` |

### 2.11 Motion

| Token | Duration | Easing | Used for |
| --- | --- | --- | --- |
| `--m-fast` | 120 ms | `ease-out` | Hover colour, button press |
| `--m-base` | 180 ms | `ease` | Sidebar collapse width, chevron rotation, tab underline |
| `--m-drawer` | 200 ms | `ease` | Phone drawer slide |
| `--m-flash` | 1200 ms | `ease-out` | Live-change row flash |

Rules:

- Allowed motions: colour transitions, the sidebar width change, the phone drawer slide, chevron rotation, the live-change flash (background from `--primary-subtle` to transparent), the Undo bar entering (opacity 0 to 1, 120 ms, no slide).
- Never: bouncing, scaling, parallax, skeleton shimmer, spinning loaders longer than 1 s, page transitions, animated counters, confetti.
- `prefers-reduced-motion: reduce` turns off every transition and the flash (the change is shown by a 1 px `--primary` left border for 3 s instead).
- Ticking clocks and stopwatches update text only once per second, aligned to the second boundary of the device clock (schedule with `setTimeout` to the next whole second, not a drifting `setInterval`).

### 2.12 Breakpoints and target devices

| Name | Width | Shell |
| --- | --- | --- |
| Phone | under 768 px | Sidebar becomes a drawer; top bar condensed (section 4.6) |
| Tablet / narrow PC | 768 to 1279 px | Sidebar starts collapsed (64 px) unless the user expanded it on this device |
| Desktop | 1280 px and up | Sidebar starts expanded (256 px) unless the user collapsed it on this device |

Reference viewports that every screen must be checked at (section 15): 1366 × 768 (counter PC), 1920 × 1080 (manager PC), 1024 × 768 (10-inch tablet, landscape), 768 × 1024 (tablet portrait), 390 × 844 (phone).

### 2.13 Density

Two densities, chosen by screen type, never by the user:

| | Office screens (admin, reports, lists, settings, live view, Today, All {location_plural}) | Counter screens (provider, touchpoint, pipeline stage, front desk action areas) |
| --- | --- | --- |
| Table row height | 46 px | 48 px (queue rows) |
| Table header height | 40 px | 40 px |
| Body text | 14 px | 16 px |
| Default button | 36 px high | 40 px high |
| Big action | not used | 68 px high, max 440 px wide |
| Input | 40 px | 48 px; touchpoint search 64 px |
| Panel header | 52 px | 52 px |
| Nav item | 40 px (sub-items 46 px) | same |

---

## 3. Layout system

### 3.1 App shell geometry

```
┌──────────────┬─────────────────────────────────────────────────────────────┐
│ Sidebar      │ Top bar 60 px                                               │
│ 256 px       ├─────────────────────────────────────────────────────────────┤
│ (64 collapsed│ Workspace area (scrolls on its own)                         │
│  drawer on   │ padding 24 px                                               │
│  phone)      │ 12-column grid, 16 px gaps                                  │
│              │                                                             │
│ header 60    │                                                             │
│ nav (scrolls │                                                             │
│  on its own) │                                                             │
│ footer fixed │                                                             │
└──────────────┴─────────────────────────────────────────────────────────────┘
```

- The shell is a CSS grid: `grid-template-columns: var(--sbw) minmax(0,1fr); grid-template-rows: 100%; height: 100dvh`. The body never scrolls.
- **Three independent scroll containers**, and only these: the sidebar nav list, the workspace area, and (inside a page) a table body when the page template says so. The top bar, sidebar header and sidebar footer never scroll.
- Sidebar width variable `--sbw`: 256 px expanded, 64 px collapsed, transitions over `--m-base`.
- Top bar: 60 px high, full width of the main column, white, 1 px bottom border.
- Workspace area: `overflow-y: auto; overscroll-behavior: contain; padding: 24px` (12 px on phone).

### 3.2 The page grid

- Inside the workspace area, content uses a 12-column grid with 16 px gaps (`grid-template-columns: repeat(12, minmax(0,1fr))`).
- There is no maximum content width. Panels stretch to the full width of the workspace area at every size. (A centred narrow column leaves dead space on 1920 px screens.)
- Allowed panel spans on desktop: 3, 4, 5, 6, 7, 8, 9, 12. Each page template below fixes which.
- Below 1100 px, every span becomes 12 (panels stack) except where a template says otherwise.

### 3.3 The full-height rule (no dead space)

Ibrahim's rule is "no white space": no screen may end with an empty band of canvas below its content while the viewport has room.

- Every page's root is a vertical flex column with `gap: 16px; min-height: 100%`.
- Exactly one block in each page is marked as the **grow block** (`flex: 1 0 auto`). The page template names it. It is the block whose content is a list or table that can use the height (a queue, a table, a log).
- Inside a grow block that is a grid of panels, panels stretch to equal height (`align-items: stretch`) so their bottom edges align. Inside a stretched panel, the list sits at the top and the panel's empty remainder is the list's own white surface, never canvas.
- The page ends with a footer line (12 px, `--ink-4`): left "{location name} · {location ID}", right "Updated {time}" (the time of the last data read, mono, e.g. "Updated 10:46:12 AM"). It sits at the bottom of the page column, never floating.
- When content is taller than the viewport, the page simply scrolls; nothing is clipped.

### 3.4 Page templates

Each screen in section 10 uses one template.

| Template | Used by | Structure on desktop | Grow block |
| --- | --- | --- | --- |
| **A. Counter workspace** | Front desk, provider, touchpoint, pipeline entry | Optional prompt banner (full width), then a two-column grid: main column `minmax(0,1fr)` and side column 360 px. Main column holds the action panel plus one history panel below it. Side column holds the queue or context panels. | The two-column grid |
| **B. Board** | Hall desk, pipeline stages | Optional prompt banner, then columns of equal width (`repeat(auto-fit, minmax(260px,1fr))`) plus an optional 3-span side panel | The board |
| **C. Overview** | Today, Live view | KPI strip (full width), then 12-column grid of panels, then optional full-width log panel | The 12-column grid |
| **D. Register** | Bookings, Visitors | Filter bar panel, then one table panel | The table panel |
| **E. Sub-navigation** | Reports, Settings | Left sub-nav panel 240 px, right content panel `minmax(0,1fr)` | The two-column grid |
| **F. Form** | My profile, settings detail forms | 8-span form panel plus 4-span context panel | The grid |
| **G. Display** | TV | Full screen, no shell | n/a |
| **H. Public** | Booking link | Single column 480 px max, centred, no shell | n/a |
| **I. Print** | Token, pickup slip | 72 mm printable width | n/a |
| **J. Bare** | Sign-in, suspended, error pages | Centred card 400 px on `--canvas`, no shell | n/a |

### 3.5 Panels

- A panel is a white box, 1 px `--line` border, 8 px radius, no shadow.
- Panel header: 52 px min height, 16 px horizontal padding, 1 px bottom border. Left: title (`--t-h3`). Then optional count or meta text (`--t-caption`, `--ink-3`) right-aligned. Then up to two header buttons (ghost or secondary, 32 px). Nothing else in a header.
- A panel may contain sections divided by a 1 px `--line` rule, each with its own 44 px sub-header styled the same way. This is how one tall panel holds several related lists (for example "Missed" below a queue) without floating boxes.
- Panel body padding 16 px, except tables and lists, which run edge to edge.
- Never nest a panel inside a panel with a second border, except a context card inside a counter action area (section 6.18).

---

## 4. App shell in detail

### 4.1 Sidebar: structure

Top to bottom:

1. **Header** (60 px, never scrolls, 1 px bottom border).
2. **Navigation** (fills the remaining height, scrolls on its own with `overscroll-behavior: contain`, padding 10 px 8 px).
3. **Footer** (never scrolls, 1 px top border, padding 8 px): Settings row, then the profile row. (The "Powered by QuDesk" line was removed, D-0231.)

The sidebar background is `--surface` with a 1 px `--line` right border. It is the full height of the window.

### 4.2 Sidebar header

- Left: the **QuDesk logo**, linking to the user's landing page (section 5.2).
  - The QuDesk mark: a 32 px square with 8 px radius filled `#1D3A5F` (always this navy, whatever the tenant's theme colour), holding a white ring (the "Q", 2.6 px stroke) whose tail is a short `#7FB2E5` stroke running to the bottom right. Supplied as an SVG in `public/brand/qudesk-mark.svg`; the builder draws it exactly from the prototype's SVG.
  - Beside it, two lines: "QuDesk" (16 px, 700, `--ink`) and, under it, "{organisation name} · {location short name}" (12 px, `--ink-3`, one line, ellipsis), so staff always see whose account and which location they are in.
  - The tenant's uploaded logo never appears in the staff app shell. It appears on the TV, prints and booking-link pages only.
- Right: the **collapse button**, a 32 px icon button with `panel-left`, tooltip "Collapse menu  [" or "Expand menu  [".
- Collapsed (64 px wide): the header becomes a column, centred: the 32 px QuDesk mark, then the collapse button below it. Header height grows to fit (10 px padding top and bottom).

**The QuDesk logo is always visible**: expanded, collapsed and, on phones, in the top bar (section 4.6).

### 4.3 Sidebar navigation

Order is fixed. Items appear only when the user's role has the permission named; a group with no visible items is hidden.

| # | Item | Icon | Route | Shown when |
| --- | --- | --- | --- | --- |
| 0 | All {location_plural} | `globe` | `/all` | the user can see more than one location (D-0329: an org super-admin as well) |
| 1 | Today | `home` | `/today` | `reports.view` |
| 2 | Workspaces (group) | `layers` | none (toggles) | the user has at least one counter or hall assignment, or is a branch manager or org super-admin |
| 2.x | One sub-item per workspace (section 4.4) | by type | `/w/{workspace-id}` | per assignment |
| – | Group label: the tenant's location word ("Centre") | | | when any of 3 to 7 is shown |
| 3 | Live view | `activity` | `/live` | `live.view` |
| 4 | Bookings | `calendar` | `/bookings` | `bookings.view` |
| 5 | {person_plural} (label, e.g. "Customers") | `book-user` | `/register` | `contacts.view` |
| 6 | Reports | `chart-column` | `/reports` | `reports.view` |
| 7 | Display preview | `tv` | `/displays/preview` | `displays.manage` |

Platform operators (tier 0) see a different menu: Organisations, Onboarding, Plans, Usage, Support access log. Same component, same rules.

**Nav item component**

- Height 40 px, full width, 10 px horizontal padding, 12 px gap between icon (18 px) and label, radius 6 px.
- Label: 15 px, 500, `--ink-2`, one line with ellipsis.
- Optional count pill at the right: mono 12 px, 500, `--ink-3` on `--sunk`, 1 px `--line` border, 18 px high, 6 px horizontal padding, fully rounded. Counts shown: Bookings = bookings today not yet checked in; workspace sub-items as in section 4.4. Counts update live. A count of zero hides the pill.
- States:
  - default as above;
  - hover: background `--sunk`, text `--ink`;
  - active (current route): background `--primary-subtle`, text and icon `--primary`, plus a 3 px `--primary` marker bar flush to the sidebar's left edge (from 6 px below the item's top to 6 px above its bottom, square on the left, 2 px radius on the right). The count pill turns white with a `--primary-border` border and `--primary` text;
  - focus-visible: 2 px `--primary` outline, 1 px offset.
- Group label (the location word, "Centre"): 12 px, 500, `--ink-4`, sentence case, 12 px top padding, 4 px bottom padding, 8 px left padding. Not clickable. Hidden when collapsed.

### 4.4 Workspaces group and sub-items

A **workspace** is one counter screen the user can work at. Each assignment produces one sub-item:

| Source | Sub-item label | Second line | Icon | Count pill |
| --- | --- | --- | --- | --- |
| Front desk counter assignment | Counter name ("Reception") | Counter type label ("Front desk") | `monitor` | Booked, not checked in, today |
| Hall assignment for a queue operator | "Hall desk · {hall name}" | label `queue_operator` | `users` | Visitors waiting in that hall |
| Service counter where the user is the provider on a shift today, or any service counter for a branch manager | "{counter name} · {provider first name}" ("Desk 2 · Leena"); counter name only when nobody is on shift | Counter type label ("Service counter") | `user` | Waiting in that queue |
| Touchpoint counter assignment | Counter name | Counter type label | `circle-check` | none |
| Pipeline entry counter assignment | "{pipeline name} · Entry" | "Pipeline entry" | `arrow-right-to-line` | none |
| Pipeline stage counter assignment | "{pipeline name} · Stages" | "Pipeline stages" | `columns-3` | Open orders |

- The group header is a nav item styled like the others with a `chevron-down` at the right that rotates 180° when open (`--m-base`). Clicking it toggles the group; it is not a route.
- The group is **open by default** and remembers its state per user per device (`localStorage` key `qd.nav.ws`).
- If the current route is a workspace and the group is closed, the group header itself shows the active state.
- Sub-items sit in an indented block: 17 px left margin, 10 px left padding, 1 px `--line` left rule (the tree line).
- Sub-item: min height 46 px, two lines: label (14 px, 400, `--ink-2`; 500 `--primary` when active) and type line (12 px, `--ink-4`). Icon 16 px. Count pill as in 4.3.
- Order of sub-items: front desk, hall desks, service counters (by counter name, natural sort so "Desk 2" comes before "Desk 10"), touchpoints, pipeline entries, pipeline stages. Within a type, natural sort by name.
- Branch managers and org super-admins see every counter of the current location as sub-items.
- A user with more than 12 workspaces gets a 32 px filter field at the top of the group ("Filter workspaces", `search` icon 16 px); typing filters sub-items by name.
- Collapsed: sub-items show as 40 px tiles with a 2-to-3-character code instead of icon and label, mono 12 px 600, centred (Reception = "RC", Hall desk = "HD", Desk 2 = "D2", Document check = "DC", Kit issue entry = "KE", Kit issue stages = "KS"). The code is generated: for a name with a trailing number, the first letter of the first word plus the number ("Desk 2" = "D2"); otherwise the first letters of the first two words, or the first two letters of a single word, upper case; a pipeline adds "E" or "S" after its first letter. Duplicates get a third character from the next letter. Tooltip shows the full label and type.

**Opening a workspace** (Ibrahim's rule):

- Clicking any sub-item navigates to it and **the workspace area scrolls to the top** (`scrollTop = 0` after render, before paint, with no smooth scrolling). Focus moves to the workspace's main input if it has one (search, touchpoint field), otherwise to the page title.
- Clicking the sub-item of the workspace already open also scrolls it to the top.
- Half-typed text in a workspace's search field is kept in memory for the session and restored when the user comes back to that workspace (per workspace, cleared at sign-out). Selections, open dialogs and scroll position are not kept.

### 4.5 Sidebar footer (fixed)

Top to bottom, inside 8 px padding:

1. **Settings row**: a nav item (`settings` icon, label "Settings") linking to `/settings`. Shown only when the user has any `*.manage` permission or `settings.manage`; for everyone else this row is replaced by "My profile" (`user` icon) linking to `/profile`. Active state as nav items.
2. **Profile row**: a 56 px box with 1 px `--line` border, 8 px radius, `--sunk` background, 8 px padding, 4 px top margin, containing:
   - **Photo**: 38 px circle, 1 px `--line-2` border, `object-fit: cover`. With no photo: a circle filled `--primary-subtle` with the user's initials (Inter 600 13 px, `--primary`).
   - **Text block** (fills the width): first line the user's **first name** (the first word of `full_name`), 15 px 600 `--ink`, one line with ellipsis; second line the **employee ID**, mono 12 px 500 `--ink-3`. With no employee ID the second line shows the role name in Inter 12 px.
   - Photo and text block together are one link to `/profile`, tooltip "My profile".
   - **Sign out button** at the right: 32 px icon button, `log-out` icon in `--bad` (the door bracket on the left and the arrow pointing **right**, out of the door; never mirrored), tooltip "Sign out". Hover: background `--bad` light (`#FDECEA`), border `#F1B8B2`. It submits the sign-out server action immediately, with no confirmation (07 3.4). If the front desk device holds check-ins that are not sent yet, a dialog says how many and offers "Stay signed in" (main button) and "Sign out anyway"; they then stay locked on the computer (D-0347; this is the only case with a dialog).
3. **Powered line**: removed at the owner's request (D-0231).

Collapsed (64 px): Settings becomes an icon tile; the profile row becomes a column of the 36 px photo (link to profile) and the sign-out icon button below it, with no box.

### 4.6 Top bar

Height 60 px, white, 1 px bottom border, 24 px horizontal padding, items vertically centred, 12 px gap between the left and right groups.

**Left group (fills the free width):**

- Phone only: the menu button (32 px, `menu` icon) and, after it, the QuDesk mark (28 px) linking home.
- The **title block**: line 1 the breadcrumb, 12 px `--ink-3`, one line with ellipsis ("Workspaces / Service counter", "Reports / Onward visits", "Settings / Counters"); line 2 the page title, `--t-h1`, one line with ellipsis ("Desk 2 · Leena").

**Right group, in this exact order, 8 px gaps:**

1. **Book token** primary button (32 px, `plus` icon + "Book {token}") for users with `bookings.create`. Hidden on phones under 420 px wide.
2. **Location selector** chip: `map-pin` icon 16 px, the current location's name, its location ID in figures `--ink-3`, and a 14 px `chevron-down`. Shown as a selector only to users with access to more than one location; for single-location users it is a plain label (no hover, no chevron, no menu).
   - Exactly **one location is selected at a time**. Every screen except All {location_plural} shows only the selected location's data, counters and workspaces.
   - Clicking opens a menu (280 px min width, `--r-panel`, `--shadow-menu`) titled "{location} · one at a time", listing every location the user can see as 40 px rows: location ID (figures, `--ink-3`, 24 px slot), name, and "current" (12 px `--ink-3`) on the selected one, which also has the selected-row style. Rows are `menuitemradio`. More than 8 locations adds a filter field at the top of the menu.
   - Choosing a location switches the whole app to it at once (no confirmation), keeps the user on the same kind of screen (a workspace that does not exist at the new location falls back to Today), rebuilds the Workspaces list for that location, and saves the choice per user per device.
   - Hidden under 768 px; the same selector appears as the first row of the drawer header.
3. **Live status** chip: an 8 px dot plus a word. States: green dot with a 3 px `--ok` light halo + "Live" (realtime connected); amber dot + "Reconnecting" (realtime lost under 60 s, safety re-reads continue); red dot + "Offline" (no network; front desk shows "Offline · 3 queued" with the count of queued actions). Tooltip: "Realtime connected. Last check 4 s ago."
4. **Device chip** (only on counters that print or are bound to a TV): `printer` icon + "Printer ready" / "Printer not found"; and, for counters bound to a display, the screen health chip from `03` section 12 ("TV online", "TV offline 12 min" in `--bad` text with `--bad` light background). Hidden under 1024 px; the same states show inside the drawer.
5. **Refresh** icon button (`refresh-cw`), calls `router.refresh()`. While refreshing, the icon rotates once (360°, 600 ms, linear) unless reduced motion.
6. **Theme switch** icon button: shows `moon` in light theme (tooltip "Switch to dark") and `sun` in dark theme (tooltip "Switch to light"). One click switches at once with no transition and saves the choice to the user's profile.
7. **Notifications** icon button (`bell`) with an unread badge: a 16 px red pill at the icon's top right, white mono 12 px 600 count, "9+" above 9. Opens the notifications panel (section 6.24).
8. **Clock block**, separated by a 1 px `--line` left border and 12 px left padding. Two lines, right-aligned:
   - line 1 the **date**: 12 px `--ink-3`, format "Fri, 04 Dec 2026" (weekday short, day two-digit, month short, year four-digit) by default, following the organisation's date-format setting when changed;
   - line 2 the **time**: mono 18 px 600, tracking -0.02em, format `hh:mm:ss` with leading zero ("08:57:32"), followed by the period "AM" or "PM" in mono 12 px 500 `--ink-3` after a 4 px gap. 24-hour mode (tenant setting) drops the period. Seconds-off mode drops `:ss`.
   - The clock always uses the **location's time zone** (never the device's). If the device's zone differs from the location's, a 12 px `--ink-3` suffix shows the zone abbreviation after the period ("IST").
   - It ticks every second, aligned to the second boundary.
   - Tooltip: "{location name} time".

Responsive collapse of the right group: under 1280 px hide the location chip's name (icon + ID only); under 1024 px hide the device chip; under 768 px hide location, live and refresh (they move into the drawer header as a stacked list), keep Book token (icon only, 32 px square), bell and the clock (time only, 16 px, date hidden).

### 4.7 Phone drawer

- Under 768 px the sidebar is a fixed drawer, 280 px wide, off-canvas to the left, opened by the top-bar menu button, closed by tapping the scrim, pressing Escape, swiping left, or choosing an item.
- Opening slides it in over `--m-drawer` with a `--scrim` overlay. Focus moves into the drawer and is trapped there while open.
- The drawer is the expanded sidebar (never the 64 px rail), plus, under the header, a 12 px-padded block showing the location picker, live status and device status, each as a full-width 36 px row.

### 4.8 Collapse behaviour

- The collapse button and the `[` key (when focus is not in a text field) toggle expanded and collapsed.
- First visit on a device: expanded at 1280 px and wider, collapsed below. After the user toggles, their choice is stored per device (`localStorage` key `qd.nav.collapsed`) and applies at any width above 768 px.
- Collapsed rail: 64 px; items are 40 px square tiles centred; labels, counts, chevrons, group labels and the powered line are hidden; tooltips (section 6.22) show each item's label to the right after 300 ms hover.
- The workspace area reflows; nothing else moves.

### 4.9 Banners above the shell

Shown between the top bar and the workspace area, full width, 40 px high, never inside a panel:

| Banner | When | Style | Content |
| --- | --- | --- | --- |
| New version | `/api/version` returns a new SHA (07 3.4) | Update pill (D-0100) | Not a full-width banner: a small floating pill, top centre below the top bar, that slides in: "A new update is available" + "Update". One click reloads. Not dismissible, never reloads by itself on a staff screen. TVs reload themselves when quiet instead. |
| Offline | No network | Warning | "You are offline. {token_plural} are issued from this device's reserved numbers (23 left) and will send when you are back online." Front desk only; other counters: "You are offline. Actions are paused until the connection returns." |
| Suspended organisation | Org suspended | Bare page instead (template J) | |
| Support access | A platform operator is in the org under audited support access | Danger | "Platform support is viewing this organisation until 11:30 AM. Every action is audited." |

---

## 5. Navigation and routing

### 5.1 Routes

| Route | Screen |
| --- | --- |
| `/today` | Today (owner summary) |
| `/w/{counterId}` | Workspace for a front desk, service, touchpoint, pipeline entry or pipeline stage counter |
| `/w/hall/{hallId}` | Hall desk (queue operator) |
| `/live` | Live view |
| `/bookings` | Bookings (date in query `?d=2026-12-07`) |
| `/register` | Visitors register |
| `/reports/{reportId}` | Reports (default `/reports/onward-visits`) |
| `/settings/{section}` | Settings (default `/settings/location`) |
| `/profile` | My profile |
| `/displays/preview/{displayId}` | Display preview inside the shell |
| `/tv` | Display device page (template G) |
| `/b/{code}` | Public booking link (template H); `/b/{orgSlug}/{code}` only for a short code from before (D-0482) |
| `/print/token/{visitId}`, `/print/slip/{orderId}` | Print pages (template I) |
| `/sign-in` | Sign in (template J) |

- The active nav item is computed on the server from the route segment, so there is no flash.
- Browser back and forward work between screens. Dialogs do not create history entries.
- Document title: "{page title} · {organisation name}" ("Desk 2 · Leena · QuDesk Demo").

### 5.2 Landing after sign-in

| Role | Lands on |
| --- | --- |
| Front desk, front desk with queue control | Their front desk workspace (if several, the counter picker below) |
| Provider | Their service counter for today's shift |
| Touchpoint, pipeline entry, pipeline stage | Their counter's workspace |
| Org super-admin, branch manager or viewer who can see more than one location | Central dashboard (section 10.0) |
| Org super-admin, branch manager or viewer of one location (D-0329) | Today |

**Counter picker.** A user assigned to several counters of their role picks today's counter after sign-in (`03` section 1.5). It is a template J card titled "Where are you working today?" with one 48 px option row per counter (icon, name, type line), sorted as in 4.4, and the last choice pre-selected. Choosing one opens that workspace. The sidebar still lists all their workspaces.

### 5.3 Empty and denied

- A user with no assignments sees Today if they may, else a template J card: "You are not assigned to a counter yet. Ask your {location} manager to assign you." with a Sign out button.
- A route the user may not open leads to the first page they may open: in Settings and Reports the first screen of that area, elsewhere their start page. Never a "no access" page and never a blank screen (v8.1 §8.4, D-0470).

### 5.4 Keyboard map (whole app)

| Key | Action | Where |
| --- | --- | --- |
| `[` | Collapse or expand the sidebar | Anywhere outside text fields |
| `/` | Focus the page's search field | Any page with a search field |
| `Enter` | Perform the big action | Counter screens (section 10) |
| `Esc` | Close dialog, menu, drawer or notifications panel; clear the touchpoint field | Everywhere |
| `Ctrl/⌘ + Z` | Undo the last action while its Undo bar is visible | Anywhere outside text fields |
| `B` | Open Book token | Users with `bookings.create`, outside text fields |
| `W` | Open Walk-in | Front desk, outside text fields |
| `?` | Open the keyboard shortcut sheet (a dialog listing this table for the user's role) | Anywhere outside text fields |
| `Alt + 1` … `Alt + 9` | Open workspace 1 to 9 in sidebar order | Anywhere |

Each person can switch the letter keys and `[` off in My profile; then only Enter, Esc, the arrows and Ctrl/⌘ + Z work (D-0471).

Shortcuts are shown in tooltips after the label ("Collapse menu  [") as a `kbd` element: mono 12 px, 1 px `--line` border, 3 px radius, `--sunk` background, 0 5 px padding.

---

## 6. Components

Every component below is built once in `components/ui/` and reused. Screens never restyle a component locally.

### 6.1 Button

| Variant | Resting | Hover | Pressed | Disabled | Use |
| --- | --- | --- | --- | --- | --- |
| Primary | `--primary` fill, white text, 1 px `--primary` border | `--primary-hover` | `--primary-hover`, 1 px inset shadow `rgba(0,0,0,.15)` | 40% opacity, `not-allowed` cursor | The one main action of a panel or dialog |
| Secondary | white fill, `--ink` text, 1 px `--line-2` border | `--sunk` fill | `--line` fill | 50% opacity | Other actions |
| Ghost | no fill, no border, `--ink-2` text | `--sunk` fill | `--line` fill | 50% opacity | Row actions ("Edit", "Reprint"), header links |
| Danger | white fill, `--bad` text, 1 px `#F1B8B2` border | `--bad` light fill | darker light fill `#FAD7D3` | 50% opacity | Move back, Cancel booking, Remove, Unpair |

Sizes:

| Size | Height | Padding | Text | Icon |
| --- | --- | --- | --- | --- |
| Small | 30 px | 0 10 px | 13 px 500 | 14 px |
| Default | 36 px | 0 14 px | 14 px 500 | 16 px |
| Counter | 40 px | 0 16 px | 15 px 500 | 16 px |
| Large | 48 px | 0 20 px | 16 px 500 | 18 px |

- Icon and label gap 6 px; icon on the left. Label never wraps.
- Radius 6 px. Focus-visible: 2 px `--primary` outline, 1 px offset.
- A button that starts a server action shows a pending state after 150 ms: the label stays, a 14 px spinner (1.5 px stroke ring, `currentColor`, 800 ms rotation) replaces the icon, and the button is disabled. No full-page spinners.
- In a row of buttons the primary is rightmost (dialogs, forms) or leftmost-and-largest (counter action areas, centred). Never two primary buttons in one panel.

### 6.2 Big action button (counter screens)

- Width `min(440px, 100%)`, height 68 px, radius 8 px, `--primary` fill, white 20 px 600 label, centred in its action area.
- An optional inline hint after the label in mono 13 px 500 at 75% opacity ("Call again  recall 2 of 3", "Log visit  Enter").
- One per screen. It always performs the action named by the screen's state machine (section 10).
- **Caution state** (the big action is a consequential but correct step, such as "Move back and call next"): fill `#7A4F06`, hover `#5F3D04`. It is still never a skip or delete.
- Disabled (no one waiting): fill `--line`, text `--ink-4`, label changes to the reason ("No one waiting").
- `Enter` triggers it when focus is not in a text field or when the screen says Enter is bound to it.
- Pressing shows the pending spinner state after 150 ms. On success the screen updates in place and the Undo bar appears.

### 6.3 Icon button

36 × 36 px, transparent, 1 px transparent border, 6 px radius, icon 18 px `--ink-3`. Hover: `--sunk` fill, `--line` border, icon `--ink`. Always has `aria-label` and a tooltip.

### 6.4 Chip (status chip, top bar)

36 px high, 0 12 px padding, 1 px `--line` border, white, 6 px radius, 14 px `--ink-2`, 6 px gap, optional 16 px icon or 8 px dot. Interactive chips (location picker) get the secondary button hover.

### 6.5 Badge

22 px high, 0 8 px padding, fully rounded (11 px), 12 px 500, one line. Variants by status (section 2.3): neutral, info, success, warning, danger. 4 px right margin between consecutive badges. Badges label states and labels: "Online", "Returning", "Transferred", "Direct", "Recall 1", "Missed", "Hard", "Override", "In service", "Ready".

### 6.6 Internal tag

Inline, 12 px `--ink-2`, preceded by an 8 px square (2 px radius) in the tag's colour. 6 px right margin. Tag colours come from the tenant's tag list; the picker offers exactly these eight: `#C8372D` red, `#D18F0F` amber, `#2F6FB5` blue, `#2E8B57` green, `#6B4FA0` violet, `#0F7B83` teal, `#8A5A44` brown, `#5E6B7A` grey. Tags never print and never reach a TV.

### 6.7 Count pill

18 px high, mono 12 px 500, 0 6 px padding, fully rounded, `--sunk` fill, 1 px `--line` border, `--ink-3` text. Used in nav items and tab labels.

### 6.8 Text input

- 40 px high (48 px on counter screens), 1 px `--line-2` border, 6 px radius, white, 0 12 px padding, 15 px text (16 px on phones to stop iOS zoom).
- Focus: border `--primary`, 3 px `--primary-subtle` ring, no outline.
- Error: border `--bad`, 3 px `#FDECEA` ring, and a 12 px `--bad` message below the field ("Enter a 10-digit mobile number").
- Disabled: `--sunk` fill, `--ink-3` text.
- Label above the field: 12 px 500 `--ink-3`, 4 px gap. Required fields show nothing extra; optional fields add " (optional)" in `--ink-4`.
- Helper text below: 12 px `--ink-3`.
- Fields holding numbers or codes (mobile number, employee ID, token number, reference, codes) use the figures style.
- Mobile number field: a fixed 76 px country-code field ("+91", pre-filled from the organisation's country, editable) followed by the number field, 8 px gap. The number is formatted as typed in groups ("98470 14821").

### 6.9 Search field

A text input with a 16 px `search` icon 10 px from the left (text starts at 34 px) and, on desktop, a `/` `kbd` hint at the right. Auto-focused on counter screens. Results filter as the user types after 150 ms debounce. `Esc` clears it.

### 6.10 Select and menu

- Select: 36 px (40 px in forms), native `<select>` styled with the input border, a 16 px `chevron-down` at the right. Native for accessibility.
- Menu (dropdown from a button): white, 1 px `--line` border, 8 px radius, `--shadow-menu`, 6 px padding, min width 200 px; items 40 px, 14 px, 10 px padding, 6 px radius, hover `--sunk`, selected item has a 16 px check at the right; separators 1 px `--line` with 4 px margin. Opens below its trigger, flips above when there is no room. `Esc` and outside click close it. Arrow keys move, Enter selects.

### 6.11 Checkbox, radio, switch

- Checkbox 18 px, 1 px `--line-2` border, 4 px radius; checked: `--primary` fill, white check.
- Radio 16 px circle; checked: 5 px `--primary` inner dot.
- Switch 32 × 18 px track, 14 px thumb; off: `--line-2` track; on: `--primary` track. Label to the right, 13 px. A switch that needs a messaging connection and has none is disabled and shows, on click, the inline message from `03` section 4 in a 12 px `--warn` line under it.

### 6.12 Segmented control and option chips

- Segmented control (period pickers, layout choices): a row of 36 px buttons sharing borders, 1 px `--line-2`; the selected one has `--primary-subtle` fill, `--primary` text and a 1 px inset `--primary` ring.
- **Option chip** (used in Book token and dialogs to choose a person, provider, date): min 96 px wide, 1 px `--line-2` border, 6 px radius, 8 px 12 px padding, line 1 14 px `--ink`, line 2 12 px `--ink-3`. Selected: `--primary` border, `--primary-subtle` fill, 1 px inset `--primary` ring. They wrap in rows with 6 px gaps.
- **Bracket chip**: an option chip with a 4 px fill-band bar along its bottom edge (rounded bottom corners) and line 2 reading "{fill}% expected". On a public booking link line 2 is hidden (colours only, `03` section 4).

### 6.13 Tabs

- 48 px high, 0 14 px padding, 14 px 500 `--ink-3`, a 2 px bottom border slot. Selected: `--primary` text and a 2 px `--primary` underline. Hover: `--ink`.
- Each tab may carry a count pill after its label.
- Tabs never shrink: the tab row scrolls horizontally when it overflows (no wrapping, no "more" menu), with the selected tab scrolled into view.
- Arrow keys move between tabs; the panel content changes without a route change, but the selected tab is kept in the URL query (`?tab=waiting`) so Refresh keeps it.

### 6.14 Table

The workhorse of QuDesk. One component, these rules everywhere:

- Full width of its panel, edge to edge, `border-collapse: collapse`.
- Header row: 40 px, `--sunk` fill, 13 px 500 `--ink-3`, sentence case, 1 px `--line` bottom border, **sticky** to the top of its scroll container.
- Body rows: 46 px (office) or 48 px (counter), 14 px, 1 px `--line` bottom border, no zebra striping, last row no border.
- Cell padding 0 14 px. Cells never wrap; overflow truncates with an ellipsis and a `title` tooltip. A column marked "wraps" in a screen spec may wrap to 2 lines.
- **Alignment**: text left; numbers, durations, times and percentages right-aligned in mono; token numbers left-aligned in mono 14 px 600; references and mobile numbers mono left; status badges left; row actions right.
- Row hover: `--hover-row`. Selected row: `--primary-subtle`. Live-changed row: flash (section 2.11).
- Row actions: ghost buttons, small or default, at the far right, visible at all times on counter screens and on hover or focus only on admin tables (always visible on touch devices).
- Clickable rows (open a detail) show a pointer cursor and open on click or Enter.
- Sorting: clickable headers show a 12 px chevron when sorted; default sort is stated per screen. One sort column at a time.
- Wide tables sit in a horizontal scroll wrapper; the first column stays sticky on the left when the table scrolls sideways (with a 1 px `--line` right border on the sticky cell). Above 300 rows the sticky first column is turned off.
- Pagination: 50 rows per page by default (100 on the audit log), a 52 px footer row with "1–50 of 312" (mono) on the left and Previous / Next secondary buttons on the right. Counter screens never paginate (they show the whole day).
- Empty table: the body is replaced by one 120 px-high cell with centred 13 px `--ink-3` text stating what is empty and why ("No bookings for Mon, 07 Dec.") and, where useful, one secondary button.
- Masked mobile numbers show as "•••• 4821" in mono; full numbers as "+91 98470 14821" for users with `contacts.phone_full`.
- Totals rows (reports): 600 weight, `--sunk` fill, 1 px `--line-2` top border.

### 6.15 KPI strip

- One panel holding a row of equal cells (6 on desktop, 3 under 1100 px, 2 on phones), each separated by 1 px `--line` vertical rules (and horizontal rules when wrapped).
- Cell: 16 px 18 px padding; line 1 label 12 px `--ink-3`; line 2 figure `--t-fig-m` mono with an optional unit in 13 px 500 `--ink-3` after a 4 px gap ("16 min", "23 / 40"); line 3 context 12 px `--ink-3`, coloured `--ok` or `--bad` only when it states a change that is good or bad ("+3 pts vs 4 wks").
- Never put icons, sparklines or coloured backgrounds in KPI cells.

### 6.16 Stats strip (counter screens)

A 4-cell strip across the bottom of the provider action panel, same rules as the KPI strip but with `--t-fig-s` figures. Cells: Median today, 30-day median, Target, Served today. The "Median today" figure is coloured against the target (`03` section 6): `--ok` at or under target, `--warn` up to 25% over, `--bad` beyond.

### 6.17 Banner (inline prompt)

- Full width of its column, 1 px border, 8 px radius, 12 px 16 px padding, 14 px text, 18 px icon at the left, 10 px gap, then the message (fills), then up to two buttons on the right.
- Variants: info (`--primary-subtle` fill, `--primary-border`, text `#16304F`), warning (`#FBF2DF`, `#EDD49B`, text `#5C3D00`), danger (`#FDECEA`, `#F1B8B2`, text `#7A1A12`).
- The key figures in the message are 600 weight ("**Leena 130 min, Arjun 10 min.**").
- Used for: wait-gap prompt, overrun prompt, overrun banner, pressure alert, hard-cap reached, booked provider not on shift.
- A dismissed prompt banner leaves no gap; it reappears only per its rule (`03` 7.2: 15 minutes).

### 6.18 Token display and context card

- **Current token** (provider): `--t-token` mono, `--ink`. Above it a 13 px `--ink-3` line "Now calling · {counter} · {hall}" or "In service · …". Below it: the person's name 15 px 600, masked mobile 12 px `--ink-3`, the state badge, tags.
- **Context card** (touchpoint and pipeline entry, after a token is found): a bordered card inside the action area, header "{token} {number} · {name}" with the masked mobile at the right, body with the **visit trail** and a 12 px explanation line.
- **Visit trail**: a wrapping row of 24 px step chips (1 px `--line` border, `--sunk` fill, 6 px radius, 14 px, 28 px high) separated by 14 px `arrow-right` icons in `--ink-4`. The current counter's chip has a `--primary` border and `--primary-subtle` fill. Example: "Checked in 9:41 AM → Desk 2 · Leena, served 10:08 AM → Document check".

### 6.19 Stopwatch

Mono, `--t-fig-l` on the provider screen, 13 px 500 on pipeline cards. Format `mm:ss` under an hour, `h:mm:ss` from one hour. Under it a 12 px `--ink-3` caption ("grace ends at 03:00", "service time"). Ticks every second aligned to the second.

### 6.20 Queue row

48 px, 0 16 px padding, 10 px gaps, 1 px `--line` bottom border: token (figures 15 px 600, min 40 px wide), name (14 px, fills, ellipsis), label badges, tags, wait so far (mono 12 px 500 `--ink-3`, right, "38 min"), optional row action (small secondary button, e.g. "Move to Arjun"). The row being called or served has a `--primary-subtle` background. Rows offered by a prompt (the back-of-queue candidates) have a `#FFF8EC` background.

### 6.21 Dialog

- Centred horizontally, 56 px from the top of the viewport, on a `--scrim` overlay. Sizes: small 480 px, medium 640 px, large 760 px; on phones full width minus 16 px margins.
- 6 px radius, `--shadow-dialog`, white.
- Header 52 px: title `--t-h2`, close icon button at the right. Body 16 px padding, 14 px gaps. Footer: `--sunk` strip, 12 px 16 px padding, buttons right-aligned (Cancel secondary, then primary), optional 12 px helper text at the left.
- Focus is trapped; the first field or the primary button gets focus. `Esc` and the close button cancel. Clicking the scrim cancels only dialogs with no typed input.
- **Dialogs are only for**: Book token, Walk-in, the token screen, the booking-confirmed screen, read-back, the last-visit guard, the no-mobile countdown, overrun check before a token prints, message operators, cancel booking (reason), soft-cap override (reason), irreversible admin actions (`04` counter UX rules). Every other action happens in place with Undo.

### 6.22 Tooltip

Dark: `--ink` fill, white 12 px text, 6 px radius, 6 px 8 px padding, `--shadow-menu`, max 240 px wide. Appears after 300 ms hover or immediately on keyboard focus, disappears on leave. In the collapsed sidebar it appears to the right of the item with a 8 px gap. Shortcut keys show inside it as `kbd`.

### 6.23 Undo bar

- One at a time. Absolutely positioned at the bottom centre of the **workspace area** (not the window), 20 px from its bottom, above content (`z` 40).
- 48 px high, `#0E1726` fill in both themes (`#2A3442` in dark), white 14 px text, 8 px radius, `--shadow-toast`, 0 8 px 0 14 px padding, 12 px gaps: message ("Token 7 called again · recall 2"), countdown in mono `#B8C2D0` ("0:58"), then an "Undo" button (30 px, 1 px `#4A5568` border, white 600 text).
- Appears for 60 seconds after any state-changing action by this user (`04` counter UX rules). A new action replaces the bar and restarts the countdown for the new action.
- `Ctrl/⌘ + Z` triggers Undo while visible.
- After Undo: the bar shows "Undone" for 2 s, then disappears.

### 6.24 Toasts and the notifications panel

- Toasts confirm non-undoable completions (saved settings, exported file) and show errors from background actions. Bottom-right of the workspace area, 360 px wide, `--surface`, 1 px `--line`, `--shadow-toast`, 12 px padding, 16 px status icon, message, optional link. Auto-dismiss after 5 s (errors stay until closed). Max 3 stacked with 8 px gaps.
- **Notifications panel** opens from the bell: a 400 px panel anchored to the top bar's right edge, full height of the workspace area, white, 1 px `--line` left border, `--shadow-menu`. Header "Notifications" + "Mark all read" ghost button. Rows 56 px+: 12 px time column (mono), title 13 px 600, body 13 px `--ink-2`, unread rows have a 6 px `--primary` dot at the left. Provider-to-operator messages appear here and as a banner on the hall desk (`03` section 6).

### 6.25 Countdown confirm (fixed-delay dialogs)

For the last-visit guard (5 s, `05` #40) and booking without mobile (10 s, #6):

- Small dialog. The primary button is disabled and reads "{action} (5)" with the remaining seconds counting down once per second, then enables and reads "{action}".
- The safe choice ("Keep with Leena", "Cancel") is the secondary button and is enabled immediately.
- The warning is a warning banner inside the dialog body naming both providers and dates (`03` 7.5).

### 6.26 Read-back block

Inside Book token before Confirm: a 2-column definition list (labels 13 px `--ink-3`, values 13 px 500), with the mobile in mono, then the consent line (12 px `--ink-3`, from `07` privacy) and under it the tick "Read out and agreed", empty at first (D-0341). The footer helper text reads "Read the details back before you confirm."

### 6.27 Progress and fill bars

- Bar: 8 px high (10 px in side panels, 12 px on Live view), `--sunk` track with 1 px `--line` border, 2 px radius, fill in the relevant colour. Percentages and counts are always written beside or above the bar in mono.
- Percentage cell in tables: a 56 px bar followed by the percentage (mono 13 px 500, right-aligned in a 40 px slot).

### 6.28 Seat map (hall occupancy)

A grid of seats, 10 per row (so 40 seats = 4 rows), 4 px gaps, each seat a 1.4:1 rectangle, 2 px radius. Empty: `--sunk` fill with 1 px `--line`. Occupied: the hall's current fill-band colour. Seats over capacity are drawn as an extra row with a 1 px dashed `--bad` border. Under it a definition list: Fill ("58% · amber"), Peak today, Companions.

### 6.29 Bracket grid (Bookings)

- A grid: first column 150 px (provider name 13 px 500 + 12 px `--ink-3` line "9:00 AM–1:00 PM · 1 of 12 left"), then one equal column per 30-minute bracket of the shifts shown.
- Header row 40 px `--sunk`, mono 12 px `--ink-3` bracket start times.
- Each bracket cell is a button 52 px high: fill % in figures 14 px 600, "{n} booked" 12 px `--ink-3`, and a 4 px fill-band bar on its bottom edge. Hover `--sunk`; selected `--primary-subtle`.
- Selecting a cell fills the **why line** below the grid (`03` 3.3), 13 px `--ink-2` on `--sunk` with 1 px `--line`, 8 px 10 px padding: "**Leena, 9:00–9:30: 200% expected.** 2 booked × 92% show-up, about 3 walk-ins usual on Mondays, 0 still waiting from the half hour before. Capacity 1 (30 min ÷ median 13 min, less the usual 15-minute late start)."
- On phones the grid scrolls sideways with the provider column sticky.
- A legend sits in the filter bar: five 10 px squares with labels "quiet, 10–40%, 40–70%, 70–99%, full".

### 6.30 Charts

- Drawn with plain SVG or HTML (no chart library unless a report needs zoom; then use a pinned, tree-shaken library and log it). Charts render at their real pixel size and redraw on resize.
- Bars: flat fill, no rounded tops, no gradients, no 3D, no shadows. Value labels above bars in mono 12 px. Gap between bars at least 35% of bar width.
- Lines: 2 px, no markers except the last point (6 px dot) with its value label.
- Axes: no axis line on the value axis; light `--line` gridlines at round values (at most 5); category labels mono 12 px `--ink-3` under a 1 px `--line` baseline.
- Forecast vs actual: actual is a filled `--chart-1` bar; forecast is an outlined dashed box of the forecast height behind it.
- No pie or donut charts anywhere. Booking mix (report 3) uses one 100% stacked horizontal bar per provider, segments in `--chart-1` to `--chart-4` with the percentage written inside each segment wide enough to hold it and in a legend row below.
- Heat map (report 12): weekday rows × hour columns, cells 28 px high, fill `--primary` at opacity steps 0.08, 0.2, 0.4, 0.65, 0.9 for quintiles; the count in mono 12 px inside each cell (white on the two darkest steps).
- Every chart has a 14 px 600 title that states the finding where the screen spec gives one, a legend at the top right of its header, and a table view toggle ("Table" ghost button) that swaps the chart for its data table.

### 6.31 Empty, loading and error states

- **Loading**: the first load of a screen renders the shell, the panel frames and their headers immediately, with table bodies showing 6 placeholder rows of `--sunk` bars (no shimmer). Placeholders appear only if data takes longer than 150 ms. Re-reads after realtime messages never show placeholders; data swaps in place.
- **Empty**: section 6.14 for tables; lists use the same centred line. Counter screens with no one waiting: the big action is disabled with "No one waiting" and the queue panel shows "No one waiting for {counter}."
- **Error loading**: the panel body shows a danger banner "Couldn't load {thing}. Retrying…" and retries every 5 s; after 3 failures the text becomes "Couldn't load {thing}." with a "Retry" button.
- **Action error**: the triggering button returns to normal and an inline danger banner appears at the top of the panel with the server's message in plain words ("Leena's walk-in limit of 8 is reached. It is a hard limit."). Never a browser alert.

### 6.32 Avatar

Circle, sizes 24, 36, 72 px. Photo `object-fit: cover`, 1 px `--line-2` border. Fallback initials on `--primary-subtle` in `--primary`, 600, size 40% of the avatar.

---

## 7. Live data and feedback

- Every screen re-reads on its realtime message and every 20 seconds while visible, as `06` requires (D-0162). Re-reads never reset scroll, focus, typed text, open menus or selections.
- **Change flash.** When a re-read changes a row (new token, state change, count change), that row's background flashes `--primary-subtle` and fades over 1200 ms. New rows are inserted in sorted position; rows never animate their movement.
- **Counts** in nav pills, tabs and KPI cells update in place without flashing.
- **Optimistic UI is not used** for queue and token actions: the server confirms within the 500 ms budget, and the button shows its pending state meanwhile. (A wrong optimistic token number at a counter is worse than 300 ms of waiting.) The one exception is the offline front desk, which shows tokens from reserved numbers marked with a 12 px `--warn` "Offline" badge until replayed.
- **Stale data.** If the last successful read is older than 45 s, the footer line's "Updated" time turns `--warn` and the live chip shows "Reconnecting".
- **Sound.** Staff screens make no sound, except one short 440 Hz, 120 ms tone on the hall desk when a provider sends a message (once per message). Voice belongs to displays only.

---

## 8. Forms and validation

- Forms are single column on phones and two columns (equal) on wider screens, 12 px row gap, 16 px column gap. A field that needs width (notes, URLs, templates) spans both columns.
- Order fields as the user's task flows, never alphabetically.
- Validate on blur and on submit, never on each keystroke (except the mobile number's digit count). Server errors map back to their fields.
- Error summary: on submit with errors, a danger banner at the top of the form lists each error as a link that focuses its field.
- The submit button sits at the bottom right of the form, preceded by Cancel. Saving shows the pending state; success shows a toast "Saved" and leaves the user on the form.
- Unsaved changes: leaving a dirty form opens a small dialog "Discard changes?" with "Keep editing" (secondary) and "Discard" (danger). This is the only "are you sure" outside irreversible actions.
- Settings forms are generated from the registry (`05` section 4): each setting renders by type (switch, number with unit suffix, select, text, colour, time), shows its default as helper text ("Default: 3"), and shows a 12 px `--ink-4` "Inherited from organisation" line when the value comes from a higher level, with a "Set for this {location}" ghost button.
- Inputs that take minutes, counts or percentages show the unit as a suffix inside the field (`--ink-3`).

---

## 9. Devices and responsive behaviour

| Device | Rules |
| --- | --- |
| Counter PC 1366 × 768 | Sidebar expanded by default (1366 ≥ 1280). Every counter screen shows its big action, the current token and at least 8 queue rows without scrolling. |
| Manager PC 1920 × 1080 | Panels stretch; tables show more columns; nothing is centred in a narrow column. |
| 10-inch tablet 1024 × 768 landscape | Sidebar collapsed by default. Counter screens keep two columns (side column 320 px). Touch targets at least 40 px. |
| Tablet portrait 768 × 1024 | Sidebar collapsed. Two-column templates stack: action panel first, then the queue. |
| Phone 390 × 844 | Drawer navigation. One column. The provider and touchpoint screens are fully usable one-handed: the big action is full width, 64 px, kept inside the first screen; the queue follows below. Today is laid out for the phone first (section 10.10). Tables scroll sideways with a sticky first column, except lists marked "stack", which become 2-line cards on phones (line 1: key fields; line 2: meta). |

- Hover-only affordances are always visible on touch devices.
- Inputs are 16 px on phones.
- Landscape phones use the tablet layout's stacking.

---

## 10. Screens

Each screen lists: template, regions in order, content, the big action, secondary actions, keyboard, and states. Words in quotes are the generic or demo labels; real text comes from the label helper. Examples use the demo tenant (Advisors Arjun and Leena, Lounge, Desk 1, Desk 2, Document check, Device setup, Kit issue).

### 10.0 All {location_plural} (template C)

> **Now "Central dashboard" (D-0230).** A fixed sidebar item just above Settings, period switch above the KPI strip, a "Needs attention" insight list, and the comparison table and counter matrix below. D-0230 wins where it differs from the text below.

The home page for anyone who can see more than one location: an org super-admin of two or more, and any branch manager or viewer assigned to two or more locations. With one location there is nothing to compare: a super admin is taken to Today (D-0329). Nobody else sees it, in the menu or by URL (they go to their start page). It ignores the location selector: it always shows every location the user can see, side by side. The title is "All {location_plural}" and the breadcrumb is "{organisation} · {n} {location_plural}".

1. **KPI strip** (6 cells, organisation-wide, today): Visits today (context "{n} {location_plural} · +9 vs last {weekday}"), Waiting now (context naming the location with the most waiting), Median wait (context "best {location short name} 11 min"), Walked out (context naming the location with the most), {capture} (context change vs 4 weeks), TVs online ("5 / 6", context naming any offline TV and for how long, in `--bad`).
2. **Panel "{location_plural} today"**: one row per location: ID (figures `--ink-3`) and name (600) · Visits · Waiting now · Median wait (coloured: `--ok` at or under the organisation's median, `--warn` up to 25% over, `--bad` beyond) · 90th pct wait · Median service · Walked out · {capture} % · Busiest {hall} (fill-band square + %) · ghost button "Open" at the right. "Open" selects that location in the top bar and opens its Today.
3. **Grid** (grow):
   - 8 columns: panel **"Median wait by workspace, today"**, the comparison the owner asked for. Rows are workspaces, columns are locations, and a last column "Gap" shows the largest minus the smallest value in the row (`--bad` when 10 min or more, "—" when only one location has that workspace).
     - Workspaces are matched across locations **by counter name** (case and spacing ignored), so "Desk 2" at every location forms one row. Each row shows the counter name (600) and, under it in 12 px `--ink-3`, the type and what is measured plus the provider names on shift per location ("Service counter · Leena · Anjali · Teena").
     - Row order: front desks, service counters (natural sort), touchpoints, pipelines.
     - What each cell measures (fixed): service counter, check-in to first call (the wait time report's definition); front desk, check-in start to token printed; touchpoint, served time to the touchpoint tap; pipeline, order to ready. Median of today.
     - Each cell: a 8 px status dot (`--ok`, `--fill-amber` or `--bad`, against the organisation's median for that row's counter type) then the value ("21 min") in figures, right-aligned. A location without that counter shows "not at this {location}" in 12 px `--ink-4`.
     - Legend in the panel header: three dots with "at or under org median {n} min", "up to 25% over", "more".
     - Footer note explaining the matching and the measures in one sentence each.
     - Clicking a cell selects that location and opens that workspace.
   - 4 columns: panel **"Median wait, last 7 days"**: one row per location (short name, a 12 px bar scaled to the longest, the value in figures; bars over 25% above the organisation median in `--bad`, the rest `--primary`). Second section **"Top discipline flag per {location}"**: one list row per location with a count badge, the location name (600) and the flag and staff member in 12 px `--ink-3`.
4. Period: a segmented control in the "{location_plural} today" panel header switches the whole page between Today, 7 days and 4 weeks.
5. Phone: KPI strip 2 × 3; the locations table and the workspace matrix scroll sideways with the first column sticky; the 7-day panel stacks below.
6. More than 6 locations: the workspace matrix shows the 6 with the highest median wait first and a "Show all {n}" ghost button in its header; the table becomes sortable by any column.

### 10.1 Front desk (template A)

**Title** "{counter name}" ("Reception"), breadcrumb "Workspaces / Front desk".

**Main column, panel 1: today's visitors**

- Tabs, in this order, each with a count pill: "Booked, not checked in" (default), "Waiting", "In service", "{ready}" (pipeline orders ready for this branch), "Incomplete", "Checked out".
- Toolbar under the tabs (10 px 12 px padding, 1 px bottom border): search field (fills; placeholder "Search reference, mobile or name"), then secondary button "Walk-in" (`footprints`).
- Table per tab:
  - Booked, not checked in: Reference (mono) · {person} (600) · Mobile (masked per permission) · {provider} · {bracket} (mono, "10:30–11:00 AM") · Source ("Online" info badge for booking links, then the source in 12 px `--ink-3`) · row action **Check in** (primary, default size, always visible). Sort: bracket, then reference.
  - Waiting: {token} · {person} · {provider} · Checked in (mono time) · Waited (mono, live) · Ahead (count) · Labels and tags · row actions ghost "Reprint", ghost "Check out".
  - In service: {token} · {person} · {provider} · Called (time) · Service so far (live) · row action ghost "Reprint".
  - {ready}: {token} · {person} · Pipeline · Ready since · row action ghost "Reprint slip".
  - Incomplete: {token} · {person} · {provider} · Checked in · Left at · Reason ("Walked out", "Missed").
  - Checked out: {token} · {person} · Route (visit trail as text, wraps) · Visit length · Outcome badge.
- Footer line inside the panel (12 px, `--ink-3`): "Enter checks in the selected row. Read the details back before you confirm." and "6 of 6 shown".
- **Big action**: on this screen the big action is the row's **Check in**. The first row is selected by default; arrow keys move the selection; Enter checks in the selected row. This is the one counter screen where the main action lives in the table, because the front desk's job is choosing the right person.

**Main column, panel 2: checked in at this desk** (grow)

Last 5 tokens issued at this counter: {token} · {person} · {provider} · Checked in · Ahead · How (badges "Walk-in", "Booked", "Online", plus "Override" warning badge when a soft cap was overridden) · ghost "Reprint".

**Side column (360 px)**

1. Panel "{provider_plural} now" with meta "places left today": table {provider} (name 600 + counter 12 px `--ink-3`) · Waiting (red text when the wait-gap or overrun prompt is active for that provider) · Pre-book "4/10" · Walk-in "0/8" plus a danger "Hard" badge when a hard cap is reached · Online. Under the table, the hall fill bar: legend "Lounge 23 of 40 seats · 58%" and a 10 px bar in the fill-band colour.
2. Panel "Messages from {provider_plural}" (only when `03` #21 is on): list rows with time (mono) and sender name (600) over the message. Newest first, today only.
3. Panel "This desk today" (grow): definition list Check-ins, Walk-ins issued, Bookings made, Without mobile (red when above 0), Cap overrides, Offline {token_plural} left ("23").

**Check-in flow (all in dialogs)**

1. Optional read-back (the read-back block, 6.26), then the token is issued.
2. If the booked provider is off shift: a warning banner inside the check-in dialog "Leena is not on shift now." with option chips for providers on shift (each with waiting count and estimate) and a secondary button "{person} is leaving" (records "showed, declined another provider").
3. **Overrun check before printing** (`03` 5.3): a small dialog with a warning banner "Leena would finish at 1:28 PM, 13 min past the limit. Arjun can serve this {person} by about 1:00 PM." Buttons: secondary "Keep with Leena", primary "Give to Arjun". When no provider can, the primary becomes "Book Leena's next shift".
4. **Token screen** (small dialog, the only full-attention moment at the desk): title "Token issued"; the token number at `--t-token-xl`, centred; line "{person} · {provider} · {counter} · {hall}"; a row "People with this {person}" with a stepper (36 px buttons, mono 16 px value); the estimate line in a why block: "Estimated wait **about 20 to 30 min**. Printed automatically." Footer: secondary "Reprint" (`printer`), secondary "Send on WhatsApp" (`phone`), primary "Done". `Enter` = Done. The Undo bar appears with "Token 19 checked in".

**Walk-in** (`W`): the Book token dialog fixed to today (section 10.2) with the date step hidden and the bracket step replaced by the providers' walk-in places left. Its primary button is "Issue {token}". Hard cap: the provider's option chip is disabled with "Limit reached" on line 2. Soft cap: choosing it opens a reason field (required, 4 preset reasons as option chips plus free text) inside the dialog before Issue enables.

**Offline**: the offline banner (4.9); tokens issued show an "Offline" warning badge in the Waiting tab until replayed; Book token is disabled with the tooltip "Booking needs a connection". Opening the desk without a connection shows the kept offline page (06 §5).

### 10.2 Book token (dialog, large 760 px)

Opened from the top bar, `B`, the Bookings screen, or a touchpoint that allows booking. A single scrolling dialog with **numbered steps all visible** (no wizard pages), each step a row: a 24 px numbered circle (filled `--primary` with white mono number when complete, outlined when not) and the step content. Steps below an incomplete step are shown at 50% opacity and are not interactive.

1. **Mobile number**: country code + number fields (6.8). Under them: link "Book without mobile number" (12 px `--ink-3`, underlined) which opens the 10-second countdown confirm (6.25) and then sets an anonymous person.
2. **{person} under this number**: option chips, one per person ("Asha Mathew / last visit 12 Nov · Leena"), plus "+ Add person / name only" which reveals a name field in place.
3. **Date and {provider}**: a date chip row (Today, then the next 6 days with shifts, then a "Pick date" chip opening a calendar menu), then option chips per provider on shift that date: name / "9:00 AM–1:00 PM · 12 of 40 left". A provider at a hard pre-book cap is disabled with "Limit reached".
4. **{bracket}**: bracket chips (6.12) for every 30-minute bracket in the shift, coloured by fill. Under them, the why line for the selected bracket; when the selected bracket is red or black, the why line begins with the quieter suggestion in 600: "9:00–9:30 is full. 10:00–10:30 is quiet. Offer it?" followed by a small secondary button "Use 10:00–10:30".
5. **Read back**: the read-back block, shown when steps 1 to 4 are complete.

Footer: helper text "Read the details back before you confirm.", secondary "Cancel", primary "Confirm booking".

**Booking confirmed** (replaces the dialog content, small): caption "{booking_ref}" 12 px `--ink-3` centred, the reference at `--t-ref` mono centred ("DS-1207-024"), a definition list (person and masked mobile, when, provider), then footer buttons: ghost "Don't send", secondary "Send to another number", primary "Send on WhatsApp" (`phone`). If automatic confirmation is on and connected, a success line "Confirmation sent by SMS" appears above the footer.

### 10.3 Provider (template A, counter density)

**Title** "{counter} · {provider first name}", breadcrumb "Workspaces / Service counter".

**Banner row** (only when active): the overrun banner (warning): "At your current pace you finish about **33 min after** your shift ends (1:00 PM + 15 min limit)." with a secondary button "Message operators" (`message-square`). The pressure alert, when raised, uses the same slot (danger).

**Main column, panel 1: action panel**

- **Now region** (20 px padding, 1 px bottom border, two columns): left the current token block (6.18); right the stopwatch (6.19), right-aligned, with its caption ("grace ends at 03:00" while Called; "service time" while In service).
- **Action region** (20 px padding, centred column, 12 px gap): the big action (6.2), then a centred wrapping row of secondary buttons (counter size): "Finish and call next" (only while the big action is Call again or Move back and others wait), "Finish" (whenever somebody is at the counter and it is not the big action), "Direct {token}", "Tag", danger "Move back" (only while Called).
- **Big action state machine** (`03` section 6):

| State of current token | Big action | Secondary row |
| --- | --- | --- |
| None, queue not empty | "Call next" + hint "{token} 18" | Direct token, Tag |
| None, queue empty | disabled "No one waiting" | Direct token |
| Called, recall n < N, inside grace | "Call again" + hint "recall n+1 of N" | Finish and call next, Finish, Direct token, Tag, Move back |
| Called, recall = N | caution "Move back and call next" | Finish and call next, Finish, Direct token, Tag |
| In service (grace ended or direct), others wait | "Finish and call next" + hint "{token} 18" | Finish, Call again, Direct token, Tag |
| In service, nobody waits | "Finish" | Call again, Direct token, Tag |

- **Stats strip** (6.16) at the bottom of the panel.

**Main column, panel 2: served today at this counter** (grow): {token} · {person} · Called · Waited · Service · Went on to (neutral badges for each touchpoint or pipeline reached). Newest first.

**Side column: waiting for {counter}**: header meta "10 · oldest 38 min"; queue rows (6.20) in queue order. If out-of-order calling is allowed for this user (#58), each row shows a small secondary "Call" button on hover or focus, and choosing it logs an out-of-order call. If #17 is on, a second section "Other {provider_plural}" lists each provider and their waiting count.

**Direct token**: small dialog with an optional name field and primary "Issue D-token"; the new entry goes straight to In service.

**Message operators**: small dialog with the preset messages as full-width option chips (one tap sends) and a free-text field with Send.

**Keyboard**: Enter = big action. `N` = Finish and call next (secondary), `F` = Finish, `D` = Direct token, `M` = Message operators.

**Phone layout**: banner, then the now region stacked (token, then stopwatch left-aligned), the big action full width, the secondary buttons wrapping, the stats strip as 2 × 2, then the queue, then served today.

### 10.4 Hall desk (template B)

**Title** "Hall desk · {hall}", breadcrumb "Workspaces / {queue_operator}".

- **Prompt banner** (info) when the wait-gap or overrun prompt fires: "**Leena 130 min, Arjun 10 min.** Offer up to 5 from the back of Leena's queue. Ask each {person} before you move them." Buttons: primary "Start offering" (highlights the candidate rows and scrolls Leena's column to them), ghost "Dismiss".
- **Board** (9 columns of the grid): one queue column per provider on shift in this hall, ordered by counter name. Column header: "{provider}" 14 px 600 + 13 px `--ink-3` "{counter} · 10 waiting · ~130 min", and secondary "Call next" or "Finish and call next" and "Finish" buttons (for counters where operators may call, #26, and only on the shift that has the counter now). Body: the current token row (called or in service, `--primary-subtle`), then the queue rows. Candidate rows show "Move to {other provider}" small secondary buttons.
  - Under the queue, sub-sections in the same column: "Missed" (rows with a danger "2 cycles" badge; calling one requires typing its number in the column's 32 px "Call by number" field) and "Returning soon" (served tokens currently at a touchpoint or pipeline, each with a small secondary "Returning" button that opens a menu of "Returning from …" choices built from the organisation's counters).
- **Side panel** (3 columns): "{hall} occupancy" with the seat map (6.28) and the definition list; sub-section "{provider} pressure": one row per provider, name 600 + "10 of 12 waiting" mono, bar in the fill-band colour of their share; sub-section "Prompts today": list rows time + text.
- **Transfer**: "Move to Arjun" runs the last-visit guard first when a rule fires (countdown confirm, 6.25); otherwise it moves at once with Undo. The moved row disappears from Leena's column and appears in Arjun's at its original check-in position with a "Transferred" info badge, both rows flashing.
- **Provider messages** arrive as a warning banner above the board for 2 minutes ("Leena · 10:44 AM: No more walk-ins for me today") plus the notification.
- Keyboard: arrow keys move between rows and columns; Enter on a row opens its row menu (Call, Move to…, Returning, Tag, Check out).

### 10.5 Touchpoint (template A, counter density)

**Title** "{counter}", breadcrumb "Workspaces / Touchpoint".

- **Action panel**: a 64 px search field with a 24 px `search` icon and mono 32 px text, placeholder "{token} number", always focused, numeric keyboard on touch devices. As the user types, the context card (6.18) shows the matching checked-in token today (exact match on number, "S-23", "D-4" or "P-2"). Then the big action "Log visit" with hint "Enter". Secondary row: "Reprint {token}" (if #48 allows), "Book a future {token}" (if #32 allows).
- No match: the context card area shows "No checked-in {token} {n} today." in `--ink-3` and the big action is disabled.
- After Log visit: the field clears and refocuses, the Undo bar shows "Token 12 visit logged", and the row appears at the top of the side list.
- If the token was already logged here today: warning line in the card "Already logged at 10:21 AM." and the big action reads "Log again"; a second tap is recorded but credited once (`04` metric rules).
- **Side column**: "Today at {counter}" list: time (mono) · token (mono 600) · name over "credit: {provider}" (12 px `--ink-3`). Newest first.
- Phone: search field and big action full width at the top; list below.

### 10.6 Pipeline entry (template A)

**Title** "{pipeline} · Entry".

- Action panel: 64 px token search (as 10.5). Context card shows the visit trail (if #42 on) and "Last visits: 12 Nov · Arjun · 18 Oct · Leena" (if #43 on) and "Open orders: none today" or a list of open orders with their stage badges.
- Big action: "Send to {pipeline}". Secondary: "Issue P-{token}" (opens a small dialog: optional name, primary "Issue P-token"; prints like a normal token).
- Side column: "Orders today" table: {token} · {person} · Stage (badge: neutral for the first stage, info for middle stages, warning for Ready, success for Collected) · Sent (time).

### 10.7 Pipeline stages (template B)

**Title** "{pipeline} · Stages".

- Board: one column per stage, in order, equal width; the last column is the ready stage ("Ready for collection"). Column header: stage name + meta "1 · oldest 9 min" (the last column: "on TV 3 min").
- **Order card** (in columns, first in first out from the top): 8 px margin, 1 px `--line` border, 8 px radius, 12 px 14 px padding, 10 px margin, a 3-column grid: token (mono 22 px 600, spans 2 rows) | name 13 px 600 over a 12 px `--ink-3` line ("sent 10:40 AM") | stopwatch (mono 13 px, right) over the card's action button. Action per column: first stage "Start" (primary small), middle stages "Move to {next stage}" (primary small), the last stage before ready "Ready" (primary small), ready column "Collected" (secondary small).
- Under the board, a full-width panel "Collected today" (grow): {token} · {person} · Sent · Order to start · Start to ready · Ready to collected · Total (all mono, right). Footer note: "First in, first out. The stopwatch on each card counts from its last stage change."
- Ready prints the pickup slip automatically; the Undo bar offers Undo for 60 s.
- Phone: columns stack vertically, each collapsible, the ready column first.

### 10.8 Display preview (template C inside the shell)

Shows the selected TV exactly as rendered on the device (section 10.9), scaled to the panel width with its 16:9 ratio kept, plus a side panel: pairing status, heartbeat ("12 s ago"), bound counters, layout, privacy level, voice languages, and buttons secondary "Test voice", danger "Unpair" (irreversible, confirm dialog).

### 10.9 TV display (template G)

Always dark, full screen, 1920 × 1080 reference, scales to any 16:9 screen with `vw`-based sizes. No shell, no cursor, no scrollbars.

| Region | Spec |
| --- | --- |
| Background | `#0B111A` |
| Header bar | 5.6vw (min 64 px), `#0E1622`, 1 px `#1F2A38` bottom rule. Left: the location's logo (D-0102; 3.8vw tall, up to 16vw wide, shown as uploaded; none uploaded: no logo), then the organisation's name as the brand, Inter 600 2.2vw `#FFFFFF`, with the location name under it, 1.3vw `#8C9BAE`. Right: clock `hh:mm AM` (no seconds on TVs), Inter (figures) 500 1.9vw `#C7D1DD`. |
| Now calling (left, 56% width) | 28 px padding. Label "Now calling" in each visitor language separated by " · ", Inter 1.4vw `#8C9BAE`. Token number Inter (figures) 600, `clamp(96px, 14vw, 190px)`, white, tracking -0.05em. Destination counter name Inter 600 3vw `#F2C14E` (the only accent on the TV). Recall line "Recall 1" Inter 1.4vw `#8C9BAE`. |
| Next (right, 44%) | 1 px `#1F2A38` left rule. Label "Next". Five rows, 58 px (3vw) each, 1 px `#1F2A38` dividers: token mono 600 2.8vw white on the left, counter name (and "· Returning" when labelled) Inter 500 1.6vw `#C7D1DD` right-aligned. |
| Pipeline strip (bottom) | When pipelines share this TV (#46): 1 px top rule, a row per pipeline: stage names as labels 1.2vw `#8C9BAE` each followed by their token numbers mono 1.8vw white; the ready stage's tokens are `#F2C14E`. Hidden first column per #45. |
| A new call | The now-calling block swaps instantly; the token number area gets a 2 px `#F2C14E` outline for 6 s; no animation. Voice plays per `03` section 12. |
| Call announcement (D-0102) | On the side-by-side layout and the pipeline board, a new call also covers the board for 6 s: `rgb(11 17 26 / 0.88)` backdrop, a centred `#0E1622` box with a 2 px `#F2C14E` border and 8 px radius: "Now calling" label, token `clamp(120px, 16vw, 300px)` white, counter name 4vw `#F2C14E`. No animation. Only calls that the voice would play (no replay after a gap), with or without sound. |
| Announcement line (D-0102) | When the display has one: a 3.4vw (min 40 px) bar at the very bottom, `#0E1622`, 1 px `#1F2A38` top rule, text 1.7vw `#C7D1DD`. Still when it fits; when it does not, it scrolls right to left once every 28 s (still under reduced motion). |
| Pipeline board (D-0103) | Same split style as the side-by-side layout: one equal column per stage (first hidden per #45), each with the stage name Inter 600 3vw white and its count, then tokens Inter (figures) 600 4vw white, up to 12 then "+n". The ready stage column has a `#0E1622` background and its name and tokens in `#F2C14E`. Several pipelines stack, each with its name 1.4vw `#8C9BAE` above. A token newly ready is outlined and announced full screen for 6 s like a call, with the pipeline name as the label and the ready stage name under the token. |
| Offline | A 1.2vw `#C8372D` line in the header: "Reconnecting…". The last state stays on screen. |
| Masked names | When switched on: the first 3 letters plus "…" after the token, 1.6vw `#C7D1DD`. |
| Layouts (#22) | "Current calls + next five" (default, above); "Current calls only" (now-calling block full width, up to 3 current calls side by side); "Pipeline board" (one column per stage, full height).; "Two {counter_plural} side by side" (D-0102, key `columns_per_counter`): two equal halves with a 1 px `#1F2A38` rule between. Each half, 2vw × 3vw padding: counter name Inter 600 3vw `#F2C14E`; under it who serves there, Inter 500 2vw `#C7D1DD`; a rule; "Now calling" label; the token being served Inter (figures) 600 8.5vw white (2 px `#F2C14E` outline for 6 s on a new call there); "Recall n" when recalled; label "Next" and up to four rows 3.4vw high, token 2.8vw white. More than two counters: pairs by counter number, 10 s each, "1 / 2" in 1.2vw `#8C9BAE` at the bottom right. |
| Sound unlock | First load shows a centred 2vw prompt "Tap once to turn on sound" until tapped. |

### 10.10 Today (template C)

The owner's remote summary (`04` 5.1 owner summary). Built phone-first.

1. **KPI strip** (6 cells): Visits today (context "+4 vs last {weekday}"), Waiting now (context "10 for Leena"), Median wait (unit "min", context "90th pct 41 min"), {hall} now ("23 / 40", context "58% · amber"), {capture} (unit "%", context "+3 pts vs 4 wks"), Walked out (context "{token} 4, waited 52 min"). With several halls, the hall cell shows the fullest hall.
2. **Grid** (grow):
   - 8 columns: panel "{provider_plural} on shift": table {provider} (600) · Counter · Served · Waiting · Median today · 30-day · Target · Projected finish (mono; red when past the limit) · Status (success "On pace" or warning "Overrun 33 min"). Same panel, a second section "Check-ins per half hour": forecast vs actual bars (6.30) for every bracket of today's opening hours, legend "Actual" and "Forecast".
   - 4 columns: panel "Discipline flags today" (header ghost button "Report"): the top 3 flags as list rows, each with a count badge (danger for no-mobile bookings and guard overrides, warning for the rest), staff name 600 · counter, and a 12 px line naming the flag. Second section "Prompts raised" with meta "3 today": time + text rows.
   - 12 columns: panel "{capture} by {provider}, today": table {provider} · Served · one percentage column per touchpoint and pipeline at the location · Any onward · vs 4 weeks (mono, `--ok` when up, `--bad` when down).
3. Phone: KPI strip 2 × 3, then the providers table as stacked cards, then flags, then onward visits as stacked cards.

### 10.11 Live view (template C)

1. KPI strip: Check-ins (since opening), Waiting (context "{n} halls"), In service, Pipeline open (context "1 ready"), TVs online ("2 / 2", context "heartbeat 12 s ago"), Prompts (context "1 open").
2. Grid: 7 columns "Queues" table: {provider} · Counter · Waiting · Projected wait · Median · Finish (red when past the limit) · TV (badge). 5 columns "{hall_plural}": one block per hall with name 600, "23 / 40 · 58%" mono right, and a 12 px fill-band bar; then the band legend.
3. 12 columns "Event log" (grow): Time (mono with seconds) · Event · {token} · Counter · By · Detail (12 px `--ink-3`), newest first, 50 rows, live-inserted at the top with the flash. Names of visitors never appear in this log (by id only per `07`; the Detail column uses tokens and staff names). A last column holds "Correct" on each line that can be taken back, for whoever may (D-0476).
4. Viewer role: names hidden everywhere, tokens only.

### 10.12 Bookings (template D)

1. Filter panel: a date button (`calendar` + "Mon, 07 Dec 2026") opening a calendar menu, a date chip row (Today and the next 5 days with shifts; the selected one is an option chip in selected state), a flexible spacer, the fill legend.
2. Same panel: the bracket grid (6.29) for every provider with a shift on that date, then the why line.
3. Table panel (grow), header "Bookings for {date}" with meta count and primary "Book {token}": Reference · {person} · Mobile · {provider} · {bracket} · Source (Online badge for links) · Booked by (staff name or "—" for links) · Booked at (mono). Row click opens a booking side sheet (a 400 px right-hand panel with the same style as the notifications panel) with details and buttons: secondary "Move", danger "Cancel booking" (reason dialog). Default sort by bracket.
4. Cancelled-shift call list (`03` section 2): when a shift on the date is cancelled, a danger banner above the grid "Leena's shift is cancelled. 6 bookings need a call." with primary "Open call list"; the list is a dialog table: name · masked mobile · "Send on WhatsApp" secondary · "Reached" checkbox.

### 10.13 Visitors register (template D)

Filter panel: search field (mobile or name) and a 12 px note "{Person_plural} of your {location_plural}. Type the full mobile number to find someone from another {location}.". Table (grow): {person} (600) · Mobile · {household} size · Visits · Last visit (date) · Last {provider} · {location}. Row click opens a side sheet: persons under this contact, visit history (date, location, route), message consent history, and (for `contacts.manage`) buttons "Merge", "Edit name", "Data request" (opens the export or removal flow from `07`, irreversible removal confirms). Viewer role cannot open this screen.

### 10.14 Reports (template E)

- **Sub-nav** (240 px panel, 6 px padding): the 16 reports from `04` section 5 in their numbered order, each a 40 px button: number (mono 12 px `--ink-4`, 20 px slot) + name 13 px. Selected: `--primary-subtle` fill, `--primary` text 500. A separator after report 2 (the two value reports first).
- **Content panel**: header with the report name and secondary "Export CSV" (with a toast "Export ready, audited" and the file download). Filter bar: period select (Today, 7 days, 4 weeks default, 3 months, Custom range up to 370 days opening a two-month calendar menu), {location} select (current, any assigned, "All {location_plural}"), {provider} select, weekday select, hour range select, "Group by {location}" switch, and at the right a 12 px note "Medians first · figures recomputed from the event log".
- Then the report's main table, then its chart (each with the Table/Chart toggle), then a footer note explaining the metric rule from `04` 5.1 in one or two plain sentences.

| # | Main table columns | Chart |
| --- | --- | --- |
| 1 Onward visits | {provider} · Served · one % column per touchpoint and pipeline (bar + %) · Any onward · Change vs previous period; a last row "Before any service" with raw counts | Weekly "Any onward" grouped bars per provider, last 8 weeks |
| 2 Data discipline | Staff member · Role · No-mobile bookings · Overrides · Undos · Out of order · Guard overrides · Corrections · Buffer refusals; values above the location's median for that column in `--bad` | Small multiples: one horizontal bar list per flag, top 5 staff |
| 3 Booking mix | {provider} · Pre-book · Walk-in · Direct · Booking link · P-series (count and %) | 100% stacked horizontal bar per provider |
| 4 Booking lead time | Lead-time bucket (same day, 1, 2–3, 4–7, 8–14, 15+ days) · Bookings · % | Histogram bars |
| 5 Arrival against the shift (D-0325) | {provider} · Booked visits · Before · During · After the shift · Share during · From its start (median, mean) | 100% stacked bar per provider: before, during, after |
| 6 Service time | {provider} · Median · Mean · Today · 30 days · Target · vs target | Median per weekday, grouped bars, target as a dashed line |
| 7 Wait time | {provider} · Median · 90th pct · by hour columns | Line per provider across hours |
| 8 Turnaround | Visit route · Visits · Median turnaround · 90th pct | Bars by route (top 10) |
| 9 Pipeline stages | Pipeline · Order to start · Start to ready · Total · Ready to collected · Busiest hour · Fastest · Slowest | Stacked horizontal bar per pipeline showing stage medians |
| 10 Lost visits | {provider} · No-shows · Declined another provider · Missed · Walked out · Total | Stacked bars per day |
| 11 Bookings by source | Source (counter, user, link label) · Bookings · Show-ups · Show-up % | Horizontal bars sorted by bookings |
| 12 Peak heat map | (the chart is the main view) Weekday × hour check-in counts | Heat map (6.30) |
| 13 Transfers | {provider} · Transfers out · Transfers in · Prompt offers · Accepted · Guard warnings overridden (by user, expandable rows) | Bars out vs in per provider |
| 14 Display uptime | Display · Online % · Offline minutes · Longest outage · Last offline | Timeline bar per TV per day (online `--ok`, offline `--bad`) |
| 15 Expected against actual arrivals (D-0325) | {provider} · Hours · Expected · Came · Off per hour | Off per hour by {provider}; Today shows expected (dashed outline) and actual (filled) bars per hour |
| 16 Walked out | {token} · Date · {provider} · Waited before leaving · Hour | Bars by hour |

- Viewer role sees no names: staff and visitor names are replaced by ids or roles ("Front desk user 3"), as `04` requires.
- Phone: sub-nav becomes a select at the top; tables scroll sideways with a sticky first column; charts stay above their tables.

### 10.15 Settings (template E)

- **Sub-nav** sections in this order (numbered 01–16): {location} ("Centre"), {hall_plural}, Counters, {pipeline_plural}, {user_plural} (was Staff, D-0109), Roles, {provider_plural}, {shift_plural}, Displays, Words, Booking links, Messaging, Prints, Tags, Privacy, Audit log. Organisation-level sections (Words, Messaging, Roles, Booking links, Privacy, Audit log) carry a 12 px `--ink-4` "Organisation" line under their name.
- **List sections** (Halls, Counters, Pipelines, {user_plural}, Roles, Providers, Shifts, Displays, Booking links, Tags): header with the section name, meta "{location name} · every change is audited", primary "Add {thing}". A table of the records (columns below), ghost "Edit" per row. Add and Edit open the record's form in a 560 px right-hand side sheet (header, generated form, footer Cancel / Save), never a new page.

| Section | Table columns |
| --- | --- |
| {hall_plural} | Name · Seats · Counters · TVs |
| Counters | Name · Type · {hall} · Who may work here · Who calls (#26) · Display |
| {pipeline_plural} | Name · Stages (as a trail) · Entry counters · Capacity · Version |
| {User_plural} | Name · Employee ID (mono) · Role · {location_plural} · Starts on · Counters · Status badge · Last sign-in. The side sheet has two tabs: Details, and Access and start page (the start page picker and a live summary of what the role allows), D-0110 |
| Roles (editor) | A role opens as a full-width editor in the section, not a side sheet (owner request, D-0109): name, description, where it applies, permissions grouped by area with switches and plain explanations, and a "What this role can do" summary. The list shows Role · Access and where · {User_plural}. Roles can be duplicated, started from a template, and compared side by side |
| Roles | Role · Based on template · Users · Changed |
| {provider_plural} | Name · Target (min) · Prefix · {location_plural} · Linked user |
| {shift_plural} | a week grid (rows {provider}, columns Mon–Sun) of shift cells "9:00 AM–1:00 PM · Desk 2 · 12/8/4", plus toolbar buttons "Copy last week", "Upload sheet", "Patterns" |
| Displays | Name · Status (Online/Offline badge + heartbeat) · Counters · Layout · Privacy |
| Booking links | Label · Scope · Link (mono, with a Copy button) · On/off switch · Bookings this month |
| Tags | Colour square · Name · Used today |

- **Form sections** ({location}, Messaging, Prints, Privacy) render the registry form (section 8) in a two-column layout with grouped sub-headers. Prints shows a live 72 mm preview of the token and the pickup slip at the right that updates as switches change.
- **Words** (`02` 5.2): table Key (mono 12 px `--ink-3`) · Generic value · Your value (inline input) · one column per visitor language (inline input) · Source badge ("Pack" neutral or "Override" info) · ghost "Reset to pack". A search field filters keys. Saving is per row (Enter or blur), each with a toast.
- **Audit log**: filter bar (date range, action, resource, user, record id), table Time · Staff member · Action · Resource · Record (mono id) · IP, 100 rows a page, row click opens the diff in a side sheet as a two-column before/after table.
- **Shift upload**: a side sheet with a file drop area (1 px dashed `--line-2`, 120 px tall, "Drop the weekly sheet here or choose a file"), then the validation result table: Row · Column · Problem; nothing is saved while any row fails (`03` section 1).

### 10.16 My profile (template F)

Reached from the profile row or the Settings row (for users without settings). Two panels:

- **8 columns, "My profile"**, meta "Shown at the bottom of the menu":
  - Photo row: 72 px avatar, secondary "Upload photo" (accepts JPG or PNG up to 2 MB, square-cropped in a crop dialog with a circular mask and a zoom slider), ghost "Remove photo", helper "Square JPG or PNG, at least 160 px."
  - Form: Full name, Employee ID (mono; this is the value shown under the first name in the sidebar), Username (read-only), Sign-in email (read-only unless org super-admin), Phone (optional, E.164 field), Role (read-only), {location_plural} (read-only), Counters (read-only).
  - Footer: Cancel, primary Save. On save the sidebar profile row updates immediately.
- **4 columns, "This device"**: Appearance (a segmented control Light | Dark, saved to the user's profile, the same choice as the top-bar theme switch), Menu ("Expanded · press [ to toggle"), Clock ("{location} time, {zone}"), Printer status, Offline {token_plural} reserved ("23"), and a ghost "Keyboard shortcuts" button opening the shortcut sheet.
- Who may edit what follows `07` 3.7; read-only fields render as disabled inputs.

### 10.17 Sign in (template J)

- `--canvas` page, centred 400 px card (white, 1 px `--line`, 12 px radius, 24 px padding), the QuDesk wordmark above the card (this is the one place the product name is prominent, 20 px Inter 700 `--ink`), and below the card a 12 px `--ink-4` line "QuDesk · {year}".
- Step 1: Username or email field, primary full-width "Continue". Step 2: password or one-time code field (6 boxes, mono 24 px, auto-advance, paste fills all), primary "Sign in", ghost "Send a new code" (enabled after 30 s with the countdown shown).
- Errors as inline field errors. No illustrations, no marketing copy.

### 10.18 Public booking link (template H)

Phone-first, always light, the organisation's logo at the top (40 px tall), location name below it (15 px 600), a 480 px max single column, 16 px page padding, 16 px inputs.

1. Mobile number, 2. One-time code (only when on), 3. Name, 4. Date (chips), 5. {provider} (option chips with "online places left"), 6. {bracket} (bracket chips with colours only, no counts, plus the quieter suggestion line), 7. consent line (12 px) and the Turnstile widget, then primary full-width 48 px "Confirm booking".

Each step is a section with a 13 px 600 numbered heading; completed sections collapse to one summary line with an "Edit" link. Success page: "Your booking is confirmed", the reference at `--t-ref`, the date, time and provider, and a full-width primary "Send to my WhatsApp" (wa.me). All visitor-facing strings come in the visitor's chosen language (a language switch, a segmented control "English | മലയാളം", sits at the top right).

### 10.19 Print templates (template I)

80 mm paper, 72 mm printable width, black only, no external assets, Inter embedded as a subset in the print page.

**Queue token** (fields each switchable per #59; order fixed):

```
[logo, max 40 mm wide, 12 mm tall]
{organisation name}            11 pt 600, centred
{location name}                 9 pt, centred
──────────────────────────────  0.3 mm rule
{TOKEN}                         9 pt caps-free label "Token" in each visitor language
23                              Inter (figures) 600, 48 pt, centred
{counter} · {hall}             11 pt 600, centred
{provider}                      10 pt, centred
Approx. wait: 20–30 min        10 pt, centred (#60)
──────────────────────────────
Fri, 04 Dec 2026 · 09:41 AM     9 pt mono, centred
[QR 22 mm, when #66 on]
{footer text}                   8 pt, centred
```

**Pickup slip** (#61 to #63): same header; then "{ready}" label, the token at 40 pt mono, "{pipeline}", the person's name (the only print that carries a name, `07`), "Received" and "Ready" with date and time, and "Took" when #62 is on (D-0400), the instructions text, QR, footer.

### 10.20 Product Admin Console (tier 0)

**Replaced by D-0370:** plain pages without a shell, colours, logo or scripts, on an address of their own. The rest of this section is history.

Same shell, its own menu (section 4.3), same components. Organisations list (template D): Name · Slug (mono) · Plan · {location} count · Status badge · Created. Onboarding is a form page (template F) with the label overrides step as an editable two-column table. Support access shows the danger banner (4.9) inside the tenant's app while active.

---

## 11. Copy and content style

- Plain words, sentence case, no exclamation marks, no "please" in buttons, no "Oops", no emoji.
- Buttons are verbs naming the result: "Check in", "Call next", "Log visit", "Send to Kit issue", "Confirm booking". Never "OK" or "Submit".
- Every tenant noun comes from the label helper with placeholders (`02` 5.1). This file writes them as `{provider}` or as demo words.
- **Numbers**: grouped by the organisation's locale (Indian grouping for India: 12,345 and 1,23,456). Percentages without decimals on screen ("44%"), one decimal in CSV exports.
- **Durations**: under an hour "13 min"; from an hour "2 h 10 min"; stopwatches `mm:ss`. Ranges "about 20 to 30 min" in sentences, "20–30 min" on prints.
- **Times**: 12-hour "9:41 AM" in tables and sentences (no leading zero), "09:41:32 AM" only in the top-bar clock and event logs; 24-hour when the organisation picks it.
- **Dates** follow the date format of the {location} everywhere, date boxes included (D-0330): whole ("Fri, 04 Dec 2026", "04/12/2026"), or day and month where the year is clear ("04 Dec", "04/12"). The online booking page and messages write the month as a word.
- **Ranges of time**: "9:00–9:30 AM", "11:30 AM–12:00 PM" (an en dash, no spaces).
- **Tokens**: the number alone in lists ("23"), "{token} 23" in sentences, prefixes as stored ("D-2", "P-1", "S-23").
- **Masking**: "•••• 4821" (four bullets, a space, the last four digits).
- **Empty states** say what is empty and what fills it: "No one waiting for Desk 2."
- **Errors** say what happened and what to do: "Leena's walk-in limit of 8 is reached. Book her next shift instead."
- The product name "QuDesk" appears only on the sign-in page, and the document title suffix on the sign-in page. Everywhere else the tenant's identity leads.

---

## 12. Accessibility

- Meets WCAG 2.2 AA. Every text and icon colour pair in sections 2.1 to 2.6 meets 4.5:1 (3:1 for 18 px+ figures and icons); CI checks the token pairs with a contrast unit test.
- Every interactive element is reachable by keyboard in visual order, with the 2 px `--primary` focus ring (never removed).
- Target size at least 32 × 32 px on desktop and 40 × 40 px on touch devices (`pointer: coarse`).
- Landmarks: `nav` (sidebar, labelled "Main menu"), `header` (top bar), `main` (workspace area). Each page has one `h1` (the top-bar title).
- Live regions: the Undo bar and toasts are `role="status"`; error banners `role="alert"`. The clock is `aria-live="off"` (it must not be announced every second).
- Tables use real `table`/`th` markup with `scope`. Sortable headers are buttons with `aria-sort`.
- Dialogs: `role="dialog"`, `aria-modal`, labelled by their title, focus trapped and returned to the trigger on close.
- Colour is never the only signal: every fill band and status shows text.
- Respect `prefers-reduced-motion` (2.11) and browser zoom to 200% without loss of function (the shell collapses as at narrower widths).

---

## 13. Performance as experienced

- First paint of the shell and panel frames under 300 ms on the counter PC; data within the 500 ms budget (`07`).
- Fonts are preloaded and use `font-display: swap` with metric-matched fallbacks (`next/font` adjusts), so text never jumps.
- Never block the interface while a re-read runs.
- Images: the logo and avatars are served resized (logo 2× of display size, avatars 72 px and 144 px) from Supabase Storage with long cache headers.
- No client-side chart or UI library over 30 KB gzipped without a decision-log row.

---

## 14. Implementation

### 14.1 Token file

`app/styles/tokens.css` holds every token in sections 2.1 to 2.13 as CSS custom properties, the dark overrides under `@media (prefers-color-scheme: dark)`, and the tenant theme colour injected server-side as an inline `style` on `<html>` (`--primary: #…`) computed per organisation and cached with the tenant settings loader.

### 14.2 Tailwind mapping

`tailwind.config.ts` maps tokens and removes the defaults, so off-system values cannot be used:

- `theme.colors`: only `canvas, surface, sunk, ink, ink-2, ink-3, ink-4, line, line-2, primary, primary-hover, primary-subtle, primary-border, ok, ok-bg, warn, warn-bg, bad, bad-bg, fill-green, fill-blue, fill-amber, fill-red, fill-black, chart-1..4, white, transparent, current`, each `var(--token)`.
- `theme.spacing`: `0, 1 (4px), 2 (8px), 3 (12px), 4 (16px), 5 (20px), 6 (24px), 8 (32px)` plus the fixed component sizes as named keys (`sb: 256px, rail: 64px, top: 60px, side: 360px, subnav: 240px`).
- `theme.fontSize`: only the scale in 2.7, by token name (`caption, small, table, body, counter, h3, h2, h1, fig-s, fig-m, fig-l, ref, token, token-xl`).
- `theme.borderRadius`: `none, control 6px, panel 8px, dialog 12px, full`.
- `theme.boxShadow`: `none, menu, dialog, toast`.
- `theme.fontFamily`: `sans` (Inter stack) and `ml` (Noto Sans Malayalam). A `figures` utility class adds the tabular-figures feature settings.

### 14.3 Component inventory

Build these in `components/ui/` with the names below, each with a usage story in an internal `/dev/ui` page (only on preview deployments, never in production) that renders every variant and state:

`AppShell, Sidebar, SidebarHeader, NavItem, NavGroup, WorkspaceItem, SidebarFooter, ProfileRow, TopBar, Clock, LocationPicker, LiveStatus, DeviceChip, NotificationBell, NotificationsPanel, ShellBanner, Button, BigAction, IconButton, Chip, Badge, Tag, CountPill, TextInput, MobileInput, SearchInput, Select, Menu, Checkbox, Radio, Switch, Segmented, OptionChip, BracketChip, Tabs, DataTable, Pagination, KpiStrip, StatsStrip, Panel, PanelHeader, PanelSection, Banner, DefinitionList, ListRow, QueueRow, TokenBlock, ContextCard, VisitTrail, Stopwatch, Stepper, Dialog, SideSheet, CountdownConfirm, ReadBack, UndoBar, Toast, Tooltip, Kbd, ProgressBar, PctCell, SeatMap, BracketGrid, WhyLine, BarChart, LineChart, HeatMap, ForecastBars, EmptyState, Placeholder, ErrorState, Avatar, PrintToken, PrintSlip, TvScreen`.

- Every component takes its words through props that come from the label helper; none contains a literal tenant noun (the words CI check covers `components/`).
- `DataTable` is the only table. `Dialog` is the only modal. `Banner` is the only inline alert.

### 14.4 Shell implementation notes

- `AppShell` is a server component reading the user context, labels, settings and assignments once (React `cache()`); the sidebar's active state comes from the route segment on the server.
- Sidebar collapse state: read from a cookie (`qd_nav`) set when the user toggles, so the server renders the correct width with no flash; mirror in `localStorage` only for the workspace group's open state.
- The workspace area is the scroll container: on route change, a client effect sets `scrollTop = 0` on it before paint (`useLayoutEffect`), and Next's default window scroll restoration is disabled for signed-in routes.
- The clock is a client component that renders the server time string on first paint (in the location's zone) and then ticks locally, aligned to the second; it never calls the server.
- Count pills and KPI figures subscribe to the same realtime channels as their screens; the sidebar subscribes to a narrow "counts" channel for the current location.

### 14.5 Visual regression

Playwright screenshot tests (on CI, against the seeded demo worked day frozen at 10:46 AM with the clock mocked) for every screen in section 10 at the five reference viewports in 2.12, in light and dark, with the sidebar expanded and collapsed where it applies. A diff over 0.1% fails CI unless the snapshot is updated in the same pull request with a decision-log row.

---

## 15. UX acceptance checks

Each is a Playwright test or a scripted manual check recorded in `docs/progress.md`. All must pass before the build is done.

**Shell**

1. At 1366 × 768 the sidebar is 256 px, the top bar 60 px, and the QuDesk logo is visible at the top left.
2. The sidebar nav scrolls on its own: with 30 workspaces, scrolling the nav moves only the nav; the workspace area, header, Settings row and profile row stay still.
3. Scrolling the workspace area never moves the sidebar.
4. `[` and the collapse button switch between 256 px and 64 px; the choice survives a reload; labels show as tooltips when collapsed; the logo mark stays visible.
5. Workspaces are indented sub-items under "Workspaces", with the tree line, codes when collapsed, and live counts.
6. Clicking a workspace opens it with the workspace area at scroll position 0, including when it was scrolled before, and focuses its main field.
7. The profile row shows the photo, the first word of the full name and the employee ID; changing the employee ID in My profile updates it without reload; with no photo, initials show.
8. Sign out sits in the profile row, is always visible, signs out at once with no confirmation (and only waits when offline actions are queued).
9. Settings sits directly above the profile row and does not move when the nav scrolls.
10. The top bar shows the date and the time with seconds in 12-hour format with AM or PM, in the location's zone, ticking every second without layout shift, on every signed-in screen; changing the device's time zone does not change it.
11. Under 768 px the sidebar is a drawer, the logo mark sits in the top bar beside the menu button, and the clock still shows seconds.

**Layout**

12. On every screen at 1366 × 768 and 1920 × 1080, no band of empty canvas taller than 16 px appears below the last panel while the content is shorter than the viewport (the grow block fills it).
13. Panels in the same row end on the same bottom line.
14. No horizontal page scroll at any reference viewport; wide tables scroll inside their panel.
15. Every figure, time and token number renders in Inter with tabular figures; no monospaced font is loaded.

**Counter screens**

16. Each counter screen has exactly one big action, and it is never Skip, Move back alone, Missed or Delete.
17. Enter performs the big action; the Undo bar appears for 60 s at the bottom centre of the workspace area and Undo restores the previous state on screen and on the TV.
18. The provider's big action follows the state table in 10.3 exactly, including the caution colour for "Move back and call next".
19. At 1366 × 768 the provider screen shows the token, the big action and at least 8 queue rows without scrolling.
20. The touchpoint field is focused on load and after each Log visit; a scanner or keyboard can log 10 tokens in a row with Enter only.
21. The last-visit guard's confirm button is disabled for 5 s with a visible countdown; the no-mobile booking form unlocks after 10 s.

**Data display**

22. Fill bands use only the five fixed colours with their percentages written; no tenant setting changes them.
23. A realtime change flashes the changed row once and does not move scroll, focus or typed text.
24. Phones are masked as "•••• 4821" for roles without full-phone permission, and never appear on the TV, prints or exports.
25. The viewer role sees no names on any report or the live view.

**Look**

26. No gradients, no shadows on resting surfaces, no emoji, no radius other than 6, 8, 12 px, full pills and circles, no font other than Inter and Noto Sans Malayalam (lint and a computed-style crawl over every screen).
27. A tenant theme colour changes only primary-coloured elements; a colour failing 4.5:1 against white is refused.
28. The theme switch changes light and dark at once, the choice follows the user to another device, a first sign-in follows the device, and every token pair passes the contrast test in both themes.
31. A user with several locations can select only one location at a time in the top bar; switching changes every screen's data and the Workspaces list.
32. A user with several locations lands on All {location_plural}; a single-location user never sees it.
29. The TV renders at 1920 × 1080 and 1280 × 720 with the token number at least 14vw tall and no scrollbars.
30. The token print and pickup slip fit 72 mm with no clipped text at the longest demo names.

---

## 16. Reference prototype

The prototype (`prototype/index.html`, published as "QuDesk Prototype") shows the shell, Today, front desk, hall desk, both service counters, both touchpoints, pipeline entry and stages, Live view, Bookings, the register, Reports (onward visits, data discipline), Settings (counters, shifts, words, staff), My profile and the TV, with working Book token, check-in, Call again / Move back state machine, transfer guard countdown, Log visit, Undo bar, sidebar collapse and the ticking clock. It is a reference for look and behaviour only; its code is not production code and its sample data is made up.
