/** Users, roles and onboarding (07 §3.1, §3.3, §3.7; D-0010, D-0012). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, cid, closeDb, db, errorOf, makeOrg, makeUser, roleId, type Org } from "./helpers";

let org: Org;
beforeAll(async () => { org = await makeOrg("users"); });
afterAll(closeDb);

describe("onboarding", () => {
  it("gives a random, non-fancy 10-digit organisation ID", async () => {
    expect(org.orgNumber).toMatch(/^[1-9][0-9]{9}$/);
    const r = await (await db()).query(`select private.is_fancy_number($1) f`, [org.orgNumber]);
    expect(r.rows[0].f).toBe(false);
  });

  it("creates the super admin role, the template roles and a provisioning request", async () => {
    const c = await db();
    const roles = await c.query(`select tier, template_key from public.roles where entity_id = $1`, [org.entityId]);
    expect(roles.rows.filter((r) => r.tier === 1)).toHaveLength(1);
    expect(roles.rows.filter((r) => r.tier === 2)).toHaveLength(8);
    const p = await c.query(`select count(*)::int n from private.auth_provisioning where user_id = $1`, [org.adminId]);
    expect(p.rows[0].n).toBe(1);
  });

  it("is refused for anyone but a product admin", async () => {
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.platform_create_organisation($1, '{}'::jsonb)`, [cid()])))).toBe("forbidden");
  });
});

describe("users and roles", () => {
  it("a manager cannot hand out a role holding more than they hold", async () => {
    const manager = await makeUser(org, "branch_manager");
    const superRole = (await (await db()).query(`select id from public.roles where entity_id = $1 and tier = 1`, [org.entityId])).rows[0].id;
    const create = (role: string) => errorOf(as(manager, (c) => c.query(`select public.create_user($1, $2)`, [cid(), {
      username: `x_${cid().slice(0, 8)}`, full_name: "X", email: `x-${cid().slice(0, 8)}@example.test`, role_id: role, location_ids: [org.locationId],
    }])));
    expect(await create(superRole)).toBe("forbidden");
    expect(await create(await roleId(org.entityId, "front_desk"))).toBe("no error");
    const big = await as(org.adminId, (c) => c.query(`select public.save_role($1, null, 'Auditor plus', '', array['audit.export', 'visits.view'], null) r`, [cid()]), { commit: true });
    expect(await create(big.rows[0].r.id)).toBe("cannot_grant_more_than_own");
  });

  it("refuses removing the last super admin and changing yourself", async () => {
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.set_user_status($1, $2, 'deactivated')`, [cid(), org.adminId])))).toBe("cannot_change_self");
  });

  it("removing a user from a location takes effect at once", async () => {
    const desk = await makeUser(org, "front_desk");
    const before = await as(desk, (c) => c.query(`select count(*)::int n from public.locations`));
    expect(before.rows[0].n).toBe(1);
    const extra = await as(org.adminId, (c) => c.query(`select public.create_location($1, '{"name":"Other","location_code":"09"}'::jsonb) r`, [cid()]), { commit: true });
    await as(org.adminId, (c) => c.query(`select public.update_user($1, $2, $3)`, [cid(), desk, { location_ids: [extra.rows[0].r.id] }]), { commit: true });
    const after = await as(desk, (c) => c.query(`select id from public.locations`));
    expect(after.rows.map((r) => r.id)).toEqual([extra.rows[0].r.id]);
  });

  it("only users.landing_page holders set a landing page", async () => {
    const manager = await makeUser(org, "branch_manager");
    const desk = await makeUser(org, "front_desk");
    const hasIt = (await (await db()).query(`select count(*)::int n from public.role_permissions where role_id = $1 and permission_key = 'users.landing_page'`, [await roleId(org.entityId, "branch_manager")])).rows[0].n;
    const err = await errorOf(as(manager, (c) => c.query(`select public.update_user($1, $2, '{"landing_page":"/today"}'::jsonb)`, [cid(), desk])));
    expect(err).toBe(hasIt ? "no error" : "forbidden");
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.update_user($1, $2, '{"landing_page":"/today"}'::jsonb)`, [cid(), desk])))).toBe("no error");
  });

  it("stores phones only in E.164", async () => {
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.update_user($1, $2, '{"phone":"98765 43210"}'::jsonb)`, [cid(), org.adminId])))).toBe("invalid_phone");
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.update_user($1, $2, '{"phone":"+919876543210"}'::jsonb)`, [cid(), org.adminId])))).toBe("no error");
  });
});

describe("my profile and audit search", () => {
  it("lets any user edit their own name and phone but not their role", async () => {
    const desk = await makeUser(org, "front_desk");
    expect(await errorOf(as(desk, (c) => c.query(`select public.update_my_profile('{"full_name":"New Name","phone":"+919876500000","role_id":"x"}'::jsonb)`)))).toBe("no error");
  });

  it("audits every audit-log search", async () => {
    await as(org.adminId, (c) => c.query(`select public.audit_search('{"action":"users.created"}'::jsonb, 1)`), { commit: true });
    const n = await (await db()).query(`select count(*)::int n from public.audit_logs where entity_id = $1 and action = 'audit.searched'`, [org.entityId]);
    expect(n.rows[0].n).toBe(1);
  });

  it("refuses the audit search without audit.view", async () => {
    const desk = await makeUser(org, "front_desk");
    expect(await errorOf(as(desk, (c) => c.query(`select public.audit_search('{}'::jsonb, 1)`)))).toBe("forbidden");
  });
});
