/** v6.1 §5.7 two-factor sign-in (D-0197..D-0200): role and user levels, secrets, backup codes, reset. */
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, roleId, SERVER_SECRET, signedIn, type Org } from "./helpers";

let org: Org;
let desk: string;
let deskRole: string;
let saRole: string;

const anon = async (sql: string, args: unknown[]) => (await as(null, (c) => c.query(sql, args), { role: "anon", commit: true })).rows[0].r;
const state = (uid: string) => anon(`select public.auth_two_factor_state($1, $2) r`, [SERVER_SECRET, uid]);
/** The authenticator app of somebody who is signed in; the session just gave a second step (D-0287). */
const saveApp = async (uid: string, enc: string, step: number) => anon(`select public.auth_authenticator_save($1, $2, $3, $4, $5) r`, [SERVER_SECRET, (await signedIn(uid)).session_id, uid, enc, step]);
const call = async (user: string, sql: string, args: unknown[] = []) => (await asCommit(user, (c) => c.query(sql, args))).rows[0]?.r;

beforeAll(async () => {
  org = await makeOrg("twofactor");
  desk = await makeUser(org, "front_desk");
  deskRole = await roleId(org.entityId, "front_desk");
  saRole = (await (await db()).query(`select role_id from public.users where id = $1`, [org.adminId])).rows[0].role_id;
});
afterAll(closeDb);

describe("defaults", () => {
  it("every role's own row starts Off; Super Admin and admin roles remember 0 days, others 7", async () => {
    const c = await db();
    const r = await c.query(`select tier, template_key, two_factor, two_factor_remember_days d from public.roles where entity_id = $1 and deleted_at is null`, [org.entityId]);
    expect(r.rows.every((x) => x.two_factor === "off")).toBe(true);
    expect(r.rows.find((x) => x.tier === 1)!.d).toBe(0);
    expect(r.rows.find((x) => x.template_key === "branch_manager")!.d).toBe(0);
    expect(r.rows.find((x) => x.template_key === "front_desk")!.d).toBe(7);
    expect(await state(desk)).toMatchObject({ first_code: false, backup_codes: false });
  });
});

describe("role and user levels", () => {
  it("only roles.manage sets a role; only the Super Admin sets the Super Admin role; methods must be valid", async () => {
    const manager = await makeUser(org, "branch_manager");
    expect(await errorOf(as(manager, (c) => c.query(`select public.set_role_two_factor($1, $2, $3)`, [cid(), saRole, { mode: "mandatory", methods: ["app"], remember_days: 0 }])))).toMatch(/forbidden|super_admin_role_locked/);
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.set_role_two_factor($1, $2, $3)`, [cid(), deskRole, { mode: "optional", methods: ["sms"], remember_days: 7 }])))).toBe("invalid_setting");
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.set_role_two_factor($1, $2, $3)`, [cid(), deskRole, { mode: "optional", methods: ["email"], remember_days: 31 }])))).toBe("invalid_setting");
    await call(org.adminId, `select public.set_role_two_factor($1, $2, $3) r`, [cid(), deskRole, { mode: "optional", methods: ["email", "app"], remember_days: 5, self_off: true }]);
    const audit = await (await db()).query(`select count(*)::int n from public.audit_logs where entity_id = $1 and action = 'roles.two_factor_changed'`, [org.entityId]);
    expect(audit.rows[0].n).toBe(1);
  });

  it("Optional: the user's switch applies; locked users cannot turn it off; Mandatory wins; Off ignores the user", async () => {
    expect(await state(desk)).toMatchObject({ mode: "optional", applies: false, may_turn_on: true, remember_days: 5 });
    await call(org.adminId, `select public.set_user_two_factor($1, $2, true, true) r`, [cid(), desk]);
    expect(await state(desk)).toMatchObject({ applies: true, locked: true, may_turn_off: false });
    expect(await errorOf(as(desk, (c) => c.query(`select public.set_my_two_factor($1, false)`, [cid()])))).toBe("two_factor_locked");
    await call(org.adminId, `select public.set_user_two_factor($1, $2, true, false) r`, [cid(), desk]);
    await call(desk, `select public.set_my_two_factor($1, false) r`, [cid()]);
    expect(await state(desk)).toMatchObject({ applies: false, user_on: false });
    await call(org.adminId, `select public.set_role_two_factor($1, $2, $3) r`, [cid(), deskRole, { mode: "mandatory", methods: ["email", "app"], remember_days: 5, self_off: true, grace_days: 0 }]);
    expect(await state(desk)).toMatchObject({ applies: true, may_turn_off: false });
    await call(org.adminId, `select public.set_user_two_factor($1, $2, true, false) r`, [cid(), desk]);
    await call(org.adminId, `select public.set_role_two_factor($1, $2, $3) r`, [cid(), deskRole, { mode: "off", methods: ["email", "app"], remember_days: 5 }]);
    expect(await state(desk)).toMatchObject({ applies: false });
  });
});

