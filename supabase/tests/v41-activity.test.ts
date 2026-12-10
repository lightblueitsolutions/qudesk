/** LBIT v4.1 Subscription page, own sign-in history and per-user activity (D-0146). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, cid, closeDb, db, errorOf, makeOrg, makeUser, SERVER_SECRET, type Org } from "./helpers";

let org: Org;
let other: Org;
beforeAll(async () => {
  org = await makeOrg("v41act");
  other = await makeOrg("v41actother");
});
afterAll(closeDb);

const anon = (sql: string, params: unknown[]) => as(null, (c) => c.query(sql, params), { commit: true });

describe("subscription (v4.1 §8)", () => {
  it("shows the plan and usage to settings viewers", async () => {
    const r = (await as(org.adminId, (c) => c.query(`select public.my_subscription() s`))).rows[0].s;
    expect(r.plan?.name).toBeTruthy();
    expect(r.usage.locations).toBe(1);
    expect(r.usage.users).toBeGreaterThanOrEqual(1);
  });

  it("refuses a user without settings.view", async () => {
    const fd = await makeUser(org, "front_desk");
    expect(await errorOf(as(fd, (c) => c.query(`select public.my_subscription()`)))).toBe("forbidden");
  });
});

describe("own sign-in history (v4.1 §10.3)", () => {
  it("records sign-ins only with the server secret and shows each user only their own", async () => {
    const u = await makeUser(org, "front_desk");
    await anon(`select public.auth_record_sign_in($1, $2, 'password', '10.0.0.9', 'Mozilla/5.0 Chrome/130.0')`, [SERVER_SECRET, u]);
    expect(await errorOf(anon(`select public.auth_record_sign_in('wrong', $1, 'password', '10.0.0.9', 'x')`, [u]))).not.toBe("");
    const mine = (await as(u, (c) => c.query(`select public.my_sign_ins() s`))).rows[0].s as { ip: string; method: string }[];
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ ip: "10.0.0.9", method: "password" });
    const theirs = (await as(org.adminId, (c) => c.query(`select public.my_sign_ins() s`))).rows[0].s as unknown[];
    expect(theirs.every((x) => (x as { ip: string }).ip !== "10.0.0.9")).toBe(true);
  });

  it("keeps the last fifty per user", async () => {
    const u = await makeUser(org, "front_desk");
    for (let i = 0; i < 55; i++) await anon(`select public.auth_record_sign_in($1, $2, 'code', $3, 'x')`, [SERVER_SECRET, u, `10.1.0.${i}`]);
    const n = (await (await db()).query(`select count(*)::int n from private.sign_ins where user_id = $1`, [u])).rows[0].n;
    expect(n).toBe(50);
  });
});

describe("per-user activity (v4.1 §10.3)", () => {
  it("about_user finds what a user did and what was done to their account, in the same organisation only", async () => {
    const u = await makeUser(org, "front_desk");
    await as(org.adminId, (c) => c.query(`select public.rename_user($1, $2, $3)`, [cid(), u, `renamed${Date.now() % 100000}`]), { commit: true }).catch(() => null);
    const rows = (await as(org.adminId, (c) => c.query(`select public.audit_search($1::jsonb, 1) r`, [{ about_user: u }]))).rows[0].r.rows as { resource_id: string; actor_user_id: string }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((x) => x.resource_id === u || x.actor_user_id === u)).toBe(true);
    const leak = (await as(other.adminId, (c) => c.query(`select public.audit_search($1::jsonb, 1) r`, [{ about_user: u }]))).rows[0].r.rows as unknown[];
    expect(leak).toHaveLength(0);
  });

  it("filters by location", async () => {
    const rows = (await as(org.adminId, (c) => c.query(`select public.audit_search($1::jsonb, 1) r`, [{ location_id: org.locationId }]))).rows[0].r.rows as { location_id: string }[];
    expect(rows.every((x) => x.location_id === org.locationId)).toBe(true);
  });
});
