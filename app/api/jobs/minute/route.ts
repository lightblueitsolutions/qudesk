import { setTimeout as sleep } from "node:timers/promises";
import { NextResponse } from "next/server";
import { consoleEmail, consoleRpc } from "@/lib/console/live";
import { sendNotices } from "@/lib/console/mails";
import { sendStaffEmail } from "@/lib/email/send";
import { isJobRequest, jobBaseUrl } from "@/lib/jobs/auth";
import { removeOrganisations, removeUnusedFiles } from "@/lib/jobs/deletion";
import { runMinute, type Alarm } from "@/lib/jobs/minute";
import { provisionUsers } from "@/lib/jobs/provision";
import { runOutbox } from "@/lib/messaging/sender";
import { sendNoticeMails, type NoticeMail } from "@/lib/notifications/mails";
import { DEFAULT_CLOCK } from "@/lib/time/clock";
import { supabaseService } from "@/lib/supabase/service";

/** Long enough to wait out a short database pause before calling it an outage. */
export const maxDuration = 300;

/**
 * Vercel Cron calls this every minute with `Bearer CRON_SECRET` (D-0259). It is the only
 * scheduled call of the app: new sign-ins, the look at the sign-in page, the alarm emails, the
 * emails to the Product Admins, the automatic messages that are due and the notices to staff.
 * Without ALARM_EMAIL the alarms stay in the database, and the job "The app is awake" on GitHub complains.
 */
export async function GET(request: Request) {
  if (!isJobRequest(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const db = supabaseService();
  const to = process.env.ALARM_EMAIL;

  const result = await runMinute({
    provision: () => provisionUsers(db),
    consoleMails: () => sendNotices({ rpc: consoleRpc, sendEmail: consoleEmail }),
    deletions: () => removeOrganisations(db),
    unusedFiles: () => removeUnusedFiles(db),
    messages: async () => (await runOutbox()).sent,
    notices: () => sendNoticeMails({
      take: async () => {
        const { data, error } = await db.rpc("job_notice_mails");
        if (error) console.error(`[minute] notices failed code=${error.code}`);
        return (data ?? []) as NoticeMail[];
      },
      send: async (m) => {
        const sent = await sendStaffEmail(m);
        if (!sent.ok) console.error(`[minute] notice email failed status=${sent.status} error=${sent.error}`);
        return sent.ok;
      },
      done: async (sent, failed) => {
        const { error } = await db.rpc("job_notice_mails_done", { p_sent: sent, p_failed: failed });
        if (error) console.error(`[minute] notices mark failed code=${error.code}`);
      },
      base: jobBaseUrl(), clock: DEFAULT_CLOCK,
    }),
    signInPageAnswers: async () => {
      const base = jobBaseUrl();
      if (!base) return false;
      const res = await fetch(new URL("/sign-in", base), { cache: "no-store", signal: AbortSignal.timeout(10_000) });
      const ours = res.ok && (await res.text()).toLowerCase().includes('autocomplete="username"');
      // The page answered, so this is where the database finds the app when it asks for messages to be sent.
      // Only the live site gives its address: a preview would take the calls away from it.
      if (ours && process.env.VERCEL_ENV === "production") await db.rpc("job_address", { p_url: new URL(res.url || base).origin });
      return ours;
    },
    watch: async (signInOk) => {
      const { data, error } = await db.rpc("job_watch", { p_signin_ok: signInOk }).abortSignal(AbortSignal.timeout(10_000));
      if (error) console.error(`[minute] watch failed code=${error.code}`);
      if (error?.code === "PGRST202") return "behind"; // The database has no such function (yet).
      return error ? null : (data as Alarm[]);
    },
    markEmailed: async (ids) => {
      const { error } = await db.rpc("job_alarms_emailed", { p_ids: ids });
      if (error) console.error(`[minute] mark failed code=${error.code}`);
    },
    send: async (mail, key) => {
      if (!to) return false;
      const sent = await sendStaffEmail({ to, ...mail, idempotencyKey: key });
      if (!sent.ok) console.error(`[minute] alarm email failed status=${sent.status} error=${sent.error}`);
      return sent.ok;
    },
    now: () => Date.now(),
    wait: (ms) => sleep(ms),
  });
  return NextResponse.json(result, { status: result.database && !("behind" in result) ? 200 : 503 });
}

export const dynamic = "force-dynamic";
