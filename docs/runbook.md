# Runbook

Operational procedures. Each section is completed in the phase that builds the feature it covers.

## Backups (D-0262)

> **Our own nightly copy is switched off (D-0272), by the owner's decision of 2 January 2027.** The only copy is Supabase's own, once a day at about 06:49 in India. So a bad change can cost up to a day of entries, and the copy goes if the Supabase project goes. Before each release, look at Supabase, project `qudesk`, Database, Backups: the newest one must be younger than 24 hours. To switch our own copy on, take back the change of D-0272 in a pull request, and set the bucket and the keys below first. What follows describes it as built and tested.

- **Our own copy, every night** (asked for at 04:13, 07:13 and 11:13 in India; GitHub often starts late, so the first run that finds the last copy older than 18 hours makes the new one) (`.github/workflows/backup.yml`): the whole database and every uploaded file, locked with `BACKUP_ENCRYPTION_PASSWORD` before it leaves the machine, kept in a private Cloudflare R2 bucket, `qudesk-backups` (D-0271). The same job opens the copy, restores it into an empty private database and compares the number of rows of every table. Only then does it report "backup done" to the alarm list. If that report is missing for 36 hours, an alarm email goes out.
- 30 daily copies and 12 monthly copies are kept. The bucket's own rules remove each copy after its last day, and refuse to remove or replace one early, also to the backup job. The job "Every copy has its last day" runs beside the nightly backup and looks at the last day of the newest copy and the age of the oldest one in each folder. When it fails, the copies themselves are good; it never stops a backup or a release.
- "Names no last day" or "gives a wrong last day": the lifecycle rule of that folder is missing or has another number of days. Set it as below; a copy that is already there follows within about a day.
- "Keeps copies past their last day": look at the lifecycle rules below. If they are right, Cloudflare is late: remove the old copies by hand in the bucket (their lock has ended), or wait a day.
- The bucket's rules, for when it has to be made again (Cloudflare, R2, `qudesk-backups`, Settings). Public access: off. Object lifecycle rules, delete objects: `daily/` after 30 days, `proven/` after 30, `monthly/` after 366. Bucket lock rules: `daily/` 25 days, `proven/` 25, `monthly/` 350. Key: "Object Read & Write" for this one bucket only.
- The copies may be stored outside India: Cloudflare takes "Asia-Pacific" as a wish, not a promise. They are locked before they leave the machine that makes them.
- One copy can be up to 5 GB. Above that Cloudflare refuses it and the backup fails; the copies must then be sent in parts.
- **Without the password no copy can be opened, by anyone.** It is in the owner's password manager. To change it: save the new one there first, then replace it in GitHub. Keep the old one for 12 months: older copies open only with it.
- Only a copy that was restored and compared gets a mark under `proven/`, and only such a copy is kept for its month. A restore takes the newest marked one.
- An uploaded file that is on record but has no content does not stop the backup. An alarm names it once ("an uploaded file is lost"), and the copy's list (`missing` in `manifest.json`) says which.
- GitHub switches scheduled work off in a public repository after 60 days without any change to it. While our own copy is switched off no alarm says so: look under Actions once a month, and switch "App watch", "Outside watch" and the others on again.
- **Supabase's own daily backup** is a second copy, but it goes when the Supabase project goes.
- A visitor whose identity was removed is still in the copies made before that, until those expire (30 days, a monthly copy 12 months). After a restore, removals made since the copy are done again before staff use it: `select resource_id, created_at from public.audit_logs where action = 'privacy.identity_removed' and created_at > '<time of the copy>';` on the old database, or from the organisations when the old database is gone. The nightly cleaning repeats its own part.
- A new storage bucket that is private stops the backup with a clear error until `scripts/backup/backup.ts` knows how to read it.

## Restore drill (D-0262)

The nightly job is a drill in itself. Every 3 months, and before the first real day, do it once by hand, from a copy that is at least a day old, and never over the live database:

