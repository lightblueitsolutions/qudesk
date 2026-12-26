/** Sign-in support (08 phase 1 check 1; 07 §3.2). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, closeDb, db, errorOf, makeOrg, makeUser, SERVER_SECRET, type Org } from "./helpers";

let org: Org;
let username: string;
beforeAll(async () => {
  org = await makeOrg("auth");
  username = (await (await db()).query(`select username from public.users where id = $1`, [org.adminId])).rows[0].username;
});
afterAll(closeDb);

const anon = <T>(sql: string, params: unknown[]) => as(null, async (c) => (await c.query(sql, params)).rows[0] as T, { commit: true });
const lookup = (id: string) => anon<{ r: Record<string, unknown> }>(`select public.auth_login_lookup($1, $2, '10.0.0.1') as r`, [SERVER_SECRET, id]);
const result = (ok: boolean) => anon(`select public.auth_login_result($1, $2, $3, '10.0.0.1')`, [SERVER_SECRET, org.adminId, ok]);

describe("sign-in", () => {
  it("refuses callers without the server secret", async () => {
    expect(await errorOf(as(null, (c) => c.query(`select public.auth_login_lookup('wrong', 'x', null)`)))).toBe("forbidden");
  });

  it("resolves a username or email, ignoring case, to the stored email", async () => {
    await (await db()).query(`delete from private.no_password_yet where user_id = $1`, [org.adminId]); // they have chosen a password
    const r1 = await lookup(username.toUpperCase());
    expect(r1.r.ok).toBe(true);
    const email = r1.r.email as string;
    const r2 = await lookup(email.toUpperCase());
    expect(r2.r.user_id).toBe(org.adminId);
    expect(r1.r.mfa_required).toBe(true); // always for a Super Admin (D-0257)
  });

  it("reports two-factor from the role: off by default, on when the role makes it mandatory (D-0197)", async () => {
    const c = await db();
    const { role_id: role, username: name } = (await c.query(`select role_id, username from public.users where id = $1`, [await makeUser(org, "front_desk")])).rows[0];
    // An address that could receive mail: the made-up ones cannot, and those use the app only (D-0287).
    await c.query(`update public.users set email = username || '@fixture-mail.in' where username = $1`, [name]);
    expect((await lookup(name)).r.two_factor).toMatchObject({ mode: "off", applies: false });
    await c.query(`update public.roles set two_factor = 'mandatory' where id = $1`, [role]);
    const on = (await lookup(name)).r;
    expect(on.mfa_required).toBe(true);
    expect(on.two_factor).toMatchObject({ mode: "mandatory", applies: true, methods: ["email", "app"], remember_days: 7, has_app: false });
    await c.query(`update public.roles set two_factor = 'off' where id = $1`, [role]);
  });

  it("gives an unknown identifier the same shape of refusal", async () => {
    const r = await lookup("nobody_here");
    expect(r.r).toMatchObject({ ok: false, reason: "unknown" });
  });

  it("closes the account at that address when an earlier version of the website tells of the failures afterwards", async () => {
    for (let i = 0; i < 4; i++) await result(false);
    expect((await lookup(username)).r.ok).toBe(true);
    await result(false);
    const r = await lookup(username);
    expect(r.r.reason).toBe("locked");
    const until = new Date(r.r.locked_until as string).getTime();
    expect(until - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(until - Date.now()).toBeLessThanOrEqual(15 * 60_000 + 5_000);
    const audit = await (await db()).query(`select count(*)::int n from public.audit_logs where entity_id = $1 and action = 'auth.locked'`, [org.entityId]);
    expect(audit.rows[0].n).toBe(1);
    // v6.1 §10.1: every failed sign-in is in the audit trail, by the account, with no identifier.
    const failed = await (await db()).query(
      `select actor_kind, diff from public.audit_logs where entity_id = $1 and action = 'auth.sign_in_failed' and resource_id = $2`,
      [org.entityId, org.adminId]);
    expect(failed.rows).toHaveLength(5);
    expect(failed.rows[0]).toEqual({ actor_kind: "public", diff: { method: "password" } });
    await (await db()).query(`delete from private.sign_in_locks where subject = $1`, [`account:${org.adminId}`]);
    await (await db()).query(`delete from private.login_attempts where user_id = $1`, [org.adminId]);
  });

  it("allows 3 code requests per 5 minutes and 3 wrong tries per code", async () => {
    const req = () => anon<{ r: Record<string, unknown> }>(`select public.auth_otp_request($1, $2, 'sign_in', '10.0.0.2') as r`, [SERVER_SECRET, username]);
    const canTry = () => anon<{ r: boolean }>(`select public.auth_otp_can_try($1, $2) as r`, [SERVER_SECRET, org.adminId]);
    const wrong = () => anon(`select public.auth_otp_result($1, $2, false, '10.0.0.2')`, [SERVER_SECRET, org.adminId]);
    expect((await req()).r.ok).toBe(true);
    expect((await canTry()).r).toBe(true);
    await wrong(); await wrong();
    expect((await canTry()).r).toBe(true);
    await wrong();
    expect((await canTry()).r).toBe(false);
    expect((await req()).r.ok).toBe(true);
    expect((await req()).r.ok).toBe(true);
    expect((await req()).r).toEqual({ ok: false, reason: "too_many_codes" });
  });

  it("trusts a device only after it is recorded, by hash", async () => {
    const device = "d".repeat(43);
    const trusted = () => anon<{ r: boolean }>(`select public.auth_device_trusted($1, $2, $3) as r`, [SERVER_SECRET, org.adminId, device]);
    expect((await trusted()).r).toBe(false);
    await anon(`select public.auth_trust_device($1, $2, $3, 0)`, [SERVER_SECRET, org.adminId, device]);
    expect((await trusted()).r).toBe(false); // 0 days: never remembered
    await anon(`select public.auth_trust_device($1, $2, $3, 7)`, [SERVER_SECRET, org.adminId, device]);
    expect((await trusted()).r).toBe(true);
    const stored = await (await db()).query(`select device_hash from private.trusted_devices where user_id = $1`, [org.adminId]);
    expect(stored.rows[0].device_hash).not.toContain(device);
  });

  it("reports username availability", async () => {
    const r = await anon<{ r: Record<string, unknown> }>(`select public.auth_username_available($1, $2, '10.0.0.3') as r`, [SERVER_SECRET, username.toUpperCase()]);
    expect(r.r.available).toBe(false);
    const r2 = await anon<{ r: Record<string, unknown> }>(`select public.auth_username_available($1, 'free_name_123', '10.0.0.3') as r`, [SERVER_SECRET]);
    expect(r2.r.available).toBe(true);
  });
});

describe("sign in with a mobile number (D-0154)", () => {
  const resolve = (id: string) => anon<{ r: string }>(`select public.auth_resolve_identifier($1, $2) as r`, [SERVER_SECRET, id]);

  it("refuses callers without the server secret", async () => {
    expect(await errorOf(as(null, (c) => c.query(`select public.auth_resolve_identifier('wrong', '9876543210')`)))).toBe("forbidden");
  });

  it("turns a registered mobile number, in any common spelling, into its username", async () => {
    await (await db()).query(`update public.users set phone = '+919812300001' where id = $1`, [org.adminId]);
    for (const typed of ["9812300001", "+91 98123 00001", "098123-00001", "919812300001", "00919812300001"]) {
      expect((await resolve(typed)).r).toBe(username);
    }
    expect((await lookup((await resolve("98123 00001")).r)).r.user_id).toBe(org.adminId);
  });

  it("leaves usernames, emails and unknown numbers unchanged", async () => {
    expect((await resolve(username)).r).toBe(username);
    expect((await resolve("9812399999")).r).toBe("9812399999");
  });

  it("never lets two accounts share a number, so a number always means one account (D-0205)", async () => {
    const other = await makeOrg("auth-phone");
    expect(await errorOf((await db()).query(`update public.users set phone = '+919812300001' where id = $1`, [other.adminId]))).toBe("phone_taken");
    expect((await resolve("9812300001")).r).toBe(username);
  });
});
