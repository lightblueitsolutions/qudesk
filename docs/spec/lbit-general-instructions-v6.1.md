# SaaS General Operating Standard — v6.1

> **Replaced. Kept as a record only.** QuDesk follows standard v8.1, which the owner keeps in the project's private files (D-0251). When something may go live is decided only by the approval rule in `CLAUDE.md` (D-0248); the approval lines of this old copy now point there.

Version 6.1 · 2026-12-12 · Supersedes v6.0 · Default stack: Next.js (App Router) + Supabase (Postgres) + Vercel

---

## How to use this document (read first)

You are an AI assistant or development team starting or extending a software product. This document has been pasted into your project as its **default operating method**. Follow it from the first file you create.

1. **Rule strength.**
   - **MUST** — required. Do not skip, weaken or work around it.
   - **SHOULD** — the expected default. Deviate only with a stated reason in the code review / PR description.
   - **AVOID** — do not do this unless the product specification explicitly requires it, and say so when you do.
2. **Two kinds of rules.**
   - **[NN] Non-negotiable.** Cannot be overridden by a product specification, a tenant setting, a deadline or a convenience argument. If a product spec appears to conflict with an [NN] rule, stop and flag the conflict to the owner; do not choose.
   - **[DEFAULT] Overridable default.** Applies unless the product's own specification says otherwise in writing. When you override one, name the rule number and the reason.
   Every rule below without a tag is a [DEFAULT].
3. **Precedence.** Product specification > this document for [DEFAULT] rules. This document > product specification for [NN] rules. Where this document is silent, choose the option that is most secure, most replicable across tenants, and simplest for a future developer to understand.
4. **Flag, don't guess.** If a rule is ambiguous for your situation, state the reading you chose and why, in one line, and proceed with the safer reading.
5. **Suggest improvements.** If you believe a rule is wrong for this product, say so and propose an alternative. Do not silently ignore it.
6. **This document names no specific product.** Examples are generic on purpose. Do not import examples from one industry into a general build (see §16).

### Rule IDs

Rules are referenced as `§section.rule` (e.g. `§5.3`). Cite them in PRs and code comments when a decision is driven by this standard.

---

## Changelog

Semantic versioning: MAJOR = a rule reversed or removed; MINOR = rules added or clarified. Filename, H1 heading and this changelog must always show the same version.

### 6.1 — 2026-12-12 (minor)

Two-factor sign-in, decided by the owner on 2026-12-12.

**Added**
- **§5.7 Two-factor sign-in:** set per role on Role Master and per user on User Master; the role setting always wins. Methods are an email code or an authenticator app, never SMS; the second step is always a different factor from the first, so an email sign-in code is followed by the authenticator app, never a second email code. Each role sets "remember this computer" from 0 to 30 days. A Super Admin resets two-factor for anyone who loses access, and Super Admin roles get one-time backup codes by default so a tenant cannot be locked out.
- §6.3, §7.2 and §17: the Role Master two-factor section, the two user fields and the checklist line that go with §5.7.

### 6.0 — 2026-12-12 (major)

Released 2026-12-12. Settles the speed and settings work of 2026-12-11; supersedes v5.1.


**Replaced (why this is a major version)**
- **Performance Standard** (§13.3) replaces v5.1 §13.3 Count the database trips, §13.4 Lists and §13.5 Measure the real app. It has three parts: A, 31 rules to follow while building; B, 13 checks with targets and exact steps; C, a repair order for a slow live app. It also has a Definition of fast that every release must meet.
- Where the replaced v5.1 lines went: parallel queries to A8, pagination and `LIMIT` to A11, one database function per screen to A12, the session check to A19, the p95 load test to A29.
- **§8 Settings Standard** replaces v5.1 §8 Settings information architecture: three headings (Master Settings, Rule Settings, Audit Trail), fixed screen names and order, View / Create-Edit / Delete permission keys per screen, one Role Master grid, a Terminology screen, and the steps for changing an existing product.
- **§9.8 Feel instant:** its `loading.tsx` rule moves into §13.3 (A15 to A20). The `<Link>` rule stays.

**Kept**
- §13.1 Server next to the database [NN] and §13.2 RLS evaluated once per query [NN], unchanged.
- Four lines from v5.1 §13.3 to §13.5 that Part A does not cover, now §13.4.

**Added**
- §9.8: AVOID a full-screen spinner on navigation.
- §15, §17 and §21 lines that point at the §13.3 rules and the Definition of fast.
- §2.1, §2.4, §5.5, §11.5 and §17: settings paths and permission names now follow §8.
- §18.2: the CI speed gate (§13.3 A29, A30) joins the required checks.

