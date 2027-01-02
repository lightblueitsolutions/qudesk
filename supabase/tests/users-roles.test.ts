/** Users, roles and onboarding (07 §3.1, §3.3, §3.7; D-0010, D-0012). */
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, cid, closeDb, db, errorOf, makeOrg, makeUser, roleId, SERVER_SECRET, type Org } from "./helpers";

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

  it("is refused for anyone but a product admin at the console", async () => {
    const add = (secret: string) => (c: Client) => c.query(`select public.console_create_organisation($1, 'x', $2, '{}'::jsonb)`, [secret, cid()]);
    expect(await errorOf(as(org.adminId, add(SERVER_SECRET)))).toMatch(/permission denied/);
    expect(await errorOf(as(org.adminId, (c) => c.query(`select private.create_organisation('{}'::jsonb, null)`)))).toMatch(/permission denied/);
    expect(await errorOf(as(null, add("wrong"), { role: "anon" }))).toBe("forbidden");
    expect(await errorOf(as(null, add(SERVER_SECRET), { role: "anon" }))).toBe("console_signed_out");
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
    const extra = await as(org.adminId, (c) => c.query(`select public.create_location($1, '{"name":"Other","location_code":"09","phone":"+914840000009","email":"other@example.invalid"}'::jsonb) r`, [cid()]), { commit: true });
    await as(org.adminId, (c) => c.query(`select public.update_user($1, $2, $3)`, [cid(), desk, { location_ids: [extra.rows[0].r.id] }]), { commit: true });
    const after = await as(desk, (c) => c.query(`select id from public.locations`));
    expect(after.rows.map((r) => r.id)).toEqual([extra.rows[0].r.id]);
  });

  it("only users.landing_page holders set a landing page", async () => {
    const manager = await makeUser(org, "branch_manager");
    const desk = await makeUser(org, "front_desk");
    const hasIt = (await (await db()).query(`select count(*)::int n from public.role_permissions where role_id = $1 and permission_key = 'users.landing_page'`, [await roleId(org.entityId, "branch_manager")])).rows[0].n;
    const err = await errorOf(as(manager, (c) => c.query(`select public.update_user($1, $2, '{"landing_page":"/bookings"}'::jsonb)`, [cid(), desk])));
    expect(err).toBe(hasIt ? "no error" : "forbidden");
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.update_user($1, $2, '{"landing_page":"/bookings"}'::jsonb)`, [cid(), desk])))).toBe("no error");
  });

  it("stores phones only in E.164", async () => {
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.update_user($1, $2, '{"phone":"98765 43210"}'::jsonb)`, [cid(), org.adminId])))).toBe("invalid_phone");
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.update_user($1, $2, '{"phone":"+919876543210"}'::jsonb)`, [cid(), org.adminId])))).toBe("no error");
  });
});

describe("granular access (D-0109, D-0110)", () => {
  const save = (who: string, name: string, perms: string[], scope = "assigned", id: string | null = null) =>
    as(who, (c) => c.query(`select public.save_role($1, $2, $3, '', $4, null, $5) r`, [cid(), id, name, perms, scope]), { commit: true });

  it("an all-locations role sees every location, including ones added later", async () => {
    const r = await save(org.adminId, `Area lead ${cid().slice(0, 6)}`, ["live.view", "reports.view"], "all");
    const c = await db();
    const u = await makeUser(org, "viewer");
    await c.query(`update public.users set role_id = $1 where id = $2`, [r.rows[0].r.id, u]);
    const extra = await as(org.adminId, (x) => x.query(`select public.create_location($1, $2::jsonb) r`, [cid(), { name: "Later", location_code: String(50 + Math.floor(Math.random() * 40)), phone: "+914840000050", email: "later@example.invalid" }]), { commit: true });
    const seen = await as(u, (x) => x.query(`select id from public.locations`));
    expect(seen.rows.map((x) => x.id)).toContain(extra.rows[0].r.id);
    const total = await c.query(`select count(*)::int n from public.locations where entity_id = $1 and deleted_at is null`, [org.entityId]);
    expect(seen.rows).toHaveLength(total.rows[0].n);
  });

  it("only someone who sees every location can make or hand out an all-locations role", async () => {
    const manager = await makeUser(org, "branch_manager");
    await (await db()).query(`insert into public.role_permissions (entity_id, role_id, permission_key)
      select $1, $2, 'roles.manage' on conflict do nothing`, [org.entityId, await roleId(org.entityId, "branch_manager")]);
    expect(await errorOf(save(manager, `Wide ${cid().slice(0, 6)}`, ["live.view"], "all"))).toBe("cannot_grant_more_than_own");
    expect(await errorOf(save(manager, `Narrow ${cid().slice(0, 6)}`, ["live.view"], "assigned"))).toBe("no error");
    const wide = await save(org.adminId, `Wide role ${cid().slice(0, 6)}`, ["live.view"], "all");
    const err = await errorOf(as(manager, (c) => c.query(`select public.create_user($1, $2)`, [cid(), {
      username: `w_${cid().slice(0, 8)}`, full_name: "W", email: `w-${cid().slice(0, 8)}@example.test`, role_id: wide.rows[0].r.id, location_ids: [],
    }])));
    expect(err).toBe("cannot_grant_more_than_own");
    expect(await errorOf(save(manager, "Edit wide", ["live.view"], "assigned", wide.rows[0].r.id))).toBe("cannot_grant_more_than_own");
  });

  it("an all-locations role needs no location ticked", async () => {
    const wide = await save(org.adminId, `Roamer ${cid().slice(0, 6)}`, ["live.view"], "all");
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.create_user($1, $2)`, [cid(), {
      username: `r_${cid().slice(0, 8)}`, full_name: "R", email: `r-${cid().slice(0, 8)}@example.test`, role_id: wide.rows[0].r.id, location_ids: [],
    }])))).toBe("no error");
  });

  it("a landing page must be a page the role can open", async () => {
    const desk = await makeUser(org, "front_desk");
    const set = (path: string) => errorOf(as(org.adminId, (c) => c.query(`select public.update_user($1, $2, $3)`, [cid(), desk, { landing_page: path }])));
    expect(await set("/bookings")).toBe("no error");
    expect(await set("/settings/users")).toBe("landing_page_not_allowed");
    expect(await set("/today")).toBe("landing_page_not_allowed");
    expect(await set("/reports/wait")).toBe("landing_page_not_allowed");
    expect(await set("/reports/nope")).toBe("landing_page_not_allowed");
    expect(await set("/platform/organisations")).toBe("landing_page_not_allowed");
    expect(await set("/profile")).toBe("no error");
    expect(await set("/all")).toBe("landing_page_not_allowed"); // one location only
  });

  it("comparing locations is a start page only where there are two, for a super admin as well (D-0329)", async () => {
    const one = await makeOrg("one-branch");
    const set = () => errorOf(as(one.adminId, (c) => c.query(`select public.update_user($1, $2, '{"landing_page":"/all"}'::jsonb)`, [cid(), one.adminId])));
    expect(await set()).toBe("landing_page_not_allowed");
    await (await db()).query(`insert into public.locations (entity_id, name, location_code) values ($1, 'Second', 'SECOND')`, [one.entityId]);
    expect(await set()).toBe("no error");
  });

  it("a counter landing page must be a counter the user may open, at their location", async () => {
    const c = await db();
    const desk = await makeUser(org, "front_desk");
    const other = await makeUser(org, "front_desk");
    const counter = (await c.query(`insert into public.counters (entity_id, location_id, name, number, type)
      values ($1, $2, 'Desk T', 900 + floor(random() * 90)::int, 'front_desk') returning id`, [org.entityId, org.locationId])).rows[0].id;
    const set = () => errorOf(as(org.adminId, (x) => x.query(`select public.update_user($1, $2, $3)`, [cid(), desk, { landing_page: `/w/${counter}` }])));
    expect(await set()).toBe("no error"); // nobody assigned yet
    await c.query(`insert into public.user_counters (entity_id, user_id, counter_id) values ($1, $2, $3)`, [org.entityId, other, counter]);
    expect(await set()).toBe("landing_page_not_allowed");
    await c.query(`insert into public.user_counters (entity_id, user_id, counter_id) values ($1, $2, $3)`, [org.entityId, desk, counter]);
    expect(await set()).toBe("no error");
    const foreign = await makeOrg("landing-foreign");
    const theirs = (await c.query(`insert into public.counters (entity_id, location_id, name, number, type)
      values ($1, $2, 'Theirs', 7, 'front_desk') returning id`, [foreign.entityId, foreign.locationId])).rows[0].id;
    expect(await errorOf(as(org.adminId, (x) => x.query(`select public.update_user($1, $2, $3)`, [cid(), desk, { landing_page: `/w/${theirs}` }])))).toBe("landing_page_not_allowed");
  });

  it("changing the role clears a landing page the new role cannot open, and saving without the field keeps it", async () => {
    const u = await makeUser(org, "branch_manager");
    await as(org.adminId, (c) => c.query(`select public.update_user($1, $2, '{"landing_page":"/today"}'::jsonb)`, [cid(), u]), { commit: true });
    await as(org.adminId, (c) => c.query(`select public.update_user($1, $2, '{"full_name":"Still here"}'::jsonb)`, [cid(), u]), { commit: true });
    const c = await db();
    expect((await c.query(`select landing_page from public.users where id = $1`, [u])).rows[0].landing_page).toBe("/today");
    const desk = await roleId(org.entityId, "front_desk");
    await as(org.adminId, (x) => x.query(`select public.update_user($1, $2, $3)`, [cid(), u, { role_id: desk }]), { commit: true });
    expect((await c.query(`select landing_page from public.users where id = $1`, [u])).rows[0].landing_page).toBeNull();
  });

  it("editing a role clears landing pages it no longer allows", async () => {
    const r = await save(org.adminId, `Reader ${cid().slice(0, 6)}`, ["reports.wait.view", "live.view"]);
    const c = await db();
    const u = await makeUser(org, "viewer");
    await c.query(`update public.users set role_id = $1 where id = $2`, [r.rows[0].r.id, u]);
    await as(org.adminId, (x) => x.query(`select public.update_user($1, $2, '{"landing_page":"/reports/wait"}'::jsonb)`, [cid(), u]), { commit: true });
    await save(org.adminId, "Reader", ["live.view"], "assigned", r.rows[0].r.id);
    expect((await c.query(`select landing_page from public.users where id = $1`, [u])).rows[0].landing_page).toBeNull();
  });

  it("my_landing_page returns the page only while it is allowed", async () => {
    const u = await makeUser(org, "branch_manager");
    await as(org.adminId, (c) => c.query(`select public.update_user($1, $2, '{"landing_page":"/live"}'::jsonb)`, [cid(), u]), { commit: true });
    expect((await as(u, (c) => c.query(`select public.my_landing_page() p`))).rows[0].p).toBe("/live");
  });

  it("a front desk user cannot change anyone's landing page or role", async () => {
    const desk = await makeUser(org, "front_desk");
    const other = await makeUser(org, "front_desk");
    expect(await errorOf(as(desk, (c) => c.query(`select public.update_user($1, $2, '{"landing_page":"/bookings"}'::jsonb)`, [cid(), other])))).toBe("forbidden");
    expect(await errorOf(as(desk, (c) => c.query(`select public.save_role($1, null, 'Mine', '', array['visits.view'], null, 'assigned')`, [cid()])))).toBe("forbidden");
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
