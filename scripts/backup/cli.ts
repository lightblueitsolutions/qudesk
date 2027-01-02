/**
 * Backup, restore and release (D-0262, D-0263). Only `awake` runs for now
 * (.github/workflows/watch-app.yml): the rest waits until the owner wants a store for the copies
 * (D-0272). The restore by hand is in docs/runbook.md. The logs of this repository are public: nothing here prints a row count, a name or an address.
 *
 *   tsx scripts/backup/cli.ts nightly          take a copy, restore it, compare, report to the watch
 *                                              (QD_ONLY_IF_OLD=1: only when the last one is over 18 hours old)
 *   tsx scripts/backup/cli.ts awake            is the app, which sends every other alarm, itself awake
 *   tsx scripts/backup/cli.ts ends             does the store give every copy its last day
 *   tsx scripts/backup/cli.ts release          the database half of a release
 *   tsx scripts/backup/cli.ts restore [name]   restore a copy on this machine and leave it running
 */
import { ends, prove } from "./backup";
import { liveUrl } from "./database";
import { awake, nightly } from "./nightly";
import { release } from "./release";
import { safeMessage } from "./run";
import { bucketStore, folderStore } from "./store";

const need = (name: string) => {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`${name} is not set`);
  return v;
};

const address = () => {
  const v = need("R2_ENDPOINT");
  if (!v.startsWith("https://")) throw new Error("R2_ENDPOINT must begin with https://");
  return v;
};

async function main() {
  const [command, name] = process.argv.slice(2);
  if (command === "awake") return awake(await liveUrl());
  const store = process.env.QD_BACKUP_FOLDER ? folderStore(process.env.QD_BACKUP_FOLDER) : bucketStore({ endpoint: address(), bucket: "qudesk-backups", keyId: need("R2_ACCESS_KEY_ID"), secret: need("R2_SECRET_ACCESS_KEY") });
  if (command === "ends") return ends(store).then(() => console.log("Every copy in the store has its last day."));
  const password = need("BACKUP_ENCRYPTION_PASSWORD");

  if (command === "restore") {
    const started = Date.now();
    const copy = await prove({ store, password, name });
    console.log(`Restored and compared in ${Math.round((Date.now() - started) / 1000)} seconds. The copy of ${copy.manifest.takenAt} runs at\n${copy.url}\nRemove it with: docker rm --force --volumes $(docker ps -q --filter name=qd-restore-)`);
    return;
  }

  const dbUrl = await liveUrl();
  const storageUrl = process.env.QD_STORAGE_URL ?? `https://${need("SUPABASE_PROJECT_REF")}.supabase.co`;
  if (command === "release") return release({ dbUrl, storageUrl, store, password, workdir: process.cwd() });
  if (command !== "nightly") throw new Error("Say nightly, awake, ends, release or restore");

  await nightly({ dbUrl, storageUrl, store, password, onlyIfOld: process.env.QD_ONLY_IF_OLD === "1" });
}

main().catch((e: unknown) => {
  console.error(safeMessage(e));
  process.exit(1);
});
