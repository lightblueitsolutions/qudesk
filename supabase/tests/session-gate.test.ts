/** Only a sign-in made through QuDesk opens data (D-0280), and only with QuDesk's server for the steps that need it (D-0281, D-0282). */
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aiProof, as, asClaims, asCommit, cid, closeDb, db, ensureProductAdmin, errorOf, makeOrg, makeUser, rawSession, SERVER_SECRET, signedIn, type Org } from "./helpers";

let org: Org;
let desk: string;
beforeAll(async () => {
  org = await makeOrg("gate");
  desk = await makeUser(org, "front_desk");
});
afterAll(closeDb);

const sql = async (q: string, args: unknown[] = []) => (await (await db()).query(q, args)).rows;
const anon = async (q: string, args: unknown[]) => (await as(null, (c) => c.query(q, args), { commit: true })).rows[0].r;
const check = (session: string, uid: string) => anon(`select public.auth_session_check($1, $2, $3) r`, [SERVER_SECRET, session, uid]);
const complete = (session: string, uid: string, method: string | null = "password") =>
  anon(`select public.auth_session_complete($1, $2, $3, null, null, null, $4) r`, [SERVER_SECRET, session, uid, method]);
const entityOf = (claims: Record<string, unknown>, direct = false) =>
  asClaims(claims, async (c) => (await c.query(`select private.current_entity_id() e`)).rows[0].e as string | null, { direct });

/** Every public function a signed-in person may call, called with empty values; what gave data back. */
async function everyFunction(claims: Record<string, unknown>, direct = false): Promise<string[]> {
  const fns = await sql(`select p.proname, p.proretset,
      (select coalesce(string_agg(format('null::%s', format_type(t, null)), ', '), '') from unnest(p.proargtypes::oid[]) t) args
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f' and has_function_privilege('authenticated', p.oid, 'execute')
      and not has_function_privilege('anon', p.oid, 'execute') order by 1`);
  expect(fns.length).toBeGreaterThan(120);
  return asClaims(claims, async (c) => {
    const gave: string[] = [];
    for (const f of fns) {
      await c.query("savepoint f");
      try {
        const r = (await c.query(f.proretset ? `select * from public.${f.proname}(${f.args})` : `select public.${f.proname}(${f.args}) r`)).rows;
        const v = f.proretset ? (r.length ? r : null) : r[0]?.r;
        const empty = [undefined, "null", `""`, "false", "[]", `{"kind":"none"}`, `{"counter":null}`].includes(JSON.stringify(v));
        if (!empty) gave.push(f.proname);
      } catch { /* refused */ }
      await c.query("rollback to savepoint f");
    }
    return gave;
  }, { direct });
}

/** Rows a person can read straight from the tables. The shared catalogues hold no organisation's data. */
async function rowsRead(claims: Record<string, unknown>, direct = false): Promise<Record<string, number>> {
  const shared = ["plans", "role_templates", "permission_catalogue", "setting_definitions"];
  const tables = await sql(`select c.relname t from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v') and has_table_privilege('authenticated', c.oid, 'select') order by 1`);
  const cols = await sql(`select table_name t, exists (select 1 from information_schema.columns x where x.table_schema = 'public' and x.table_name = i.table_name and x.column_name = 'entity_id') own
    from information_schema.tables i where table_schema = 'public'`);
  const own = new Map(cols.map((c) => [c.t, c.own]));
  return asClaims(claims, async (c) => {
    const out: Record<string, number> = {};
    for (const { t } of tables) {
      if (shared.includes(t)) continue;
      // Rows without an organisation are QuDesk's own defaults (words, templates).
      const n = (await c.query(`select count(*)::int n from public.${t}${own.get(t) ? " where entity_id is not null" : ""}`)).rows[0].n as number;
      if (n) out[t] = n;
    }
    return out;
  }, { direct });
}

/** An answer that tells the app what to do next and holds no data. */
const NO_DATA = ["password_change_needs"];

