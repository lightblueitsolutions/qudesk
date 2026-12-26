/** Two-factor sign-in is compulsory for every Super Admin (D-0257). */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asClaims, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, roleId, SERVER_SECRET, type Org } from "./helpers";

let org: Org;
let desk: string;

beforeAll(async () => {
  org = await makeOrg("satwostep");
  desk = await makeUser(org, "front_desk");
  await sql(`delete from private.no_password_yet where user_id = $1`, [org.adminId]); // the admin has chosen a password
});
afterAll(closeDb);

const sql = async (q: string, args: unknown[] = []) => (await (await db()).query(q, args)).rows;
const anon = async (q: string, args: unknown[]) => (await as(null, (c) => c.query(q, args), { role: "anon", commit: true })).rows[0].r;
const state = (uid: string) => anon(`select public.auth_two_factor_state($1, $2) r`, [SERVER_SECRET, uid]);
const trusted = (uid: string, device: string) => anon(`select public.auth_device_trusted($1, $2, $3) r`, [SERVER_SECRET, uid, device]);
const trust = (uid: string, device: string) => anon(`select public.auth_trust_device($1, $2, $3, 30) r`, [SERVER_SECRET, uid, device]);
const check = (session: string, uid: string) => anon(`select public.auth_session_check($1, $2, $3) r`, [SERVER_SECRET, session, uid]);
const complete = (session: string, uid: string) => anon(`select public.auth_session_complete($1, $2, $3) r`, [SERVER_SECRET, session, uid]);
const entityOf = (sub: string, session: string) =>
  asClaims({ sub, session_id: session }, async (c) => (await c.query(`select private.current_entity_id() e`)).rows[0].e as string | null);
/** What Supabase Auth does when someone saves a new password through it. */
async function saveThroughAuth(uid: string, hash: string) {
  const c = await db();
  await c.query(`set session authorization supabase_auth_admin`);
  try { return (await c.query(`update auth.users set encrypted_password = $2 where id = $1`, [uid, hash])).rowCount; } finally { await c.query(`reset session authorization`); }
}
const addAuthUser = (uid: string) => sql(`insert into auth.users (id, email, encrypted_password) values ($1, $2, 'first') on conflict (id) do nothing`, [uid, `pw-${randomUUID().slice(0, 8)}@example.test`]);
/** QuDesk's server opens or closes the change, having checked the current password. */
const ask = (uid: string, open: boolean) => asCommit(uid, (c) => c.query(`select public.password_change_start($1, $2, true)`, [SERVER_SECRET, open]));
/** A whole password change, as the app does it. */
async function changePassword(uid: string) {
  await addAuthUser(uid);
  await ask(uid, true);
  await saveThroughAuth(uid, "new");
  await asCommit(uid, (c) => c.query(`select public.password_changed($1)`, [SERVER_SECRET]));
}
async function rawSession(uid: string): Promise<string> {
  const id = randomUUID();
  await sql(`insert into auth.sessions (id, user_id) values ($1, $2)`, [id, uid]);
  return id;
}

