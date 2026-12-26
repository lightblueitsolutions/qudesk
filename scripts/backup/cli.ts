/**
 * Backup, restore and release (D-0262, D-0263). Run by .github/workflows/backup.yml and
 * release.yml; the restore by hand is in docs/runbook.md. The logs of this repository are
 * public: nothing here prints a row count, a name or an address.
 *
 *   tsx scripts/backup/cli.ts nightly          take a copy, restore it, compare, report to the watch
 *   tsx scripts/backup/cli.ts release          the database half of a release
 *   tsx scripts/backup/cli.ts restore [name]   restore a copy on this machine and leave it running
 */
import { prove, take } from "./backup";
import { liveUrl, open } from "./database";
import { release } from "./release";
import { blobStore, folderStore } from "./store";

const need = (name: string) => {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} is not set`);
  return v;
};

async function main() {
  const [command, name] = process.argv.slice(2);
  const password = need("BACKUP_ENCRYPTION_PASSWORD");
  const store = process.env.QD_BACKUP_FOLDER ? folderStore(process.env.QD_BACKUP_FOLDER) : blobStore(need("BLOB_READ_WRITE_TOKEN"));

  if (command === "restore") {
    const started = Date.now();
    const copy = await prove({ store, password, name });
    console.log(`Restored and compared in ${Math.round((Date.now() - started) / 1000)} seconds. The copy of ${copy.manifest.takenAt} runs at\n${copy.url}\nRemove it with: docker rm --force --volumes $(docker ps -q --filter name=qd-restore-)`);
    return;
  }

  const dbUrl = await liveUrl();
  const storageUrl = process.env.QD_STORAGE_URL ?? `https://${need("SUPABASE_PROJECT_REF")}.supabase.co`;
  if (command === "release") return release({ dbUrl, storageUrl, store, password, workdir: process.cwd() });
  if (command !== "nightly") throw new Error("Say nightly, release or restore");

  const copyName = await take({ dbUrl, storageUrl, store, password });
  console.log("Backup taken, locked and stored.");
  const started = Date.now();
  const copy = await prove({ store, password, name: copyName });
  await copy.remove();
  console.log(`Restored into an empty database in ${Math.round((Date.now() - started) / 1000)} seconds: every table has the same number of rows.`);

  const c = await open(dbUrl);
  try {
    await c.query("select private.beat('backup')");
    // The watch lives in the app. If the app itself stopped, or cannot send its emails, this job
    // fails, and GitHub sends the email instead.
    const { rows } = await c.query<{ app: boolean; mail: boolean }>(`select
      coalesce((select at > now() - interval '30 minutes' from private.heartbeats where name = 'app_watch'), false) as app,
      not exists (select 1 from private.alarms where cleared_at is null and emailed_at is null and first_at < now() - interval '1 hour') as mail`);
    if (!rows[0]!.app) throw new Error("The backup is good, but the every-minute job of the app has stopped");
    if (!rows[0]!.mail) throw new Error("The backup is good, but alarms are waiting that could not be emailed");
  } finally {
    await c.end();
  }
}

main().catch((e: Error) => {
  console.error(e.message);
  process.exit(1);
});
