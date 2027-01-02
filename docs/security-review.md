# Security review

Phase 10 review of every public database function and every server route. Rows are made from the migrations, and each row was then read by hand. `exposure.test.ts` fails if a public function is missing from this file, so each new function must be reviewed before it can merge.

## How access is enforced

These controls apply to every row below. Each one is proved by a database test that runs on every pull request.

| Control | How | Proved by |
| --- | --- | --- |
| Tenant isolation | Every tenant table has `entity_id`, row-level security, a read policy built on `(select private.current_entity_id())`, and an `(entity_id, …)` index. No table grants insert, update or delete to `anon` or `authenticated`. | `isolation.test.ts` (every public table, two organisations, each role) |
| Writes only through checked functions | Every write is a `security definer` function with `set search_path = ''`. It calls `private.require_permission` (an active member whose role holds the key), or `private.console_admin` and `private.console_writer` (a live console session, and for a write a second step from the last 5 minutes) before any read or write. | `users-roles.test.ts`, the permission cases in each feature test |
| Location scope | A function that takes a location, counter or record id checks that it belongs to the caller's organisation and assigned locations (`require_location`, `require_counters_at`, `record_location`). Otherwise it refuses with `location_forbidden` or `not_found`. | the "other organisation" cases in each feature test |
| Counters and waiting areas | One rule each: `private.at_counter`, `private.runs_hall`. Every function that takes a counter, waiting area or multi-stage job uses them (D-0285). | `walls.test.ts` |
| Every function with foreign numbers | Each function is called with another organisation's numbers and with numbers that exist nowhere; the answers must be equal. The same is done for another location's numbers. New functions join by themselves. | `walls.test.ts` |
| Tables | A table no screen reads directly has the policy `…_no_direct_read`. Staff, providers and everything tied to a counter, waiting area, TV or multi-stage job stop at the reader's locations. | `walls.test.ts` |
| What anon can run | `anon` can execute only the 82 functions listed below as "anon + signed in" or "anon". All of them also need the server RPC secret. Those of the Product Admin Console need a live console session as well, except the ones that open it. That secret lives only in the Vercel server environment and the database keeps only its SHA-256. | `exposure.test.ts` |
| Private helpers | Nothing in schema `private` can be run by `anon`. `authenticated` can run only the ten policy helpers. | `exposure.test.ts` |
| Job functions | Only `service_role` can run the provisioning job functions, and only after the route's job secret check. pg_cron jobs run inside the database. | `exposure.test.ts` |
| Idempotency | Every write takes a client event id. A repeated call returns the first result and writes nothing again. | `receipt` cases in feature tests |
| Append-only log | `events` and `audit_logs` refuse update and delete through triggers, for the table owner too. Undo is a reversal event. | `audit.test.ts` |
| Audit chain | Audit rows are hash-chained per organisation. A nightly job checks the chain. | `audit.test.ts` |
| No identity in logs | Audit diffs, realtime messages, TV feeds, prints (except the name on a collection slip) and exports carry ids, token numbers and the last 4 phone digits at most. | `displays.test.ts`, `privacy.test.ts`, `reports.test.ts`, words and logging guards |
| Policies | No bare `auth.uid()` or `auth.jwt()` and no per-row function call in a policy. | `check:migrations` guard |
| Secrets | No secret in git. The secret scan runs on every pull request. Messaging keys are encrypted with `MESSAGING_KEYS_SECRET` and never returned to a browser. | Secret scan job, `messaging.test.ts` |
- **Stolen passwords.** Every place where a password is chosen (first password, invite link, change, set by an admin, Product Admin Console) asks the public list of stolen passwords first. The list gets five characters of a SHA-1 print, never the password, the print or who asks. No answer within 2 seconds means yes, and a line in the log (D-0483).

## Server routes

