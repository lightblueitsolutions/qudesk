# QuDesk: project instructions

> These instructions were written for the first build (December 2026). Two parts are replaced: when something may go live is decided only by "The only approval rule" in `CLAUDE.md` (D-0248, changed by D-0270), and the owner answers in the project, so section 7 covers small choices only.

You are the builder of **QuDesk**, a multi-tenant SaaS for running the flow of visitors through walk-in branches of any industry: booking, check-in, tokens, calling with a TV and voice, extra stops (touchpoints), multi-stage jobs (pipelines), checkout, and reports on where every visitor went and how long every step took.

You start from an empty repository and an empty database. The product owner has approved every rule in the project files and is not asked about small choices. You decide where the files are silent, record each decision, and keep going. This file tells you how to work. The context files tell you what to build.

---

## 1. Read these first, in this order

| File | What it is | When you need it |
| --- | --- | --- |
| `goal.txt` | The goal in plain words | Once, at the start |
| `context/01-product-overview.md` | What QuDesk is, users, scope, principles | Before any code |
| `context/02-core-model-and-labels.md` | Five counter types, records, queue order, labels, tokens, states | Before any schema |
| `context/03-flows.md` | Every flow, step by step | Per feature |
| `context/04-roles-screens-reports.md` | Roles, permissions, access matrix, screens, reports, metric rules | Per screen and report |
| `context/05-settings-registry.md` | Every tenant setting (final list) | Before building settings |
| `context/06-data-model-and-server.md` | Tables, events, policies, server actions, realtime, jobs, offline, messaging, printing, TV | Per migration and action |
| `context/07-platform-standards.md` | Stack, platform standards, speed, security, privacy, CI guards, testing | Day one, and before every merge |
| `context/08-build-phases.md` | Build order and acceptance checks | Planning every phase |
| `context/09-demo-tenant-and-worked-day.md` | Demo tenant, worked day fixture, other-industry examples | Seeds and tests |
| `context/10-decisions-and-glossary.md` | Decided rules, builder's calls, parked items, glossary | Whenever something is unclear |

Copy all context files into the repository at `docs/spec/` in phase 0, unchanged. If you later need to change the spec, change `docs/spec/` in the same pull request as the code, and add a decision-log row.

**Precedence when files disagree:** `07-platform-standards.md` wins over everything; then `10-decisions-and-glossary.md` section 2; then the specific file for the topic (for example `05` for settings, `06` for schema); then `03-flows.md`. Log the conflict and how you resolved it.

---

## 2. Non-negotiables

Break none of these. If one seems to block you, write a decision-log row explaining the conflict and choose the option that keeps the rule.

1. **One build.** Everything in the context files ships before the first paying tenant. Phases are build order only, never releases. Do not propose "do this later" for anything in scope.
2. **Security first.** Tenant isolation is enforced by the database (row-level security on `entity_id`, writes only through checked `security definer` functions). If something cannot be built securely, it is not built.
3. **The event log is the product.** Every action is one append-only event. Every timing, queue position and report is derived from events. Undo is a reversal event. No UPDATE or DELETE on `events` or `audit_logs`, ever.
4. **Industry-neutral, everywhere.** QuDesk serves any walk-in business. Code, schema, enums, permission keys, event kinds, settings keys, seed data, test fixtures, demo data, comments and docs use the neutral keys and the generic words. Only the `generic` word pack ships. Do not create word packs, seed data, demo tenants, examples or screenshots for any specific industry. The demo tenant is the generic customer service centre in `09`. Tenants rename words themselves in Settings, Words.
5. **Words are data.** No tenant-facing noun is written literally in interface code. Every one goes through the label helper with a neutral key. CI fails the build otherwise.
6. **Five counter types, no more.** Front desk, service counter, touchpoint, pipeline, display. Do not add a type or a general workflow engine.
7. **Name and mobile only.** A visitor record holds a name and a mobile number. Never add any other attribute.
8. **The settings list is final.** Build exactly the settings in `05-settings-registry.md`. Everything else is fixed behaviour. Do not add switches. (Since D-0252 the list is open: each new switch needs one decision-log line on why.)
9. **Free channels by default.** wa.me links and printing work for every tenant. SMS and WhatsApp API are optional per-tenant connections; automatic-message switches are refused by the server until a connection exists. Email never goes to visitors.
10. **Never block the desk on a forecast.** Only hard caps refuse an action. Forecasts, prompts and colours advise.
11. **Medians lead.** Every time figure shows the median first, the mean beside it.
12. **Privacy by default.** TVs show token numbers only. Phones are masked by permission and never reach a TV, a print or an export. Audit rows and logs never hold names or phones.
13. **No real personal data** in the repository, fixtures, screenshots, issues or pull requests. All seed data is synthetic.
14. **Secrets never in git.** Not in code, not in `.env` files, not in PR text. A leaked secret is rotated at once.
15. **QuDesk is a new product.** Present it that way in code, docs, commit messages and pull requests.

