# Runbook

Operational procedures. Each section is completed in the phase that builds the feature it covers.

## Backups and point-in-time recovery
- The live database is the Supabase project `qudesk` in Mumbai (`docs/environments.md`). Before every release its latest backup is checked: younger than 24 hours, or the release waits (`CLAUDE.md`, "The only approval rule").
- To recover from a bad write: find the time just before it in the audit log (Settings, Audit). Restore to that time **into a new project** (Dashboard, Database, Backups, Restore to new project). Compare as in the restore drill, then repoint Vercel only with the owner's yes (approval rule, `CLAUDE.md`). Never restore over production.
- Migrations reach a database only through the "Migrate database" workflow on merge to `main`, so the schema can always be rebuilt from git.

## Restore drill
Every 3 months, and once before the first real day. Never over production.
1. Dashboard, Database, Backups: restore the latest backup (or a PITR time) into a **new** project in Mumbai.
2. On both projects run:
   `select (select count(*) from entities) orgs, (select count(*) from users) users, (select count(*) from visits) visits, (select max(created_at) from audit_logs) audit_tail;`
   The copy must match production as of the backup time.
3. Run `select * from private.audit_chain_breaks();` on the copy. It must return no rows.
4. Point a local build at the copy (its URL and publishable key in `.env.local`, never committed). Sign in as the demo super admin and open Today and one report.
5. Delete the copy project.
6. Add a decision-log row: the date, the backup time, the counts, and the result.

The result of each drill goes into the decision log.

## Rotating keys
- Supabase secret key: create a new secret key in the Supabase dashboard, set `SUPABASE_SECRET_KEY` in Vercel, redeploy, then revoke the old key.
- `SERVER_RPC_SECRET` (Vercel): make 64 random hex characters. Write its SHA-256 into `private.server_secrets` through a migration that replaces the row, and set the new value in Vercel in the same release. Calls with the old value fail from that moment. Authenticator secrets are sealed with a key derived from it (D-0198): after a rotation, reset two-factor for users with an authenticator (they set it up again at their next sign-in), or re-seal the stored secrets with a one-off script before switching.
- `CRON_SECRET` (Vercel): replace it in Vercel and redeploy. The database's own outbox kick uses its Vault token and is not affected.
- `MESSAGING_KEYS_SECRET` (Vercel): decrypt-and-re-encrypt is needed. Until a rotation tool exists, ask each tenant to re-enter their SMS or WhatsApp keys after the change.
- TV device secrets: unpair the TV in Settings, Displays (revokes at once), then pair it again.
- Supabase database password and the GitHub repo secrets (`SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`): change them in Supabase, then update the GitHub repo secrets.
- A staff member who leaves: deactivate the user (Users). Their sessions end at the next request.
- Any secret that lands in git is rotated at once, then removed from history.

## Counter PC print setup
Completed in phase 4.

## TV setup
Completed in phase 7.

## Breach response
A breach is any access to visitor or staff data by someone who should not have it: a leaked key, a cross-tenant read, a lost device that is still signed in, or an export sent to the wrong person.

1. **Contain (first hour).** Rotate whatever leaked (see above). Deactivate the users involved, unpair the TVs involved, and switch the organisation to suspended in the platform console if the leak is still running.
2. **Find the scope.** Use the audit log (who, when, which records, by id), the Vercel and Supabase logs, and `report_export_logged` rows. Write down which organisations, which data (names, mobiles, visit times) and how many people.
3. **Tell.** Within 24 hours, tell the product owner and the affected organisation's super admin, with what happened, the scope and what is done. Within **72 hours** of becoming aware, the data fiduciary (the tenant) must notify the Data Protection Board of India under the DPDP Act and Rules. QuDesk, as processor, gives the tenant everything it needs for that notice. Where the law requires it, the people affected are told in plain words what happened, what data, and what to do.
4. **Fix and record.** Fix the cause with a test that would have caught it. Add a decision-log row. Keep the incident notes for 1 year.

The owner's lawyer confirms these duties and the notice wording before the first paying tenant (the owner's list is in the private files).

## Scheduled jobs and alarms (D-0163, D-0258, D-0259)

- One every-minute database job, `qudesk-minute` (`private.job_minute()`), runs day end, display health, the outbox kick and (every fifth minute) idle checkout, each only when work is due.
- The other database jobs keep their own schedules: forecast snapshot (15 min), report facts and link codes (hourly), shifts, retention, usernames, old sign-ins, the audit trail check and the log clean-up (nightly).
- One every-minute call of the app, `/api/jobs/minute` (Vercel Cron): new sign-ins, the look at the sign-in page, and the alarm emails. An action that adds a user also asks for the sign-in at once.
- `qudesk-again` (every 5 minutes) goes on with a nightly or hourly job that ran out of time.
- A job that hangs and holds up staff: find it with `select pid, query_start, left(query, 60) from pg_stat_activity where query like 'select private.job_%';` and end it with `select pg_terminate_backend(<pid>);`. Nothing is half done afterwards; it runs again at its next turn.
- A faulty record is skipped and written down: `select * from private.job_failures order by failed_at desc limit 20;`

