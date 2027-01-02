# QuDesk: data model, server actions, live updates, jobs, offline, messaging, printing, TV

One shared Postgres database (Supabase). Every tenant table carries `entity_id`, has row-level security on, at least one policy, and an `(entity_id, …)` index, all in the migration that creates it. Branch-scoped tables also carry `location_id`. Table and column names below are the starting point; keep every key neutral (no industry nouns anywhere in the schema). Every table also has `created_at` and `updated_at` (trigger-set); soft-deletable tables have `deleted_at` with partial indexes that exclude deleted rows.

## 1. Tables

### 1.1 Platform and organisation

| Table | Key columns | Notes |
| --- | --- | --- |
| `entities` | id, org_number (10-digit text, unique), slug (unique), name, country, default_time_zone, word_pack (always `generic` now), location_word, status (active/suspended/deleted), suspended_at | The organisation. `org_number` never changes and is never given twice (D-0360) |
| `plans` | id, name, price_per_location_month, currency, included_users, included_counters, included_displays | Platform data; amounts are data, none hard-coded |
| `subscriptions` | entity_id, plan_id, plan_name, term_start, term_end, status, ended_by | One row for each term (D-0368). `started_at` and `ends_at` stay for one release |
| `payments` | entity_id, subscription_id, paid_on, amount, currency, reference, status | Written down only, never taken (D-0369) |
| `private.product_identity` | product_id | One row that nothing changes or removes (D-0361) |
| `platform_admins`, `private.console_*` | email, password hash, sealed authenticator secret, codes, sessions, tries | The console's own sign-in (D-0363) |
| `private.platform_audit` | admin, action, entity_id, detail, address, device, seal | Console activity, append-only (D-0367) |
| `private.plan_overruns` | entity_id, kind, since | The 14 days over a plan (D-0372) |
| `private.organisation_deletions` | entity_id, asked_by, asked_at, done_at | A deletion under way or done (D-0373) |
| `locations` | entity_id, location_code, name, time_zone, day_start_hour, token_start, address fields, country | Branch |
| `users` | id (= auth user id), entity_id, user_number (8-digit User ID, made by the database, never changed), username (unique, lower), first_name, last_name, preferred_name, full_name (first and last together; people from before D-0464 may hold only this one), email, phone, employee_id, role_id, status, force_password_reset, avatar_path (version of the photo in `user_photos`, D-0465), deactivated_at | One role per organisation |
| `user_locations` | entity_id, user_id, location_id | Branch scope |
| `user_counters` | entity_id, user_id, counter_id | Counter assignment |
| `user_halls` | entity_id, user_id, hall_id | Queue operator scope |
| `roles` | entity_id, name, tier, template_key |  |
| `role_permissions` | entity_id, role_id, permission_key | Keys from the static catalogue |
| `labels` | entity_id (null = platform), location_id (null = organisation), pack, key, language, singular, plural | Resolution order: platform → pack → organisation → location |
| `settings` | entity_id, level, scope_id, key, value (jsonb), updated_by | Registry in `05-settings-registry.md` |
| `audit_logs` | id, entity_id, actor_user_id, actor_display_name, action, resource_type, resource_id, diff (jsonb), ip_address, user_agent, prev_hash, hash, created_at | Append-only, enforced by trigger and revoked privileges |
| `notifications` | entity_id, user_id, kind, body, read_at, expires_at | Staff notification centre. Its email waits in `private.notice_mails` (D-0445) |
| `login_attempts`, `otp_codes`, `rate_limits` | – | Security support tables (server-only, no client access) |

### 1.2 Branch structure