1. On a machine with Docker, gpg and this repository, set `BACKUP_ENCRYPTION_PASSWORD`, `R2_ENDPOINT`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` in the shell (a key made for the drill with "Object Read only" is enough; remove it afterwards). Then `npx tsx scripts/backup/cli.ts restore`. It takes the newest proven copy; a name such as `monthly/2027-01.tar.gpg` takes that one. A copy downloaded by hand works too: put it in a folder as `daily/<name>`, set `QD_BACKUP_FOLDER` to the folder and give that name.
2. It restores the copy into an empty private database, compares every table and every file, and prints the time it took and where the database runs.
3. On that database: `select * from private.audit_chain_breaks();` must return no rows.
4. Remove it with the line the script prints.
5. Add a decision-log row: the date, the copy, the time it took and the result.

**The live database is lost.** Suspend nothing and overwrite nothing. Restore the newest copy as above to know that it is good, make a new Supabase project in Mumbai, load the copy into it, remove the one secret that cannot be opened in another project (`delete from vault.secrets where name = 'qudesk_job_kick';`, the next message makes a new one), repeat the removals (see Backups), point Vercel at it, and redeploy, each step with the owner's yes. Loading into a new hosted project has not been practised yet; it is part of milestone 16.

**One bad change, the database itself is well.** Find the time just before it in the audit log (Settings, Audit), restore the copy from before it privately, and bring back only the rows that are wrong, by a reviewed script with its own yes.

## A release (D-0263)

> **As it works now (D-0272):** a merge into `main` starts the workflow "Migrate database" and the build of the website side by side. Nothing holds the website back, and Vercel must have no Deployment Check named "Release database": that job no longer exists, so every website release would wait for ever. If "Migrate database" fails on a connection or a lock, run the job again once. If it still fails, or for any other reason, put the last good website back at once (Vercel, Deployments, "Instant Rollback"), then repair with a new migration: a migration that failed left nothing behind, but one before it may be live. Its log names the file, the error's number and a few fixed words only, because this log is public. After an Instant Rollback Vercel no longer puts a new version live by itself: promote the repaired version by hand (Deployments, the version, "Promote"). Until the change is on the database, the new website's own watch is not running: no alarm email goes out in that time. What follows describes the safer order, for when our own copy is on.

A merge into `main` starts two things at once: the workflow "Release" and the build of the website. Vercel gives the new website to visitors only when the job **Release database** has passed (Vercel, project `qudesk`, Settings, Deployment Checks; without that setting the order is not kept).

1. Backup, locked and stored. 2. The backup is restored privately and compared. 3. The database change runs on that private copy. 4. The database change runs on the live database and is checked. Then the website follows.

- **It failed at 1, 2 or 3.** The live database is unchanged and the website stays on the old version. Repair in a new pull request. One thing does not wait: when `supabase/auth/` changed in the same merge, "Configure Supabase Auth" has applied those sign-in settings by itself.
- **It failed at 4.** The website stays on the old version. A migration that failed left nothing behind (each runs as a whole or not at all), but one before it may be live. The job names its file and the number of the error, never the database's own words, because they can quote a row and this log is public. To read them, run the same change on a restored copy on your own machine. Then repair with a new migration.
- **The new website is bad.** Vercel, Deployments, the last good one, "Instant Rollback". That needs no approval. From then on Vercel no longer puts a new version live by itself: after the repair, promote the repaired version by hand (Deployments, the version, "Promote"), or its database change goes live without its website. Database changes are written so that the version before still works with them.

## Rotating keys
- Supabase secret key: create a new secret key in the Supabase dashboard, set `SUPABASE_SECRET_KEY` in Vercel, redeploy, then revoke the old key.
- `SERVER_RPC_SECRET` (Vercel): make 64 random hex characters. Write its SHA-256 into `private.server_secrets` through a migration that replaces the row, and set the new value in Vercel in the same release. Calls with the old value fail from that moment. Authenticator secrets are sealed with a key derived from it (D-0198): after a rotation, reset two-factor for users with an authenticator (they set it up again at their next sign-in), or re-seal the stored secrets with a one-off script before switching.
- `CRON_SECRET` (Vercel): replace it in Vercel and redeploy. The database's own outbox kick uses its Vault token and is not affected.
- `MESSAGING_KEYS_SECRET` (Vercel): decrypt-and-re-encrypt is needed. Until a rotation tool exists, ask each tenant to re-enter their SMS or WhatsApp keys after the change.
- TV device secrets: unpair the TV in Settings, Displays (revokes at once), then pair it again.
- Supabase database password and the GitHub repo secrets (`SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`): change them in Supabase, then update the GitHub repo secrets.
- A staff member who leaves: deactivate the user (Users). Their sessions end at the next request.
- Any secret that lands in git is rotated at once, then removed from history.

## Counter PC print set-up
One page, for a person who never saw QuDesk: [sop/counter-pc-printing.md](sop/counter-pc-printing.md).

## When the internet is down at a branch (D-0344 to D-0347)

1. Keep the front desk page open, or open it as always: it shows "No internet". Press **Offline check-in** for each visitor. The token prints as usual.
2. Call the numbers by voice. The TV and the counters come back with the internet.
3. When the internet is back, sign in if asked. The desk sends everything by itself and says how many went into an earlier day.
4. Read each line that stays on the desk: send the visitor to another person, or press Try again or Clear.
5. If it says that the computer's clock is wrong, set the date and time. If no numbers are left, write the names on paper.

For a computer to work this way, open its front desk page once with internet, in the same browser. The list of bookings stays as long as the sign-in lasts (the setting "Sign out after this many hours without activity", 8 at first). After that, or after Sign out, new visitors can still be checked in offline, without bookings and without the consent tick. Never clear the browser's data while check-ins wait.

## TV set-up
One page, for a person who never saw QuDesk: [sop/tv-setup.md](sop/tv-setup.md).

## The built-in voice and the TV app (D-0401 to D-0403)

Both live in the public Storage bucket `app-files`, named by their content or version. The workflow "App files" adds what is missing after every merge into `main` and never replaces a file. If it failed, start it again: GitHub, Actions, App files, Run workflow.

- **Change what the voice says.** Change the words in `scripts/voice/clips.py` in a pull request. The workflow "Voice clips" makes only the changed clips and writes the new names into `lib/app-files/voice.json`. A native speaker hears them before the merge. TVs fetch the new voice by themselves and speak the old one until it is complete. Merge within 90 days: until it is live, the new voice exists only with the run that built it.
- **A new version of the TV app.** Change it, raise `code` and `name` in `apps/tv-android/version.json`, merge. Minutes later `/tv.apk` leads to it. Every TV takes it by step 3 of the TV guide and stays paired.
- **The signing key** is made once, with `apps/tv-android/scripts/make-key.sh`, on the owner's own computer. It lives in the owner's password manager and in four secrets (`TV_KEYSTORE_BASE64`, `TV_KEYSTORE_PASSWORD`, `TV_KEY_ALIAS`, `TV_KEY_PASSWORD`) of the GitHub environment `tv-app-key`. Make that environment first (GitHub, Settings, Environments), with "Deployment branches: Selected branches" and only `main`; never put the four among the repository's own secrets, where every branch could read them. Its fingerprint, which is no secret, stands in `apps/tv-android/signing-certificate.txt`. **A lost key can't be made again:** every TV would need the app removed, installed and paired once more.
- **A TV that was stolen or given away:** Settings, Displays, Unpair. It stops at once.

## Breach response
A breach is any access to visitor or staff data by someone who should not have it: a leaked key, a cross-tenant read, a lost device that is still signed in, or an export sent to the wrong person.

1. **Contain (first hour).** Rotate whatever leaked (see above). Deactivate the users involved, unpair the TVs involved, and suspend the organisation in the Product Admin Console if the leak is still running.
2. **Find the scope.** Use the audit log (who, when, which records, by id), the Vercel and Supabase logs, and `report_export_logged` rows. Write down which organisations, which data (names, mobiles, visit times) and how many people.
3. **Tell.** Within 24 hours, tell the product owner and the affected organisation's super admin, with what happened, the scope and what is done. Within **72 hours** of becoming aware, the data fiduciary (the tenant) must notify the Data Protection Board of India under the DPDP Act and Rules. QuDesk, as processor, gives the tenant everything it needs for that notice. Where the law requires it, the people affected are told in plain words what happened, what data, and what to do.
4. **Fix and record.** Fix the cause with a test that would have caught it. Add a decision-log row. Keep the incident notes for 1 year.

The owner's lawyer confirms these duties and the notice wording before the first paying tenant (the owner's list is in the private files).

## Scheduled jobs and alarms (D-0163, D-0258, D-0259)

- One every-minute database job, `qudesk-minute` (`private.job_minute()`), runs day end, display health, the outbox kick and (every fifth minute) idle checkout, each only when work is due.
- The other database jobs keep their own schedules: report facts (every minute: days that changed first in line, then the last 7 days once a day; D-0324), forecast snapshot (15 min), short-lived data (`qudesk-link-codes`: one-time codes and copies of answers, hourly), shifts, retention, usernames, old sign-ins, the audit trail check and the log clean-up (nightly).
- One every-minute call of the app, `/api/jobs/minute` (Vercel Cron): new sign-ins, the look at the sign-in page, the alarm emails, the automatic messages and the notices to staff by email. An action that adds a user also asks for the sign-in at once.
- `qudesk-again` (every 5 minutes) goes on with a nightly or hourly job that ran out of time.
- A job that hangs and holds up staff: find it with `select pid, query_start, left(query, 60) from pg_stat_activity where query like 'select private.job_%';` and end it with `select pg_terminate_backend(<pid>);`. Nothing is half done afterwards; it runs again at its next turn.
- A faulty record is skipped and written down: `select * from private.job_failures order by failed_at desc limit 20;`

**An alarm email arrived.** It carries an alarm number. Look it up: `select * from private.alarms where id = <number>;`. For a skipped record, `detail` names the job, the organisation number and the record's id. Repair the cause, never the alarm: it closes by itself, except the audit trail alarm. One email can stand for many records of the same job: `select * from private.alarms where cleared_at is null order by id;` shows them all.

- To stop a scheduled job on purpose, remove it in a migration **and** its row in `private.heartbeats` (`cron:<job name>`), or it is reported as late.
- A renewed token or key: `update private.deadlines set due_on = '<new date>' where name = '<name>';`. A new one: add a row. Only its name, never the key.
- The audit trail alarm: someone changed or removed a recorded row. Keep the database as it is, compare with the newest backup, and follow "Breach response". Once it is explained, a decision-log row says so and the alarm is closed by hand: `select private.clear_alarm(kind, key) from private.alarms where id = <number>;`. The check runs at night, so a row that was added and removed between two checks leaves no trace here.

**An email from GitHub** means one of these: "Outside watch" failed (the live sign-in page did not answer for 5 minutes; asked for every 15 minutes, on some days only every few hours), "Migrate database" failed (the new website may already be live: see "A release"), "App watch" failed (the app that sends every other alarm has stopped, or its emails do not go out), "Configure Supabase Auth" failed on a Monday (a sign-in setting was changed by hand), or an error draft was assigned to you. With our own copy switched on again (D-0272), "Nightly backup" and "Release" take the place of "Migrate database". GitHub sends the emails for scheduled jobs to the person who last changed their schedule, so after a release that touches a schedule: under Actions, check that the next scheduled run of "App watch" and "Outside watch" names the owner's account. If it does not, change the schedule line once from that account.

## Product Admins (D-0363, D-0364)

The console is at `https://product.admin.console.qudesk.in`. No page of it adds or removes a Product Admin. The owner does that in the Supabase SQL editor, one line at a time, and each line is written into the console's own log:

