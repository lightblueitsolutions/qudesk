# QuDesk: stack, platform standards, security, privacy, quality

This file holds the binding engineering standards: the stack, repository and environments, the operator's standing platform rules (identity, sign-in, roles, shell, clock, multi-tenancy, users, audit, notifications, data conventions), the speed rules, security, privacy, CI guards and testing. **Where these standards conflict with any other file, these win.**

## 1. Stack

| Layer | Choice | Notes |
| --- | --- | --- |
| Web app | Next.js (App Router, current stable), TypeScript strict, React server components | Read the installed Next.js docs before writing code; APIs change between majors |
| Styling | Tailwind CSS with design tokens as CSS variables | Light theme by default, dark when the device asks |
| Database, auth, realtime, storage | Supabase (Postgres, Auth, Realtime, Storage, pg_cron) | Region: Mumbai (`ap-south-1`) |
| Hosting | Vercel | Region pinned to `bom1` in `vercel.json`; production from `main`, no test links (D-0249) |
| Validation | Zod on every server action and route handler input |  |
| Tests | Vitest (unit, database), Playwright (end to end) | Database tests run against the Supabase local stack in CI |
| Staff email | One transactional email provider (Resend by default), one key, held only by the hosting platform; Supabase Auth hands its codes over by the Send Email hook (D-0447) | Sign-in codes and staff notifications only |
| Bot check | Cloudflare Turnstile | Booking links only |
| SMS | One DLT-compliant Indian SMS provider behind the messaging adapter | Tenant supplies their own keys |
| WhatsApp | Meta WhatsApp Cloud API behind the same adapter | Tenant supplies their own keys |
| TV app | Android TV wrapper around the web display page | Kotlin WebView, sideloaded APK |

Do not add other services without a decision-log row. Every extra service is another bill, another secret and another outage.

## 2. Repository and environments

- GitHub repository. `main` is protected: pull requests only, CI must pass, no force pushes.
- CI on every pull request: lint, type check, unit tests, database tests (isolation, permissions, policies), build, secret scan (gitleaks over history and tree), migration guard, words check.
- Two environments: the **build workspace and CI** (a local Supabase stack or plain Postgres, made-up data) and **live**. `docs/environments.md` describes them; a separate database for clients is decided in milestone 16.
- Migrations live in `supabase/migrations`, are plain SQL and run in file order. They are applied to the database on merge to `main`, and a merge to `main` follows the approval rule in `CLAUDE.md` (D-0248). Each migration runs in its own transaction and the workflow stops at the first failure.
- Secrets live only in the host's environment settings and in GitHub environment secrets. `.env.example` lists every variable with empty values. Any secret that ever lands in the repository is rotated at once, not just removed from history.
- No real visitor data in the repository, test fixtures, screenshots or issues. Seed data is synthetic and industry-neutral.
- Required docs in the repo: `README.md`, `docs/decision-log.md`, `docs/progress.md`, `docs/environments.md`, `docs/runbook.md` (backups, restore drill, rotating keys, counter PC print setup, TV setup, breach response), and the context files copied into `docs/spec/`.
- Automated dependency updates are on; major versions are reviewed by hand and not merged mid-phase.

## 3. Platform standards (binding)

### 3.1 Organisation identity

- Every organisation gets a platform-generated 10-digit Organisation ID, chosen at random (cryptographic source) from 1000000001 to 9999999999 and unique (retry on collision). It is stored as text, never changes, and is shown in Settings, Organisation, About and on platform pages.
- Every person gets a User ID: 8 digits, random (cryptographic source), no eye-catching number, unique in the whole product. It is made once, never typed, never changed and never given to anyone else, also after the person is deleted (`users.user_number`, D-0290). It is for support only: small, with a copy button, in the person's own profile next to the Organisation ID and read-only in the details of a {user}. Never in lists, addresses, emails or prints; nobody signs in with it and it proves nothing about who someone is.
- Records keep the names of staff, also after they left or moved. Limits on who can be seen are for the staff list, search and pickers (D-0292).
- The internal concept is always `location`. Each organisation picks its own display word (Location by default; Branch, Store, Site, Centre, Unit or any typed word). Every screen, export, error and message uses that word, including role names ("Branch manager").
- Each location has a short Location ID: 1 to 15 capital letters, digits, hyphens and dots, for example `01`, `MLP-01` or `KL.02`. Small letters become capitals. It is unique within the organisation, can always be edited (audited), and is suggested as the next number while the IDs in use are numbers. There is no format to choose (D-0291).
- Public URLs use the organisation's slug, never an internal ID.

