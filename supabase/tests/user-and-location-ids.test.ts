import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, db, errorOf, makeOrg, makeUser, roleId, SERVER_SECRET, type Org } from "./helpers";

/** The User ID (D-0290), the Location ID (D-0291) and staff names on old records (D-0292). */
let org: Org;
const sql = async (q: string, a: unknown[] = []) => (await (await db()).query(q, a)).rows;
const call = async (uid: string, fn: string, args: unknown[]) =>
  (await asCommit(uid, (c) => c.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) r`, args))).rows[0].r;
const numberOf = async (u: string) => (await sql(`select user_number n from public.users where id = $1`, [u]))[0].n as string | null;

beforeAll(async () => { org = await makeOrg("ids"); });

describe("User ID", () => {
  it("every new person gets 8 digits of their own, the first Super Admin too", async () => {
    const got = [await numberOf(org.adminId)];
    for (let i = 0; i < 5; i++) got.push(await numberOf(await makeUser(org, "front_desk")));
    for (const n of got) expect(n).toMatch(/^[1-9][0-9]{7}$/);
    expect(new Set(got).size).toBe(6);
  });

  it("is never a number that catches the eye, and never one that belongs or belonged to somebody", async () => {
    const fancy = async (n: string) => (await sql(`select private.is_fancy_number($1) f`, [n]))[0].f;
    for (const n of ["11111111", "12121212", "12312312", "12341234", "12345678", "87654321", "55558213", "90123718", "10000000"]) expect([n, await fancy(n)]).toEqual([n, true]);
    for (const n of ["48291736", "70618352", "2296320293"]) expect([n, await fancy(n)]).toEqual([n, false]);
    for (const n of ["1111111111", "1234512345", "1212121212", "1231231231"]) expect([n, await fancy(n)]).toEqual([n, true]);
    const made = await sql(`select private.new_user_number() n from generate_series(1, 300)`);
    for (const { n } of made) {
      expect(n).toMatch(/^[1-9][0-9]{7}$/);
      expect(await fancy(n)).toBe(false);
    }
  });

  it("cannot be typed at the start nor changed or emptied later, not even straight in the database", async () => {
    const id = randomUUID();
    await sql(`insert into public.users (id, entity_id, username, full_name, email, role_id, user_number) values ($1, $2, $3, 'Typed Number', $4, $5, '48291736')`,
      [id, org.entityId, `typed_${id.slice(0, 8)}`, `typed-${id.slice(0, 8)}@example.test`, await roleId(org.entityId, "front_desk")]);
    const n = await numberOf(id);
    expect(n).not.toBe("48291736");
    for (const to of ["70618352", null]) expect(await errorOf(sql(`update public.users set user_number = $2 where id = $1`, [id, to]))).toBe("user_number_fixed");
    await sql(`update public.users set full_name = 'Renamed' where id = $1`, [id]);
    expect(await numberOf(id)).toBe(n);
    // Gone for good: the number stays taken.
    await sql(`delete from public.users where id = $1`, [id]);
    expect(await sql(`select 1 from private.retired_user_numbers where user_number = $1`, [n])).toHaveLength(1);
    expect((await sql(`select private.user_number_taken($1) t`, [n]))[0].t).toBe(true);
  });

  it("people from before get theirs only when that is started by hand; the change is recorded and touches nobody twice", async () => {
    const [a, b] = [await makeUser(org, "front_desk"), await makeUser(org, "front_desk")];
    const c = await db();
    await c.query("alter table public.users disable trigger user_number_kept");
    await sql(`update public.users set user_number = null where id = $1`, [a]);
    await c.query("alter table public.users enable trigger user_number_kept");
    // Ordinary work on the row gives no number and takes none.
    await sql(`update public.users set full_name = 'From Before' where id = $1`, [a]);
    expect(await numberOf(a)).toBeNull();
    expect(await errorOf(sql(`update public.users set user_number = '48291736' where id = $1`, [a]))).toBe("user_number_fixed");
    const kept = await numberOf(b);
    expect((await sql(`select private.give_user_numbers() n`))[0].n).toBe(1);
    expect(await numberOf(a)).toMatch(/^[1-9][0-9]{7}$/);
    expect(await numberOf(b)).toBe(kept);
    expect((await sql(`select private.give_user_numbers() n`))[0].n).toBe(0);
    expect((await sql(`select diff from public.audit_logs where entity_id = $1 and action = 'users.numbers_given'`, [org.entityId])).map((r) => r.diff)).toEqual([{ count: 1 }]);
    expect(await errorOf(as(org.adminId, (x) => x.query(`select private.give_user_numbers()`)))).toMatch(/permission denied/);
  });

  it("nobody finds an account or signs in with it", async () => {
    const n = await numberOf(await makeUser(org, "front_desk"));
    const r = (await as(null, (c) => c.query(`select public.auth_login_lookup(p_secret => $1, p_identifier => $2, p_ip => '203.0.113.9') r`, [SERVER_SECRET, n]), { role: "anon" })).rows[0].r;
    expect(r).toMatchObject({ ok: false, reason: "unknown" });
  });
});

describe("Location ID", () => {
  const add = (code?: string) => call(org.adminId, "create_location", [cid(), { name: "Place", ...(code === undefined ? {} : { location_code: code }), phone: "+914840000002", email: "place@example.invalid" }]);
  const codeOf = async (id: string) => (await sql(`select location_code c from public.locations where id = $1`, [id]))[0].c;

  it("is 1 to 15 capital letters, digits, hyphens and dots; small letters become capitals", async () => {
    for (const [typed, kept] of [["A", "A"], ["mlp-01", "MLP-01"], ["KL.02", "KL.02"], ["ABCDEFGHIJ-1234", "ABCDEFGHIJ-1234"]]) expect(await codeOf((await add(typed)).id)).toBe(kept);
    for (const bad of ["ABCDEFGHIJ-12345", "A B", "A_B", "A/B", "É1"]) expect([bad, await errorOf(add(bad))]).toEqual([bad, "invalid_location_code"]);
    expect(await errorOf(add("MLP-01"))).toBe("location_code_taken");
  });

  it("can always be edited, and the change is recorded", async () => {
    const { id } = await add("7");
    await call(org.adminId, "update_location", [cid(), id, { location_code: "north.7" }]);
    expect(await codeOf(id)).toBe("NORTH.7");
    expect(await errorOf(call(org.adminId, "update_location", [cid(), id, { location_code: "A" }]))).toBe("location_code_taken");
    expect(await errorOf(call(org.adminId, "update_location", [cid(), id, { location_code: "NO SPACE" }]))).toBe("invalid_location_code");
    expect(await sql(`select diff -> 'location_code' c from public.audit_logs where resource_id = $1 and action = 'locations.updated'`, [id])).toEqual([{ c: { from: "7", to: "NORTH.7" } }]);
    // Saved without a change of the ID, there is nothing to tell about it.
    await call(org.adminId, "update_location", [cid(), id, { name: "North", location_code: "NORTH.7" }]);
    expect(await sql(`select 1 from public.audit_logs where resource_id = $1 and action = 'locations.updated' and diff ? 'location_code'`, [id])).toHaveLength(1);
  });

  it("left empty, the next number is taken in the width the numbers already have; without numbers it must be typed", async () => {
    const o = await makeOrg("nextid");
    const next = async (typed?: string) => codeOf((await call(o.adminId, "create_location", [cid(), { name: "Next", ...(typed ? { location_code: typed } : {}), phone: "+914840000002", email: "n@example.invalid" }])).id);
    expect(await next()).toBe("02");
    expect(await next("0099")).toBe("0099");
    expect(await next()).toBe("0100");
    await next("999999999999999");
    expect(await errorOf(next())).toBe("invalid_location_code");
    const letters = await makeOrg("letters", { location: { name: "Main", location_code: "HQ" } });
    expect(await errorOf(call(letters.adminId, "create_location", [cid(), { name: "Next", phone: "+914840000002", email: "n@example.invalid" }]))).toBe("invalid_location_code");
  });

  it("the old format fields of an earlier website change nothing", async () => {
    const before = await sql(`select id, location_code from public.locations where entity_id = $1 order by id`, [org.entityId]);
    await call(org.adminId, "update_organisation", [cid(), { location_id_format: "letters", location_id_width: "5", name: "Ids Again" }]);
    expect(await sql(`select id, location_code from public.locations where entity_id = $1 order by id`, [org.entityId])).toEqual(before);
    expect((await sql(`select name from public.entities where id = $1`, [org.entityId]))[0].name).toBe("Ids Again");
  });
});

describe("names on old records", () => {
  it("a visit of two months ago still shows who worked on it, after they left, moved and changed role", async () => {
    const o = await makeOrg("oldnames");
    const second = (await call(o.adminId, "create_location", [cid(), { name: "Second", location_code: "02", phone: "+914840000002", email: "s@example.invalid" }])).id as string;
    const manager = await makeUser(o, "branch_manager");
    const people = { left: await makeUser(o, "front_desk"), moved: await makeUser(o, "front_desk"), changed: await makeUser(o, "front_desk") };
    for (const [k, id] of Object.entries(people)) await sql(`update public.users set full_name = $2, first_name = $2, last_name = null where id = $1`, [id, `Staff ${k}`]);
    const visit = randomUUID();
    const c = await db();
    await c.query("begin");
    await c.query("set local session_replication_role = replica"); // an old day, put down as it was
    await c.query(`insert into public.visits (id, entity_id, location_id, business_date, kind, token_series, token_number, status, checked_in_at) values ($1, $2, $3, current_date - 61, 'walk_in', 'main', 7, 'closed', now() - interval '61 days')`, [visit, o.entityId, o.locationId]);
    for (const id of Object.values(people)) {
      await c.query(`insert into public.events (id, entity_id, location_id, visit_id, kind, occurred_at, actor_user_id, client_event_id, data) values (gen_random_uuid(), $1, $2, $3, 'visit.checked_in', now() - interval '61 days', $4, gen_random_uuid(), '{}')`, [o.entityId, o.locationId, visit, id]);
    }
    await c.query("commit");
    await call(o.adminId, "set_user_status", [cid(), people.left, "deactivated"]);
    await sql(`delete from public.user_locations where user_id = $1`, [people.moved]);
    await sql(`insert into public.user_locations (entity_id, user_id, location_id) values ($1, $2, $3)`, [o.entityId, people.moved, second]);
    await sql(`update public.users set role_id = $2 where id = $1`, [people.changed, await roleId(o.entityId, "branch_manager")]);
    const trail = (await as(manager, (x) => x.query(`select public.visit_trail($1) r`, [visit]))).rows[0].r;
    expect(trail.steps.map((s: { by: string }) => s.by).sort()).toEqual(["Staff changed", "Staff left", "Staff moved"]);
    // The staff list keeps its own limits: who moved to another branch is not in it.
    const listed = (await as(manager, (x) => x.query(`select id from public.users`))).rows.map((r) => r.id);
    expect(listed).not.toContain(people.moved);
  });

  it("a record says which person it is linked to when the lists no longer show them; it names nobody else", async () => {
    const o = await makeOrg("linked");
    const second = (await call(o.adminId, "create_location", [cid(), { name: "Second", location_code: "02", phone: "+914840000002", email: "s@example.invalid" }])).id as string;
    const manager = await makeUser(o, "branch_manager");
    const [linked, head, other] = [await makeUser(o, "provider", [second]), await makeUser(o, "front_desk"), await makeUser(o, "front_desk", [second])];
    for (const [id, name] of [[linked, "Linked Person"], [head, "Head Person"], [other, "Other Person"]]) await sql(`update public.users set full_name = $2 where id = $1`, [id, name]);
    await call(o.adminId, "save_provider", [cid(), null, { name: "Arjun", target_minutes: 10, location_ids: [o.locationId, second], user_id: linked }]);
    await sql(`update public.locations set head_user_id = $2 where id = $1`, [o.locationId, head]);
    await call(o.adminId, "set_user_status", [cid(), head, "deactivated"]);
    const names = async (uid: string) => (await as(uid, (x) => x.query(`select public.linked_people() r`))).rows[0].r as { id: string; name: string }[];
    expect(await names(o.adminId)).toEqual([{ id: head, name: "Head Person" }, { id: linked, name: "Linked Person" }]);
    expect(await names(manager)).toEqual([{ id: linked, name: "Linked Person" }]); // looks after providers, not locations
    expect(await errorOf(names(await makeUser(o, "front_desk")))).toBe("forbidden");

    // Saving the record with the person it already has keeps them, also after they left; choosing someone who left is refused.
    await call(o.adminId, "set_user_status", [cid(), linked, "deactivated"]);
    const [pr] = await sql(`select id from public.providers where user_id = $1`, [linked]);
    const provider = { name: "Arjun Two", target_minutes: 12, location_ids: [o.locationId, second], user_id: linked };
    await call(o.adminId, "save_provider", [cid(), pr.id, provider]);
    expect(await sql(`select name, user_id from public.providers where id = $1`, [pr.id])).toEqual([{ name: "Arjun Two", user_id: linked }]);
    expect(await errorOf(call(o.adminId, "save_provider", [cid(), null, { ...provider, name: "New" }]))).toBe("invalid_user");
    await call(o.adminId, "update_location", [cid(), o.locationId, { name: "Main Two", head_user_id: head }]);
    expect(await sql(`select name, head_user_id from public.locations where id = $1`, [o.locationId])).toEqual([{ name: "Main Two", head_user_id: head }]);
    expect(await errorOf(call(o.adminId, "update_location", [cid(), second, { head_user_id: head }]))).toBe("invalid_location_head");
    expect(await names((await makeOrg("linkedb")).adminId)).toEqual([]);
  });
});
