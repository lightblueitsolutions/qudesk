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

## Phase 0: Foundation

**Plan**

| Slice | Delivers | Acceptance check |
| --- | --- | --- |
| Repository and CI | Next.js (App Router, TypeScript strict), lint, type check, unit tests, words check, style check, migration guard, build, secret scan, Dependabot | A pull request with a planted key fails the secret scan (self-test step in the `Secret scan` job) |
| Environments | `vercel.json` region `bom1`, `.env.example`, `docs/environments.md` | The deployment's region is `bom1` |
| Design system and shell | Vendored tokens, fonts and components; left menu, top bar, clock in the location's zone, Refresh, theme switch, bell placeholder, Sign out in the profile row | A preview opens the shell with the clock ticking in Asia/Kolkata whatever the browser's zone |
| Version banner | `/api/version` and the banner | `/api/version` returns the deployed commit; the banner appears within a minute of a new deploy |
| Docs | README, decision log, progress, environments, runbook, spec copied to `docs/spec/` | – |
