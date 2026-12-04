# Runbook

Operational procedures. Each section is completed in the phase that builds the feature it covers.

## Backups and point-in-time recovery
To be completed in phase 10 (needs the production project on compute above Micro).

## Restore drill
Restore into a separate project, never over production. Compare organisation, user and visit counts, sign in, check the audit tail, then delete the copy. Record each drill in the decision log. Repeat every 3 months. Procedure completed in phase 10.

## Rotating keys
- Supabase secret key: create a new secret key in the Supabase dashboard, set `SUPABASE_SECRET_KEY` in Vercel, redeploy, then revoke the old key.
- Any secret that lands in git is rotated at once, then removed from history.
More keys are added as each integration is built.

## Counter PC print setup
Completed in phase 4.

## TV setup
Completed in phase 7.

## Breach response
Completed in phase 10 (who to tell, what to rotate, the 72-hour notice).