- **Add one, or start again for one who lost everything:** `select private.console_add_admin('<email>', '<full name>');`. The answer is a set-up code: it works once, for that address, for 24 hours. The person opens `/set-up` on the console, types the email and the code, chooses a password, scans the square with an authenticator app, and saves the Product ID and 10 backup codes in the company's password manager. They are shown once. Then they sign in.
- **Remove one:** `select private.console_remove_admin('<email>');`. Every session of theirs ends at once.
- The email address is a mailbox of the company, used for nothing else, with its own two-factor sign-in. It can't be the address of a user of an organisation.
- One Product Admin can start another's sign-in again under "My sign-in". Two Product Admins are better than one for that reason.
- The Product ID is never written into Git, a message or a document. Whoever lost it reads it in the header of the console; with nobody left inside, the owner adds themselves again with the first line.
- **"Too many wrong tries" arrived by email** and it was none of you: nothing is open. The first screen says nothing about what was wrong. If the email says that password and app were right, change the password at once under "My sign-in".

## An organisation from start to end (D-0368 to D-0373)

1. **Plans**, "Add a plan": name, price for one branch a month without GST, and what each branch may have.
2. **Add an organisation**: name, link name, plan, first branch, first Super Admin. They get their sign-in by themselves: "Sign in another way", an emailed code, a new password.
3. On the organisation's page: change the plan, add the next term, record a payment, suspend and open again, give it a Super Admin when it has none, open a support view.
4. **Delete for good** appears after 90 days of suspension. It can't be undone, and it is refused while the newest backup is older than 36 hours. The page shows how far it is. The name, ID, terms, payments and the two logs stay.
5. An alarm "deleting an organisation takes long" names the organisation number: `select * from private.job_failures where job = 'delete_organisation' order by failed_at desc limit 5;` shows why.

