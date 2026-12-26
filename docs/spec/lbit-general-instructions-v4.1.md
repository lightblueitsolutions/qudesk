# SaaS General Operating Standard — v4.1

> **Replaced. Kept as a record only.** QuDesk follows standard v8.1, which the owner keeps in the project's private files (D-0251). When something may go live is decided only by the approval rule in `CLAUDE.md` (D-0248); the approval lines of this old copy now point there.

Version 4.1 · 2026-12-10 · Supersedes v4.0 · Default stack: Next.js (App Router) + Supabase (Postgres) + Vercel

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

---

## §2. Organisation (tenant)

### §2.1 Organisation ID [NN]

- Every organisation has a **10-digit, digits-only Organisation ID**, generated by the product at onboarding. Never user-chosen.
- **Random, never sequential, never auto-incremented.** Range `1000000000`–`9999999999` (never starts with 0). Use a cryptographically secure generator (`crypto.randomInt` in Node.js, `gen_random_bytes` in Postgres), never `Math.random()`. On a unique-constraint collision, generate again.
- Immutable for the life of the organisation.
- It is an identifier, not a quantity: store as text.
  ```sql
  org_id text NOT NULL UNIQUE CHECK (org_id ~ '^[1-9][0-9]{9}$')
  ```
- It is the human handle for support and billing. Show it in Settings → Organisation, with a copy button.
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
| Logo | Optional image |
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

Chosen by the Super Admin at setup (§2.5), editable later in Settings → Organisation.

| Setting | Stored as | Example |
| --- | --- | --- |
| Country | ISO 3166-1 alpha-2 (`IN`) | India |
| State / region | ISO 3166-2 code where the country has a list, else text | Kerala |
| Phone country code | `+<digits>`, pre-selected from country | `+91` |
| Timezone | IANA name, pre-selected from country | `Asia/Kolkata` |
| Time format | `12h` / `24h` | 12h |
| Date format | from a fixed list | DD/MM/YYYY |
| Number / currency format | from country | `1,00,000.00` |

- Country drives the pre-selection of the others; every pre-selected value stays editable.
- No organisation exists without a country, phone country code, timezone, time format and date format (`NOT NULL`).

### §2.5 First-login setup wizard

- **No public self sign-up.** Tenants are created only through the Product Admin's onboarding flow. Public sign-up is switched off in the auth provider, including in local development and CI configuration, so no one can create an account or a tenant from outside.
- Onboarding creates, in **one database transaction**: organisation → Super Admin user → first location → subscription. A tenant can never exist without a Super Admin.
- The Super Admin's first access is OTP-verified (§5.4).
- On first login the Super Admin completes a setup wizard before reaching any module: organisation name, address, country, state, phone country code, timezone, time and date formats, location label, location-head label, support contact, first location's details. Required fields cannot be skipped; everything stays editable later.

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
| Address | §12.5 |
| **Contact number** | Required. Phone rules §12.4. |
| **Contact email** | Required. Validated email. |
| **Location head** | A user from User Master. SHOULD be set; may be left empty at creation if the person has no account yet. The label is tenant-selectable (§3.2 pattern): Location Head (default), Branch Head, Branch Manager, Store Manager, Site Lead, or custom. |
| "Uses a different format" | §3.4 |

### §3.4 "This location uses a different format"

- The location create / edit form has a toggle: **"This location uses a different format"**. Off by default.
- When on, the form reveals override fields, each pre-filled with the organisation value: country, state, phone country code, timezone, time format, date format, number / currency format, clock display options (§9.4).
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

### §3.6 Location ID format

Each location has a short human-readable Location ID (shown in the location selector and on documents). The Super Admin picks the format:

| Format | Example | Rule |
| --- | --- | --- |
| Numeric | `001` | Digits only, zero-padded to 2–6 digits |
| Alphabetic | `MLP` | A–Z, 2–8 characters, stored in capitals |
| Alphanumeric | `MLP01` | A–Z and 0–9, 2–10 characters, stored in capitals |

- The format locks once the first location is created; changing it later is a Super Admin migration action with confirmation.
- Unique within the organisation (not product-wide). Manual entry or auto-generation within the chosen format.

---

## §4. Product and infrastructure

### §4.1 Stack [DEFAULT]

- Next.js App Router, TypeScript, Supabase (Postgres, Auth, Realtime, Storage), Vercel hosting, transactional email via a provider configured in environment variables.
- One repository per product. Database changes only through versioned migrations in the repository.

### §4.3 Code organisation

- **One folder per module (domain).** Everything a module needs lives together, e.g. `src/lib/<module>/` or `src/modules/<module>/`.
- **Reads and writes in separate files** inside each module: read loaders (e.g. `data.ts`) and server actions (e.g. `actions.ts`). A file never mixes the two.
- **Route groups by audience:** signed-in app, public token links, Product Admin, sign-in. For example `app/(app)`, `app/(public)`, `app/platform`, `app/(auth)`.