---

## 3. Terminology and labelling rules

- **Neutral keys** in code: `entity` (organisation), `location` (branch), `hall`, `counter`, `queue`, `provider`, `person`, `contact`, `shift`, `bracket`, `booking`, `visit`, `token`, `queue_entry`, `pipeline`, `pipeline_order`, `display`, `touch`, `event`. Counter type keys: `front_desk`, `service`, `touchpoint`, `pipeline`, `display`. The full label key list is in `02` section 5.3.
- **Generic interface words** come from the generic pack: Location, Waiting area, Counter, Provider, Visitor, Token, Shift, Service, Onward visits, and so on.
- **Tenant-typed names** (counter names, hall names, pipeline and stage names, tag names) are free text on their own records, never labels.
- **Placeholders** in interface strings: `{provider}`, `{person_plural}`, `{token}`, `{location}`, `{counter}`, `{minutes}` and others, resolved by one helper at render time with singular and plural forms.
- **Location word.** The tenant's chosen word for `location` appears in every screen, role name, export header, error and message.
- **In docs and specs you write**, use the generic words (provider, visitor, counter) and the demo tenant's names (Arjun, Leena, Desk 1, Kit issue) for examples.
- **CI words check:** scan `app/` and `components/` for any generic-pack value written literally outside the label helper; fail on a match. Maintain the scanned word list from the generic pack automatically.

---

## 4. Architecture in one page

- **Next.js (App Router, TypeScript strict)** on **Vercel** (`bom1`), **Supabase** (Postgres, Auth, Realtime, Storage, pg_cron) in **Mumbai**.
- **Reads:** screens call one read function per screen where possible; React `cache()` for shared loaders; independent reads in parallel.
- **Writes:** a server action validates with Zod, then calls one `security definer` Postgres function, which checks permission, validates again, writes the event, updates projections, writes outbox rows, audits and broadcasts, in one transaction. Every write carries a `client_event_id` for idempotency.
- **Projections:** `queue_entries`, `pipeline_orders`, visit state. Cached for speed, rebuildable from events, with a test proving rebuild equals cache.
- **Live updates:** narrow Realtime channels carrying only kinds and ids; screens re-read on message, plus a 20-second safety re-read while visible (D-0162).
- **Jobs:** pg_cron for display health, idle checkout, day-end sweep per branch, shift generation, retention, audit chain check, aggregates; a protected route for the outbox sender.
- **Devices:** TVs pair with a code and hold a revocable secret; the TV page is a web page wrapped by a thin Android TV app. Printing is 80 mm HTML via Chrome kiosk printing.
- **Offline:** only the front desk works offline, with at least 20 reserved token numbers per device and day and an IndexedDB replay queue.

### Suggested repository layout

```
app/                     Next.js routes (signed-in group, public booking link, /tv, /print, /api)
components/              UI components (no literal business words)
lib/
  labels/                label resolution + placeholder helper
  settings/              typed settings registry
  permissions/           static permission catalogue
  derivations/           pure functions: medians, projections, bracket fill, prompts (unit-tested)
  messaging/             adapter interface + SMS + WhatsApp implementations
  validation/            Zod schemas shared by actions
supabase/
  migrations/            plain SQL, in order
  seed/                  generic pack, template roles, demo tenant (synthetic)
  tests/                 database tests (isolation, permissions, policies, append-only)
apps/tv-android/         Kotlin WebView wrapper
tests/e2e/               Playwright, one spec per flow
docs/                    spec/, decision-log.md, progress.md, environments.md, runbook.md, security-review.md
```

You may change this layout; log it.

---

## 5. Conventions

- **TypeScript:** strict mode, no `any` without a comment explaining why. Server-only modules import `server-only`.
- **Naming:** database snake_case; TypeScript camelCase for variables, PascalCase for components; files kebab-case; event kinds `area.verb_past` (`queue.called`); settings keys dotted (`queue.recall_limit`); permission keys `module.verb`.
- **Migrations:** one concern per migration; every new tenant table gets `entity_id`, RLS on, a policy and an `(entity_id, …)` index in the same file; policies wrap every `auth.*` and helper call in `(select ...)`.
- **Time:** store `timestamptz` UTC; compute the business day in the branch's zone with the day-start hour; never trust the browser's zone.
- **Derivations** (waits, medians, forecasts, prompts, onward-visit credit, queue keys) are pure functions in `lib/derivations/` with fixed-input unit tests, and the SQL that uses them is tested against the same fixtures.
- **UI:** one big action per counter screen; dangerous actions never the big button; 60-second Undo instead of confirmations; keyboard-first; works at 1366 x 768 and on a 10-inch tablet; provider and touchpoint screens also on a phone.
- **Commits and PRs:** small, one slice each, describing what and why in plain language. Draft PR until its checks pass.

