/** Who may act on whom (D-0284): never on someone with more rights, and one active Super Admin always stays. */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, roleId, SERVER_SECRET, signedIn, type Org } from "./helpers";

let org: Org;
let manager: string;
let above: string; // same location, one right more than the manager
const HASH = "$2a$10$" + "a".repeat(53);
const sql = async (q: string, args: unknown[] = []) => (await (await db()).query(q, args)).rows;

/** Calls as the person and keeps the result, as a request does. A refusal is an answer, so that it stays recorded. */
const call = async (who: string, fn: string, args: unknown[]): Promise<Record<string, unknown>> =>
  asCommit(who, async (c) => (await c.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) r`, args)).rows[0].r);
const refused = async (who: string, fn: string, args: unknown[]) => (await call(who, fn, args)).refused ?? "no";
const recorded = (who: string, whom: string) => sql(`select diff from public.audit_logs where action = 'users.refused' and actor_user_id = $1 and resource_id = $2 order by seq`, [who, whom]);

beforeAll(async () => {
  org = await makeOrg("people");
  manager = await makeUser(org, "branch_manager");
  // A role of its own: all of the manager's rights and one more.
  const base = await roleId(org.entityId, "branch_manager");
  const [{ id: more }] = await sql(`insert into public.roles (entity_id, name, tier, location_scope) values ($1, 'Area lead', 2, 'assigned') returning id`, [org.entityId]);
  await sql(`insert into public.role_permissions (entity_id, role_id, permission_key)
    select $1::uuid, $2::uuid, permission_key from public.role_permissions where role_id = $3
    union select $1::uuid, $2::uuid, (select key from public.permission_catalogue c where key not in ('users.no_admin_set_password', 'users.no_skip_forced_change') and not exists (select 1 from public.role_permissions x where x.role_id = $3 and x.permission_key = c.key) order by key limit 1)`,
    [org.entityId, more, base]);
  above = await makeUser(org, "front_desk");
  await sql(`update public.users set role_id = $2 where id = $1`, [above, more]);
  await sql(`insert into public.role_permissions (entity_id, role_id, permission_key) values ($1, $2, 'users.delete') on conflict do nothing`, [org.entityId, base]);
  await sql(`insert into public.role_permissions (entity_id, role_id, permission_key) values ($1, $2, 'users.delete') on conflict do nothing`, [org.entityId, more]);
});
afterAll(closeDb);

/** Everything one person can do to another, with values that would work. */
const actions = (whom: string): [string, unknown[]][] => [
  ["set_user_password", [cid(), whom, HASH, true, SERVER_SECRET]],
  ["force_password_reset", [cid(), whom]],
  ["set_user_status", [cid(), whom, "suspended"]],
  ["set_user_status", [cid(), whom, "active"]],
  ["update_user", [cid(), whom, { full_name: "New Name" }]],
  ["rename_user", [cid(), whom, `new_${randomUUID().slice(0, 8)}`]],
  ["set_user_assignments", [cid(), whom, org.locationId, [], []]],
  ["set_user_location_modules", [cid(), whom, org.locationId, []]],
  ["set_user_two_factor", [cid(), whom, false, false]],
  ["create_user_invite", [whom, createHash("sha256").update(cid()).digest("hex")]],
];

describe("a person with a right the caller lacks", () => {
  it("is out of reach for every action, and every refusal is recorded", async () => {
    const [{ full_name: name }] = await sql(`select full_name from public.users where id = $1`, [above]);
    const list = actions(above);
    for (const [fn, args] of list) expect([fn, await refused(manager, fn, args)]).toEqual([fn, "person_has_more_rights"]);
    expect(await asCommit(manager, async (c) => {
      await c.query(`select public.force_password_reset($1, $2)`, [cid(), above]);
      return (await c.query(`select current_setting('response.status') s`)).rows[0].s;
    })).toBe("403"); // the caller gets an error, although the record is kept
    expect((await recorded(manager, above)).map((r) => r.diff)).toEqual([...list.map(([fn]) => fn), "force_password_reset"].map((action) => ({ action, code: "person_has_more_rights" })));
    expect(await sql(`select full_name, status from public.users where id = $1`, [above])).toEqual([{ full_name: name, status: "active" }]);
    expect(await sql(`select 1 from private.user_invites where user_id = $1`, [above])).toEqual([]);
  });

  it("a Super Admin is out of reach too, and a Super Admin reaches everyone", async () => {
    expect(await refused(manager, "set_user_password", [cid(), org.adminId, HASH, true, SERVER_SECRET])).toBe("person_has_more_rights");
    for (const [fn, args] of actions(above).slice(1, 9)) expect([fn, await refused(org.adminId, fn, args)]).toEqual([fn, "no"]);
  });

  it("someone with the same rights or fewer is within reach", async () => {
    const below = await makeUser(org, "front_desk");
    const equal = await makeUser(org, "branch_manager");
    for (const whom of [below, equal]) for (const [fn, args] of actions(whom).slice(1, 9)) expect([fn, await refused(manager, fn, args)]).toEqual([fn, "no"]);
  });

  it("a limit on the other person's role is not a right", async () => {
    const limited = await makeUser(org, "viewer");
    await sql(`insert into public.role_permissions (entity_id, role_id, permission_key) values ($1, (select role_id from public.users where id = $2), 'users.no_admin_set_password')`, [org.entityId, limited]);
    expect(await refused(manager, "force_password_reset", [cid(), limited])).toBe("no");
  });

  it("cannot be put on or taken off a counter or a waiting area from that side either", async () => {
    const save = async (fn: string, id: string | null, p: object) => (await call(org.adminId, fn, [cid(), org.locationId, id, p])).id as string;
    const hall = await save("save_hall", null, { name: "Side room", seats: 10 });
    const counter = await save("save_counter", null, { name: "Side desk", type: "front_desk", hall_ids: [hall] });
    const c = await sql(`select name from public.counters where id = $1`, [counter]);
    const saveCounter = (users: string[]) => refused(manager, "save_counter", [cid(), org.locationId, counter, { name: c[0].name, user_ids: users }]);
    const saveHall = (users: string[]) => refused(manager, "save_hall", [cid(), org.locationId, hall, { name: "Side room", seats: 10, operator_ids: users }]);
    const below = await makeUser(org, "front_desk");
    expect(await saveCounter([below])).toBe("no");
    expect(await saveCounter([below, above])).toBe("person_has_more_rights");
    expect(await saveHall([above])).toBe("person_has_more_rights");
    await sql(`insert into public.user_counters (entity_id, user_id, counter_id) values ($1, $2, $3)`, [org.entityId, above, counter]);
    expect(await saveCounter([below, above])).toBe("no"); // already there and stays
    expect(await saveCounter([below])).toBe("person_has_more_rights");
    expect(await sql(`select 1 from public.user_counters where user_id = $1 and counter_id = $2`, [above, counter])).toHaveLength(1);
    await sql(`delete from public.user_counters where user_id = $1`, [above]);
  });

  it("the refusal on a counter's page says about whom; one who has left it or the location does not hold the page back", async () => {
    const save = async (fn: string, id: string | null, p: object) => (await call(org.adminId, fn, [cid(), org.locationId, id, p])).id as string;
    const counter = await save("save_counter", null, { name: "Far desk", type: "front_desk", user_ids: [above] });
    const had = (await recorded(manager, above)).length;
    const rename = (users: string[]) => refused(manager, "save_counter", [cid(), org.locationId, counter, { name: "Far desk 2", user_ids: users }]);
    expect(await rename([])).toBe("person_has_more_rights");
    expect((await recorded(manager, above)).slice(had).map((r) => r.diff)).toEqual([{ action: "save_counter", code: "person_has_more_rights" }]);
    await sql(`update public.users set status = 'deactivated' where id = $1`, [above]);
    expect(await rename([])).toBe("no");
    await sql(`update public.users set status = 'active' where id = $1`, [above]);
  });

  it("cannot be linked to a provider or unlinked from one", async () => {
    const save = (who: string, id: string | null, user: string | null) => call(who, "save_provider", [cid(), id, { name: "Meera", user_id: user, location_ids: [org.locationId] }]);
    expect((await save(manager, null, above)).refused).toBe("person_has_more_rights");
    const { id } = await save(org.adminId, null, above);
    expect((await save(manager, id as string, null)).refused).toBe("person_has_more_rights");
    expect((await save(manager, id as string, above)).refused).toBeUndefined();
    await save(org.adminId, id as string, null);
  });

  it("two-factor reset and signing out someone's devices: refused for all but a Super Admin, and recorded", async () => {
    const [m, u] = [await makeUser(org, "branch_manager"), await makeUser(org, "viewer")];
    expect(await refused(m, "reset_user_two_factor", [cid(), u])).toBe("forbidden");
    expect(await refused(m, "sign_out_sessions", [cid(), null, u])).toBe("forbidden");
    expect((await recorded(m, u)).map((r) => r.diff.action)).toEqual(["reset_user_two_factor", "sign_out_sessions"]);
  });

  it("a module switched off for the caller at a location counts there, and they switch it on for nobody", async () => {
    const [{ id: second }] = await sql(`insert into public.locations (entity_id, location_code, name) values ($1, '77', 'Second') returning id`, [org.entityId]);
    const [m, peer] = [await makeUser(org, "branch_manager", [org.locationId, second]), await makeUser(org, "branch_manager")];
    const off = (who: string, whom: string, modules: string[]) => refused(who, "set_user_location_modules", [cid(), whom, org.locationId, modules]);
    const above_ = async (ids: string[]) => as(m, async (c) => (await c.query(`select public.people_above($1) r`, [ids])).rows[0].r);
    expect(await above_([peer, m, org.adminId])).toEqual([org.adminId]);
    expect(await off(org.adminId, m, ["bookings"])).toBe("no");
    expect(await refused(m, "force_password_reset", [cid(), peer])).toBe("person_has_more_rights");
    expect(await above_([peer, m])).toEqual([peer]);
    const isOff = async (whom: string) => (await sql(`select array_agg(module_key order by module_key) m from public.user_location_module_exclusions where user_id = $1`, [whom]))[0].m;
    await off(m, m, []);
    expect(await isOff(m)).toEqual(["bookings"]);
    await off(m, m, ["stops"]);
    expect(await isOff(m)).toEqual(["bookings", "stops"]);
    await off(org.adminId, peer, ["bookings", "stops"]);
    expect(await refused(m, "force_password_reset", [cid(), peer])).toBe("no");
    await off(m, peer, []);
    expect(await isOff(peer)).toEqual(["bookings", "stops"]);
    // Someone they add starts the same way.
    const added = await call(m, "create_user", [cid(), { username: `add_${randomUUID().slice(0, 8)}`, full_name: "Test Person", email: `${randomUUID()}@example.test`, role_id: await roleId(org.entityId, "front_desk"), location_ids: [org.locationId] }]);
    expect(await isOff(added.id as string)).toEqual(["bookings", "stops"]);
  });

  it("a new role brings no module that is off for whoever gives the role", async () => {
    const [{ id: second }] = await sql(`insert into public.locations (entity_id, location_code, name) values ($1, '78', 'Third') returning id`, [org.entityId]);
    const [m, u] = [await makeUser(org, "branch_manager", [org.locationId, second]), await makeUser(org, "viewer", [org.locationId, second])];
    await sql(`insert into public.user_location_module_exclusions (entity_id, user_id, location_id, module_key) values ($1, $2, $3, 'arrival')`, [org.entityId, m, org.locationId]);
    expect(await refused(m, "update_user", [cid(), u, { role_id: await roleId(org.entityId, "front_desk") }])).toBe("no");
    expect(await sql(`select location_id, module_key from public.user_location_module_exclusions where user_id = $1`, [u])).toEqual([{ location_id: org.locationId, module_key: "arrival" }]);
    // A Super Admin gives the whole role.
    const w = await makeUser(org, "viewer", [org.locationId]);
    await call(org.adminId, "update_user", [cid(), w, { role_id: await roleId(org.entityId, "front_desk") }]);
    expect(await sql(`select 1 from public.user_location_module_exclusions where user_id = $1`, [w])).toEqual([]);
  });

  it("the right to every report stands for each single one", async () => {
    const role = async (name: string, keys: string[]) => {
      const [{ id }] = await sql(`insert into public.roles (entity_id, name, tier, location_scope) values ($1, $2, 2, 'assigned') returning id`, [org.entityId, name]);
      await sql(`insert into public.role_permissions (entity_id, role_id, permission_key) select $1, $2, unnest($3::text[])`, [org.entityId, id, keys]);
      const u = await makeUser(org, "viewer");
      await sql(`update public.users set role_id = $2 where id = $1`, [u, id]);
      return u;
    };
    const boss = await role("All reports", ["users.view", "users.manage", "reports.view", "reports.all"]);
    const clerk = await role("One report", ["reports.view", "reports.wait.view"]);
    expect(await refused(boss, "force_password_reset", [cid(), clerk])).toBe("no");
    const some = await role("Some reports", ["users.view", "users.manage", "reports.view", "reports.wait.view"]);
    expect(await refused(some, "force_password_reset", [cid(), boss])).toBe("person_has_more_rights");
  });

  it("the ready-made roles: a branch manager runs everybody who works in the branch", async () => {
    const m = await makeUser(org, "branch_manager");
    for (const t of ["front_desk", "front_desk_queue", "provider", "touchpoint", "pipeline_entry", "pipeline_stage", "viewer"]) {
      expect([t, await refused(m, "force_password_reset", [cid(), await makeUser(org, t)])]).toEqual([t, "no"]);
    }
    expect(await refused(m, "force_password_reset", [cid(), org.adminId])).toBe("person_has_more_rights");
  });

  it("the three new rights reach a branch manager role nobody changed, and no role a company trimmed itself", async () => {
    const file = readFileSync("supabase/migrations/20261230000500_branch_manager_rights.sql", "utf8");
    const NEW = ["direct_tokens.create", "reports.own_stats", "touches.create"];
    const [plain, trimmed] = [await roleId((await makeOrg("plain")).entityId, "branch_manager"), await roleId((await makeOrg("trimmed")).entityId, "branch_manager")];
    const c = await db();
    await c.query("begin");
    try {
      // As it was before: the template and both roles without the three; one role also lost a right its company took away.
      await c.query(`update public.role_templates set permissions = array(select p from unnest(permissions) p where not p = any($1)) where key = 'branch_manager'`, [NEW]);
      await c.query(`delete from public.role_permissions where role_id = any($1) and permission_key = any($2)`, [[plain, trimmed], NEW]);
      await c.query(`delete from public.role_permissions where role_id = $1 and permission_key = 'templates.manage'`, [trimmed]);
      await c.query(file);
      const has = async (id: string) => (await c.query(`select permission_key k from public.role_permissions where role_id = $1 and permission_key = any($2) order by 1`, [id, NEW])).rows.map((r) => r.k);
      expect(await has(plain)).toEqual(NEW);
      expect(await has(trimmed)).toEqual([]);
    } finally {
      await c.query("rollback");
    }
  });

  it("someone without the right to manage people at all is refused, and that is recorded as well", async () => {
    const desk = await makeUser(org, "front_desk");
    expect(await refused(desk, "set_user_password", [cid(), manager, HASH, true, SERVER_SECRET])).toBe("forbidden");
    expect((await recorded(desk, manager)).map((r) => r.diff)).toEqual([{ action: "set_user_password", code: "forbidden" }]);
  });

  it("a person of another organisation is simply not found", async () => {
    const other = await makeOrg("people-b");
    expect(await errorOf(as(manager, (c) => c.query(`select public.force_password_reset($1, $2)`, [cid(), other.adminId])))).toBe("not_found");
  });
});

/** A request of its own, held open until it is committed. */
const open = async (who: string) => {
  const url = new URL(process.env.DATABASE_URL ?? "postgres://postgres@localhost:5432/postgres");
  const [{ name }] = await sql(`select current_database() name`);
  url.pathname = `/${name}`;
  const claims = await signedIn(who);
  const c = new Client({ connectionString: url.toString() });
  await c.connect();
  await c.query("begin");
  await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
  await c.query("set local role authenticated");
  return c;
};

describe("the last active Super Admin", () => {
  const superAdmin = async (o: Org, status = "active") => {
    const id = await makeUser(o, "front_desk");
    await sql(`update public.users set role_id = (select role_id from public.users where id = $2), status = $3 where id = $1`, [id, o.adminId, status]);
    return id;
  };

  it("stays: one who was only invited does not count", async () => {
    const o = await makeOrg("lastsa");
    const invited = await superAdmin(o, "invited");
    const [{ role_id: desk }] = await sql(`select id role_id from public.roles where entity_id = $1 and template_key = 'front_desk'`, [o.entityId]);
    // Asked by a second Super Admin who is suspended in the same moment, so only the count can refuse it.
    const second = await superAdmin(o);
    const claims = await signedIn(second);
    const c = await db();
    const by = async (fn: string, args: unknown[]) => {
      await c.query("begin");
      try {
        await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
        return (await c.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) r`, args)).rows[0].r;
      } finally { await c.query("rollback"); }
    };
    expect(await by("set_user_status", [cid(), o.adminId, "suspended"])).toEqual({ ok: true }); // the second stays active
    await sql(`update public.users set status = 'invited' where id = $1`, [second]);
    await sql(`create or replace function pg_temp.keep(uuid, uuid) returns void language sql as $f$ select private.require_other_super_admin($1, $2) $f$`);
    expect(await errorOf(sql(`select pg_temp.keep($1, $2)`, [o.entityId, o.adminId]))).toBe("last_super_admin");
    await sql(`update public.users set status = 'active' where id = $1`, [second]);
    expect(await call(o.adminId, "set_user_status", [cid(), second, "suspended"])).toEqual({ ok: true });
    // The only active one cannot be suspended, moved to another role or removed by anyone.
    expect(await errorOf(sql(`select private.require_other_super_admin($1, $2)`, [o.entityId, o.adminId]))).toBe("last_super_admin");
    expect(await errorOf(as(o.adminId, (x) => x.query(`select public.update_user($1, $2, $3)`, [cid(), o.adminId, { role_id: desk, location_ids: [o.locationId] }])))).toBe("last_super_admin");
    expect(await call(o.adminId, "set_user_status", [cid(), invited, "deactivated"])).toEqual({ ok: true }); // an invited one may go
  });

  it("two who suspend each other in the same second: one stays active", async () => {
    const o = await makeOrg("samesec");
    const second = await superAdmin(o);
    const [a, b] = [await open(o.adminId), await open(second)];
    try {
      await a.query(`select public.set_user_status($1, $2, 'suspended')`, [cid(), second]);
      const later = b.query(`select public.set_user_status($1, $2, 'suspended') r`, [cid(), o.adminId]).then(() => "no error", (e: Error) => e.message);
      await new Promise((r) => setTimeout(r, 300));
      await a.query("commit");
      expect(await later).toMatch(/^QD:/);
      await b.query("rollback");
    } finally { await a.end(); await b.end(); }
    expect(await sql(`select id from public.users where entity_id = $1 and status = 'active'`, [o.entityId])).toEqual([{ id: o.adminId }]);
  });

  it("stays when the role is handed to someone who is suspended or moved in the same second, whichever comes first", async () => {
    for (const other of ["suspend", "move"]) for (const handoverFirst of [true, false]) {
      const o = await makeOrg("handsec");
      const to = await makeUser(o, "viewer");
      const m = await makeUser(o, "branch_manager");
      await sql(`insert into public.role_permissions (entity_id, role_id, permission_key) values ($1, $2, 'users.delete') on conflict do nothing`, [o.entityId, await roleId(o.entityId, "branch_manager")]);
      const [{ id: offer }] = await sql(`insert into private.super_admin_handovers (entity_id, from_user, to_user, mode, from_role_after, expires_at)
        values ($1, $2, $3, 'transfer', $4, now() + interval '1 hour') returning id`, [o.entityId, o.adminId, to, await roleId(o.entityId, "viewer")]);
      const [a, b] = [await open(to), await open(m)];
      const accept = () => a.query(`select public.accept_super_admin_handover($1, $2)`, [SERVER_SECRET, offer]);
      const act = () => other === "suspend" ? b.query(`select public.set_user_status($1, $2, 'suspended')`, [cid(), to])
        : b.query(`select public.update_user($1, $2, $3)`, [cid(), to, { role_id: roleOther }]);
      const roleOther = await roleId(o.entityId, "viewer");
      const settle = (p: Promise<unknown>) => p.then(() => "commit", () => "rollback");
      const [first, second, one, two] = handoverFirst ? [accept, act, a, b] as const : [act, accept, b, a] as const;
      try {
        await one.query("select 1");
        await first();
        const later = settle(second());
        await new Promise((r) => setTimeout(r, 200));
        await one.query("commit");
        await two.query(await later);
      } finally { await a.end(); await b.end(); }
      const [{ n }] = await sql(`select count(*)::int n from public.users u join public.roles r on r.id = u.role_id where u.entity_id = $1 and r.tier = 1 and u.status = 'active'`, [o.entityId]);
      expect([other, handoverFirst, n]).toEqual([other, handoverFirst, 1]);
    }
  });
});

