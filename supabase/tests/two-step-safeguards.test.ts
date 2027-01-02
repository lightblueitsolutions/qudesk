/** Two-step sign-in safeguards (standard §5.7; D-0287): days of grace, the counter, the fresh code, the reset right. */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asClaims, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, rawSession, roleId, SERVER_SECRET, type Org } from "./helpers";

let org: Org;
let deskRole: string;

const sql = async (q: string, args: unknown[] = []) => (await (await db()).query(q, args)).rows;
const anon = async (q: string, args: unknown[]) => (await as(null, (c) => c.query(q, args), { role: "anon", commit: true })).rows[0].r;
const complete = (session: string, uid: string, step?: string) => step === undefined
  ? anon(`select public.auth_session_complete($1, $2, $3) r`, [SERVER_SECRET, session, uid])
  : anon(`select public.auth_session_complete($1, $2, $3, p_second_step => $4) r`, [SERVER_SECRET, session, uid, step]);
const done = (session: string, uid: string, by: string) => anon(`select public.auth_second_step_done($1, $2, $3, $4) r`, [SERVER_SECRET, session, uid, by]);
const state = (uid: string) => anon(`select public.auth_two_factor_state($1, $2) r`, [SERVER_SECRET, uid]);
/** A session of this person, signed in through QuDesk with (or without) a second step. */
const session = async (uid: string, step = "none") => { const s = await rawSession(uid); expect(await complete(s, uid, step)).toBe(true); return s; };
const inSession = <T = unknown>(uid: string, s: string, q: string, args: unknown[] = [], commit = false) =>
  asClaims({ sub: uid, session_id: s }, async (c) => (await c.query(q, args)).rows[0]?.r as T, { commit });
const shellKind = async (uid: string, s: string) => (await inSession<{ kind: string } | null>(uid, s, `select public.app_shell_context() r`))?.kind;
const usersSeen = async (uid: string, s: string) => Number(await inSession(uid, s, `select count(*) r from public.users`));
/** Saved from a session that just passed its second step. */
const setRole = async (role: string, p: Record<string, unknown>, by = org.adminId) =>
  inSession(by, await session(by, "app"), `select public.set_role_two_factor($1, $2, $3) r`, [cid(), role, { methods: ["email", "app"], remember_days: 7, ...p }], true);
const enrol = (uid: string) => sql(`insert into private.user_totp (user_id, secret_enc, confirmed_at, last_step) values ($1, 'v1.sealed-for-test-only-xx', now(), 1)`, [uid]);
/** A role of its own, so that one test does not change another's people. */
const ownRole = async (keys: string[] = ["visits.view"]) => {
  const r = (await sql(`insert into public.roles (entity_id, name, tier, location_scope) values ($1, $2, 2, 'all') returning id`, [org.entityId, `Role ${randomUUID().slice(0, 6)}`]))[0].id as string;
  for (const k of keys) await sql(`insert into public.role_permissions (entity_id, role_id, permission_key) values ($1, $2, $3)`, [org.entityId, r, k]);
  return r;
};
/** A made-up address that could receive mail; the ones makeUser gives cannot (RFC 2606). */
const reachable = (u: string) => sql(`update public.users set email = $2 where id = $1`, [u, `mail-${u}@fixture-mail.in`]);
const inRole = async (role: string) => { const u = await makeUser(org, "front_desk"); await sql(`update public.users set role_id = $2 where id = $1`, [u, role]); await reachable(u); return u; };
const byCode = async (uid: string) => { const s = await rawSession(uid); expect(await anon(`select public.auth_session_complete($1, $2, $3, p_method => 'code', p_second_step => 'none') r`, [SERVER_SECRET, s, uid])).toBe(true); return s; };

beforeAll(async () => {
  org = await makeOrg("stepguard");
  deskRole = await roleId(org.entityId, "front_desk");
});
afterAll(closeDb);