| Table | Key columns | Notes |
| --- | --- | --- |
| `halls` | entity_id, location_id, name, seats, is_default |  |
| `counters` | entity_id, location_id, name, number, type (front_desk/service/touchpoint/pipeline), default_hall_id, call_by (provider/operator/both), options (jsonb per registry), deleted_at | Type fixed after create; `number` is used by the voice fallback |
| `queues` | entity_id, location_id, name | Own record |
| `queue_counters` | entity_id, queue_id, counter_id | Exactly one service counter per queue in this build |
| `providers` | entity_id, name, user_id (nullable), target_minutes, display_prefix | Organisation-wide |
| `provider_locations` | entity_id, provider_id, location_id |  |
| `shift_patterns` | entity_id, location_id, provider_id, counter_id, weekday, start_time, end_time, caps, overrun_minutes, valid_from, valid_to |  |
| `shifts` | entity_id, location_id, provider_id, counter_id, queue_id, hall_id, business_date, starts_at, ends_at, prebook_cap, prebook_block, walkin_cap, walkin_block, online_cap, online_block, overrun_minutes, status (active/cancelled), cancel_reason | No overlap per counter or per provider (exclusion constraint) |
| `closed_dates` | entity_id, location_id, date, reason |  |
| `pipelines` | entity_id, location_id, name, capacity, on_done_queue_id (always null in this build), current_version |  |
| `pipeline_versions` | entity_id, pipeline_id, version, created_at |  |
| `pipeline_stages` | entity_id, pipeline_version_id, position (1 to 5), name, counter_id, is_done |  |
| `pipeline_entry_counters` | entity_id, pipeline_id, counter_id |  |
| `displays` | entity_id, location_id, name, layout, privacy, voice_languages, voice_repeat, hide_first_stage, secret_hash, paired_at, last_heartbeat_at | Device, not a user |
| `display_counters` | entity_id, display_id, counter_id |  |
| `display_pairings` | entity_id (null until confirmed), code_hash, expires_at, confirmed_display_id | Short-lived pairing codes |
| `booking_links` | entity_id, location_id, provider_id (nullable), label, code_hash (SHA-256 of the address, unique), code (only links from before D-0383) with code_ends_at, active |  |
| `booking_lists` | entity_id, location_id, consent, confirmed_by | A list that was booked (D-0387); the file is not kept |
| `booking_list_rows` | booking_id (key), entity_id, list_id, position, sent_at, sent_by | Which booking came from which row; no name or number here |
| `short_links` | entity_id, location_id, code, destination_url, scans | QR on prints |
| `tags` | entity_id, name, colour, deleted_at |  |
| `messaging_connections` | entity_id, channel (sms/whatsapp), provider, encrypted_keys, sender_id, status, verified_at, inbound_at (the last reply, D-0443) | Keys encrypted; never readable by the browser |
| `message_templates` | entity_id, location_id (nullable), kind, language, body, provider_template_id |  |
| `voice_clips` | entity_id (null = platform), language, clip_key, storage_path | Platform clips plus tenant uploads |

### 1.3 People and the day

| Table | Key columns | Notes |
| --- | --- | --- |
| `contacts` | entity_id, phone_e164 (unique per entity, nullable for anonymous), identity_removed_at | Shared across branches |
| `persons` | entity_id, contact_id, name, is_anonymous, identity_removed_at | Many per contact. Name only. |
| `consents` | entity_id, contact_id, given (bool), channel, source, recorded_by, confirmed_at, created_at | Append-only history. A desk consent counts only with `confirmed_at` (D-0341) |
| `bookings` | entity_id, location_id, person_id, shift_id, bracket_start, reference, source_kind (counter/link), source_counter_id, source_user_id, booking_link_id, no_mobile, status, outcome, moved_to_booking_id |  |
| `visits` | entity_id, location_id, business_date, person_id (nullable), booking_id, token_series (main/D/P), token_number, headcount, outcome, checked_in_at, checked_out_at, checkout_kind, last_activity_at | Unique (location_id, business_date, token_series, token_number) |
| `visit_tags` | entity_id, visit_id, tag_id |  |
| `queue_entries` | entity_id, location_id, queue_id, visit_id, shift_id, sort_key, state, recall_count, moveback_cycles, label (returning/transferred/direct/null), entered_at, origin_checkin_at, last_called_at | State cached; rebuildable from events |
| `pipeline_orders` | entity_id, location_id, pipeline_id, pipeline_version_id, visit_id, stage_position, opened_at, ready_at, collected_at | Cached; rebuildable |
| `token_counters` | entity_id, location_id, business_date, series, last_number | Row-locked when issuing numbers |
| `token_reservations` | entity_id, location_id, business_date, device_id, token_number, used_at | Offline numbers |
| `outbox` | entity_id, location_id, kind, contact_id, visit_id, booking_id, channel, payload, status, attempts, send_after, sent_at, error | Automatic messages |
| `daily_aggregates_*` | entity_id, location_id, business_date, dimension ids, counts and percentiles | Identity-free nightly totals |

### 1.4 The event log

`events` columns:

- id
- entity_id, location_id
- occurred_at (server time)
- client_occurred_at (device time, used for offline replays)
- client_event_id (unique per entity, for idempotency)
- kind
- actor_user_id, device_id, counter_id
- visit_id, booking_id, queue_entry_id, pipeline_order_id
- reverses_event_id
- reason
- data (jsonb)

Event kinds:

