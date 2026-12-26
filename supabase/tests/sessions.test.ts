/** Signed-in devices and organisation auto sign-out (v6.1 §5.5; D-0201, D-0202). */
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, cid, closeDb, db, errorOf, makeOrg, makeUser, SERVER_SECRET, type Org } from "./helpers";

let org: Org;
let staff: string;

beforeAll(async () => {
  org = await makeOrg("sess");
  staff = await makeUser(org, "front_desk");
  await (await db()).query(`update public.locations set time_zone = 'UTC' where entity_id = $1`, [org.entityId]);
});
afterAll(closeDb);

/** Runs fn as the user signed in on one device (the token carries session_id). */
async function onDevice<T>(sub: string, session: string, fn: (c: Client) => Promise<T>): Promise<T> {
  const c = await db();
  await c.query("begin");
  try {
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated", session_id: session })]);
    await c.query("set local role authenticated");
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback");
    throw e;
  }
}

/** A Supabase session for the user, recorded by the proxy's first check. A Super Admin's passes the second step first (D-0257). */
async function signIn(user: string, ua = "Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36"): Promise<string> {
  const id = randomUUID();
  await (await db()).query(`insert into auth.sessions (id, user_id) values ($1, $2)`, [id, user]);
  if (user === org.adminId) await as(null, (c) => c.query(`select public.auth_session_complete($1, $2, $3)`, [SERVER_SECRET, id, user]), { commit: true });
  expect(await check(id, user, ua)).toBe("ok");
  return id;
}

const check = (session: string, user: string, ua: string | null = null) =>
  as(null, async (c) => (await c.query(`select public.auth_session_check($1, $2, $3, $4, '10.0.0.9', 'Kochi, KL, IN') as r`,
    [SERVER_SECRET, session, user, ua])).rows[0].r as string, { commit: true });

const row = async (id: string) => (await (await db()).query(`select * from private.app_sessions where id = $1`, [id])).rows[0];

