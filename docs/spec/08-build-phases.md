# QuDesk: build phases and acceptance checks

Eleven phases, built in order, each merged only when its checks pass in CI and on a preview deployment. **This is one build.** The phases are construction order only; nothing reaches a paying tenant until phase 10 is done.

Each phase ends with a short plain-language note in `docs/progress.md`: what works, how to try it on the preview (URL, demo sign-in), what was decided (decision-log row numbers), and what the owner must provide next, if anything.

Work in small pull requests inside a phase (one slice per PR is fine). A phase is done only when every check below passes.

---

## Phase 0. Foundation

**Delivers**

- Private repository, protected `main`, CI (lint, type check, unit tests, build, secret scan).
- Local, staging and production environments; `vercel.json` region `bom1`; Supabase in Mumbai.
- `.env.example`.
- Design tokens and the app shell (left menu, top bar, clock, Refresh, bell placeholder, always-visible Sign out).
- `/api/version` and the new-version banner.
- `loading.tsx` in the signed-in route group.
- The docs listed in `07-platform-standards.md` section 2, with the context files copied to `docs/spec/`.

**Checks**

- A pull request with a fake key in it fails the secret scan.
- A preview deployment opens the shell with the branch clock ticking in Asia/Kolkata whatever the browser's zone.
- `/api/version` returns the deployed commit, and the banner appears within a minute of a new deploy.
- The deployment's region is `bom1`.

## Phase 1. Platform: organisations, sign-in, roles, words, settings, audit

**Delivers**

- Platform console: create organisation (Org ID, slug, location word, Location ID format), first location, org super-admin, subscription, label overrides at onboarding, one-time code setup link, suspend.
- Sign-in with username or email and password, one-time code by email, lockout, sessions, MFA for org super-admin and branch manager.
- Users and their lifecycle.
- Roles from templates and the static permission catalogue.
- Labels with the generic pack, the four-level resolution, placeholders, and the Words page.
- The settings registry and settings storage, generated settings forms.
- Audit log with hash chain, and the audit viewer.
- Staff notification centre and dispatcher (in-app; email).
- CI: migration guard, isolation, permission, function exposure, policy audit, append-only, words check, registry test.

**Checks**

- Five wrong passwords lock the account for 15 minutes, and the error never says which field was wrong.
- Organisation A's users cannot read or write any row of organisation B, for every table and every role.
- Overriding `provider` to "Advisor" and `person` to "Customer" at organisation level changes every screen, with no code change; a branch-level override changes only that branch; "Reset to pack" restores the generic word.
- A setting changed at branch level overrides the organisation value only for that branch, and the change is in the audit log.
- An UPDATE on `audit_logs` fails, and the nightly chain check passes.

## Phase 2. Branch setup

**Delivers**

- Locations with time zone, day start and token start.
- Halls with a default hall.
- Counters of the four staffed types.
- Queues and queue counters.
- Providers with target time and display prefix.
- User branch, counter and hall assignments; picking today's counter after sign-in.
- Shifts by hand, Copy last week, and spreadsheet upload (all-or-nothing).
- Weekly patterns and closed dates; nightly generation 12 weeks ahead.
- Pipelines with stages, entry counters, capacity and versions.
- Display records and pairing (feed is a stub).
- Booking link records.
- Tags.

**Checks**

- An upload with one bad row saves nothing and lists that row with its reason.
- Two shifts on the same counter, or for the same provider, cannot overlap.
- Editing the stages of a pipeline that has orders creates version 2, and version 1's orders keep their stage names.
- A one-hall branch never has to open the halls page.

## Phase 3. Register and booking

**Delivers**

- Contacts and persons (households, anonymous).
- The desk booking flow: mobile first, read-back with consent, the reference, the wa.me send.
- The no-mobile countdown.
- The same-day buffer.
- Cancel and move; a cancelled shift's call list.
- Caps with hard and soft blocks and override reasons.
- Bracket fill with tap-to-explain and the quieter suggestion.
- Source capture.

**Checks**

- The bracket example in `03-flows.md` 3.4 reproduces exactly: 200% black, 100% black, 0% green.
- A provider with a 9:15 usual start shows 9:00 to 9:30 capacity 1.
- A soft-capped shift asks for a reason and logs it. A hard-capped shift disables Confirm.
- A same-day booking 20 minutes before its bracket is refused with the walk-in message when B = 30.
- "Book without mobile number" unlocks only after 10 seconds, and the booking is flagged.

## Phase 4. Arrival and the event engine

**Delivers**

- The `events` table, projections and rebuild functions.
- Check-in from booking (including switched and declined), walk-in, and the token screen.
- Headcount, and the estimate as a range.
- Token numbering (main, D, P), starting number and display prefix.
- The overrun check before the token prints.
- The token print, the QR short link and scan counting.
- The 60-second undo and manager corrections.
- Idempotent actions.