- Booking: `booking.created`, `booking.cancelled`, `booking.moved`
- Visit: `visit.checked_in`, `visit.walk_in`, `visit.direct`, `visit.otc`, `visit.headcount_set`, `visit.checked_out`
- Queue: `queue.called`, `queue.recalled`, `queue.moved_back`, `queue.missed`, `queue.served`, `queue.transferred_out`, `queue.transferred_in`, `queue.returning`
- Touchpoints and pipelines: `touch.tapped`, `order.created`, `order.stage_advanced`, `order.ready`, `order.collected`
- Desk prompts: `prompt.shown`, `prompt.answered` (wait-gap, overrun, quieter bracket, last-visit guard)
- Overrides: `cap.override`, `guard.override`, `call.out_of_order`, `no_mobile.used`
- Corrections: `event.undone`, `event.corrected`
- Other: `tag.set`, `tag.removed`, `message.sent`, `display.offline`, `display.online`

Rules:

- No UPDATE or DELETE on `events` for anyone, including the table owner. Enforced by a trigger and by revoked privileges.
- Undo writes `event.undone` pointing at the original. Projections and reports ignore reversed events.
- Indexes: (entity_id, location_id, occurred_at); (visit_id, occurred_at); (queue_entry_id); (counter_id, occurred_at); unique (entity_id, client_event_id).
- Partition by month once the table passes about 20 million rows; design the indexes so partitioning needs no code change.
- A projection rebuild function exists per projection (`queue_entries`, `pipeline_orders`, `visits` state) and a test proves rebuilding from events gives the cached values.

### 1.5 Policies

- **Read policies** compare `entity_id` with the token claim, wrapped as `(select ...)` so it is evaluated once per query. Location policies use `location_id = any (coalesce((select private.my_location_ids()), '{}'))`. Never call a function per row.
- **No insert, update or delete policies** for signed-in users on business tables. Every write goes through a `security definer` function that, in one transaction:
  1. pins `search_path`;
  2. re-reads the caller's entity from the token;
  3. checks the permission;
  4. validates;
  5. writes the event and the projections;
  6. writes the outbox rows (if any);
  7. audits;
  8. broadcasts the realtime message.
- **Display devices** read their feed only through a function that needs the device secret. The anon role can run only that function, the booking-link functions and sign-in helpers.
- **Service role** is used only by scheduled jobs and the message sender, and those still filter by `entity_id`.
- Location access is checked against the user's current branch assignments in the database (not stored in the token), so removing someone from a branch takes effect immediately.

## 2. Server actions

Screens never write tables. Each staff action is one database function call that checks, writes the event and projections, audits and returns the new state in one transaction. Every action takes a `client_event_id` (a UUID made by the screen), so a retried press is recorded once. Every input is validated with a Zod schema in the web layer and again in the database function.

| Area | Actions |
| --- | --- |
| Booking | `book`, `check_booking_list` (read), `book_list`, `mark_list_sent`, `cancel_booking`, `move_booking`, `bracket_fill` (read), `explain_bracket` (read) |
| Arrival | `check_in`, `walk_in`, `overrun_check` (read, before the token), `set_headcount`, `checkout`, `reprint` |
| Calling | `call_next`, `finish_visitor`, `call_again`, `move_back_and_call_next`, `call_token` (manual), `direct_token` |
| Moves | `mark_returning`, `transfer`, `last_visit_guard` (read), `answer_prompt` |
| Touchpoint and pipeline | `tap`, `create_order`, `advance_order`, `collect_order`, `issue_otc_token` |
| Corrections | `undo_event` (own event, 60 s), `correct_event` (manager, reason) |
| Tags | `set_tag`, `remove_tag` |
| Display (device) | `display_pair_start`, `display_pair_confirm` (admin), `display_feed`, `display_heartbeat` |
| Booking link (public) | `link_meta`, `link_availability`, `link_request_code`, `link_verify_code`, `link_confirm` |
| Setup | CRUD per setup record, `upload_shifts` (validate all rows, then save all or nothing), `copy_last_week`, `generate_shifts` |

**Concurrency** (D-0304). Every action on the flow of a branch first takes that branch's lock (`private.lock_branch`), then its rows in one fixed order: shift, booking, queue, visit, then the visit's tokens and jobs. So two presses never call two people, one person is never called by two counters, and two actions never wait for each other in a circle. The nightly jobs skip a visit somebody holds. The server sends an action once more by itself when the database gave up on it. Token numbers come from the per-branch, per-day, per-series `token_counters` row updated in the same transaction.

**Read functions per screen.** Prefer one database function that returns everything a screen needs over several separate table reads.

## 3. Live updates

