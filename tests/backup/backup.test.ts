/**
 * Backup, restore and release on the real local Supabase stack (D-0262, D-0263): what the
 * nightly job and a release do, with a folder in place of the store outside. The store's own
 * code runs against the stack's S3 interface, the one Cloudflare R2 speaks (D-0271).
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inTemp, prove, save, takeProven } from "../../scripts/backup/backup";
import { countRows, differences, open, withTurn, type Counts } from "../../scripts/backup/database";
import { lock, unlock } from "../../scripts/backup/lock";
import { release } from "../../scripts/backup/release";
import { awake, nightly } from "../../scripts/backup/nightly";
import { bucketStore, folderStore, type Store } from "../../scripts/backup/store";

const dbUrl = process.env.E2E_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const storageUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const key = process.env.SUPABASE_SECRET_KEY!;
const password = randomBytes(24).toString("base64");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "qd-test-"));
const store = folderStore(path.join(root, "store"));
/** A made-up name that must be found in the open copy and never in the locked one. */
const MARK = "Fixture Marker Meera";
const uploaded = `backup-test/${randomBytes(6).toString("hex")}.txt`;
let locked: string;

const live = async <T>(fn: (c: Awaited<ReturnType<typeof open>>) => Promise<T>) => {
  const c = await open(dbUrl);
  try { return await fn(c); } finally { await c.end(); }
};
/** The live side keeps working during a test, so tables that fill by themselves are left out. */
const steady = (c: Counts) => Object.fromEntries(Object.entries(c).filter(([t]) => !/^(cron|realtime|auth)\.|^private\.(heartbeats|alarms|job_failures)/.test(t)));

beforeAll(async () => {
  expect(key, "SUPABASE_SECRET_KEY of the local stack").toBeTruthy();
  await live(async (c) => {
    await c.query(`create table if not exists private.backup_test (note text)`);
    await c.query(`insert into private.backup_test values ($1)`, [MARK]);
    // Two things the hosted project has and the local stack has not.
    await c.query(`create or replace function public.backup_test_trigger() returns event_trigger language plpgsql as 'begin end'`);
    await c.query(`create event trigger backup_test_trigger on ddl_command_end when tag in ('CREATE TABLE') execute function public.backup_test_trigger()`);
    await c.query(`create publication backup_test_publication for table realtime.messages`);
    // An extension that keeps rows for itself, which no dump holds.
    await c.query(`create extension if not exists pg_net`);
    await c.query(`insert into net._http_response (id, status_code) values (-1, 200)`);
  });
  const res = await fetch(`${storageUrl}/storage/v1/object/brand/${uploaded}`, { method: "POST", headers: { apikey: key, "content-type": "image/png" }, body: MARK });
  expect(res.status, await res.text()).toBe(200);
});
afterAll(async () => {
  await live(async (c) => {
    await c.query(`drop table if exists private.backup_test`);
    await c.query(`drop event trigger if exists backup_test_trigger`);
    await c.query(`drop function if exists public.backup_test_trigger()`);
    await c.query(`drop publication if exists backup_test_publication`);
    await c.query(`drop extension if exists pg_net`);
  });
  await fetch(`${storageUrl}/storage/v1/object/brand/${uploaded}`, { method: "DELETE", headers: { apikey: key } });
  fs.rmSync(root, { recursive: true, force: true });
});

