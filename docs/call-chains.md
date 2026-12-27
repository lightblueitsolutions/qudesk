# Call chains per screen

v6.1 §13.4 (D-0207). Each main screen lists, in order, what one page load does on the server. Read it before you add a query to a screen. Taken from the code on 2026-12-12; update it in the same pull request when a screen's reads change.

## Rules every screen follows

- **The shell is read once per request.** `loadShell()` (`lib/context/shell.ts`) is wrapped in React `cache()` and makes one database trip, `app_shell_context`. `getShellContext()` and `getRegionalSettings()` (`lib/server/regional.ts`) both read from it, so calling them again costs nothing.
- **One read function per screen where possible.** Each screen has one security-definer function that returns everything it shows, e.g. `today_summary` or `workspace_view`.
- **Independent reads run in parallel** with `Promise.all`. No query runs inside a loop over rows: where many items need data, there is one `*_many` call. For example, `bracket_inputs_many` serves every shift on the bookings screen at once (#97).
- **Shared lists are cached per request**, e.g. `listProviders`, `listCounters`, `listDisplays`, `reportProviders` and `loadWorkspace`.
- **Every request also hits the proxy** (`proxy.ts`). It checks the session claims locally. For page loads it also calls `auth_session_check` (§5.5), whose answer is cached for 60 s for client-side navigations (`lib/auth/session-check.ts`).
- **Live updates.** Realtime messages carry only kinds and ids. A screen re-reads with `router.refresh()`, batched over 150 ms (`components/calling/use-live.ts`). There is also a safety re-read every 20 s while the tab is visible (D-0162), or 5 s on TVs (D-0184).

## Signed-in screens

| Screen | Database trips after the shell | Notes |
| --- | --- | --- |
| `/today` | `today_summary` | One call returns the {location}'s day. |
| `/all` (Central dashboard) | `central_dashboard` | One call for every {location} in scope. |
| `/live` | `live_view` | One call. |
| `/bookings` | `bookings_for_day`, `booking_day` and `shift_dates` in parallel, then `bracket_inputs_many` once | The second step needs the shift ids from the first. |
| `/register` | `register_search` | Only when a search is typed. |
| `/w/[counterId]` (counter workspaces) | `workspace_view` (cached), `providers` and `provider_locations` (cached), and `shifts`, in parallel | One screen for front desk, service, touchpoint and pipeline counters. |
| `/w/hall/[hallId]` (hall desk) | `hall_desk_view` | One call. |
| `/reports/[report]` | `report_run`, `providers` (cached) | `report_run` reads the daily facts table, not raw events. |
| `/shifts` | `shift_times`, then `bookings` (one query over all the shift ids) | |
| `/notifications` | `notifications` | |
| `/profile` | `my_two_factor`, `my_sessions`, `my_sign_ins`, in parallel | |
| `/settings/<screen>`, a folder each; `/settings/[section]` for the rule screens | One loader per section, e.g. `storedSettings` and `listMessageTemplates` | Settings sections are separate server components. Only the open section reads. |
| `/displays/preview` | `counters` and `displays` (both cached) | |

## Devices and public pages

| Screen | Trips | Notes |
| --- | --- | --- |
| `/tv` | `display_feed` through `/api/tv` every 5 s, plus Realtime and `display_heartbeat` | Written exception D-0184. Voice is never replayed after a reconnect. |
| `/print/token/[visitId]`, `/print/slip/[orderId]` | The shell, then one read of the print | |
| `/b/[slug]/[code]` (booking link) | `link_meta`, then `link_*` steps as the visitor goes | Anonymous: server secret plus wrong-code limit (D-0196). |
| `/q/[code]` | `qr_open` | Redirects. Limited per IP (D-0196). |
| `/sign-in` | None on load. Password: `auth_login_lookup`, then `auth_try_done` or `auth_login_result`, then `auth_session_complete`. Emailed code: `auth_otp_request`; then `auth_otp_can_try`, `auth_two_factor_state`, `auth_otp_result` | Every "no" takes at least one second (D-0283). |
| `/two-factor` | `app_shell_context`, then `auth_two_factor_state`. A code: `auth_otp_request` or none; then `auth_second_step_done` | Only while the second step is due in an open session (D-0287). |

## How to measure

- The speed gate (`tests/e2e/speed-gate.spec.ts`) counts the database trips for the main pages on every pull request. It fails if a screen goes over its budget.
- Click-to-feedback timing is in the same spec. For a real-click check on production, sign in as counter staff and follow `docs/runbook.md`.
