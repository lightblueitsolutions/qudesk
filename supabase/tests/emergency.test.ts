/** The emergency script (D-0261): suspend a company, and rescue one that has no Super Admin left. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, closeDb, db, errorOf, makeOrg, makeUser, type Org } from "./helpers";

let a: Org;
let b: Org;
let manager: string;
const sql = async (q: string, args: unknown[] = []) => (await (await db()).query(q, args)).rows;
const suspend = (org: Org, on: boolean, reason = "Asked by the owner") => sql(`select private.emergency_suspend($1, $2, $3)`, [org.orgNumber, on, reason]);
const rescue = (org: Org, username: string) => sql(`select private.emergency_rescue($1, $2)`, [org.orgNumber, username]);
const username = async (id: string) => (await sql(`select username from public.users where id = $1`, [id]))[0].username as string;
const seesOwnCompany = async (id: string) => (await as(id, (c) => c.query(`select count(*)::int n from public.locations`))).rows[0].n > 0;

beforeAll(async () => {
  a = await makeOrg("emerga");
  b = await makeOrg("emergb");
  manager = await makeUser(a, "branch_manager");
});
afterAll(closeDb);

describe("suspending a company", () => {
  it("shuts everyone of that company out at once, nobody else, and can be taken back", async () => {
    expect(await seesOwnCompany(a.adminId)).toBe(true);
    await suspend(a, true);
    expect(await seesOwnCompany(a.adminId)).toBe(false);
    expect(await seesOwnCompany(manager)).toBe(false);
    expect(await seesOwnCompany(b.adminId)).toBe(true);
    const [log] = await sql(`select actor_kind, diff from public.audit_logs where chain_key = $1 order by seq desc limit 1`, [a.entityId]);
    expect(log).toMatchObject({ actor_kind: "system", diff: { before: "active", after: "suspended" } });
    await suspend(a, false);
    expect(await seesOwnCompany(a.adminId)).toBe(true);
  });

  it("needs a real company number and a reason", async () => {
    expect(await errorOf(sql(`select private.emergency_suspend('0', true, 'Asked by the owner')`))).toBe("not_found");
    expect(await errorOf(suspend(a, true, " "))).toBe("reason_required");
  });
});

describe("rescuing a company with no Super Admin", () => {
  it("refuses while the company still has one", async () => {
    expect(await errorOf(rescue(a, await username(manager)))).toBe("super_admin_exists");
  });

  it("refuses a person whose address can receive no code", async () => {
    await sql(`update public.users set status = 'suspended' where id = $1`, [a.adminId]);
    expect(await errorOf(rescue(a, await username(manager)))).toBe("no_email");
    // Test addresses can receive nothing (RFC 2606), so from here they are ones that could.
    await sql(`update public.users set email = replace(email, '@example.test', '@fixture-mail.in') where entity_id = $1`, [a.entityId]);
  });

  it("makes one named person of that company Super Admin, who must set a new password", async () => {
    await sql(`update public.users set status = 'deactivated', deactivated_at = now() where id = $1`, [a.adminId]);
    expect(await errorOf(rescue(a, await username(b.adminId)))).toBe("not_found");
    await rescue(a, await username(manager));
    const [u] = await sql(`select u.status, u.force_password_reset, r.tier, exists (select 1 from private.no_password_yet n where n.user_id = u.id) as fresh
      from public.users u join public.roles r on r.id = u.role_id where u.id = $1`, [manager]);
    expect(u).toEqual({ status: "active", force_password_reset: true, tier: 1, fresh: true });
    const log = await sql(`select action from public.audit_logs where chain_key = $1 and resource_id = $2 order by seq desc limit 3`, [a.entityId, manager]);
    // Their open sign-in ends with it, and that is written down too (D-0280).
    expect(log.map((x) => x.action)).toEqual(["users.super_admin_restarted", "auth.session_signed_out", "users.super_admin_rescued"]);
  });

  it("brings back a Super Admin who was switched off", async () => {
    await sql(`update public.users set status = 'suspended' where id = $1`, [manager]);
    await rescue(a, await username(a.adminId));
    expect((await sql(`select status, deactivated_at from public.users where id = $1`, [a.adminId]))[0]).toEqual({ status: "active", deactivated_at: null });
  });
});

it("nobody can call either function from outside", async () => {
  for (const role of ["anon", "authenticated", "service_role"] as const) {
    await expect(as(b.adminId, (c) => c.query(`select private.emergency_suspend($1, true, 'x')`, [a.orgNumber]), { role })).rejects.toThrow(/permission denied/);
    await expect(as(b.adminId, (c) => c.query(`select private.emergency_rescue($1, 'x')`, [a.orgNumber]), { role })).rejects.toThrow(/permission denied/);
  }
});