describe("the nightly copy", () => {
  it("opens with the password into an empty database where every table has the same number of rows", async () => {
    const before = await live(countRows);
    const first = await takeProven({ dbUrl, storageUrl, store, password, now: new Date("2026-12-27T22:43:00Z") });
    await first.remove();
    expect(first.name).toBe("daily/2026-12-27T224300Z.tar.gpg");
    expect(first.manifest.missing).toEqual([]);
    expect(Object.keys(before).filter((t) => t.startsWith("net."))).toEqual([]);
    locked = path.join(root, "store", first.name);
    const copy = await prove({ store, password });
    try {
      expect(Object.keys(copy.manifest.rows).length).toBeGreaterThan(80);
      expect(copy.manifest.files.map((f) => f.name)).toContain(uploaded);
      const c = await open(copy.url);
      try {
        const rows = await countRows(c);
        expect(differences(steady(before), steady(rows))).toEqual([]);
        expect((await c.query(`select note from private.backup_test`)).rows).toEqual([{ note: MARK }]);
        expect((await c.query(`select count(*)::int n from private.audit_chain_breaks()`)).rows).toEqual([{ n: 0 }]);
      } finally {
        await c.end();
      }
    } finally {
      await copy.remove();
    }
  });

  it("shows nothing without the password", async () => {
    const bytes = fs.readFileSync(locked);
    for (const text of [MARK, "PGDMP", "manifest", "public.visits", "backup_test"]) expect(bytes.includes(text), text).toBe(false);
    expect(() => execFileSync("tar", ["-tf", locked], { stdio: "pipe" })).toThrow();
    await expect(unlock(locked, path.join(root, "wrong"), `${password}x`)).rejects.toThrow(/gpg/);
    expect(fs.readdirSync(path.join(root, "wrong"))).toEqual([]);
    await expect(prove({ store, password: "x".repeat(30) })).rejects.toThrow(/gpg/);
  });

  it("refuses a copy that was changed on the way", async () => {
    const bytes = fs.readFileSync(locked);
    bytes[Math.floor(bytes.length / 2)]! ^= 1;
    const bad = path.join(root, "changed.gpg");
    fs.writeFileSync(bad, bytes);
    await expect(unlock(bad, path.join(root, "changed"), password)).rejects.toThrow(/gpg/);
  });

  it("keeps a copy for the month only after it was proven, and restores the newest proven one", async () => {
    const days = (n: string) => fs.readFileSync(path.join(root, "store", `${n}.days`), "utf8");
    expect(await store.names("monthly/")).toEqual(["monthly/2026-12.tar.gpg"]);
    // The store hands back something else than it was given: the proof fails.
    const broken: Store = { ...store, get: async (_, file) => fs.writeFileSync(file, "x") };
    await expect(takeProven({ dbUrl, storageUrl, store: broken, password, now: new Date("2027-01-01T22:43:00Z") })).rejects.toThrow(/gpg/);
    expect(await store.names("daily/")).toContain("daily/2027-01-01T224300Z.tar.gpg");
    expect(await store.names("monthly/")).toEqual(["monthly/2026-12.tar.gpg"]);
    expect(await store.names("proven/")).toEqual(["proven/2026-12-27T224300Z.gpg"]);
    const copy = await prove({ store, password });
    await copy.remove();
    expect(copy.manifest.files.map((f) => f.name)).toContain(uploaded);
    await (await takeProven({ dbUrl, storageUrl, store, password, now: new Date("2027-01-02T22:43:00Z") })).remove();
    expect(await store.names("monthly/")).toEqual(["monthly/2026-12.tar.gpg", "monthly/2027-01.tar.gpg"]);
    expect([days("daily/2026-12-27T224300Z.tar.gpg"), days("proven/2026-12-27T224300Z.gpg"), days("monthly/2026-12.tar.gpg")]).toEqual(["30", "30", "366"]);
  });

  it("goes on when a record has no file, and says which", async () => {
    const lost = `backup-test/lost-${randomBytes(4).toString("hex")}.png`;
    await live((c) => c.query(`insert into storage.objects (bucket_id, name) values ('brand', $1)`, [lost]));
    // What the hosted store says; the local one, which keeps files on disk, says 500.
    const real = globalThis.fetch;
    globalThis.fetch = async (...a) => String(a[0]).includes(lost) ? Response.json({ statusCode: "404", error: "not_found", code: "NoSuchKey" }, { status: 400 }) : real(...a);
    try {
      const copy = await takeProven({ dbUrl, storageUrl, store, password, now: new Date("2027-01-03T22:43:00Z") });
      await copy.remove();
      expect(copy.manifest.missing).toEqual([{ bucket: "brand", name: lost }]);
      expect(copy.manifest.files.map((f) => f.name)).toContain(uploaded);
    } finally {
      globalThis.fetch = real;
      await live(async (c) => {
        await c.query("begin");
        await c.query("set local storage.allow_delete_query = 'true'");
        await c.query("delete from storage.objects where name = $1", [lost]);
        await c.query("commit");
      });
    }
  });

  it("waits for its turn: one backup or release at a time", async () => {
    await withTurn(dbUrl, async () => {
      await expect(withTurn(dbUrl, async () => "in", 50)).rejects.toThrow(/still running/);
    });
    expect(await withTurn(dbUrl, async () => "in", 50)).toBe("in");
    // The connection that holds the turn is cut: the work learns it before its next big step.
    await expect(withTurn(dbUrl, async (mine) => {
      await mine();
      await live((c) => c.query(`select pg_terminate_backend(pid) from pg_locks where locktype = 'advisory' and granted and pid <> pg_backend_pid()
        and objid = (hashtext('qudesk backup or release')::bigint & 4294967295)::oid`));
      await mine();
    }, 50)).rejects.toThrow(/turn was lost/);
  });

  it("does not call a copy good when not one uploaded file could be read", async () => {
    const real = globalThis.fetch;
    try {
      globalThis.fetch = async () => Response.json({ message: "no Route matched" }, { status: 404 });
      await expect(inTemp((dir) => save(dbUrl, storageUrl, dir))).rejects.toThrow(/could not be read \(404\)/);
      globalThis.fetch = async () => Response.json({ code: "NoSuchKey" }, { status: 400 });
      await expect(inTemp((dir) => save(dbUrl, storageUrl, dir))).rejects.toThrow(/Not one uploaded file/);
    } finally {
      globalThis.fetch = real;
    }
  }, 60_000);

  it("holds no table while it fetches the uploaded files", async () => {
    const real = globalThis.fetch;
    let held = -1;
    globalThis.fetch = async (...a) => {
      if (held < 0) held = await live(async (c) => (await c.query(`select count(*)::int n from pg_locks l join pg_class r on r.oid = l.relation where r.relname = 'visits' and l.pid <> pg_backend_pid() and l.mode = 'AccessShareLock'
        and exists (select 1 from pg_stat_activity a where a.pid = l.pid and a.state = 'idle in transaction')`)).rows[0].n);
      return real(...a);
    };
    try {
      await inTemp((dir) => save(dbUrl, storageUrl, dir));
    } finally {
      globalThis.fetch = real;
    }
    expect(held).toBe(0);
  });

  it("refuses a short password", async () => {
    await expect(lock(root, path.join(root, "x.gpg"), "short")).rejects.toThrow(/BACKUP_ENCRYPTION_PASSWORD/);
  });
});