describe("days of grace when a role becomes Mandatory", () => {
  it("in the days of grace people carry on, are told until when, and are asked for nothing", async () => {
    const role = await ownRole();
    const u = await inRole(role);
    const s = await session(u);
    await setRole(role, { mode: "mandatory", grace_days: 7 });
    expect(await shellKind(u, s)).toBe("tenant");
    const me = await inSession<{ user: { two_factor_by: string } }>(u, s, `select public.app_shell_context() r`);
    const [{ last }] = await sql(`select ((now() at time zone default_time_zone)::date + 7)::text last from public.entities where id = $1`, [org.entityId]);
    expect(me.user.two_factor_by).toBe(last); // the seventh day, where the organisation is
    expect(await state(u)).toMatchObject({ mode: "mandatory", applies: false, set_up: false });
    const note = await sql(`select body ->> 'text' t, link from public.notifications where user_id = $1 and kind = 'users.two_factor_required'`, [u]);
    expect(note).toHaveLength(1);
    expect(note[0].t).toMatch(/Set it up by \d{1,2} \w{3} \d{4}/);
    expect(note[0].link).toBe("/profile");
    const [audit] = await sql(`select diff from public.audit_logs where action = 'roles.two_factor_changed' and resource_id = $1`, [role]);
    expect(audit.diff).toMatchObject({ mode: "mandatory", grace_days: 7, before: { mode: "off" } });
  });

  it("seven days when nobody says how many; never more than 14", async () => {
    const role = await ownRole();
    const u = await inRole(role);
    expect(await errorOf(setRole(role, { mode: "mandatory", grace_days: 15 }))).toBe("invalid_setting");
    await setRole(role, { mode: "mandatory" });
    const [g] = await sql(`select until_at - now() > interval '7 days' a, until_at - now() <= interval '8 days' b from private.two_factor_grace where user_id = $1`, [u]);
    expect(g).toEqual({ a: true, b: true });
  });

  it("after the days of grace the database gives a session without a second step nothing, until it has one", async () => {
    const role = await ownRole();
    const u = await inRole(role);
    const s = await session(u);
    await setRole(role, { mode: "mandatory", grace_days: 3 });
    expect(await usersSeen(u, s)).toBeGreaterThan(0);
    await sql(`update private.two_factor_grace set until_at = now() - interval '1 second' where user_id = $1`, [u]);
    expect(await shellKind(u, s)).toBe("second_step");
    expect(await usersSeen(u, s)).toBe(0);
    expect(await errorOf(inSession(u, s, `select public.my_two_factor() r`))).toMatch(/not_signed_in|no_access|forbidden/);
    expect(await anon(`select public.auth_session_check($1, $2, $3) r`, [SERVER_SECRET, s, u])).toBe("second_step");
    // Not signed out: the same session goes on after the step.
    expect(await done(s, u, "email")).toBe(true);
    expect(await shellKind(u, s)).toBe("tenant");
    expect(await anon(`select public.auth_session_check($1, $2, $3) r`, [SERVER_SECRET, s, u])).toBe("ok");
  });

  it("\"Now\" asks at once; people who gave a second step already are not asked", async () => {
    const role = await ownRole();
    const [a, b] = [await inRole(role), await inRole(role)];
    const [sa, sb] = [await session(a), await session(b, "app")];
    await setRole(role, { mode: "mandatory", grace_days: 0 });
    expect(await shellKind(a, sa)).toBe("second_step");
    expect(await shellKind(b, sb)).toBe("tenant");
  });

  it("nobody created into the role, or moved into it, gets days of grace", async () => {
    const role = await ownRole();
    await setRole(role, { mode: "mandatory", grace_days: 14 });
    const u = await makeUser(org, "front_desk");
    const s = await session(u);
    expect(await shellKind(u, s)).toBe("tenant");
    await sql(`update public.users set role_id = $2 where id = $1`, [u, role]);
    expect(await shellKind(u, s)).toBe("second_step");
    // Days of grace given by an earlier role do not travel along.
    const other = await ownRole();
    const v = await inRole(other);
    await setRole(other, { mode: "mandatory", grace_days: 14 });
    await sql(`update public.users set role_id = $2 where id = $1`, [v, role]);
    expect(await shellKind(v, await session(v))).toBe("second_step");
  });

  it("saving a Mandatory role again gives no new days", async () => {
    const role = await ownRole();
    const u = await inRole(role);
    await setRole(role, { mode: "mandatory", grace_days: 1 });
    const before = await sql(`select until_at from private.two_factor_grace where user_id = $1`, [u]);
    await setRole(role, { mode: "mandatory", grace_days: 14 });
    expect(await sql(`select until_at from private.two_factor_grace where user_id = $1`, [u])).toEqual(before);
  });

  it("a forced password change comes first, then the second step", async () => {
    const role = await ownRole();
    const u = await inRole(role);
    await setRole(role, { mode: "mandatory", grace_days: 0 });
    await sql(`update public.users set force_password_reset = true where id = $1`, [u]);
    const s = await session(u);
    expect(await shellKind(u, s)).toBe("set_password");
    expect(await anon(`select public.auth_session_check($1, $2, $3) r`, [SERVER_SECRET, s, u])).toBe("ok");
    await sql(`update public.users set force_password_reset = false where id = $1`, [u]);
    expect(await shellKind(u, s)).toBe("second_step");
  });

  it("only this server can say that a second step was passed, for the session of that person", async () => {
    const [a, b] = [await makeUser(org, "front_desk"), await makeUser(org, "front_desk")];
    const s = await session(a);
    expect(await errorOf(as(null, (c) => c.query(`select public.auth_second_step_done('wrong', $1, $2, 'app')`, [s, a]), { role: "anon" }))).toMatch(/forbidden|server/);
    expect(await done(s, b, "app")).toBe(false);
    expect(await errorOf(done(s, a, "remembered"))).toBe("invalid_setting");
  });

  it("an earlier version of the website, which says nothing about the step, still signs people in", async () => {
    const role = await ownRole();
    const u = await inRole(role);
    await setRole(role, { mode: "mandatory", grace_days: 0 });
    const s = await rawSession(u);
    expect(await complete(s, u)).toBe(true);
    expect(await shellKind(u, s)).toBe("tenant");
    // It opens nothing that needs a fresh code.
    expect(await errorOf(asClaims({ sub: org.adminId, session_id: await (async () => { const x = await rawSession(org.adminId); await complete(x, org.adminId); return x; })() },
      (c) => c.query(`select public.set_role_two_factor($1, $2, $3)`, [cid(), role, { mode: "off", methods: ["email"], remember_days: 7 }])))).toBe("second_step_needed");
  });
});

