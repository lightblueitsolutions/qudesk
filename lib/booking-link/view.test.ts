import { describe, expect, it } from "vitest";
import { quieterShift, toPublicShift, type PublicShift, type RawLinkShift } from "./view";

const raw = (count: number, over: Partial<RawLinkShift> = {}): RawLinkShift => ({
  shift_id: "s1", provider_id: "p1", provider_name: "Leena", starts_at: "2026-12-07T03:30:00Z", ends_at: "2026-12-07T05:30:00Z",
  places_left: 5, too_late: false,
  inputs: {
    starts_at: "2026-12-07T03:30:00Z", ends_at: "2026-12-07T05:30:00Z", is_today: false, now: "2026-12-06T03:30:00Z", walkin_cap: null,
    median_minutes: null, target_minutes: 10, today_median_minutes: null, served_today: 0, late_start_minutes: 0, show_up_rate: 1,
    drift: null, walkins_history: null, waiting_now: 0, booked: count ? [{ bracket_start: "2026-12-07T03:30:00Z", count }] : [],
  },
  ...over,
});

describe("public booking link view", () => {
  it("shows a colour and the online places only: no counts, fills or capacities reach the page", () => {
    const s = toPublicShift(raw(9));
    expect(s).toEqual({ shiftId: "s1", providerName: "Leena", startsAt: "2026-12-07T03:30:00Z", endsAt: "2026-12-07T05:30:00Z",
      placesLeft: 5, tooLate: false, open: true, band: "red" });
    expect(toPublicShift(raw(0)).band).toBe("green");
    expect(toPublicShift(raw(0, { inputs: null })).band).toBeNull();
  });

  it("closes a shift that is full online or too close to its end, and only then", () => {
    expect(toPublicShift(raw(1, { places_left: 0 })).open).toBe(false);
    expect(toPublicShift(raw(1, { too_late: true })).open).toBe(false);
    expect(toPublicShift(raw(1, { places_left: null })).open).toBe(true);
    expect(toPublicShift(raw(40)).open).toBe(true); // a colour never blocks (D-0118)
  });

  it("offers the quietest other shift that day when the chosen one looks full", () => {
    const s = (id: string, band: PublicShift["band"], hour: number, open = true): PublicShift =>
      ({ ...toPublicShift(raw(0)), shiftId: id, band, open, startsAt: `2026-12-07T${String(hour).padStart(2, "0")}:00:00Z` });
    const all = [s("a", "black", 3), s("b", "amber", 5), s("c", "blue", 12), s("d", "blue", 8), s("e", "green", 9, false)];
    expect(quieterShift(all, all[0]!)?.shiftId).toBe("d");
    expect(quieterShift(all, all[1]!)).toBeNull();
    expect(quieterShift([all[0]!, s("f", "red", 5)], all[0]!)).toBeNull();
  });
});