**An alarm email arrived.** It carries an alarm number. Look it up: `select * from private.alarms where id = <number>;`. For a skipped record, `detail` names the job, the organisation number and the record's id. Repair the cause, never the alarm: it closes by itself, except the audit trail alarm. One email can stand for many records of the same job: `select * from private.alarms where cleared_at is null order by id;` shows them all.

- To stop a scheduled job on purpose, remove it in a migration **and** its row in `private.heartbeats` (`cron:<job name>`), or it is reported as late.
- A renewed token or key: `update private.deadlines set due_on = '<new date>' where name = '<name>';`. A new one: add a row. Only its name, never the key.
- The audit trail alarm: someone changed or removed a recorded row. Keep the database as it is, compare with last night's backup, and follow "Breach response". Once it is explained, a decision-log row says so and the alarm is closed by hand: `select private.clear_alarm(kind, key) from private.alarms where id = <number>;`. The check runs at night, so a row that was added and removed between two checks leaves no trace here.

## Emergency script (D-0261)

Only after the owner's typed yes for this one organisation. Supabase dashboard, SQL editor, one line, then read the answer. Both are recorded in the audit trail.

1. **Suspend an organisation.** Everyone in it is shut out at their next click; no data is lost.
   `select private.emergency_suspend('<organisation number>', true, '<reason>');`
   To take it back, the same with `false`.
2. **Rescue an organisation with no Super Admin.** It refuses while one exists. First make sure who is asking, as in the next section, step 2. The person must already be a user there, with an email address they can open.
   `select private.emergency_rescue('<organisation number>', '<username>');`
   They sign in with "Sign in another way", an emailed code, and choose a new password.

## A Super Admin who cannot get in (D-0257)

1. Another Super Admin of the organisation sets a new password for them in Settings, Users, and resets their two-factor there.
2. If they are the only Super Admin: first make sure it is them, on the phone number the organisation gave at the start, not on a number or address in the request. Check that the email address on the account is theirs and that they can open it. Then run `select private.restart_super_admin('<user id>');` in the Supabase SQL editor. The old password and backup codes stop working, every device is signed out, and the audit trail records it.
3. They choose "Sign in another way", enter the emailed code, choose a new password and make new backup codes in My profile.

## Email provider go-live (D-0200)

When the email provider and the sending domain work, set `QD_AUTH_EMAIL_READY=1` in Vercel (Production) and redeploy. From then on a new organisation's Super Admin enters an emailed code at their first sign-in.

### How staff email is sent (D-0243, was D-0211)

- Every staff code (sign-in, step-up, first Super Admin code) is made by Supabase Auth, which hands it to the app through the **Send Email hook** (Authentication, Hooks, HTTPS, URL `https://www.qudesk.in/api/auth/send-email`). The app checks the hook's signature with `SEND_EMAIL_HOOK_SECRET` and sends a code-only email through Resend with its own key (`RESEND_API_KEY`, `EMAIL_FROM`). Logs show the email type and outcome only.
- While the hook is on, Supabase does not use its SMTP settings. They stay saved on purpose as the fallback below.
- If Vercel or the route is down, nobody gets a code. **Fallback, one switch:** Supabase dashboard, Authentication, Hooks, Send Email hook, turn it off. Supabase sends through its saved SMTP settings again at once, with the code-only template. Turn the hook back on when the app is healthy.
- To rotate the hook secret: in the hook's settings generate a new secret, paste it into Vercel `SEND_EMAIL_HOOK_SECRET` (Production), redeploy, then save the hook. Codes fail in between, so do it at a quiet hour or switch to the fallback first.
- To rotate the app's Resend key: create a new key in Resend, put it in Vercel `RESEND_API_KEY`, redeploy, then delete the old key in Resend.

### Fallback sender: Supabase SMTP (D-0211)

- Used only while the Send Email hook is off: Resend, `smtp.resend.com:465`, user `resend`, from `QuDesk <no-reply@qudesk.in>`.
- The domain `qudesk.in` is verified in Resend. Its DNS is at GoDaddy: `resend._domainkey` (DKIM TXT), `send` (MX and SPF TXT) and `_dmarc` (TXT). Removing any of them stops the codes.
- The SMTP password is a separate Resend API key. It lives only in the Supabase dashboard (Authentication, SMTP). To rotate: create a new key in Resend, paste it there, then delete the old key in Resend.
- `configure-auth.yml` applies the non-secret SMTP fields and `rate_limit_email_sent` (60 an hour) from `supabase/auth/config.json`; it never sends the password.
- Resend's free plan stops at 100 emails a day. Check the Resend dashboard if codes stop arriving.
