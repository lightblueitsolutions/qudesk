# Environments

| Environment | Web | Database | Data |
| --- | --- | --- | --- |
| Local | `npm run dev` | Supabase local stack (`supabase start`) | Synthetic seed only |
| Preview (every pull request) | Vercel preview deployment, region `bom1` | Supabase project `qudesk` (Mumbai), D-0001 | Synthetic only |
| Production | Vercel production from `main`, region `bom1` | A separate production Supabase project in Mumbai (owner to create before the first paying tenant) | Real tenants |

Previews never touch the production database.

## Variables

Every variable is listed in `.env.example` with an empty value. Values live only in Vercel environment variables and GitHub environment secrets, never in the repository.

| Variable | Where | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Vercel (all environments) | Public |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Vercel (all environments) | Public; row-level security is the boundary |
| `SUPABASE_SECRET_KEY` | Vercel (server only) | Background jobs and the outbox sender only; never in a user request path |
| `CRON_SECRET` | Vercel | Protects cron routes |
| `MESSAGING_KEY_ENCRYPTION_KEY` | Vercel | Encrypts tenant messaging keys at rest |
| `QD_AUTH_EMAIL_READY` | Vercel | `1` once Resend sends for qudesk.in (D-0200, D-0211) |
| `RESEND_API_KEY`, `EMAIL_FROM` | Vercel (production, preview; key sensitive) | The app's own Resend key and sender, used by `lib/email/send.ts` for every staff email (D-0243) |
| `SEND_EMAIL_HOOK_SECRET` | Vercel (production, preview; sensitive) | The Supabase Send Email hook secret (`v1,whsec_...`), checked by `/api/auth/send-email` (D-0243) |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Vercel | Test keys until phase 8 |
| `NEXT_PUBLIC_APP_URL` | Vercel | Base URL for links that leave the app |
| `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `SUPABASE_PROJECT_REF` | GitHub secrets | The migration workflow |

## Migrations

Plain SQL in `supabase/migrations`, applied in file order, each in its own transaction. They are applied to the project database on merge to `main` by the `Migrate` workflow, which stops at the first failure. That database is the live one, so a merge to `main` needs the owner's yes first: see the approval rule in `CLAUDE.md`. Release branches (`release/m1` and so on) apply nothing and build no test link (D-0249).
