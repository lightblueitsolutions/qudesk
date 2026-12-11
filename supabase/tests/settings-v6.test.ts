/** v6 §8 Settings Standard (D-0155..D-0161): per-screen View / Create & edit / Delete keys. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SETTINGS_SCREENS, screenKeys } from "@/lib/settings/screens";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, roleId, type Org } from "./helpers";

let org: Org;
beforeAll(async () => { org = await makeOrg("v6settings"); });
afterAll(closeDb);

const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args));
  return r.rows[0].r as T;
};
const tryCall = (user: string, fn: string, args: unknown[]) => errorOf(call(user, fn, args));
const perms = async (who: string) => (await as(who, (c) => c.query(`select private.my_permissions() p`))).rows[0].p as string[];
/** Takes keys away from this org's copy of a template role (only this test's org). */
const revoke = async (template: string, keys: string[]) =>
  (await db()).query(`delete from public.role_permissions where role_id = $1 and permission_key = any ($2)`, [await roleId(org.entityId, template), keys]);

describe("settings screen keys", () => {
  it("every screen key is in the catalogue and the retired keys are gone", async () => {
    const c = await db();
    const all = new Set((await c.query(`select key from public.permission_catalogue`)).rows.map((r) => r.key as string));
    for (const s of SETTINGS_SCREENS) for (const k of screenKeys(s)) expect(all, k).toContain(k);
    for (const k of ["settings.view", "settings.manage", "labels.manage", "users.create", "users.edit", "users.deactivate"]) expect(all).not.toContain(k);
  });

  it("the branch manager template sees location screens, not Organisation Profile or Subscription (v6: Super Admin only)", async () => {
    const mgr = await makeUser(org, "branch_manager");
    const p = await perms(mgr);
    expect(p).toEqual(expect.arrayContaining(["halls.view", "halls.manage", "halls.delete", "queue_rules.manage", "holidays.manage", "users.manage"]));
    expect(p).not.toContain("organisation.view");
    expect(p).not.toContain("subscription.view");
    expect(await tryCall(mgr, "my_subscription", [])).toBe("forbidden");
  });

  it("Create & edit without Delete cannot mark a waiting area inactive", async () => {
    const mgr = await makeUser(org, "branch_manager");
    const h = await call<{ id: string }>(mgr, "save_hall", [cid(), org.locationId, null, { name: "Side room", seats: 6 }]);
    await revoke("branch_manager", ["halls.delete"]);
    expect(await tryCall(mgr, "delete_hall", [cid(), h.id])).toBe("forbidden");
    expect(await tryCall(org.adminId, "delete_hall", [cid(), h.id])).toBe("no error");
  });

  it("closing a date needs holidays.manage; reopening it needs holidays.delete", async () => {
    const mgr = await makeUser(org, "branch_manager");
    const day = "2031-01-15";
    expect(await tryCall(mgr, "set_closed_date", [cid(), org.locationId, day, true, ""])).toBe("no error");
    await revoke("branch_manager", ["holidays.delete"]);
    expect(await tryCall(mgr, "set_closed_date", [cid(), org.locationId, day, false, ""])).toBe("forbidden");
    await revoke("branch_manager", ["holidays.manage"]);
    expect(await tryCall(mgr, "set_closed_date", [cid(), org.locationId, "2031-01-16", true, ""])).toBe("forbidden");
  });

  it("a Rule Settings value is changed only with that screen's key", async () => {
    const mgr = await makeUser(org, "branch_manager");
    const set = (key: string, value: unknown) => tryCall(mgr, "set_setting", [cid(), "location", org.locationId, key, JSON.stringify(value)]);
    expect(await set("queue.recall_limit", 4)).toBe("no error");
    await revoke("branch_manager", ["queue_rules.manage"]);
    expect(await set("queue.recall_limit", 5)).toBe("forbidden");
    expect(await set("checkout.idle_hours", 3)).toBe("no error");
  });

  it("only a holder of a screen's View key may land on it", async () => {
    const c = await db();
    const allowed = async (role: string, path: string) =>
      (await c.query(`select private.landing_page_allowed($1, null, $2, array[$3]::uuid[], $4) ok`, [org.entityId, await roleId(org.entityId, role), org.locationId, path])).rows[0].ok as boolean;
    expect(await allowed("viewer", "/settings/queue-rules")).toBe(false);
    expect(await allowed("viewer", "/settings/organisation")).toBe(false);
    expect(await allowed("front_desk", "/settings/holidays")).toBe(false);
    expect(await allowed("branch_manager", "/settings/checkout-rules")).toBe(true);
    expect(await allowed("branch_manager", "/settings/rules")).toBe(true); // old link, now Queue Rules
    expect(await allowed("branch_manager", "/settings/nonsense")).toBe(false);
  });
});
