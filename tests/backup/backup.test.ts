/**
 * Backup, restore and release on the real local Supabase stack (D-0262, D-0263): what the
 * nightly job and a release do, with a folder in place of the store outside.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prove, take } from "../../scripts/backup/backup";
import { countRows, differences, open, type Counts } from "../../scripts/backup/database";
import { lock, unlock } from "../../scripts/backup/lock";
import { release } from "../../scripts/backup/release";
import { folderStore } from "../../scripts/backup/store";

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
  });
  await fetch(`${storageUrl}/storage/v1/object/brand/${uploaded}`, { method: "DELETE", headers: { apikey: key } });
  fs.rmSync(root, { recursive: true, force: true });
});

describe("the nightly copy", () => {
  it("opens with the password into an empty database where every table has the same number of rows", async () => {
    const before = await live(countRows);
    const name = await take({ dbUrl, storageUrl, store, password, now: new Date("2026-12-27T22:43:00Z") });
    expect(name).toBe("daily/2026-12-27T224300Z.tar.gpg");
    locked = path.join(root, "store", name);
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

  it("keeps 30 days of copies, and the first copy of each month for 12 months", async () => {
    await take({ dbUrl, storageUrl, store, password, now: new Date("2026-12-28T22:43:00Z") });
    await take({ dbUrl, storageUrl, store, password, now: new Date("2027-01-01T22:43:00Z") });
    expect(await store.names("daily/")).toHaveLength(3);
    expect(await store.names("monthly/")).toEqual(["monthly/2026-12.tar.gpg", "monthly/2027-01.tar.gpg"]);
    const days = (n: string) => fs.readFileSync(path.join(root, "store", `${n}.days`), "utf8");
    expect([days("daily/2026-12-28T224300Z.tar.gpg"), days("monthly/2026-12.tar.gpg")]).toEqual(["30", "366"]);
  });

  it("refuses a short password", async () => {
    await expect(lock(root, path.join(root, "x.gpg"), "short")).rejects.toThrow(/BACKUP_ENCRYPTION_PASSWORD/);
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
  const go = (workdir: string) => release({ dbUrl, storageUrl, store: folderStore(path.join(root, "releases")), password, workdir, log: (l) => lines.push(l) });

  it("stops at a database change that fails, before the live database is touched", async () => {
    const before = await live(countRows);
    const dir = version("bad", "update private.backup_test set note = 'changed';\nselect 1 / 0;");
    await expect(go(dir)).rejects.toThrow(/supabase/);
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
      await go(dir);
      expect(lines.map((l) => l[0])).toEqual(["1", "2", "3", "4"]);
      expect(await live(async (c) => (await c.query(`select extra from private.backup_test`)).rows)).toEqual([{ extra: null }]);
    } finally {
      await live((c) => c.query(`delete from supabase_migrations.schema_migrations where version = '29990101000100'`));
    }
  });
});