describe("who it applies to", () => {
  it("every Super Admin, whatever the role's row says; nobody else", async () => {
    expect(await sql(`select two_factor from public.roles where entity_id = $1 and tier = 1`, [org.entityId])).toEqual([{ two_factor: "off" }]);
    expect(await state(org.adminId)).toMatchObject({ mode: "mandatory", applies: true, remember_days: 30, backup_codes: true, may_turn_off: false, may_turn_on: false });
    expect(await state(desk)).toMatchObject({ mode: "off", applies: false, backup_codes: false });
  });

  it("an address that can receive mail gets a code or the app; one that never can sets up the app", async () => {
    expect(await state(org.adminId)).toMatchObject({ methods: ["app"], first_code: false });
    const [{ email }] = await sql(`select email from public.users where id = $1`, [org.adminId]);
    await sql(`update public.users set email = $2 where id = $1`, [org.adminId, `asha-${randomUUID().slice(0, 6)}@qudesk.in`]);
    expect(await state(org.adminId)).toMatchObject({ methods: ["email", "app"], first_code: true });
    await sql(`update public.users set email = $2 where id = $1`, [org.adminId, email]);
  });

  it("nobody can weaken it, in the role or for themselves", async () => {
    const [{ id }] = await sql(`select id from public.roles where entity_id = $1 and tier = 1`, [org.entityId]);
    const weaker = { mode: "off", methods: ["email", "app"], remember_days: 30 };
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.set_role_two_factor($1, $2, $3)`, [cid(), id, weaker])))).toBe("two_factor_super_admin_fixed");
    expect(await errorOf(as(org.adminId, (c) => c.query(`select public.set_my_two_factor($1, false)`, [cid()])))).toBe("two_factor_locked");
    // Other roles still take their own setting.
    await asCommit(org.adminId, async (c) => c.query(`select public.set_role_two_factor($1, $2, $3)`, [cid(), await roleId(org.entityId, "front_desk"), { ...weaker, mode: "optional" }]));
    expect(await state(desk)).toMatchObject({ mode: "optional" });
  });
});

describe("getting in without a password", () => {
  it("a new organisation's Super Admin gets in with the emailed code to choose a password; then the second step applies", async () => {
    const fresh = await makeOrg("safirst");
    expect(await state(fresh.adminId)).toMatchObject({ mode: "mandatory", applies: false });
    const s = await rawSession(fresh.adminId);
    await complete(s, fresh.adminId);
    await changePassword(fresh.adminId);
    expect(await state(fresh.adminId)).toMatchObject({ applies: true });
    expect(await entityOf(fresh.adminId, s)).toBe(fresh.entityId); // the same sign-in goes on
    expect(await entityOf(fresh.adminId, await rawSession(fresh.adminId))).toBeNull();
  });

  it("a password given by an administrator or used to sign in counts as one", async () => {
    const [byHash, byUse] = [await makeOrg("sahash"), await makeOrg("sause")];
    await sql(`select private.apply_password_hash($1, extensions.crypt('Sunrise-42-lamp', extensions.gen_salt('bf', 10)))`, [byHash.adminId]);
    expect(await state(byHash.adminId)).toMatchObject({ applies: true });
    await anon(`select public.auth_record_sign_in($1, $2, 'code', null, null) r`, [SERVER_SECRET, byUse.adminId]);
    expect(await state(byUse.adminId)).toMatchObject({ applies: false });
    await anon(`select public.auth_record_sign_in($1, $2, 'password', null, null) r`, [SERVER_SECRET, byUse.adminId]);
    expect(await state(byUse.adminId)).toMatchObject({ applies: true });
  });

  it("a Super Admin who lost everything starts over, and the old password opens nothing", async () => {
    const lost = await makeOrg("salost");
    await sql(`insert into auth.users (id, email, encrypted_password) values ($1, $2, 'old')`, [lost.adminId, `lost-${randomUUID().slice(0, 6)}@example.test`]);
    await sql(`delete from private.no_password_yet where user_id = $1`, [lost.adminId]);
    await sql(`insert into private.backup_codes (user_id, code_hash) values ($1, repeat('a', 64))`, [lost.adminId]);
    await sql(`select private.restart_super_admin($1)`, [lost.adminId]);
    expect(await state(lost.adminId)).toMatchObject({ applies: false, has_app: false, backup_codes_left: 0 });
    const [u] = await sql(`select a.encrypted_password <> 'old' changed, u.force_password_reset forced from auth.users a join public.users u using (id) where id = $1`, [lost.adminId]);
    expect(u).toEqual({ changed: true, forced: true });
    expect(await errorOf(sql(`select private.restart_super_admin($1)`, [desk]))).toBe("not_found");
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect((await sql(`select has_function_privilege($1, 'private.restart_super_admin(uuid)', 'execute') ok`, [role]))[0].ok).toBe(false);
    }
  });
});

describe("a new password", () => {
  it("is saved only from a sign-in that passed the second step, once", async () => {
    const one = await makeOrg("sapw");
    await addAuthUser(one.adminId);
    expect(await errorOf(saveThroughAuth(one.adminId, "not asked for"))).toBe("forbidden"); // the first one too (D-0282)
    await ask(one.adminId, true);
    expect(await saveThroughAuth(one.adminId, "chosen at the first sign-in")).toBe(1);
    expect(await state(one.adminId)).toMatchObject({ applies: true });
    expect(await errorOf(saveThroughAuth(one.adminId, "x"))).toBe("forbidden");

    const start = (session: string, extra: object = {}) => asClaims({ sub: one.adminId, session_id: session, ...extra }, async (c) => {
      await c.query(`select public.password_change_start($1, true, true)`, [SERVER_SECRET]);
      return (await c.query(`select 1`)).rowCount;
    });
    const half = await rawSession(one.adminId);
    expect(await errorOf(start(half))).toBe("session_ended");
    await complete(half, one.adminId);
    expect(await start(half)).toBe(1);
    expect(await errorOf(start(half, { client_id: randomUUID() }))).toBe("session_ended");

    // The same, kept this time: asked for, closed again, asked for, saved.
    await ask(one.adminId, true);
    await ask(one.adminId, false);
    expect(await errorOf(saveThroughAuth(one.adminId, "x"))).toBe("forbidden");
    await ask(one.adminId, true);
    expect(await saveThroughAuth(one.adminId, "changed")).toBe(1);
    expect(await errorOf(saveThroughAuth(one.adminId, "again"))).toBe("forbidden");
    await ask(one.adminId, true);
    await sql(`update private.password_changes_open set expires_at = now() - interval '1 second' where user_id = $1`, [one.adminId]);
    expect(await errorOf(saveThroughAuth(one.adminId, "too late"))).toBe("forbidden");
  });

  it("is saved the same way for everyone else, and when the provisioning job brings an administrator's password", async () => {
    await addAuthUser(desk);
    await sql(`update public.roles set two_factor = 'off' where id = (select role_id from public.users where id = $1)`, [desk]);
    expect(await errorOf(saveThroughAuth(desk, "own choice"))).toBe("forbidden");
    await ask(desk, true);
    expect(await saveThroughAuth(desk, "own choice")).toBe(1);
    const two = await makeOrg("sajob");
    await sql(`select private.apply_password_hash($1, extensions.crypt('Sunrise-42-lamp', extensions.gen_salt('bf', 10)))`, [two.adminId]);
    await addAuthUser(two.adminId);
    const [{ password_hash }] = await sql(`select password_hash from private.auth_provisioning where user_id = $1`, [two.adminId]);
    expect(await saveThroughAuth(two.adminId, password_hash)).toBe(1);
  });
});

describe("AI apps", () => {
  it("act for a Super Admin only with the token of a connection made after a second step", async () => {
    const app = randomUUID();
    const token = async (at: string) => {
      const id = randomUUID();
      await sql(`insert into auth.sessions (id, user_id, oauth_client_id, created_at) values ($1, $2, $3, now() + $4::interval)`, [id, org.adminId, app, at]);
      return id;
    };
    const acts = (session: string) => asClaims({ sub: org.adminId, session_id: session, client_id: app }, async (c) => (await c.query(`select private.current_entity_id() e`)).rows[0].e as string | null);
    await sql(`insert into auth.oauth_clients (id, client_name) values ($1, 'AI app')`, [app]);
    await asCommit(org.adminId, (c) => c.query(`select public.set_ai_assistant_access($1, true)`, [cid()]));
    expect(await anon(`select public.ai_connection_open($1, $2, $3, true) r`, [SERVER_SECRET, org.adminId, app])).toMatchObject({ ok: true });
    const [given, later] = [await token("5 seconds"), await token("1 hour")];
    expect(await acts(given)).toBe(org.entityId);
    expect(await acts(later)).toBeNull();
    await sql(`update private.ai_connections set connected_at = private.two_step_since() - interval '1 minute' where client_id = $1`, [app]);
    await sql(`update auth.sessions set created_at = private.two_step_since() where id = $1`, [given]);
    expect(await acts(given)).toBeNull();
  });

  it("a new password of the Super Admin ends the connection, so the app asks again", async () => {
    const app = randomUUID();
    await sql(`insert into auth.oauth_clients (id, client_name) values ($1, 'AI app 2')`, [app]);
    const { id } = await anon(`select public.ai_connection_open($1, $2, $3, true) r`, [SERVER_SECRET, org.adminId, app]);
    await changePassword(org.adminId);
    expect((await sql(`select ended_reason from private.ai_connections where id = $1`, [id]))[0].ended_reason).toBe("password_changed");
  });
});

describe("sessions", () => {
  it("a password alone opens nothing for a Super Admin, not even straight at the database", async () => {
    const s = await rawSession(org.adminId);
    expect(await entityOf(org.adminId, s)).toBeNull();
    expect(await check(s, org.adminId)).toBe("revoked");
    await complete(s, org.adminId);
    expect(await entityOf(org.adminId, s)).toBe(org.entityId);
    expect(await check(s, org.adminId)).toBe("ok");
  });

  it("a session opened before the start does not count for a Super Admin, and still does for others", async () => {
    const [a, d] = [await rawSession(org.adminId), await rawSession(desk)];
    await complete(a, org.adminId);
    await complete(d, desk);
    await sql(`update private.app_sessions set created_at = private.two_step_since() - interval '1 minute' where id = any ($1)`, [[a, d]]);
    expect(await entityOf(org.adminId, a)).toBeNull();
    expect(await check(a, org.adminId)).toBe("revoked");
    expect(await entityOf(desk, d)).toBe(org.entityId);
    expect(await check(d, desk)).toBe("ok");
    expect((await sql(`select revoked_at from private.app_sessions where id = $1`, [a]))[0].revoked_at).toBeNull(); // ignored, not changed
  });

  it("whoever is handed the role signs in again", async () => {
    const next = await makeUser(org, "branch_manager");
    await sql(`update public.users set status = 'active' where id = $1`, [next]);
    const s = await rawSession(next);
    await complete(s, next);
    await sql(`insert into private.super_admin_handovers (entity_id, from_user, to_user, mode, expires_at) values ($1, $2, $3, 'grant', now() + interval '1 day')`, [org.entityId, org.adminId, next]);
    const [h] = await sql(`select id from private.super_admin_handovers where to_user = $1`, [next]);
    await asCommit(next, (c) => c.query(`select public.accept_super_admin_handover($1, $2)`, [SERVER_SECRET, h.id]));
    expect(await state(next)).toMatchObject({ applies: true });
    expect(await entityOf(next, s)).toBeNull();
    const again = await rawSession(next);
    await complete(again, next);
    expect(await entityOf(next, again)).toBe(org.entityId);
  });
});

describe("remembered computers", () => {
  it("one remembered before the start never counts again, for anyone; a new one lasts 30 days", async () => {
    const [old, fresh] = [randomUUID() + randomUUID(), randomUUID() + randomUUID()];
    await trust(org.adminId, old);
    expect(await trusted(org.adminId, old)).toBe(true);
    await sql(`update private.trusted_devices set created_at = private.two_step_since() - interval '1 minute' where user_id = $1`, [org.adminId]);
    expect(await trusted(org.adminId, old)).toBe(false);
    await trust(org.adminId, old); // passing the second step with the old cookie does not bring it back
    await trust(desk, old);
    expect(await trusted(org.adminId, old)).toBe(false);
    expect(await trusted(desk, old)).toBe(false);
    await trust(org.adminId, fresh);
    expect(await trusted(org.adminId, fresh)).toBe(true);
    const [{ days }] = await sql(`select round(extract(epoch from max(expires_at) - now()) / 86400)::int days from private.trusted_devices where user_id = $1`, [org.adminId]);
    expect(days).toBe(30);
  });
});
