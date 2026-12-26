import { describe, expect, it } from "vitest";
import { makeCheckIn, outcomeOf, replayPayload, takeNumber, tokenHtml, type PendingCheckIn, type Reservation } from "./queue";

const res: Reservation = {
  location_id: "L", business_date: "2026-12-07", numbers: [41, 42, 43, 44, 45], organisation: "Demo <Org>", location: "Centre",
  shifts: [{ shift_id: "S", provider_id: "P", provider: "Leena", counter: "Desk 2", starts_at: "", ends_at: "" }], saved_at: "",
};
const now = new Date("2026-12-07T04:00:00Z");

describe("offline queue", () => {
  it("issues reserved numbers in order and stops when they run out", () => {
    const pending: PendingCheckIn[] = [];
    for (let i = 0; i < 5; i++) {
      const c = makeCheckIn(res, pending, { cid: `c${i}`, shiftId: "S", name: "A", phone: "+919800000001", headcount: 1, consent: false, now });
      if ("error" in c) throw new Error(c.error);
      pending.push(c);
    }
    expect(pending.map((p) => p.token_number)).toEqual([41, 42, 43, 44, 45]);
    expect(takeNumber(res, pending)).toBeNull();
    expect(makeCheckIn(res, pending, { cid: "x", shiftId: "S", name: "A", phone: null, headcount: 1, consent: false, now })).toEqual({ error: "no_numbers" });
  });

  it("validates the form and keeps the real arrival time", () => {
    expect(makeCheckIn(res, [], { cid: "x", shiftId: "Z", name: "A", phone: null, headcount: 1, consent: false, now })).toEqual({ error: "invalid_shift" });
    expect(makeCheckIn(res, [], { cid: "x", shiftId: "S", name: " ", phone: null, headcount: 1, consent: false, now })).toEqual({ error: "invalid_name" });
    expect(makeCheckIn(res, [], { cid: "x", shiftId: "S", name: "A", phone: "98", headcount: 1, consent: false, now })).toEqual({ error: "invalid_phone" });
    const c = makeCheckIn(res, [], { cid: "x", shiftId: "S", name: "A", phone: null, headcount: 99, consent: true, now }) as PendingCheckIn;
    expect(c).toMatchObject({ occurred_at: now.toISOString(), headcount: 50, token_number: 41 });
    expect(replayPayload(c, "D", "F")).toMatchObject({ device_key: "D", no_mobile: true, occurred_at: now.toISOString(), source_counter_id: "F" });
  });

  it("sorts outcomes into done, refused for good, or retry later", () => {
    expect(outcomeOf({ ok: true, data: { review: ["possible_duplicate"] } })).toEqual({ kind: "done", review: ["possible_duplicate"] });
    expect(outcomeOf({ ok: false, code: "offline_day_over" })).toEqual({ kind: "refused", code: "offline_day_over" });
    expect(outcomeOf({ ok: false, code: "unexpected" })).toEqual({ kind: "retry" });
  });

  it("prints number, provider and time, escaped, without name or phone", () => {
    const c = makeCheckIn(res, [], { cid: "x", shiftId: "S", name: "Secret Name", phone: "+919800000001", headcount: 1, consent: false, now }) as PendingCheckIn;
    const html = tokenHtml(c, res, "9:30 AM · Mon, 07 Dec", { token: "Token", provider: "Provider" });
    expect(html).toContain(">41<");
    expect(html).toContain("Demo &lt;Org&gt;");
    // The caller gives the time with its own calendar day; the business day is not printed (D-0310).
    expect(html).toContain("9:30 AM · Mon, 07 Dec");
    expect(html).not.toContain("2026-12-07");
    expect(html).not.toContain("Secret Name");
    expect(html).not.toContain("9800000001");
  });
});