**The demo has no visitors today.** Open the demo organisation in the console, "Refresh the demo". It takes about a minute. Days that have visitors stay as they are.

## Emergency script (D-0261)

Since the console exists this is the way for a day on which the console itself is down.


Only after the owner's typed yes for this one organisation. Supabase dashboard, SQL editor, one line, then read the answer. Both are recorded in the audit trail.

1. **Suspend an organisation.** Everyone in it is shut out at their next click; no data is lost.
   `select private.emergency_suspend('<organisation number>', true, '<reason>');`
   To take it back, the same with `false`.
2. **Rescue an organisation with no Super Admin.** It refuses while one exists. First make sure who is asking, as in the next section, step 2. The person must already be a user there, with an email address they can open.
   `select private.emergency_rescue('<organisation number>', '<username>');`
   They sign in with "Sign in another way", an emailed code, and choose a new password.
3. **Remove a visitor of a suspended organisation** (D-0340). An organisation that can sign in does this itself, in Settings, Audit Trail, Privacy requests. Cannot be undone.
   With a mobile: `select private.emergency_remove_identity('<organisation number>', '{"phone": "<+91...>"}', '<reason>');`
   Without one, by booking reference and its day: `'{"reference": "<reference>", "date": "<YYYY-MM-DD>"}'`, or by token: `'{"location_id": "<id>", "date": "<YYYY-MM-DD>", "token": "<number>"}'`.
   The reason must not name the visitor. The answer is `removed`. Clear the query from the SQL editor's history afterwards.