describe("a session QuDesk did not open", () => {
  it("gets nothing: no function answers and no table shows a row", async () => {
    for (const uid of [desk, org.adminId]) {
      const claims = { sub: uid, session_id: await rawSession(uid) };
      expect(await everyFunction(claims)).toEqual(NO_DATA);
      expect(await rowsRead(claims)).toEqual({});
      expect(await asClaims(claims, async (c) => (await c.query(`select private.my_realtime_topics() t`)).rows[0].t)).toEqual([]);
    }
  });

  it("the same calls do answer the same person after signing in through QuDesk", async () => {
    const claims = await signedIn(org.adminId);
    expect((await everyFunction(claims)).length).toBeGreaterThan(5);
    expect((await rowsRead(claims)).locations).toBe(1);
  });

  it("a token that names no session is refused", async () => {
    expect(await entityOf({ sub: desk })).toBeNull();
    expect(await errorOf(asClaims({ sub: desk }, (c) => c.query(`select public.my_sessions()`)))).toBe("session_ended");
  });

  it("is not taken in by the check on each page: only the end of a sign-in records one", async () => {
    const s = await rawSession(desk);
    expect(await check(s, desk)).toBe("revoked");
    expect(await sql(`select 1 from private.app_sessions where id = $1`, [s])).toEqual([]);
    expect(await complete(s, desk)).toBe(true);
    expect(await check(s, desk)).toBe("ok");
    expect(await entityOf({ sub: desk, session_id: s })).toBe(org.entityId);
  });

  it("another person's recorded session does not help", async () => {
    const s = (await signedIn(org.adminId)).session_id;
    expect(await entityOf({ sub: desk, session_id: s })).toBeNull();
  });

  it("a session that Supabase ended stops reading at once, not only writing", async () => {
    const s = await rawSession(desk);
    await complete(s, desk);
    await sql(`delete from auth.sessions where id = $1`, [s]);
    expect(await entityOf({ sub: desk, session_id: s })).toBeNull();
  });
});

describe("product admins", () => {
  it("are held to the same rule, with their sessions recorded and signed out when idle", async () => {
    const pa = await ensureProductAdmin();
    const s = await rawSession(pa);
    const claims = { sub: pa, session_id: s };
    const orgs = (c: Client) => c.query(`select public.platform_organisations() r`);
    expect(await errorOf(asClaims(claims, orgs))).toBe("forbidden");
    expect(await check(s, pa)).toBe("revoked");
    expect(await everyFunction(claims)).toEqual(NO_DATA);
    expect(await complete(s, pa)).toBe(true);
    expect(await check(s, pa)).toBe("ok");
    expect((await asClaims(claims, orgs)).rows[0].r).toBeTruthy();
    await sql(`update private.app_sessions set last_seen_at = now() - interval '9 hours' where id = $1`, [s]);
    expect(await check(s, pa)).toBe("idle");
    expect(await errorOf(asClaims(claims, orgs))).toBe("forbidden");
  });

  it("nobody else's session is recorded", async () => {
    const stranger = randomUUID();
    expect(await complete(await rawSession(stranger), stranger)).toBe(false);
  });
});