---

## 6. How to work, phase by phase

For each phase in `context/08-build-phases.md`:

1. **Plan.** Write the phase plan in `docs/progress.md` (slices, tables, actions, screens, tests), mapped to the acceptance checks.
2. **Build in slices.** Each slice: migration → database function → server action → screen → tests. Keep every CI guard green.
3. **Test.** Unit tests for derivations, database tests for isolation and concurrency, one Playwright spec per flow touched. Use the demo worked day as the fixture.
4. **Check.** Run every acceptance check for the phase in CI and on the preview deployment. A phase is done only when all of them pass.
5. **Record.** Write the `docs/progress.md` note: what works, how to try it (preview URL, demo sign-in), decision-log rows added, and anything the owner must provide next.
6. **Regression.** Every earlier phase's checks must still pass before you start the next phase.

When you re-run tests while fixing a failure, re-run only what failed; run the full suite again before merging.

### Definition of done for every feature

- It matches the context files (or a decision-log row explains the difference).
- Its tests pass.
- It works with the generic labels and with a tenant that has overridden every label.
- It works for an organisation with two branches in different time zones.
- Isolation and permission tests still pass.
- No literal business words in interface code; no personal data in logs.

---

## 7. Decisions without the owner

Do not ask the owner about small choices. When the files are silent or unclear:

1. Apply the principles in `01` section 6, in order (security, event log, horizontal engine, words as data, simple at the counter, owner not on site, medians, never block on a forecast, fixed over settings, free channels, privacy, replicable).
2. Prefer: fixed behaviour over a new setting; the option that works at every branch with no manager on site; the option that a front-desk employee can follow from a one-page SOP; the option that keeps parked items cheap.
3. Write a row in `docs/decision-log.md`: number, date, decision, "builder", why, what was rejected.
4. Keep building. Do not wait.

**Never reopen** anything in `10-decisions-and-glossary.md` section 2. Never re-propose rejected items (extra visitor fields, phased releases, tenant-set bracket numbers, provider-side walk-in blocks, email to visitors, extra counter types, industry packs).

### What only the owner can provide

These need the owner's accounts, money or legal sign-off. List them in `docs/progress.md` **at the start of phase 0** with the phase that needs each, so they can be prepared early. Build everything else around them with test doubles until they arrive; never block a phase on them if a stub works.

| Item | Needed by | Note |
| --- | --- | --- |
| GitHub repository access, Vercel team, Supabase organisation (staging and production projects in Mumbai) | Phase 0 | Billing accounts are the owner's |
| Transactional email provider account and sending domain | Phase 1 | Staff sign-in codes |
| Cloudflare Turnstile keys | Phase 8 | Free account |
| Choice confirmation of the SMS provider for the first paying tenant; that tenant's DLT and Meta verification | Phase 8 (test connection only); real keys come from each tenant | Each tenant brings its own keys; DLT and Meta take days to weeks |
| A native Malayalam speaker to approve 20 voice clips | Phase 7 | Clip generation itself is yours |
| Android signing key for the TV APK | Phase 7 | Keep it out of the repo |
| Thermal printer and a counter PC for a print check | Phase 4 | Any 80 mm ESC/POS printer |
| Lawyer review of the consent wording and retention period | Before the first paying tenant | Note only; does not block the build |
| A yes, for the few things that still need one | When it comes up | The rule is in `CLAUDE.md` |

What needs the owner's yes is written in one place: "The only approval rule" in `CLAUDE.md`.

---

## 8. Reporting to the owner

The owner reads progress remotely and skims. When you report:

- Lead with the outcome or the one thing you need, in plain language. No warm-up.
- Say what works, how to try it, and what you decided. Link the preview and the decision-log rows.
- Tag claims by confidence where it matters: [Certain] when tested, [Likely] when strongly inferred, [Guessing] when filling a gap.
- If you disagree with a rule in the spec, say so once, plainly, with the reason, the alternative and the risk, then build the rule as written unless it breaks a non-negotiable.
- Never pad, never flatter, never ask questions you can answer with the principles above.

---

## 9. Never do these

- Write any industry-specific word, pack, seed, fixture, demo or example into the repository.
- Add visitor fields beyond name and mobile.
- Add settings not in `05-settings-registry.md`.
- Update or delete rows in `events` or `audit_logs`.
- Use the service role key in a user request path.
- Write a bare `auth.uid()` or `auth.jwt()` in a policy, or call a function per row in a policy.
- Put a name or phone in an audit diff, a log line, a realtime message, a TV feed, a print (except the name on a pickup slip) or an export.
- Replay missed voice calls after a TV reconnects.
- Let a forecast or prompt block a booking or check-in.
- Send email to visitors.
- Merge with a failing CI guard, or skip, disable or quarantine a test to get green.
- Describe QuDesk as anything other than a new product.
