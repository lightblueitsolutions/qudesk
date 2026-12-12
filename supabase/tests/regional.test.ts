/** v6.1 §3.2 and §5.3 (D-0205): no "Brand" location word; a staff mobile signs in to one account product-wide. */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, type Org } from "./helpers";

let a: Org;
let b: Org;

beforeAll(async () => {
  a = await makeOrg("regiona");
  b = await makeOrg("regionb");
});
afterAll(closeDb);

const mobile = () => `+9197${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

describe("location word", () => {
  it("refuses Brand in any case, singular or plural", async () => {
    const c = await db();
    expect(await errorOf(c.query(`update public.entities set location_word = ' brand ' where id = $1`, [a.entityId]))).toMatch(/not_brand/);
    expect(await errorOf(c.query(`update public.entities set location_word_plural = 'Brands' where id = $1`, [a.entityId]))).toMatch(/not_brand/);
    expect(await errorOf(c.query(`update public.entities set location_word = 'Outlet', location_word_plural = 'Outlets' where id = $1`, [a.entityId]))).toBe("no error");
  });
});

describe("staff mobile numbers", () => {
  it("are unique across organisations, and a deactivated user frees the number", async () => {
    const n = mobile();
    const ua = await makeUser(a, "provider");
    const ub = await makeUser(b, "provider");
    const c = await db();
    await c.query(`update public.users set phone = $2 where id = $1`, [ua, n]);
    expect(await errorOf(c.query(`update public.users set phone = $2 where id = $1`, [ub, n]))).toBe("phone_taken");
    await c.query(`update public.users set status = 'deactivated' where id = $1`, [ua]);
    expect(await errorOf(c.query(`update public.users set phone = $2 where id = $1`, [ub, n]))).toBe("no error");
    // Switching the first user back on would give one number to two accounts.
    expect(await errorOf(c.query(`update public.users set status = 'active' where id = $1`, [ua]))).toBe("phone_taken");
  });

  it("an admin cannot see another organisation's user, yet the check still finds the clash", async () => {
    const n = mobile();
    const ua = await makeUser(a, "provider");
    await (await db()).query(`update public.users set phone = $2 where id = $1`, [ua, n]);
    const short = randomUUID().slice(0, 8);
    const role = (await (await db()).query(`select id from public.roles where entity_id = $1 and template_key = 'provider'`, [b.entityId])).rows[0].id;
    const seen = await as(b.adminId, (c) => c.query(`select count(*)::int n from public.users where id = $1`, [ua]));
    expect(seen.rows[0].n).toBe(0);
    expect(await errorOf(asCommit(b.adminId, (c) => c.query(`select public.create_user($1, $2)`, [cid(), {
      username: `u_${short}`, full_name: "Test User", email: `u-${short}@example.test`, role_id: role, location_ids: [b.locationId], phone: n,
    }])))).toBe("phone_taken");
  });
});