describe("the nightly job", () => {
  const said: string[] = [];
  const night = (o: { onlyIfOld?: boolean; now?: string; store?: Store } = {}) => nightly({ dbUrl, storageUrl, store: o.store ?? folderStore(path.join(root, "nights")), password, onlyIfOld: o.onlyIfOld, now: o.now ? new Date(o.now) : undefined, log: (l) => said.push(l) });
  const rows = (sql: string) => live(async (c) => (await c.query(sql)).rows);
  const open_ = () => rows(`select key, detail ->> 'count' as count from private.alarms where kind = 'files_missing' and cleared_at is null order by id`);
  afterAll(() => live((c) => c.query(`delete from private.alarms where kind in ('files_missing', 'backup_test')`)));

  it("makes a copy when the last one is old, reports it, and then rests", async () => {
    await rows(`update private.heartbeats set at = now() - interval '19 hours' where name = 'backup'`);
    await night({ onlyIfOld: true });
    expect(await rows(`select at > now() - interval '1 minute' as fresh, max_gap = interval '36 hours' as gap from private.heartbeats where name = 'backup'`)).toEqual([{ fresh: true, gap: true }]);
    said.length = 0;
    await night({ onlyIfOld: true });
    expect(said).toEqual(["The last checked backup is less than 18 hours old. Nothing to do."]);
  });

  it("fails when old copies stay too long, after the new one is made, proven and reported, and on the runs between too", async () => {
    const asked: string[] = [];
    const store: Store = { ...folderStore(path.join(root, "kept")), wrongEnd: async (folder, days) => { asked.push(`${folder} ${days}`); return folder === "monthly/" ? "Kept too long" : null; } };
    await rows(`update private.heartbeats set at = now() - interval '19 hours' where name = 'backup'`);
    await expect(night({ onlyIfOld: true, store })).rejects.toThrow("Kept too long");
    expect(asked).toEqual(["daily/ 30", "proven/ 30", "monthly/ 366"]);
    expect(await store.names("proven/")).toHaveLength(1);
    expect(await rows(`select at > now() - interval '1 minute' as fresh from private.heartbeats where name = 'backup'`)).toEqual([{ fresh: true }]);
    await expect(night({ onlyIfOld: true, store })).rejects.toThrow("Kept too long");
    expect(await store.names("proven/")).toHaveLength(1);
  });

  it("tells of a lost file once, of another loss again, and closes the alarm when all is there", async () => {
    const real = globalThis.fetch;
    const lost = new Set<string>();
    globalThis.fetch = async (...a) => [...lost].some((l) => String(a[0]).includes(l)) ? Response.json({ code: "NoSuchKey" }, { status: 400 }) : real(...a);
    const add = async (n: string) => { lost.add(n); await rows(`insert into storage.objects (bucket_id, name) values ('brand', 'backup-test/${n}')`); };
    try {
      await add("gone-1.png");
      await night({ now: "2027-02-01T22:00:00Z" });
      await night({ now: "2027-02-02T22:00:00Z" });
      const first = await open_();
      expect(first.map((x) => x.count)).toEqual(["1"]);
      await add("gone-2.png");
      await night({ now: "2027-02-03T22:00:00Z" });
      const second = await open_();
      expect(second.map((x) => x.count)).toEqual(["2"]);
      expect(second[0].key).not.toBe(first[0].key);
    } finally {
      globalThis.fetch = real;
      await live(async (c) => {
        await c.query("begin");
        await c.query("set local storage.allow_delete_query = 'true'");
        await c.query("delete from storage.objects where name like 'backup-test/gone-%'");
        await c.query("commit");
      });
    }
    await night({ now: "2027-02-04T22:00:00Z" });
    expect(await open_()).toEqual([]);
  }, 120_000);

  it("fails when the app that sends the alarms is asleep or cannot send, and not for an alarm held back on purpose", async () => {
    await rows(`select private.beat('app_watch')`);
    await rows(`update private.alarms set cleared_at = now() where cleared_at is null`);
    await rows(`insert into private.alarms (kind, key, first_at) values ('backup_test', 'x', now() - interval '2 hours')`);
    await awake(dbUrl, () => {});
    await rows(`update private.alarms set given_at = now() where kind = 'backup_test'`);
    await expect(awake(dbUrl)).rejects.toThrow(/could not be emailed/);
    await rows(`update private.heartbeats set at = now() - interval '31 minutes' where name = 'app_watch'`);
    await expect(awake(dbUrl)).rejects.toThrow(/every-minute job of the app has stopped/);
  });
});

