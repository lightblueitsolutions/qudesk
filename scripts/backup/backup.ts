import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { countRows, differences, IMAGE, isLocal, open, type Counts } from "./database";
import { lock, unlock } from "./lock";
import { run } from "./run";
import type { Store } from "./store";

export const DAILY_DAYS = 30;
export const MONTHLY_DAYS = 366;

type SavedFile = { bucket: string; name: string; sha256: string };
export type Manifest = { takenAt: string; rows: Counts; roles: string[]; files: SavedFile[] };

const sha256 = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
export async function inTemp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qd-backup-"));
  fs.chmodSync(dir, 0o700);
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The whole database and every uploaded file, with the row counts of the same moment. */
export async function save(dbUrl: string, storageUrl: string, dir: string): Promise<Manifest> {
  const c = await open(dbUrl);
  try {
    // One frozen view of the database: the counts and the copy show the same moment.
    await c.query("begin isolation level repeatable read read only");
    const [{ id: snapshot, at }] = (await c.query<{ id: string; at: Date }>("select pg_export_snapshot() as id, now() as at")).rows as [{ id: string; at: Date }];
    const rows = await countRows(c);
    const roles = (await c.query<{ r: string }>(`select rolname as r from pg_roles where rolname !~ '^pg_' order by 1`)).rows.map((x) => x.r);
    const objects = (await c.query<{ bucket: string; name: string; public: boolean }>(
      `select o.bucket_id as bucket, o.name, b.public from storage.objects o join storage.buckets b on b.id = o.bucket_id order by 1, 2`)).rows;

    const u = new URL(dbUrl);
    await run("docker", ["run", "--rm", "--network", "host", "--user", `${process.getuid?.() ?? 0}`, "-v", `${dir}:/copy`,
      "-e", "PGHOST", "-e", "PGPORT", "-e", "PGUSER", "-e", "PGPASSWORD", "-e", "PGDATABASE", "-e", "PGSSLMODE",
      "--entrypoint", "pg_dump", IMAGE, "--format=custom", `--snapshot=${snapshot}`, "--file=/copy/db.dump"], {
      env: { PGHOST: u.hostname, PGPORT: u.port || "5432", PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: u.pathname.slice(1), PGSSLMODE: isLocal(dbUrl) ? "disable" : "require" },
    });

    fs.mkdirSync(path.join(dir, "files"));
    const files: SavedFile[] = [];
    for (const [i, o] of objects.entries()) {
      // Every bucket is public today. A private one needs its own way in, so it stops the backup here.
      if (!o.public) throw new Error(`The bucket ${o.bucket} is private and its files are not in the backup yet`);
      const res = await fetch(`${storageUrl}/storage/v1/object/public/${encodeURIComponent(o.bucket)}/${o.name.split("/").map(encodeURIComponent).join("/")}`);
      if (!res.ok) throw new Error(`An uploaded file of the bucket ${o.bucket} could not be read (${res.status})`);
      const to = path.join(dir, "files", String(i));
      fs.writeFileSync(to, Buffer.from(await res.arrayBuffer()));
      files.push({ bucket: o.bucket, name: o.name, sha256: sha256(to) });
    }
    const manifest: Manifest = { takenAt: at.toISOString(), rows, roles, files };
    fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 1));
    return manifest;
  } finally {
    await c.end();
  }
}

/** Saves, locks and stores one copy. The first copy of a month is also kept for 12 months. */
export async function take(o: { dbUrl: string; storageUrl: string; store: Store; password: string; now?: Date }): Promise<string> {
  const at = (o.now ?? new Date()).toISOString();
  return inTemp(async (tmp) => {
    const dir = path.join(tmp, "copy");
    fs.mkdirSync(dir);
    await save(o.dbUrl, o.storageUrl, dir);
    const file = path.join(tmp, "copy.gpg");
    await lock(dir, file, o.password);
    const name = `daily/${at.slice(0, 19).replaceAll(":", "")}Z.tar.gpg`;
    await o.store.put(name, file, DAILY_DAYS);
    const month = `monthly/${at.slice(0, 7)}.tar.gpg`;
    if (!(await o.store.names("monthly/")).includes(month)) await o.store.put(month, file, MONTHLY_DAYS);
    return name;
  });
}

