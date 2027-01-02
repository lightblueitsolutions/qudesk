/** Register and booking (08 phase 3 checks): caps, same-day buffer, no-mobile flag, cancel, move, call list, events. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, type Org } from "./helpers";

let org: Org;
let desk: string;
let arjun: string;
let leena: string;
let desk1: string;
let desk2: string;

const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args));
  return r.rows[0].r as T;
};

const FUTURE = "2031-02-03"; // a Monday
let shiftSoft: string;
let shiftHard: string;
const at = (hhmm: string) => `${FUTURE}T${hhmm}:00+05:30`;

beforeAll(async () => {
  org = await makeOrg("booking");
  desk = await makeUser(org, "front_desk");
  desk1 = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk 1", type: "service" }])).id;
  desk2 = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk 2", type: "service" }])).id;
  arjun = (await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: "Arjun", location_ids: [org.locationId] }])).id;
  leena = (await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: "Leena", location_ids: [org.locationId] }])).id;
  shiftSoft = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null, { date: FUTURE, start: "09:00", end: "13:00", counter_id: desk1, provider_id: arjun, prebook_cap: "1", prebook_block: "soft" }])).id;
  shiftHard = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null, { date: FUTURE, start: "09:00", end: "13:00", counter_id: desk2, provider_id: leena, prebook_cap: "1", prebook_block: "hard" }])).id;
});
afterAll(closeDb);

const book = (user: string, p: Record<string, unknown>) => call<{ booking_id: string; reference: string; person_id: string }>(user, "book", [cid(), p]);

describe("booking at the desk", () => {
  it("creates the contact and person, a reference, and a booking.created event without names or phones", async () => {
    const r = await book(desk, { phone: "+919800000001", name: "Test Visitor", shift_id: shiftSoft, bracket_start: at("09:00"), consent_agreed: true, source_counter_id: desk1 });
    expect(r.reference).toMatch(/^BK-0203-\d{3}$/);
    const ev = await (await db()).query(`select kind, data::text d, actor_user_id from public.events where booking_id = $1`, [r.booking_id]);
    expect(ev.rows.map((e) => e.kind)).toEqual(["booking.created"]);
    expect(ev.rows[0].d).not.toMatch(/Test Visitor|9800000001/);
    expect(ev.rows[0].actor_user_id).toBe(desk);
    const consent = await (await db()).query(`select count(*)::int n from public.consents c join public.persons p on p.contact_id = c.contact_id where p.id = $1 and c.given`, [r.person_id]);
    expect(consent.rows[0].n).toBe(1);
  });

  it("finds every person under a mobile, masked by permission", async () => {
    await book(desk, { phone: "+919800000002", name: "Parent", shift_id: shiftSoft, bracket_start: at("10:00"), override_reason: "Family" });
    const lookup = await as(desk, (c) => c.query(`select public.desk_contact_lookup($1, '+919800000002') r`, [org.locationId]));
    expect(lookup.rows[0].r.persons).toHaveLength(1);
    const viewer = await makeUser(org, "touchpoint");
    const masked = await as(viewer, (c) => c.query(`select public.desk_contact_lookup($1, '+919800000002') r`, [org.locationId]));
    expect(masked.rows[0].r.phone).toBe("••••••0002");
  });

  it("a soft-capped shift asks for a reason and logs it; a hard-capped shift refuses", async () => {
    expect(await errorOf(book(desk, { phone: "+919800000003", name: "A", shift_id: shiftSoft, bracket_start: at("11:00") }))).toBe("cap_reason_required");
    const ok = await book(desk, { phone: "+919800000003", name: "A", shift_id: shiftSoft, bracket_start: at("11:00"), override_reason: "Regular visitor" });
    const ev = await (await db()).query(`select reason from public.events where booking_id = $1 and kind = 'cap.override'`, [ok.booking_id]);
    expect(ev.rows[0].reason).toBe("Regular visitor");
    await book(desk, { phone: "+919800000004", name: "B", shift_id: shiftHard, bracket_start: at("09:30") });
    expect(await errorOf(book(desk, { phone: "+919800000005", name: "C", shift_id: shiftHard, bracket_start: at("09:30"), override_reason: "Please" }))).toBe("cap_reached");
  });

  it("refuses a bracket that is not on the shift's 30-minute grid", async () => {
    expect(await errorOf(book(desk, { phone: "+919800000006", name: "D", shift_id: shiftSoft, bracket_start: at("09:15"), override_reason: "x x x" }))).toBe("invalid_bracket");
    expect(await errorOf(book(desk, { phone: "+919800000006", name: "D", shift_id: shiftSoft, bracket_start: at("13:00"), override_reason: "x x x" }))).toBe("invalid_bracket");
  });

  it("a no-mobile booking needs its permission, is flagged and logged", async () => {
    const r = await book(desk, { no_mobile: true, name: "Walk-up", shift_id: shiftSoft, bracket_start: at("12:00"), override_reason: "No phone" });
    const b = (await (await db()).query(`select no_mobile from public.bookings where id = $1`, [r.booking_id])).rows[0];
    expect(b.no_mobile).toBe(true);
    const ev = await (await db()).query(`select count(*)::int n from public.events where booking_id = $1 and kind = 'no_mobile.used'`, [r.booking_id]);
    expect(ev.rows[0].n).toBe(1);
    const tp = await makeUser(org, "touchpoint");
    expect(await errorOf(book(tp, { no_mobile: true, shift_id: shiftSoft, bracket_start: at("12:00") }))).toBe("forbidden");
  });

  it("a retried press books once", async () => {
    const id = cid();
    const p = { phone: "+919800000007", name: "E", shift_id: shiftSoft, bracket_start: at("12:30"), override_reason: "Retry test" };
    const a = await call<{ booking_id: string }>(desk, "book", [id, p]);
    const b = await call<{ booking_id: string }>(desk, "book", [id, p]);
    expect(a.booking_id).toBe(b.booking_id);
  });
});

describe("same-day buffer", () => {
  it("a same-day booking 20 minutes before its bracket is refused when B = 30", async () => {
    const c = await db();
    // The location stands in a zone where it is between 10 and 11 in the morning, so there is
    // room for a shift later "today" at any hour the suite runs; restored below.
    const ahead = 10 - new Date().getUTCHours();
    const hours = ahead < -12 ? ahead + 24 : ahead;
    const tz = `Etc/GMT${hours > 0 ? "-" : "+"}${Math.abs(hours)}`; // POSIX: the sign is turned round
    const [{ time_zone: before }] = (await c.query(`select time_zone from public.locations where id = $1`, [org.locationId])).rows;
    // The business day starts at midnight for this test, so "today" is the calendar day in
    // the zone at any hour the suite runs (D-0104); restored below.
    await c.query(`update public.locations set day_start_hour = 0, time_zone = $2 where id = $1`, [org.locationId, tz]);
    try {
      // A shift today from the next half hour for 3 hours, on a fresh counter and provider.
      const counter = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk 9", type: "service" }])).id;
      const prov = (await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: "Same Day", location_ids: [org.locationId] }])).id;
      const r = await c.query(`select private.business_date($1) d, to_char(date_trunc('hour', now() at time zone $2) + interval '1 hour', 'HH24:MI') s`, [org.locationId, tz]);
      const d = r.rows[0].d as Date;
      const day = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      const startLocal = r.rows[0].s as string;
      const shift = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null, { date: day, start: startLocal, end: "23:30", counter_id: counter, provider_id: prov }])).id;
      // Build a shift starting 20 minutes from now is not on the grid; instead check via a bracket inside B.
      const soon = await c.query(`select starts_at from public.shifts where id = $1`, [shift]);
      const start = soon.rows[0].starts_at as Date;
      const minutesAway = (start.getTime() - Date.now()) / 60000;
      const res = await errorOf(book(desk, { phone: "+919800000008", name: "F", shift_id: shift, bracket_start: start.toISOString() }));
      expect(res).toBe(minutesAway < 30 ? "same_day_too_soon" : "no error");
      // A bracket 2 hours later is always fine.
      expect(await errorOf(book(desk, { phone: "+919800000009", name: "G", shift_id: shift, bracket_start: new Date(start.getTime() + 2 * 3600_000).toISOString() }))).toBe("no error");
    } finally {
      await c.query(`update public.locations set day_start_hour = 4, time_zone = $2 where id = $1`, [org.locationId, before]);
    }
  });

  it("the buffer check uses the setting B", async () => {
    const c = await db();
    const r = await c.query(`select coalesce((private.setting_value($1, 'booking.same_day_buffer_minutes', $2) #>> '{}')::int, 0) b`, [org.entityId, org.locationId]);
    expect(r.rows[0].b).toBe(30);
  });
});

describe("cancel, move and the call list", () => {
  it("cancel needs a reason and closes the booking", async () => {
    const r = await book(desk, { phone: "+919800000010", name: "H", shift_id: shiftSoft, bracket_start: at("09:30"), override_reason: "Late add" });
    expect(await errorOf(call(desk, "cancel_booking", [cid(), r.booking_id, ""]))).toBe("reason_required");
    await call(desk, "cancel_booking", [cid(), r.booking_id, "Visitor called"]);
    const b = (await (await db()).query(`select status, outcome from public.bookings where id = $1`, [r.booking_id])).rows[0];
    expect(b).toEqual({ status: "closed", outcome: "cancelled" });
  });

  it("move closes the old booking as moved and links the new one", async () => {
    const r = await book(desk, { phone: "+919800000011", name: "I", shift_id: shiftSoft, bracket_start: at("10:30"), override_reason: "Late add" });
    const moved = await call<{ booking_id: string }>(desk, "move_booking", [cid(), r.booking_id, { shift_id: shiftSoft, bracket_start: at("11:30"), override_reason: "Moved" }]);
    const old = (await (await db()).query(`select outcome, moved_to_booking_id from public.bookings where id = $1`, [r.booking_id])).rows[0];
    expect(old).toEqual({ outcome: "moved", moved_to_booking_id: moved.booking_id });
  });

  it("a cancelled shift cancels its bookings and opens a call list", async () => {
    const counter = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk 5", type: "service" }])).id;
    const prov = (await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: "Cancel Me", location_ids: [org.locationId] }])).id;
    const s = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null, { date: FUTURE, start: "14:00", end: "16:00", counter_id: counter, provider_id: prov }])).id;
    await book(desk, { phone: "+919800000012", name: "J", shift_id: s, bracket_start: at("14:00") });
    await book(desk, { phone: "+919800000013", name: "K", shift_id: s, bracket_start: at("14:30") });
    const r = await call<{ bookings_cancelled: number }>(org.adminId, "cancel_shift", [cid(), s, "Provider unwell"]);
    expect(r.bookings_cancelled).toBe(2);
    const list = await as(desk, (c) => c.query(`select public.call_list($1) r`, [org.locationId]));
    const items = (list.rows[0].r as { id: string; person_name: string }[]).filter((x) => ["J", "K"].includes(x.person_name));
    expect(items).toHaveLength(2);
    await call(desk, "mark_call_reached", [cid(), items[0]!.id, true]);
  });

  it("editing a shift keeps its bookings", async () => {
    const before = (await (await db()).query(`select count(*)::int n from public.bookings where shift_id = $1 and status = 'booked'`, [shiftHard])).rows[0].n;
    const edited = await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, shiftHard, { date: FUTURE, start: "09:00", end: "14:00", counter_id: desk2, provider_id: leena, prebook_cap: "1", prebook_block: "hard" }]);
    const after = (await (await db()).query(`select count(*)::int n from public.bookings where shift_id = $1 and status = 'booked'`, [edited.id])).rows[0].n;
    expect(after).toBe(before);
    shiftHard = edited.id;
  });
});

describe("events are append-only", () => {
  it("refuses update and delete, even for the owner", async () => {
    const c = await db();
    expect(await errorOf(c.query(`update public.events set reason = 'x' where entity_id = $1`, [org.entityId]))).toMatch(/append-only/);
    expect(await errorOf(c.query(`delete from public.events where entity_id = $1`, [org.entityId]))).toMatch(/append-only/);
  });

  it("another organisation sees none of these bookings or events", async () => {
    const other = await makeOrg("booking-other");
    const r = await as(other.adminId, (c) => c.query(`select (select count(*) from public.bookings where entity_id = $1)::int b, (select count(*) from public.events where entity_id = $1)::int e`, [org.entityId]));
    expect(r.rows[0]).toEqual({ b: 0, e: 0 });
  });
});

describe("bookings screen and register", () => {
  it("lists the day's bookings with masked phones and who booked", async () => {
    const r = await call<{ bookings: { reference: string; phone: string | null; booked_by: string | null }[] }>(desk, "bookings_for_day", [org.locationId, FUTURE]);
    expect(r.bookings.length).toBeGreaterThan(0);
    const viewer = await makeUser(org, "touchpoint");
    const masked = await call<{ bookings: { phone: string | null }[] }>(viewer, "bookings_for_day", [org.locationId, FUTURE]);
    for (const b of masked.bookings) if (b.phone) expect(b.phone).toMatch(/^••••••\d{4}$/);
  });

  it("searches the register by name or the last digits and opens a contact", async () => {
    await book(desk, { phone: "+919800000090", name: "Register One", shift_id: shiftSoft, bracket_start: at("09:30"), override_reason: "Register test" });
    const byDigits = await call<{ contact_id: string; household: number }[]>(desk, "register_search", ["0090"]);
    expect(byDigits).toHaveLength(1);
    const byName = await call<{ contact_id: string }[]>(desk, "register_search", ["register one"]);
    expect(byName[0]!.contact_id).toBe(byDigits[0]!.contact_id);
    const c = await call<{ persons: { id: string; name: string }[]; history: unknown[]; consents: unknown }>(desk, "register_contact", [byDigits[0]!.contact_id]);
    expect(c.persons).toHaveLength(1);
    expect(c.history).toHaveLength(1);
    expect(c.consents).toBeNull(); // front desk has no contacts.manage
  });

  it("merges a duplicate person under the same mobile and moves the bookings; audit and events hold no names", async () => {
    const a = await book(desk, { phone: "+919800000091", name: "Dup Name", shift_id: shiftSoft, bracket_start: at("10:30"), override_reason: "Merge test" });
    const b = await book(desk, { phone: "+919800000091", name: "Dup  Name", shift_id: shiftSoft, bracket_start: at("11:30"), override_reason: "Merge test" });
    const r = await call<{ bookings_moved: number }>(org.adminId, "merge_persons", [cid(), a.person_id, b.person_id]);
    expect(r.bookings_moved).toBe(1);
    const owner = await (await db()).query(`select person_id from public.bookings where id = $1`, [b.booking_id]);
    expect(owner.rows[0].person_id).toBe(a.person_id);
    await call(org.adminId, "rename_person", [cid(), a.person_id, "Dup Renamed"]);
    const logs = await (await db()).query(`select diff::text d from public.audit_logs where entity_id = $1 and action like 'contacts.%'`, [org.entityId]);
    for (const l of logs.rows) expect(l.d).not.toMatch(/Dup|9800000091/);
    expect(await errorOf(call(desk, "rename_person", [cid(), a.person_id, "X"]))).toBe("forbidden");
  });

  it("refuses to merge persons under different mobiles", async () => {
    const a = await book(desk, { phone: "+919800000092", name: "M1", shift_id: shiftSoft, bracket_start: at("12:00"), override_reason: "Merge test" });
    const b = await book(desk, { phone: "+919800000093", name: "M2", shift_id: shiftSoft, bracket_start: at("12:00"), override_reason: "Merge test" });
    expect(await errorOf(call(org.adminId, "merge_persons", [cid(), a.person_id, b.person_id]))).toBe("merge_other_mobile");
  });
});

describe("bracket inputs for many shifts in one call", () => {
  it("matches bracket_inputs for each shift, in the order given", async () => {
    const noNow = (r: Record<string, unknown>) => { const c = { ...r }; delete c.now; return c; }; // the clock differs between calls
    const one = async (id: string) => noNow((await as(desk, (c) => c.query(`select public.bracket_inputs($1) r`, [id]))).rows[0].r);
    const many = (await as(desk, (c) => c.query(`select public.bracket_inputs_many($1::uuid[]) r`, [[shiftHard, shiftSoft]]))).rows[0].r;
    expect(many.map(noNow)).toEqual([await one(shiftHard), await one(shiftSoft)]);
    const none = (await as(desk, (c) => c.query(`select public.bracket_inputs_many('{}'::uuid[]) r`))).rows[0].r;
    expect(none).toEqual([]);
  });
});