## A Super Admin who cannot get in (D-0257)

1. Another Super Admin of the organisation sets a new password for them in Settings, Users, and resets their two-factor there (User, Two-factor, Reset; first make sure it is them, by phone or in person).
2. If they are the only Super Admin: first make sure it is them, on the phone number the organisation gave at the start, not on a number or address in the request. Check that the email address on the account is theirs and that they can open it. Then run `select private.restart_super_admin('<id>');` in the Supabase SQL editor, where `<id>` is the long `id` of their row in `public.users`, not the 8-digit User ID. Knowing a User ID is no proof of who someone is. The old password and backup codes stop working, every device is signed out, and the audit trail records it.
3. They choose "Sign in another way", enter the emailed code, choose a new password and make new backup codes in My profile.

## Email provider go-live (D-0200)

When the email provider and the sending domain work, set `QD_AUTH_EMAIL_READY=1` in Vercel (Production) and redeploy. From then on a new organisation's Super Admin enters an emailed code at their first sign-in.

### How staff email is sent (D-0243, was D-0211)

- Every staff code (sign-in, step-up, first Super Admin code) is made by Supabase Auth, which hands it to the app through the **Send Email hook** (Authentication, Hooks, HTTPS, URL `https://www.qudesk.in/api/auth/send-email`). The app checks the hook's signature with `SEND_EMAIL_HOOK_SECRET` and sends a code-only email through Resend with its own key (`RESEND_API_KEY`, `EMAIL_FROM`). Logs show the email type and outcome only.
- There is one Resend key, in Vercel only, and Supabase holds none (standard §11.6, D-0447). If email fails, follow "Staff email fails" below.
- To rotate the hook secret: in the hook's settings generate a new secret, paste it into Vercel `SEND_EMAIL_HOOK_SECRET` (Production), redeploy, then save the hook. Codes fail in between, so do it at a quiet hour.
- To rotate the app's Resend key: create a new key in Resend, put it in Vercel `RESEND_API_KEY`, redeploy, then delete the old key in Resend.