export type Copy = { url: string; manifest: Manifest; remove: () => Promise<void> };

/**
 * Restores a copy into an empty private database on this machine and compares every table
 * and every file with the copy's own list. It never connects to the live database.
 */
export async function prove(o: { store: Store; password: string; name?: string }): Promise<Copy> {
  const name = o.name ?? (await o.store.names("daily/")).at(-1);
  if (!name) throw new Error("The store holds no copy");
  return inTemp(async (tmp) => {
    const file = path.join(tmp, "copy.gpg");
    await o.store.get(name, file);
    const dir = path.join(tmp, "copy");
    await unlock(file, dir, o.password);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")) as Manifest;
    for (const [i, f] of manifest.files.entries())
      if (sha256(path.join(dir, "files", String(i))) !== f.sha256) throw new Error(`A file of the bucket ${f.bucket} differs from the original`);

    const box = `qd-restore-${randomBytes(4).toString("hex")}`;
    const password = randomBytes(24).toString("hex");
    const remove = async () => void (await run("docker", ["rm", "--force", "--volumes", box]).catch(() => {}));
    try {
      // The copy's scheduled jobs must not run here, or they would change what is being compared.
      await run("docker", ["run", "--detach", "--name", box, "--publish", "127.0.0.1::5432", "-e", "POSTGRES_PASSWORD", IMAGE, "postgres",
        "-c", "config_file=/etc/postgresql/postgresql.conf", "-c", "cron.database_name=restored", "-c", "cron.launch_active_jobs=off"], { env: { POSTGRES_PASSWORD: password } });
      const psql = (db: string, input: string) => run("docker", ["exec", "-i", box, "psql", "-q", "-U", "supabase_admin", "-d", db, "-v", "ON_ERROR_STOP=1"], { input });
      for (let i = 0; ; i++) {
        // Over the network address, which the image opens only after its own preparation is done.
        const up = await run("docker", ["exec", box, "pg_isready", "-h", "127.0.0.1", "-U", "supabase_admin"]).then(() => true, () => false);
        if (up) break;
        if (i > 90) throw new Error("The private database did not start");
        await new Promise((r) => setTimeout(r, 1000));
      }
      await psql("postgres", manifest.roles.map((r) => `do $x$ begin if to_regrole('"${r.replaceAll('"', "")}"') is null then create role "${r.replaceAll('"', "")}" nologin; end if; end $x$;`).join("\n"));
      await psql("postgres", "create database restored template template0 owner postgres;");
      await run("docker", ["cp", path.join(dir, "db.dump"), `${box}:/tmp/db.dump`]);
      // Supabase lets `postgres` own an event trigger; plain Postgres wants its owner to be a
      // superuser at the moment it is made, so it is one for the length of the restore only.
      await psql("postgres", "alter role postgres superuser;");
      await run("docker", ["exec", box, "pg_restore", "-U", "supabase_admin", "-d", "restored", "--exit-on-error", "/tmp/db.dump"]);
      await psql("postgres", "alter role postgres nosuperuser;");

      const port = (await run("docker", ["port", box, "5432/tcp"])).trim().split("\n")[0]!.split(":").at(-1);
      const url = `postgresql://postgres:${password}@127.0.0.1:${port}/restored`;
      const c = await open(url);
      const found = await countRows(c).finally(() => c.end());
      const wrong = differences(manifest.rows, found);
      if (wrong.length) throw new Error(`The restored copy differs from the original in: ${wrong.join(", ")}`);
      return { url, manifest, remove };
    } catch (e) {
      await remove();
      throw e;
    }
  });
}