**Checks**

- Fifty concurrent check-ins at one branch produce fifty distinct consecutive numbers.
- The same `client_event_id` sent twice records once.
- Undo within 60 seconds reverses the check-in and the number is not reused.
- With Leena projected to finish 13 minutes past her limit and Arjun free, the desk shows the overrun check naming Arjun.
- The printed token fits 80 mm and shows "about 20 to 30 min" for a 26-minute estimate.

## Phase 5. Calling and the hall

**Delivers**

- The provider screen state machine (Call Next, grace, Call Again, Move back and call next, Missed).
- Direct tokens.
- The low-confidence flag.
- The stats strip, message operators and the overrun banner.
- The hall desk screen.
- Returning, transfers with the last-visit guard, the wait-gap prompt and the overrun prompt.
- Occupancy with the seat map, and the pressure alert.
- Live updates on narrow channels.

**Checks**

- During the 3-minute grace the big button is Call Again.
- After 3 recalls it is Move back and call next, and the token lands 3 places back.
- After 2 cycles the token is on the Missed list.
- Two providers pressing Call Next at the same instant never get the same token.
- A transferred token keeps its number, lands by its original check-in time, and is labelled Transferred on operator screens but not on the TV.
- The wait-gap prompt for 130 vs 10 minutes offers "up to 5 from the back" (10 waiting at median 13 vs 1 waiting at median 10), and shows again only after 15 minutes.
- A call reaches the hall desk and the TV in under 2 seconds.

## Phase 6. Touchpoints, pipelines, checkout, front desk views

**Delivers**

- The touchpoint screen (tap, reprint, book a future token).
- The pipeline entry and stage screens, with the stopwatch, Ready, Collected, the P-series and the pickup slip.
- The checkout rules and the jobs that run them (manual, idle, day-end).
- The front desk tabs, visit trail and tags.

**Checks**

- A touchpoint tap is credited to the last provider who served that visit.
- The idle timer never closes a visit that is waiting or called.
- The day-end sweep records the last activity time, not 23:59.
- A second pipeline order on the same token keeps its own stage times.
- A pipeline with 2 stages and one with 5 stages both work end to end.

## Phase 7. Displays and voice

**Delivers**

- The TV page with three layouts, privacy levels and recall counts.
- The pipeline board with the hideable first column.
- Voice clips in English and Malayalam, with queued playback; tenant clip uploads.
- The screen health chip, the heartbeat and offline alerts.
- The Android TV wrapper APK.

**Checks**

- "Token number 23, please go to Desk 2" plays in English then Malayalam with no overlap when two calls arrive together.
- Unplugging the network for 2 minutes and restoring it recovers the TV within 30 seconds, and no missed call is replayed.
- After 5 minutes offline the branch manager gets an alert, and the chip says "TV offline 5 min".
- Unpairing a TV blanks it at its next poll.

## Phase 8. Messaging and booking links

**Delivers**

- Settings, Messaging (connect, test, DLT and Meta checklist, template IDs).
- The adapter with one SMS provider and the WhatsApp Cloud API.
- The outbox and sender.
- Templates in each visitor language.
- The toggle guard.
- Consent and quiet hours.
- The automatic messages.
- The public booking-link pages with spam guards and the optional one-time code.

**Checks**

- With no connection, turning on "You are X away" shows the set-it-up message and stays off, including when the server is called directly.
- With a test connection, a visitor 3 places away receives exactly one message.
- A third link booking for the same mobile the same day is refused.
- Without a code, typing a registered mobile on the link shows no names.
- The link shows colours only, never counts.

## Phase 9. Reports and live view

**Delivers**

- The 16 reports with filters, branch grouping and exports.
- The owner Today summary for phones.
- The live view.
- The nightly identity-free aggregates.

**Checks**

- Each report's figures match a hand calculation over the demo worked day.
- Exports contain no mobile numbers, and each export is audited.
- A 3-month report on the load-test data returns in under 5 seconds.

## Phase 10. Offline, privacy, hardening, demo tenant

**Delivers**

- Offline check-in at the front desk.
- The data requests page, identity removal and retention.
- The load test.
- A security review of every public function (written up in `docs/security-review.md`).
- Backups, a restore drill and the go-live settings.
- The demo organisation set up exactly as in `09-demo-tenant-and-worked-day.md`, plus a second synthetic organisation with a different location word and fully overridden labels to prove no code change is needed.
- The full worked day run on production with the demo organisation.
- The runbook completed.

**Checks**

- With the network off, the desk issues 2 tokens from reserved numbers and prints them. When the network returns, both appear in the right queue with their real arrival times.
- Removing a test mobile deletes its names and phone, keeps its visits in the reports, and cannot run while that person has an open visit.
- The load test meets the targets.
- The restore drill is recorded.
- Every acceptance check from phases 0 to 9 passes again on production.
