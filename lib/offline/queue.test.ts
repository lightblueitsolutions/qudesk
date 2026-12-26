import { describe, expect, it } from "vitest";
import { dayFor, deskNow, findBookings, freeNumbers, outcomeOf, prepareCheckIn, replayPayload, tokenHtml, type CheckIn, type Day, type Desk, type KeptBooking } from "./queue";

const day = (business_date: string, starts_at: string, ends_at: string, x: Partial<Day> = {}): Day => ({
  business_date, starts_at, ends_at, numbers: [980, 981, 982],
  shifts: [{ shift_id: `S-${business_date}`, provider_id: "P", provider: "Leena", prefix: "L", counter: "Desk 2", starts_at: "", ends_at: "" }], ...x,
});
const desk: Desk = {
  entity_id: "E", location_id: "L", organisation: "Demo <Org>", location: "Centre", saved_at: "2026-12-06T14:00:00Z", clock_ms: 0,
  days: [day("2026-12-06", "2026-12-05T22:30:00Z", "2026-12-06T22:30:00Z"), day("2026-12-07", "2026-12-06T22:30:00Z", "2026-12-07T22:30:00Z")],
};
const at = (iso: string) => new Date(iso);
const input = { cid: "c", shiftId: "S-2026-12-07", name: "A", phone: "+919800000001", headcount: 1, consent: false, now: at("2026-12-07T04:00:00Z"), booking: null, by: "U" };
const made = (x: Partial<CheckIn>): CheckIn => ({
  cid: "c", entity_id: "E", location_id: "L", business_date: "2026-12-07", token_number: 980, token: "L-980", occurred_at: "2026-12-07T04:00:00Z", shift_id: "S", booking_id: null,
  headcount: 1, made_by: null, state: "waiting", note: null, review: [], day_over: false, ...x,
});

describe("the day of a check-in", () => {
  it("is the business day the moment falls in, not the last one saved", () => {
    expect(dayFor(desk, at("2026-12-06T20:00:00Z"))).toMatchObject({ day: { business_date: "2026-12-06" } });
    // Two in the morning still belongs to the evening before.
    expect(dayFor(desk, at("2026-12-06T22:29:59Z"))).toMatchObject({ day: { business_date: "2026-12-06" } });
    expect(dayFor(desk, at("2026-12-06T22:30:00Z"))).toMatchObject({ day: { business_date: "2026-12-07" } });
  });

  it("a day nothing was kept for, and a clock behind the last save, give no number", () => {
    expect(dayFor(desk, at("2026-12-08T04:00:00Z"))).toEqual({ problem: "no_day" });
    expect(dayFor(desk, at("2026-12-06T13:50:00Z"))).toEqual({ problem: "clock" });
    // A few minutes of difference between two clocks is no problem.
    expect(dayFor(desk, at("2026-12-06T13:58:00Z"))).toMatchObject({ day: { business_date: "2026-12-06" } });
  });
});

describe("a computer whose clock is wrong", () => {
  const fast = { ...desk, clock_ms: -10 * 3600_000 }; // ten hours ahead of the branch
  it("is put right by what the branch said at the last save", () => {
    expect(deskNow(fast, at("2026-12-07T02:00:00Z")).toISOString()).toBe("2026-12-06T16:00:00.000Z");
    expect(dayFor(fast, at("2026-12-07T02:00:00Z"))).toMatchObject({ day: { business_date: "2026-12-06" } });
    const c = prepareCheckIn(fast, desk.days[0]!, { ...input, shiftId: "S-2026-12-06", now: at("2026-12-07T02:00:00Z") });
    expect("record" in c && c.record.occurred_at).toBe("2026-12-06T16:00:00.000Z");
  });

  it("and set right by somebody afterwards, it is believed", () => {
    expect(dayFor(fast, at("2026-12-06T15:00:00Z"))).toMatchObject({ day: { business_date: "2026-12-06" } });
    expect(deskNow(fast, at("2026-12-06T15:00:00Z")).toISOString()).toBe("2026-12-06T15:00:00.000Z");
  });
});

describe("numbers", () => {
  it("are used from the lowest up, each once, per day and place", () => {
    const d = desk.days[1]!;
    expect(freeNumbers(d, [])).toEqual([980, 981, 982]);
    const taken = [{ business_date: "2026-12-07", token_number: 980 }, { business_date: "2026-12-06", token_number: 981 }];
    expect(freeNumbers(d, taken)).toEqual([981, 982]);
    expect(freeNumbers({ ...d, numbers: [] }, [])).toEqual([]);
  });
});

