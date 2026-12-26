/**
 * The company wall around uploaded files, on Supabase's own storage tables (D-0268). A stand-in
 * database has no storage policies, so this runs on the local stack only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, closeDb, db, makeOrg, makeUser, type Org } from "../../supabase/tests/helpers";

let a: Org;
let b: Org;
let desk: string;
const file = (bucket: string, org: Org, n: string) => [bucket, `${org.entityId}/${n}.png`];
/** Adds a file row as the person and takes it back; the answer is what the database said. */
const add = (user: string, [bucket, name]: string[]) => as(user, async (c) => {
  await c.query(`insert into storage.objects (bucket_id, name, owner_id) values ($1, $2, $3)`, [bucket, name, user]);
  return "added";
}).catch((e: Error) => e.message);

beforeAll(async () => {
  a = await makeOrg("filesa");
  b = await makeOrg("filesb");
  desk = await makeUser(a, "front_desk");
  await (await db()).query(`insert into storage.objects (bucket_id, name) values ($1, $2), ($3, $4)`, [...file("brand", b, "logo"), ...file("voice", b, "clip")]);
});
afterAll(async () => {
  const c = await db();
  await c.query(`begin`);
  await c.query(`set local storage.allow_delete_query = 'true'`);
  await c.query(`delete from storage.objects where name like $1 or name like $2`, [`${a.entityId}/%`, `${b.entityId}/%`]);
  await c.query(`commit`);
  await closeDb();
});

describe("uploaded files", () => {
  it.each(["brand", "voice"])("%s: a Super Admin adds files to their own organisation's folder only", async (bucket) => {
    expect(await add(a.adminId, file(bucket, a, "x"))).toBe("added");
    expect(await add(a.adminId, file(bucket, b, "x"))).toMatch(/row-level security/);
    expect(await add(a.adminId, [bucket, "x.png"])).toMatch(/row-level security/);
  });

  it.each(["brand", "voice"])("%s: staff without the right add nothing, not even at home", async (bucket) => {
    expect(await add(desk, file(bucket, a, "y"))).toMatch(/row-level security/);
  });

  it.each(["brand", "voice"])("%s: a Super Admin sees and removes the files of their own organisation only", async (bucket) => {
    await (await db()).query(`insert into storage.objects (bucket_id, name) values ($1, $2)`, file(bucket, a, "own"));
    const seen = await as(a.adminId, async (c) => (await c.query(`select name from storage.objects where bucket_id = $1`, [bucket])).rows.map((r) => r.name));
    expect(seen).toEqual([`${a.entityId}/own.png`]);
    const remove = (user: string, org: Org) => as(user, async (c) => {
      await c.query(`set local storage.allow_delete_query = 'true'`);
      return (await c.query(`delete from storage.objects where bucket_id = $1 and name like $2`, [bucket, `${org.entityId}/%`])).rowCount;
    });
    expect([await remove(a.adminId, a), await remove(a.adminId, b), await remove(desk, a)]).toEqual([1, 0, 0]);
  });

  it("nobody signed in adds, changes or removes a file of the app itself (D-0401)", async () => {
    await (await db()).query(`insert into storage.objects (bucket_id, name) values ('app-files', $1)`, [`${b.entityId}/x.qdv`]);
    for (const who of [a.adminId, b.adminId, desk]) {
      expect(await add(who, ["app-files", "voice/en-0000000000000000.qdv"])).toMatch(/row-level security/);
      expect(await add(who, ["app-files", `${a.entityId}/x.qdv`])).toMatch(/row-level security/);
      const touched = await as(who, async (c) => {
        await c.query(`set local storage.allow_delete_query = 'true'`);
        return [(await c.query(`update storage.objects set name = 'voice/taken' where bucket_id = 'app-files'`)).rowCount, (await c.query(`delete from storage.objects where bucket_id = 'app-files'`)).rowCount];
      });
      expect(touched).toEqual([0, 0]);
    }
  });

  it("nobody changes a file of another organisation or takes it over", async () => {
    const left = await as(a.adminId, async (c) => {
      await c.query(`set local storage.allow_delete_query = 'true'`);
      const gone = await c.query(`delete from storage.objects where name like $1`, [`${b.entityId}/%`]);
      const changed = await c.query(`update storage.objects set name = $2 where name like $1`, [`${b.entityId}/%`, `${a.entityId}/taken.png`]);
      return [gone.rowCount, changed.rowCount];
    });
    expect(left).toEqual([0, 0]);
  });
});
