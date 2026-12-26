import { createHash } from "node:crypto";
import { takeProven, wrongEnds } from "./backup";
import { open, withTurn } from "./database";
import type { Store } from "./store";

type Log = (line: string) => void;

/** One night's copy, proven and reported to the watch. With `onlyIfOld` a fresh one is enough. */
export const nightly = (o: { dbUrl: string; storageUrl: string; store: Store; password: string; onlyIfOld?: boolean; now?: Date; log?: Log }) => withTurn(o.dbUrl, async () => {
  const log = o.log ?? console.log;
  const ask = async (sql: string, values: unknown[] = []) => {
    const c = await open(o.dbUrl);
    return c.query(sql, values).finally(() => c.end());
  };
  // Last, and on the runs that make no copy too: the copy is good and reported, the fault is told all the same.
  const ends = async () => {
    const wrong = await wrongEnds(o.store);
    if (wrong) throw new Error(wrong);
  };
  if (o.onlyIfOld && (await ask("select 1 from private.heartbeats where name = 'backup' and at > now() - interval '18 hours'")).rowCount) {
    log("The last checked backup is less than 18 hours old. Nothing to do.");
    return ends();
  }

  let started = Date.now();
  const copy = await takeProven({ ...o, taken: () => { log("Backup taken, locked and stored."); started = Date.now(); } });
  await copy.remove();
  log(`Restored into an empty database in ${Math.round((Date.now() - started) / 1000)} seconds: every table has the same number of rows.`);
  await ask("select private.beat('backup')");

  // A record without its file: the rest of the backup is good. The alarm's key stands for the
  // exact list, so the same loss is told once and a new loss is told again.
  const { missing } = copy.manifest;
  const key = missing.length ? createHash("sha256").update(JSON.stringify(missing)).digest("hex").slice(0, 16) : "";
  await ask("select private.clear_alarm(kind, key) from private.alarms where kind = 'files_missing' and cleared_at is null and key <> $1", [key]);
  if (key) await ask("select private.raise_alarm('files_missing', $1, jsonb_build_object('count', $2::int), interval '3 days')", [key, missing.length]);
  await ends();
});

/**
 * The watch lives in the app. If the app itself stopped, or cannot send its emails, this fails,
 * and GitHub sends the email instead. An alarm never handed to the app is held back on purpose
 * (job_watch), so it does not count.
 */
export async function awake(dbUrl: string, log: Log = console.log) {
  const c = await open(dbUrl);
  try {
    const { rows } = await c.query<{ app: boolean; mail: boolean }>(`select
      coalesce((select at > now() - interval '30 minutes' from private.heartbeats where name = 'app_watch'), false) as app,
      not exists (select 1 from private.alarms where cleared_at is null and emailed_at is null and given_at is not null and first_at < now() - interval '1 hour') as mail`);
    if (!rows[0]!.app) throw new Error("The every-minute job of the app has stopped");
    if (!rows[0]!.mail) throw new Error("Alarms are waiting that could not be emailed");
    log("The app's own watch is awake and its emails go out.");
  } finally {
    await c.end();
  }
}