describe("a check-in made without internet", () => {
  it("checks the form and keeps the day and the real time", () => {
    const d = desk.days[1]!;
    expect(prepareCheckIn(desk, d, { ...input, shiftId: "Z" })).toEqual({ error: "invalid_shift" });
    expect(prepareCheckIn(desk, d, { ...input, name: " " })).toEqual({ error: "invalid_name" });
    expect(prepareCheckIn(desk, d, { ...input, phone: "98" })).toEqual({ error: "invalid_phone" });
    const c = prepareCheckIn(desk, d, { ...input, headcount: 99, phone: null, consent: true });
    if ("error" in c) throw new Error(c.error);
    expect(c.record).toMatchObject({ entity_id: "E", business_date: "2026-12-07", occurred_at: "2026-12-07T04:00:00.000Z", headcount: 50, made_by: "U", state: "waiting", booking_id: null });
    // Nobody can agree to messages without a mobile.
    expect(c.who).toEqual({ name: "A", phone: null, consent: false, provider: "Leena", prefix: "L" });
    expect(JSON.stringify(c.record)).not.toContain('"A"');
  });

  it("of somebody who booked needs no mobile and carries the booking", () => {
    const b: KeptBooking = { booking_id: "B", reference: "BK-1", name: "Booked One", mobile: "••••••1234", shift_id: "S-2026-12-07", at: "" };
    const c = prepareCheckIn(desk, desk.days[1]!, { ...input, name: "", phone: null, booking: b });
    if ("error" in c) throw new Error(c.error);
    expect(c.record.booking_id).toBe("B");
    expect(c.who.name).toBe("Booked One");
    expect(replayPayload(made({ booking_id: "B" }), c.who, "D", "F")).toMatchObject({ booking_id: "B", phone: null, no_mobile: false, consent_agreed: false, device_key: "D", source_counter_id: "F" });
    expect(replayPayload(made({}), { ...c.who, phone: null }, "D", null)).toMatchObject({ booking_id: null, no_mobile: true });
  });
});

describe("kept bookings", () => {
  const list: KeptBooking[] = [
    { booking_id: "1", reference: "BK-1207-001", name: "Anil Rao", mobile: "••••••1234", shift_id: "S", at: "2026-12-07T05:00:00Z" },
    { booking_id: "2", reference: "BK-1207-002", name: "Banu Anand", mobile: "••••••9876", shift_id: "S", at: "2026-12-07T04:30:00Z" },
  ];
  it("are found by the start of a name, the last digits or the reference, earliest first, and not twice", () => {
    const ids = (q: string, used: string[] = []) => findBookings(list, q, new Set(used)).map((b) => b.booking_id);
    expect(ids("an")).toEqual(["2", "1"]);
    expect(ids("RAO")).toEqual(["1"]);
    expect(ids("9876")).toEqual(["2"]);
    expect(ids("207-001")).toEqual(["1"]);
    expect(ids("")).toEqual([]);
    expect(ids("an", ["2"])).toEqual(["1"]);
  });
});

describe("the answer to a sent check-in", () => {
  it("is done, refused for good with its sentence, or tried again later", () => {
    expect(outcomeOf({ ok: true, data: { review: ["shift_cancelled"], day_over: false } })).toEqual({ kind: "done", review: ["shift_cancelled"], day_over: false });
    expect(outcomeOf({ ok: false, code: "reservation_used", message: "Used." })).toEqual({ kind: "refused", note: "Used." });
    // Somebody with the right, or a working database, can still send it.
    for (const code of ["forbidden", "location_forbidden", "unexpected", "unreachable", "not_signed_in"]) {
      expect(outcomeOf({ ok: false, code, message: "Later." })).toEqual({ kind: "retry", note: "Later." });
    }
  });
});

describe("the offline print", () => {
  it("has the token as it is called, provider and time, escaped, without name or phone", () => {
    const html = tokenHtml({ token: "L-980", provider: "Leena" }, desk, "9:30 AM · Mon, 07 Dec", { token: "Token", provider: "Provider" });
    expect(html).toContain(">L-980<");
    expect(html).toContain("Demo &lt;Org&gt;");
    // The caller gives the time with its own calendar day; the business day is not printed (D-0310).
    expect(html).toContain("9:30 AM · Mon, 07 Dec");
    expect(html).not.toContain("2026-12-07");
    expect(html).not.toContain("Secret Name");
  });
});