### 3.2 Sign-in

- Username plus password, or email plus password. The username is 3 to 30 characters of lowercase letters, digits, `_` and `-`, unique across the platform ignoring case, stored lower case. An availability check runs as the user types, 300 ms after they stop. Sign-in resolves the username to the stored email before calling Supabase Auth.
- Passwords are 8 to 72 characters (bcrypt's limit, which Supabase Auth enforces) with at least one letter and one digit, stored only as Supabase Auth's bcrypt hash. One that is on the public list of stolen passwords is refused, wherever a password is chosen; only the first five characters of a one-way print are sent to that list, and when it does not answer the password is accepted (D-0483). An admin can force a reset at next sign-in. An admin adding or editing a user may set their password, with "Force password reset on first sign-in" ticked by default; that password is hashed with bcrypt in the server action and only the hash reaches the database (D-0135).
- A failed sign-in shows one message ("Sign-in details incorrect.", LBIT v4.1 §5.3, D-0143) that never says which field was wrong. A name nobody has gets the same words, steps and time as a real one, for passwords and for emailed codes (D-0283). Five failures in 10 minutes for one typed name from one address close that name at that address for 15 minutes; 50 in an hour for one name close it for every address it has not signed in from in the last 30 days; enforced in the database.
- One-time code sign-in is mandatory for the first Super Admin of a new organisation, and it is the recovery path where two-factor does not apply. The code is 6 digits from a cryptographic source, stored as a SHA-256 hash, valid for 10 minutes and single use. At most 3 code requests per user per 5 minutes; 3 wrong tries invalidate a code. Email is always available as a channel; SMS or WhatsApp only when the organisation chose one for it, only to a mobile the person confirmed with the password and a code, and only as the first step; a new password or number takes the mobile off again (D-0444). The wording never says "password". Email subject: "QuDesk — Your sign-in code: XXXXXX".
- Sessions: an HttpOnly secure cookie, 7-day life with auto-refresh, sign-out after the organisation's auto sign-out (inactivity 1 hour to 30 days, default 8 hours, and/or a fixed daily time; D-0202), sign-out is server side. The session is checked once per request in middleware against the sessions table (D-0201; in-app reads may reuse the answer for 60 seconds, writes never), not again in page code. The database itself gives data only to a session that the end of a QuDesk sign-in recorded, and nothing until a first or forced password is chosen (D-0280).
- When the database or the sign-in service does not answer, nobody is signed out: one clear page says that QuDesk cannot be reached, tries again every 10 seconds and returns to the same page. Until then a page opens only on a device whose session was checked in the last minute (D-0288).
- Every short code (TV pairing, booking page, links) comes from a cryptographic source, and a failed try counts even though it changes nothing else (D-0289).
- Nobody acts on a person who holds a right they lack: password, status, edit, branches and counters, modules, two-factor, invite link. The database refuses it and records it. An organisation always keeps one active Super Admin. A Super Admin's email never changes; the handover names another person (D-0284).
- Sign-in is a password or an emailed one-time code. Two-factor sign-in follows LBIT v6.1 §5.7 (D-0197..D-0200, replacing D-0173/D-0174): set per role in Role Master (Off, Optional, Mandatory; email code and/or authenticator app; remember this computer 0-30 days; users may turn it off) and per user in User Master (on, locked in); the role wins. The second step is always a different factor: password then app, password then email code, or email code then app; never email code twice. For the Super Admin role it is always on and nobody can change it: an emailed code or the app after the password, once every 30 days on each computer, with backup codes (D-0257). When a role starts to ask for it, people have 0 to 14 days of grace (7 unless changed) with a reminder on every page; after the last day the second step comes before anything else, in an open session too. Role Master shows how many are set up ("12 of 15 set up") and who is not. Weakening the rule, turning it off for oneself, new backup codes and a new app need a second step of the last 5 minutes. Resetting it for someone is a right of its own (`users.reset_2fa`), asks to confirm that the person was recognised, and signs them out everywhere (D-0287). A new organisation's Super Admin enters an emailed code at their first sign-in once the email provider is set up (decision 2, D-0200).

### 3.3 Roles

- Tier 0 is the Product Admin: the operator's own staff. They have their own table, their own sign-in and their own address, the Product Admin Console (LBIT v8.1 §24, D-0363 to D-0374). The organisations' sign-in doesn't know them. They see set-up and counts of one organisation, never its visitors or staff, through a support view that needs a reason and a fresh code and is written into both logs.
- Tier 1 is the org super-admin. One is created at onboarding and holds every permission in its organisation. It cannot be edited or removed (the existing one can grant another).
- Tier 2 and below are the template roles in `04-roles-screens-reports.md`. Organisations copy a template role and rename or adjust it.
- A user holds exactly one role per organisation. Roles never stack.
- The permission catalogue is static in code. A `role_permissions` table assigns permissions to roles. Every protected server action checks permissions on the server; client checks are UX only.

### 3.4 App shell

Every signed-in page has:

- the logo, linking home, and the module menu on the left (never collapsed to a hamburger on desktop);
- in the top bar: a location picker for multi-location users (showing Location ID and name, labelled with the tenant's word), the clock, a Refresh button, the notification bell, and the user's first name with their employee ID;
- a Sign out link that is always visible at the bottom of the left menu, not hidden in a menu. It is a POST server action with no confirmation, except on a computer where check-ins made without internet still wait to be sent (06 §5, D-0347).

The active module is marked on the server from the route segment (no flash on load). A new-version pill (D-0100) polls `/api/version` (returns the deployed commit SHA) every minute and when the tab regains focus, and offers "Update", which reloads the page; this check never counts as user activity. TVs reload themselves once the board is quiet. The Refresh button calls `router.refresh()` to re-read data without a full reload.

### 3.5 Clock

Default: 12-hour with seconds and no date. The organisation can change show/hide, format, seconds, date, date format and time zone. The clock ticks client-side with no server requests and always uses the location's configured zone, never the browser's.

### 3.6 Multi-tenancy

- One shared database. Every tenant table has `entity_id` (a UUID foreign key to `entities`); a query without it is a bug.
- `entity_id` is a custom claim in the auth token, set by an access-token hook.
- Onboarding is run by the platform (no public self sign-up). It creates the organisation, its first location, the org super-admin and the subscription, applies any label overrides, then sends a one-time code setup link.
- A suspended organisation's users cannot sign in, and whoever is signed in is out at the next click. Its data is kept for 90 days; from then on a Product Admin can delete it (D-0373).
- Plan limits warn at the full number, allow 10% more for 14 days, then refuse new {user_plural}, counters and displays. Nothing that works stops (D-0372).

### 3.7 Users

- Lifecycle: invited, active, suspended, deactivated. A user is never hard-deleted, except with their whole organisation (D-0373), and a deactivated username is freed after 12 months.
- Profile: username, first name, last name (optional), preferred name (optional), email (only the org super-admin can change it), optional phone in E.164, role, assigned locations, optional employee ID, photo, force-reset flag and status. Screens and "done by" lines show the display name: the preferred or first name, then the employee ID when there is one. The User Master, the audit trail and documents show the full name (D-0464).

### 3.8 Audit

Every create, update, delete, sign-in, sign-out and export on business tables writes one row to the append-only `audit_logs` table (id, entity_id, actor_user_id, actor_display_name, action, resource_type, resource_id, diff, ip_address, user_agent, prev_hash, hash, created_at).

- Each row stores the hash of the previous row for its organisation; inserts for one organisation are serialised so the chain stays in order. A nightly job verifies the chain.
- Diffs never contain a visitor's name or phone, only their id.
- Also audited: every settings change, user and role change, cap override, guard override, correction, export, data request, display pairing, messaging connection change.
- The audit viewer (org super-admin, plus roles with `audit.view`) filters by date, action, resource, user and one record's history, 100 rows a page. Every search and export of the log is itself audited.

### 3.9 Staff notifications

An in-app notification centre (a bell with an unread count) is always on and cannot be disabled. Email, SMS and WhatsApp are added when they work, each with an organisation master switch (D-0446); browser push is left out (D-0187). Every event that affects another user goes through one dispatcher; a failed send never breaks the action that triggered it. Every notice stands in `lib/notifications/events.ts`. Security notices (password changed, new device, mobile confirmed for codes, two-factor changed, required or reset, backup code used) are always emailed too (D-0445). Notifications expire after 90 days.

### 3.10 Data conventions

- Timestamps are `timestamptz` in UTC and shown in the location's zone. Every table has `created_at` and `updated_at`.
- Soft delete uses `deleted_at`, with partial indexes that exclude deleted rows. Hard deletes need an org super-admin action and are audited first.
- Money (plans only) is `numeric(12,2)` with a currency code.
- Phones are E.164; the country code is always shown and saved, pre-filled from the organisation's country.
- Every address has a Country field.

### 3.11 Security and scale

- Security is the first priority for every decision. If a feature cannot be built securely, it is not built. A conflict between security and scalability is flagged in the decision log, never resolved silently; security wins by default.
- HTTPS and HSTS on every response. Strict Content Security Policy, `frame-ancestors 'none'` (except the TV page inside its own app), `nosniff`.
- Every mutation goes through a server action or a database function, and every input is validated with a schema. All user text placed in email HTML is escaped through one shared helper.
- The anon key is the only database key in the browser. The service role key is used only in background jobs, and those still filter by `entity_id`.
- Rate limits: sign-in 5 failures per typed name and address, then a 15-minute lock (D-0283); 5 wrong second codes per account, then a 15-minute lock of the second step; one-time codes 3 per 5 minutes per user; username check 60 per minute per IP; general API 100 per minute per IP; booking links per `03-flows.md` section 4.
- Every list is paginated (default 50 rows). No unbounded selects. No N+1 queries.
- Composite indexes on `entity_id` and `location_id` (and every column a policy filters on) go in the migration that creates the table.
- Logs that contain personal data stay server-side. Error reports strip names and phones.
- Every module must be understandable and extendable by a future developer without asking the original builder. No clever logic that only one person understands.

## 4. Speed rules (apply from day one)

1. **Server next to the database.** Supabase in Mumbai (`ap-south-1`) and `vercel.json` with `"regions": ["bom1"]`, committed in code. After the first deploy, check the deployment's region field shows `bom1`. A server in another region turns every click into several cross-continent trips.
2. **Policies work things out once per query.** Wrap every `auth.uid()`, `auth.jwt()` and helper call in `(select ...)`. For "rows in my locations", compute the allowed list once and compare with `= any(...)`. Index every policy column. A CI test reads `pg_policies` and fails on a bare per-row call.
3. **Count the database trips per page.** Write down the chain for each main screen. Run independent queries in parallel (`Promise.all`). Do not check the session twice. Wrap shared loaders (user context, tenant settings, labels) in React `cache()`. Prefer one database function per screen.
4. **Make every click feel instant.** `loading.tsx` in the signed-in route group; `<Link>` for navigation; Refresh re-reads without a full reload.
5. **Measure the real app.** Before saying "fast", time real clicks on the deployed site from India (DevTools, "Waiting for server response"): target under 500 ms. The load test fails CI if a screen goes over 500 ms at p95.
6. **Seed and bulk data safely.** Wrap scripts in a transaction; test on a local copy and run twice to prove re-runnable; look up existing rows by name and create only what is missing; derive related values (start and end) from one random draw; keep synthetic personal data out of production.

## 5. Privacy (India's DPDP Act 2023)

- **Minimum data.** A person is a name and a mobile, nothing else. No age, gender, address or any other attribute.
- **Consent.** The desk read-back carries a consent line, and beside it a tick "Read out and agreed" that starts empty and belongs to one number. Only the tick writes a row in `consents`, with who ticked it and when (D-0341); the tick is never needed to go on, and without it no automatic message is sent. A desk consent without a tick is shown as "not confirmed" and counts for nothing. The line: "Your name and mobile are kept by {organisation} for bookings and visit updates, shared across its {location_plural}. To have them removed, ask at the front desk." The line promises only what works: "To end the messages, reply STOP to one of them." joins it once replies really come in (D-0255, D-0443). The booking link has its own tick, off at first: "Send me messages about this {booking} and my {token} by SMS or WhatsApp."
- **On screens.** Providers never see full phones; touchpoint and pipeline staff see the last 4 digits. TVs show token numbers only unless masked names are switched on (first 3 letters). Phones never reach a TV, a print or an export.
- **Data requests page** (permission `privacy.manage`). Requests are logged by mobile, or by {token} and day or {booking} reference for a visitor without a mobile (D-0340), with a 30-day due date. References start again every year: when one fits two visitors, the day is asked for. The list and the removal pop-up show the day and the place.
  - **Access** produces a file of everything held for that visitor (audited as an export). The request is done when somebody presses "Mark as given", not when the file is read (D-0343).
  - **Correction** uses the normal edit; for a visitor without a mobile the name is put right in the request itself.
  - **Removal** deletes the phone and every name under it, or the name of a visitor without a mobile, from every table: messages, booking notes, one-time codes and the technical copies of answers too. It cancels future bookings. Visits and events stay, linked to an empty person, so counts and reports still add up. Removal is refused while the person has an open visit, is audited by id before it runs, and cannot be undone.
- **Retention.** A visitor, with or without a mobile, who has no booking, visit or consent change for the organisation's retention period (1, 2 or 3 years, default 3) loses their identity nightly, as above, whatever the status of the organisation. Outbox rows and messages to queue operators older than 90 days are deleted.
- **Typed messages.** A message from a {counter} to the waiting area is kept 90 days. One that names a visitor goes with that visitor's removal (D-0340).
- **Technical copies** (D-0342). The answer of an action, kept so that a repeated press does nothing twice, is deleted after 48 hours; a one-time code and its number after a day.
- **An organisation that cannot sign in.** A removal for a suspended organisation is done by hand from `docs/runbook.md`, "Emergency script".
- **What a name can still stand in.** The event log is never changed. A reason that staff typed is kept there as typed, so a reason must not name a visitor.
- **Backups.** Removal does not reach into the locked backups. A removed person leaves them only when each copy expires: with Supabase's own daily copies, the only ones for now (D-0272), within days; with our own copies on, 30 days for a daily copy and 12 months for a monthly one. The removal screen says so. After a restore, removals made since the copy are done again first (D-0262, `docs/runbook.md`).
- **Audit rows** never contain a name or a phone, so removal never touches the audit log.
- **Breach response** steps are in `docs/runbook.md`: who to tell, what to rotate, and the 72-hour notice. A lawyer should confirm the consent wording and retention period before the first paying tenant (owner's task).

## 6. CI guards (a failure blocks the merge)

1. **Migration guard.** Every new table has `entity_id` (unless it is on the short platform allow-list), row-level security enabled, at least one policy and an `entity_id` index, all in the same migration.
2. **Isolation tests.** Generated from the table list. Two organisations are seeded; for every table and every template role, organisation A can neither read nor write any row of organisation B.
3. **Permission tests.** Each template role can call exactly the actions in its row of the access matrix.
4. **Function exposure test.** Every `security definer` function pins its `search_path`. The anon role can execute only the listed public functions (sign-in helpers, display feed and heartbeat, booking-link functions, short-link redirect). Adding one is a deliberate edit to the test.
5. **Policy audit.** No policy calls a function per row; every `auth.*` or helper call is wrapped in `(select ...)`.
6. **Append-only test.** UPDATE and DELETE on `events` and `audit_logs` fail for every role.
7. **Words check.** No literal label words in interface code outside the label helper.
8. **Settings registry test.** The registry matches `05-settings-registry.md` exactly.
9. **Secret scan** over the full history and the working tree.

## 7. Testing

- **Derivation unit tests** with fixed event sequences and known answers: wait and service time; low-confidence flag; projected wait and finish; wait-gap "offer up to"; overrun check; bracket capacity with late start, booked arrivals, walk-ins, carry-over and fill; onward-visit credit; checkout time; queue key insertion for returning, move back and transfer. The demo worked day (`09-demo-tenant-and-worked-day.md`) is the main fixture.
- **Database tests** against the Supabase local stack: CI guards 1 to 6, token uniqueness under concurrent check-ins, `call_next` under concurrent presses, idempotent retries, projection rebuild equals cache.
- **End-to-end tests** (Playwright), one per flow in `03-flows.md`, run in CI against a local build and the seeded demo organisation.
- **Load test** (outside the normal run). Seed one branch with 30 days of 600 visits a day, 20,000 contacts and 150 visitors waiting. Screen reads stay under 500 ms at p95 and reports under 5 seconds.
- **Definition of done for every feature:**
  - it matches the context files;
  - its tests pass;
  - it works with the generic labels and with a tenant that has overridden every label;
  - it works for an organisation with two branches in different time zones;
  - the isolation and permission tests still pass;
  - a decision-log row exists for any departure from the context files.

## 8. Before the first paying tenant

- Run a restore drill into an empty private database (never over production): compare the row count of every table, check the audit tail, then remove the copy. Record it in the decision log, and repeat every 3 months. The nightly backup job does the same each night (D-0262; switched off for now, D-0272).
- Walk the whole demo worked day on production with the demo organisation.
