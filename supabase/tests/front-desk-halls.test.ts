/** A front desk runs waiting areas (D-0139). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, type Org } from "./helpers";

let org: Org;
let other: Org;
beforeAll(async () => { org = await makeOrg("deskhalls"); other = await makeOrg("deskhalls2"); });
afterAll(closeDb);

const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args));
  return r.rows[0].r as T;
};
const defaultHall = async (location: string) =>
  (await (await db()).query(`select id from public.halls where location_id = $1 and is_default`, [location])).rows[0].id as string;

describe("front desk halls", () => {
  it("links halls to a front desk, replaces the list, and audits it", async () => {
    const desk = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Reception", type: "front_desk" }])).id;
    const h1 = await defaultHall(org.locationId);
    const h2 = (await call<{ id: string }>(org.adminId, "save_hall", [cid(), org.locationId, null, { name: "Upstairs", seats: 10 }])).id;
    await call(org.adminId, "set_counter_halls", [cid(), desk, [h1, h2]]);
    await call(org.adminId, "set_counter_halls", [cid(), desk, [h2]]);
    const c = await db();
    expect((await c.query(`select hall_id from public.counter_halls where counter_id = $1`, [desk])).rows.map((r) => r.hall_id)).toEqual([h2]);
    expect((await c.query(`select count(*)::int n from public.audit_logs where resource_id = $1 and action = 'counters.halls_set'`, [desk])).rows[0].n).toBe(2);
  });

  it("refuses non-front-desk counters, other organisations' halls, and callers without counters.manage", async () => {
    const svc = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk 9", type: "service" }])).id;
    const desk = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Reception 2", type: "front_desk" }])).id;
    const h = await defaultHall(org.locationId);
    const foreign = await defaultHall(other.locationId);
    const set = (who: string, counter: string, halls: string[]) =>
      errorOf(as(who, (c) => c.query(`select public.set_counter_halls($1, $2, $3)`, [cid(), counter, halls])));
    expect(await set(org.adminId, svc, [h])).toBe("invalid_setting");
    expect(await set(org.adminId, desk, [foreign])).toBe("invalid_hall");
    expect(await set(other.adminId, desk, [foreign])).toBe("not_found");
    expect(await set(await makeUser(org, "front_desk"), desk, [h])).toBe("forbidden");
  });
});
