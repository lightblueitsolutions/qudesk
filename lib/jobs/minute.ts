import { alarmEmail, databaseSilentEmail, type AlarmMail } from "./alarm-email";

/** One row of private.alarms as public.job_watch returns it. No names, no numbers, no record text. */
export type Alarm = { id: number; kind: string; key: string; detail: Record<string, unknown>; first_at: string; times: number };

export type MinuteDeps = {
  provision: () => Promise<number>;
  signInPageAnswers: () => Promise<boolean>;
  /** The alarms not emailed yet, or null when the database did not answer. */
  watch: (signInOk: boolean) => Promise<Alarm[] | null>;
  markEmailed: (ids: number[]) => Promise<void>;
  /** Sends one email to the alarm address. The key makes the same email go out once only. */
  send: (mail: AlarmMail, key: string) => Promise<boolean>;
  now: () => number;
  wait: (ms: number) => Promise<void>;
};

const RETRY_MS = 20_000;
const SILENT_MS = 260_000;

/**
 * The every-minute job (D-0259): makes new sign-ins ready, looks at the sign-in page, lets the
 * database look at everything that must be happening, and emails each new alarm once.
 */
export async function runMinute(d: MinuteDeps) {
  const [provisioned, signIn] = await Promise.all([d.provision().catch(() => 0), d.signInPageAnswers().catch(() => false)]);
  const started = d.now();
  let alarms = await d.watch(signIn);
  while (alarms === null && d.now() - started < SILENT_MS) {
    await d.wait(RETRY_MS);
    alarms = await d.watch(signIn);
  }
  if (alarms === null) {
    // The database keeps the alarm list, so this one alarm lives in its key: one email per 6 hours.
    const at = new Date(started);
    await d.send(databaseSilentEmail(), `database-silent-${at.toISOString().slice(0, 10)}-${Math.floor(at.getUTCHours() / 6)}`);
    return { provisioned, signIn, database: false, alarms: 0, emailed: 0 };
  }
  let emailed = 0;
  if (alarms.length > 0) {
    const ids = alarms.map((a) => a.id);
    if (await d.send(alarmEmail(alarms), `alarms-${ids.join("-")}`)) {
      await d.markEmailed(ids);
      emailed = ids.length;
    }
  }
  return { provisioned, signIn, database: true, alarms: alarms.length, emailed };
}
