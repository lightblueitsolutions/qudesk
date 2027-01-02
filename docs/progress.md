# Progress

> This file is history. What is finished today is in `docs/feature-ledger.md`, and when something may go live is in `CLAUDE.md`. What the owner still has to provide is in the project's private files (D-0254).

## Phase 0: Foundation

**Plan**

| Slice | Delivers | Acceptance check |
| --- | --- | --- |
| Repository and CI | Next.js (App Router, TypeScript strict), lint, type check, unit tests, words check, style check, migration guard, build, secret scan, Dependabot | A pull request with a planted key fails the secret scan (self-test step in the `Secret scan` job) |
| Environments | `vercel.json` region `bom1`, `.env.example`, `docs/environments.md` | The deployment's region is `bom1` |
| Design system and shell | Vendored tokens, fonts and components; left menu, top bar, clock in the location's zone, Refresh, theme switch, bell placeholder, Sign out in the profile row | A preview opens the shell with the clock ticking in Asia/Kolkata whatever the browser's zone |
| Version banner | `/api/version` and the banner | `/api/version` returns the deployed commit; the banner appears within a minute of a new deploy |
| Docs | README, decision log, progress, environments, runbook, spec copied to `docs/spec/` | – |

**Done** (PR #1). Every acceptance check above passed in CI and on the preview.

## Phase 1: Platform, sign-in, roles, words, settings, audit

**Done** (PRs #5 to #9). Database: organisations with a random 10-digit ID, users, granular roles from eight templates, labels and the settings registry, hash-chained audit log, notifications, sign-in helpers (lockout, 6-digit code, trusted devices). Screens: sign-in, set password, settings (organisation and location, staff, roles, words, audit viewer), profile, notification centre, location picker, All locations, platform console (organisations, onboarding, plans, usage, support access). Database tests cover isolation between two organisations, the function exposure allow-list, append-only audit and no privilege escalation. Decisions D-0017 to D-0026.

## Phase 2: Branch setup

**Plan**

| Slice | Delivers | Acceptance check |
| --- | --- | --- |
| Structure (PR #10) | Halls with a default hall, counters of the four staffed types, one queue per service counter, providers, staff counter and hall assignments, versioned pipelines, displays and pairing, booking links, tags | A one-hall branch never has to open the halls page; editing stages creates version 2 and version 1 keeps its names |
| Shifts (PR #10) | By hand, Copy last week, spreadsheet upload, weekly patterns generating 12 weeks ahead nightly, closed dates | An upload with one bad row saves nothing and lists that row; no overlapping shifts per counter or provider |
| Screens | Settings sections for halls, counters, pipelines, providers, shifts (week grid, upload, patterns, closed dates), displays (pair, unpair), booking links, tags; staff counter and hall assignment; the counter picker after sign-in; the counter workspace page; `/tv` pairing page | Each record saves through its own function and appears in the audit log |

All four phase 2 checks are database tests (`supabase/tests/branch-structure.test.ts`, `supabase/tests/shifts.test.ts`). Browser tests of these screens run once the demo organisation exists on the project. Decisions D-0027 to D-0033.

## Phase 3: Register and booking

**Plan**

| Slice | Delivers | Acceptance check |
| --- | --- | --- |
| Database | `events` (append-only), contacts, persons (households, anonymous), consents, bookings with references, caps (hard, soft with reason), same-day buffer, cancel, move, cancelled-shift call list, register search, rename and merge | Soft cap asks for a reason and logs it; hard cap refuses; same-day booking 20 minutes before its bracket is refused with the walk-in message when B = 30 |
| Bracket fill | Pure derivation in `lib/derivations/bracket-fill.ts`, run in the browser on inputs from `bracket_inputs` | The 03 §3.4 example gives 200% black, 100% black, 0% green; a 9:15 usual start gives 9:00 to 9:30 capacity 1 |
| Book token | Top-bar button and `B`, mobile first, persons under the number, date chips then providers with places left, bracket chips with why line and quieter suggestion, soft-cap reason, read-back with consent line, reference with Send on WhatsApp | Hard-capped provider is disabled ("Limit reached"), so Confirm cannot enable |
| No mobile | "Book without mobile number" opens a 10-second countdown enforced by the server (D-0037); the booking is flagged and a `no_mobile.used` event is written | Unlocks only after 10 seconds; flagged |
| Screens | Bookings (date chips, bracket grid, why line, day list, move and cancel side sheet, call-list banner and dialog); register (search, contact sheet, edit name, merge) | Each write is one database function with an event and an audit row without names or phones |

Checks are covered by `supabase/tests/booking.test.ts` and `lib/derivations/bracket-fill.test.ts`. Decisions D-0034 to D-0040.

## Phase 4: Arrival and the event engine

**Plan**

| Slice | Delivers | Acceptance check |
| --- | --- | --- |
| Database | `visits`, `token_counters` (row-locked), `queue_entries`, `visit_tags`, check-in (switched, declined), walk-in with caps, headcount, token view and estimate range, overrun check, undo (60 s, own action) and manager correction, projection rebuild functions, print data, QR short links and scan counts | Fifty concurrent arrivals get fifty distinct consecutive numbers; the same `client_event_id` records once; undo reverses and the number is not reused; with Leena past her limit the check names Arjun; rebuild from events equals the cached rows |
| Front desk | Tabs (booked, waiting, in service, incomplete, checked out), search, Enter to check in, the switch dialog, the overrun check, walk-in with caps and reasons, the token screen with headcount and WhatsApp, the Undo bar | Hard walk-in cap disables the provider; soft cap asks for a reason |
| Printing | 80 mm token print page (no name, no phone), auto print per counter, reprint (audited), QR to `/q/<code>` | Shows "Wait about 20 to 30 min" for a 26-minute estimate |

Checks are covered by `supabase/tests/arrival.test.ts` and `lib/derivations/estimate.test.ts`. A real thermal print check needs the owner's printer (owner list). Decisions D-0041 to D-0048.

## Phase 5: Calling and the hall

**Plan**

| Slice | Delivers | Acceptance check |
| --- | --- | --- |
| Database | Call next under a queue lock, call again (recall limit), move back K places, Missed after M cycles, manual and out-of-order calls (logged), direct D-tokens, returning (P places after the head), transfers by original check-in time with the last-visit guard, operator messages, occupancy, counter and hall reads, group undo with before/after rows, `events.seq`, realtime topic policy, `my_workspaces` | Grace means Call Again; 3 recalls then Move back lands 3 places back; 2 cycles to Missed; concurrent Call Next never calls the same token; a transfer keeps its number, lands by check-in time, labelled; undo restores both tokens; rebuild equals cache |
| Prompt maths | Big-action state machine, stats colours, wait-gap "up to", overrun offer, pressure alert, 15-minute re-show, occupancy bands, stopwatch | 130 vs 10 offers up to 5 and re-shows after 15 minutes |
| Provider screen | Now region with stopwatch, the big action (Enter), secondary row, stats strip, served today, waiting list with out-of-order Call, Missed, other providers, occupancy, overrun and pressure banners, Direct token and Message operators dialogs, Undo | |
| Hall desk | Provider columns with Call next, row menu (Call, Move to), Missed with call by number, Returning soon, prompt banner with Start offering, guard countdown, seat map and pressure, messages banner and tone, arrow-key navigation | |
| Live updates | Private Realtime channels with the user's token, debounced re-read, 15-second safety re-read; Workspaces group in the menu | |

**Result.** Checks covered by `supabase/tests/calling.test.ts` (18 tests) and `lib/derivations/calling.test.ts`; earlier phases' DB tests still pass (136 in all). The "under 2 seconds to the hall desk and TV" check needs the TV page (phase 7) and a signed-in browser on the preview; the broadcast is sent in the same transaction as the call. The "Went on to" column waits for touchpoints (phase 6). Decisions D-0049 to D-0057.

## Phase 6: Touchpoints, pipelines, checkout, front desk views

**Plan**

| Slice | Delivers | Acceptance check |
| --- | --- | --- |
| Database | `pipeline_orders` with RLS, tap credited to the last serving provider, find visits, visit trail, create/advance/collect orders, P-series tokens, pickup slip read, manual checkout, tags, idle and day-end jobs (pg_cron), front desk lists, rebuild of visits and orders, undo for every new event | Tap credit; idle never closes waiting/called; day-end records last activity; a second order keeps its own times; 2-stage and 5-stage pipelines |
| Touchpoint screen | Token search by number, mobile or name, Log (Enter), already-logged notice, today's taps, reprint, book a future token | |
| Pipeline screens | Entry (Send to, P-token dialog, trail chips, open orders), stage boards with stopwatch, Start, Ready, Collected, capacity notice, pickup slip print at Ready | |
| Provider screen | "Send to {pipeline}" when the counter is an entry counter; "Went on to" on the served list | |
| Front desk | All bookings today, Missed, Last seen at each touchpoint and pipeline, visit side sheet with trail, tags and Check out, live strip (median, then mean) | |

**Result.** Checks covered by `supabase/tests/onward.test.ts` (14 tests); earlier phases' DB tests still pass (150 in all). Decisions D-0058 to D-0064.

## Phase 7: Displays and voice

**Plan**

| Slice | Delivers | Acceptance check |
| --- | --- | --- |
| Database | Full TV feed (calls, next five, per-counter columns, pipeline boards, masked names opt-in, voice calls of the last 20 s with sequence numbers), public "changed" ping per TV, display preview, test voice, voice clip records and Storage policies, display health read, offline alert job (pg_cron) | Unpairing blanks the TV at its next read; offline alert once after 5 minutes |
| Voice | Clip keys and playlists per language (verb-last order for Malayalam), repeat count, queued playback, no-replay cursor | English then Malayalam with no overlap when two calls arrive together; no missed call replayed |
| TV page | Three layouts plus the pipeline board, pipeline strip with hideable first column, new-call outline for 6 s, "Reconnecting…", sound unlock, clock from the server time | Recovers within 30 s (re-read every 3 s while offline, on the network event, and on the ping) |
| Health | Health chip on every bound counter's top bar; Settings preview with heartbeat, Test voice, voice languages per TV, the organisation's own recordings | Chip says "TV offline 5 min" |
| Clips and app | "Voice clips" workflow (Piper, uploads to Storage, review sample artifact); Android TV wrapper and "TV app" workflow | |

**Result.** Checks covered by `supabase/tests/displays.test.ts` (10 tests), `lib/tv/voice.test.ts` and `lib/derivations/display.test.ts`; all 160 database tests pass. The live sound check needs a TV on the preview with clips uploaded; the clip job runs after merge. Decisions D-0065 to D-0073.


## Phase 8: Messaging and booking links

**Plan**

| Slice | Delivers | Acceptance check |
| --- | --- | --- |
| Database | Connections (sealed keys, test result), toggle guard in `set_setting`, templates per kind and language, outbox with once-per-kind rule, consent and quiet hours, automatic-message triggers, TV-offline copy to managers, sender functions, pg_cron kick | Guard refuses #55 with no connection, also on a direct call; one "X away" message |
| Sender | MSG91 flow and WhatsApp Cloud adapters, AES-256-GCM keys, composition with tenant words, `/api/jobs/outbox` | |
| Messaging page | Connect and test, DLT and Meta checklists, channel per message, #55, #56, #65, templates with IDs, delivery log without numbers or names | |
| Public link | `/b/<organisation>/<code>`: mobile, optional code, name, date, provider with online places left, colour-only brackets with the quieter suggestion, consent, Turnstile, success page with the WhatsApp button; fixed rate limits | Third link booking refused; no names without a code; colours only |

**Result.** Checks covered by `supabase/tests/messaging.test.ts` (15 tests; 175 database tests in all), `lib/booking-link/view.test.ts` and `lib/messaging/messaging.test.ts`. Decisions D-0074 to D-0083.

## Phase 9: Reports and live view

**Plan**

| Slice | Delivers | Acceptance check |
| --- | --- | --- |
| Facts | `report_facts`: identity-free facts per location and business day (visit, service, wait, onward, lost, booking, discipline, order, transfer, prompt, screen outage, forecast), derived from events; stored nightly by pg_cron and derived live for today and unbuilt days; display outages from heartbeat gaps; forecast snapshots every 15 minutes | Stored days equal live days |
| Reports | `report_run`: the 16 reports with location, provider, counter, user, weekday and hour filters, named periods or a range up to 370 days, splits, grouping by location; `report_export_logged` | Each report matches the hand calculation over the worked day; 3-month load test under 5 s |
| Screens | Reports (template E, sub-nav, filter bar, table, chart, metric note), CSV export, Today (phone-first), Live view (live channels plus a 15 s re-read), today's figures on All locations | Exports hold no mobile numbers and are audited |

**Result.** `supabase/tests/reports.test.ts` (16 tests over the worked day: figures, filters, stored vs live, access, export audit, Today, live view, viewer without names, SQL vs TypeScript bracket fill) and `supabase/tests/reports-load.test.ts` (3 locations × 92 days, about 158,000 facts; every report under 5 s; slowest locally about 2.2 s, onward visits). Unit tests in `lib/reports/`. Decisions D-0084 to D-0090.

**Try it:** Reports, Today and Live view in the left menu for a role with `reports.view` or `live.view`.

## Phase 10: Offline, privacy, hardening, demo tenant

**Plan**

| Slice | Delivers | Acceptance check |
| --- | --- | --- |
| Privacy | Settings, Privacy: data requests by mobile (access file, correction, removal), identity removal, nightly retention, 90-day outbox purge | Removing a test mobile deletes its names and phone, keeps its visits in reports, refused with an open visit |
| Offline desk | 5 reserved numbers per device, offline form with local print, IndexedDB replay queue with real arrival times, service worker, "Checked in offline" review | 2 offline tokens replay into the right queue with their arrival times |
| Demo tenants, load test, security review, runbook, end-to-end tests | See the notes below as each lands | |

**Privacy and offline result.** `supabase/tests/privacy.test.ts` (6 tests) and `supabase/tests/offline.test.ts` (4 tests); `lib/offline/queue.test.ts`. Decisions D-0091 to D-0095.

### Demo organisations

`scripts/seed-demo.ts` makes "QuDesk Demo" exactly as 09 §1 lists it, plus "Demo Branch Bank" with its own words. A database test (`demo-seed.test.ts`) runs the same script and checks the setup and the history medians (Arjun 10 min, Leena 13 min). Decision D-0096.

The "Seed demo" workflow and its demo password settings were removed on 13 Dec 2026 (D-0245). The seed script stays for the tests.

### Load test, security review, runbook

- `screens-load.test.ts` seeds one location with 30 days of 600 visits a day, 20,000 contacts and 150 waiting, then times 17 screen reads. All are under 500 ms at p95 after the fixes in D-0097. The 3-month report load test (`reports-load.test.ts`) still keeps every report under 5 s.
- `docs/security-review.md` covers every public function and server route, with findings that need the owner (D-0098).
- `docs/runbook.md` now has backups and PITR, the restore drill steps, key rotation for every secret, and the breach response with the 72-hour notice. The first restore drill needs the production project (owner).

### End-to-end tests

`tests/e2e/` (Playwright) runs in the "End-to-end tests" CI job against the local Supabase stack (D-0099). Run it locally with `supabase start`, a build with the local stack's keys on port 3100, then `npm run test:e2e`. The specs that pass: sign-in, walk-in → call, offline check-in replay, and the relabelled organisation. While writing them, a role name on the sidebar showed an unresolved placeholder; that is fixed in the same pull request.

## Settings revamp (owner request, 2026-12-07)

Owner: "settings ux need a major revamp. organisation details main. then user master. location master." Builds on D-0126 to D-0129 (receipt head ticks, live settings, short name, organisation name only in the top selector, full provider names on prints). No new settings keys: every control below is an existing registry key or record column.

| Slice | Delivers |
| --- | --- |
| Navigation | Settings sub-nav grouped under headings (Organisation, This {location}, People, {Person_plural} and messages, Records) instead of 15 numbered rows; narrower column so tables fit at 1366 px. `/settings/location` keeps working (redirects). |
| Organisation | Its own section. Identity header with logo, name and the 10-digit ID as a locked, greyed chip with Copy. Cards: Name and brand colour (swatch preview), Logo, What you call a {location} (word + plural with a live example), {Location} IDs (format + digits with a live example), Regional defaults. One sticky save bar: Save is disabled until something changes, shows "Unsaved changes", Discard, then "Saved" (buttons reflect the saved state at once). |
| {Location} master | `/settings/locations`: every {location} in a searchable table (ID, name with short and local names, city, phone, time zone, day start). Open one for its page with tabs: Details (names, short name, ID, phone, day start, first {token}, logo), Address (split fields: lines 1 and 2, city, state, postal code, country), Printing (receipt-head and body ticks beside a live 80 mm preview, so the tenant sees what prints), Regional. Same save bar. |
| Day rules | The registry rules that sat at the bottom of the old {Location} page move to their own section with an Organisation / this {location} switch, so the {location} page stays short. |
| {User_plural} | Status tabs with counts (All, Active, Invited, Suspended, Deactivated), {location} filter, initials avatar, row opens the sheet, no horizontal scroll at 1366 px; {User_plural} and Roles share a tab header. |
| Print | Provider names print whole ("Dr. A Kumar" is not cut at the first space), from D-0129. |

**Next candidates for the same treatment:** {Counter_plural} + {Hall_plural} + {Counter_type.pipeline_plural} as one "{Location} setup" page with a visual map of the floor; Displays (pairing and health in one list); Words (search with a live preview of a screen); Messaging (connection status first, templates second).

**Result (D-0130).** Built as planned. Try it: Settings → General → {Organisation}, {Location_plural} (open one, then Printing), Day rules; People → {User_plural}. Screenshots: project files `settings-revamp/`. Unit tests in `lib/settings/revamp.test.ts`; landing-page SQL kept in step by `lib/nav/landing.test.ts`.

## Settings on the v6 Settings Standard (owner request, 2026-12-11)

Owner: apply only §8 of the v6 draft (copied to `docs/spec/lbit-v6-settings-standard.md`). Mapping and a clickable prototype were shown first; the owner chose fixed English menu labels, the ShiftDesk-style organising and tick boxes in Role Master, then approved build and merge to production.

| Slice | Delivers |
| --- | --- |
| Screens and keys | `lib/settings/screens.ts`: 16 Master, 7 Rule and the Audit Trail screen with their keys (D-0155, D-0157). |
| Database | Migration `20261212000100_settings_v6`: new keys, roles converted key for key, saved landing pages moved, every check on the new keys. |
| Menu | Search, three headings, groups with icon tiles that fold open along a tree line; a grouped picker below 1280 px. |
| Screens | Day rules split into six Rule screens; Template Master (texts + Delivery log tab); Holidays; Shift Patterns; Audit Trail with a Privacy requests tab; the week grid moved to the {shift_plural} board as the Limits view (D-0158). |
| Role Master | Roles table and the card grid with tick boxes (D-0161). |
| Tests | Unit: every catalogue key once in the grid, every rule setting on one screen, landing list mirrors SQL. Database: `settings-v6.test.ts` (keys present, Delete and Holidays checks, rule keys, landing). |


## LBIT v6.1 audit (2026-12-12)

The owner approved the audit of 230 rules and decided the 17 clashes (D-0175 to D-0192). The gaps that need no owner account are being built in small pull requests, one per section. The owner-only items are in the private files.

## Milestone 1 of the finish plan (2026-12-26)

Built on `release/m1`; it goes live after the owner's yes.

- The robot that fixes errors writes drafts only, and a test checks every workflow file (D-0253).
- The browser tests have an open shift at every hour of the day (D-0104).
- The documents describe the environments as they are (D-0254).
- The consent line promises only what works (D-0255).
- The public booking link takes no bookings until its robot check has its keys, and says so (D-0256).
- Two-step sign-in is always on for Super Admins (D-0257).

## Milestone 2 of the finish plan: safety net (2026-12-26)

Built on `release/m2`; when it goes live is decided by "The only approval rule" in `CLAUDE.md`.

- One faulty record no longer stops a nightly job for everyone else (D-0258).
- One list of alarms, one email per fault, a nightly check of the audit trail (D-0259).
- The scheduler's log is cleaned every night (D-0260).
- A locked copy of everything outside Supabase, restored and compared every night (D-0262). Built and tested; switched off for now (D-0272).
- A release goes in a safe order, and a failed database change stops the website (D-0263). Built and tested; switched off for now (D-0272).
- The live site is watched from outside too; the error robot sees where the code broke; one approval, one version (D-0264 to D-0267).
- Company walls proven on real Supabase, files included; build tools pinned (D-0268, D-0269).
- An emergency script to suspend an organisation or to rescue one without a Super Admin (D-0261).

## Milestone 3 of the finish plan: accounts, permissions and company walls (2026-12-26)

Built on `release/m3`; it goes live after milestones 1 and 2 and after the owner's yes.

- Only sessions that QuDesk opened count, a forced password change comes before everything, passwords are scrambled on the server, and an AI app's pass works only at QuDesk's AI address (D-0280, D-0281).
- Every name gets the same answer at sign-in, and wrong tries are counted by name and address together (D-0282, D-0283).
- Nobody acts on a person who holds a right they lack, and the last active Super Admin stays (D-0284).
- The walls of company, branch, counter and waiting area stand in the database, for reading too (D-0285, D-0286).
- Two-step sign-in starts with days of grace and is not weakened quietly (D-0287).
- One clear page when the database has trouble; codes from a secure source (D-0288, D-0289).
- An 8-digit User ID, a Location ID of 1 to 15 characters, and names that stay on old records (D-0290 to D-0292).
- 27 December: a right emailed code from someone already signed in is accepted. The result of a code is reported by the website, never with the client that checked it, because that one speaks as the person (D-0283).

Checks: `managing-people`, `session-gate`, `sign-in-answers`, `walls`, `two-step-safeguards`, `secure-codes` and `user-and-location-ids` in `supabase/tests`, `lib/auth/trouble*.test.ts`, and the browser tests `two-factor` and `sessions`.

## Milestone 4 of the finish plan: calling, queue and day end (2026-12-26)

Built on `release/m4`; it goes live after the owner's yes, and after milestone 3.

- The button says Finish; a visitor at the counter at checkout or at the nightly close was served (D-0300).
- The running shift keeps its counter until it ends or nobody waits; the button calls the visitor it showed (D-0301).
- An extra stop is credited from the call (D-0302). One fixed locking order, one automatic retry (D-0304).
- One typical service time from 30 days, "target" where it is the target; no overrun with nobody waiting; one count for a waiting area (D-0306 to D-0308).
- The 11:59 pm close leaves a running shift alone; one business day everywhere; shifts may cross midnight (D-0309 to D-0311).
- Readable pages for wrong addresses, faults and old printed codes; the logo opens each person's own start page (D-0312, D-0313).

## Milestone 7 of the finish plan: Product Admin Console (2026-12-26)

Built on `release/m7`; it goes live after milestone 6.

- The console has its own address, its own sign-in with five parts, a lock, sessions of 30 minutes and its own sealed log; the old Product Admin pages are gone (D-0361 to D-0367, D-0370).
- Organisation ID, User ID and Product ID never change and are never given twice (D-0360, D-0361).
- Plans, terms, plan changes, payments, suspension, a new Super Admin and a support view, each change with a fresh code (D-0368, D-0369, D-0371).
- Plan limits that warn, wait and then refuse only new ones (D-0372).
- Deletion after 90 days of suspension, and "Refresh the demo" (D-0373, D-0374).

Checks: `fixed-numbers`, `console-sign-in`, `console-pages`, `console-companies`, `plan-limits` and `organisation-deletion` in `supabase/tests`, and the browser test `console`, from the set-up page to a new Super Admin who sees their own payment, at 360, 768 and 1366 pixels. Every line of v8.1 §24.10 has a test; that the Product ID is not in Git, Vercel or Sentry is looked up once by hand after the release.

## Milestone 9 of the finish plan: automatic messages (2026-12-27)

Built on `release/m9`; it goes live after milestones 7, 8, 12 and 10. Everything is tested with the pretend provider. No real message was sent.

- A message that is due goes out within a minute, once; one that a stopped server left behind goes on; nothing of it is kept afterwards (D-0440, D-0441).
- The WhatsApp language is part of the approval (D-0442). STOP by SMS or WhatsApp ends the messages at once, staff see why, and only then the desk and the booking page promise it (D-0443).
- Codes by SMS or WhatsApp: before a booking, and for staff as the first step of their sign-in (D-0444).
- Notices to the team: one list, security notices always by email, an offline display by email, SMS or WhatsApp when switched on, gone after 90 days (D-0445, D-0446).
- One email key, a switch-over by hand for the day email fails, and a warning at 50 staff emails a day (D-0447).

Checks: `message-sender`, `template-approval`, `stop-replies`, `staff-codes` and `staff-notices` in `supabase/tests`, unit tests beside the code, and the browser tests `automatic-messages` (the database's own clock asks the app to send) and `codes-by-mobile`. Not proven: a real MSG91 or Meta account, and what MSG91 sends for a reply.

## Milestone 8 of the finish plan: booking and the public link (2026-12-27)

Built on `release/m8`; it goes live after milestone 7.

- Every booking names a shift, at the desk and on the link, and one limit counts both (D-0380).
- The link counts per mobile number first, has a robot check before every code and never ends in a grey button (D-0381, D-0382).
- New links are long and shown once; short ones and old printed codes end in peace (D-0383).
- Tokens show three digits; one counter's or pipeline's settings stand on its own form; what does nothing is not shown (D-0384 to D-0386).
- Bookings from an Excel list, with the mistakes shown first (D-0387).
- The read-back and the consent stay above the button; "Book the next shift" is one tap; only wrong TV codes count (D-0388, D-0389).

Checks: `booking-by-shift` (200 visitors behind one address, desk and link on one limit), `long-links`, `token-digits`, `booking-list` (100 rows, 5 faulty) and `next-shift` in `supabase/tests`, and the browser tests `public-booking`, `booking-link`, `booking-list` and `beside-confirm`.

## Milestone 6 of the finish plan: privacy, and working without internet (2026-12-26)

Built on `release/m6`; it goes live after the owner's yes, and after milestone 5.

- Storage periods and removal requests cover every visitor and every organisation; an access request is closed by a button; a merge moves the visits (D-0340, D-0343).
- Consent is a tick that starts empty and names who set it and when (D-0341).
- Copies kept against a double press go after 48 hours (D-0342).
- A desk opens, works and closes without internet, for today and the next two days with shifts: at least 20 numbers a day, bookings included (D-0344, D-0346).
- Every check-in goes into the day it happened, none is refused silently, and one made while others are sent is kept (D-0345). In reports it is a visit of that day and never a lost one (D-0348).
- Names kept on the computer are locked and go at sign-out, which asks first when something waits (D-0347).

Checks: `privacy-everyone`, `privacy`, `messaging`, `offline`, `offline-long` and `error-messages` in `supabase/tests`, `lib/offline/queue.test.ts`, and the browser tests `privacy` and `offline-desk` (12 of them, one with a site in trouble). Two reviews of the offline half: 25 points, all repaired.

## Milestone 5 of the finish plan: true reports (2026-12-26)

Built on `release/m5`; it goes live after milestone 4.

- Old and new days follow one counting rule; everything counts once; a filter does what it says or is not offered (D-0320 to D-0323).
- A correction of any age is counted again within minutes, and the page says "Updating" until then (D-0324).
- Report 5 is arrivals against the shift; report 15 and Today compare expected with actual check-ins per hour (D-0325).
- Report 11 shows the scans of each printed code; the central dashboard reaches every branch (D-0326, D-0327).
- A list that shows only a part says so, and a company with one branch starts on Today (D-0328, D-0329).
- Dates and date boxes follow the date style of the branch on every page (D-0330).

- After three fresh reviews: a visit is lost once, a silent leaver has no made-up waiting time, expected arrivals follow a changed shift, a dead screen keeps its offline time, and the report job works in short steps (D-0331).
- After a second review: the central dashboard reads on however short a page is, expected arrivals follow every change of a shift, and another clock counts the stored days again (D-0332, D-0333).

Checks: `counted-day` in `supabase/tests` is a made-up day of 60 visits whose numbers were worked out by hand; all 16 reports, their downloads, Today, Live view and the central dashboard are compared with them, and reports 1, 6, 10 and 16 once more with a separate count of the raw event log. `true-reports`, `true-numbers`, `corrected-days` and `central-dashboard` hold one test for each fault that was found.

## Milestone 12 of the finish plan: TV, voice and paper (2026-12-26)

Built on `release/m12`; it goes live after milestones 7 and 8.

- The pickup slip shows received, ready and the time between; long words stay on the paper (D-0400).
- The voice and the TV app left the repository. A TV keeps its voice and speaks when the file store can't be reached (D-0401, D-0402).
- The TV app has one permanent key, an update keeps the TV paired, and it opens by itself after a power cut on newer TVs too (D-0403, D-0404).
- Two one-page guides: counter PC printing and TV set-up (D-0405).

Checks: `tv-screen` and `prints` in `tests/e2e`, `lib/tv`, `lib/print`, `lib/app-files`, `scripts/app-files`, `files-wall` in `tests/stack`, and the workflow "TV app", which updates, refuses and restarts an Android device.

Not proven: a real TV, a real 80 mm printer, a new employee with the guides, and the Malayalam voice and wording by a native speaker. These need hardware or people and move to M16 if they are not there.

## Milestone 10: the AI connection (built, not live)

- One setting per role decides who may connect an AI app, and each person switches it on for themselves; everything starts off, and there is no switch for a whole company (D-0420).
- The demo company comes first; the others follow when a Claude and a ChatGPT have worked there. A plan without AI locks the setting (D-0421).
- An AI app reads bookings, the live view, Today and the 16 reports without a visitor's name, number or anything typed about them; dates stay as they are. Lookups take a booking reference too, and a cancellation asks for its reason first (D-0422).
- The address speaks the newest protocol and the three before it, every request counts against the limits, and refused calls are in AI Activity (D-0423).

Checks: `ai-assistant` and `ai-answers` in `supabase/tests`, `lib/mcp/protocol.test.ts`, `app/connect-ai/route.test.ts`, and `tests/e2e/ai-assistant.spec.ts`, in which two test apps find their way in with nothing but the link and stop at once when the role loses its tick.

## Milestone 11 of the finish plan: remaining rules and tidy-up (2026-12-27)

Built on `release/m11`; it goes live after milestone 9.

- One holiday for several {location_plural}, once or every year; no shift, booking or message is made on it. Reasons are a list that each organisation keeps (D-0460 to D-0462).
- A letterhead for every print; first, last and preferred names; a photo; uploads made smaller on the device (D-0463 to D-0466).
- The missing organisation and {location} details, the switch for the set-up steps, and one page for a suspended organisation (D-0467 to D-0469).
- A page that a person may not open sends them to their own start page; letter keys can be switched off; colours that can be read (D-0470 to D-0472).
- Shared building blocks, one loading outline for each page, lighter settings pages, and an address that keeps the filter (D-0473, D-0474).
- Six settings that no screen could change stand on their own record; last visits at the entry counter; a manager's correction on Live view; the audit trail as a file; bookings counted for each public link (D-0475 to D-0477).
- A booking reference is never given twice; every growing table has its indexes; unused code is gone; the records check themselves (D-0478 to D-0481).
- A public booking address without the name of the organisation, no short codes any more, stolen passwords refused, a country code on every number (D-0482, D-0483), the repairs after the independent checks, and a quicker waiting area desk on a full day (D-0484, D-0485).

Checks: `holidays`, `reasons`, `letterhead`, `names`, `photo-and-files`, `organisation-fields`, `log-and-links`, `booking-reference`, `growing-tables` and `last-rules` in `supabase/tests`, unit tests beside the code, and the browser tests `settings-lists`, `organisation`, `record-settings` and `log-and-links`. Not proven: page speed in the live demo company, which can be measured only after the release.

## Milestone 13 of the finish plan, part B: the new look (2027-01-02)

Built on `release/m13`, which starts from `release/m11`; it goes live after milestone 11.

- Every page a client sees has the look of the prototype the owner froze on 2 January 2027; buttons, names, rights, rules and messages are those of the product before it (D-0490).
- Tables turn into cards on a phone and every page works from 360 px (D-0491).
- The reports page "Booking mix" shows its chart again, and its rows are no longer all bold (D-0492). Save stays live after a lost line (D-0493).
- No change in the database.

Checks: `phone-and-a11y` measures every page at 360 px, `every-nav-link` and `nav-per-role` open every link as every role, `speed-gate` holds the weight of each page; unit tests for the menu, the report families, the total line and the size of numbers on the TV; `new-look` holds the faults that two fresh checks found. Not done here: what only the prototype has, such as a pause at the counter and messages in both directions; it follows as its own release.