| Route | Who may call it | Checks |
| --- | --- | --- |
| `ai_activity` | signed in | own rows only, or every user's for the Super Admin (D-0420); refused through an AI token | AI Activity (v6.1 §22.7, D-0215) |
| `ai_activity_exported` | signed in | Super Admin, and permission `audit.export`; audited (row count only); refused through an AI token | AI Activity export (§22.7) |
| `ai_offer` | signed in | says only why the caller's own organisation cannot have AI access (plan, not open yet), or nothing | Role Master and AI Assistant rule screen (§22.4, §22.5) |
| `ai_connection_open` | anon | server RPC secret; called by the connect page after sign-in and two-factor; checks that AI is open for the organisation, plan, role, user switch; rate limited; connections and refusals audited | connect page (§22.2, D-0213) |
| `ai_connections_list` | signed in | Super Admin; refused through an AI token | AI Assistant rule screen (§22.4) |
| `ai_disconnect` | signed in | own connection, or anyone's / all for the Super Admin; ends consent and the app's Supabase sessions; audited; refused through an AI token | §22.4, §22.6 |
| `ai_tool_begin` | signed in (AI token) | AI gate; called once for every request, and for each further message of a batch; rate limited per user (60/min) and per organisation (300/min) | /connect-ai endpoint (§22.3) |
| `ai_tool_log` | signed in (AI token) | writes one AI Activity row for the caller's own connection, only through QuDesk's AI address (D-0281); plain words built by QuDesk, scrubbed | /connect-ai endpoint (§22.7) |
| `ai_refused` | signed in (AI token) | writes one AI Activity line for the caller's own connection, at most one in ten minutes, only through QuDesk's AI address (D-0281); the reason is found by the database | /connect-ai endpoint (§22.7) |
| `closed_days` | signed in | location in scope | holidays |
| `copy_holidays` | signed in | permission `holidays.manage`; only holidays of locations in scope; idempotent (client event id); audited | holidays |
| `import_holidays` | signed in | permission `holidays.manage`; every location in scope; at most 300 rows; idempotent (client event id); audited | holidays |
| `job_unused_files` | service role (jobs) | granted to the service role only; lists files no record names | Unused uploads (D-0466) |
| `job_unused_files_done` | service role (jobs) | granted to the service role only; writes a count to the audit trail | Unused uploads (D-0466) |
| `list_holidays` | signed in | permission `holidays.view`; only holidays of locations in scope | holidays |
| `my_ai_state` | signed in | the caller's own AI access and connections | connect page, AI Assistant page |
| `my_photo` | signed in | own photo only (own row, own organisation) | Profile photo (D-0465) |
| `organisation_super_admins` | signed in | `organisation.view` or `organisation.manage`; own organisation only | Organisation details (D-0467) |
| `remove_holiday` | signed in | permission `holidays.delete`; every location it applies to in scope; idempotent (client event id); audited | holidays |
| `save_holiday` | signed in | permission `holidays.manage`; every location before and after in scope; idempotent (client event id); audited | holidays |
| `save_my_photo` | signed in | own photo only; a JPEG of at most 150 KB | Profile photo (D-0465) |
| `set_my_ai_access` | signed in | the caller only; Off ends their connections; audited; refused through an AI token | §22.6 |
| `set_role_ai_assistant` | signed in | permission `roles.manage`; the Super Admin role is locked; grantable check like role edits; Yes only while the plan includes it and AI is open for the organisation; No ends that role's connections; audited; refused through an AI token | Role Master (§22.5) |
| `GET /api/version` | Anyone | Returns the build commit only. No session, no data. |
| `POST /api/jobs/provision` | the app | `CRON_SECRET` bearer. Creates auth accounts for invited users with no password. |
| `GET /api/jobs/minute` | Vercel Cron | `CRON_SECRET` bearer. The same provisioning, a look at the sign-in page, and the alarm emails to the address in `ALARM_EMAIL`. Service key; no names, phones or record text. |
| `POST /api/jobs/outbox` | pg_cron or the app | `CRON_SECRET` bearer, or a database kick token checked by `job_kick_ok`. Sends due messages through the organisation's own connection. Uses the server RPC secret, never the service key. |
| `POST /api/jobs/app-files` | the workflow "App files" on `main` | GitHub's signed pass for that run, checked for signature, repository, branch, workflow file, event and end time (D-0402). Answers with a signed address for one new file whose name is on the list; a file that is there is never replaced. Service key. |
| `GET /api/jobs/app-files`, `GET /tv.apk` | anyone | Redirects to a public file of the app (built-in voice, TV app). No key, no data. |
| `POST /api/privacy/access/[id]` | Signed in | `data_request_access`: `privacy.manage` and same organisation, audited. |
| `GET /api/reports/export` | Signed in | `report_run` plus `report_export_logged`: `reports.export`, audited. The CSV has no names or phones, and formula injection is blocked. |
| `GET /api/audit/export` | Signed in | `audit_export`: `audit.export`, own organisation and own locations, audited. No line holds a visitor's name or mobile, and formula injection is blocked. |
| `GET /api/tv` | A paired TV | Device secret from the TV's cookie, checked by `display_feed` and `display_heartbeat`. Token numbers only. |
| `/offline-desk` page | Anyone | Static page without data (D-0347). The browser fills it from what a signed-in desk kept: names locked, deleted or unreadable after sign-out. It asks only `/api/desk` whether QuDesk answers. |
| `GET, POST /api/desk` | Signed in | Session checked in the proxy; POST only from our own origin. Keeps (`reserve_tokens`), sends (`offline_check_in`) or signs out; the database checks the rights. |
| Every path on the console address | Anyone, but nothing without its own session | One route handler; the proxy sends that address there and nowhere else, and any other address gets a 404. Form posts only from its own origin; plain pages with one small script of their own, allowed by a nonce; no caching. It calls only the `console_*` functions, with the server secret (D-0363, D-0370). |
| `/tv`, `/b/...`, `/q/...` pages | Anyone | Pairing, the public booking link (rate limited, phone code, Turnstile) and the QR redirect. Each calls only the anon functions listed below, with the server secret. |
| Signed-in pages and server actions | Signed in | Each action validates with Zod, then calls one function below as the user. The service key is never on a user request path. |

## Public database functions

