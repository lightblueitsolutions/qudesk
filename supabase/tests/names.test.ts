/** First, last and preferred name, and the display name on every "done by" line (v8.1 §7.2, §7.4; D-0464). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import cases from "@/lib/people/names.json";
import { asCommit, as, cid, closeDb, db, errorOf, makeOrg, roleId, type Org } from "./helpers";

let org: Org;
const one = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await (await db()).query(sql, args)).rows[0] as T;
const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  return (await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args))).rows[0].r as T;
};
let n = 0;
const add = async (p: Record<string, unknown>) => {
  const u = `names${++n}`;
  return (await call<{ id: string }>(org.adminId, "create_user", [cid(), { username: u, email: `${u}@example.test`, role_id: await roleId(org.entityId, "front_desk"), location_ids: [org.locationId], ...p }])).id;
};
const names = (id: string) => one(`select full_name, first_name, last_name, preferred_name from public.users where id = $1`, [id]);

beforeAll(async () => { org = await makeOrg("names"); });
afterAll(closeDb);

describe("the names of a person", () => {
  it("the full name is always first and last name together", async () => {
    const id = await add({ first_name: " Samuel ", last_name: "Thomas", preferred_name: "Sam" });
    expect(await names(id)).toEqual({ full_name: "Samuel Thomas", first_name: "Samuel", last_name: "Thomas", preferred_name: "Sam" });
    await call(org.adminId, "update_user", [cid(), id, { first_name: "Samuel", last_name: "", preferred_name: "" }]);
    expect(await names(id)).toEqual({ full_name: "Samuel", first_name: "Samuel", last_name: null, preferred_name: null });
  });
  it("a first name is needed; 50, 50 and 30 characters at most", async () => {
    expect(await errorOf(add({ first_name: " ", last_name: "Thomas" }))).toBe("invalid_name");
    expect(await errorOf(add({ first_name: "x".repeat(51) }))).toBe("invalid_name");
    expect(await errorOf(add({ first_name: "x", last_name: "x".repeat(51) }))).toBe("invalid_name");
    expect(await errorOf(add({ first_name: "x", preferred_name: "x".repeat(31) }))).toBe("invalid_name");
  });
  it("a page from before, which sends one full name, still works", async () => {
    const id = await add({ full_name: "Divya Menon Nair" });
    expect(await names(id)).toEqual({ full_name: "Divya Menon Nair", first_name: "Divya", last_name: "Menon Nair", preferred_name: null });
    await call(org.adminId, "update_user", [cid(), id, { full_name: "Divya Nair", phone: null }]);
    expect(await names(id)).toMatchObject({ full_name: "Divya Nair", first_name: "Divya", last_name: "Nair" });
    // A change of something else leaves the names alone.
    await call(org.adminId, "update_user", [cid(), id, { employee_id: "77" }]);
    expect(await names(id)).toMatchObject({ full_name: "Divya Nair", first_name: "Divya", last_name: "Nair" });
  });
  it("one's own profile takes the same three names", async () => {
    const { rows } = await as(org.adminId, async (c) => {
      await c.query(`select public.update_my_profile($1)`, [{ first_name: "Meera", last_name: "Das", preferred_name: "Mira" }]);
      return c.query(`select full_name, preferred_name from public.users where id = $1`, [org.adminId]);
    });
    expect(rows[0]).toEqual({ full_name: "Meera Das", preferred_name: "Mira" });
  });
});

describe("the display name", () => {
  it.each(cases)("in the database as on the screen: $why", async ({ user, shown }) => {
    expect((await one<{ d: string }>(`select private.display_name(jsonb_populate_record(null::public.users, $1)) d`, [user])).d).toBe(shown);
  });
  it("comes with the shell of every page", async () => {
    const id = await add({ first_name: "Leena", last_name: "Roy", preferred_name: "Leen", employee_id: "L-9" });
    await (await db()).query(`update public.users set status = 'active', force_password_reset = false where id = $1`, [id]);
    const { rows } = await as(id, (c) => c.query(`select public.app_shell_context(null) s`));
    expect(rows[0].s.user).toMatchObject({ full_name: "Leena Roy", first_name: "Leena", preferred_name: "Leen", employee_id: "L-9" });
  });
});
