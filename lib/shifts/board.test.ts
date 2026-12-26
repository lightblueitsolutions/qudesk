import { describe, expect, it } from "vitest";
import { FALLBACK_SLOTS, boardSlots, initials, mondayOf, overlaps, pickCounter, usualCounters, slotMinutes, nextDayNote } from "./board";

describe("boardSlots", () => {
  it("uses the times a location already works, distinct and earliest first, when none are saved", () => {
    expect(boardSlots([], [], [
      { start: "14:00:00", end: "18:00:00" }, { start: "09:00", end: "13:00" }, { start: "09:00:00", end: "13:00:00" }, { start: "09:00", end: "11:00" },
    ])).toEqual([{ start: "09:00", end: "11:00" }, { start: "09:00", end: "13:00" }, { start: "14:00", end: "18:00" }]);
  });
  it("puts saved shift times first in place of history, and adds any time a shift on screen uses", () => {
    const saved = [{ id: "m", name: "Morning", start: "08:00:00", end: "12:00:00" }];
    expect(boardSlots(saved, [{ start: "12:00", end: "16:00" }, { start: "08:00", end: "12:00" }], [{ start: "09:00", end: "13:00" }])).toEqual([
      { id: "m", name: "Morning", start: "08:00", end: "12:00" }, { start: "12:00", end: "16:00" },
    ]);
  });
  it("falls back to the fixed times when the location has none", () => {
    expect(boardSlots([])).toEqual(FALLBACK_SLOTS);
    expect(boardSlots([], [], [{ start: "13:00", end: "09:00" }])).toEqual(FALLBACK_SLOTS);
  });
});

describe("pickCounter", () => {
  const slot = { start: "09:00", end: "13:00" };
  const base = { date: "2026-12-07", slot, counters: ["c1", "c2"], placed: [] };
  it("prefers the provider's usual counter", () => {
    expect(pickCounter({ ...base, providerId: "arjun", usual: "c2" })).toEqual({ counterId: "c2", problem: null });
  });
  it("takes the next free counter when the usual one is busy", () => {
    const placed = [{ date: "2026-12-07", start: "10:00", end: "12:00", providerId: "leena", counterId: "c2" }];
    expect(pickCounter({ ...base, placed, providerId: "arjun", usual: "c2" })).toEqual({ counterId: "c1", problem: null });
  });
  it("refuses when the provider already works then, or every counter is taken", () => {
    const mine = [{ date: "2026-12-07", start: "12:00", end: "14:00", providerId: "arjun", counterId: "c1" }];
    expect(pickCounter({ ...base, placed: mine, providerId: "arjun", usual: null }).problem).toBe("overlaps_provider");
    const full = [
      { date: "2026-12-07", start: "09:00", end: "13:00", providerId: "leena", counterId: "c1" },
      { date: "2026-12-07", start: "09:00", end: "13:00", providerId: "omar", counterId: "c2" },
    ];
    expect(pickCounter({ ...base, placed: full, providerId: "arjun", usual: null })).toEqual({ counterId: null, problem: "overlaps_counter" });
  });
  it("ignores other days and touching ends", () => {
    const placed = [
      { date: "2026-12-08", start: "09:00", end: "13:00", providerId: "arjun", counterId: "c1" },
      { date: "2026-12-07", start: "13:00", end: "17:00", providerId: "arjun", counterId: "c1" },
    ];
    expect(pickCounter({ ...base, placed, providerId: "arjun", usual: "c1" })).toEqual({ counterId: "c1", problem: null });
    expect(overlaps({ start: "09:00", end: "13:00" }, { start: "13:00", end: "14:00" })).toBe(false);
  });
});

describe("usualCounters and mondayOf", () => {
  it("picks the most used counter per provider", () => {
    const m = usualCounters([{ providerId: "a", counterId: "c1" }, { providerId: "a", counterId: "c2" }, { providerId: "a", counterId: "c2" }]);
    expect(m.get("a")).toBe("c2");
  });
  it("finds the Monday of a week", () => {
    expect(mondayOf("2026-12-06")).toBe("2026-11-30");
    expect(mondayOf("2026-12-07")).toBe("2026-12-07");
  });
});

describe("initials", () => {
  it("uses first and last word and skips titles", () => {
    expect(initials("Dr. A Kumar")).toBe("AK");
    expect(initials("Leena Joseph")).toBe("LJ");
    expect(initials("Arjun")).toBe("AR");
    expect(initials("Dr.")).toBe("DR");
    expect(initials("")).toBe("");
  });
});

describe("nights (D-0309)", () => {
  const night = { start: "20:00", end: "02:00" };
  it("a time that ends on the next day has its row, after the ones of the day", () => {
    expect(boardSlots([], [{ start: "01:00", end: "04:00" }, night, { start: "09:00", end: "13:00" }], [], [], 4)).toEqual([
      { start: "09:00", end: "13:00" }, night, { start: "01:00", end: "04:00" },
    ]);
  });
  it("two times that meet after midnight overlap", () => {
    expect(overlaps(night, { start: "01:00", end: "04:00" }, 4)).toBe(true);
    expect(overlaps(night, { start: "02:00", end: "04:00" }, 4)).toBe(false);
    expect(overlaps(night, { start: "09:00", end: "20:00" }, 4)).toBe(false);
    expect(overlaps({ start: "18:00", end: "00:00" }, { start: "23:00", end: "23:30" }, 0)).toBe(true);
  });
  it("says when a time lies on the next day", () => {
    expect([night, { start: "01:00", end: "04:00" }, { start: "09:00", end: "13:00" }].map((x) => nextDayNote(x, 4))).toEqual([" (ends next day)", " (next day)", ""]);
  });
  it("hours that begin before the day-start hour and end after it stay on their own day", () => {
    const early = { start: "03:00", end: "09:00" };
    expect(nextDayNote(early, 4)).toBe("");
    expect(overlaps(early, { start: "08:00", end: "12:00" }, 4)).toBe(true);
    expect(overlaps(early, { start: "20:00", end: "03:30" }, 4)).toBe(false);
    expect(boardSlots([], [night, { start: "09:00", end: "13:00" }, early], [], [], 4)).toEqual([early, { start: "09:00", end: "13:00" }, night]);
  });
  it("a long day until midnight has its row; 17 hours over midnight have none", () => {
    expect(boardSlots([], [{ start: "07:00", end: "00:00" }, { start: "08:00", end: "01:00" }], [], [], 4)).toEqual([{ start: "07:00", end: "00:00" }]);
  });
  it("counts the hours over midnight", () => {
    expect([slotMinutes(night), slotMinutes({ start: "09:00", end: "13:30" }), slotMinutes({ start: "18:00", end: "00:00" })]).toEqual([360, 270, 360]);
  });
});