describe("a sign-in email", () => {
  /** What Supabase Auth does when someone asks it for another address. */
  const throughAuth = async (uid: string, column: string, email: string) => {
    const c = await db();
    await c.query(`set session authorization supabase_auth_admin`);
    try { return (await c.query(`update auth.users set ${column} = $2 where id = $1`, [uid, email])).rowCount; } finally { await c.query(`reset session authorization`); }
  };
  const addAuth = async (uid: string) => {
    const [{ email }] = await sql(`select email from public.users where id = $1`, [uid]);
    await sql(`insert into auth.users (id, email, encrypted_password) values ($1, $2, 'x') on conflict (id) do nothing`, [uid, email]);
    await sql(`insert into auth.identities (user_id, provider, provider_id, identity_data) values ($1::uuid, 'email', $1::text, jsonb_build_object('email', $2::text)) on conflict do nothing`, [uid, email]);
    return email as string;
  };

  it("of a Super Admin is never changed here, not even by a Super Admin; the other fields are", async () => {
    const mail = await addAuth(org.adminId);
    const change = (p: object) => as(org.adminId, (c) => c.query(`select public.update_user($1, $2, $3)`, [cid(), org.adminId, p]));
    expect(await errorOf(change({ full_name: "Asha", email: "new-owner@example.test" }))).toBe("super_admin_email_fixed");
    expect(await errorOf(change({ full_name: "Asha", email: mail.toUpperCase() }))).toBe("no error");
  });

  it("of anyone else is changed by a Super Admin, and is then the one they sign in with", async () => {
    const u = await makeUser(org, "viewer");
    await addAuth(u);
    const next = `moved-${randomUUID().slice(0, 8)}@example.test`;
    expect(await call(org.adminId, "update_user", [cid(), u, { email: next }])).toEqual({ ok: true });
    expect(await sql(`select a.email, i.identity_data ->> 'email' known from auth.users a join auth.identities i on i.user_id = a.id where a.id = $1`, [u])).toEqual([{ email: next, known: next }]);
    // Somebody whose account Supabase has not made yet gets it with the new address.
    const waiting = await makeUser(org, "viewer");
    await sql(`insert into private.auth_provisioning (user_id, email) values ($1, 'old@example.test') on conflict (user_id) do update set email = excluded.email, done_at = null`, [waiting]);
    const after = `later-${randomUUID().slice(0, 8)}@example.test`;
    await call(org.adminId, "update_user", [cid(), waiting, { email: after }]);
    expect(await sql(`select email from private.auth_provisioning where user_id = $1`, [waiting])).toEqual([{ email: after }]);
  });

  it("cannot be changed at Supabase Auth itself", async () => {
    const u = await makeUser(org, "viewer");
    await addAuth(u);
    expect(await errorOf(throughAuth(u, "email", "mine@example.test"))).toBe("forbidden");
    expect(await errorOf(throughAuth(u, "email_change", "mine@example.test"))).toBe("forbidden");
    expect(await throughAuth(u, "email_change", "")).toBe(1); // what every sign-in may write
  });
});