- The domain `qudesk.in` is verified in Resend. Its DNS is at GoDaddy: `resend._domainkey` (DKIM TXT), `send` (MX and SPF TXT) and `_dmarc` (TXT). Removing any of them stops the codes.
- A send that fails is tried once more by itself. The log line `[auth-email] send failed` names the reason, never the address.
- **The daily limit.** Resend's plan has one. Well before it an alarm email comes (P21). Normal use: move to Resend's paid plan, after the owner's yes. Not normal: look who asks for codes again and again.
- `configure-auth.yml` sets `rate_limit_email_sent` (60 an hour) from `supabase/auth/config.json`. After any change of the email settings at Supabase, look under Authentication, Rate Limits, that it still says 60.

### Staff email fails: switch over by hand (standard §11.6)

Use this only when nobody gets a code and it can't be repaired within an hour. People who are signed in go on working, and a password without a second step needs no email.

1. **Is it the email company?** Open `resend.com`, Emails. If they are listed there as sent, the fault is not here. If the page says that the daily limit is reached, wait or move to the paid plan. If Resend itself is down, no switch helps: wait.
2. **Is it the website?** If the sign-in page does not open, put the last good version back in Vercel first (Deployments, the last good one, "Promote to Production"). Then ask for a code again.
3. **Make a key for the emergency.** Resend, API Keys, "Create API Key", name `qudesk-emergency`, permission "Sending access". Copy it once. Never send it to anybody, also not in a chat.
4. **Let Supabase send.** Supabase dashboard, Authentication, Emails, SMTP Settings, "Enable custom SMTP" on: sender `no-reply@qudesk.in`, name `QuDesk`, host `smtp.resend.com`, port `465`, user `resend`, password: the key. Save.
5. Authentication, Hooks, "Send Email hook": off. Authentication, Rate Limits: emails, 60 an hour.
6. Ask for a code on the sign-in page. It must arrive within a minute, with 6 digits and no link.
7. **Back to normal,** as soon as the website sends again: the hook on, ask for a code, "Enable custom SMTP" off, look at the 60 once more, then delete `qudesk-emergency` in Resend. Do all of it on the same day.

While Supabase sends, codes by SMS or WhatsApp and the notices to staff don't go out by this way; the notices wait in the app.

## Automatic messages (M9, D-0440 to D-0446)

- **The road of a message.** The action that causes it writes it into `outbox`. The app is asked to send at once, and once a minute by the database and by Vercel. One sender takes it, for five minutes; if that sender stops, the next one goes on.
- **"Messages are waiting" arrived by email.** `select kind, channel, status, attempts, error, send_after from public.outbox where status in ('pending', 'sending') order by send_after limit 20;`. Many with the same `error`: the organisation's account is refused; its page Settings, Messaging says why. None with an error: the app is not asked; look at the last runs of `/api/jobs/minute` in Vercel.
- **The address the database calls** is written by the live site itself, each minute (`app_url` in `private.app_config`). A new domain needs nothing.
- **A visitor says that STOP does not work.** Settings, Messaging, the channel, "Replies and STOP": without a "Last reply" the SMS or WhatsApp company does not pass replies on. The address to give them is on that card.
- **A company's account can't be tested here:** no real message has been sent yet. The first one is sent by the owner of that account, to their own mobile, with "Save and test".

## User IDs for people from before (D-0290)

New people get their 8-digit User ID by themselves. People who were there before get theirs once, by hand, after the owner's own yes, because it changes their rows:

1. Take the backup and check it.
2. In the Supabase SQL editor: `select count(*) from public.users where user_number is null;`, then `select private.give_user_numbers();`. The two numbers must be the same.
3. The first query now gives 0, and each organisation has one line `users.numbers_given` in its audit trail. Running it again changes nothing. A number that was given is never taken back.
