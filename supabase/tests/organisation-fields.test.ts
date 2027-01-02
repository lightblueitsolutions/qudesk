/** The rest of the organisation and location fields, the set-up switch, and a suspended organisation (v8.1 §2.3, §2.5, §2.6, §3.3; D-0467 to D-0469). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, SERVER_SECRET, type Org } from "./helpers";

let org: Org;
const sql = async (text: string, args: unknown[] = []) => (await (await db()).query(text, args)).rows;
const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[] = []): Promise<T> =>
  (await asCommit(user, (c) => c.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) r`, args))).rows[0].r as T;
const contact = { phone: "+914840002222", email: "desk@example.invalid" };
const add = (p: Record<string, unknown>) => call<{ id: string }>(org.adminId, "create_location", [cid(), { ...contact, ...p }]);
const short = async (id: string) => (await sql(`select short_name from public.locations where id = $1`, [id]))[0].short_name;
const shell = async (u: string) => (await as(u, (c) => c.query(`select public.app_shell_context() r`))).rows[0].r;

beforeAll(async () => { org = await makeOrg("orgfields"); });
afterAll(closeDb);

describe("a location's short name", () => {
  it("is filled from the first 15 characters of the name when none is given, and stays different from the others", async () => {
    expect(await short((await add({ name: "North Street Service Centre" })).id)).toBe("North Street Se");
    expect(await short((await add({ name: "North Street Service Point" })).id)).toBe("North Street 2");
    expect(await short((await add({ name: "East", short_name: " E1 " })).id)).toBe("E1");
  });
  it("is 1 to 15 characters and used once in the organisation", async () => {
    expect(await errorOf(add({ name: "West", short_name: "x".repeat(16) }))).toBe("invalid_short_name");
    expect(await errorOf(add({ name: "West", short_name: "e1" }))).toBe("short_name_taken");
    const id = (await add({ name: "West", short_name: "West" })).id;
    expect(await errorOf(call(org.adminId, "update_location", [cid(), id, { short_name: "E1" }]))).toBe("short_name_taken");
    expect(await errorOf(call(org.adminId, "update_location", [cid(), id, { short_name: "x".repeat(16) }]))).toBe("invalid_short_name");
    await call(org.adminId, "update_location", [cid(), id, { short_name: "West" }]);
    // The website before this one sends an empty box: the name fills it.
    await call(org.adminId, "update_location", [cid(), id, { name: "West Side", short_name: "" }]);
    expect(await short(id)).toBe("West Side");
    // A change of something else leaves an old one alone, also one without a short name.
    await sql(`update public.locations set short_name = null where id = $1`, [id]);
    await call(org.adminId, "update_location", [cid(), id, { city: "Kochi" }]);
    expect(await short(id)).toBeNull();
  });
  it("an old one that is too long or used twice does not stop a save of something else", async () => {
    const id = (await add({ name: "South", short_name: "South" })).id;
    for (const old of ["x".repeat(20), "E1"]) {
      await sql(`update public.locations set short_name = $2 where id = $1`, [id, old]);
      await call(org.adminId, "update_location", [cid(), id, { city: "Kochi", short_name: old }]);
      expect(await short(id)).toBe(old);
    }
  });
});

describe("the organisation's own page", () => {
  it("keeps the month the financial year starts, 1 to 12, empty for the country's own", async () => {
    expect((await shell(org.adminId)).entity.financial_year_start).toBeNull();
    await call(org.adminId, "update_organisation", [cid(), { financial_year_start: "7" }]);
    expect((await shell(org.adminId)).entity.financial_year_start).toBe(7);
    for (const bad of ["0", "13", "x"]) expect(await errorOf(call(org.adminId, "update_organisation", [cid(), { financial_year_start: bad }]))).toBe("invalid_setting");
  });
  it("lists every Super Admin with name, email and phone, live, for whoever may see the page", async () => {
    await sql(`update public.users set phone = '+919847000001' where id = $1`, [org.adminId]);
    const seen = await call<{ people: { name: string; email: string; phone: string }[]; locations: number }>(org.adminId, "organisation_super_admins");
    const [u] = await sql(`select full_name as name, email, phone from public.users where id = $1`, [org.adminId]);
    const [n] = await sql(`select count(*)::int as n from public.locations where entity_id = $1 and deleted_at is null`, [org.entityId]);
    expect(seen).toEqual({ people: [u], locations: n.n });
    expect(await errorOf(call(await makeUser(org, "front_desk"), "organisation_super_admins"))).toBe("forbidden");
  });
  it("names the head of a location with its own word", async () => {
    await call(org.adminId, "update_organisation", [cid(), { location_head: "Branch manager", location_head_plural: "Branch managers" }]);
    expect((await shell(org.adminId)).labels.location_head).toEqual(["Branch manager", "Branch managers"]);
    expect(await errorOf(call(org.adminId, "update_organisation", [cid(), { location_head: "", location_head_plural: "x" }]))).toBe("invalid_label");
  });
});

describe("the set-up steps", () => {
  it("can be switched off and on again by the Super Admin only, also with things missing", async () => {
    expect((await shell(org.adminId)).entity.setup_completed).toBe(false);
    const other = await makeUser(org, "branch_manager");
    expect(await errorOf(call(other, "set_setup_steps", [cid(), false]))).toBe("forbidden");
    await call(org.adminId, "set_setup_steps", [cid(), false]);
    expect((await shell(org.adminId)).entity.setup_completed).toBe(true);
    await call(org.adminId, "set_setup_steps", [cid(), true]);
    expect((await shell(org.adminId)).entity.setup_completed).toBe(false);
    await call(org.adminId, "set_setup_steps", [cid(), false]);
    const trail = await sql(`select diff from public.audit_logs where entity_id = $1 and action = 'organisations.setup_steps' order by seq`, [org.entityId]);
    expect(trail.map((x) => x.diff.on)).toEqual([false, true, false]);
  });
});

describe("a suspended organisation", () => {
  it("lets its people sign in, shows them one page, and its Super Admin the subscription", async () => {
    const staff = await makeUser(org, "front_desk");
    const lookup = async (id: string) =>
      (await sql(`select public.auth_login_lookup($1, (select username from public.users where id = $2), '198.51.100.9', false) r`, [SERVER_SECRET, id]))[0].r;
    expect(await call(org.adminId, "suspended_context")).toBeNull();
    await sql(`update public.entities set status = 'suspended' where id = $1`, [org.entityId]);
    try {
      expect((await lookup(staff)).ok).toBe(true);
      expect((await shell(org.adminId)).kind).toBe("none");
      const admin = await call<{ organisation: string; subscription: { organisation_status: string; usage: { users: number } } }>(org.adminId, "suspended_context");
      expect(admin.organisation).toBeTruthy();
      expect(admin.subscription.organisation_status).toBe("suspended");
      expect(admin.subscription.usage.users).toBeGreaterThan(0);
      expect(await call(staff, "suspended_context")).toMatchObject({ organisation: admin.organisation, subscription: null });
      // Nothing else opens.
      expect(await errorOf(call(org.adminId, "my_subscription"))).not.toBe("no error");
      await sql(`update public.users set status = 'suspended' where id = $1`, [staff]);
      expect(await call(staff, "suspended_context")).toBeNull();
      expect((await lookup(staff)).ok).not.toBe(true);
      await sql(`update public.entities set status = 'deleted' where id = $1`, [org.entityId]);
      expect((await lookup(org.adminId)).ok).not.toBe(true);
      expect(await call(org.adminId, "suspended_context")).toBeNull();
    } finally { await sql(`update public.entities set status = 'active' where id = $1`, [org.entityId]); }
  });
});
