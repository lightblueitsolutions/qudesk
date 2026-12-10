/** Modules per user and per location, stored as exclusions (D-0138, D-0150; LBIT v4.1 §6.4). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PERMISSION_GROUPS } from "@/lib/permissions/groups";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, type Org } from "./helpers";

let org: Org;
let second: string;
beforeAll(async () => {
  org = await makeOrg("modules");
  const r = await asCommit(org.adminId, (c) => c.query(`select public.create_location($1, $2::jsonb) r`,
    [cid(), { name: "Second site", phone: "+914840003333", email: "second@example.invalid" }]));
  second = r.rows[0].r.id ?? r.rows[0].r.location_id;
});
afterAll(closeDb);

const perms = async (who: string) => (await as(who, (c) => c.query(`select private.my_permissions() p`))).rows[0].p as string[];
const permsAt = async (who: string, loc: string) => (await as(who, (c) => c.query(`select public.app_shell_context($1) -> 'permissions' p`, [loc]))).rows[0].p as string[];
const exclude = (user: string, loc: string, mods: string[]) =>
  asCommit(org.adminId, (c) => c.query(`select public.set_user_location_modules($1, $2, $3, $4)`, [cid(), user, loc, mods]));

describe("user modules per location", () => {
  it("maps every grouped permission to its group, and the control group to none", async () => {
    const c = await db();
    for (const g of PERMISSION_GROUPS) {
      for (const k of g.keys) {
        const r = await c.query(`select private.permission_module($1) m`, [k]);
        expect([k, r.rows[0].m]).toEqual([k, g.id === "control" ? null : g.id]);
      }
    }
  });

  it("a new user has every module; an exclusion removes only that area at that location", async () => {
    const desk = await makeUser(org, "front_desk_queue", [org.locationId, second]);
    const before = await perms(desk);
    expect(before).toContain("bookings.view");
    await exclude(desk, org.locationId, ["bookings"]);
    expect((await permsAt(desk, org.locationId)).filter((k) => k.startsWith("bookings."))).toEqual([]);
    expect(await permsAt(desk, second)).toContain("bookings.view");
    // Organisation-wide it is still on, because one location has it.
    expect(await perms(desk)).toContain("bookings.view");
    await exclude(desk, second, ["bookings"]);
    expect((await perms(desk)).filter((k) => k.startsWith("bookings."))).toEqual([]);
  });

  it("refuses a write at a location where the module is excluded", async () => {
    const mgr = await makeUser(org, "branch_manager", [org.locationId, second]);
    await exclude(mgr, org.locationId, ["setup"]);
    const hall = (loc: string) => as(mgr, (c) => c.query(`select public.save_hall($1, $2, null, '{"name":"Side","seats":5}'::jsonb)`, [cid(), loc]));
    expect(await errorOf(hall(org.locationId))).toBe("module_excluded");
    expect(await errorOf(hall(second))).toBe("no error");
  });

  it("never grants what the role lacks, and keeps role-level keys with every module off", async () => {
    const viewer = await makeUser(org, "viewer");
    const before = await perms(viewer);
    await exclude(viewer, org.locationId, []);
    expect((await perms(viewer)).sort()).toEqual(before.sort());
    const desk = await makeUser(org, "front_desk_queue");
    const roleOnly = (await perms(desk)).filter((k) => ["caps.override", "events.correct", "tags.assign"].includes(k));
    const all = (await (await db()).query(`select private.module_keys() k`)).rows[0].k as string[];
    await exclude(desk, org.locationId, all);
    expect((await perms(desk)).sort()).toEqual(roleOnly.sort());
  });

  it("refuses unknown modules, other locations and callers without users.edit", async () => {
    const desk = await makeUser(org, "front_desk");
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.set_user_location_modules($1, $2, $3, '{nope}')`, [cid(), desk, org.locationId])))).toBe("invalid_setting");
    expect(await errorOf(as(desk, (c) => c.query(`select public.set_user_location_modules($1, $2, $3, '{}')`, [cid(), org.adminId, org.locationId])))).toBe("forbidden");
    const other = await makeOrg("modules2");
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.set_user_location_modules($1, $2, $3, '{}')`, [cid(), desk, other.locationId])))).toBe("location_forbidden");
  });

  it("the shell lists the current location's permissions", async () => {
    const desk = await makeUser(org, "front_desk_queue", [org.locationId, second]);
    await exclude(desk, second, ["bookings"]);
    const at = async (loc: string) => (await as(desk, (c) => c.query(`select public.app_shell_context($1) r`, [loc]))).rows[0].r.permissions as string[];
    expect(await at(org.locationId)).toContain("bookings.view");
    expect(await at(second)).not.toContain("bookings.view");
  });
});
