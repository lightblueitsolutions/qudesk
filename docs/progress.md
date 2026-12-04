# Progress

## What only the owner can provide

These need the owner's accounts, money or legal sign-off. Everything else is built around them with test doubles, so no phase waits on them.

| Item | Needed by | Status |
| --- | --- | --- |
| GitHub repository, Vercel project, Supabase project in Mumbai | Phase 0 | Done (one Supabase project, see D-0001) |
| Production Supabase project in Mumbai, with compute above Micro so point-in-time recovery can be turned on | Before the first paying tenant | Open |
| Vercel Pro plan (Hobby is for non-commercial use) | Before the first paying tenant | Open |
| Domain, plus a transactional email account (Resend by default) with a verified sending domain | Phase 1 for real staff email; stubbed until then (D-0016) | Open |
| Cloudflare Turnstile keys | Phase 8 (test keys until then) | Open |
| Choice confirmation of the SMS provider for the first paying tenant; that tenant's DLT and Meta verification | Phase 8 (test connection only); real keys come from each tenant | Open |
| A native Malayalam speaker to approve 20 voice clips | Phase 7 | Open |
| Android signing key for the TV APK (kept out of the repository) | Phase 7 | Open |
| An 80 mm thermal printer and a counter PC for a print check | Phase 4 | Open |
| Lawyer review of the consent wording and the retention period | Before the first paying tenant | Open |
| Production go-live approval (promotion to production is a manual, approved workflow) | After phase 10 | Open |
| Email for the owner's platform admin (tier 0) account, needed to onboard the demo organisation | Now (D-0026) | Asked 2026-12-05 |
| A Supabase access token that also has `auth_config_write` (replaces the `SUPABASE_ACCESS_TOKEN` repository secret) so `configure-auth.yml` can set the 6-digit sign-in code email | Now | Asked 2026-12-05 |
| Required status checks on `main`: "Lint, types, unit tests, guards, build", "Secret scan", "Database tests" | Before the first paying tenant | Open |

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

**Waiting on the owner:** the platform admin email (to onboard the demo organisation) and the Supabase token scope (for the sign-in code email). Supabase's built-in email only reaches team members, about 2 per hour, until a sending domain exists.

## Phase 2: Branch setup

**Plan**

| Slice | Delivers | Acceptance check |
| --- | --- | --- |
| Structure (PR #10) | Halls with a default hall, counters of the four staffed types, one queue per service counter, providers, staff counter and hall assignments, versioned pipelines, displays and pairing, booking links, tags | A one-hall branch never has to open the halls page; editing stages creates version 2 and version 1 keeps its names |
| Shifts (PR #10) | By hand, Copy last week, spreadsheet upload, weekly patterns generating 12 weeks ahead nightly, closed dates | An upload with one bad row saves nothing and lists that row; no overlapping shifts per counter or provider |
| Screens | Settings sections for halls, counters, pipelines, providers, shifts (week grid, upload, patterns, closed dates), displays (pair, unpair), booking links, tags; staff counter and hall assignment; the counter picker after sign-in; the counter workspace page; `/tv` pairing page | Each record saves through its own function and appears in the audit log |

All four phase 2 checks are database tests (`supabase/tests/branch-structure.test.ts`, `supabase/tests/shifts.test.ts`). Browser tests of these screens run once the demo organisation exists on the project. Decisions D-0027 to D-0033.