describe("a release", () => {
  /** This version's database files, plus one more change. */
  const version = (name: string, sql: string) => {
    const dir = path.join(root, name);
    fs.cpSync("supabase", path.join(dir, "supabase"), { recursive: true, filter: (f) => !f.includes(".temp") && !f.includes(".branches") });
    fs.writeFileSync(path.join(dir, "supabase/migrations/29990101000100_release_test.sql"), sql);
    return dir;
  };
  const lines: string[] = [];
  const go = (workdir: string, wrongEnd?: Store["wrongEnd"]) => release({ dbUrl, storageUrl, store: { ...folderStore(path.join(root, "releases")), ...(wrongEnd && { wrongEnd }) }, password, workdir, log: (l) => lines.push(l) });

  it("stops at a database change that fails, before the live database is touched", async () => {
    const before = await live(countRows);
    const dir = version("bad", `update private.backup_test set note = '${MARK}, 61) (changed';\ncreate unique index on private.backup_test ((left(note, 3)));\ninsert into private.backup_test values ('${MARK}, 61) (again');`);
    const said = await go(dir).then(() => "", (e: Error) => e.message);
    // The database quotes the row; the public log gets the file and the number of the error only.
    expect(said).toBe("supabase db stopped with code 1: in 29990101000100_release_test.sql, SQLSTATE 23505");
    expect(lines.map((l) => l[0])).toEqual(["1", "2"]);
    await live(async (c) => {
      expect(differences(steady(before), steady(await countRows(c)))).toEqual([]);
      expect((await c.query(`select note from private.backup_test`)).rows).toEqual([{ note: MARK }]);
      expect((await c.query(`select 1 from supabase_migrations.schema_migrations where version = '29990101000100'`)).rows).toEqual([]);
    });
  });

  it("stops at a change that loses records", async () => {
    const dir = version("losing", "alter table public.audit_logs disable trigger user;\ndelete from public.audit_logs;\nalter table public.audit_logs enable trigger user;");
    await live((c) => c.query(`select private.audit(null, 'test.release', 'test', 'x')`));
    await expect(go(dir)).rejects.toThrow(/Fewer rows than in the backup: public.audit_logs/);
    expect(await live(async (c) => (await c.query(`select count(*)::int n from public.audit_logs`)).rows[0].n)).toBeGreaterThan(0);
  });

  it("goes through backup, proof, copy, live and check in that order", async () => {
    lines.length = 0;
    const dir = version("good", "alter table private.backup_test add column extra int;");
    try {
      // Old copies that stay too long are told, and stop nothing.
      await go(dir, async (folder) => (folder === "daily/" ? "Kept too long" : null));
      expect(lines.map((l) => l[0])).toEqual(["1", "2", "3", "4", "N"]);
      expect(lines.at(-1)).toBe("Not a fault of this release: Kept too long.");
      expect(await live(async (c) => (await c.query(`select extra from private.backup_test`)).rows)).toEqual([{ extra: null }]);
    } finally {
      await live((c) => c.query(`delete from supabase_migrations.schema_migrations where version = '29990101000100'`));
    }
  });
});