describe("authenticator, backup codes and reset", () => {
  it("stores the sealed secret, refuses a reused step, and counts wrong codes towards the lockout", async () => {
    await saveApp(org.adminId, "v1.sealed-secret-for-test-only", 100);
    const got = await anon(`select public.auth_totp_get($1, $2) r`, [SERVER_SECRET, org.adminId]);
    expect(got).toMatchObject({ ok: true, confirmed: true, last_step: 100, secret_enc: "v1.sealed-secret-for-test-only" });
    expect(await anon(`select public.auth_totp_result($1, $2, 100, '10.1.1.1') r`, [SERVER_SECRET, org.adminId])).toBe(false);
    expect(await anon(`select public.auth_totp_result($1, $2, 101, '10.1.1.1') r`, [SERVER_SECRET, org.adminId])).toBe(true);
    const fails = await (await db()).query(`select count(*)::int n from private.login_attempts where user_id = $1 and not success`, [org.adminId]);
    expect(fails.rows[0].n).toBe(1);
    // A browser can never read the secret.
    expect(await errorOf(as(org.adminId, (c) => c.query(`select * from private.user_totp`)))).toMatch(/permission|denied/);
  });

  it("backup codes: Super Admin only, ten, each works once, a new set cancels the old", async () => {
    const codes = Array.from({ length: 10 }, (_, i) => `code${String(i).padStart(6, "0")}`);
    const hash = (x: string) => createHash("sha256").update(x).digest("hex");
    expect(await errorOf(as(desk, (c) => c.query(`select public.new_my_backup_codes($1, $2)`, [cid(), codes.map(hash)])))).toBe("forbidden");
    await call(org.adminId, `select public.new_my_backup_codes($1, $2) r`, [cid(), codes.map(hash)]);
    const use = (x: string) => anon(`select public.auth_backup_code_use($1, $2, $3, '10.1.1.2') r`, [SERVER_SECRET, org.adminId, hash(x)]);
    expect(await use(codes[0]!)).toBe(true);
    expect(await use(codes[0]!)).toBe(false);
    expect(await state(org.adminId)).toMatchObject({ backup_codes_left: 9 });
    await call(org.adminId, `select public.new_my_backup_codes($1, $2) r`, [cid(), codes.map((c) => hash(c + "x"))]);
    expect(await use(codes[1]!)).toBe(false);
    await (await db()).query(`delete from private.login_attempts where user_id = $1`, [org.adminId]);
  });

  it("a Super Admin resets two-factor: secret, codes and trusted devices go; audited; the user is told", async () => {
    await (await db()).query(`update public.users set status = 'active' where id = $1`, [desk]);
    await saveApp(desk, "v1.desk-secret-for-test", 5);
    await anon(`select public.auth_trust_device($1, $2, $3, 5)`, [SERVER_SECRET, desk, "e".repeat(43)]);
    const manager = await makeUser(org, "branch_manager");
    expect(await errorOf(as(manager, (c) => c.query(`select public.reset_user_two_factor($1, $2, true)`, [cid(), desk])))).toBe("forbidden");
    await call(org.adminId, `select public.reset_user_two_factor($1, $2, true) r`, [cid(), desk]);
    const c = await db();
    const left = await c.query(`select (select count(*) from private.user_totp where user_id = $1)::int t, (select count(*) from private.trusted_devices where user_id = $1)::int d`, [desk]);
    expect(left.rows[0]).toEqual({ t: 0, d: 0 });
    const audit = await c.query(`select count(*)::int n from public.audit_logs where action = 'users.two_factor_reset' and resource_id = $1`, [desk]);
    expect(audit.rows[0].n).toBe(1);
    const note = await c.query(`select count(*)::int n from public.notifications where user_id = $1 and kind = 'users.two_factor_reset'`, [desk]);
    expect(note.rows[0].n).toBe(1);
  });

  it("the retired organisation switch is gone", async () => {
    const r = await (await db()).query(`select count(*)::int n from public.setting_definitions where key = 'security.two_factor_sign_in'`);
    expect(r.rows[0].n).toBe(0);
  });
});
