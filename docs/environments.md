# Environments

| Environment | Web | Database | Data |
| --- | --- | --- | --- |
| Build workspace and CI | `npm run dev`, or a build started by the CI job | A database made from the migrations for that run: plain Postgres, or the local Supabase stack (`supabase start`) | Made up, thrown away after the run |
| Live | Vercel, from `main` only, region `bom1` | Supabase project `qudesk` in Mumbai | The demo organisation (made up) and organisations that use QuDesk |

**There is one hosted database, and it is the live one** (D-0001, D-0252). A separate database for clients is decided in milestone 16.

**There are no test links.** Vercel builds `main` and nothing else (`vercel.json`, D-0249). Every test that needs data runs in the build workspace or in CI, on made-up data. Vercel's Preview and Development settings hold no live key and no live address, so a test link made by hand would have no database to open.

A merge to `main` puts the website and its migrations live by itself. That is why it happens only under one rule: see "The only approval rule" in `CLAUDE.md`.

## Variables

Every variable is listed in `.env.example` with an empty value. Values live only in Vercel's **Production** settings and in GitHub's secrets, never in the repository. CI makes its own random values for each run.

| Variable | Where | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Vercel, Production | Public |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Vercel, Production | Public; row-level security is the boundary |
| `SUPABASE_SECRET_KEY` | Vercel, Production, server only | Background jobs only; never in a user request path |
| `SERVER_RPC_SECRET` | Vercel, Production, server only | Proves to the database that a call comes from the app's server. The database keeps only its SHA-256 |
| `CRON_SECRET` | Vercel, Production, server only | Protects the job routes |
| `MESSAGING_KEYS_SECRET` | Vercel, Production, server only | Encrypts each organisation's messaging keys at rest, and makes the secret addresses for replies (D-0443). A new value means: every organisation saves its keys again and gives its provider the new reply address |
| `QD_MESSAGING_TEST_PROVIDER` | CI and a local build only | `1` allows the message sender that sends nothing |
| `QD_AUTH_EMAIL_READY` | Vercel, Production | `1` once staff email works (D-0200, D-0211) |
| `RESEND_API_KEY`, `EMAIL_FROM` | Vercel, Production | The only Resend key, and the sender, for every staff email (D-0243, D-0447) |
| `CONSOLE_HOST` | CI and a local build only | The address of the Product Admin Console. Without it: `product.admin.console.qudesk.in` (D-0370) |
| `RESEND_BASE_URL` | CI only | Points the browser tests at a mailbox of their own. Never set it in Vercel |
| `ALARM_EMAIL` | Vercel, Production | Where the alarm emails go (D-0259). Without it they wait in the database |
| `SEND_EMAIL_HOOK_SECRET` | Vercel, Production, server only | The Supabase Send Email hook secret, checked by `/api/auth/send-email` (D-0243) |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Vercel, Production | The robot check on the public booking page. Without both, the page takes no bookings (D-0256) |
| `NEXT_PUBLIC_SITE_URL` | Vercel, Production | The address in links that leave the app. `NEXT_PUBLIC_APP_URL` is still read as a fallback, and CI sets it |
| `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_DSN` | Vercel, Production | Where errors are reported (D-0153, D-0241). An address, not a key |
| `SENTRY_AUTH_TOKEN` | Vercel, Production, and GitHub secrets | Uploads source maps at build time; the Sentry poll in GitHub uses its own |
| `CLAUDE_CODE_OAUTH_TOKEN` | GitHub secrets | The robot that drafts error fixes (D-0253) |
| `SUPABASE_DB_PASSWORD`, `SUPABASE_PROJECT_REF` | GitHub secrets | Applying database changes and the look at the app from outside (D-0272) |
| `SUPABASE_ACCESS_TOKEN` | GitHub secrets | The sign-in settings job. It has an end date: see `private.deadlines` |
| `BACKUP_ENCRYPTION_PASSWORD` | GitHub secrets, and the owner's password manager first | Not used now (D-0272). Locks and opens the backups. At least 24 characters. Lost means every copy is lost (D-0262) |
| `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | GitHub secrets only | Not set, not used now (D-0272). The address and the key of the private backup store in Cloudflare R2. The key reaches the one bucket `qudesk-backups` and cannot change its rules (D-0271) |
| `TV_KEYSTORE_BASE64`, `TV_KEYSTORE_PASSWORD`, `TV_KEY_ALIAS`, `TV_KEY_PASSWORD` | GitHub environment `tv-app-key`, for `main` only | Sign the TV app (D-0403). Without them no TV app is offered for download |

## Migrations

Plain SQL in `supabase/migrations`, applied in file order, each in its own transaction. The workflow "Migrate database" applies them on a merge to `main` and stops at the first failure. The website does not wait for it, so each change must also work with the website version before it (D-0272). Release branches (`release/m1` and so on) apply nothing and build nothing (D-0249).