describe("a password that must be changed first", () => {
  const flagged = async (set: string) => {
    const u = await makeUser(org, "branch_manager");
    await sql(`update public.users set ${set} where id = $1`, [u]);
    return u;
  };

  it("opens nothing until it is changed, for a forced change and for an unfinished invite", async () => {
    for (const set of ["force_password_reset = true", "status = 'invited'"]) {
      const u = await flagged(set);
      const claims = await signedIn(u);
      expect(await rowsRead(claims)).toEqual({});
      expect(await everyFunction(claims)).toEqual(["app_shell_context", "password_change_needs"]);
      const shell = await as(u, async (c) => (await c.query(`select public.app_shell_context() r`)).rows[0].r);
      expect(shell).toEqual({ kind: "set_password" });
    }
  });

  it("the person cannot say it is done: only QuDesk's server can, after the password is saved", async () => {
    const u = await flagged("force_password_reset = true");
    expect(await errorOf(as(u, (c) => c.query(`select public.password_changed('not the secret')`)))).toBe("forbidden");
    expect(await errorOf(as(u, (c) => c.query(`select public.password_changed(null)`)))).toBe("forbidden");
    expect(await errorOf(as(u, (c) => c.query(`select public.password_changed($1)`, [SERVER_SECRET])))).toBe("forbidden"); // nothing was saved
    await asCommit(u, (c) => c.query(`select public.password_change_start($1)`, [SERVER_SECRET]));
    await savePassword(u, "new");
    await asCommit(u, (c) => c.query(`select public.password_changed($1)`, [SERVER_SECRET]));
    expect(await sql(`select status, force_password_reset f from public.users where id = $1`, [u])).toEqual([{ status: "active", f: false }]);
    expect(await entityOf(await signedIn(u))).toBe(org.entityId);
  });

  it("forcing a change signs the person out everywhere, so the next step is a sign-in", async () => {
    const u = await makeUser(org, "provider");
    const s = (await signedIn(u)).session_id;
    await asCommit(org.adminId, (c) => c.query(`select public.force_password_reset($1, $2)`, [cid(), u]));
    expect(await check(s, u)).toBe("revoked");
    expect(await sql(`select revoked_reason r from private.app_sessions where id = $1`, [s])).toEqual([{ r: "password" }]);
  });
});

/** What Supabase Auth does when a new password is saved through it. */
async function savePassword(uid: string, hash: string) {
  await sql(`insert into auth.users (id, email, encrypted_password) values ($1, $2, 'first') on conflict (id) do nothing`, [uid, `sg-${uid.slice(0, 8)}@example.test`]);
  const c = await db();
  await c.query(`set session authorization supabase_auth_admin`);
  try { return (await c.query(`update auth.users set encrypted_password = $2 where id = $1`, [uid, hash])).rowCount; } finally { await c.query(`reset session authorization`); }
}

describe("changing a password", () => {
  const start = (session: string, uid: string, args: unknown[]) => asClaims({ sub: uid, session_id: session }, (c) =>
    c.query(`select public.password_change_start(${args.map((_, i) => `$${i + 1}`).join(", ")})`, args));
  const needs = (session: string, uid: string) => asClaims({ sub: uid, session_id: session }, async (c) =>
    (await c.query(`select public.password_change_needs() r`)).rows[0].r as string);
  const signIn = async (uid: string, method: string, ago: string) => {
    const s = await rawSession(uid);
    await complete(s, uid, method);
    await sql(`update private.app_sessions set created_at = now() - $2::interval where id = $1`, [s, ago]);
    return s;
  };

  it("no one's password is saved unless QuDesk's server asked for it just before", async () => {
    const u = await makeUser(org, "provider");
    expect(await errorOf(savePassword(u, "straight at Supabase"))).toBe("forbidden");
    expect(await errorOf(as(u, (c) => c.query(`select public.password_change_start(null, true, true)`)))).toBe("forbidden");
    await asCommit(u, (c) => c.query(`select public.password_change_start($1, true, true)`, [SERVER_SECRET]));
    expect(await savePassword(u, "asked")).toBe(1);
    expect(await errorOf(savePassword(u, "again"))).toBe("forbidden");
  });

  it("asks for the current password", async () => {
    const s = await signIn(desk, "password", "1 minute");
    expect(await needs(s, desk)).toBe("current");
    expect(await errorOf(start(s, desk, [SERVER_SECRET]))).toBe("current_password_needed");
    expect(await errorOf(start(s, desk, [SERVER_SECRET, true, true]))).toBe("no error");
  });

  it("not just after a sign-in with an emailed code, the way back from a forgotten password", async () => {
    expect(await needs(await signIn(desk, "code", "14 minutes"), desk)).toBe("nothing");
    expect(await needs(await signIn(desk, "code", "16 minutes"), desk)).toBe("current");
  });

  it("not when it must be changed and the sign-in is fresh; an old sign-in signs in again first", async () => {
    const u = await makeUser(org, "provider");
    await sql(`update public.users set force_password_reset = true where id = $1`, [u]);
    const fresh = await signIn(u, "password", "50 minutes");
    expect(await needs(fresh, u)).toBe("nothing");
    expect(await errorOf(start(fresh, u, [SERVER_SECRET]))).toBe("no error");
    const old = await signIn(u, "password", "61 minutes");
    expect(await needs(old, u)).toBe("sign_in");
    expect(await errorOf(start(old, u, [SERVER_SECRET, true, true]))).toBe("session_ended");
  });

  it("a product admin changes theirs the same way", async () => {
    const pa = await ensureProductAdmin();
    const s = await signIn(pa, "password", "1 minute");
    expect(await needs(s, pa)).toBe("current");
    expect(await errorOf(start(s, pa, [SERVER_SECRET, true, true]))).toBe("no error");
  });
});

