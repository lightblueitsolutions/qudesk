# QuDesk

QuDesk runs the flow of visitors through walk-in branches of any industry: booking, check-in, tokens, calling with a TV and voice, extra stops, multi-stage jobs, checkout, and reports on where every visitor went and how long every step took. It is multi-tenant SaaS: one platform, many organisations, each with one or more locations.

## Stack

Next.js (App Router, TypeScript strict) on Vercel in Mumbai (`bom1`), Supabase (Postgres, Auth, Realtime, Storage, pg_cron) in Mumbai.

## Where things are

| Path | What |
| --- | --- |
| `docs/spec/` | The specification (context files 01 to 10, the UX spec, the general instructions) |
| `docs/design-system/` | The QuDesk design system as supplied (tokens, components, brand assets) |
| `docs/decision-log.md` | Every decision made during the build |
| `docs/feature-ledger.md` | Every promise, its true state, its proof and the milestone that finishes it |
| `docs/progress.md` | History of the first build |
| `app/` | Routes |
| `components/` | UI components (no literal tenant nouns: words come from the label helper) |
| `lib/` | Labels, settings, permissions, derivations, validation |
| `supabase/` | Migrations, seed and database tests |
| `scripts/ci/` | CI guards: words, style, migrations |

Going live follows one rule, written in `CLAUDE.md`.

## Working locally

```bash
npm ci
npm run dev
npm test               # unit tests
npm run check:all      # words, style and migration guards
```

Start a local database with `supabase start`. Copy `.env.example` to `.env.local` and fill it from `supabase status`; make random values for the other secrets. Never put a live key there (`docs/environments.md`).

---

Built by LIGHT BLUE IT SOLUTIONS
