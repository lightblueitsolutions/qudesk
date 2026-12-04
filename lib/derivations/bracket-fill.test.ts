import { describe, expect, it } from "vitest";
import { bandFor, brackets, computeBracketFill, quieterSuggestion, type BracketInputs } from "./bracket-fill";

// Leena, Monday 9:00 to 10:30, capacity 2 per bracket (median 15 minutes).
const base: BracketInputs = {
  startsAt: "2031-01-06T03:30:00Z", endsAt: "2031-01-06T05:00:00Z",
  medianMinutes: 15, targetMinutes: 10, lateStartMinutes: 0, showUpRate: 1, drift: null,
  walkinsHistory: [2, 0, 0], walkinCap: null,
  booked: [{ bracketStart: "2031-01-06T03:30:00Z", count: 2 }],
};

describe("bracket fill (03 §3.4 worked example)", () => {
  it("reproduces 200% black, 100% black, 0% green", () => {
    const f = computeBracketFill(base);
    expect(f.map((b) => [b.capacity, b.percent, b.band])).toEqual([[2, 200, "black"], [2, 100, "black"], [2, 0, "green"]]);
    expect(f.map((b) => b.carryIn)).toEqual([0, 2, 0]);
  });

  it("a 9:15 usual start gives 9:00 to 9:30 capacity 1 (median 13)", () => {
    const f = computeBracketFill({ ...base, medianMinutes: 13, lateStartMinutes: 15 });
    expect(f[0]!.capacity).toBe(1);
    expect(f[1]!.capacity).toBe(2);
  });

  it("uses the target time until 30 days of data exist, and today's median after 5 served", () => {
    expect(computeBracketFill({ ...base, medianMinutes: null })[0]!.capacity).toBe(3);
    expect(computeBracketFill({ ...base, todayMedianMinutes: 30, servedToday: 5 })[0]!.capacity).toBe(1);
    expect(computeBracketFill({ ...base, todayMedianMinutes: 30, servedToday: 4 })[0]!.capacity).toBe(2);
  });

  it("spreads the walk-in cap evenly until there is history", () => {
    const f = computeBracketFill({ ...base, walkinsHistory: null, walkinCap: 6, booked: [] });
    expect(f.map((b) => b.walkins)).toEqual([2, 2, 2]);
  });

  it("applies show-up rate and drift to booked arrivals", () => {
    const f = computeBracketFill({ ...base, walkinsHistory: [0, 0, 0], showUpRate: 0.5, drift: { "0": 0.5, "1": 0.5 }, booked: [{ bracketStart: base.startsAt, count: 4 }] });
    expect(f.map((b) => b.expectedBooked)).toEqual([1, 1, 0]);
  });

  it("today: past brackets drop out and the real queue is the carry-over", () => {
    const f = computeBracketFill({ ...base, isToday: true, now: "2031-01-06T04:10:00Z", waitingNow: 3 });
    expect(f.map((b) => b.index)).toEqual([1, 2]);
    expect(f[0]!.carryIn).toBe(3);
  });

  it("capacity 0 is black", () => {
    const f = computeBracketFill({ ...base, medianMinutes: 40, walkinsHistory: [0, 0, 0], booked: [] });
    expect(f[0]!.band).toBe("black");
  });
});

describe("bands and brackets", () => {
  it("uses the fixed colour bands", () => {
    expect([0.05, 0.1, 0.39, 0.4, 0.69, 0.7, 0.99, 1].map(bandFor)).toEqual(["green", "blue", "blue", "amber", "amber", "red", "red", "black"]);
  });
  it("cuts a shift into 30-minute brackets with a short last one", () => {
    expect(brackets("2031-01-06T03:30:00Z", "2031-01-06T04:40:00Z").map((b) => b.minutes)).toEqual([30, 30, 10]);
  });
});

describe("quieter suggestion", () => {
  it("offers the nearest amber-or-lower bracket when the chosen one is red or black", () => {
    const f = computeBracketFill(base);
    expect(quieterSuggestion(f, base.startsAt)?.index).toBe(2);
    expect(quieterSuggestion(f, f[2]!.start)).toBeNull();
  });
});
