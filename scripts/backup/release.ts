import fs from "node:fs";
import path from "node:path";
import { countRows, open } from "./database";
import { prove, take } from "./backup";
import { run } from "./run";
import type { Store } from "./store";

/** Records that are never removed: a release that leaves fewer of them has damaged something. */
const NEVER_FEWER = ["public.entities", "public.users", "public.visits", "public.events", "public.audit_logs"];

const push = async (url: string, workdir: string) => {
  await run("supabase", ["db", "push", "--workdir", workdir, "--db-url", url, "--include-all", "--include-seed", "--yes"]);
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
export async function release(o: { dbUrl: string; storageUrl: string; store: Store; password: string; workdir: string; log?: (line: string) => void }) {
  const log = o.log ?? console.log;
  const name = await take(o);
  log("1. Backup taken.");
  const copy = await prove({ ...o, name });
  try {
    log("2. Backup restored into an empty database: every table has the same number of rows.");
    await push(copy.url, o.workdir);
    await check(copy.url, o.workdir, copy.manifest.rows);
    log("3. The database change works on the copy.");
  } finally {
    await copy.remove();
  }
  await push(o.dbUrl, o.workdir);
  await check(o.dbUrl, o.workdir, copy.manifest.rows);
  log("4. The database change is live and checked. The website may follow.");
}
