/** Reasons (v8.1 §8.13, D-0462): one list per kind of action, picked not typed, kept on the record as it read that day. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asCommit, as, cid, closeDb, db, errorOf, makeOrg, makeUser, useNoonZone, type Org } from "./helpers";

let org: Org;
let other: Org;
let north: string;
let desk: string;
let shift: string;
const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  return (await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args))).rows[0].r as T;
};
const one = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await (await db()).query(sql, args)).rows[0] as T;
const all = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await (await db()).query(sql, args)).rows as T[];
const save = (user: string, p: Record<string, unknown>, id: string | null = null) => call<{ id: string }>(user, "save_reason", [cid(), id, p]);
const reasonId = async (type: string, name: string, entity = org.entityId) => (await one<{ id: string }>(`select id from public.reasons where entity_id = $1 and type = $2 and name = $3`, [entity, type, name])).id;
let n = 10;
const book = async (p: Record<string, unknown> = {}) => (await call<{ booking_id: string }>(desk, "book", [cid(), { phone: `+9198000${String(++n).padStart(5, "0")}`, name: "Test Visitor", shift_id: shift, consent_agreed: true, override_reason: "x x x", ...p }])).booking_id;
const plus = (d: number) => { const x = new Date(); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };

beforeAll(async () => {
  org = await makeOrg("reasons");
  other = await makeOrg("reasons-b");
  await useNoonZone(org.locationId);
  north = (await call<{ id: string }>(org.adminId, "create_location", [cid(), { name: "North", short_name: "North", location_code: "02", phone: "+919800000001", email: "b@example.test" }])).id;
  desk = await makeUser(org, "front_desk");
  const counter = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk", type: "service" }])).id;
  const provider = (await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: "Arjun", location_ids: [org.locationId] }])).id;
  shift = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null, { date: plus(3), start: "09:00", end: "12:00", counter_id: counter, provider_id: provider, prebook_cap: "1", prebook_block: "soft" }])).id;
});
afterAll(closeDb);

describe("the list", () => {
  it("starts with a few neutral reasons for each kind, and one Other that needs a note and comes last", async () => {
    for (const type of ["cancel_booking", "cancel_shift", "over_limit"]) {
      const rows = await as(desk, (c) => c.query(`select name, needs_note, is_other from public.reasons where type = $1 and deleted_at is null order by is_other, sort nulls last, name`, [type]));
      expect(rows.rows.length).toBeGreaterThanOrEqual(4);
      expect(rows.rows.at(-1)).toMatchObject({ is_other: true, needs_note: true });
      expect(rows.rows.filter((r) => r.is_other)).toHaveLength(1);
    }
  });
  it("a name stands once in its kind, whatever its capitals; 1 to 100 characters", async () => {
    await save(org.adminId, { type: "cancel_booking", name: "Weather", needs_note: false, all_locations: true });
    expect(await errorOf(save(org.adminId, { type: "cancel_booking", name: " WEATHER ", all_locations: true }))).toBe("reason_name_taken");
    await save(org.adminId, { type: "cancel_shift", name: "Weather", all_locations: true });
    expect(await errorOf(save(org.adminId, { type: "cancel_booking", name: "", all_locations: true }))).toBe("invalid_name");
    expect(await errorOf(save(org.adminId, { type: "cancel_booking", name: "x".repeat(101), all_locations: true }))).toBe("invalid_name");
    expect(await errorOf(save(org.adminId, { type: "anything", name: "Why not", all_locations: true }))).toBe("invalid_reason_type");
  });
  it("only with the right; another company's are out of reach", async () => {
    expect(await errorOf(save(desk, { type: "cancel_booking", name: "Mine", all_locations: true }))).toBe("forbidden");
    expect(await errorOf(save(org.adminId, { name: "Taken over", all_locations: true }, await reasonId("cancel_booking", "Other", other.entityId)))).toBe("not_found");
    expect((await as(desk, (c) => c.query(`select count(*)::int n from public.reasons where entity_id = $1`, [other.entityId]))).rows[0].n).toBe(0);
  });
  it("one reason of each kind for every branch always stays active", async () => {
    const ids = (await all<{ id: string }>(`select id from public.reasons where entity_id = $1 and type = 'cancel_shift' and deleted_at is null order by is_other, name`, [other.entityId])).map((r) => r.id);
    for (const id of ids.slice(1)) await call(other.adminId, "delete_reason", [cid(), id]);
    expect(await errorOf(call(other.adminId, "delete_reason", [cid(), ids[0]]))).toBe("reason_last");
    expect(await errorOf(save(other.adminId, { name: "Only here", location_ids: [other.locationId] }, ids[0]!))).toBe("reason_last");
    expect(await errorOf(call(other.adminId, "delete_master", [cid(), "reason", ids[0]]))).toBe("reason_last");
    await call(other.adminId, "reactivate_master", [cid(), "reason", ids[1]]);
    await call(other.adminId, "delete_reason", [cid(), ids[0]]);
  });
});

describe("picked, not typed", () => {
  it("a cancelled booking keeps the reason, its words of that day and the note", async () => {
    const b = await book();
    const id = await save(org.adminId, { type: "cancel_booking", name: "Double entry", needs_note: false, all_locations: true });
    await call(desk, "cancel_booking", [cid(), b, "typed twice", id.id]);
    const text = "Double entry: typed twice";
    expect(await one(`select cancel_reason, cancel_reason_id from public.bookings where id = $1`, [b])).toEqual({ cancel_reason: text, cancel_reason_id: id.id });
    expect(await one(`select reason, data ->> 'reason_id' i, data ->> 'reason_name' n from public.events where booking_id = $1 and kind = 'booking.cancelled'`, [b])).toEqual({ reason: text, i: id.id, n: "Double entry" });
    // The audit has the reason, never the note: a note can hold a name.
    expect((await one<{ d: Record<string, unknown> }>(`select diff d from public.audit_logs where resource_id = $1 and action = 'bookings.cancelled'`, [b])).d).toEqual({ reason_id: id.id, reason_name: "Double entry" });
    await save(org.adminId, { name: "Entered twice", all_locations: true }, id.id);
    expect((await one<{ r: string }>(`select cancel_reason r from public.bookings where id = $1`, [b])).r).toBe(text);
    // Used: kept, never deleted.
    expect(await call(org.adminId, "master_usage", ["reason", id.id])).toEqual({ records: 1, active: true });
    expect(await errorOf(call(org.adminId, "delete_master", [cid(), "reason", id.id]))).toBe("in_use");
    await call(org.adminId, "delete_reason", [cid(), id.id]);
    const b2 = await book();
    expect(await errorOf(call(desk, "cancel_booking", [cid(), b2, "", id.id]))).toBe("reason_unknown");
  });
  it("Other asks for a note; a reason of another kind, branch or company is refused", async () => {
    const b = await book();
    const o = await reasonId("cancel_booking", "Other");
    expect(await errorOf(call(desk, "cancel_booking", [cid(), b, "", o]))).toBe("reason_note_required");
    expect(await errorOf(call(desk, "cancel_booking", [cid(), b, "abc", await reasonId("over_limit", "Urgent")]))).toBe("reason_unknown");
    expect(await errorOf(call(desk, "cancel_booking", [cid(), b, "abc", await reasonId("cancel_booking", "Other", other.entityId)]))).toBe("reason_unknown");
    const there = await save(org.adminId, { type: "cancel_booking", name: "Only North", location_ids: [north] });
    expect(await errorOf(call(desk, "cancel_booking", [cid(), b, "", there.id]))).toBe("reason_unknown");
    await call(desk, "cancel_booking", [cid(), b, "bus was late", o]);
    expect((await one<{ r: string }>(`select cancel_reason r from public.bookings where id = $1`, [b])).r).toBe("Other: bus was late");
  });
  it("words without a pick (an AI app, a desk that was offline) find their reason, or go under Other as they are", async () => {
    const [a, b] = [await book(), await book()];
    expect(await errorOf(call(desk, "cancel_booking", [cid(), a, ""]))).toBe("reason_required");
    await call(desk, "cancel_booking", [cid(), a, "booked by MISTAKE"]);
    expect(await one(`select cancel_reason r, cancel_reason_id i from public.bookings where id = $1`, [a])).toEqual({ r: "Booked by mistake", i: await reasonId("cancel_booking", "Booked by mistake") });
    await call(desk, "cancel_booking", [cid(), b, "Rang to say no"]);
    expect(await one(`select cancel_reason r, cancel_reason_id i from public.bookings where id = $1`, [b])).toEqual({ r: "Rang to say no", i: await reasonId("cancel_booking", "Other") });
  });
  it("going past a soft limit, on a booking and a moved one", async () => {
    await book();
    const urgent = await reasonId("over_limit", "Urgent");
    expect(await errorOf(book({ override_reason: null }))).toBe("cap_reason_required");
    const b = await book({ override_reason: null, override_reason_id: urgent });
    expect(await one(`select reason r, data ->> 'reason_id' i from public.events where booking_id = $1 and kind = 'cap.override'`, [b])).toEqual({ r: "Urgent", i: urgent });
    const moved = await call<{ booking_id: string }>(org.adminId, "move_booking", [cid(), b, { shift_id: shift, override_reason_id: await reasonId("over_limit", "Other"), override_reason: "asked by phone" }]);
    expect(await one(`select reason r from public.events where booking_id = $1 and kind = 'cap.override'`, [moved.booking_id])).toEqual({ r: "Other: asked by phone" });
  });
  it("a cancelled shift keeps its reason too", async () => {
    const id = await reasonId("cancel_shift", "Planned by mistake");
    await call(org.adminId, "cancel_shift", [cid(), shift, "", id]);
    expect(await one(`select cancel_reason r, cancel_reason_id i from public.shifts where id = $1`, [shift])).toEqual({ r: "Planned by mistake", i: id });
  });
  it("a long reason with a long note is cut at 300 characters, and the change log never holds the note", async () => {
    const s = await one<{ c: string; p: string }>(`select counter_id c, provider_id p from public.shifts where id = $1`, [shift]);
    const second = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null, { date: plus(4), start: "09:00", end: "12:00", counter_id: s.c, provider_id: s.p }])).id;
    const long = (await save(org.adminId, { type: "cancel_shift", name: "r".repeat(100), needs_note: true, all_locations: true })).id;
    await call(org.adminId, "cancel_shift", [cid(), second, "Maya is ill " + "n".repeat(188), long]);
    expect((await one<{ r: string }>(`select cancel_reason r from public.shifts where id = $1`, [second])).r).toMatch(/^r{100}: Maya is ill n+$/);
    const log = await one<{ d: string }>(`select diff::text d from public.audit_logs where resource_id = $1 and action = 'shifts.cancelled'`, [second]);
    expect(log.d).not.toContain("Maya");
    expect(log.d).toContain("r".repeat(100));
  });
  it("someone with one branch sees only its inactive reasons", async () => {
    const mgr = await makeUser(org, "branch_manager", [org.locationId]);
    const far = (await save(org.adminId, { type: "cancel_booking", name: "Far away", location_ids: [north] })).id;
    const near = (await save(org.adminId, { type: "cancel_booking", name: "Close by", location_ids: [org.locationId] })).id;
    await all(`update public.reasons set deleted_at = now() where id = any ($1)`, [[far, near]]);
    const seen = async (u: string) => ((await as(u, (c) => c.query(`select public.list_inactive_masters('reason') r`))).rows[0].r as { name: string }[]).map((x) => x.name).filter((x) => ["Close by", "Far away"].includes(x)).sort();
    expect(await seen(org.adminId)).toEqual(["Close by", "Far away"]);
    expect(await seen(mgr)).toEqual(["Close by"]);
  });
});

describe("tags for some branches (v8.1 §8.10)", () => {
  it("a tag for one branch is offered and accepted there only", async () => {
    const t = (await call<{ id: string }>(org.adminId, "save_tag", [cid(), null, { name: "Bulk", colour: "red", location_ids: [north] }])).id;
    const everywhere = (await call<{ id: string }>(org.adminId, "save_tag", [cid(), null, { name: "Regular", colour: "blue" }])).id;
    const names = async (loc: string) => ((await as(org.adminId, (c) => c.query(`select public.front_desk_lists($1) r`, [loc]))).rows[0].r.tags as { name: string }[]).map((x) => x.name);
    expect(await names(org.locationId)).toEqual(["Regular"]);
    expect(await names(north)).toEqual(["Bulk", "Regular"]);
    // Saved again by a form that does not know "applies to": it stays where it was.
    await call(org.adminId, "save_tag", [cid(), t, { name: "Bulk order", colour: "red" }]);
    expect((await one<{ l: string[] }>(`select location_ids l from public.tags where id = $1`, [t])).l).toEqual([north]);
    expect((await one<{ l: null }>(`select location_ids l from public.tags where id = $1`, [everywhere])).l).toBeNull();
    const visit = (await one<{ id: string }>(`insert into public.visits (entity_id, location_id, business_date, kind, token_series, token_number, status) values ($1, $2, current_date, 'direct', 'main', 900, 'open') returning id`, [org.entityId, org.locationId])).id;
    expect(await errorOf(call(desk, "set_tag", [cid(), visit, t, true]))).toBe("not_found");
    // A tag for every branch, also one from the older form, takes someone with every branch.
    const mgr = await makeUser(org, "branch_manager", [org.locationId]);
    expect(await errorOf(call(mgr, "save_tag", [cid(), null, { name: "Everywhere", colour: "red" }]))).toBe("location_forbidden");
    expect(await errorOf(call(mgr, "save_tag", [cid(), null, { name: "Here", colour: "red", location_ids: [org.locationId] }]))).toBe("no error");
  });
});
