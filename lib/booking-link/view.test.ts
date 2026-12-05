import { describe, expect, it } from "vitest";
import { toPublicShift, type RawLinkShift } from "./view";

const raw = (booked: { bracket_start: string; count: number }[], places: number | null = 5): RawLinkShift => ({
  shift_id: "s1", provider_id: "p1", provider_name: "Leena", starts_at: "2026-12-07T03:30:00Z", ends_at: "2026-12-07T05:30:00Z",
  places_left: places,
  inputs: {
    starts_at: "2026-12-07T03:30:00Z", ends_at: "2026-12-07T05:30:00Z", is_today: false, now: "2026-12-06T03:30:00Z", walkin_cap: 4,
    median_minutes: null, target_minutes: 10, today_median_minutes: null, served_today: 0, late_start_minutes: 0, show_up_rate: 1,
    drift: null, walkins_history: null, waiting_now: 0, booked,
  },
});
const NOW = Date.parse("2026-12-06T03:30:00Z");

describe("public booking link view", () => {
  it("shows colours only: no counts, fills or capacities reach the page", () => {
    const v = toPublicShift(raw([{ bracket_start: "2026-12-07T03:30:00Z", count: 3 }, { bracket_start: "2026-12-07T04:00:00Z", count: 2 }]), NOW, 30);
    const keys = new Set(v.brackets.flatMap((b) => Object.keys(b)));
    expect([...keys].sort()).toEqual(["band", "end", "open", "start"]);
    const text = JSON.stringify(v.brackets);
    expect(text).not.toMatch(/"(booked|count|capacity|fill|percent|load|walkins)"/);
    expect(v.brackets.every((b) => ["green", "blue", "amber", "red", "black"].includes(b.band))).toBe(true);
    expect(JSON.stringify(v)).not.toContain("inputs");
  });

  it("suggests the nearest quieter open bracket for a red or black one", () => {
    const v = toPublicShift(raw([{ bracket_start: "2026-12-07T03:30:00Z", count: 6 }]), NOW, 30);
    expect(v.brackets[0]!.band).toBe("black");
    const q = v.quieter["2026-12-07T03:30:00.000Z"];
    expect(q).toBeDefined();
    expect(["green", "blue", "amber"]).toContain(v.brackets.find((b) => b.start === q)!.band);
  });

  it("closes every bracket when no online places are left, and those inside the same-day buffer", () => {
    expect(toPublicShift(raw([], 0), NOW, 30).brackets.every((b) => !b.open)).toBe(true);
    const sameDay = toPublicShift(raw([]), Date.parse("2026-12-07T03:45:00Z"), 30);
    expect(sameDay.brackets.map((b) => b.open)).toEqual([false, false, true, true]);
  });
});
