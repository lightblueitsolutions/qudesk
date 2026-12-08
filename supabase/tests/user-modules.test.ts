/** Modules per user: role AND module (D-0138). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PERMISSION_GROUPS } from "@/lib/permissions/groups";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, type Org } from "./helpers";

let org: Org;
beforeAll(async () => { org = await makeOrg("modules"); });
afterAll(closeDb);

const perms = async (who: string) => (await as(who, (c) => c.query(`select private.my_permissions() p`))).rows[0].p as string[];

describe("user modules", () => {
  it("maps every grouped permission to its group, and the control group to none", async () => {
    const c = await db();
    for (const g of PERMISSION_GROUPS) {
      for (const k of g.keys) {
        const r = await c.query(`select private.permission_module($1) m`, [k]);
        expect([k, r.rows[0].m]).toEqual([k, g.id === "control" ? null : g.id]);
      }
    }
  });

  it("a new user starts with every module, and switching one off removes only that area", async () => {
    const desk = await makeUser(org, "front_desk_queue");
    const before = await perms(desk);
    expect(before).toContain("bookings.view");
    const all = (await (await db()).query(`select private.module_keys() k`)).rows[0].k as string[];
    await asCommit(org.adminId, (c) => c.query(`select public.set_user_modules($1, $2, $3)`, [cid(), desk, all.filter((m) => m !== "bookings")]));
    const after = await perms(desk);
    expect(after.filter((k) => k.startsWith("bookings."))).toEqual([]);
    expect(after).toEqual(before.filter((k) => !k.startsWith("bookings.")));
  });

  it("never grants what the role lacks, and keeps role-level keys with modules off", async () => {
    const viewer = await makeUser(org, "viewer");
    const before = await perms(viewer);
    await asCommit(org.adminId, (c) => c.query(`select public.set_user_modules($1, $2, '{}')`, [cid(), viewer]));
    const all = (await (await db()).query(`select private.module_keys() k`)).rows[0].k as string[];
    await asCommit(org.adminId, (c) => c.query(`select public.set_user_modules($1, $2, $3)`, [cid(), viewer, all]));
    expect((await perms(viewer)).sort()).toEqual(before.sort());
    const desk = await makeUser(org, "front_desk_queue");
    const role = (await perms(desk)).filter((k) => ["caps.override", "events.correct", "tags.assign"].includes(k));
    await asCommit(org.adminId, (c) => c.query(`select public.set_user_modules($1, $2, '{}')`, [cid(), desk]));
    expect((await perms(desk)).sort()).toEqual(role.sort());
  });

  it("refuses unknown modules and callers without users.edit", async () => {
    const desk = await makeUser(org, "front_desk");
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.set_user_modules($1, $2, '{nope}')`, [cid(), desk])))).toBe("invalid_setting");
    expect(await errorOf(as(desk, (c) => c.query(`select public.set_user_modules($1, $2, '{}')`, [cid(), org.adminId])))).toBe("forbidden");
  });
});
