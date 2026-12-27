/** The profile photo (v8.1 §7.2, D-0465) and uploads nobody uses (D-0466). */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { removeUnusedFiles } from "@/lib/jobs/deletion";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, type Org } from "./helpers";

vi.mock("server-only", () => ({}));

let org: Org, other: Org;
const sql = async (text: string, args: unknown[] = []) => (await (await db()).query(text, args)).rows;
const jpeg = (n = 400) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, 7)]).toString("base64");
const save = async (user: string, photo: string | null, id = cid()) => (await asCommit(user, (c) => c.query(`select public.save_my_photo($1, $2) r`, [id, photo]))).rows[0].r as { version: string | null };
const mine = async (user: string) => (await as(user, (c) => c.query(`select public.my_photo() r`))).rows[0].r as string | null;

beforeAll(async () => {
  org = await makeOrg("photo"); other = await makeOrg("photo2");
  await sql(`create table if not exists storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text, created_at timestamptz default now())`);
});
afterAll(async () => { await sql(`drop table if exists storage.objects`); await closeDb(); });

describe("the profile photo", () => {
  it("is saved, shown to its owner only, replaced and removed, and the audit trail says so without the picture", async () => {
    const a = await save(org.adminId, jpeg());
    expect(a.version).toMatch(/^[0-9a-f-]{36}$/);
    expect(await mine(org.adminId)).toBe(jpeg());
    expect(await mine(other.adminId)).toBeNull();
    expect((await as(other.adminId, (c) => c.query(`select count(*)::int n from public.user_photos`))).rows[0].n).toBe(0);
    const shell = (await as(org.adminId, (c) => c.query(`select public.app_shell_context(null) r`))).rows[0].r;
    expect(shell.user.avatar_path).toBe(a.version);
    const b = await save(org.adminId, jpeg(900));
    expect(b.version).not.toBe(a.version);
    expect((await save(org.adminId, null)).version).toBeNull();
    expect(await mine(org.adminId)).toBeNull();
    const trail = await sql(`select action, diff from public.audit_logs where entity_id = $1 and action like 'users.photo%' order by seq`, [org.entityId]);
    expect(trail.map((x) => x.action)).toEqual(["users.photo_changed", "users.photo_changed", "users.photo_removed"]);
    expect(JSON.stringify(trail)).not.toContain(jpeg().slice(0, 20));
  });
  it("goes when the person leaves", async () => {
    await save(org.adminId, jpeg());
    await sql(`update public.users set status = 'deactivated' where id = $1`, [org.adminId]);
    expect(await sql(`select 1 from public.user_photos where user_id = $1`, [org.adminId])).toEqual([]);
    expect(await sql(`update public.users set status = 'active' where id = $1 returning avatar_path`, [org.adminId])).toEqual([{ avatar_path: null }]);
  });
  it("takes a small JPEG and nothing else", async () => {
    expect(await errorOf(save(org.adminId, Buffer.from("<svg onload=alert(1)>").toString("base64")))).toBe("invalid_photo");
    expect(await errorOf(save(org.adminId, "not base64 !"))).toBe("invalid_photo");
    expect(await errorOf(save(org.adminId, ""))).toBe("invalid_photo");
    expect(await errorOf(save(org.adminId, jpeg(200_000)))).toBe("invalid_photo");
  });
});

describe("uploads nobody uses", () => {
  it("are listed a day after the upload; a file in use, a new one and those from before this rule are not", async () => {
    const f = (e: string, ext = "png") => `${e}/${crypto.randomUUID()}.${ext}`;
    const used = f(org.entityId), spare = f(org.entityId), fresh = f(org.entityId), before = f(org.entityId), clip = f(org.entityId, "mp3"), gone = f(org.entityId, "mp3");
    await sql(`update private.app_config set value = (now() - interval '10 days')::text where key = 'uploads_checked_from'`);
    await sql(`update public.locations set logo_path = $2 where id = $1`, [org.locationId, used]);
    await sql(`insert into public.voice_clips (entity_id, language, clip_key, storage_path, created_by, deleted_at) values ($1, 'en', 'n/1', $2, $4, null), ($1, 'en', 'n/2', $3, $4, now())`, [org.entityId, clip, gone, org.adminId]);
    await sql(`insert into storage.objects (bucket_id, name, created_at) select b, n, now() - a from unnest($1::text[], $2::text[], $3::interval[]) x (b, n, a)`,
      [["brand", "brand", "brand", "brand", "voice", "voice", "voice"], [used, spare, fresh, before, clip, gone, "system/en/1.mp3"], ["2 days", "2 days", "1 hour", "20 days", "2 days", "2 days", "2 days"]]);
    const listed = (await sql(`select public.job_unused_files() r`))[0].r as { bucket: string; name: string }[];
    expect(listed.map((x) => `${x.bucket}/${x.name}`).sort()).toEqual([`brand/${spare}`, `voice/${gone}`].sort());
    const removed: string[] = [];
    const service = {
      rpc: async (fn: string, a: { p_files?: unknown } = {}) => ({ data: (await sql(`select public.${fn}(${a.p_files ? "$1" : ""}) r`, a.p_files ? [JSON.stringify(a.p_files)] : []))[0]!.r, error: null }),
      storage: { from: (bucket: string) => ({ remove: async (names: string[]) => {
        if (bucket === "voice") return { error: new Error("no answer") }; // kept on the list for the next minute
        removed.push(...names); return { error: null };
      } }) },
    };
    expect(await removeUnusedFiles(service as never)).toBe(1);
    expect(removed).toEqual([spare]);
    const trail = await sql(`select diff from public.audit_logs where entity_id = $1 and action = 'files.unused_removed'`, [org.entityId]);
    expect(trail.map((x) => x.diff)).toEqual([{ files: 1 }]);
  });
  it("a signed-in person cannot call the job", async () => {
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.job_unused_files()`)))).toMatch(/permission denied/);
  });
});