describe("a password given by an administrator", () => {
  const hash = "$2a$10$" + "a".repeat(53);
  it("is taken only from QuDesk's server, which checks the password rule", async () => {
    const role = (await sql(`select role_id r from public.users where id = $1`, [desk]))[0].r;
    const short = cid().slice(0, 8);
    const create = (secret: string | null) => as(org.adminId, (c) => c.query(`select public.create_user($1, $2, $3, false, $4)`, [cid(), {
      username: `sg_${short}`, full_name: "Test Person", email: `sg-${short}@example.test`, role_id: role, location_ids: [org.locationId] }, hash, secret]));
    expect(await errorOf(create(null))).toBe("forbidden");
    expect(await errorOf(create("guess"))).toBe("forbidden");
    expect(await errorOf(create(SERVER_SECRET))).toBe("no error");
    const set = (secret: string | null) => as(org.adminId, (c) => c.query(`select public.set_user_password($1, $2, $3, false, $4)`, [cid(), desk, hash, secret]));
    expect(await errorOf(set(null))).toBe("forbidden");
    expect(await errorOf(set(SERVER_SECRET))).toBe("no error");
  });
});

describe("an AI app's pass", () => {
  it("works only through QuDesk's AI address", async () => {
    const o = await makeOrg("gateai");
    const app = (await sql(`insert into auth.oauth_clients (client_name) values ('AI app') returning id`))[0].id as string;
    await asCommit(o.adminId, (c) => c.query(`select public.set_ai_assistant_access($1, true)`, [cid()]));
    expect(await anon(`select public.ai_connection_open($1, $2, $3, true) r`, [SERVER_SECRET, o.adminId, app])).toMatchObject({ ok: true });
    const session = (await sql(`insert into auth.sessions (user_id, oauth_client_id) values ($1, $2) returning id`, [o.adminId, app]))[0].id as string;
    const claims = { sub: o.adminId, session_id: session, client_id: app };
    expect(await entityOf(claims)).toBe(o.entityId);
    expect(await entityOf(claims, true)).toBeNull();
    expect(await everyFunction(claims, true)).toEqual(NO_DATA);
    expect(await rowsRead(claims, true)).toEqual({});
    expect(await errorOf(asClaims(claims, (c) => c.query(`select public.my_sessions()`), { direct: true }))).toBe("ai_access_ended");

    const withProof = (proof: string) => asClaims(claims, async (c) => {
      await c.query(`select set_config('request.headers', $1, true)`, [JSON.stringify({ "x-qd-proof": proof })]);
      return (await c.query(`select private.current_entity_id() e`)).rows[0].e as string | null;
    }, { direct: true });
    const now = Math.floor(Date.now() / 1000);
    expect(await withProof(aiProof(claims))).toBe(o.entityId);
    expect(await withProof(aiProof(claims, now - 400))).toBeNull(); // kept too long
    expect(await withProof(aiProof(claims, now + 400))).toBeNull();
    expect(await withProof(aiProof({ ...claims, session_id: randomUUID() }))).toBeNull(); // made for another pass
    expect(await withProof(aiProof(claims, now, "x".repeat(40)))).toBeNull();
    for (const junk of ["", ".", "abc", `${now}.`, `99999999999999999999.${"0".repeat(64)}`]) expect(await withProof(junk)).toBeNull();
  });

  it("a pass without a session is refused", async () => {
    const claims = { sub: org.adminId, client_id: randomUUID() };
    expect(await entityOf(claims)).toBeNull();
  });
});

