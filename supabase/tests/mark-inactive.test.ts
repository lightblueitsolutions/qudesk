/** Mark inactive instead of Delete for masters in use (LBIT v4.1 §12.2, D-0147). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, roleId, type Org } from "./helpers";

let org: Org;
let other: Org;
beforeAll(async () => { org = await makeOrg("inact"); other = await makeOrg("inact2"); });
afterAll(closeDb);

const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args));
  return r.rows[0].r as T;
};
const tag = async (name: string) => (await call<{ id: string }>(org.adminId, "save_tag", [cid(), null, { name, colour: "red" }])).id;
const count = async (sql: string, args: unknown[]) => (await (await db()).query(sql, args)).rows[0].n as number;

describe("masters not used anywhere", () => {
  it("can be deleted for good, active or inactive", async () => {
    const a = await tag("Unused A");
    expect(await call(org.adminId, "master_usage", ["tag", a])).toEqual({ records: 0, active: true });
    await call(org.adminId, "delete_master", [cid(), "tag", a]);
    expect(await count(`select count(*)::int n from public.tags where id = $1`, [a])).toBe(0);

    const b = await tag("Unused B");
    await call(org.adminId, "delete_tag", [cid(), b]);
    expect(await call(org.adminId, "master_usage", ["tag", b])).toEqual({ records: 0, active: false });
    await call(org.adminId, "delete_master", [cid(), "tag", b]);
    expect(await count(`select count(*)::int n from public.tags where id = $1`, [b])).toBe(0);
    expect(await count(`select count(*)::int n from public.audit_logs where resource_id = $1 and action = 'tags.removed'`, [b])).toBe(1);
  });

  it("refuses another organisation", async () => {
    const a = await tag("Mine");
    expect(await errorOf(call(other.adminId, "delete_master", [cid(), "tag", a]))).toBe("not_found");
    expect(await errorOf(call(other.adminId, "master_usage", ["tag", a]))).toBe("not_found");
  });

  it("never deletes the default waiting area", async () => {
    const def = (await (await db()).query(`select id from public.halls where location_id = $1 and is_default`, [org.locationId])).rows[0].id;
    expect(await errorOf(call(org.adminId, "delete_master", [cid(), "hall", def]))).toBe("hall_is_default");
  });

  it("a new counter can be marked inactive, reactivated and then deleted for good", async () => {
    const c = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Inactive desk", type: "service" }])).id;
    expect((await call<{ records: number }>(org.adminId, "master_usage", ["counter", c])).records).toBe(0);
    await call(org.adminId, "delete_counter", [cid(), c]);
    const inactive = await call<{ id: string }[]>(org.adminId, "list_inactive_masters", ["counter", org.locationId]);
    expect(inactive.map((x) => x.id)).toContain(c);
    await call(org.adminId, "reactivate_master", [cid(), "counter", c]);
    expect(await count(`select count(*)::int n from public.counters where id = $1 and deleted_at is null`, [c])).toBe(1);
    await call(org.adminId, "delete_master", [cid(), "counter", c]);
    expect(await count(`select count(*)::int n from public.counters where id = $1`, [c])).toBe(0);
  });
});

describe("masters in use", () => {
  it("cannot be deleted for good; they can be marked inactive and reactivated", async () => {
    const role = await roleId(org.entityId, "front_desk");
    const u = await makeUser(org, "front_desk");
    await (await db()).query(`update public.users set status = 'deactivated' where role_id = $1`, [role]);
    expect(u).toBeTruthy();
    expect((await call<{ records: number }>(org.adminId, "master_usage", ["role", role])).records).toBeGreaterThan(0);
    expect(await errorOf(call(org.adminId, "delete_master", [cid(), "role", role]))).toBe("in_use");
    await call(org.adminId, "delete_role", [cid(), role]);
    const list = await call<{ id: string }[]>(org.adminId, "list_inactive_masters", ["role", null]);
    expect(list.map((x) => x.id)).toContain(role);
    await call(org.adminId, "reactivate_master", [cid(), "role", role]);
    expect(await count(`select count(*)::int n from public.roles where id = $1 and deleted_at is null`, [role])).toBe(1);
  });

  it("refuses to reactivate over an active record with the same name", async () => {
    const a = await tag("Twin");
    await call(org.adminId, "delete_tag", [cid(), a]);
    await tag("Twin");
    expect(await errorOf(call(org.adminId, "reactivate_master", [cid(), "tag", a]))).toBe("reactivate_conflict");
  });

  it("needs the master's own permission", async () => {
    const fd = await makeUser(org, "front_desk");
    const a = await tag("Perm");
    expect(await errorOf(call(fd, "delete_master", [cid(), "tag", a]))).toBe("forbidden");
    expect(await errorOf(call(fd, "list_inactive_masters", ["tag", null]))).toBe("forbidden");
  });
});
