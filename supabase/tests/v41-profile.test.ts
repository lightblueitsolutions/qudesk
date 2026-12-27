/** LBIT v4.1 organisation profile, location contact and username rules (D-0142, D-0145). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, cid, closeDb, db, errorOf, makeOrg, makeUser, type Org } from "./helpers";

let org: Org;
let other: Org;
beforeAll(async () => {
  org = await makeOrg("v41prof");
  other = await makeOrg("v41other");
});
afterAll(closeDb);

describe("organisation support contact and address (v4.1 §2.3)", () => {
  it("saves the support contact and address; the audit row names the fields, never the values", async () => {
    const p = {
      support_name: "Help desk", support_email: "Help@Example.invalid", support_phone: "+914840001111",
      address_line1: "1 Main Road", city: "Kochi", region: "IN-KL", postal_code: "682001", address_country: "IN",
    };
    await as(org.adminId, (c) => c.query(`select public.update_organisation($1, $2::jsonb)`, [cid(), p]), { commit: true });
    const e = (await (await db()).query(`select support_name, support_email, support_phone, region from public.entities where id = $1`, [org.entityId])).rows[0];
    expect(e).toEqual({ support_name: "Help desk", support_email: "help@example.invalid", support_phone: "+914840001111", region: "IN-KL" });
    const a = (await (await db()).query(
      `select diff::text d from public.audit_logs where entity_id = $1 and action = 'organisations.updated' order by created_at desc limit 1`, [org.entityId])).rows[0].d as string;
    expect(a).toContain("support_phone");
    expect(a).not.toContain("+914840001111");
    expect(a).not.toContain("example.invalid");
  });

  it("refuses an empty support contact", async () => {
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.update_organisation($1, '{"support_name":""}'::jsonb)`, [cid()])))).toBe("support_required");
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.update_organisation($1, '{"support_phone":""}'::jsonb)`, [cid()])))).toBe("support_required");
  });
});

describe("location contact and head (v4.1 §3.3)", () => {
  it("needs a contact number and email for a new location", async () => {
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.create_location($1, '{"name":"No contact"}'::jsonb)`, [cid()])))).toBe("location_contact_required");
  });

  it("refuses clearing the contact number on an existing location", async () => {
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.update_location($1, $2, '{"phone":""}'::jsonb)`, [cid(), org.locationId])))).toBe("location_contact_required");
  });

  it("takes a head from the same organisation only", async () => {
    const mine = await makeUser(org, "front_desk");
    const theirs = await makeUser(other, "front_desk");
    await as(org.adminId, (c) => c.query(`select public.update_location($1, $2, $3::jsonb)`, [cid(), org.locationId, { head_user_id: mine }]), { commit: true });
    const head = (await (await db()).query(`select head_user_id from public.locations where id = $1`, [org.locationId])).rows[0].head_user_id;
    expect(head).toBe(mine);
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.update_location($1, $2, $3::jsonb)`, [cid(), org.locationId, { head_user_id: theirs }])))).toBe("invalid_location_head");
  });

});

describe("usernames (v4.1 §5.1)", () => {
  it("allows a dot, refuses a leading or trailing symbol", async () => {
    const d = await db();
    const ok = async (u: string) => (await d.query(`select private.username_ok($1) ok`, [u])).rows[0].ok as boolean;
    expect(await ok("front.desk")).toBe(true);
    expect(await ok("-front")).toBe(false);
    expect(await ok("front_")).toBe(false);
    expect(await ok("a,b")).toBe(false);
  });

  it("frees a username 12 months after deactivation, with an audit row", async () => {
    const u = await makeUser(org, "front_desk");
    const d = await db();
    const before = (await d.query(`select username from public.users where id = $1`, [u])).rows[0].username as string;
    await d.query(`update public.users set status = 'deactivated', deactivated_at = now() - interval '13 months' where id = $1`, [u]);
    await d.query(`select private.job_free_usernames()`);
    const after = (await d.query(`select username from public.users where id = $1`, [u])).rows[0].username as string;
    expect(after).toMatch(/^freed-[0-9a-f]{20}$/);
    expect(after).not.toBe(before);
    const a = await d.query(`select count(*)::int n from public.audit_logs where resource_id = $1 and action = 'users.username_freed'`, [u]);
    expect(a.rows[0].n).toBe(1);
  });
});

describe("letter keys (D-0471)", () => {
  it("are on for everybody, and each person switches off only their own", async () => {
    const [a, b] = [await makeUser(org, "front_desk"), await makeUser(org, "front_desk")];
    const on = (u: string) => as(u, async (c) => (await c.query(`select public.app_shell_context(null) -> 'user' -> 'single_keys_on' as v`)).rows[0].v as boolean);
    expect([await on(a), await on(b)]).toEqual([true, true]);
    await as(a, (c) => c.query(`select public.set_my_preferences('{"single_keys_on": false}')`), { commit: true });
    expect([await on(a), await on(b)]).toEqual([false, true]);
    await as(a, (c) => c.query(`select public.set_my_preferences('{"theme": "dark"}')`), { commit: true });
    expect(await on(a)).toBe(false);
  });
});

describe("currency and default state (D-0152)", () => {
  it("saves the default state and currency on the organisation, and a currency override on a location", async () => {
    await as(org.adminId, (c) => c.query(`select public.update_organisation($1, $2::jsonb)`, [cid(), { default_region: "IN-KL", default_currency: "inr" }]), { commit: true });
    const e = (await (await db()).query(`select default_region, default_currency from public.entities where id = $1`, [org.entityId])).rows[0];
    expect(e).toEqual({ default_region: "IN-KL", default_currency: "INR" });
    await as(org.adminId, (c) => c.query(`select public.update_location($1, $2, $3::jsonb)`, [cid(), org.locationId, { currency: "AED" }]), { commit: true });
    expect((await (await db()).query(`select currency from public.locations where id = $1`, [org.locationId])).rows[0].currency).toBe("AED");
    await as(org.adminId, (c) => c.query(`select public.update_location($1, $2, $3::jsonb)`, [cid(), org.locationId, { currency: "" }]), { commit: true });
    expect((await (await db()).query(`select currency from public.locations where id = $1`, [org.locationId])).rows[0].currency).toBeNull();
  });

  it("refuses a currency that is not an ISO 4217 code", async () => {
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.update_organisation($1, $2::jsonb)`, [cid(), { default_currency: "RUPEES" }])))).not.toBe("no error");
  });

  it("a front desk user cannot change a location's currency", async () => {
    const desk = await makeUser(org, "front_desk");
    expect(await errorOf(as(desk, (c) => c.query(`select public.update_location($1, $2, $3::jsonb)`, [cid(), org.locationId, { currency: "USD" }])))).toBe("forbidden");
  });
});