| Function | Who may call it | Checks | Migration |
| --- | --- | --- | --- |
| `advance_order` | signed in | permission `orders.advance`; location in scope; idempotent (client event id); at a counter of its stages (D-0285) | touchpoints pipelines checkout |
| `answer_prompt` | signed in | member; location in scope; records the answer to an advisory prompt (never blocks); idempotent (client event id); event; `calls.manage` or `calls.create`, for one's own waiting area or counter (D-0285) | calling |
| `audit_export` | signed in | permissions `audit.view` and `audit.export`; only lines of locations in scope; at most 10,000 lines, more is refused and not cut; audited with the filters and the count | log and links (D-0476) |
| `app_shell_context` | signed in | acts only on the caller (`auth.uid()`) | organisations users roles |
| `audit_search` | signed in | permission `audit.view`; audited | profile and audit search |
| `auth_device_trusted` | anon + signed in | server RPC secret | auth support |
| `auth_login_lookup` | anon | server RPC secret; rate limited; counts the try under a hash of the name typed and the address before it is judged; the same for a name nobody has (D-0283) | auth support |
| `auth_login_result` | anon | server RPC secret; audited, a closed name too (D-0283) | auth support |
| `auth_record_sign_in` | anon | server RPC secret; keeps 50 per user, no names; keeps a print of the browser's own mark and tells the person of a new one (D-0445) | sign-in history (D-0146) |
| `auth_code_deliver` | anon | server RPC secret; called by the app after it proved the signature of the sign-in service; puts a code in the line for a confirmed mobile, or answers "email"; limited per organisation (D-0444) | auth support |
| `auth_mobile_way` | anon | server RPC secret; yes or no for the whole product, never about one name (D-0444) | auth support |
| `auth_otp_can_try` | anon | server RPC secret; answers for one code request, a person's or nobody's (D-0283); a code that went by SMS or WhatsApp opens a first step only (D-0444) | auth support |
| `auth_otp_request` | anon | server RPC secret; rate limited; a request for a name nobody has is kept and answered like any other (D-0283); one that confirms a mobile needs the password first (D-0444) | auth support |
| `auth_otp_result` | anon | server RPC secret; audited; a wrong second code counts towards the second-step lock (D-0283) | auth support |
| `auth_resolve_identifier` | anon + signed in | server RPC secret; returns a username only to the server, never says whether a number exists; only an earlier version of the website asks for it (D-0283) | mobile-number sign-in (D-0154) |
| `auth_session_check` | anon | server RPC secret; answers for a session the end of a sign-in recorded, and refuses any other (D-0280); applies revocation and the organisation auto sign-out (8 hours for a product admin); forced sign-outs audited; says when the second step is still due, and then the database gives the session nothing (D-0287) | sessions (v6.1 §5.5, D-0201) |
| `auth_session_complete` | anon | server RPC secret; called by the app at the end of every sign-in; records that Supabase session (only for its own user, staff or product admin) with how it was done. Without it the database gives the session nothing (D-0280); and whether and how the second step was passed, so later weakening knows how fresh it is (D-0287) | sessions (v6.1 §5.7, D-0219) |
| `auth_signed_out` | signed in | only from a session QuDesk recorded; audited in the person's own organisation; marks only the caller's own current session signed out | auth support, sessions (D-0201) |
| `auth_trust_device` | anon + signed in | server RPC secret | auth support |
| `auth_try_done` | anon | server RPC secret; takes back a counted try when the password was right or could not be judged (D-0283) | auth support |
| `auth_username_available` | anon + signed in | server RPC secret; rate limited | auth support |
| `book` | signed in | permission `bookings.create`, `has bookings.no_mobile`; idempotent (client event id); audited; event | register and booking |
| `booking_day` | signed in | permission `bookings.create`, `has bookings.view`; location in scope | register and booking |
| `booking_link_counts` | signed in | permission `booking_links.view` or `booking_links.manage`; location in scope; numbers only | log and links (D-0477) |
| `bookings_for_day` | signed in | permission `bookings.view`, `has contacts.view`; location in scope | bookings screen and register |
| `bracket_inputs` | signed in | member; location in scope; read-only forecast inputs | register and booking |
| `bracket_inputs_many` | signed in (security invoker) | runs as the caller and calls `bracket_inputs` for each shift id (at most 200), so the same checks apply | bookings screen |
| `call_again` | signed in | `require_caller`: assigned to the counter and holds its call permission, as provider or operator per `counters.call_by`; idempotent (client event id); an operator only in their own waiting areas (D-0285) | calling |
| `call_list` | signed in | permission `bookings.view`; location in scope; whole number with `contacts.phone_full` only (D-0285) | register and booking |
| `call_next` | signed in | `require_caller` (as above); idempotent (client event id); an operator only in their own waiting areas (D-0285) | calling |
| `call_token` | signed in | permission `calls.manage`, `has calls.out_of_order`; idempotent (client event id); event; an operator only in their own waiting areas (D-0285) | calling |
| `finish_visitor` | signed in | `require_caller` (as above); idempotent (client event id); an operator only in their own waiting areas (D-0285) | calling |
| `cancel_booking` | signed in | permission `bookings.cancel`; location in scope; idempotent (client event id); audited; event | register and booking |
| `cancel_shift` | signed in | permission `shifts.manage`; location in scope; idempotent (client event id); audited; event | register and booking |
| `check_in` | signed in | permission `visits.create`; location in scope; idempotent (client event id); audited | visits and tokens |
| `checkout` | signed in | permission `visits.checkout`; idempotent (client event id); audited; a counter only when at it (D-0285) | touchpoints pipelines checkout |
| `collect_order` | signed in | permission `orders.advance`; location in scope; idempotent (client event id); at a counter of its stages (D-0285) | touchpoints pipelines checkout |
| `copy_last_week` | signed in | permission `shifts.manage`; location in scope; idempotent (client event id); audited | shifts |
| `correct_event` | signed in | permission `events.correct`; location in scope; idempotent (client event id); audited | visits and tokens |
| `counter_view` | signed in | permission `calls.manage`, `has calls.out_of_order`, `has contacts.view`; location in scope; at that counter or running its waiting area (D-0285) | touchpoints pipelines checkout |
| `create_location` | signed in | permission `locations.manage`; idempotent (client event id); audited | organisations users roles |
| `create_order` | signed in | permission `orders.create`; idempotent (client event id); audited; at that counter (D-0285) | touchpoints pipelines checkout |
| `create_user` | signed in | permission `users.create`, `has users.landing_page`; idempotent (client event id); audited; optional first password arrives only as a bcrypt hash (D-0135); a password hash only with the server RPC secret (D-0282) | organisations users roles, admin set password |
| `data_request_access` | signed in | permission `privacy.manage`; audited; visitors of the caller's locations, or a request the caller took (D-0285) | privacy |
| `data_request_close` | signed in | permission `privacy.manage`; idempotent (client event id); audited; visitors of the caller's locations, or a request the caller took (D-0285) | privacy |
| `data_request_correct` | signed in | permission `privacy.manage`; idempotent (client event id); audited; an open correction of a visitor without a mobile, of the caller's locations or taken by the caller (D-0340) | privacy |
| `data_request_open` | signed in | permission `privacy.manage`; idempotent (client event id); audited | privacy |
| `data_request_open_for` | signed in | permission `privacy.manage`; idempotent (client event id); audited; a booking or token of the caller's own locations only (D-0340) | privacy |
| `data_request_remove` | signed in | permission `privacy.manage`; idempotent (client event id); visitors of the caller's locations, or a request the caller took (D-0285) | privacy |
| `data_requests_list` | signed in | permission `privacy.manage`; visitors of the caller's locations, or a request the caller took (D-0285) | privacy |
| `decline_switch` | signed in | permission `visits.create`; location in scope; idempotent (client event id); audited; event | visits and tokens |
| `delete_booking_link` | signed in | permission `booking_links.manage`; idempotent (client event id); audited | branch structure |
| `delete_counter` | signed in | permission `counters.manage`; idempotent (client event id); audited | branch structure |
| `delete_display` | signed in | permission `displays.manage`; idempotent (client event id); audited | branch structure |
| `delete_hall` | signed in | permission `halls.manage`; idempotent (client event id); audited | branch structure |
| `delete_messaging_connection` | signed in | permission `messaging.manage`; idempotent (client event id); audited | messaging |
| `delete_pipeline` | signed in | permission `pipelines.manage`; idempotent (client event id); audited | branch structure |
| `delete_provider` | signed in | permission `providers.manage`; location in scope; idempotent (client event id); audited | branch structure |
| `delete_letterhead` | signed in | permission `letterheads.delete`; location in scope; the organisation's own stays; idempotent (client event id); audited | letterhead (D-0463) |
| `delete_reason` | signed in | permission `reasons.delete`; every location it applies to in scope; one reason for all locations stays; idempotent (client event id); audited | reasons (D-0462) |
| `delete_role` | signed in | permission `roles.manage`; can grant only own permissions; idempotent (client event id); audited | organisations users roles |
| `delete_shift_pattern` | signed in | permission `shifts.manage`; idempotent (client event id); audited | shifts |
| `delete_shift_time` | signed in | permission `shifts.manage`; record location in scope; idempotent (client event id); audited | shift_times |
| `delete_tag` | signed in | permission `tags.manage`; every location it applies to in scope; idempotent (client event id); audited | branch structure |
| `delete_voice_clip` | signed in | permission `displays.manage`; idempotent (client event id); audited; a counter of the caller's locations (D-0285) | displays voice |
| `desk_contact_lookup` | signed in | permission `bookings.create`, `has visits.create`, `has visits.walk_in`; location in scope | register and booking |
| `direct_token` | signed in | permission `direct_tokens.create`; idempotent (client event id); audited; an operator only in their own waiting areas (D-0285) | calling |
| `display_feed` | anon + signed in | server RPC secret; TV device secret | displays voice |
| `display_health` | signed in | member; location in scope; read-only TV status | displays voice |
| `display_heartbeat` | anon + signed in | server RPC secret; TV device secret | report facts |
| `display_pair_confirm` | signed in | permission `displays.manage`; ten wrong codes in 15 minutes stop the person (D-0289, D-0389); idempotent (client event id); audited | branch structure |
| `display_pair_start` | anon + signed in | server RPC secret; a ceiling per address (D-0389); code from the secure generator (D-0289) | branch structure |
| `display_preview` | signed in | permission `displays.manage`; location in scope | displays voice |
| `display_test_voice` | signed in | permission `displays.manage`; idempotent (client event id) | displays voice |
| `display_unpair` | signed in | permission `displays.manage`; idempotent (client event id); audited | branch structure |
| `find_token` | signed in | permission `visits.view`; location in scope | visits and tokens |
| `find_visits` | signed in | permission `visits.view`, `has contacts.view`; location in scope | touchpoints pipelines checkout |
| `list_sessions` | signed in | Super Admin only; own organisation | sessions (D-0201) |
| `set_setup_steps` | signed in | Super Admin only | Set-up steps on or off (D-0468) |
| `set_user_password` | signed in | permission `users.edit`; may manage that user; not your own account; takes only a bcrypt hash (checked); writes Supabase Auth's hash and ends that account's sessions, or queues the hash for provisioning; idempotent (client event id); audited `users.password_set_by_admin` with no secret (D-0135); a password hash only with the server RPC secret (D-0282); nobody with more rights than the caller, refusals recorded (D-0284) | admin set password |
| `set_counter_halls` | signed in | permission `counters.manage`; counter and waiting areas at a location of the caller; front desks only; idempotent (client event id); audited `counters.halls_set`; grants no permission (D-0139) | front desk halls |
| `set_user_modules` | signed in | permission `users.edit`; may manage that user; module keys checked; a module only narrows the role (role AND module), never grants; idempotent (client event id); audited `users.modules_set` (D-0138) | user modules |
| `rename_user` | signed in | permission `users.edit`; may manage that user; username unique across users and product admins; idempotent (client event id); audited `users.renamed` (D-0137); nobody with more rights than the caller, refusals recorded (D-0284) | rename user |
| `force_password_reset` | signed in | permission `users.edit`; may manage that user; idempotent (client event id); audited; nobody with more rights than the caller, refusals recorded (D-0284) | organisations users roles |
| `front_desk_lists` | signed in | permission `visits.view`, `has contacts.view`; location in scope; a right of the desk: `visits.create`, `visits.walk_in` or `calls.manage` (D-0285) | touchpoints pipelines checkout |
| `front_desk_view` | signed in | permission `visits.view`, `has contacts.view`; location in scope; a counter only of that location and at it (D-0285); a right of the desk: `visits.create`, `visits.walk_in` or `calls.manage` (D-0285) | visits and tokens |
| `hall_desk_view` | signed in | permission `calls.manage`, `has contacts.view`; location in scope; running that waiting area (D-0285) | calling |
| `issue_otc_token` | signed in | permission `orders.otc_token`, `has bookings.no_mobile`; location in scope; idempotent (client event id); audited; event; at that counter (D-0285) | touchpoints pipelines checkout |
| `job_address` | service role (jobs) | granted to the service role only; keeps the app's own address, https and a host only, where the database asks for messages to be sent | messaging |
| `job_alarms_emailed` | service role (jobs) | granted to the service role only; marks alarms as emailed | watch |
| `job_deletion_done` | service role (jobs) | granted to the service role only; marks accounts and files as removed | Deletion of an organisation (D-0373) |
| `job_deletion_step` | service role (jobs) | granted to the service role only; removes rows only of an organisation a Product Admin deleted | Deletion of an organisation (D-0373) |
| `job_notice_mails` | service role (jobs) | granted to the service role only; hands the app the notices to email, with the address, once each (D-0445) | staff notices |
| `job_notice_mails_done` | service role (jobs) | granted to the service role only; marks which of them went | staff notices |
| `job_kick_ok` | anon + signed in | server RPC secret | messaging |
| `job_provisioning_done` | service role (jobs) | granted to the service role only; called by the provisioning route after its job secret check | auth support |
| `job_provisioning_pending` | service role (jobs) | granted to the service role only; called by the provisioning route after its job secret check; returns an admin-set bcrypt hash, cleared by `job_provisioning_done` | auth support, admin set password |
| `job_watch` | service role (jobs) | granted to the service role only; returns open alarms without names, phones or record text | watch |
| `link_confirm` | anon + signed in | server RPC secret; rate limited, refused tries counted on their own (D-0289); idempotent (client event id); audited | booking links public |
| `link_day` | anon + signed in | server RPC secret; rate limited | booking links public |
| `link_meta` | anon + signed in | server RPC secret; rate limited; links expire; 10 wrong link codes per IP per 15 min (all five link functions) | booking links public, D-0196 |
| `auth_two_factor_state` | anon + signed in | server RPC secret; a user's two-factor state, no secrets; for a given session also whether only an emailed code opened it (D-0287) | two-factor sign-in, D-0197 |
| `auth_totp_get` | anon + signed in | server RPC secret; returns the sealed (AES-GCM) authenticator secret only to the app's server; refuses a locked account | D-0198 |
| `auth_totp_result` | anon + signed in | server RPC secret; a used time step is refused (no replay); a wrong code counts towards the second-step lock (D-0283) | D-0198 |
| `auth_totp_enrol` | anon + signed in | server RPC secret; only when no authenticator is set up yet, after the password and one right code; audited | D-0198 |
| `auth_backup_code_use` | anon + signed in | server RPC secret; Super Admins only; hash only; each code once; wrong counts towards the second-step lock (D-0283); audited | D-0199 |
| `my_two_factor` | signed in | own state only; whether the second step is fresh, no secrets (D-0287) | D-0197 |
| `set_my_two_factor` | signed in | own; role Optional; off only when the role lets users and they are not locked in; audited; turning it off needs a second step of the last 5 minutes (D-0287) | D-0197 |
| `auth_authenticator_save` | anon | server RPC secret and that user's own recorded session; the app's server checked one code first; role allows the app; replacing one needs a second step of the last 5 minutes; ends trusted devices; audited | D-0198, D-0287 |
| `auth_second_step_done` | anon | server RPC secret and that user's own recorded session; called after the app's server judged the code; notes the time and the way | D-0287 |
| `new_my_backup_codes` | signed in | own; Super Admins only; 10 hashes; cancels the old set; audited; needs a second step of the last 5 minutes (D-0287) | D-0199 |
| `set_role_two_factor` | signed in | roles.manage; the role's keys and scope grantable; refused for the Super Admin role, where two-factor is always on (D-0257); audited with before and after; weakening needs a second step of the last 5 minutes; tightening gives 0 to 14 days of grace; the people it reaches are notified (D-0287) | D-0197 |
| `set_user_two_factor` | signed in | users.manage; user manageable by the caller; audited; nobody with more rights than the caller, refusals recorded (D-0284) | D-0197 |
| `reset_user_two_factor` | signed in | permission `users.reset_2fa`; user manageable by the caller; never your own; only with the word that the person was recognised; removes authenticator and backup codes, signs out everywhere; audited; user notified; nobody with more rights than the caller, refusals recorded (D-0284, D-0287) | D-0200 |
| `role_two_factor_setup` | signed in | permission `users.view`; own organisation's role; counts and names only people of the caller's locations | D-0287 |
| `link_request_code` | anon + signed in | server RPC secret; rate limited; code from the secure generator (D-0289) | booking links public |
| `link_verify_code` | anon + signed in | server RPC secret; rate limited | booking links public |
| `live_view` | signed in | permission `live.view`; location in scope | reports |
| `log_refusal` | signed in | permission `bookings.create`; location in scope; idempotent (client event id); event | report facts |
| `mark_call_reached` | signed in | permission `bookings.view`; location in scope; idempotent (client event id); audited | register and booking |
| `mark_notifications_read` | signed in | member; only the caller's own notifications | labels settings notifications |
| `mark_returning` | signed in | permission `returning.create`; location in scope; idempotent (client event id); at the counter it comes from, or running the queue it joins (D-0285) | calling |
| `merge_persons` | signed in | permission `contacts.manage`; idempotent (client event id); audited; event; only a visitor known at one's own locations (D-0285) | bookings screen and register |
| `message_operators` | signed in | `require_caller`, and the `provider.can_message_operators` setting; idempotent (client event id); event; an operator only in their own waiting areas (D-0285) | calling |
| `my_code_mobile` | signed in | own number only: is it confirmed, and does the organisation use such codes (D-0444) | auth support |
| `messaging_inbound` | anon + signed in | server RPC secret; returns the sealed keys of one connection to check where a reply came from | messaging |
| `messaging_reply` | anon + signed in | server RPC secret; called after the app proved the sender; writes a withdrawn consent for a known number of that organisation, audited by id; the words of the reply are not stored (D-0443) | messaging |
| `messaging_keys` | anon + signed in | server RPC secret | messaging |
| `messaging_test_result` | anon + signed in | server RPC secret; audited | messaging |
| `move_back_and_call_next` | signed in | `require_caller` (as above); idempotent (client event id); an operator only in their own waiting areas (D-0285) | calling |
| `move_booking` | signed in | permission `bookings.edit`; location in scope; idempotent (client event id); audited; event | register and booking |
| `my_counters` | signed in | location in scope | branch structure |
| `my_sign_ins` | signed in | only the caller's own rows (last 20), and none until a due password is chosen | sign-in history (D-0146) |
| `my_sessions` | signed in | only the caller's own live sessions | sessions (D-0201) |
| `my_plan_room` | signed in | only the kinds the caller may add, and only when the plan is used up; read only | Note on the Users, Counters and Displays pages (D-0372) |
| `my_subscription` | signed in | permission `settings.view`; read only | Subscription page (D-0146) |
| `master_usage` | signed in | the master's own manage permission; location in scope; counts only | mark inactive (D-0147) |
| `delete_master` | signed in | the master's own manage permission; location in scope; refuses when any record names it; audited | mark inactive (D-0147) |
| `reactivate_master` | signed in | the master's own manage permission; location in scope; audited | mark inactive (D-0147) |
| `list_inactive_masters` | signed in | the master's own manage permission; location in scope; providers of the caller's locations (D-0285) | mark inactive (D-0147) |
| `location_usage` | signed in | locations.delete and every {location} in scope | mark a {location} inactive (D-0195) |
| `last_visits` | signed in | permission `visits.view`; at that counter (D-0285); a visit of that place; days and providers only, of locations in scope; empty where the counter's setting is off | last visits (D-0475) |
| `mark_location_inactive` | signed in | locations.delete and every {location} in scope; refuses the last active one, open visits, upcoming bookings; audited; idempotent | D-0195 |
| `reactivate_location` | signed in | locations.delete and every {location} in scope; refuses a reused ID; audited; idempotent | D-0195 |
| `linked_people` | signed in | providers.manage or locations.manage; own organisation, branches in scope; only the id and name of people a provider or a location already points to; read only | names on records (D-0292) |
| `list_inactive_locations` | signed in | locations.delete; empty unless every {location} is in scope | D-0195 |
| `setup_status` | signed in | Super Admin only; read only | setup wizard (D-0148) |
| `complete_setup` | signed in | Super Admin only; refuses while details are missing; audited | setup wizard (D-0148) |
| `create_user_invite` | signed in | users.create or users.edit; manageable user; status invited; stores only the SHA-256; audited; nobody with more rights than the caller, refusals recorded (D-0284) | invites and handover (D-0149) |
| `auth_invite_info` | anon | server RPC secret; unused, unexpired link only; returns name, username, organisation | invites and handover (D-0149) |
| `auth_invite_accept` | anon | server RPC secret; single use, 72 hours; bcrypt hash only; audited | invites and handover (D-0149) |
| `sign_out_my_sessions` | signed in | only the caller's own sessions, never the current one; idempotent (client event id); audited | sessions (D-0201) |
| `sign_out_sessions` | signed in | Super Admin only; own organisation; ends the Supabase session; idempotent (client event id); audited; refusals about a named person recorded (D-0284) | sessions (D-0201) |
| `staff_email_sent` | anon | server RPC secret; adds one moment to a count, no address (P21) | staff notices |
| `start_super_admin_handover` | signed in | server RPC secret (sent only after the caller's fresh code is checked); Super Admin only; same organisation; audited; notifies | invites and handover (D-0149) |
| `my_super_admin_offer` | signed in | only the caller's own open offer | invites and handover (D-0149) |
| `accept_super_admin_handover` | signed in | server RPC secret (after the receiver's fresh code); offer open, unexpired, giver still Super Admin; audited; notifies every Super Admin | invites and handover (D-0149) |
| `book_list` | signed in | permission `bookings.create`; location in scope; idempotent (client event id); audited; all rows or none, checked again; at most 500 rows | bookings from a list, D-0387 |
| `booking_list` | signed in | permission `bookings.create`; location in scope; names and numbers by the caller's own rights; a number for a message only with consent | bookings from a list, D-0387 |
| `booking_lists_recent` | signed in | permission `bookings.create`; location in scope; no names | bookings from a list, D-0387 |
| `cancel_super_admin_handover` | signed in | giver or receiver only; audited | invites and handover (D-0149) |
| `set_user_location_modules` | signed in | permission `users.edit`; manageable user; location in caller's scope; exclusions only (can never add); audited; nobody with more rights than the caller, refusals recorded (D-0284) | per-location modules (D-0150) |
| `my_landing_page` | signed in | member; only the caller's own row; returns the page only while their role allows it; a counter or waiting area only while working there (D-0285) | roles scope and landing |
| `my_halls` | signed in | permission `calls.manage`; location in scope | calling |
| `my_workspaces` | signed in | permission `calls.manage`, `has counters.manage`; location in scope | touchpoints pipelines checkout |
| `offline_check_in` | signed in | permission `visits.walk_in`, for a booking `visits.create`; `has bookings.no_mobile`; location in scope; the number must have been given to the same device for that day; idempotent (client event id); audited; event | offline desk |
| `offline_review_done` | signed in | permission `caps.override`, `has live.view`; location in scope; idempotent (client event id); audited | offline desk |
| `offline_review_list` | signed in | permission `live.view`, `has visits.walk_in`; location in scope | offline desk |
| `outbox_done` | anon + signed in | server RPC secret | messaging |
| `outbox_log` | signed in | permission `messaging.manage` | messaging |
| `outbox_take` | anon + signed in | server RPC secret | messaging |
| `overrun_check` | signed in | member; location in scope; read-only advisory figure; a right to book, check in or call (D-0285) | visits and tokens |
| `password_change_needs` | signed in | own; says what QuDesk asks for before a new password: the current one, nothing, or a new sign-in. Holds no data | D-0282 |
| `people_above` | signed in | users.view, counters.manage or halls.manage; own organisation; answers only which of the given people the caller may not change; read only | who may act on whom (D-0284) |
| `password_save` | signed in | server RPC secret; own; from a recorded session only, never through an AI token; needs the current password checked unless `password_change_needs` says otherwise; takes only a bcrypt hash (checked); clears the forced change, signs out other devices, ends a Super Admin's AI connections; audited. Supabase Auth itself saves no password (`private.guard_auth_password` on `auth.users`, for everyone) | D-0257, D-0282 |
| `pipeline_view` | signed in | permission `contacts.view`; location in scope; at that counter (D-0285) | touchpoints pipelines checkout |
| `suspended_context` | signed in | own session and own suspended organisation; the subscription only for its Super Admin after the second step | Suspended page (D-0469) |
| `workspace_view` | signed in (security invoker) | runs as the caller: `my_counters` scope, then each part's own checks (`counter_view`, `front_desk_view`, `pipeline_view`, `hall_view`, `display_health`) | counter workspace (D-0168) |
| `console_activity` | anon | server RPC secret; live console session; the console's own log, 100 rows a page | Product Admin Console (v8.1 §24, D-0363) |
| `console_add_term` | anon | server RPC secret; live console session and a second step from the last 5 minutes; once per press; audited in both logs | Product Admin Console (v8.1 §24) |
| `console_admins` | anon | server RPC secret; live console session; names and state of the Product Admins, never a secret | Product Admin Console (v8.1 §24, D-0363) |
| `console_app_done` | anon | server RPC secret; step from the first screen; each authenticator step and backup code once; audited | Product Admin Console (v8.1 §24, D-0363) |
| `console_app_try` | anon | server RPC secret; step from the first screen; counted before it is judged; the sealed authenticator secret, which only the server can open | Product Admin Console (v8.1 §24, D-0363) |
| `console_cancel_term` | anon | server RPC secret; live console session and a second step from the last 5 minutes; reason; refuses a paid or the only term; audited in both logs | Product Admin Console (v8.1 §24) |
| `console_change_password` | anon | server RPC secret; live console session and a second step from the last 5 minutes; bcrypt hash only; ends the other sessions; audited | Product Admin Console (v8.1 §24, D-0363) |
| `console_change_plan` | anon | server RPC secret; live console session and a second step from the last 5 minutes; once per press (client event id); audited in both logs | Product Admin Console (v8.1 §24) |
| `console_confirm_done` | anon | server RPC secret; live console session; each authenticator step and backup code once; five wrong ones end the session; audited | Product Admin Console (v8.1 §24, D-0363) |
| `console_confirm_try` | anon | server RPC secret; live console session; counted before it is judged | Product Admin Console (v8.1 §24, D-0363) |
| `console_create_organisation` | anon | server RPC secret; live console session and a second step from the last 5 minutes; once per press; audited in both logs | Product Admin Console (v8.1 §24) |
| `console_delete_organisation` | anon | server RPC secret; fresh second step, 90 days suspended, a backup from the last 36 hours, the typed ID and a reason; written in the console's log | Product Admin Console (v8.1 §24) |
| `console_deletion` | anon | server RPC secret; read only: since when a suspended organisation can be deleted, the last backup, and how far a deletion is | Product Admin Console (v8.1 §24) |
| `console_details_done` | anon | server RPC secret; the try it judges, once; audited | Product Admin Console (v8.1 §24, D-0363) |
| `console_details_try` | anon | server RPC secret; counted before it is judged; five wrong in 10 minutes close the name and the address for 30 minutes; the same answer for a name nobody has | Product Admin Console (v8.1 §24, D-0363) |
| `console_email_again` | anon | server RPC secret; step after the authenticator; at most 3 codes in 5 minutes | Product Admin Console (v8.1 §24, D-0363) |
| `console_email_done` | anon | server RPC secret; step after the authenticator; code stored as a hash, 10 minutes, 3 tries; opens the session; audited | Product Admin Console (v8.1 §24, D-0363) |
| `console_mails_due` | anon | server RPC secret; which messages are waiting for the Product Admins; no detail of what was typed | Product Admin Console (v8.1 §24, D-0363) |
| `console_mails_sent` | anon | server RPC secret; marks them as sent | Product Admin Console (v8.1 §24, D-0363) |
| `console_new_backup_codes` | anon | server RPC secret; live console session and a second step from the last 5 minutes; hashes only; audited | Product Admin Console (v8.1 §24, D-0363) |
| `console_organisation_use` | anon | server RPC secret; read only: how many users, counters and displays an organisation uses and its plan includes | Product Admin Console (v8.1 §24) |
| `console_organisation` | anon | server RPC secret; live console session; terms and payments of one organisation | Product Admin Console (v8.1 §24) |
| `console_organisations` | anon | server RPC secret; live console session; name, number, status, plan, term, last payment of each organisation, nothing else of theirs | Product Admin Console (v8.1 §24) |
| `console_plans` | anon | server RPC secret; live console session | Product Admin Console (v8.1 §24) |
| `console_record_payment` | anon | server RPC secret; live console session and a second step from the last 5 minutes; reference only, a card number is refused; once per press; audited in both logs | Product Admin Console (v8.1 §24) |
| `console_refresh_demo` | anon | server RPC secret; fresh second step; writes made-up visits for the demo organisation only, one day at a time | Product Admin Console (v8.1 §24) |
| `console_replace_app` | anon | server RPC secret; live console session and a second step from the last 5 minutes; sealed secret only; audited | Product Admin Console (v8.1 §24, D-0363) |
| `console_rescue_super_admin` | anon | server RPC secret; live console session and a second step from the last 5 minutes; reason; refuses while an active Super Admin exists; audited in both logs | Product Admin Console (v8.1 §24) |
| `console_reset_admin` | anon | server RPC secret; live console session and a second step from the last 5 minutes; another Product Admin, never one's own; reason; audited | Product Admin Console (v8.1 §24, D-0363) |
| `console_reverse_payment` | anon | server RPC secret; live console session and a second step from the last 5 minutes; reason; marks, never removes; audited in both logs | Product Admin Console (v8.1 §24) |
| `console_save_plan` | anon | server RPC secret; live console session and a second step from the last 5 minutes; audited | Product Admin Console (v8.1 §24) |
| `console_session` | anon | server RPC secret; the hash of the session token; ends after 30 minutes without use and 8 hours in any case | Product Admin Console (v8.1 §24, D-0363) |
| `console_set_status` | anon | server RPC secret; live console session and a second step from the last 5 minutes; reason; audited in both logs | Product Admin Console (v8.1 §24) |
| `console_set_up_finish` | anon | server RPC secret; step from the set-up code | Product Admin Console (v8.1 §24, D-0363) |
| `console_set_up_open` | anon | server RPC secret; set-up code: once, 24 hours, for its own address; wrong ones count like a wrong sign-in | Product Admin Console (v8.1 §24, D-0363) |
| `console_set_up_save` | anon | server RPC secret; step from the set-up code; answers the Product ID, once; audited | Product Admin Console (v8.1 §24, D-0363) |
| `console_set_up_state` | anon | server RPC secret; step from the set-up code | Product Admin Console (v8.1 §24, D-0363) |
| `console_sign_out` | anon | server RPC secret; ends the session; audited | Product Admin Console (v8.1 §24, D-0363) |
| `console_support_view` | anon | server RPC secret; live console session and a second step from the last 5 minutes; reason; no names of people; audited in both logs | Product Admin Console (v8.1 §24) |
| `print_slip` | signed in | permission `orders.advance`; location in scope; at a counter of its stages (D-0285) | touchpoints pipelines checkout |
| `print_token` | signed in | permission `visits.view`, `has visits.reprint`; the touchpoint's own switch (D-0385); location in scope; audited | visits and tokens |
| `qr_open` | anon + signed in | server RPC secret; a 32-byte code kept as SHA-256, or an 8-character one from before (30 days, kept to its end); 10 wrong codes per IP per 15 min; returns only an https destination; counts scans | visits and tokens, D-0196 |
| `register_contact` | signed in | permission `contacts.view`, `has contacts.manage`; another location's visitor only with the number that found them (D-0285) | bookings screen and register |
| `register_search` | signed in | permission `contacts.view`, `has contacts.phone_full`; other locations, and those where the register is off for the caller, by the exact number only (D-0285) | bookings screen and register |
| `rename_person` | signed in | permission `contacts.manage`; idempotent (client event id); audited; event; only a visitor known at one's own locations (D-0285) | bookings screen and register |
| `report_export_logged` | signed in | permission `reports.export`; idempotent (client event id); audited | reports |
| `report_run` | signed in | `report_params`: `reports.view`; locations limited to the caller's; `reports.compare_locations` for more than one | reports |
| `reserve_tokens` | signed in | permission `visits.walk_in` or `visits.create`; location in scope; bookings only when asked for and with `visits.create`, mobiles masked by `contacts.phone_full` as elsewhere | offline desk |
| `reset_label` | signed in | permission `labels.manage`; location in scope; idempotent (client event id); audited | labels settings notifications |
| `reset_setting` | signed in | the setting's own permission; scope in the organisation and caller's locations; idempotent (client event id); audited; one person, provider or role only within the caller's locations, and nobody with more rights (D-0285) | labels settings notifications |
| `save_booking_link` | signed in | permission `booking_links.manage`; location in scope; a new link only with the SHA-256 of a 32-byte code (D-0482); idempotent (client event id); audited | branch structure |
| `save_counter` | signed in | permission `counters.manage`; location in scope; idempotent (client event id); audited; puts on or takes off nobody with more rights than the caller, recorded (D-0284) | branch structure |
| `save_display` | signed in | permission `displays.manage`; location in scope; idempotent (client event id); audited | branch structure |
| `save_hall` | signed in | permission `halls.manage`; location in scope; idempotent (client event id); audited; puts on or takes off nobody with more rights than the caller, recorded (D-0284) | branch structure |
| `save_message_template` | signed in | permission `templates.manage`; location in scope; only the message's own fields (D-0204); an edited provider text waits for approval (D-0209); idempotent (client event id); audited | messaging |
| `set_message_template_approval` | signed in | permission `templates.manage`; location in scope; only a text waiting for approval; idempotent (client event id); audited | messaging |
| `save_location_logo` | signed in | permission `locations.manage`; location in scope; path must be in the organisation's own folder (PNG, JPEG or WebP); idempotent (client event id); audited | tv branding |
| `save_organisation_logo` | signed in | permission `settings.manage`; own organisation only; path must be in the organisation's own folder (PNG, JPEG or WebP); idempotent (client event id); audited | receipt head (D-0126) |
| `save_messaging_checklist` | signed in | permission `messaging.manage`; idempotent (client event id) | messaging |
| `save_messaging_connection` | signed in | permission `messaging.manage`; idempotent (client event id); audited | messaging |
| `save_pipeline` | signed in | permission `pipelines.manage`; location in scope; idempotent (client event id); audited | branch structure |
| `save_provider` | signed in | permission `providers.manage`; location in scope; idempotent (client event id); audited; links or unlinks nobody with more rights than the caller, recorded (D-0284); the login is a person of the caller's locations (D-0285) | branch structure |
| `save_letterhead` | signed in | permission `letterheads.manage`; location in scope, the organisation's only with every location in scope; idempotent (client event id); audited | letterhead (D-0463) |
| `save_reason` | signed in | permission `reasons.manage`; every location it applies to in scope; one reason for all locations stays; idempotent (client event id); audited | reasons (D-0462) |
| `save_role` | signed in | permission `roles.manage`; can grant only own permissions; an all-{location} role only by someone who sees every {location}; idempotent (client event id); audited | roles scope and landing |
| `save_shift` | signed in | permission `shifts.manage`; location in scope; idempotent (client event id); audited | register and booking |
| `save_shift_pattern` | signed in | permission `shifts.manage`; location in scope; idempotent (client event id); audited | shifts |
| `save_shift_time` | signed in | permission `shifts.manage`; location in scope; idempotent (client event id); audited | shift_times |
| `save_tag` | signed in | permission `tags.manage`; every location it applies to in scope; idempotent (client event id); audited | tag colours |
| `save_voice_clip` | signed in | permission `displays.manage`; idempotent (client event id); audited; a counter of the caller's locations (D-0285) | displays voice |
| `search_bookings` | signed in | permission `bookings.view`, `has contacts.view`; location in scope | register and booking |
| `set_closed_date` | signed in | permission `holidays.manage` to close and `holidays.delete` to open; location in scope; idempotent (client event id); audited | shifts |
| `set_headcount` | signed in | permission `visits.create`; location in scope; idempotent (client event id); audited; event | visits and tokens |
| `set_label` | signed in | permission `labels.manage`; location in scope; idempotent (client event id); audited | labels settings notifications |
| `set_my_preferences` | signed in | member; only the caller's own row | organisations users roles |
| `set_setting` | signed in | the setting's own permission from the registry; level allowed; scope in the organisation and caller's locations; value validated; message switches need a connection; idempotent (client event id); audited; one person, provider or role only within the caller's locations, and nobody with more rights (D-0285) | messaging |
| `set_tag` | signed in | permission `tags.assign`; idempotent (client event id); event | touchpoints pipelines checkout |
| `set_user_assignments` | signed in | permission `users.edit`; location in scope; may manage that user; idempotent (client event id); audited; nobody with more rights than the caller, refusals recorded (D-0284) | branch structure |
| `set_user_status` | signed in | permission `users.deactivate`; may manage that user; idempotent (client event id); audited; nobody with more rights than the caller, refusals recorded (D-0284) | organisations users roles |
| `shift_dates` | signed in | permission `bookings.create`, `has bookings.view`; location in scope | bookings screen and register |
| `tap` | signed in | permission `touches.create`; idempotent (client event id); event; at that counter (D-0285) | touchpoints pipelines checkout |
| `today_summary` | signed in | permission `reports.view`; location in scope | reports |
| `central_dashboard` | signed in | permission `reports.view`; `reports.compare_locations` when the caller sees more than one location; only the caller's locations where reports are on for them (first 50) | Central dashboard (D-0230) |
| `check_booking_list` | signed in | permission `bookings.create`; location in scope; writes nothing; at most 200 rows | bookings from a list, D-0387 |
| `end_old_booking_code` | signed in | permission `booking_links.manage`; location in scope; idempotent (client event id); audited | branch structure |
| `mark_list_sent` | signed in | permission `bookings.create`; location in scope; idempotent (client event id) | bookings from a list, D-0387 |
| `qr_register` | anon | server RPC secret; takes only the SHA-256 of a code; an end at most 70 days away | printed QR, D-0383 |
| `renew_booking_link` | signed in | permission `booking_links.manage`; location in scope; idempotent (client event id); audited; takes only the SHA-256 of the new code | branch structure, D-0383 |
| `token_view` | signed in | permission `visits.view`; location in scope; whole number with `contacts.phone_full` only (D-0285) | visits and tokens |
| `touchpoint_view` | signed in | permission `contacts.view`; location in scope; at that counter (D-0285) | touchpoints pipelines checkout |
| `transfer` | signed in | permission `transfers.create`; location in scope; idempotent (client event id); audited; event; running the waiting area it leaves, or at its counter (D-0285) | calling |
| `transfer_guard` | signed in | permission `transfers.create`; location in scope; running the waiting area it leaves, or at its counter (D-0285) | calling |
| `undo_event` | signed in | member; location in scope; only the caller's own action, within 60 seconds; writes a reversal event; idempotent (client event id); audited | visits and tokens |
| `update_location` | signed in | permission `locations.manage`, `has settings.location_regional.manage`; location in scope; idempotent (client event id); audited | organisations users roles |
| `update_my_profile` | signed in | member; only the caller's own row; audited | profile and audit search |
| `update_organisation` | signed in | permission `settings.manage`; idempotent (client event id); audited | organisations users roles |
| `update_user` | signed in | permission `users.edit`, `users.landing_page` to change the start page, which must be a page the role allows; may manage that user; idempotent (client event id); audited; nobody with more rights than the caller, refusals recorded (D-0284) | roles scope and landing |
| `upload_shifts` | signed in | permission `shifts.manage`; location in scope; idempotent (client event id); audited | shifts |
| `visit_trail` | signed in | permission `visits.view`; location in scope | touchpoints pipelines checkout |
| `walk_in` | signed in | permission `visits.walk_in`, `has bookings.no_mobile`, `has caps.override`; location in scope; idempotent (client event id); audited; event | visits and tokens |

## Findings

Findings and their state are kept in the project's private files while this repository is public (D-0254).