describe("the store outside, over a real S3 interface", () => {
  const admin = (way: string, what: string, body?: unknown) =>
    fetch(`${storageUrl}/storage/v1/${what}`, { method: way, headers: { apikey: key, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const bucket = `copies-${randomBytes(4).toString("hex")}`;
  const names = ["daily/2026-12-27T224300Z.tar.gpg", "monthly/2026-12.tar.gpg", "proven/2026-12-27T224300Z.gpg"];
  const s3 = (secret = process.env.S3_SECRET!) => bucketStore({ endpoint: process.env.S3_URL!, bucket, keyId: process.env.S3_KEY_ID!, secret, region: process.env.S3_REGION });

  beforeAll(async () => {
    expect(process.env.S3_URL, "S3_URL of the local stack").toBeTruthy();
    expect((await admin("POST", "bucket", { name: bucket, id: bucket, public: false })).status).toBe(200);
  });
  // Gone before the next copy is taken: a private bucket stops a backup.
  afterAll(async () => {
    await admin("POST", `bucket/${bucket}/empty`, {});
    await admin("DELETE", `bucket/${bucket}`, {});
  });

  it("keeps, lists and gives back a copy byte for byte", async () => {
    const file = path.join(root, "random");
    fs.writeFileSync(file, randomBytes(3_000_000));
    for (const n of names) await s3().put(n, file, 30);
    expect(await s3().names("daily/")).toEqual([names[0]]);
    expect(await s3().names("proven/")).toEqual([names[2]]);
    expect(await s3().names("nothing/")).toEqual([]);
    const back = path.join(root, "random-back");
    await s3().get(names[0]!, back);
    expect(fs.readFileSync(back).equals(fs.readFileSync(file))).toBe(true);
    // The local stack has no rules that end a copy, and that is told.
    expect(await s3().wrongEnd("daily/", 30)).toBe("The backup store names no last day for the copies in daily/");
  });

  it("is refused with a wrong key, and the error says no more than that", async () => {
    await expect(s3("wrong").names("daily/")).rejects.toThrow(/^The backup store did not list its copies \(40[03](, [A-Za-z]+)?\)$/);
  });
});
