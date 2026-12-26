import fs from "node:fs";
import path from "node:path";
import { countRows, isLocal, open, withTurn } from "./database";
import { takeProven, wrongEnds } from "./backup";
import { run } from "./run";
import type { Store } from "./store";

/** Records that are never removed: a release that leaves fewer of them has damaged something. */
const NEVER_FEWER = ["public.entities", "public.users", "public.visits", "public.events", "public.audit_logs"];

const push = async (url: string, workdir: string) => {
  // The password goes in the environment: arguments show in the machine's list of programs.
  const u = new URL(url);
  const PGPASSWORD = decodeURIComponent(u.password);
  u.password = "";
  await run("supabase", ["db", "push", "--workdir", workdir, "--db-url", u.toString(), "--include-all", "--include-seed", "--yes"], {
    env: { PGPASSWORD, PGSSLMODE: isLocal(url) ? "disable" : "require" } });
  // The CLI runs a seed file only once; the catalogue is written to be run again (D-0112).
  const c = await open(url);
  try {
    await c.query(fs.readFileSync(path.join(workdir, "supabase/seed/catalogues.sql"), "utf8"));
  } finally {
    await c.end();
  }
};

/** The database has every migration of this version and lost no record that is never removed. */
export async function check(url: string, workdir: string, before: Record<string, number>) {
  const c = await open(url);
  try {
    const done = new Set((await c.query<{ version: string }>("select version from supabase_migrations.schema_migrations")).rows.map((r) => r.version));
    const missing = fs.readdirSync(path.join(workdir, "supabase/migrations")).filter((f) => f.endsWith(".sql") && !done.has(f.split("_")[0]!));
    if (missing.length) throw new Error(`Not applied: ${missing.join(", ")}`);
    const now = await countRows(c);
    const fewer = NEVER_FEWER.filter((t) => (now[t] ?? 0) < (before[t] ?? 0));
    if (fewer.length) throw new Error(`Fewer rows than in the backup: ${fewer.join(", ")}`);
  } finally {
    await c.end();
  }
}

/**
 * The database half of a release, in this order: a backup, its proof, the change tried on the
 * restored copy, the change on the live database, the check. The first failure stops the rest,
 * and the website waits for the end of this job, so it stays on the old version (D-0263).
 */
export const release = (o: ReleaseOptions) => withTurn(o.dbUrl, (mine) => inOrder(o, mine));

type ReleaseOptions = { dbUrl: string; storageUrl: string; store: Store; password: string; workdir: string; log?: (line: string) => void };

async function inOrder(o: ReleaseOptions, mine: () => Promise<void>) {
  const log = o.log ?? console.log;
  const copy = await takeProven({ ...o, taken: () => log("1. Backup taken.") });
  try {
    log("2. Backup restored into an empty database: every table has the same number of rows.");
    await push(copy.url, o.workdir);
    await check(copy.url, o.workdir, copy.manifest.rows);
    log("3. The database change works on the copy.");
  } finally {
    await copy.remove();
  }
  await mine();
  await push(o.dbUrl, o.workdir);
  await check(o.dbUrl, o.workdir, copy.manifest.rows);
  log("4. The database change is live and checked. The website may follow.");
  // Said here and never a stop: a release does not wait for the housekeeping of old copies. The nightly job fails on it.
  const wrong = await wrongEnds(o.store).catch(() => "The backup store could not be asked about its old copies");
  if (wrong) log(`Not a fault of this release: ${wrong}.`);
}
