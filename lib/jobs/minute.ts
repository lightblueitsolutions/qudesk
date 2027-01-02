import { createHash } from "node:crypto";
import { alarmEmail, databaseSilentEmail, type AlarmMail } from "./alarm-email";

/**
 * Alarms of one kind about one thing, as public.job_watch hands them out: `ids` are all of them,
 * `id` the first, `detail` belongs to the first. No names, no phone numbers, no record text.
 */
export type Alarm = {
  id: number; ids: number[]; kind: string; key: string; count: number; first_at: string;
  detail: Record<string, unknown>; organisations: string[] | null;
};

export type MinuteDeps = {
  provision: () => Promise<number>;
  /** Emails the Product Admins what is waiting in the console (D-0366). Answers how many lines went out. */
  consoleMails: () => Promise<number>;
  /** Goes on with the deletion of an organisation (D-0373). */
  deletions: () => Promise<number>;
  /** Removes uploads nobody uses (D-0466). */
  unusedFiles: () => Promise<number>;
  /** Sends the automatic messages that are due (D-0440). Answers how many went out. */
  messages: () => Promise<number>;
  /** Emails the notices to staff that wait (D-0445). Answers how many went out. */
  notices: () => Promise<number>;
  signInPageAnswers: () => Promise<boolean>;
  /** The alarms to email now; null when the database did not answer; "behind" when it answered but this version's database change is not on it yet. */
  watch: (signInOk: boolean) => Promise<Alarm[] | "behind" | null>;
  markEmailed: (ids: number[]) => Promise<void>;
  /** Sends one email to the alarm address. The key makes the same email go out once only. */
  send: (mail: AlarmMail, key: string) => Promise<boolean>;
  now: () => number;
  wait: (ms: number) => Promise<void>;
};

const RETRY_MS = 20_000;
/** The whole run must end before the platform stops it at 300 seconds, or the last email never goes. */
const SILENT_MS = 240_000;
const PROVISION_MS = 270_000;

/** Resend takes keys of up to 256 characters, so a long list of alarms becomes a short print of it. */
const keyOf = (ids: number[]) => `alarms-${createHash("sha256").update(ids.join()).digest("hex").slice(0, 32)}`;

/**
 * The every-minute job (D-0259): makes new sign-ins ready, looks at the sign-in page, lets the
 * database look at everything that must be happening, and emails each new alarm once. Making
 * sign-ins ready, the console's emails, a deletion, the automatic messages and the notices to staff run beside the watch and never hold it up.
 */
export async function runMinute(d: MinuteDeps) {
  const started = d.now();
  const beside = Promise.all([d.provision().catch(() => 0), d.consoleMails().catch(() => 0), d.deletions().catch(() => 0), d.unusedFiles().catch(() => 0), d.messages().catch(() => 0), d.notices().catch(() => 0)]);
  const signIn = await d.signInPageAnswers().catch(() => false);
  const seen = await watchAndMail(d, signIn, started);
  const left = Math.max(PROVISION_MS - (d.now() - started), 0);
  const [provisioned, consoleMails, deletions, unusedFiles, messages, notices] = await Promise.race([beside, d.wait(left).then(() => [0, 0, 0, 0, 0, 0] as const)]);
  return { provisioned, consoleMails, deletions, unusedFiles, messages, notices, signIn, ...seen };
}

async function watchAndMail(d: MinuteDeps, signIn: boolean, started: number) {
  let alarms = await d.watch(signIn);
  while (alarms === null && d.now() - started < SILENT_MS) {
    await d.wait(RETRY_MS);
    alarms = await d.watch(signIn);
  }
  if (alarms === null) {
    // The database keeps the alarm list, so this one alarm lives in its key: one email per 6 hours.
    const at = new Date(started);
    await d.send(databaseSilentEmail(), `database-silent-${at.toISOString().slice(0, 10)}-${Math.floor(at.getUTCHours() / 6)}`);
    return { database: false, alarms: 0, emailed: 0 };
  }
  // The website and the database change go live side by side (D-0272). "Migrate database" says so when the change failed.
  if (alarms === "behind") return { database: true, behind: true, alarms: 0, emailed: 0 };
  const ids = alarms.flatMap((a) => a.ids);
  if (ids.length === 0 || !(await d.send(alarmEmail(alarms), keyOf(ids)))) return { database: true, alarms: ids.length, emailed: 0 };
  await d.markEmailed(ids);
  return { database: true, alarms: ids.length, emailed: ids.length };
}