- After each write, the database function broadcasts a small message on narrow Supabase Realtime channels: `queue:<queue_id>`, `hall:<hall_id>`, `counter:<counter_id>`, `display:<display_id>`, `location:<location_id>:frontdesk`. A message holds only the kind and ids, never names or phones.
- Screens re-read their data from the server when a message arrives.
- Every screen also re-reads every 20 seconds while visible, as a safety net, and never while hidden (D-0162). Paired displays re-read on their realtime ping and every 5 seconds (D-0115).
- Targets:
  - an action reaches every affected screen in under 2 seconds;
  - search-as-you-type answers in under 300 ms;
  - check-in to printed token takes under 3 seconds;
  - a TV recovers within 30 seconds of the network returning.

## 4. Scheduled jobs (pg_cron; each safe to re-run)

| Job | When | What |
| --- | --- | --- |
| Display health | Every minute | Marks displays offline after 5 minutes without a heartbeat; writes `display.offline`; notifies the branch manager, also by the ways the organisation switched on (D-0446) |
| Idle checkout | Every 5 minutes | Closes visits per the checkout rules with the last activity time |
| Day-end sweep | Every minute, on each open visit that is due: from 23:59 branch time of its business day, or 2 hours after its shift when that ends later (`private.day_end_due`, D-0309). Visits only where the nightly checkout switch is on (D-0141), bookings everywhere | Closes open visits, marks no-shows, closes Missed, re-spaces queue keys |
| Outbox sender | Every minute (host cron calling a protected route with a secret) | Sends due messages |
| Shift generation | Nightly | Keeps shifts generated from patterns 12 weeks ahead |
| Retention | Nightly | Removes identity per the privacy rules, for every visitor and every organisation (D-0340) |
| Short-lived data | Hourly (`qudesk-link-codes`) | Deletes one-time codes after a day the copies of answers after 48 hours (D-0342), and reserved numbers after 35 days (D-0344) |
| Audit chain check | Nightly | Verifies the hash chain and alerts the platform on a break |
| Daily aggregates | Nightly | Identity-free daily totals per provider, counter, bracket and hour |
| Notification expiry | Nightly | Deletes notifications older than 90 days; outbox rows older than 90 days; marks of browsers not used for 400 days |

## 5. Offline check-in at the front desk

The front desk keeps working without internet, from opening to closing and into the next days; every other screen needs the connection (D-0344 to D-0347).

**What the device keeps.** Whenever the front desk page is online it fetches, for today and the next two days that have shifts (within a week):

- its reserved token numbers for each day: as many as the busiest day of the last 4 weeks, at least 20 and at most 200, from 999 downward; filled up again when fewer than 20 are left. A page that was opened less than ten minutes ago holds 20. However many computers open the page, the desk keeps room for one and a half times its busiest day, and its own numbers step over the reserved ones;
- the shifts, with provider, letter, counter and hours, and the moment each business day begins and ends;
- the bookings of those days, for people with `visits.create`. The mobile is masked as on every screen;
- the branch's time beside the computer's own, and when the sign-in ends by itself.

**Opening without internet.** A service worker keeps one page, `/offline-desk`, and its built files. The page is the same for everybody and holds nobody's data; the browser fills it from what the desk kept. Any page of the desk that cannot be reached, that brings nothing in 15 seconds or that reports trouble leads to it. When the full desk opens again it goes back there by itself; it tries that page first, so that a site in trouble does not send people back and forth. The desk asks every 20 seconds whether QuDesk still answers, because a line can be dead while the network looks fine.

**A check-in while offline.**

- The form checks the date before it gives a number: the moment must lie in a day that is kept, and the clock may not stand before the last save. A clock that was already wrong at the last save is put right by the difference, and the desk says how wrong it is. Otherwise it says what the computer's clock says and gives no number.
- It takes name, mobile, provider, headcount and the consent tick, or finds a booking by name, last digits or reference. It gives the next free number of that day and prints the token from a local template.
- Somebody who may only check in people with a booking has to find the booking first.
- Each check-in is a record of its own in IndexedDB, with who made it, and its number is taken in the same step.

**When the connection is back** each one is sent to `/api/desk`, an address that stays the same through updates, with its `client_event_id`, its day and its real arrival time, so waits are measured correctly and nothing is recorded twice.