describe("\"12 of 15 set up\"", () => {
  it("counts who has the app or confirmed the emailed code, and names who has not", async () => {
    const role = await ownRole();
    const [app, mail, none] = [await inRole(role), await inRole(role), await inRole(role)];
    const gone = await inRole(role);
    await sql(`update public.users set status = 'deactivated' where id = $1`, [gone]);
    await setRole(role, { mode: "optional" });
    await enrol(app);
    await session(mail, "email");
    const get = async (by: string) => (await as(by, (c) => c.query(`select public.role_two_factor_setup($1) r`, [role]))).rows[0].r;
    expect(await get(org.adminId)).toEqual({ total: 3, set_up: 2, missing: [none] });
    // With the app only, a confirmed mailbox is not enough.
    await setRole(role, { mode: "optional", methods: ["app"] });
    expect(await get(org.adminId)).toMatchObject({ total: 3, set_up: 1 });
    // A new address has not been confirmed.
    await setRole(role, { mode: "optional" });
    await sql(`update public.users set email = $2 where id = $1`, [mail, `new-${randomUUID().slice(0, 8)}@example.org`]);
    expect((await get(org.adminId)).set_up).toBe(1);
  });

  it("another company's role, and people of other branches, are not told", async () => {
    const other = await makeOrg("stepguard2");
    const theirs = await roleId(other.entityId, "front_desk");
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.role_two_factor_setup($1)`, [theirs])))).toBe("not_found");
    expect(await errorOf(as(await makeUser(org, "front_desk"), (c) => c.query(`select public.role_two_factor_setup($1)`, [deskRole])))).toBe("forbidden");
    const loc = (await asCommit(org.adminId, (c) => c.query(`select public.create_location($1, $2) r`, [cid(), { name: "Second", location_code: "02", phone: "+919800000077", email: "two@example.test" }]))).rows[0].r.id;
    const there = await makeUser(org, "front_desk", [loc]);
    const manager = await makeUser(org, "branch_manager");
    const seen = (await as(manager, (c) => c.query(`select public.role_two_factor_setup($1) r`, [deskRole]))).rows[0].r;
    expect(seen.missing).not.toContain(there);
  });
});

describe("weakening the rule needs a fresh second step", () => {
  const role2 = async () => { const r = await ownRole(); await setRole(r, { mode: "mandatory", methods: ["email", "app"], remember_days: 7, grace_days: 0 }); return r; };
  const change = (s: string, role: string, p: Record<string, unknown>) =>
    errorOf(inSession(org.adminId, s, `select public.set_role_two_factor($1, $2, $3) r`, [cid(), role, { mode: "mandatory", methods: ["email", "app"], remember_days: 7, ...p }], true));

  it("each way of weakening is refused in a session whose code is older than five minutes, or came from a remembered computer", async () => {
    const role = await role2();
    const old = await session(org.adminId, "app");
    await sql(`update private.app_sessions set second_step_at = now() - interval '6 minutes' where id = $1`, [old]);
    const remembered = await session(org.adminId, "remembered");
    for (const s of [old, remembered]) {
      for (const p of [{ mode: "off" }, { mode: "optional" }, { methods: ["email"] }, { remember_days: 8 }]) expect(await change(s, role, p)).toBe("second_step_needed");
      expect(await change(s, role, { remember_days: 3 })).toBe("no error"); // stricter
      await change(await session(org.adminId, "app"), role, {});
    }
    expect((await sql(`select two_factor from public.roles where id = $1`, [role]))[0].two_factor).toBe("mandatory");
    expect(await done(old, org.adminId, "app")).toBe(true);
    expect(await change(old, role, { mode: "off" })).toBe("no error");
  });

  it("letting people turn it off themselves is weaker too; from Off nothing is weakened", async () => {
    const role = await ownRole();
    const old = await session(org.adminId, "remembered");
    expect(await change(old, role, { mode: "optional", self_off: false, remember_days: 20 })).toBe("no error");
    expect(await change(old, role, { mode: "optional", self_off: true, remember_days: 20 })).toBe("second_step_needed");
    expect(await change(old, role, { mode: "off", remember_days: 20 })).toBe("second_step_needed");
    // Only the app until now: an emailed code beside it is one more way in.
    const strict = await ownRole();
    await setRole(strict, { mode: "mandatory", methods: ["app"], remember_days: 7, grace_days: 0 });
    expect(await change(old, strict, { methods: ["app"] })).toBe("no error");
    expect(await change(old, strict, { methods: ["email", "app"] })).toBe("second_step_needed");
  });

  it("the doors beside it: replacing the app and making new backup codes need the fresh code as well", async () => {
    const save = (s: string, uid: string) => errorOf(anon(`select public.auth_authenticator_save($1, $2, $3, 'v1.sealed-for-test-only-yy', 5) r`, [SERVER_SECRET, s, uid]));
    const u = await makeUser(org, "front_desk");
    await sql(`update public.users set email = $2 where id = $1`, [u, `mail-${u.slice(0, 8)}@example.co`]);
    const s = await session(u);
    expect(await save(s, u)).toBe("second_step_needed"); // the mailbox can prove who it is first
    await done(s, u, "email");
    expect(await save(s, u)).toBe("no error");
    await sql(`update private.app_sessions set second_step_at = now() - interval '6 minutes' where id = $1`, [s]);
    expect(await save(s, u)).toBe("second_step_needed"); // replacing it
    // Where no other proof exists (no mail can reach them), the first app may be set up straight away.
    const v = await makeUser(org, "front_desk");
    const sv = await session(v);
    expect(await save(sv, v)).toBe("no error");
    expect((await sql(`select second_step_by from private.app_sessions where id = $1`, [sv]))[0].second_step_by).toBe("app");
    expect(await errorOf(as(u, (c) => c.query(`select public.save_my_authenticator($1, 'v1.sealed-for-test-only-zz', 1)`, [cid()])))).toMatch(/does not exist/);
    const hashes = Array.from({ length: 10 }, (_, i) => String(i).repeat(64));
    const codes = (x: string) => errorOf(inSession(org.adminId, x, `select public.new_my_backup_codes($1, $2) r`, [cid(), hashes]));
    expect(await codes(await session(org.adminId, "remembered"))).toBe("second_step_needed");
    expect(await codes(await session(org.adminId, "app"))).toBe("no error");
  });
});

describe("nobody locks themselves out", () => {
  it("a rule that would apply to the person saving it needs their own set-up first", async () => {
    const role = await ownRole(["roles.view", "roles.manage", "visits.view", "users.view", "users.manage"]);
    const m = await inRole(role);
    expect(await errorOf(setRole(role, { mode: "mandatory", grace_days: 7 }, m))).toBe("two_factor_set_up_first");
    expect(await errorOf(as(m, (c) => c.query(`select public.set_user_two_factor($1, $2, true, true)`, [cid(), m])))).toBe("two_factor_set_up_first");
    await setRole(role, { mode: "optional" });
    expect(await errorOf(as(m, (c) => c.query(`select public.set_my_two_factor($1, true)`, [cid()])))).toBe("two_factor_set_up_first");
    await enrol(m);
    expect(await errorOf(as(m, (c) => c.query(`select public.set_my_two_factor($1, true)`, [cid()])))).toBe("no error");
    expect(await errorOf(setRole(role, { mode: "mandatory", grace_days: 7 }, m))).toBe("no error");
  });

  it("someone for whom an administrator turns it on is told", async () => {
    const role = await ownRole();
    const u = await inRole(role);
    await setRole(role, { mode: "optional" });
    await asCommit(org.adminId, (c) => c.query(`select public.set_user_two_factor($1, $2, true, true)`, [cid(), u]));
    expect(await sql(`select 1 from public.notifications where user_id = $1 and kind = 'users.two_factor_required'`, [u])).toHaveLength(1);
  });
});

describe("the right to reset someone's two-factor", () => {
  const reset = (by: string, u: string, checked: boolean | null = true) => asCommit(by, (c) => c.query(`select public.reset_user_two_factor($1, $2, $3) r`, [cid(), u, checked]));

  it("needs users.reset_2fa; never one's own; never someone with more rights; the identity was checked", async () => {
    const helper = await inRole(await ownRole(["users.view", "users.reset_2fa", "visits.view", "visits.create"]));
    const small = await inRole(await ownRole(["visits.view"]));
    const manager = await makeUser(org, "branch_manager");
    expect(await errorOf(reset(manager, small))).toMatch(/forbidden|person_has_more_rights/);
    expect(await errorOf(reset(helper, helper))).toBe("two_factor_not_own");
    expect(await errorOf(reset(org.adminId, org.adminId))).toBe("two_factor_not_own");
    expect(await errorOf(reset(helper, manager))).toBe("person_has_more_rights");
    expect(await errorOf(reset(helper, org.adminId))).toBe("person_has_more_rights");
    expect(await errorOf(reset(helper, small, false))).toBe("identity_not_checked");
    expect(await errorOf(reset(helper, small, null))).toBe("identity_not_checked");
    expect(await errorOf(reset(helper, small))).toBe("no error");
  });

  it("removes every method, signs them out on every device, and asks again at the next sign-in", async () => {
    const role = await ownRole();
    const u = await inRole(role);
    await setRole(role, { mode: "mandatory", grace_days: 14 });
    await enrol(u);
    const s = [await session(u, "app"), await session(u, "email")];
    await reset(org.adminId, u);
    for (const x of s) expect(await anon(`select public.auth_session_check($1, $2, $3) r`, [SERVER_SECRET, x, u])).toBe("revoked");
    expect(await state(u)).toMatchObject({ applies: true, set_up: false, has_app: false });
    const [audit] = await sql(`select diff from public.audit_logs where action = 'users.two_factor_reset' and resource_id = $1`, [u]);
    expect(audit.diff).toMatchObject({ identity_checked: true });
    expect(await sql(`select 1 from public.notifications where user_id = $1 and kind = 'users.two_factor_reset'`, [u])).toHaveLength(1);
  });
});

describe("the ways around it", () => {
  const optional = async (p: Record<string, unknown> = {}) => { const r = await ownRole(["visits.view", "users.view", "users.manage", "roles.view"]); await setRole(r, { mode: "optional", self_off: true, ...p }); return r; };

  it("nobody turns their own two-factor off, or unlocks it, without a fresh code", async () => {
    const u = await inRole(await optional());
    await sql(`update public.users set two_factor_on = true, two_factor_locked = true where id = $1`, [u]);
    const old = await session(u, "app");
    await sql(`update private.app_sessions set second_step_at = now() - interval '6 minutes' where id = $1`, [old]);
    const off = (s: string) => errorOf(inSession(u, s, `select public.set_my_two_factor($1, false) r`, [cid()], true));
    const own = (s: string, on: boolean, locked: boolean) => errorOf(inSession(u, s, `select public.set_user_two_factor($1, $2, $3, $4) r`, [cid(), u, on, locked], true));
    for (const s of [old, await session(u, "remembered")]) {
      expect(await own(s, true, false)).toBe("second_step_needed");
      expect(await own(s, false, false)).toBe("second_step_needed");
    }
    await sql(`update public.users set two_factor_locked = false where id = $1`, [u]);
    for (const s of [old, await session(u, "remembered")]) expect(await off(s)).toBe("second_step_needed");
    expect((await sql(`select two_factor_on o from public.users where id = $1`, [u]))[0].o).toBe(true);
    expect(await done(old, u, "app")).toBe(true);
    expect(await off(old)).toBe("no error");
  });

  it("nor by moving to a role that does not ask for it", async () => {
    const [from, to] = [await ownRole(["users.view", "users.manage", "roles.view"]), await ownRole(["users.view", "users.manage", "roles.view"])];
    await setRole(from, { mode: "mandatory", grace_days: 0 });
    const u = await inRole(from);
    const s = await session(u, "remembered");
    const move = () => errorOf(inSession(u, s, `select public.update_user($1, $2, $3) r`, [cid(), u, { role_id: to }], true));
    expect(await move()).toBe("second_step_needed");
    await done(s, u, "app");
    expect(await move()).toBe("no error");
  });

  it("the mailbox alone is never both steps", async () => {
    for (const methods of [["email", "app"], ["app"]]) {
      const role = await ownRole();
      const u = await inRole(role);
      const s = await byCode(u);
      expect(await shellKind(u, s)).toBe("tenant");
      await setRole(role, { mode: "mandatory", methods, grace_days: 0 });
      expect(await shellKind(u, s)).toBe("second_step");
      expect(await errorOf(done(s, u, "email"))).toBe("password_first");
      expect(await errorOf(anon(`select public.auth_authenticator_save($1, $2, $3, 'v1.sealed-for-test-only-yy', 5) r`, [SERVER_SECRET, s, u]))).toBe("password_first");
      expect((await anon(`select public.auth_two_factor_state($1, $2, $3) r`, [SERVER_SECRET, u, s])).mailbox_only).toBe(true);
      expect(await shellKind(u, s)).toBe("second_step");
      // An app they already have is another factor.
      await enrol(u);
      expect(await done(s, u, "app")).toBe(true);
      expect(await shellKind(u, s)).toBe("tenant");
      expect(await done(s, u, "email")).toBe(true);
    }
  });

  it("nor on a remembered computer, or in a sign-in from before this rule", async () => {
    const role = await optional();
    for (const step of ["remembered", "earlier"]) {
      const u = await inRole(role);
      await enrol(u);
      await sql(`update public.users set two_factor_on = true where id = $1`, [u]);
      const s = await rawSession(u);
      expect(await anon(`select public.auth_session_complete($1, $2, $3, p_method => 'code', p_second_step => $4) r`, [SERVER_SECRET, s, u, step])).toBe(true);
      const off = () => errorOf(inSession(u, s, `select public.set_my_two_factor($1, false) r`, [cid()], true));
      expect(await errorOf(done(s, u, "email"))).toBe("password_first");
      expect(await off()).toBe("second_step_needed");
      expect(await done(s, u, "app")).toBe(true);
      // An emailed code after the app takes nothing away from what the app proved.
      expect(await done(s, u, "email")).toBe(true);
      expect(await done(s, u, "email")).toBe(true);
      expect(await off()).toBe("no error");
    }
  });

  it("a person whose address gets no mail uses the app, whatever the role says", async () => {
    const role = await ownRole();
    await setRole(role, { mode: "mandatory", methods: ["email"], grace_days: 0 });
    const u = await inRole(role);
    expect((await state(u)).methods).toEqual(["email"]);
    await sql(`update public.users set email = $2 where id = $1`, [u, `none-${u}@example.invalid`]);
    expect((await state(u)).methods).toEqual(["app"]);
    const s = await session(u);
    expect(await shellKind(u, s)).toBe("second_step");
    expect(await errorOf(anon(`select public.auth_authenticator_save($1, $2, $3, 'v1.sealed-for-test-only-yy', 5) r`, [SERVER_SECRET, s, u]))).toBe("no error");
    expect(await shellKind(u, s)).toBe("tenant");
    const r = (await as(org.adminId, (c) => c.query(`select public.role_two_factor_setup($1) r`, [role]))).rows[0].r;
    expect(r).toEqual({ total: 1, set_up: 1, missing: [] });
  });

  it("no password is changed while the second step is due; one that must be chosen comes first and is then the password step", async () => {
    const role = await ownRole();
    const u = await inRole(role);
    const s = await byCode(u);
    const needs = () => inSession(u, s, `select public.password_change_needs() r`);
    expect(await needs()).toBe("nothing");
    await setRole(role, { mode: "mandatory", methods: ["app"], grace_days: 0 });
    expect(await needs()).toBe("sign_in");
    await sql(`update public.users set force_password_reset = true where id = $1`, [u]);
    expect(await needs()).toBe("nothing");
    await sql(`insert into auth.users (id, email) select id, email from public.users where id = $1 on conflict do nothing`, [u]);
    expect(await errorOf(inSession(u, s, `select public.password_save($1, $2) r`, [SERVER_SECRET, "$2a$10$" + "a".repeat(53)], true))).toBe("no error");
    expect(await shellKind(u, s)).toBe("second_step");
    expect(await errorOf(anon(`select public.auth_authenticator_save($1, $2, $3, 'v1.sealed-for-test-only-yy', 5) r`, [SERVER_SECRET, s, u]))).toBe("no error");
    expect(await shellKind(u, s)).toBe("tenant");
  });

  it("a suspended organisation gives the same answer at both doors, so nobody goes round in circles", async () => {
    const other = await makeOrg("stepgone");
    const u = await makeUser(other, "front_desk");
    const s = await session(u);
    await sql(`update public.roles set two_factor = 'mandatory' where id = (select role_id from public.users where id = $1)`, [u]);
    const check = () => anon(`select public.auth_session_check($1, $2, $3) r`, [SERVER_SECRET, s, u]);
    expect(await check()).toBe("second_step");
    await sql(`update public.entities set status = 'suspended' where id = $1`, [other.entityId]);
    expect(await check()).toBe("ok");
    expect(await shellKind(u, s)).toBe("none");
  });
});
