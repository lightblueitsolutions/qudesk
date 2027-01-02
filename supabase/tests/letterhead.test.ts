/** Letterhead (v8.1 §8.14, D-0463): one for the organisation, a location's own where it differs, read live by everything that prints. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asCommit, as, cid, closeDb, db, errorOf, makeOrg, makeUser, useNoonZone, type Org } from "./helpers";
import { LETTERHEAD } from "@/lib/print/letterhead";

let org: Org;
let other: Org;
let north: string;
let desk: string;
let visit: string;
type Fields = Record<string, unknown>;
const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  return (await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args))).rows[0].r as T;
};
const one = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await (await db()).query(sql, args)).rows[0] as T;
const save = (user: string, location: string | null, p: Fields) => call(user, "save_letterhead", [cid(), location, p]);
const shown = async (location: string) => (await one<{ f: Fields }>(`select private.print_fields($1, $2) f`, [org.entityId, location])).f;
const own = async (location: string | null) => (await one<{ parts: Fields } | undefined>(`select parts from public.letterheads where entity_id = $1 and location_id is not distinct from $2`, [org.entityId, location]))?.parts;

beforeAll(async () => {
  org = await makeOrg("letterhead");
  other = await makeOrg("letterhead-b");
  await useNoonZone(org.locationId);
  north = (await call<{ id: string }>(org.adminId, "create_location", [cid(), { name: "North", short_name: "North", location_code: "02", phone: "+919800000001", email: "b@example.test" }])).id;
  desk = await makeUser(org, "front_desk");
  const counter = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk", type: "service" }])).id;
  const provider = (await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: "Arjun", location_ids: [org.locationId] }])).id;
  const day = (await one<{ d: string }>(`select private.business_date($1)::text d`, [org.locationId])).d;
  const shift = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null, { date: day, start: "09:00", end: "22:00", counter_id: counter, provider_id: provider }])).id;
  visit = (await call<{ visit_id: string }>(desk, "walk_in", [cid(), { phone: "+919800012345", name: "Test Visitor", shift_id: shift, consent_agreed: true }])).visit_id;
});
afterAll(closeDb);

describe("one for the organisation, a location's own where it differs", () => {
  it("is there from the first day, with every part the screen knows", async () => {
    expect(await own(null)).toEqual({});
    expect((await one<{ d: Fields }>(`select private.letterhead_defaults() d`)).d).toEqual(LETTERHEAD);
  });
  it("a location follows the organisation's in every part it did not change", async () => {
    await save(org.adminId, null, { head_country: true, head_lines: ["Reg. no. 12345", "  ", " Tax 99 "], foot_lines: ["Thank you"] });
    expect(await shown(north)).toMatchObject({ head_country: true, head_lines: ["Reg. no. 12345", "Tax 99"], foot_lines: ["Thank you"], logo_position: "centre" });
    await save(org.adminId, north, { ...(await shown(north)), logo_position: "left", head_phone: false });
    expect(await own(north)).toEqual({ logo_position: "left", head_phone: false });
    await save(org.adminId, null, { foot_lines: ["See you soon"], head_phone: true });
    expect(await shown(north)).toMatchObject({ foot_lines: ["See you soon"], head_phone: false, logo_position: "left" });
    expect(await shown(org.locationId)).toMatchObject({ head_phone: true, logo_position: "centre" });
    await call(org.adminId, "delete_letterhead", [cid(), north]);
    expect(await own(north)).toBeUndefined();
    expect(await shown(north)).toMatchObject({ head_phone: true, logo_position: "centre" });
  });
  it("refuses what no paper can show", async () => {
    expect(await errorOf(save(org.adminId, null, { head_lines: ["1", "2", "3", "4", "5"] }))).toBe("invalid_letterhead");
    expect(await errorOf(save(org.adminId, null, { foot_lines: ["1", "2", "3", "4"] }))).toBe("invalid_letterhead");
    expect(await errorOf(save(org.adminId, null, { foot_lines: ["x".repeat(101)] }))).toBe("invalid_letterhead");
    expect(await errorOf(save(org.adminId, null, { logo_position: "top" }))).toBe("invalid_letterhead");
    expect(await errorOf(save(org.adminId, null, { head_phone: "yes" }))).toBe("invalid_letterhead");
  });
  it("only with the right, at one's own locations; the organisation's only by someone who sees them all", async () => {
    expect(await errorOf(save(desk, north, { head_phone: false }))).toBe("forbidden");
    expect(await errorOf(save(org.adminId, other.locationId, { head_phone: false }))).toBe("location_forbidden");
    expect(await errorOf(call(org.adminId, "delete_letterhead", [cid(), null]))).toBe("letterhead_stays");
    const manager = await makeUser(org, "branch_manager");
    expect(await errorOf(save(manager, org.locationId, { head_email: true }))).toBe("no error");
    expect(await errorOf(save(manager, north, { head_email: true }))).toBe("location_forbidden");
    expect(await errorOf(save(manager, null, { head_email: true }))).toBe("location_forbidden");
    expect((await as(manager, (c) => c.query(`select count(*)::int n from public.letterheads where entity_id = $1`, [other.entityId]))).rows[0].n).toBe(0);
    expect((await one<{ n: number }>(`select count(*)::int n from public.audit_logs where entity_id = $1 and action like 'letterheads.%'`, [org.entityId])).n).toBeGreaterThanOrEqual(5);
  });
});

describe("what prints", () => {
  it("reads name, numbers and address live, and the lines of the token from its own page", async () => {
    await call(org.adminId, "set_setting", [cid(), "location", org.locationId, "print.token_template", JSON.stringify({ provider: false, head_phone: false, footer: "Bye" })]);
    await (await db()).query(`update public.entities set support_name = 'Help desk', support_phone = '+919800000009' where id = $1`, [org.entityId]);
    const d = await call<{ fields: Fields; head: Fields }>(desk, "print_token", [visit]);
    // The switches of the head an older page still writes into the token's own setting no longer count.
    expect(d.fields).toMatchObject({ provider: false, footer: "Bye", head_phone: true, head_email: true, foot_support: true });
    expect(d.head).toMatchObject({ support_name: "Help desk", support_phone: "+919800000009" });
  });
});
