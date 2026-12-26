import type { Alarm } from "./minute";

export type AlarmMail = { subject: string; text: string };

/** Every scheduled job in plain words, by the name the database uses for it. */
const JOBS: Record<string, string> = {
  day_end: "the nightly close",
  idle_checkout: "the automatic checkout",
  display_health: "the TV check",
  outbox: "the message sender",
  retention: "the nightly cleaning",
  generate_shifts: "the nightly shift planning",
  report_facts: "the report figures",
  forecast_snapshot: "the forecast record",
  free_usernames: "the clean-up of old usernames",
  audit_check: "the nightly tamper check",
  minute: "the every-minute job",
  link_codes: "the clean-up of old booking codes",
  app_sessions_sweep: "the clean-up of old sign-ins",
  clean_logs: "the clean-up of old logs",
};
const DEADLINES: Record<string, string> = { supabase_access_token: "the Supabase access token" };

const jobName = (key: string) => {
  const name = key.replace(/^cron:/, "").replace(/^qudesk-/, "").replaceAll("-", "_");
  return JOBS[name] ?? `the job ${name}`;
};
const day = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(iso));
const time = (iso: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date(iso));

/** What happened (for the subject) and what it means (for the body). */
function explain(a: Alarm): [string, string] {
  const org = a.detail.organisation ? `company ${a.detail.organisation}` : "the product itself";
  if (a.kind === "late" && a.key === "sign_in_page")
    return ["the sign-in page does not answer", "It did not answer for 5 minutes. Staff may not be able to sign in."];
  if (a.kind === "late" && a.key === "backup")
    return ["last night's backup is missing", "No checked backup has arrived for 28 hours. The product works; its safety copy is old."];
  if (a.kind === "late") return [`${jobName(a.key)} is late`, "It has not run when it should have."];
  if (a.kind === "job") return [`${jobName(a.key)} failed`, "Nothing else stopped. It will be tried again at its next turn."];
  if (a.kind === "job_item")
    return [`${jobName(String(a.detail.job))} skipped one record`, `One record of ${org} could not be handled (${a.detail.item}). The work was done for everyone else. This record is tried again by itself.`];
  if (a.kind === "messages_waiting") return ["messages are waiting", `${a.detail.count} messages have waited more than 10 minutes.`];
  if (a.kind === "staff_waiting") return ["a new staff sign-in is not ready", `${a.detail.count} new staff have waited more than 10 minutes for their sign-in.`];
  if (a.kind === "deadline") {
    const what = DEADLINES[String(a.detail.name)] ?? String(a.detail.name);
    return [`renew ${what} before ${day(String(a.detail.due))}`, `It ends on that day. This reminder comes ${a.key.split(":")[1]} days before.`];
  }
  if (a.kind === "audit_broken")
    return ["the activity log was changed", `The nightly check found row ${a.detail.row} of the log of ${org} changed or removed. Nobody should be able to do that. Treat it as serious.`];
  return ["something needs attention", `${a.kind} ${a.key}`];
}

const CLOSE = "\n\nSent by QuDesk. You get one email per fault. It closes by itself when the fault is over.";
const MOST = 20;

export function alarmEmail(alarms: Alarm[]): AlarmMail {
  const parts = alarms.slice(0, MOST).map((a) => {
    const [what, means] = explain(a);
    return `${what.charAt(0).toUpperCase()}${what.slice(1)}.\n${means}\nFirst seen: ${time(a.first_at)}. To have it repaired, tell Claude: "QuDesk alarm ${a.id}".`;
  });
  if (alarms.length > MOST) parts.push(`… and ${alarms.length - MOST} more.`);
  const subject = alarms.length === 1 ? `QuDesk: ${explain(alarms[0]!)[0]}` : `QuDesk: ${alarms.length} things need attention`;
  return { subject, text: parts.join("\n\n") + CLOSE };
}

export function databaseSilentEmail(): AlarmMail {
  return {
    subject: "QuDesk: the database does not answer",
    text: `The database did not answer QuDesk's own check for more than 4 minutes. Staff can probably not work now.\nTo have it looked at, tell Claude: "The QuDesk database does not answer".${CLOSE}`,
  };
}