describe("sessions", () => {
  it("refuses callers without the server secret", async () => {
    expect(await errorOf(as(null, (c) => c.query(`select public.auth_session_check('wrong', $1, $2)`, [randomUUID(), staff])))).toBe("forbidden");
  });

  it("records a device on its first request, with browser, IP and place", async () => {
    const id = await signIn(staff);
    const r = await row(id);
    expect(r).toMatchObject({ user_id: staff, entity_id: org.entityId, ip: "10.0.0.9", place: "Kochi, KL, IN", revoked_at: null });
    expect(r.user_agent).toContain("Chrome");
  });

  it("answers revoked for a session Supabase no longer holds", async () => {
    expect(await check(randomUUID(), staff)).toBe("revoked");
  });

  it("lists the user's own devices and marks this one", async () => {
    const a = await signIn(staff);
    const list = await onDevice(staff, a, async (c) => (await c.query(`select public.my_sessions() as r`)).rows[0].r as { id: string; current: boolean }[]);
    expect(list.find((s) => s.id === a)?.current).toBe(true);
    expect(list.every((s) => s.id === a || !s.current)).toBe(true);
  });

  it("lets only the Super Admin see everyone's devices", async () => {
    const a = await signIn(staff);
    expect(await errorOf(onDevice(staff, a, (c) => c.query(`select public.list_sessions(null)`)))).toBe("forbidden");
    const adminSession = await signIn(org.adminId);
    const all = await onDevice(org.adminId, adminSession, async (c) => (await c.query(`select public.list_sessions(null) as r`)).rows[0].r as { user_id: string }[]);
    expect(all.some((s) => s.user_id === staff)).toBe(true);
    const one = await onDevice(org.adminId, adminSession, async (c) => (await c.query(`select public.list_sessions($1) as r`, [staff])).rows[0].r as { user_id: string }[]);
    expect(one.every((s) => s.user_id === staff)).toBe(true);
  });

  it("a Super Admin sign-out ends the session, its refresh and its writes, and is audited", async () => {
    const victim = await signIn(staff);
    const adminSession = await signIn(org.adminId);
    await (await db()).query(`insert into private.trusted_devices (user_id, device_hash, expires_at) values ($1, 'h', now() + interval '7 days')`, [staff]).catch(() => undefined);
    const out = await onDevice(org.adminId, adminSession, async (c) => (await c.query(`select public.sign_out_sessions($1, $2, null) as r`, [cid(), [victim]])).rows[0].r);
    expect(out.signed_out).toBe(1);
    expect((await row(victim)).revoked_reason).toBe("admin");
    expect((await (await db()).query(`select count(*)::int n from auth.sessions where id = $1`, [victim])).rows[0].n).toBe(0);
    expect((await (await db()).query(`select count(*)::int n from private.trusted_devices where user_id = $1`, [staff])).rows[0].n).toBe(0);
    expect(await check(victim, staff)).toBe("revoked");
    expect(await errorOf(onDevice(staff, victim, (c) => c.query(`select public.my_sessions()`)))).toBe("session_ended");
    const audit = await (await db()).query(
      `select actor_user_id, diff from public.audit_logs where action = 'auth.session_signed_out' and resource_id = $1 order by seq desc limit 1`, [staff]);
    expect(audit.rows[0].actor_user_id).toBe(org.adminId);
    expect(audit.rows[0].diff.reason).toBe("admin");
  });

  it("signs out every device of one user", async () => {
    const adminSession = await signIn(org.adminId);
    const a = await signIn(staff);
    const b = await signIn(staff);
    await onDevice(org.adminId, adminSession, (c) => c.query(`select public.sign_out_sessions($1, null, $2)`, [cid(), staff]));
    expect((await row(a)).revoked_at).not.toBeNull();
    expect((await row(b)).revoked_at).not.toBeNull();
  });

  it("a user signs out their other devices but keeps this one", async () => {
    const here = await signIn(staff);
    const other = await signIn(staff);
    await onDevice(staff, here, (c) => c.query(`select public.sign_out_my_sessions($1, null)`, [cid()]));
    expect((await row(here)).revoked_at).toBeNull();
    expect((await row(other)).revoked_reason).toBe("own");
    // Another user's session id is ignored.
    const adminSession = await signIn(org.adminId);
    await onDevice(staff, here, (c) => c.query(`select public.sign_out_my_sessions($1, $2)`, [cid(), [adminSession]]));
    expect((await row(adminSession)).revoked_at).toBeNull();
  });

  it("signs out after the organisation's inactivity limit", async () => {
    const s = await signIn(staff);
    const c = await db();
    await c.query(`insert into public.settings (entity_id, level, scope_id, key, value) values ($1, 'organisation', null, 'security.auto_sign_out_idle_hours', '1'::jsonb)`, [org.entityId]);
    try {
      await c.query(`update private.app_sessions set last_seen_at = now() - interval '50 minutes' where id = $1`, [s]);
      expect(await check(s, staff)).toBe("ok");
      await c.query(`update private.app_sessions set last_seen_at = now() - interval '61 minutes' where id = $1`, [s]);
      expect(await check(s, staff)).toBe("idle");
      const audit = await c.query(`select actor_kind from public.audit_logs where action = 'auth.session_signed_out' and diff->>'session' = $1`, [s]);
      expect(audit.rows[0].actor_kind).toBe("system");
    } finally {
      await c.query(`delete from public.settings where entity_id = $1 and key = 'security.auto_sign_out_idle_hours'`, [org.entityId]);
    }
  });

  it("signs out a session that began before today's fixed sign-out time", async () => {
    const s = await signIn(staff);
    const c = await db();
    const hour = (await c.query(`select to_char((now() - interval '1 hour') at time zone 'UTC', 'HH24') || ':00' as h`)).rows[0].h as string;
    await c.query(`insert into public.settings (entity_id, level, scope_id, key, value) values ($1, 'organisation', null, 'security.auto_sign_out_at', to_jsonb($2::text))`, [org.entityId, hour]);
    try {
      const fresh = await signIn(staff); // began after the sign-out time: stays
      await c.query(`update private.app_sessions set created_at = now() - interval '2 hours' where id = $1`, [s]);
      expect(await check(s, staff)).toBe("daily");
      expect(await check(fresh, staff)).toBe("ok");
    } finally {
      await c.query(`delete from public.settings where entity_id = $1 and key = 'security.auto_sign_out_at'`, [org.entityId]);
    }
  });

  it("ends every session of a user who is switched off", async () => {
    const u = await makeUser(org, "front_desk");
    const s = await signIn(u);
    await (await db()).query(`update public.users set status = 'deactivated' where id = $1`, [u]);
    expect((await row(s)).revoked_reason).toBe("user_off");
  });

  it("a token without a session id (jobs, older tests) is not affected", async () => {
    const r = await as(staff, async (c) => (await c.query(`select public.my_sessions() as r`)).rows[0].r);
    expect(Array.isArray(r)).toBe(true);
  });
});
