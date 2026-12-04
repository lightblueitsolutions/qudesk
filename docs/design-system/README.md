QuDesk runs queues and multi-stop visits at one or many locations and measures how long every stop takes. It is rented by businesses in any industry, so this system has two layers: a fixed **QuDesk identity** (indigo, the queue-line mark, the wordmark) and a **tenant layer** that each business recolours and relabels. Build every screen so it stays correct when the tenant's colour, logo and words are dropped in.

## Principles

- **Calm, corporate, quietly efficient.** Flat surfaces, hairline borders, one accent. No gradients, no illustrations, no emoji.
- **Dense for staff, huge for visitors.** Staff and manager screens are open all day: use `body` (14px) and compact rows. Waiting-room screens and ready boards are read across a room: use `tv-ticket`, `tv-list`, `tv-clock` on `surface-tv`.
- **Keyboard first at counters.** Every counter action has a key, a visible focus ring and a feedback toast after each press.
- **Industry-neutral.** Example text uses only Counter 1, Desk A, Service point 2, Waiting area 1, Visitor 001, Location A, ticket A-030. No icons or imagery that suggest a kind of business.
- **Symmetric and orderly.** Left navigation, top bar with the location clock on the right, content on a 4px grid.

## Content fundamentals

- **Every visible word is a label.** Write UI strings as placeholders — "Call next {ticket}", "Go to {counter}", "Last seen at {counter}". Never bake a default word into a layout: allow 40% longer and 30% shorter text, and other languages.
- Sentence case everywhere ("Call next", "Waiting area 1"); uppercase only through the `overline` style.
- Address the visitor as "you" on public pages ("You are 4 ahead"). Staff screens state facts, not instructions ("A-030 recorded at Desk A").
- Durations are worked out, never typed: write "12 min", "6 min 40 s", "1 h 12 min". Times are the location's time with seconds, 12-hour by default ("10:42:07 AM"), 24-hour on request ("10:42:07").
- Privacy: never show phone numbers on public screens or to agents; desk staff see only the last 4 digits. Names on screens are opt-in; default to the ticket number alone.

## Colour

- **QuDesk Indigo `qd-brand` (#4F46E5)** belongs to QuDesk: the logo, the Powered-by mark, the sign-in page. It never changes per tenant.
- **`tenant-brand`** drives primary buttons, active navigation, focus and selection. It defaults to indigo and is replaced at runtime by the tenant's colour, with `tenant-brand-hover`, `tenant-brand-subtle`, `tenant-brand-text` and `text-on-brand` derived to keep 4.5:1. Never hard-code indigo in product UI — always use the tenant tokens.
- Neutrals are cool slate. Page `surface-page`, panels `surface`, popovers `surface-raised`, table headers and wells `surface-sunken`. Text `text` / `text-secondary` / `text-muted`, all ≥4.5:1 on those surfaces in both themes.
- **Wait bands are the core signal and are never decoration.** `band-1` green (under 10 min), `band-2` amber (10–30), `band-3` dark red (30–60), `band-4` black (over 60), each with its `on-band-*` text. The tenant can change limits and colours, so a band is always a pill with the minutes written in it — colour is never the only cue. Never use green, amber, red or black as a brand or decorative colour.
- Status families: `success`, `warning`, `danger`, `info` (each with `-subtle`), screen link `link-ok` / `link-warn` / `link-down` (always with a word), alert defaults `alert-red` ("Taking too long") and `alert-blue` ("Help needed").
- Charts use `chart-1`…`chart-4`; heat maps step through `qd-indigo-50` → `qd-indigo-900`.
- Themes: **Light** (default) and **Dark**. `surface-tv`, `text-tv` and the printed ticket stay the same in both.

## Typography

- **Manrope** (`display`) for headings, ticket numbers, KPIs, clocks and the wordmark. **Public Sans** (`sans`) for everything you read: body, labels, tables, forms. System mono (`mono`) only for pairing codes and audit IDs.
- Ticket numbers, clocks, durations and table figures always use tabular figures (`.qd-num`, `font-variant-numeric: tabular-nums`) so digits do not jump as they tick.
- Staff screens: `h1` page title, `h3` card titles, `body` text, `label` for form labels and buttons, `caption` for timestamps. Big counter actions use `button-lg`.
- Visitor screens: `tv-ticket` for now serving, `tv-list` for the queue, `tv-clock`; public phone pages use `body-lg`.

## Layout, spacing and shape

- 4px grid: `space-1` 4 … `space-16` 64. Card padding `space-4`, page gutters `space-6`, TV margins `space-12`.
- Shell: left navigation `sidenav-width` 248px, top bar `topbar-height` 56px carrying location name on the left and the location clock with seconds, profile and a one-click Sign out on the right.
- Controls: `control-sm` 32, `control-md` 40 (default), `control-lg` 48 (desk search, Ready, Back), `control-xl` 72 (Call next, Record).
- Radii: `radius-sm` 6 for controls, `radius-md` 8 for cards and tables, `radius-lg` 12 for dialogs and big actions, `radius-pill` for bands and dots.
- Borders before shadows: every card has a `border` hairline; `shadow-1` only lifts cards off `surface-page`, `shadow-2` for menus and toasts, `shadow-3` for dialogs.

## States and focus

- Focus: a solid 3px `focus-ring` outline offset 2px on every interactive element (≥3:1 on all surfaces in both themes). The desk search box is always focused and shows a `tenant-brand` 2px border with a `tenant-brand-subtle` halo instead.
- Hover: `surface-hover`. Selected: `surface-selected` with `tenant-brand-text`. Disabled: `surface-sunken` with `text-disabled`.
- After every counter press show the press-feedback toast within 100 ms: success ("A-030 recorded at Desk A") or blocked ("A-030 is waiting at Desk C").
- Risky changes (removing a counter, closing a day) go through a dialog with a `danger` button naming the action.

## Logo

- The mark is **the queue line**: four lanes of a queue maze ending in a solid point — the visitor being served. The wordmark is Manrope ExtraBold, set as **QuDesk** with "Qu" in indigo and "Desk" in ink, matching the "…Desk" product family.
- Use the **horizontal lockup** by default, the **stacked lockup** for square spaces, the **app icon** alone below 24px of lockup height. Pick the variant by ground: primary on white/light, reversed on ink/dark, mono white on indigo or any single brand colour, mono ink for one-colour print.
- Clear space is half the icon height on every side. Minimum: lockup 24px tall, stacked 56px, icon 16px (use `qudesk-favicon.svg` at 16–24px).
- Tenant screens carry the tenant's logo; QuDesk appears only as the optional **Powered by QuDesk** mark in footers and on printed tickets.
- Never recolour, rotate, outline, add effects to, or re-typeset the logo; never place the primary version on indigo or mid-tone grounds.

## Iconography

- Stroke icons on a 24px grid, 1.75px stroke, round caps and joins, drawn in `currentColor` at 20px (16px in dense rows). Lucide matches this style; use it for any icon not shown in the previews.
- Icons are neutral UI symbols only (search, clock, location pin, columns, chart, monitor, users, settings, sign out, check, back, lock). Never use industry pictograms.
- Keyboard hints use the `qd-kbd` chip (↵, F2).

## Using this system

Load `tokens.css` (colours per theme via `data-theme="light|dark"` on `<html>`, spacing, radii, sizes, type classes, fonts) and then `components/bundle.css` (classes prefixed `qd-`). Wrap product UI in `.qd`. Components are plain HTML + CSS; each component's preview shows its exact markup and its README says what you provide. Logos and icons are SVG files in the Lockups, Wordmarks, Icons and Endorsement asset groups — use them as files, never redraw them.
