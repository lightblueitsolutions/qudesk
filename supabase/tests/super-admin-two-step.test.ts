/** Two-factor sign-in is compulsory for every Super Admin (D-0257). */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asClaims, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, roleId, SERVER_SECRET, type Org } from "./helpers";

let org: Org;
let desk: string;

beforeAll(async () => {
  org = await makeOrg("satwostep");
  desk = await makeUser(org, "front_desk");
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