### §4.2 Replicability

- Every feature is built for many tenants from day one. No single-tenant shortcuts.
- Every module is understandable and extendable by a future developer without asking the original builder. No clever logic that works only because one person knows how it is wired.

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
- **SMS and WhatsApp OTP** are available when the corresponding gateway is configured and the user has a verified number. When several channels are available, the user chooses. If the chosen channel is unavailable, fall back to email and say so.
- OTP is mandatory for: the Super Admin's first access, password recovery, Super Admin handover (§5.6), enabling mobile login, and any other step-up the product defines.
- OTP rules: 6 digits from `crypto.randomInt`; stored only as a SHA-256 hash with `expires_at`, `used_at`, `channel`; valid 10 minutes; single use; 3 wrong tries invalidate it; rate limit §1.4.
- Message subject: "<Product name> — your sign-in code: 123456". Never use the word "password" in OTP messages. (The product name here is the running product's own name, filled from configuration.)

### §5.5 Sessions

- Supabase session in a secure, HttpOnly, SameSite cookie, set server-side.
- Lifetime 7 days, refreshed on activity. Idle timeout 8 hours.
- Sign-out is a server action: clear the cookie and sign out server-side, then redirect to the login page. No confirmation dialog.

### §5.6 Super Admin rules [NN]

- A tenant always has at least one active Super Admin. The last one cannot be suspended, deactivated, demoted or deleted; the server blocks it with a clear message.
- A Super Admin may grant Super Admin to another user of the same tenant, or transfer it:
  1. Current Super Admin starts the action and confirms with a fresh OTP.
  2. The receiving user confirms with their own OTP.
  3. On transfer, the previous Super Admin is moved to a role chosen in step 1 (never left role-less).
  4. Audit-logged; every Super Admin of the tenant is notified.
- The Product Admin can perform a handover only on a verified support request; it is audit-logged and visible to the tenant's Super Admins.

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

### §6.2 Default roles

- Every product MUST ship a small set of sensible default roles, created for each new tenant at onboarding (for example: Manager, Staff, View Only — the product spec chooses the names and permissions).
- Default role names MUST be industry-neutral unless the product spec is explicitly for one industry (§16).
- Tenants can edit, clone, rename and deactivate default roles, and create their own, in Role Master. Super Admin is not in this list and cannot be edited.

### §6.3 Role Master permission grid

The role editor is a grid. Build its behaviour exactly as follows. The same screen and component are used to **create, edit, clone and view (read-only)** a role.

**Screen flow (New Role)**
- Two steps with a step indicator at the top: **1. Details** (role name, required and unique within the organisation; description, optional), then **2. Access** (the grid below).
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
| `default_landing_page` | Per user. Chosen from modules the user can view. Default: Home. If the user later loses access to it, fall back to Home. The product MAY let users change their own. |
| `avatar_url` | Optional |
| `force_password_reset` | Default `false` |
| `status` | §7.1 |

---

## §8. Settings information architecture

The same structure in every product unless the product spec says otherwise. Lists that other records refer to are called **"<Thing> Master"**.

```
Settings
├── Organisation        profile, Organisation ID, support contact, regional defaults,
│                       terminology (location label, location-head label), clock & date
├── Subscription        plan, usage, invoices, payment method
├── Audit Trail         organisation-wide trail (§10)
└── Master Settings
    ├── Role Master     roles and the permission grid (§6.3)
    ├── User Master     users, locations, module restrictions, activity (§6.4, §7, §10.3)
    ├── Location Master locations and per-location formats (§3)
    └── <Other> Master  product-specific lists (e.g. Tax Master, Category Master)
```

- Product-specific settings that are not lists (integrations, notification channels) go in their own top-level group after Master Settings.
- Every settings page is permission-gated (`settings.<page>.view` / `.manage`).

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

### §9.8 Feel instant

- `loading.tsx` in the signed-in route group so the frame and placeholders appear on click.
- Navigate with `<Link>` so routes prefetch.

---

## §10. Audit trail

### §10.1 Scope

- Log every create, update, delete, login, logout, failed login, export, password reset, role or permission change, location restriction change, settings change, Super Admin handover, and Product Admin access to a tenant.
- Logs are **append-only** [NN]: no UPDATE or DELETE ever runs on the table (enforce with RLS / revoked privileges).

### §10.2 Schema (minimum)

`id`, `entity_id`, `location_id` (nullable), `actor_user_id`, `actor_display_name` (snapshot), `action`, `resource_type`, `resource_id`, `diff` (JSONB `{before, after}`), `ip_address`, `user_agent`, `created_at timestamptz default now()`. Index `(entity_id, created_at desc)` and `(entity_id, actor_user_id, created_at desc)`.

### §10.3 Who sees what

- **Organisation-wide trail:** Settings → Audit Trail. Super Admin always; other roles only with `audit.view`. Filters: date range, user, location, module, action. Export permission-gated.
- **Per-user trail:** User Master → user → Activity tab, showing everything that user did and everything done to their account. Same permission.
- **Own activity:** every user can see their own sign-in history (time, device, IP) in their profile.
- **Product Admin:** all tenants. Product Admin access to a tenant appears in that tenant's trail.

---

## §11. Notifications

- Every event that affects another user goes through one dispatcher, even if its default channel is off.
- Channels: in-app (always on), email, browser push, SMS and WhatsApp (when gateways are configured).
- The dispatcher uses `Promise.allSettled`; a failed notification never fails or rolls back the user's action.
- Per-tenant on/off per channel. In-app cannot be disabled.
- Stored with `read_at`; bell shows unread count; expire after 90 days.

---

## §12. Data conventions

### §12.1 Time

- Store all timestamps as `timestamptz` (UTC). Display per §3.5.
- Every table has `created_at` and `updated_at` (trigger). Soft-deletable tables add `deleted_at`.

### §12.2 Soft delete

- `deleted_at timestamptz DEFAULT NULL`. Every list query filters `deleted_at IS NULL`. Partial indexes use the same condition.
- Hard delete only by explicit Super Admin action, audit-logged before execution.
- **Referenced master records are deactivated, not deleted.** A master record (role, location, user, list item) that any other record points to cannot be deleted. Offer **"Mark inactive"** instead, and say why ("In use on 214 records. Mark it inactive instead."). Inactive items disappear from pickers and new-record forms but stay visible on old records and in reports.

### §12.3 Money

- `numeric(12,2)` or wider; never float. Display with the resolved number / currency format.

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

### §13.3 Count the database trips

- Write down the chain of database calls for each main screen.
- Run independent queries in parallel (`Promise.all`).
- Check the session once per request (in the proxy / middleware); page code does not re-check before loading data.
- Wrap shared loaders (user context, tenant settings, regional settings, effective permissions) in React `cache()`.
- Prefer one database function returning everything a screen needs over several table reads.

### §13.4 Lists

- Every list is paginated (default 50 rows) with a `LIMIT`. No unbounded selects. No queries inside loops.

### §13.5 Measure the real app

- Check deployment region. Time real clicks on the deployed site from the users' country (DevTools → Network → document "waiting for server response"); target under 500 ms.
- Load-test with realistic data volumes; CI fails if a main screen exceeds 500 ms at p95.

---

## §14. Bulk and demo data

- Wrap scripts in `begin; … commit;` so failure changes nothing.
- Test on a local database built from the same migrations, and run twice to prove it is re-runnable.
- Generate related values (start and end) from one random draw so check constraints hold.
- Look up existing rows by natural key and create only what is missing.
- Keep scripts containing made-up personal data out of the repository.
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
- [ ] `locations`: contact number, contact email, location head, nullable format overrides (§3)
- [ ] One `getRegionalSettings()` helper in `cache()` (§3.5)
- [ ] Location and location-head labels from tenant settings, live propagation (§3.2)
- [ ] Username CHECK + unique index + live check with rate limit (§5.1)
- [ ] Login by email / username / mobile (if enabled); email OTP always (§5.3, §5.4)
- [ ] Last-Super-Admin protection; OTP handover (§5.6)
- [ ] New user: invite link by default; admin-set password with confirm and "must change at first sign-in" (§5.2)
- [ ] Permission catalogue in code; default roles seeded (§6.1, §6.2)
- [ ] Shared permission grid: two-step New Role, Auto-View, tri-state Full access, "More permissions" sub-permissions, per-group Select All, Reports section, "New" badges (§6.3)
- [ ] Per-location module exclusions; no-escalation check (§6.4, §6.5)
- [ ] RLS in every table's creation migration; `(select …)` wrapping; CI audit (§6.7, §13.2)
- [ ] Settings IA: Organisation, Subscription, Audit Trail, Master Settings (§8)
- [ ] Top bar: refresh button, clock, location selector, bell, profile; Sign Out visible on home (§9)
- [ ] Update banner mounted in root layout and verified across two deploys (§9.6)
- [ ] Shared phone component (locked prefix) + E.164 CHECK on every phone column (§12.4)
- [ ] Shared address component (§12.5)
- [ ] Referenced masters offer "Mark inactive", never delete (§12.2)
- [ ] Append-only audit trail with organisation and per-user views (§10)
- [ ] Every screen tested at 360 / 768 / 1280 px (§9.7)