**Changed (owner's decision, 2026-12-11)**
- §9.9: the safety re-read follows §13.3 A21, no more often than every 20 seconds while visible and paused while hidden (was every 15 s, faster for wall displays).
- §5.5: a signed-out or revoked device can keep reading for at most 60 seconds (§13.3 A19) but can never write (was signed out on its next request).

### 5.1 — 2026-12-10 (minor)

No rule reversed or removed. Every addition is marked *(added 5.1)* where it appears. These come from patterns proven while building a product under v4.x and from gaps that cost time there.

- **Writes go through checked database functions** (§1.7): one function per write does the permission check, validation, data change and audit in one transaction.
- **Database function exposure** (§1.8): execute revoked by default; an allow-list for functions callable before sign-in; a CI test fails on any exposed function that is not listed.
- **Coded errors** (§1.9): the database raises short error codes; one map turns them into plain messages; raw database errors never reach a user.
- **Temporary security exceptions** (§1.10) [NN]: any exception made during a build is written down and reverted before go-live.
- **Non-fancy Organisation ID** (§2.1): avoid repeated, sequential and mirrored digit patterns.
- **All tenant-facing nouns through one label helper** (§3.7), with singular and plural forms and a CI check for hardcoded words.
- **Catalogues generated from code** (§6.1): the SQL seed is generated from the code catalogue, applied on every deploy, and a test fails when it is out of date.
- **Business day** (§12.1): a "day" is computed in the location's timezone with a configurable day-start hour, never in the browser's timezone.
- **Personal data stays out of audit diffs, logs, realtime messages and exports** (§10.2, §12.6).
- **Live updates** (§9.9): narrow realtime channels that carry only kinds and ids, plus a safety re-read.
- **Undo instead of confirmations** for routine actions (§9.10).
- **Accessibility** (§9.11): keyboard use, labels, focus and contrast.
- **Transactional email deliverability** (§11.6): sending domain with SPF, DKIM and DMARC, set up before the first user is invited.
- **Testing and CI** (§18), including [NN] "never skip, disable or quarantine a test to get green".
- **Environments, migrations and deploys** (§19): migrations reach a shared database only through the CI workflow; backups and a restore drill; one Git-linked hosting project per repository.
- **Decision log and spec in the repository** (§20).
- **Go-live checklist** (§21).
- §0.3, §15 and §17 updated for the above.

### 5.0 — 2026-12-10 (major)

**Reversed or removed (why this is a major version)**
- **Location ID** (§3.6): the three fixed formats and the "format locks after the first location" rule are removed. The Location ID is now a free field of up to 15 characters (capital letters, digits, hyphen, dot), always editable by the Super Admin.
- **Idle timeout** (§5.5): the fixed 8-hour idle timeout is replaced by an organisation-wide auto sign-out setting (after a chosen period of inactivity and/or at a fixed time every day). Default stays 8 hours.

**Added or clarified**
- **Square logos** (§2.3, §3.3): the organisation logo is square; each location MAY have its own square logo.
- **Currency** (§2.4, §3.4, §12.3): currency is its own regional setting (ISO 4217 code), overridable per location; amounts carry their currency and different currencies are never added together.
- **Super Admin can limit password powers of user creators** (§5.2): two behaviour limits on the users module stop a role from using the admin-set password route or from turning off "Must change password at first sign-in".
- **Show-password button** on every password field (§5.2).
- **Forgot password** (§5.2): self-service reset by email OTP only for users who set their own password; a user whose password an admin set without forcing a change cannot self-reset.
- **"Sign in another way"** (§5.4): the sign-in screen offers one "Sign in another way" link listing every enabled OTP channel, instead of a fixed "Email OTP" button.
- **Active sessions** (§5.5): the Super Admin sees every user's signed-in devices and can sign out any of them.
- **Super Admin role cannot be deleted** (§5.6, §6.2) stated explicitly.
- **Duplicate role** (§6.3): a Duplicate button on every role opens a new role pre-filled with the same access.
- **Landing page** (§7.2): set on the Add User form, editable later.
- **Notification centre and templates** (§11): five external channels (push, email, WhatsApp link, WhatsApp API, SMS), each switchable on/off; every notification event switchable per channel; a template per event per channel; a "By event" screen to set channels and edit all of an event's templates in one place.
- §4.2 and §4.3 printed in order. §8, §15 and §17 updated for the above.

### 4.1 — 2026-12-10 (minor)

No rule reversed or removed. Rules added or tightened:

- **Granular role permissions** (§6.1, §6.3): New Role is a two-step screen (Details, then Access); rows can carry sub-permissions under "More permissions" (sensitive data and behaviour limits); per-group column Select All; a separate Reports section with per-report View / Export / Schedule / Share and an "all reports" master switch; new catalogue items are off for existing roles and badged "New" in the editor.
- **Product Admin kept apart** (§0.2): own table and own sign-in route, never a tenant role.
- **Tenant-supplied third-party keys encrypted**, never returned to a browser (§1.2).
- **Idempotency key on every write** (§1.3): a repeated call returns the first result and writes nothing again.
- **Error reports strip personal data**; session replay off (§1.5).
- **Public link tokens stored only as a hash** (§1.6): 32 random bytes, SHA-256 stored, single-use or time-limited, a new one cancels the old.
- **No public self sign-up** (§2.5): tenants are created only by the Product Admin's onboarding flow; sign-up is off in the auth provider, including local and CI config. §5.1 wording adjusted to match.
- **Code organised by domain** (§4.3): one folder per module, reads and writes in separate files, route groups by audience.
- **First password: invite link or admin-set** (§5.2, §7.1): invite link is the default; the admin-set route needs a confirm field and a "Must change password at first sign-in" toggle (default On, audited). A product may disable the admin-set route.
- **Navigation shows only what the user can open** (§9.1).
- **Referenced master records are deactivated, not deleted** (§12.2).
- §15 and §17 checklists updated for the above.

### 4.0 — 2026-12-09 (major)

**Structure**
- Retitled generically ("SaaS General Operating Standard"). Removed every product name from the body. The stale "v2" in the v3.0 heading is gone.
- Parts A, B, C and D merged into one set of numbered sections. Each topic now has one authoritative rule; there are no appendix rules that refine earlier ones.
- Added "How to use this document": MUST / SHOULD / AVOID, [NN] vs [DEFAULT], precedence and flagging rules.
- Added Vocabulary (§0) and a Non-negotiables summary (§0.3).
- Former Part B (performance & UX fixes) and Part C (speed checklist) rewritten as generic rules in §13 (performance), §14 (bulk data) and §9 (refresh button, update banner).

**Reversed or removed (why this is a major version)**
- REVERSED v3 A§3.2 "no default roles, not even as a suggestion" → products MUST ship editable default roles (§6.2).
- REVERSED v3 A§3.2 "one role, no overrides" → a user still has one role, but the user creator can restrict modules per user and per location within the role's ceiling (§6.4).
- REVERSED v3 A§5.2 "Show clock: On/Off" tenant setting → the clock is always shown (§9.4). Whether seconds show is set by the product build, not by the tenant by default.
- REVERSED v3 A§4.2 "top-bar products may put Sign Out in the profile dropdown" → Sign Out MUST be directly visible on the home page in every layout (§9.3).
- REVERSED v3 A§10.4 / D7 "phone country code always editable via a visible dropdown" → the country code is a locked, greyed prefix by default, with a small explicit "change country" control (§12.4).
- REMOVED the undefined "org slug" (v3 A§11.5). Replaced by §1.6: tenant context comes from the session, never the URL.
- REMOVED the React + Vite update banner (`vite.config.ts`, `public/version.json`) and the React Query refresh button. Replaced by one Next.js design each (§9.5, §9.6).
- REMOVED the v3 statement that security takes precedence over "legal/compliance". Data-protection law is now treated as part of security (§1.1).
- REMOVED industry-specific role names, record types and examples from the body.
- REMOVED the "Platform Super-Admin" name; the role is **Product Admin** (§0.1). Same tier, one name.

**Changed / clarified**
- Organisation ID storage fixed: `TEXT(10)` (invalid in Postgres) → `text` with a `CHECK` constraint (§2.1).
- Clock timezone: v3 A§5 said "tenant timezone" and D6 said "active location timezone". Merged: active location's override, else organisation default (§3.5, §9.4).
- RLS example in v3 A§3.4 used bare `auth.jwt()`, contradicting v3 Part B. Fixed to `(select auth.jwt())`, reading claims from `app_metadata` only (§6.7).
- RLS audit query rewritten: the v3 text patterns missed how Postgres stores wrapped calls (§13.2).
- All `branch_id` examples replaced by `location_id`.
- Username rules: "unique across the product" (not across every product the company runs); allowed characters are lowercase letters, digits, dot, hyphen, underscore; comma not allowed (§5.1).
- Super Admin handover now requires OTP step-up from both parties (§5.6).
- Location label change propagates to every screen of every signed-in user without a manual reload (§3.2).
- Server and database same region elevated to [NN] (§13.1).

**Added**
- Login identifiers: email, username, or mobile number when enabled by product and tenant (§5.3). Email OTP login always available; SMS / WhatsApp OTP when configured (§5.4).
- Permission grid behaviour for Role Master (§6.3).
- Per-user, per-location module restriction (§6.4) and no-privilege-escalation rule for user creators (§6.5).
- Settings information architecture: Organisation, Subscription, Audit Trail, Master Settings (Role Master, User Master, Location Master, other masters) (§8).
- Organisation support contact: support name, support email, support number (§2.3).
- Organisation setup wizard for the first Super Admin login (§2.5).
- Location contact number, contact email, location head (label chosen by tenant) (§3.3).
- "This location uses a different format" toggle on location create/edit (§3.4).
- Default state at organisation level; state also overridable per location (§3.4, §12.5).
- Full address structure: line 1, line 2, optional line 3, city, state, country, postal code (§12.5).
- User fields: optional employee ID, per-user default landing page (§7.2).
- Per-user audit trail view in addition to the organisation-wide trail (§10.3).
- Update banner slides down from the top; one click updates (§9.6).
- Refresh button always on the top bar, whichever navigation layout the product uses (§9.5).
- Every screen responsive for mobile and desktop (§9.7).
- Industry-neutrality rule: industry-specific words are flagged, never baked into general builds (§16).
- Live username check: enumeration safeguards (§5.1).

### Earlier versions
- 3.0 — 2026-12 — Added Part D (organisation name, Super Admin / Product Admin, regional defaults, per-location overrides, phone E.164). Heading wrongly read "v2".
- 2.x — 2026-11 — Merged general standards (v1.1) with two performance guides.

---

## §0. Vocabulary and non-negotiables

### §0.1 Vocabulary [NN]

Use these words exactly, in UI copy, code, docs and conversation.

| Term | Meaning |
| --- | --- |
| **Product** | One software application built under this standard. Each product has its own database and its own users. |
| **Tenant / Organisation** | A customer of a product. The two words mean the same thing. Code uses `entity_id` as the tenant key. |
| **Location** | A sub-unit of an organisation (a store, an outlet, a site, an office). Code always calls it `location`; the tenant chooses the display label (§3.2). |
| **User** | A person who signs in to a product. Every user belongs to exactly one organisation, except the Product Admin. |
| **Product Admin** | The admin of the whole product: all tenants plus backend access. Internal to the company that runs the product. Invisible to tenants. Never assignable to a tenant user. (Formerly "Platform Super-Admin"; one role, one name.) |
| **Super Admin** | A tenant's main admin, with full access to that tenant only. The first user of every tenant is a Super Admin. "Super Admin" never means the product-wide role. |
| **Role** | A named set of permissions inside a tenant (§6). |
| **Master** | A settings list that other records refer to (Role Master, User Master, Location Master …) (§8). |

### §0.2 Access tiers [NN]

| Tier | Name | Scope | Editable by tenant? |
| --- | --- | --- | --- |
| 0 | Product Admin | Whole product, all tenants, backend | No; invisible to tenants |
| 1 | Super Admin | One tenant, everything | No; the role itself is fixed. Tenants choose who holds it (§5.6) |
| 2+ | Tenant roles | As defined in Role Master (§6) | Yes |

- **Product Admins are kept apart from tenants.** Store them in their own table (e.g. `platform_admins`), never as a tenant user or a tenant role. They sign in on their own route group (e.g. `/platform/sign-in`), separate from the tenant sign-in.

### §0.3 Non-negotiables summary

The rules tagged [NN] across this document. Read this list before writing any code.

1. Security and data protection come before deadlines, features and convenience (§1.1).
2. No secret in any client bundle, repository, commit, PR, log or chat (§1.2).
3. Every tenant-scoped table has RLS in the migration that creates it (§6.7).
4. All permission checks happen on the server (§6.6).
5. No user can grant access they do not hold (§6.5).
6. A tenant always has at least one active Super Admin (§5.6).
7. Organisation ID is 10 random digits, immutable (§2.1).
8. Usernames are unique across the product, case-insensitive, stored lowercase (§5.1).
9. Phone numbers are stored in E.164 with a country code, enforced by a database CHECK (§12.4).
10. Audit logs are append-only (§10).
11. App server and database run in the same region (§13.1).
12. RLS policies never call `auth.*` or helper functions per row (§13.2).
13. No product names and no industry-specific terms in general builds (§16).
14. Every screen works on mobile and desktop unless the product spec explicitly says otherwise (§9.7).
15. Temporary security exceptions are recorded and reverted before go-live (§1.10). *(added 5.1)*
16. No test is skipped, disabled or quarantined to get a green build (§18.3). *(added 5.1)*

---

## §1. Security and data protection

### §1.1 Priority [NN]

- Product security is the highest priority in every decision. It comes before delivery dates, feature completeness, convenience and performance.
- **Data-protection and privacy law is part of security, not something traded against it.** Meet the data-protection obligations of every country the product's tenants operate in (consent, purpose limitation, retention, breach notification, data-subject rights). Treat sensitive personal data (as defined by applicable law) with the strictest controls available.
- If a feature cannot be built securely at the current stage, it is not built. Say so and propose a safe alternative or a later stage.
- **No workarounds on safety.** Never disable RLS, skip validation, widen a permission, bypass auth or use the service-role key in a request path "temporarily" or "to unblock". If a security control blocks progress, stop and flag it.
- If security and another goal (scalability, UX, cost) conflict, do not resolve it silently: present the options; security wins by default.

### §1.2 Secrets [NN]

- No secret appears in a client bundle, a repository file, a commit, Git history, a PR description, a code comment, an issue, a log line, a screenshot or a chat message.
- All secrets (database service-role key, email / SMS / WhatsApp gateway credentials, push private keys, any third-party API key) live only in the hosting platform's encrypted environment variables. `.env*` files are git-ignored from the first commit.
- Only variables that are public by design may use the `NEXT_PUBLIC_` prefix. The Supabase anon / publishable key is the only database key allowed in the client, and only because RLS is the security boundary.
- If a secret is ever exposed, **rotate it immediately**. Removing it from history is not enough.
- **Tenant-supplied third-party keys** (a tenant's own email, SMS, WhatsApp or payment gateway credentials) are stored in the database's secret vault or encrypted with a server-only key (e.g. AES-256-GCM). They are never returned to a browser; settings screens show only that a key is set (e.g. last 4 characters) and offer "Replace".

### §1.3 Transport and input

- HTTPS only. HSTS on all responses.
- Every state-changing operation is a Next.js Server Action or a POST route. Never mutate on GET.
- Validate every input on the server with a shared Zod schema. Client-side validation is UX only.
- Escape all user text before it is placed in HTML (emails, PDFs, rendered rich text) through one shared helper.
- Never put sensitive data (personal data, tokens, IDs that grant access) in query strings.
- **Idempotent writes.** Every state-changing call carries an idempotency key, generated once per user action (one form submission, one button press). A repeated call with the same key (double tap, network retry) returns the first result and writes nothing again. Enforce it in the database, e.g. a unique constraint on `(entity_id, idempotency_key)`, not only in the client.

### §1.4 Rate limits

| Action | Limit |
| --- | --- |
| OTP requests | 3 per user per 5 minutes, all channels combined |
| Login attempts | 5 consecutive failures in 10 minutes → 15-minute soft lock |
| Username availability check | Debounced 300 ms client-side; 60 per IP per minute server-side |
| General API | 100 requests per IP per minute at the edge |

### §1.5 Dependencies and logs

- Automated dependency alerts enabled on the repository. No production dependency with a known CVE goes 90 days without review.
- Logs that may contain personal data stay in server-side logs. Never `console.log` personal data to the browser.
- **Error reports strip personal data.** The error-monitoring service never receives request bodies, cookies, names or phone numbers. Scrub them before sending, and keep session replay off.

### §1.6 URLs and tenant context [NN]

- The tenant is derived from the signed-in session, never from the URL. Do not put the Organisation ID, `entity_id` or a tenant slug in app routes.
- Authenticated routes may contain record IDs; RLS, not obscurity, is the boundary.
- Public (unauthenticated) links, such as a shared document link, use a random, unguessable, revocable token. Never expose the Organisation ID or internal UUIDs in them.
- **Link tokens are stored only as a hash.** Public, setup, invite and device link codes are 32 random bytes from a secure generator. Only the SHA-256 of the code is stored. Each code is single-use or time-limited, and issuing a new one cancels the old.

### §1.7 Writes through checked database functions *(added 5.1)*

- SHOULD: every state-changing operation is a server action that validates input with the shared Zod schema and then calls **one** database function (Postgres `security definer`, `set search_path = ''`, in a non-exposed or locked-down schema).
- That function, in one transaction: checks the caller's permission and tenant (§6.6), validates again, writes the change, writes the audit row (§10), records the idempotency key (§1.3) and queues any notification (§11). If any step fails, nothing is written.
- Tables that hold tenant data are read through RLS (§6.7) but are not written to directly from a user request; direct `insert` / `update` / `delete` grants are not given to the `authenticated` role.
- Why: the permission check, the audit row and the change can never drift apart, and a second client (mobile app, integration) gets the same rules for free.

### §1.8 Database function exposure *(added 5.1)*

- Revoke `execute` from `public` and `anon` on every database function by default, in the migration that creates it. Grant to `authenticated` only what the app calls.
- Keep a short **allow-list** of functions that may run before sign-in (e.g. identifier lookup, invite-link check). Each one is rate-limited (§1.4) and reveals nothing about whether an account exists (§5.3).
- Functions only the server may call (e.g. ones that use a server secret or act across users) are not exposed to the browser at all, or check a server-only secret.
- Keep a list of every exposed function with who may call it and what guards it, in the repository (e.g. `docs/security-review.md`). A CI test compares the database's exposed functions with that list and the anon allow-list, and fails on any difference.

### §1.9 Coded errors *(added 5.1)*

- Database functions fail with a short, stable error code (e.g. `forbidden`, `in_use`, `invalid_range`), never with free text meant for users.
- One shared map in the app turns each code into a plain, tenant-labelled message (§3.7). An unknown code shows a generic "Something went wrong" message and is logged server-side.
- Raw database, driver or stack-trace text never reaches a user's screen.

### §1.10 Temporary security exceptions [NN] *(added 5.1)*

- If a build ever needs a temporary exception to a security rule (e.g. a test account allowed to skip a sign-in step because email is not set up yet), it is: allowed by the owner (approval rule in `CLAUDE.md`), limited to named records, written into the decision log (§20) and listed on the go-live checklist (§21).
- Every such exception is reverted, and the revert verified, before the first real tenant goes live. "Temporary" without a removal date and a checklist line is not allowed.
- This does not loosen §1.1: RLS, server-side permission checks and secrets rules are never excepted.

---

## §2. Organisation (tenant)

### §2.1 Organisation ID [NN]

- Every organisation has a **10-digit, digits-only Organisation ID**, generated by the product at onboarding. Never user-chosen.
- **Random, never sequential, never auto-incremented.** Range `1000000000`–`9999999999` (never starts with 0). Use a cryptographically secure generator (`crypto.randomInt` in Node.js, `gen_random_bytes` in Postgres), never `Math.random()`. On a unique-constraint collision, generate again.
- SHOULD avoid "fancy" numbers that look chosen or invite guessing: four or more repeated digits, runs of four or more ascending or descending digits, and mirrored numbers. Reject and generate again. *(added 5.1)*
- Immutable for the life of the organisation.
- It is an identifier, not a quantity: store as text.
  ```sql
  org_id text NOT NULL UNIQUE CHECK (org_id ~ '^[1-9][0-9]{9}$')
  ```
- It is the human handle for support and billing. Show it in Settings → Master Settings → Organisation Profile *(changed 6.0)*, with a copy button.
- `entity_id` (UUID) remains the internal primary key and tenant discriminator. The Organisation ID is the human-facing ID.

### §2.2 Organisation name

- Required at onboarding. 2–120 characters, trimmed. Need not be unique.
  ```sql
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 120)
  ```
- Editable by the Super Admin; every change is audit-logged.

### §2.3 Organisation profile fields

| Field | Rule |
| --- | --- |
| Organisation name | §2.2 |
| Organisation ID | §2.1, read-only |
| Logo | Optional. **Square (1:1)** image; shown in the app shell, emails and printed documents. |
| Registered address | §12.5 |
| **Support name** | Required. The person or team the organisation's users and customers contact for help. |
| **Support email** | Required. Validated email. |
| **Support contact number** | Required. Phone rules §12.4. |
| Regional defaults | §2.4 |
| Terminology | Location label, location-head label (§3.2, §3.3) |
| Clock and date display | §9.4 |

- Support details are organisation-level only. Locations do not carry support details.
- Show the support details in the app's help menu and in the footer of outgoing emails and printed documents, unless the product spec says otherwise.

### §2.4 Regional defaults

Chosen by the Super Admin at setup (§2.5), editable later in Settings → Master Settings → Organisation Profile *(changed 6.0)*.

| Setting | Stored as | Example |
| --- | --- | --- |
| Country | ISO 3166-1 alpha-2 (`IN`) | India |
| State / region | ISO 3166-2 code where the country has a list, else text | Kerala |
| Phone country code | `+<digits>`, pre-selected from country | `+91` |
| Timezone | IANA name, pre-selected from country | `Asia/Kolkata` |
| Time format | `12h` / `24h` | 12h |
| Date format | from a fixed list | DD/MM/YYYY |
| Currency | ISO 4217 code, pre-selected from country | `INR` |
| Number / currency format | from country | `1,00,000.00` |

- Country drives the pre-selection of the others; every pre-selected value stays editable.
- No organisation exists without a country, phone country code, currency, timezone, time format and date format (`NOT NULL`).

### §2.5 First-login setup wizard

- **No public self sign-up.** Tenants are created only through the Product Admin's onboarding flow. Public sign-up is switched off in the auth provider, including in local development and CI configuration, so no one can create an account or a tenant from outside.
- Onboarding creates, in **one database transaction**: organisation → Super Admin user → first location → subscription. A tenant can never exist without a Super Admin.
- The Super Admin's first access is OTP-verified (§5.4).
- On first login the Super Admin completes a setup wizard before reaching any module: organisation name, address, country, state, phone country code, currency, timezone, time and date formats, location label, location-head label, support contact, first location's details. Required fields cannot be skipped; everything stays editable later.

### §2.6 Tenant lifecycle

- When a subscription lapses, the organisation is soft-suspended (`status = 'suspended'`). Its users can sign in but see only a "Subscription suspended" page and the Subscription settings (Super Admin).
- Data is retained 90 days after suspension before hard deletion is considered, subject to §1.1 legal retention duties.

---

## §3. Locations

### §3.1 Model

- Every organisation has one or more locations. The first is created at onboarding.
- Every location-scoped table carries `location_id`. Never `branch_id`, `store_id` or any label-specific name.

### §3.2 Location label (tenant-selectable)

- The tenant chooses the word shown for "location" across its whole interface. Offer: Location (default), Store, Outlet, Branch, Site, Office, Unit, and a custom term.
- Display only: the database, code and API always say `location`.
- Every screen, label, error message, export header, email and notification uses the chosen label (and "<Label> ID"). No hardcoded label anywhere. Store it with a singular and a plural form.
- **Propagation:** when the label changes, it appears everywhere immediately.
  - On save, revalidate the tenant-settings cache (`revalidateTag('tenant-settings:<entity_id>')`).
  - Broadcast a "settings changed" event to the tenant's open sessions (Supabase Realtime) and have them call `router.refresh()`, so other signed-in users see the new label without a manual reload.
- Do not offer "Brand" as a location label. A brand is a different concept from a place; if a product needs brands, model them as their own dimension.

### §3.3 Location fields

| Field | Rule |
| --- | --- |
| Name | Required |
| Location ID | §3.6 |
| Logo | Optional. **Square (1:1)** image. When empty, the organisation logo is used. |
| Address | §12.5 |
| **Contact number** | Required. Phone rules §12.4. |
| **Contact email** | Required. Validated email. |
| **Location head** | A user from User Master. SHOULD be set; may be left empty at creation if the person has no account yet. The label is tenant-selectable (§3.2 pattern): Location Head (default), Branch Head, Branch Manager, Store Manager, Site Lead, or custom. |
| "Uses a different format" | §3.4 |

### §3.4 "This location uses a different format"

- The location create / edit form has a toggle: **"This location uses a different format"**. Off by default.
- When on, the form reveals override fields, each pre-filled with the organisation value: country, state, phone country code, currency, timezone, time format, date format, number / currency format, clock display options (§9.4).
- Who can use it: the Super Admin, or any role granted `settings.location_regional.manage`.
- Store overrides as **nullable columns on `locations`**; `NULL` means "inherit". Never copy the organisation value into the location row, or later organisation changes would not flow through.
- In Settings, show each inherited field as "Inherited from organisation (India, +91)" with a "Reset to organisation default" action.
- Every regional setting added to §2.4 in future MUST also be added here.
- Changing a location's country or timezone never rewrites stored data. Phone numbers are already E.164; timestamps are UTC.

### §3.5 Resolution order

- For every regional value: **active location's override if set, else organisation default.**
- Implement once, server-side: `getRegionalSettings(entityId, locationId)`, wrapped in React `cache()` and loaded with the user context (no extra database trip).
- "All locations" view → organisation default.
- Printed and exported documents use the regional settings of the location the record belongs to, not the viewer's.
- Notifications carrying a time use the recipient's active location, else the organisation default.
- Cross-location reports show times in the organisation timezone, labelled with the timezone name.

### §3.6 Location ID

Each location has a short human-readable Location ID, shown in the location selector and on documents.

- Free field, **1–15 characters**: capital letters `A–Z`, digits `0–9`, hyphen `-` and dot `.`. No spaces, no lowercase. It may be all digits (`001`), all letters (`MLP`) or mixed (`MLP-01`, `KL.02`).
- Input is converted to capitals as the user types; the server re-checks.
  ```sql
  location_code text NOT NULL CHECK (location_code ~ '^[A-Z0-9.-]{1,15}$')
  CREATE UNIQUE INDEX locations_code_key ON locations (entity_id, location_code);
  ```
- Unique within the organisation (not product-wide). Entered manually or suggested by the product.
- **Always editable** by the Super Admin (or a role granted `settings.locations.manage`). Every change is audit-logged (§10). The internal `location_id` (UUID) never changes, so no stored record is rewritten.
- The field is labelled with the tenant's location label plus "ID" (e.g. "Branch ID", "Store ID") everywhere (§3.2).

### §3.7 All tenant-facing words through one helper *(added 5.1)*

- The pattern in §3.2 applies to every noun a tenant may want to call something else, not only "location": e.g. the words for a customer, a staff member, a record type. The product spec lists them.
- Code uses a neutral key for each (`location`, `person`, `record`); one label helper resolves it to the tenant's word, with singular and plural forms and a capitalised form.
- Interface strings carry placeholders (e.g. `{location}`, `{person_plural}`) resolved by the same helper at render time, so a sentence never hardcodes a noun.
- A tenant's own names for its records (a room called "Room 2", a category it created) are data on those records, not labels.
- **CI check:** scan the interface code for any default label value written literally outside the helper, and fail the build on a match. Generate the scanned word list from the default label set so it never goes stale. An explicit inline marker (e.g. `// words-ok: <reason>`) allows a reviewed exception.

---

## §4. Product and infrastructure

### §4.1 Stack [DEFAULT]

- Next.js App Router, TypeScript, Supabase (Postgres, Auth, Realtime, Storage), Vercel hosting, transactional email via a provider configured in environment variables.
- One repository per product. Database changes only through versioned migrations in the repository.

### §4.2 Replicability

- Every feature is built for many tenants from day one. No single-tenant shortcuts.
- Every module is understandable and extendable by a future developer without asking the original builder. No clever logic that works only because one person knows how it is wired.

### §4.3 Code organisation

- **One folder per module (domain).** Everything a module needs lives together, e.g. `src/lib/<module>/` or `src/modules/<module>/`.
- **Reads and writes in separate files** inside each module: read loaders (e.g. `data.ts`) and server actions (e.g. `actions.ts`). A file never mixes the two.
- **Route groups by audience:** signed-in app, public token links, Product Admin, sign-in. For example `app/(app)`, `app/(public)`, `app/platform`, `app/(auth)`.

---

## §5. Authentication

### §5.1 Username [NN]

- **Unique across the whole product** (all tenants of that product), not per tenant. Different products are separate; a username in one product says nothing about another.
- **Not case-sensitive. Always stored and shown in lowercase.** Input is lowercased before every check, lookup and save. `AbcD`, `ABCD` and `abcd` are the same username.
- Allowed characters: lowercase letters `a–z`, digits `0–9`, dot `.`, hyphen `-`, underscore `_`. No spaces. **No comma** (commas break CSV exports, list inputs and URL handling). Length 3–30. Must start and end with a letter or digit.
  ```sql
  username text NOT NULL CHECK (username ~ '^[a-z0-9]([a-z0-9._-]{1,28})[a-z0-9]$')
  CREATE UNIQUE INDEX users_username_key ON users (username);
  ```
- **Live availability check:** as the user types, a debounced (300 ms) server check shows "available" / "taken" inline. A taken username cannot be saved; the server re-checks on save (the unique index is the final guard).
- Enumeration safeguards: the check endpoint is rate-limited (§1.4), returns only available / taken, and on any page reachable without signing in it sits behind bot protection (there is no public sign-up, §2.5).
- Changeable by the user or an admin from the profile; the same live check applies. Every change is audit-logged.
- A deactivated user's username is freed for reuse after 12 months. Audit history keeps the old display name snapshot (§10.2).

### §5.2 Password

- 8–128 characters, at least one letter and one digit.
- Hashed by Supabase Auth; never stored in application tables.
- Admins can force a reset on next login (`force_password_reset`); the user is sent to a change-password screen before any protected route.
- **First password for a new user.** The user creator chooses one of two routes:
  1. **Invite link (default, pre-selected).** The user receives a single-use, time-limited link (§1.6) and sets their own password.
  2. **Admin sets the password.** The creator types the password twice (password + confirm; both must match and meet the rules above). A **"Must change password at first sign-in"** toggle is shown, **On by default**. Turning it off is allowed, and the choice is audit-logged (§10). When On, it sets `force_password_reset`.
- A product MAY disable route 2 in its specification; route 1 is then the only option.
- The admin-set password is never shown again, emailed or logged after saving.
- **Limits on user creators.** When the Super Admin gives another role the right to create users, they can also tick two behaviour limits (§6.1) on the users module:
  - `users.no_admin_set_password` — "Cannot set a user's password directly" (only the invite link is offered).
  - `users.no_skip_forced_change` — "Cannot turn off 'Must change password at first sign-in'" (the toggle is shown locked On).
  The server enforces both (§6.6).
- **Show password.** Every password field (sign-in, set password, change password, admin-set password and its confirm field) has an eye button that shows and hides what was typed. Hidden by default.
- **Forgot password.** The sign-in screen has a "Forgot password?" link. Self-service reset uses an OTP sent to the user's registered email (§5.4), and is allowed only when the user's current password was chosen by the user:
  - set through an invite or setup link, or
  - changed by the user after a forced change at first sign-in, or later from their profile.
  A user whose password was set by an admin **without** "Must change password at first sign-in" cannot reset it themselves; an admin resets it. Track this with `password_set_by` (`user` / `admin`) on the user record.
  - The forgot-password screen always shows the same neutral message ("If this account can reset its password, a code has been sent"), so it never reveals whether an account exists or how its password was set (§5.3).

### §5.3 Login identifiers

The sign-in form has one identifier field plus password. It accepts:

| Identifier | Availability |
| --- | --- |
| Email + password | Always |
| Username + password | Always |
| Mobile number + password | Only if the product supports it **and** the tenant has enabled it |

- Resolve the identifier server-side to the auth email, then call `signInWithPassword`.
- A mobile number used for login must be unique across the product among login-enabled users and verified by OTP before it can be used to sign in.
- On failure always say "Sign-in details incorrect". Never reveal which part was wrong or whether the account exists.

### §5.4 OTP login and verification

- **Email OTP sign-in is always available** to every user with a registered email, and cannot be disabled.
- **SMS and WhatsApp OTP** are available when the corresponding gateway is configured and the user has a verified number. If the chosen channel is unavailable, fall back to email and say so.
- **"Sign in another way".** The sign-in screen shows the password form plus one link, "Sign in another way". It opens the list of OTP channels switched on for that product and tenant: email always, then WhatsApp and SMS when enabled. Do not show a separate fixed "Email OTP" button.
- OTP is mandatory for: the Super Admin's first access, password recovery, Super Admin handover (§5.6), enabling mobile login, and any other step-up the product defines.
- OTP rules: 6 digits from `crypto.randomInt`; stored only as a SHA-256 hash with `expires_at`, `used_at`, `channel`; valid 10 minutes; single use; 3 wrong tries invalidate it; rate limit §1.4.
- Message subject: "<Product name> — your sign-in code: 123456". Never use the word "password" in OTP messages. (The product name here is the running product's own name, filled from configuration.)

### §5.5 Sessions

- Supabase session in a secure, HttpOnly, SameSite cookie, set server-side.
- Lifetime 7 days, refreshed on activity, unless the organisation's auto sign-out setting ends it sooner.
- **Organisation auto sign-out** (Settings → Rule Settings → General, Super Admin *(changed 6.0)*). One setting for the whole organisation, never per user. Either or both:
  - **After inactivity:** sign out after a chosen number of hours or days with no activity (1 hour to 30 days). Default 8 hours.
  - **At a fixed time every day:** e.g. 23:00, in each user's active location timezone (§3.5).
  Whichever comes first applies. Changes are audit-logged.
- Sign-out is a server action: clear the cookie and sign out server-side, then redirect to the login page. No confirmation dialog.
- **Active sessions.** Every sign-in creates a row in a sessions table (user, device and browser, IP address, approximate place from IP, signed-in time, last active time).
  - The Super Admin sees, in User Master → user → Sessions and in one organisation-wide list, where each user is signed in, every device listed separately.
  - The Super Admin can tick one or more sessions (or "all devices" for a user) and **Sign out**. The session is revoked server-side and the device is signed out on its next full page load or write; the session check in the proxy / middleware (§13.3 A19) rejects revoked sessions. *(changed 6.0)* A signed-out or revoked device can keep reading for at most 60 seconds, from the in-memory session answer that §13.3 A19 allows for in-app GET requests, but it can never write: every write, and every full page load, checks the session in the database. The owner accepted this on 2026-12-11 for speed.
  - Every user sees their own active sessions in their profile and can sign out their other devices.
  - Forced sign-outs are audit-logged (§10).

### §5.6 Super Admin rules [NN]

- A tenant always has at least one active Super Admin. The last one cannot be suspended, deactivated, demoted or deleted; the server blocks it with a clear message.
- The Super Admin role itself cannot be edited, renamed or deleted (§0.2, §6.2).
- A Super Admin may grant Super Admin to another user of the same tenant, or transfer it:
  1. Current Super Admin starts the action and confirms with a fresh OTP.
  2. The receiving user confirms with their own OTP.
  3. On transfer, the previous Super Admin is moved to a role chosen in step 1 (never left role-less).
  4. Audit-logged; every Super Admin of the tenant is notified.
- The Product Admin can perform a handover only on a verified support request; it is audit-logged and visible to the tenant's Super Admins.


### §5.7 Two-factor sign-in *(added 6.1)*

Two-factor is set at two levels, the role and the user. **The role setting always wins.**

**Per role (Role Master, step 1 Details).** Whoever can create or edit roles (§8.5) sets a Two-factor section for each role:

| Setting | Choices | Default |
| --- | --- | --- |
| Two-factor for this role | Off, Optional, Mandatory | Off |
| Allowed methods | Email code, Authenticator app, or both | Both |
| Remember this computer for | 0 to 30 days (platform cap 30) | 0 days for Super Admin and admin roles; about 7 days for other roles |
| Users may turn it off themselves | Yes or No. Hidden when the role makes two-factor Mandatory | No |
| Backup codes | Super Admin roles only; not offered for other roles | On |

- Each tenant sets these for its own roles. They are not limited to the Super Admin role.
- The Super Admin role's two-factor section is the one part of that role a Super Admin may change; its permissions stay locked (§0.2, §6.2).

**Per user (User Master, Add User and Edit User).** Whoever can create users (§8.5) can, when creating the user:
- switch two-factor on for that user; and
- choose whether the user may turn it off later, or is locked in.

**How the two levels combine**
- Role **Mandatory**: every user of the role must use two-factor. The user-level switch and lock are shown as set and cannot be changed.
- Role **Optional**: the user-level setting applies. A user who is not locked in, and whose role lets users turn it off, can switch it on or off in their own profile.
- Role **Off**: two-factor is not used for that role's users, whatever the user-level setting says.
- When a user changes role, the new role's setting applies from their next sign-in.

**Methods**
- **Email code:** the §5.4 OTP rules apply (6 digits, hashed, 10 minutes, single use, 3 wrong tries).
- **Authenticator app:** standard time-based codes (TOTP). The secret is stored encrypted and shown once, as a QR code and a text key, when the user sets it up. Confirm one code before turning it on.
- **Never SMS or WhatsApp** for two-factor, even where §5.4 allows them for OTP sign-in.
- Two-factor attempts count towards the login limits in §1.4.

**Sign-in paths when two-factor applies** *(decided 12 Dec 2026)*
- The first step is either the password or an email sign-in code (§5.4). The second step must be a different factor from the first.
- Allowed paths, limited to the methods the role allows:
  1. Password, then authenticator app code.
  2. Password, then email code.
  3. Email sign-in code, then authenticator app code.
- **Email code then email code is never allowed.** A second code from the same inbox adds no protection, so a user who signs in with an email code must finish with the authenticator app.
- If a user's role allows only the email code method, that user signs in with the password first; the email sign-in code option is hidden for them.
- When two-factor does not apply (role Off, or Optional and switched off for the user), the user signs in with the password, or with an email code where §5.4 allows it, and no second step.

**Remember this computer**
- After a successful second step, the device is trusted for the role's number of days (0 means ask every time).
- A trusted device is tied to the session record (§5.5). Signing the device out, a password change and a two-factor reset all end the trust.

**Recovery**
- A Super Admin can reset two-factor for any user of the tenant who loses access. The user sets it up again at their next sign-in. The reset is audit-logged (§10) and the user is notified.
- Backup codes are for each tenant's Super Admins only, because nobody above them can reset their two-factor. Super Admin roles get one-time backup codes by default, shown once at set-up, each usable once and stored only as a hash, so a tenant cannot be locked out. The user can make a new set, which cancels the old one.
- **Forgotten password when two-factor applies** *(decided 12 Dec 2026)*: no self-service password reset by email, because one inbox would then stand in for both factors. The user asks an admin; whoever can manage that user in User Master resets the password (audit-logged, user notified), and the user signs in with the new password plus their second factor (email code or app). A user who has the authenticator app set up may instead sign in with an email code then the app, and change the password from their profile. Self-service email password reset stays only for users whose role has two-factor Off, or Optional and switched off for them.
- A Super Admin with no working method and no backup code is reset by another Super Admin of the tenant, or by the Product Admin on a verified support request, as for handover (§5.6).

**Audit.** Every change to a role's or a user's two-factor setting, every set-up, reset and new set of backup codes is audit-logged (§10).

---

## §6. Roles and permissions

### §6.1 Permission catalogue

- Each product defines its permissions in code as a static catalogue: `module.verb` (e.g. `inventory.edit`). The database stores assignments, never the only copy of the catalogue.
- Standard verbs:

| Verb | Meaning |
| --- | --- |
| `view` | See lists and details |
| `create` | Add records |
| `edit` | Change records |
| `delete` | Soft-delete records |
| `approve` | Approve a pending item or workflow step |
| `export` | Download CSV / PDF / print |
| `manage` | Module settings |

- Products may add module-specific verbs; they appear as extra columns in the grid (§6.3). SHOULD keep extra columns to 2 per group; anything beyond that becomes a sub-permission.
- **Sub-permissions** (`module.sub_key`, e.g. `vendors.bank_account.view`) are finer rights inside one module, shown under the row's "More permissions" (§6.3). Two kinds:
  - **Access sub-permissions** grant something extra: seeing or managing sensitive data within the module (e.g. a bank-account field, full phone numbers), or a special action.
  - **Behaviour limits** restrict what the role may do (e.g. "Cannot record expenses against a project"). They are phrased as a limit and ticking one removes ability.
- **Reports** are catalogued individually (`reports.<report_key>`), each with the report verbs `view`, `export`, `schedule`, `share` where they apply (§6.3).
- Sub-permissions and reports live in the same code catalogue as verbs; the database stores only assignments.
- **Catalogues generated from code.** *(added 5.1)* The SQL that loads the permission catalogue, default roles, settings definitions and default labels into the database is **generated** from the code catalogues by a script, never edited by hand. It is idempotent (upsert, then remove rows no longer in code), it runs on **every** deploy (§19.2), and a unit test fails when the generated file is out of date with the code.
- When a key is removed from the code catalogue, the generated SQL removes its assignments first, then the key. When a key is split into finer keys, a migration gives every role that held the old key all the new keys, so nobody gains or loses access. *(added 5.1)*

### §6.2 Default roles

- Every product MUST ship a small set of sensible default roles, created for each new tenant at onboarding (for example: Manager, Staff, View Only — the product spec chooses the names and permissions).
- Default role names MUST be industry-neutral unless the product spec is explicitly for one industry (§16).
- Tenants can edit, duplicate, rename and deactivate default roles, and create their own, in Role Master. Super Admin is not in this list and cannot be edited or deleted.

### §6.3 Role Master permission grid

The role editor is a grid. Build its behaviour exactly as follows. The same screen and component are used to **create, edit, duplicate and view (read-only)** a role.

**Duplicate**
- Every role in Role Master has a **Duplicate** button. It opens the New Role screen pre-filled with all of that role's access (modules, sub-permissions, switches, reports) and the name "<Role name> (copy)", which the user edits. Access can then be added or removed before saving. Saving creates a separate role; the original is unchanged.
- The Super Admin role cannot be duplicated.

**Screen flow (New Role)**
- Two steps with a step indicator at the top: **1. Details** (role name, required and unique within the organisation; description, optional; the Two-factor section, §5.7 *(added 6.1)*), then **2. Access** (the grid below).
- **Proceed** and **Cancel** sit in a footer pinned to the bottom of the screen, always visible while scrolling. On step 2, Proceed saves the role. Cancel with unsaved changes shows an in-app "Discard changes?" confirmation.

**Module grid**
- **Rows:** modules, grouped under collapsible group headings (e.g. Sales, Purchases, Inventory, Settings). Each group is its own card.
- **Columns:** Full access, View, Create, Edit, Delete, Approve, Export, then any module-specific verbs, then **Others**. Cells that do not apply to a module are shown disabled, not hidden. Column headers stay readable while scrolling (sticky, or repeated at the top of each group card).
- **"More permissions"** in a row's Others cell expands the row's sub-permissions (§6.1) inline, as checkboxes directly under that row. Collapsed by default. Rows without sub-permissions leave Others empty.
- **Auto-View:** ticking any action column (Create, Edit, Delete, Approve, Export, …) or any sub-permission automatically ticks View for that row. View cannot be unticked while anything else in the row is ticked; unticking View clears the row, sub-permissions included.
- **Full access is tri-state:**
  - Ticking Full access ticks every applicable column and every **access** sub-permission in the row. It never ticks a **behaviour limit**.
  - When some, but not all, of those are ticked, Full access shows a partial (indeterminate) state.
  - When all of them are ticked, Full access shows fully ticked.
  - Unticking Full access clears the row, behaviour limits included.
- **Group heading** has the same tri-state checkbox, acting on every row in the group.
- **Select All per column, per group:** each group's header row has a "Select All" under every column, acting on that group only. The grid-wide column "select all" also stays. Both respect Auto-View.

**Other switches**
- Non-module switches the product defines (e.g. "Can view audit trail", "Can manage location regional settings") are grouped into cards after the modules. Each card heading has a tri-state checkbox for its switches.

**Reports section**
- Reports get their own section after the module grid and switches, not one "Reports" row.
- Rows are individual reports, grouped under collapsible report groups. Columns: Full access, View, Export, Schedule, Share, each disabled where it does not apply. The same Auto-View, tri-state and per-group Select All rules apply.
- A **"Full access to all reports"** master switch at the top ticks every report, including reports added to the product later.
- Without the master switch, a report added to the product later is **off** for every existing role. Say so in a notice above the section ("New reports are off until you give access here").

**New items**
- Any module, sub-permission, switch or report added to the catalogue after a role was last saved is **off** for that role and shows a **"New"** badge in its row in the role editor until the role is next saved.

**Summary and component**
- Show a live summary ("12 of 40 permissions", sub-permissions and reports counted) and warn before saving a role with no permissions.
- Use one shared grid component across the product, for every role screen.

### §6.4 One role per user, restricted per user and per location

- Each user holds exactly one role in their organisation. The role is the **ceiling**.
- When creating or editing a user, the user creator:
  1. Ticks the **locations** the user can access.
  2. Under each ticked location, the module list from the user's role is shown, all ticked by default. The creator may **untick modules** for that location.
- Effective permission at a location = role permissions minus that user's unticked modules at that location.
- Store restrictions as exclusions (`user_location_module_exclusions (user_id, location_id, module_key)`), so a later change to the role flows through to its users except where a module was explicitly excluded.
- A restriction can only remove access; it can never add a permission the role does not hold. If a role loses a permission, every user with that role loses it at once.
- Products MAY extend restrictions to individual verbs within a module; the same ceiling rule applies.

### §6.5 No privilege escalation [NN]

- A user who creates or edits users or roles can only assign roles, locations and permissions they themselves hold.
- Only a Super Admin can assign the Super Admin role (§5.6).
- The server enforces this; hiding options in the UI is not enough.

### §6.6 Server-side checks [NN]

- Every protected server action and route checks permission on the server using one shared helper, e.g. `assertPermission(ctx, 'module.verb', locationId)`.
- Effective permissions are computed once per request (React `cache()`), as part of the user-context loader.
- Client-side checks hide UI only; they are never authoritative.
- Super Admin permissions are not stored as rows; the check layer allows everything within their tenant.

### §6.7 Row-Level Security [NN]

- Every tenant-scoped table has RLS enabled and its policies written **in the same migration** that creates the table.
- Tenant and location claims are read from `app_metadata` only (set server-side). Never from `user_metadata`, which the user can edit.
- Policies wrap every `auth.*` call and helper in `(select …)` (§13.2):
  ```sql
  CREATE POLICY tenant_read ON invoices FOR SELECT TO authenticated
    USING (
      entity_id = ((select auth.jwt()) -> 'app_metadata' ->> 'entity_id')::uuid
      AND location_id = ANY (coalesce((select private.my_location_ids()), '{}'))
    );
  ```
- `private.my_location_ids()` is a `stable security definer` function in a non-exposed schema returning the user's permitted locations.
- The service-role key bypasses RLS and is used only in server-side background jobs, never in a user request path. Those jobs still filter by `entity_id` explicitly.

---

## §7. Users

### §7.1 Lifecycle

| State | Meaning | Can sign in? |
| --- | --- | --- |
| `invited` | Created with the invite-link route (§5.2); invite email sent | Yes, once they set a password through the link or verify an OTP |
| `active` | Normal. A user created with an admin-set password (§5.2) starts here. | Yes |
| `suspended` | Temporarily blocked | No |
| `deactivated` | Left the organisation | No |

Users are never hard-deleted; history keeps their name.

### §7.2 User fields (minimum)

| Field | Rule |
| --- | --- |
| `username` | §5.1 |
| `full_name` | Required; shown everywhere |
| `email` | Required, unique across the product, used for auth and email OTP; changeable only by a Super Admin, with OTP to the new address |
| `mobile` | Optional unless mobile login is on; §12.4 |
| `employee_id` | Optional. Free text, up to 30 characters. Unique within the organisation when set (partial unique index). |
| `role_id` | One role (§6.4) |
| Locations and module restrictions | §6.4 |
| `default_landing_page` | Per user. Set on the Add User form and editable later in Edit User. Chosen from modules the user can view. Default: Home. If the user later loses access to it, fall back to Home. The product MAY let users change their own. |
| `avatar_url` | Optional |
| `force_password_reset` | Default `false` |
| `two_factor_on` | Per user, set when the user is created (§5.7). The role setting wins. *(added 6.1)* |
| `two_factor_locked` | Whether the user may turn two-factor off later (§5.7) *(added 6.1)* |
| `password_set_by` | `user` / `admin`; decides whether self-service forgot-password is allowed (§5.2) |
| `status` | §7.1 |

---

## §8 Settings Standard (added 6.0)

Applies to every product, at any stage: before a build, during it, or as a repair on a finished product.

### 8.1 Three headings, in this order
1. **Master Settings**: a heading only, never a page. It holds every settings screen that is a list of records.
2. **Rule Settings**: a heading only. It holds every settings screen that is a form of switches, limits and policies.
3. **Audit Trail**: its own heading and page.

Nothing else sits in the Settings menu. Day-to-day screens, personal profile, the setup wizard and the platform owner's console stay outside Settings.

### 8.2 Naming
- Only four screens carry the word Master, because other screens pick records from them: **Location Master, User Master, Role Master, Template Master**.
- Every other screen keeps its plain name in Title Case, for example Organisation Profile, Subscription, Terminology, Holidays, Attendance Rules.
- Never add "Master" to any other screen, and never invent a name to fit a pattern.
- Menu labels are fixed English. A tenant's Terminology changes the words inside pages, not the Settings menu labels, so every product's menu reads the same.

### 8.3 Order inside Master Settings
1. Organisation Profile
2. Subscription
3. Location Master
4. User Master
5. Role Master
6. Terminology
7. Template Master
8. Other shared lists, alphabetically (for example Booking Links, Document Types, Holidays, Incentives, Payment Modes, Tags)
9. Module lists, under a sub-label per module (for example Queue, Scheduling, Orders, Field, Customers)

Rule Settings uses the same module sub-labels, with a General sub-label first for rules that belong to no module.

### 8.4 Menu behaviour
- Each module sub-label opens and closes.
- A search box sits at the top of the Settings menu and finds any screen by name.
- The menu shows a screen only if the user's role has View on it. A user with no Settings access never sees the Settings menu. A user who opens a screen without access lands on the first screen they can view, never on a "no access" page.

### 8.5 Permissions
Every Settings screen has its own permission keys, named `<thing>.view`, `<thing>.manage` (create and edit) and `<thing>.delete`.

| Screen type | View | Create / Edit | Delete |
|---|---|---|---|
| List screens (Masters and other lists) | yes | yes | yes |
| Organisation Profile, Terminology, every Rule Settings screen | yes | yes (Edit) | no |
| Subscription | yes | no | no |
| Audit Trail | yes | no | no |

- **Subscription is View only for every tenant.** Plans change only in the platform owner's console. Any future self-upgrade is a button that leads to payment, not an Edit permission.
- Organisation Profile and Subscription default to Super Admin only.

### 8.6 Role Master grid
- Role Master shows one grid: every Settings screen as a row, with View, Create/Edit and Delete ticks per role.
- Ticking Create/Edit or Delete also ticks View. Removing View clears both.
- Super Admin is locked to everything and cannot be edited.

### 8.7 Terminology
- One Terminology screen holds every tenant-facing noun as a system key, with the default word, a singular, a plural and a Reset to default.
- Tenants rename words; they never add or delete keys. The product spec decides which keys exist.
- Every screen, email, message, export and report reads its nouns from Terminology. No noun is hard-coded. CI fails a build that hard-codes a listed noun.

### 8.8 Merging and logs
- When two screens hold the same kind of list, merge them into one list with a Type filter (for example message templates and notification templates in Template Master).
- Logs become a tab on the screen they belong to (for example a delivery log inside Template Master, privacy requests inside Audit Trail). Logs are never separate menu items.
- Settings that belong to one record, such as a location's hours or printing options, stay inside that record, not in the menu.

### 8.9 Changing an existing product
- First list every current settings screen with its new place and permission keys, so nothing is lost.
- Rename and move only; never drop a live setting or its data.
- Keep the product's own design system.
- Work on a new branch with a pull request, and no data loss. Going live: the approval rule in `CLAUDE.md`.

---

## §9. App shell and UX

### §9.1 Navigation layout

- Each product chooses, once, a **left side menu** or a **top menu bar**. Tenants do not change it.
- Desktop: module navigation never collapses into a hamburger. Mobile: navigation moves into a drawer.
- The current module is highlighted, set server-side from the route (no flash on load).
- **Show only what the user can open.** Menus, the Settings page and other navigation list only destinations the user's effective permissions allow (§6.6). Nothing is shown and then refused. Each navigation entry names the permission that decides it, so the menu and the server check use the same key. (This is about navigation; inside the Role Master grid, not-applicable cells stay visible but disabled, §6.3.)

### §9.2 Always-present elements (every authenticated page)

- Product logo → home.
- Module navigation.
- Location selector (multi-location organisations), labelled with the tenant's term. Changing it updates data, clock and formats without a full reload.
- Clock (§9.4).
- **Refresh button on the top bar** (§9.5).
- Notifications bell.
- Profile menu: name, role, profile link, Sign Out.

### §9.3 Sign Out on the home page

- The home / dashboard page has a **directly visible Sign Out button**, one click, not inside a menu.
- Side menu layout: pinned at the bottom of the sidebar, visible without scrolling. Top menu layout: a visible button at the right of the top bar. Mobile: visible in the header.
- Sign Out also appears in the profile menu on every page.

### §9.4 Clock and date

- **A live clock is always shown** on the top bar or side menu bar (product chooses). Tenants cannot turn it off.
- **Seconds:** shown or hidden per the product's build specification. The product MAY expose this as a tenant setting.
- **Date:** tenants can turn it on or off (default off). Date format from §2.4 / §3.4.
- Timezone and time format: active location's override, else organisation default (§3.5). Never the browser's timezone.
- Ticks client-side with no server calls. Switching location updates it immediately.

### §9.5 Refresh button

- A refresh icon button on the **top bar** in every layout, including left-menu products and mobile.
- It re-fetches the current screen's data without a full page reload, keeping form inputs, open panels and scroll position.
- One implementation for Next.js App Router:
  ```tsx
  'use client';
  import { useRouter } from 'next/navigation';
  import { useTransition } from 'react';
  import { RefreshCw } from 'lucide-react';

  export function RefreshButton() {
    const router = useRouter();
    const [pending, startTransition] = useTransition();
    return (
      <button type="button" aria-label="Refresh" title="Refresh" disabled={pending}
        onClick={() => startTransition(() => router.refresh())}>
        <RefreshCw size={18} className={pending ? 'animate-spin' : ''} />
      </button>
    );
  }
  ```
- If a screen also holds client-side cached data (e.g. a client query cache), that cache is invalidated in the same click.
- AVOID `window.location.reload()` for this button.

### §9.6 "New update available" banner

When a new deployment goes live, users with the old version open see a slim banner that **slides down from the top**: "New update available" with an **Update** button. One click loads the new version immediately.

- Sleek and quiet: one line, product brand colour, ~40 px tall, smooth slide-down (≈200 ms), does not cover the top bar's controls on mobile.
- Detection: compare the build ID baked into the client with the build ID the server reports, on load, every 60 s, and whenever the tab becomes visible again.
- If the current screen has unsaved changes, clicking Update first shows an in-app "You have unsaved changes" confirmation (never a browser `confirm()`).
- Never auto-reload without the click.

```ts
// next.config.ts
const nextConfig = {
  env: {
    NEXT_PUBLIC_BUILD_ID:
      process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_GIT_COMMIT_SHA ?? 'dev',
  },
};
export default nextConfig;
```

```ts
// app/api/version/route.ts
export const dynamic = 'force-dynamic';
export function GET() {
  const buildId =
    process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_GIT_COMMIT_SHA ?? 'dev';
  return Response.json({ buildId }, { headers: { 'Cache-Control': 'no-store' } });
}
```

```tsx
// components/update-banner.tsx — mount once in the root layout
'use client';
import { useEffect, useState } from 'react';

export function UpdateBanner() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const check = async () => {
      try {
        const res = await fetch('/api/version', { cache: 'no-store' });
        const { buildId } = await res.json();
        if (buildId !== process.env.NEXT_PUBLIC_BUILD_ID) setShow(true);
      } catch { /* offline: ignore */ }
    };
    check();
    const t = setInterval(check, 60_000);
    const onVis = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, []);
  return (
    <div role="status" aria-live="polite"
      className={`fixed inset-x-0 top-0 z-50 transition-transform duration-200
                  ${show ? 'translate-y-0' : '-translate-y-full'}`}>
      {/* one-line bar: "New update available" + <button onClick={() => window.location.reload()}>Update</button> */}
    </div>
  );
}
```

- Exclude `/api/version` from the session check in the proxy / middleware to keep it cheap.
- **Verify after the second production deploy:** keep a tab from the previous deploy open and confirm the banner appears within 60 s. If the hosting platform's skew / version protection routes the old tab's request to the old deployment, read the current build ID from a source outside the deployment (e.g. a config store updated on deploy) instead.

### §9.7 Responsive: mobile and desktop [NN]

- Every screen is designed and tested for both mobile (from 360 px wide) and desktop, unless the product spec explicitly exempts a screen. If you think a screen should be desktop-only, propose it; do not assume it.
- Tap targets at least 44 × 44 px. No horizontal page scroll. Wide tables become cards on mobile or scroll inside their container with the first column pinned.
- Forms stack to one column on mobile. Dialogs become full-screen sheets on mobile.
- Test every PR at 360 px, 768 px and 1280 px widths.

### §9.8 Feel instant *(changed 6.0)*

- Loading screens, Suspense and prefetch settings: see §13.3 A15 to A20.
- Navigate with `<Link>` so routes prefetch.
- AVOID a full-screen spinner on navigation. *(added 6.0)*

### §9.9 Live updates *(added 5.1)*

- SHOULD: realtime messages carry only what changed (an event kind and record ids), never record contents or personal data (§12.6). Screens re-read their data from the server when a message arrives.
- Use narrow channels (per tenant and location, per screen type), never one channel for the whole product.
- Every live screen also re-reads on a fixed safety interval (no more often than every 20 seconds while the tab is visible, paused while it is hidden, as §13.3 A21 says) *(changed 6.0)*, and when the tab becomes visible again, so a missed message never leaves a screen wrong for long.

### §9.10 Undo instead of confirmations *(added 5.1)*

- SHOULD: routine, reversible actions run at once and show an **Undo** for a short window (e.g. 60 seconds) instead of asking "Are you sure?" first.
- Undo is recorded as its own change (a reversal), not by deleting the original; both appear in the audit trail (§10).
- Keep confirmations for what cannot be undone (hard delete, sending a message outside the product, Super Admin handover) and for leaving unsaved changes.
- The primary button on a screen is never a destructive action.

### §9.11 Accessibility *(added 5.1)*

- Every screen can be used with the keyboard alone, in a logical order, with a visible focus ring.
- Every control has an accessible name (visible label or `aria-label`); icon-only buttons included. Tri-state checkboxes expose `aria-checked="mixed"`.
- Status changes that appear without a page load (saved, failed, new update) are announced (`role="status"` / `aria-live`).
- Text contrast meets WCAG 2.2 AA. Colour is never the only signal; pair it with text or an icon.
- Dialogs trap focus and close with Escape (§9.10 confirmations included).

---

## §10. Audit trail

### §10.1 Scope

- Log every create, update, delete, login, logout, failed login, export, password reset, role or permission change, location restriction change, settings change, Super Admin handover, and Product Admin access to a tenant.
- Logs are **append-only** [NN]: no UPDATE or DELETE ever runs on the table (enforce with RLS / revoked privileges).

### §10.2 Schema (minimum)

`id`, `entity_id`, `location_id` (nullable), `actor_user_id`, `actor_display_name` (snapshot), `action`, `resource_type`, `resource_id`, `diff` (JSONB `{before, after}`), `ip_address`, `user_agent`, `created_at timestamptz default now()`. Index `(entity_id, created_at desc)` and `(entity_id, actor_user_id, created_at desc)`.

- **No contact details in the diff.** *(added 5.1)* One shared scrub step removes phone numbers, email addresses and other personal contact fields of customers or contacts from `diff` before it is written (store "changed", not the values). Staff display names in `actor_display_name` are allowed.
- SHOULD chain each audit row to the previous one with a hash (`prev_hash`, `row_hash`) and run a scheduled check that the chain is unbroken, so tampering by anyone with database access is detectable. *(added 5.1)*

### §10.3 Who sees what

- **Organisation-wide trail:** Settings → Audit Trail. Super Admin always; other roles only with `audit.view`. Filters: date range, user, location, module, action. Export permission-gated.
- **Per-user trail:** User Master → user → Activity tab, showing everything that user did and everything done to their account. Same permission.
- **Own activity:** every user can see their own sign-in history (time, device, IP) in their profile.
- **Product Admin:** all tenants. Product Admin access to a tenant appears in that tenant's trail.

---

## §11. Notifications and message templates

### §11.1 Dispatcher

- Every event that affects another user or a contact goes through one dispatcher, even if all its channels are off.
- The dispatcher uses `Promise.allSettled`; a failed notification never fails or rolls back the user's action.
- In-app notifications are always on and cannot be disabled. Stored with `read_at`; the bell shows the unread count; they expire after 90 days.

### §11.2 Channels

| Channel | How it sends |
| --- | --- |
| In-app | Always on (§11.1) |
| Browser push | Automatic |
| Email | Automatic, through the configured provider |
| SMS | Automatic, when an SMS gateway is configured |
| WhatsApp API | Automatic, when a WhatsApp Business API provider is configured |
| WhatsApp link | Not automatic: the app opens a `https://wa.me/<number>?text=<message>` link with the message pre-filled, and the user presses Send in WhatsApp |

- Each external channel has a master **on / off** switch per organisation. Off means nothing is sent on that channel, whatever the event settings say.

### §11.3 Events

- The product defines its notification events in code, like the permission catalogue (§6.1): one key per situation (e.g. `user.invited`, `password.reset_requested`, `record.approved`), with a plain description and its default channels.
- For every event, each channel is switched on or off separately (e.g. event A: SMS only; event B: email only).
- An event added to the product later starts with its product defaults, and shows a "New" badge in the settings screen until saved.

### §11.4 Templates

- Every event has one template per channel, shipped with a sensible default. Each can be edited by the organisation and **reset to default**.
- Templates use named placeholders from a list shown beside the editor (e.g. `{{user_name}}`, `{{location_name}}`, `{{link}}`). Unknown placeholders cannot be saved. Placeholder values are escaped through the shared helper (§1.3).
- A preview with sample values is shown while editing.
- Where a channel requires templates to be approved in advance (e.g. WhatsApp Business API templates, or SMS sender and template registration in some countries), the template stores the provider's approved template ID and shows its approval status. A changed template is not used until it is approved; until then the last approved version is sent.
- Message length limits per channel (e.g. SMS segments) are shown while typing.

### §11.5 Settings screen

Notification settings *(changed 6.0)*: templates sit in Settings → Master Settings → Template Master, and channel and event switches sit in Settings → Rule Settings, with permission keys as §8.5 says. Together they give two views over the same data:

- **By channel:** each channel's on / off switch and gateway status, and the list of events that use it.
- **By event (default view):** the list of events. Opening one shows, on one screen, a row per channel with its on / off switch and its template editor, so all of that event's channels and templates are set in one place without visiting each channel.

### §11.6 Transactional email deliverability *(added 5.1)*

- Sign-in codes, invites and password resets depend on email arriving. Before the first user is invited, the product has: a transactional email provider configured through environment variables (§1.2), a sending domain or subdomain the company controls, and **SPF, DKIM and DMARC** records published for it.
- The auth provider's built-in mail service is for development only (it is rate-limited and often reaches only team members). Do not plan a launch on it.
- Send a test of every auth email (OTP, invite, reset) to an external inbox after each change to the mail setup, and check it does not land in spam.
- A build that cannot yet send email says so in its progress report and lists it on the go-live checklist (§21). Any workaround follows §1.10.

---

## §12. Data conventions

### §12.1 Time

- Store all timestamps as `timestamptz` (UTC). Display per §3.5.
- Every table has `created_at` and `updated_at` (trigger). Soft-deletable tables add `deleted_at`.
- **Business day.** *(added 5.1)* Where the product groups work by day (daily numbers, day-end jobs, "today" screens), compute the day on the server in the record's location timezone (§3.5), with a configurable day-start hour for locations that work past midnight. Never use the browser's timezone or the UTC date.
- Scheduled jobs that act "at the end of the day" run per location in that location's timezone, not once for the whole product. *(added 5.1)*

### §12.2 Soft delete

- `deleted_at timestamptz DEFAULT NULL`. Every list query filters `deleted_at IS NULL`. Partial indexes use the same condition.
- Hard delete only by explicit Super Admin action, audit-logged before execution.
- **Referenced master records are deactivated, not deleted.** A master record (role, location, user, list item) that any other record points to cannot be deleted. Offer **"Mark inactive"** instead, and say why ("In use on 214 records. Mark it inactive instead."). Inactive items disappear from pickers and new-record forms but stay visible on old records and in reports.

### §12.3 Money

- `numeric(12,2)` or wider; never float. Display with the resolved number / currency format.
- Every money amount stores its currency (ISO 4217), on the amount or on the record it belongs to. Amounts in different currencies are never added together; cross-currency totals are shown per currency.

### §12.4 Phone numbers [NN for storage]

**Input (every phone field in the product)**
- The country code is shown as a **locked, greyed prefix** in front of the field, pre-set from the active location's country, else the organisation's.
- The user types only the national number.
- A small, explicit **"Change country"** control beside the prefix unlocks a searchable country list for numbers from another country.
- When editing a saved number, show the country code saved with it.
- One shared phone component and one shared Zod schema for the whole product.

**Storage**
- Every phone column stores the full **E.164** value including the country code (e.g. `+919876543210`). Never a bare national number.
- Enforced in the migration that creates the column:
  ```sql
  CHECK (phone ~ '^\+[1-9][0-9]{6,14}$')
  ```
- Normalise and validate on the server; reject what cannot be normalised.

### §12.5 Addresses

Every address (organisation, location, person, counterparty) has:

| Field | Rule |
| --- | --- |
| Address line 1 | Required |
| Address line 2 | Optional |
| Address line 3 | Optional, shown behind "Add line" |
| City | Required |
| State / region | Required where the country has states. Dropdown from ISO 3166-2 when available, else text. Defaults to the location's state override, else the organisation's. |
| Country | Required. Defaults to the location's country override, else the organisation's. |
| Postal code | Required where the country uses one. Label follows the country ("PIN code", "ZIP code", "Postcode"); validated by country pattern. |

- Changing country clears and reloads the state list.
- Store country as ISO alpha-2 and state as ISO 3166-2 where available.

### §12.6 Personal data in logs, messages and exports *(added 5.1)*

- Personal contact data (names of customers or contacts, phone numbers, email addresses) never appears in: application logs, error reports (§1.5), audit diffs (§10.2), realtime messages (§9.9), URLs (§1.3) or analytics events.
- Exports include personal data only where the export's purpose needs it and the user holds the permission to see it; otherwise they are masked. Phone numbers shown on screen are masked (e.g. last 4 digits) unless the role holds a "see full numbers" sub-permission (§6.1).
- Keep a data retention period per kind of personal data, set in the product spec, and a scheduled job that removes or anonymises data past it. The job is audited.

---

## §13. Performance

### §13.1 Server next to the database [NN]

- The app's server functions and the database run in the **same region**. Pin it in code, not only in a dashboard:
  ```json
  { "framework": "nextjs", "regions": ["bom1"] }
  ```
  | Database region | Vercel region |
  |---|---|
  | Mumbai `ap-south-1` | `bom1` |
  | Singapore `ap-southeast-1` | `sin1` |
  | Frankfurt `eu-central-1` | `fra1` |
  | N. Virginia `us-east-1` | `iad1` |
- After the first deploy, confirm the deployment's region matches the database. Observed in production: a cross-continent mismatch made every click take ~3 s.

### §13.2 RLS evaluated once per query [NN]

- Never call `auth.uid()`, `auth.jwt()` or a helper function bare in a policy; Postgres re-evaluates it per row. Wrap it: `user_id = (select auth.uid())`.
- For "rows in my locations", compute the list once: `location_id = any (coalesce((select private.my_location_ids()), '{}'))`.
- Index every column a policy filters on, in the same migration as the table (`entity_id`, `location_id`, `user_id`).
- Policies cannot be altered: drop and recreate them, inside a transaction.
- CI test that fails on any bare call (Postgres stores the wrapped form as `( SELECT auth.uid() AS uid)`, so compare counts rather than exact text; needs Postgres 15+):
  ```sql
  SELECT tablename, policyname
  FROM pg_policies,
       LATERAL (SELECT coalesce(qual,'') || ' ' || coalesce(with_check,'') AS expr) e
  WHERE schemaname = 'public'
    AND regexp_count(e.expr, 'auth\.(uid|jwt)\(\)', 1, 'i')
      > regexp_count(e.expr, 'select\s+auth\.(uid|jwt)\(\)', 1, 'i');
  ```
  Any row returned is a policy to fix before merging. Observed in production: wrapping took clicks from ~1.5 s to under 150 ms.

### §13.3 Performance Standard *(added 6.0; replaces v5.1 §13.3 to §13.5)*

*Rule references: "A8" is Part A, rule 8; "B6" is check B6; "C3" is repair step C3. Cite them as §13.3 A8. §13.1 and §13.2 above stay [NN]; A3, A4 and A6 restate parts of §13.2.*

Applies to every multi-tenant SaaS built on Next.js (App Router), Vercel and Supabase (Postgres with row-level security). Use it at any stage: Part A while building, Part B as a regular audit, Part C to repair a slow live app. Each rule gives what to do, then why.

Words used here:
- **Trip:** one request from the app server to the database.
- **Wave:** a group of trips that run at the same time. A page that waits for one wave before it starts the next has as many waves as it has waits.
- **Helper:** a small database function that a security rule calls, for example "may this user see this branch".
- **p50 / p95:** the time that half / 95% of requests stay under.

---

#### A. PREVENT (from day one, while building)

**A1. Access and security rules**

1. Work out "who is this user and what may they do" in **one query per request**, using a join or grouped read over role grants. Never loop over permission keys calling a helper for each one.\
   Why: running a helper per permission key multiplies quickly (56 keys × 2 calls took about 100 ms). One grouped read takes about 4 ms and gives the same answer.
2. Write small scalar RLS helpers that are `SECURITY DEFINER` or have `SET search_path` in **plpgsql**, not `LANGUAGE sql`. Keep the same query, and add `limit 1` where only one row is expected.\
   Why: Postgres cannot inline a SQL function that has these options, and in practice it plans it again on every call. Rules call helpers hundreds of times on each page, so pages ran 5 to 10 times slower until this was changed.
3. In policies, wrap every per-request value as `(select auth.uid())` or `(select app.helper())`, never as a bare call.\
   Why: wrapped, it runs once per query. Bare, it runs once per row, so lists get slower as data grows.
4. Write a policy so its cost does not grow with each row. Compare columns against a set the user may see, computed once (`branch_id = any((select app.my_branch_ids()))`), rather than calling `can_see_x(row.id)`.\
   Why: a per-row helper looks fine on 2 rows but takes seconds on 20,000.
5. Give each table and action **one** permissive policy. If several kinds of user need access (staff, support, read-only), join their conditions with OR inside that one policy.\
   Why: Postgres runs every permissive policy on every row. Two policies doubles the work, and the Supabase advisor flags it as `multiple_permissive_policies`.
6. Index every column that a policy filters on (`tenant_id`, `branch_id`, `user_id`), plus every foreign key.\
   Why: without these indexes, each security check reads the whole table.
7. When you rewrite any access or permission function, prove in a database test that the old and new versions give identical answers for every role, permission key, branch and session type before you merge.\
   Why: speed work on access code must never widen what a user can see.

**A2. Queries and data loading**

8. Fetch everything a page needs in **at most 2 waves**: one for "who is this", then the rest together with `Promise.all`.\
   Why: each wave adds a full trip to the database. Six waves in a row cost more than any single slow query.
9. Set a trip budget for each page (for example, at most 20 on a full page load and at most 10 on a click inside the app), and record it in the page's test.\
   Why: trips creep up as each feature adds "just one more read". A budget makes the creep visible.
10. Select only the columns and rows the screen shows. Never use `select *`, and never load something "in case it is needed later".\
    Why: data the screen does not show still costs database time, network time and memory.
11. Paginate every list on the server (keyset/cursor or `range`), with a default page size of 50 or less. Count totals only when the screen shows them.\
    Why: unbounded lists are fast for a demo tenant and time out for a real one.
12. Do complex dashboard sums inside one database function that checks access **once at the top**, then filters by the allowed ids. Do not check access again inside each part of the function.\
    Why: repeating the check in each part of a dashboard query multiplies its cost by the number of parts.
13. Add an index whenever a new query filters or sorts on a column that has none, and whenever the plan shows a sequential scan on a table that will grow past about 10,000 rows. Use a partial index for "open / pending / not deleted" filters.\
    Why: indexes are cheap to add early and painful to add under live load.
14. Run `explain (analyze, buffers)` on every new list query and dashboard query, against realistic seed data (at least 10,000 rows in the main tables).\
    Why: a plan that is fine on 3 rows can be a full scan on 30,000.

**A3. Server versus client loading (Next.js)**

15. Render pages on the server, and read data in Server Components. Fetch from the browser only for live polling or for actions the user starts.\
    Why: a browser fetch after the page arrives adds one more full round trip before anything shows.
16. Add a `loading.tsx` for every route group, and put slow reads inside `<Suspense>`, so the frame and a skeleton appear at once.\
    Why: users judge speed by how soon the screen changes. A click with no visible change feels broken, even at 300 ms.
17. Turn on `cacheComponents` and `partialPrefetching` (or their current equivalents). Do not add `export const dynamic = "force-dynamic"` unless you can name the reason.\
    Why: the static frame can then be prefetched before the click. Forcing every page to be dynamic switches that off.
18. Make permission redirects and "not found" responses before any streamed or Suspense content, for example in the proxy/middleware or at the top of the page.\
    Why: once streaming has started, a redirect or `notFound()` becomes a client-side bounce with status 200. Bots, tests and API callers then see the wrong status.
19. Keep the proxy/middleware light. Verify the sign-in token locally, and make a database session check only on full page loads and writes. You may cache a **live** session answer in memory for up to 60 seconds, for in-app GET requests only, and drop it on any error.\
    Why: the proxy runs on every request, including prefetches and timers. One trip there is multiplied by every click.
20. Never let the browser lose what the user typed while a page is still starting up. Hold early input and replay it once the page is interactive, or block typing until then.\
    Why: loading screens make that gap longer, and silently lost text looks like a "slow" or "broken" save.

**A4. Background work**

21. Poll no more often than every 20 seconds while the tab is visible, and pause polling when it is hidden. Keep polling in a hidden tab only for alerts that must ring, at 30 seconds or slower.\
    Why: each poll runs the full access check. Ten open tabs polling every 15 seconds keep the database busy at the moment a real user clicks.
22. Prefer push (Supabase Realtime, web push) to polling for anything that must feel instant.\
    Why: push costs nothing while nothing changes.
23. Run at most **one** every-minute scheduled job. It should call each task in turn, exit early when no work is due (checked with a partial index), and log each task's failure separately without hiding it.\
    Why: three separate every-minute jobs once took 91% of all database time on an almost empty database.
24. Rate-limit "after the response" work (sending due notices, releasing due items) per tenant, not per open screen.\
    Why: otherwise the work grows with the number of open screens, not with the amount of real work.

**A5. Bundle, images and assets**

25. Use `next/image` with set width and height for every image, and modern formats (AVIF/WebP). Keep images above the fold under 200 KB.\
    Why: large images are the most common cause of a slow largest-paint score and of layout shift.
26. Keep first-load JavaScript per route under 200 KB compressed. Load charts, maps, editors and other heavy libraries with `dynamic(() => import(...))` only on the screens that use them.\
    Why: every kilobyte of script has to be downloaded, parsed and run on a mid-range phone before the screen responds.
27. Self-host fonts with `next/font`, and load only the weights you use.\
    Why: font files block text from showing and cause layout shift.
28. Do not add a client-side state library, date library or icon set without checking its size first, for example with `@next/bundle-analyzer`.\
    Why: one careless import can add 100 KB to every page.

**A6. Tests that keep it fast**

29. Add a CI speed gate that, for each main page, signs in as a real user, counts database trips for one render, times 10 renders, and fails if the trip count goes over budget or p95 goes over 500 ms.\
    Why: speed that is not tested slowly goes away again.
30. Take speed-gate measurements only while no other test is using the database (wait until it has been quiet, then confirm the count twice).\
    Why: tests running in parallel add their own trips to the count and make the gate fail at random.
31. Seed the CI and staging databases with realistic volume: at least two tenants and thousands of rows in the main tables.\
    Why: tiny seed data hides per-row costs and missing indexes.

---

#### B. CHECK (any time, at least before each release and monthly in production)

Run each check, record the number, and compare it with the "Definition of fast" table at the end.

| # | Check | Target | Exact steps |
|---|---|---|---|
| B1 | Server time per page | p50 ≤ 200 ms, p95 ≤ 500 ms (warm) | Vercel dashboard → Project → Observability → Functions → group by route → p50 and p95 over the last 7 days. Or use the CLI: `vercel metrics vercel.function_invocation.function_duration_ms --project <name>`. Ignore routes with fewer than 20 requests. |
| B2 | Real-user page speed | LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1, TTFB ≤ 800 ms (p75) | Vercel → Speed Insights (needs a paid plan). Without it, run Chrome DevTools → Lighthouse (mobile, simulated throttling) on the 5 main pages, signed in. |
| B3 | Database trips per page | Within the page's budget, ≤ 2 waves | Run the CI speed gate. To check by hand: `select calls from extensions.pg_stat_statements where query like '%set_config%request.jwt.claims%'` before and after one render; the difference is the trip count. |
| B4 | Slowest queries | No query with mean > 50 ms that runs more than 100 times a day | Supabase → Database → Query Performance, sorted by total time. Or run `select query, calls, mean_exec_time, total_exec_time from extensions.pg_stat_statements order by total_exec_time desc limit 20;` |
| B5 | Access check cost | ≤ 10 ms of database time | In a read-only transaction, set the user's JWT claims (`set local request.jwt.claims = '...'`), run `explain analyze select <access function>()`, then roll back. |
| B6 | Performance advisor | 0 WARN; every INFO either explained or accepted in writing | Supabase → Advisors → Performance. Fix `auth_rls_initplan`, `multiple_permissive_policies`, `unindexed_foreign_keys` and `duplicate_index` first. |
| B7 | Missing indexes | 0 sequential scans on tables over 10,000 rows in hot queries | Run `select relname, seq_scan, idx_scan, n_live_tup from pg_stat_user_tables where n_live_tup > 10000 order by seq_scan desc;` then use `explain analyze` on the hot queries for each flagged table. |
| B8 | Slow helpers | 0 scalar `LANGUAGE sql` helpers with definer/SET used by policies | Run `select p.proname from pg_proc p join pg_language l on l.oid = p.prolang join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public','app') and l.lanname = 'sql' and not p.proretset and p.provolatile = 's' and (p.prosecdef or p.proconfig is not null);` |
| B9 | Scheduled job load | All scheduled jobs together use ≤ 10% of database time | Compare the `total_exec_time` of cron-called functions in `pg_stat_statements` with the total of all queries. List the jobs with `select jobname, schedule from cron.job;`. |
| B10 | Background polling | ≤ 3 requests per minute per visible tab, 0 in a hidden tab unless it is an alert | Open DevTools → Network, leave the main page idle for 2 minutes, and count the requests. Then hide the tab and count again. |
| B11 | Bundle size | First-load JS ≤ 200 KB compressed per route | Look at the `next build` output table, or `ANALYZE=true next build` with `@next/bundle-analyzer`. |
| B12 | Click feedback | The screen changes within 100 ms of a click | DevTools → Performance with 4× CPU slowdown. Record a click inside the app and check that the skeleton or loading screen paints in the first frame. |
| B13 | Connection health | Pool usage < 70%, no queueing | Supabase → Reports → Database (connections). Advisor `auth_db_connections_absolute`: switch to percentage-based allocation before resizing the instance. |

---

#### C. CURE (a slow live app: repair order, most impact first)

Ground rules for every fix:
- Each fix goes on its **own branch and pull request**, with a before and after number from Part B in the description.
- Each fix must be safe for live data. Do not rewrite data. Create indexes with `create index concurrently`. Replace functions in one transaction, with an equivalence test for any access code. Keep a written rollback step.
- Change only one thing at a time, so that every gain and every regression can be traced to its cause.
- Security is never traded for speed. Any change to access, session or policy code is reviewed as a security change.

| Step | Fix | Typical gain | Risk |
|---|---|---|---|
| C0 | **Measure first.** Record B1, B3, B4, B5, B6 and B9 for the 5 main pages, and keep this baseline. | Shows where the time actually goes | None |
| C1 | **Loading screens and prefetch:** `loading.tsx` per route group, Suspense around slow reads, `cacheComponents` and partial prefetch on, needless `force-dynamic` removed. Move permission redirects ahead of streaming (A18). Make sure early typing is kept (A20). | Clicks feel instant | Low. Check that redirect and 404 status codes still behave. |
| C2 | **Rewrite the access check as one query** (A1), with an old-versus-new equality test for every role, key and branch. | Usually 10× or more on every request | Security. Needs an equivalence test and a review. |
| C3 | **Convert hot scalar SQL helpers** that are definer/SET to plpgsql (A2), by copying the exact query text. Run the full database test suite unchanged. | 3–10× on lists and dashboards | Medium. Needs the full test suite. |
| C4 | **Lighter proxy/middleware** (A19): local token check, plus a short in-memory session answer for in-app GETs only. | One trip fewer on every request | Security. Write down how long a revoked session can keep working (at most 60 s). |
| C5 | **Flatten layout waves** to 2 or fewer with `Promise.all` (A8). | 100–500 ms on full page loads | Low |
| C6 | **Calm the timers** (A21, A24): longer intervals, pause when hidden, after-work throttled per tenant. | Less database queueing at click time | Low. Keep alerts that must ring. |
| C7 | **Merge the every-minute jobs** into one job that exits early (A23). Make sure failures are still visible. | Frees database time | Low–medium |
| C8 | **Add the missing indexes** that B6 and B7 found, with `concurrently`. | Large on the affected queries | Low |
| C9 | **Remove per-row helpers from policies** (A3, A4), and **merge duplicate permissive policies** (A5). Add tests that check the same rows are visible, for each role and both tenants. | Keeps lists fast as data grows | Security. Needs separation tests. |
| C10 | **Paginate and trim** unbounded lists and `select *` reads (A10, A11). | Large on big tenants | Low |
| C11 | **Bundle and images** (A25–A28). | Faster first load on phones | Low |
| C12 | **Lock it in:** add the CI speed gate (A29, A30), set the budgets to the new numbers, and rerun Part B. | Stops the app getting slow again | None |

Do not start by buying a bigger database or a higher plan. A larger instance hides queueing for a while, but it does not remove the extra work. Resize only after steps C1 to C9, and only if B13 still shows the connection pool saturated.

---

#### Definition of fast (release gate)

Every main page and every hot query must meet these targets on staging, with realistic data, before a release. Anything that misses must be fixed, or accepted in writing with a date for the fix.

| Measure | Target | Measured by |
|---|---|---|
| Visible response to a click inside the app | ≤ 100 ms (skeleton or new screen) | B12 |
| Server render time per page | p50 ≤ 200 ms, p95 ≤ 500 ms | B1, CI speed gate |
| Database trips per page | Full load ≤ 20, click inside the app ≤ 10, waves ≤ 2 | B3, CI speed gate |
| Access check ("who am I") | ≤ 10 ms of database time, 1 query | B5 |
| Any hot query (more than 100 calls a day) | Mean ≤ 50 ms, p95 ≤ 150 ms | B4 |
| List or dashboard query at 10× today's data | Not more than 2× slower than today | `explain analyze` on large seed data |
| Largest Contentful Paint (p75, mobile) | ≤ 2.5 s | B2 |
| Interaction to Next Paint (p75) | ≤ 200 ms | B2 |
| Cumulative Layout Shift (p75) | ≤ 0.1 | B2 |
| Time to First Byte (p75) | ≤ 800 ms | B2 |
| First-load JavaScript per route | ≤ 200 KB compressed | B11 |
| Background requests per visible tab | ≤ 3 per minute; hidden tab 0, except alerts at ≥ 30 s | B10 |
| Scheduled job share of database time | ≤ 10% | B9 |
| Supabase performance advisor | 0 WARN; every INFO explained | B6 |
| Policies on hot tables | 1 permissive policy per action; no per-row helper calls | B6, B8 |
| Unindexed foreign keys and policy columns | 0 | B6, B7 |

### §13.4 Kept from v5.1 §13.3 to §13.5

Lines from the replaced sections that §13.3 does not cover. Unchanged wording.

- Write down the chain of database calls for each main screen.
- Wrap shared loaders (user context, tenant settings, regional settings, effective permissions) in React `cache()`.
- No queries inside loops.
- Check deployment region. Time real clicks on the deployed site from the users' country (DevTools → Network → document "waiting for server response"); target under 500 ms.

---

## §14. Bulk and demo data

- Wrap scripts in `begin; … commit;` so failure changes nothing.
- Test on a local database built from the same migrations, and run twice to prove it is re-runnable.
- Generate related values (start and end) from one random draw so check constraints hold.
- Look up existing rows by natural key and create only what is missing.
- Keep scripts containing made-up personal data out of the repository.
- Demo and test data is always synthetic; never copy real tenant or customer data into a demo, a fixture, a screenshot, an issue or a pull request. *(added 5.1)*
- Do not rely on the database CLI's "seed" step to re-apply a changed seed: some CLIs record a seed as done and skip later changes. Apply generated catalogues (§6.1) explicitly in the deploy workflow on every run. *(added 5.1)*
- If you run a script through a dashboard SQL editor that shows only the first result, verify with a separate count query.

---

## §15. Definition of done for any screen

- [ ] Permission-checked on the server (§6.6); RLS in place (§6.7)
- [ ] Works at 360 / 768 / 1280 px (§9.7)
- [ ] Uses tenant labels, regional settings and shared phone / address components (§3, §12)
- [ ] Audit-logged where it changes data (§10)
- [ ] Every write carries an idempotency key (§1.3)
- [ ] Navigation shows only what the user can open (§9.1)
- [ ] Paginated, no N+1, measured under 500 ms (§13)
- [ ] No industry-specific words in general code (§16)
- [ ] Writes through one checked database function; errors shown from the code map (§1.7, §1.9) *(added 5.1)*
- [ ] Tenant-facing words through the label helper (§3.7) *(added 5.1)*
- [ ] Keyboard usable, labelled, announced (§9.11) *(added 5.1)*
- [ ] Tests added: database test for permission and tenant isolation, end-to-end test for the flow (§18) *(added 5.1)*
- [ ] Loading screen for its area; slow reads inside `<Suspense>`; no `force-dynamic` without a named reason (§13.3 A16, A17) *(added 6.0)*
- [ ] Page data in at most 2 waves and within its trip budget, recorded in its test (§13.3 A8, A9) *(added 6.0)*
- [ ] Any timer meets §13.3 A21 *(added 6.0)*
- [ ] Meets the §13.3 Definition of fast, or the miss is accepted in writing with a fix date *(added 6.0)*

---

## §16. Industry neutrality [NN]

- A product may be built with one industry in mind for its first customer, even when it is meant for many. **General builds must stay industry-neutral.**
- Never bake industry-specific words, roles, fields, validations or examples (e.g. job titles, customer types, regulatory record names belonging to one sector) into shared code, default roles, default labels, seed data, generic UI copy or this standard.
- When an industry-specific need appears:
  1. **Flag it** in the PR description and in a code comment: `INDUSTRY-SPECIFIC: <term> — <why it is needed>`.
  2. Put it behind configuration (tenant terminology, an industry pack, a feature flag), not in the core.
  3. Use a neutral word in the core (e.g. "customer", "staff", "item", "record").
- Product names never appear in this standard or in shared libraries. A product's own name comes from its configuration.

---

## §17. Day-one checklist (copy into each new project)

- [ ] Database region chosen; `vercel.json` regions match; first deploy verified (§13.1)
- [ ] Secrets only in environment variables; `.env*` git-ignored; tenant-supplied keys encrypted (§1.2)
- [ ] Product Admins in their own table with their own sign-in route (§0.2)
- [ ] Public sign-up off in the auth provider, local and CI config included (§2.5)
- [ ] Code organised by module; reads and writes in separate files; route groups by audience (§4.3)
- [ ] Error monitoring scrubs personal data; session replay off (§1.5)
- [ ] Link tokens 32 random bytes, stored only as SHA-256 (§1.6)
- [ ] `entities`: `org_id` random 10-digit with CHECK, `name`, support contact, regional defaults (§2)
- [ ] Onboarding transaction: organisation → Super Admin → first location → subscription (§2.5)
- [ ] Setup wizard on first Super Admin login (§2.5)
- [ ] `locations`: Location ID (1–15, A–Z 0–9 . -), square logo, contact number, contact email, location head, nullable format overrides incl. currency (§3)
- [ ] One `getRegionalSettings()` helper in `cache()` (§3.5)
- [ ] Location and location-head labels from tenant settings, live propagation (§3.2)
- [ ] Username CHECK + unique index + live check with rate limit (§5.1)
- [ ] Login by email / username / mobile (if enabled); email OTP always (§5.3, §5.4)
- [ ] Last-Super-Admin protection; OTP handover (§5.6)
- [ ] New user: invite link by default; admin-set password with confirm and "must change at first sign-in"; creator limits; show-password; forgot password by `password_set_by` (§5.2)
- [ ] "Sign in another way" OTP list (§5.4)
- [ ] Sessions table; Super Admin sees and signs out any device; organisation auto sign-out (§5.5)
- [ ] Two-factor per role and per user, email code and authenticator app, remember this computer, Super Admin reset and backup codes (§5.7) *(added 6.1)*
- [ ] Permission catalogue in code; default roles seeded (§6.1, §6.2)
- [ ] Shared permission grid: two-step New Role, Duplicate, Auto-View, tri-state Full access, "More permissions" sub-permissions, per-group Select All, Reports section, "New" badges (§6.3)
- [ ] Per-location module exclusions; no-escalation check (§6.4, §6.5)
- [ ] RLS in every table's creation migration; `(select …)` wrapping; CI audit (§6.7, §13.2)
- [ ] Settings menu: Master Settings, Rule Settings, Audit Trail, with §8 names, order and permission keys (§8) *(changed 6.0)*
- [ ] Top bar: refresh button, clock, location selector, bell, profile; Sign Out visible on home (§9)
- [ ] Update banner mounted in root layout and verified across two deploys (§9.6)
- [ ] Shared phone component (locked prefix) + E.164 CHECK on every phone column (§12.4)
- [ ] Shared address component (§12.5)
- [ ] Referenced masters offer "Mark inactive", never delete (§12.2)
- [ ] Append-only audit trail with organisation and per-user views (§10)
- [ ] Notification event catalogue in code; per-channel switches; per-event templates; By event screen (§11)
- [ ] Money stored with currency; no cross-currency sums (§12.3)
- [ ] Every screen tested at 360 / 768 / 1280 px (§9.7)
- [ ] Database functions: execute revoked by default, anon allow-list, exposure test in CI (§1.8) *(added 5.1)*
- [ ] Coded errors and one message map (§1.9) *(added 5.1)*
- [ ] Label helper for every tenant-facing noun; CI words check (§3.7) *(added 5.1)*
- [ ] Catalogue SQL generated from code, applied every deploy, drift test (§6.1, §14) *(added 5.1)*
- [ ] Email provider, sending domain, SPF / DKIM / DMARC before the first invite (§11.6) *(added 5.1)*
- [ ] CI: lint, types, unit, database and end-to-end tests, secret scan, as required checks on the main branch (§18) *(added 5.1)*
- [ ] Migrations applied only by the CI workflow; backups and point-in-time recovery on (§19) *(added 5.1)*
- [ ] `docs/decision-log.md` and the product spec in `docs/spec/` (§20) *(added 5.1)*
- [ ] Go-live checklist started on day one (§21) *(added 5.1)*
- [ ] `cacheComponents` and `partialPrefetching` on; a `loading.tsx` per route group (§13.3 A16, A17) *(added 6.0)*
- [ ] One-query access check; RLS helpers in plpgsql; one permissive policy per table and action (§13.3 A1, A2, A5) *(added 6.0)*
- [ ] At most one every-minute scheduled job (§13.3 A23) *(added 6.0)*
- [ ] CI speed gate and realistic seed data (§13.3 A29 to A31) *(added 6.0)*

---

## §18. Testing and CI *(added 5.1)*

### §18.1 What is tested

- **Unit tests** for pure logic (calculations, formatting, permission closures, label resolution), with fixed inputs and expected outputs.
- **Database tests** run against a local database built from the same migrations, for every tenant table and write function:
  - a user of tenant A can neither read nor change tenant B's rows (tenant isolation);
  - a user without the permission is refused, and a user with it succeeds (§6.6);
  - restrictions per location work (§6.4) and no one can grant more than they hold (§6.5);
  - append-only tables refuse UPDATE and DELETE (§10.1);
  - a repeated idempotency key writes nothing twice (§1.3).
- **End-to-end tests** (e.g. Playwright): one spec per main user flow, plus one that opens every navigation entry for each default role and fails on any error page or "not allowed" page the menu offered (§9.1).
- Code-and-database rules that must match (e.g. a list of allowed pages in both) get a test that reads both and compares them.

### §18.2 CI

- Every pull request runs: lint, type check, unit tests, the guards in this standard (words check §3.7, RLS audit §13.2, function exposure §1.8, generated-catalogue drift §6.1, speed gate §13.3 A29 and A30 *(added 6.0)*), database tests, end-to-end tests, a build, and a secret scan.
- These are **required status checks** on the main branch, with branch protection: changes reach main only through a pull request, and no one bypasses the checks.
- Tests that depend on the clock use a fixed or controlled time, so they pass at any hour and in any timezone.

### §18.3 Green means green [NN]

- Never skip, disable, quarantine or weaken a test to get a build to pass, and never merge with a failing required check. Fix the code, or fix a test that is genuinely wrong and say why in the PR.
- When fixing a failure, re-run only what failed; run the full suite again before merging.

---

## §19. Environments, migrations and deploys *(added 5.1)*

### §19.1 Environments

- Name every environment and what it is for in `docs/environments.md` (local, preview, staging if any, production), with the database and hosting project each one uses. Never write secrets there.
- Preview deployments use test credentials only and never send messages to real people.
- Use one hosting project per repository. An old hosting project still linked to the same repository builds every push twice, doubles usage and can hit plan limits; unlink it.

### §19.2 Migrations

- Database changes reach any shared database (staging, production) **only through the CI deploy workflow** on merge to main, never by hand in a dashboard SQL editor. The workflow applies new migrations, then the generated catalogues (§6.1).
- One concern per migration. A migration that creates a tenant table also creates its RLS policies and indexes (§6.7, §13.2).
- To change a function, create a new migration with `create or replace`; never edit an applied migration.
- If an emergency hand change is unavoidable, it follows the approval rule in `CLAUDE.md`, is recorded in the decision log (§20), and the same change is added as a migration in the next pull request.

### §19.3 Backups and recovery

- Point-in-time recovery is on for the production database from the first real tenant.
- Before go-live, and at least yearly after, run a **restore drill**: restore a backup into a separate project, check row counts and a sample of records, and write down how long it took.
- Keep a runbook (`docs/runbook.md`): how to roll back a deploy, restore the database, rotate a secret, and reach the people who hold each account.

---

## §20. Decisions and documentation *(added 5.1)*

- Copy the product specification into the repository (e.g. `docs/spec/`) at the start, unchanged. If the spec must change, change it in the same pull request as the code.
- Keep `docs/decision-log.md`: one row per decision the specification did not settle, with number, date, decision, who decided, why, and what was rejected. Cite the row number in the PR and in code comments where the decision lives.
- Keep `docs/progress.md`: what works, how to try it, and what the owner must provide next (accounts, keys, domains, legal sign-off), with the phase or date that needs each.
- Pull requests are small (one slice of work each) and describe what and why in plain words. Cite the rules of this standard that drove a decision (§ numbers).

---

## §21. Go-live checklist *(added 5.1)*

Before the first real tenant uses the product. Going live follows the approval rule in `CLAUDE.md`.

- [ ] Every temporary security exception (§1.10) reverted and the revert verified
- [ ] Production database: region matches the app (§13.1), point-in-time recovery on, restore drill done (§19.3)
- [ ] No demo or test data in production (§14)
- [ ] Email: provider, sending domain, SPF / DKIM / DMARC, every auth email tested to an external inbox (§11.6)
- [ ] Auth provider hardening: public sign-up off (§2.5), leaked-password protection on where the provider offers it, OTP and session settings match §5
- [ ] Error monitoring connected with personal data scrubbed and replay off (§1.5)
- [ ] Required status checks and branch protection on the main branch (§18.2)
- [ ] Secrets rotated if any were ever shared outside the hosting platform (§1.2); signing keys for any app store build held outside the repository
- [ ] Legal review of consent wording, privacy notice and retention periods (§1.1, §12.6)
- [ ] Product Admin account(s) created in their own table (§0.2)
- [ ] Every main page meets the §13.3 Definition of fast on staging with realistic data, or each miss is accepted in writing with a fix date *(added 6.0)*
- [ ] The yes the approval rule in `CLAUDE.md` asks for