- One that cannot be sent now is passed over and tried again; the others go on. One made while others are being sent goes in the same round.
- One that is refused stays on the desk with its name and the reason until somebody presses Try again or Clear.
- A check-in from an earlier day goes into that day with its own token, as a visit that the day end closed. The desk says how many went into an earlier day.
- A shift that was cancelled, taken off the board (`private.removed_shifts` remembers it for 35 days) or is over, or a booking that was closed meanwhile, does not stop the check-in. A shift that somebody changed, or that was made again from its pattern, counts as the same one while the provider has the same hours. Otherwise the desk shows it until somebody presses Done.
- A consent counts from the moment it was given: a later no is never overruled by one that is sent after it. It names the person who was signed in when it was read out.
- No automatic token message goes out for a check-in older than 15 minutes.
- A manager sees these in the live view, labelled "Checked in offline": a possible repeat (same mobile at the branch within 2 hours), a passed hard cap, and the cases above.

**Names on the device** are locked with a key that this browser can use but not read out. Signing out deletes the kept bookings and makes every other name unreadable; with nothing waiting the key goes too. A sign-in that has run out (hours without use, or the daily time) counts the same, also without internet. While check-ins wait, Sign out asks first. Without internet it locks the computer at once and ends the sign-in as soon as QuDesk answers, before anything is sent, also when the window was closed meanwhile. A desk nobody is signed in to still checks people in, without bookings and without the consent tick. What waits is sent when somebody of the organisation signs in on that device again. This protects against somebody who looks through the browser's files or pages, not against a technician with the running computer.

## 6. Messaging adapter

- One interface: `send({channel, to, templateKind, language, variables}) -> {ok, providerMessageId | error}`. Two implementations: one DLT-compliant Indian SMS provider (builder picks one and logs it) and the Meta WhatsApp Cloud API. No connection means "not sent: no connection", and the flow carries on.
- Automatic messages are written to `outbox` in the same transaction as the event that causes them.
- The sender takes due rows with `for update skip locked`, for 5 minutes; if it stops, the next one goes on, so no two send the same message. When the provider doesn't say whether it took a message, it is not sent again, except a one-time code (D-0440). The content is emptied once a message is sent or dropped (D-0441). Before sending it checks the connection, the consent, quiet hours (9 PM to 8 AM; one-time codes ignore quiet hours) and the once-per-kind rule (a unique index on kind and visit, or kind and booking). It retries up to 3 times with backoff, but not what can never succeed, and drops a message not sent within 24 hours.
- Provider keys are encrypted with a key held only in the host's environment. Only the sender and the connection test decrypt them.
- **wa.me links** are built in the browser as `https://wa.me/<digits>?text=<url-encoded template>` and need no connection.
- **Booking-link codes**: 6 digits from a cryptographic source, hashed, 10 minutes, 3 tries, at most 3 sends per mobile per 15 minutes.
- **Replies** come in at `/api/replies/<secret address>`, one address for each connection. Only STOP is read; the words are not kept (D-0443).
- **Staff notifications** go through a separate dispatcher, `private.notify`: in-app always; email, SMS and WhatsApp when switched on. It only writes down what to send, so a failed send never breaks the action that triggered it. The list of notices is `lib/notifications/events.ts` (D-0445).

## 7. Printing

- `/print/token/<visit>` and `/print/slip/<order>` render a self-contained 80 mm HTML page, with the QR drawn server-side as SVG. The page calls `window.print()` on load and closes.
- Counter PCs run Chrome with `--kiosk-printing` and the thermal printer set as default, so printing has no dialog. `docs/sop/counter-pc-printing.md` gives the exact set-up of a counter PC.
- Any 80 mm USB or network ESC/POS thermal printer with an operating system driver works.
- The offline print template is a local copy of the token template held by the service worker.

## 8. The TV app and voice

- **The display is a web page** (`/tv`) that works in any modern browser on a TV, a mini PC or a stick.
- **Android TV wrapper.** A one-activity Kotlin WebView app that opens `/tv` full screen, keeps the screen on, starts on boot, reloads when the network returns, and allows audio without a tap. It is distributed as an APK for sideloading, signed with one permanent key (D-0403), and has no logic of its own. It lives in `apps/tv-android/` in the same repository.
- **Voice clips** are static audio files per language: numbers 1 to 999, "Token number", "please go to", "Recall", the D and P letters, and "counter" for the numbered fallback. They are generated once with a neural text-to-speech service and checked by a native speaker of each language; a sample of 20 clips is enough to approve a voice. The clips of a language are one file in the public bucket `app-files`, named by its content; the display keeps it (D-0401, D-0402). An organisation can upload its own recording for any clip, including one clip per counter name.
- **Playback** joins clips in order: "Token number" + "23" + "please go to" + "Desk 2". It plays once per enabled language, and calls are queued so they never overlap.
