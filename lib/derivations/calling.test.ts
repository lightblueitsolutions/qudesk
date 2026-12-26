import { describe, expect, it } from "vitest";
import {
  backOfQueue, bigAction, effectiveState, graceLeft, mayShowAgain, occupancy, offerUpTo, overrunMinutes, overrunPrompt, pressureAlert,
  statColour, waitGapPrompt, type ProviderLoad,
} from "./calling";

const now = Date.parse("2026-12-05T10:00:00Z");
const ago = (min: number) => new Date(now - min * 60_000).toISOString();
const ahead = (min: number) => new Date(now + min * 60_000).toISOString();

describe("big action", () => {
  const called = (min: number, recalls = 0) => ({ state: "called" as const, recall_count: recalls, last_called_at: ago(min) });
  it("is Call next with nobody at the counter", () => expect(bigAction(null, 3, now, 2)).toBe("call_next"));
  it("is Call again during the 3-minute grace", () => {
    expect(bigAction(called(1), 3, now, 2)).toBe("call_again");
    expect(bigAction(called(2.9, 2), 3, now, 0)).toBe("call_again");
  });
  it("is Move back and call next after 3 recalls", () => {
    expect(bigAction(called(0.5, 3), 3, now, 2)).toBe("move_back");
  });
  it("is Finish and call next while someone is being served and others wait", () => {
    expect(effectiveState(called(3), now)).toBe("in_service");
    expect(bigAction(called(3), 3, now, 1)).toBe("finish_and_call");
    expect(bigAction({ state: "in_service", recall_count: 0, last_called_at: ago(1) }, 3, now, 1)).toBe("finish_and_call");
  });
  it("is Finish while someone is being served and nobody waits", () => expect(bigAction(called(3), 3, now, 0)).toBe("finish"));
  it("counts the grace down in seconds", () => {
    expect(graceLeft({ state: "called", recall_count: 0, last_called_at: ago(1) }, now)).toBe(120);
    expect(graceLeft({ state: "in_service", recall_count: 0, last_called_at: ago(1) }, now)).toBe(0);
  });
});

describe("stats colours", () => {
  it("green at or under target, amber to 25% over, red beyond", () => {
    expect(statColour(13, 13)).toBe("good");
    expect(statColour(16.25, 13)).toBe("warn");
    expect(statColour(16.3, 13)).toBe("bad");
    expect(statColour(null, 13)).toBe("none");
  });
});

const leena: ProviderLoad = { id: "l", name: "Leena", waiting: 10, median: 13 };
const arjun: ProviderLoad = { id: "a", name: "Arjun", waiting: 1, median: 10 };

describe("wait-gap prompt", () => {
  it("Leena 130 vs Arjun 10 offers up to 5 from the back", () => {
    expect(offerUpTo(leena, arjun)).toBe(5);
    const p = waitGapPrompt([leena, arjun], 30);
    expect(p).toMatchObject({ kind: "wait_gap", fromMinutes: 130, toMinutes: 10, offer: 5 });
    expect(p?.from.name).toBe("Leena");
  });
  it("stays quiet under the gap or with one provider", () => {
    expect(waitGapPrompt([{ ...leena, waiting: 3 }, arjun], 30)).toBeNull();
    expect(waitGapPrompt([leena], 30)).toBeNull();
  });
  it("shows again only after 15 minutes", () => {
    expect(mayShowAgain(null, now)).toBe(true);
    expect(mayShowAgain(ago(14), now)).toBe(false);
    expect(mayShowAgain(ago(15), now)).toBe(true);
  });
  it("offers from the back of the queue, last first", () => {
    expect(backOfQueue([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 5)).toEqual([10, 9, 8, 7, 6]);
  });
});

describe("overrun", () => {
  it("measures minutes past shift end plus the limit", () => {
    expect(overrunMinutes({ ...leena, limitAt: ahead(90) }, now)).toBe(40);
    expect(overrunMinutes({ ...leena, limitAt: ahead(200) }, now)).toBe(0);
  });
  it("is nothing once nobody waits, however long ago the shift ended", () => {
    expect(overrunMinutes({ ...leena, waiting: 0, limitAt: ago(740) }, now)).toBe(0);
    expect(overrunMinutes({ ...leena, waiting: 1, limitAt: ago(5) }, now)).toBe(18);
  });
  it("offers what brings the sender within the limit, if another provider has room", () => {
    const p = overrunPrompt([{ ...leena, limitAt: ahead(90) }, { ...arjun, limitAt: ahead(240) }], now);
    expect(p).toMatchObject({ kind: "overrun", overBy: 40, offer: 4 });
    expect(overrunPrompt([{ ...leena, limitAt: ahead(90) }, { ...arjun, waiting: 30, limitAt: ahead(240) }], now)).toBeNull();
  });
});

describe("occupancy and pressure", () => {
  it("95 people in 100 seats is red", () => expect(occupancy(95, 100)).toEqual({ share: 0.95, band: "red" }));
  it("alerts a provider holding over half of a red hall's queue, at most every 15 minutes", () => {
    expect(pressureAlert({ occupied: 80, seats: 100, hallWaiting: 30, mine: 18 }, now)).toBe(true);
    expect(pressureAlert({ occupied: 80, seats: 100, hallWaiting: 30, mine: 15 }, now)).toBe(false);
    expect(pressureAlert({ occupied: 50, seats: 100, hallWaiting: 30, mine: 25 }, now)).toBe(false);
    expect(pressureAlert({ occupied: 80, seats: 100, hallWaiting: 30, mine: 18, lastShownAt: ago(5) }, now)).toBe(false);
  });
});

describe("stopwatch and typical time", () => {
  it("formats mm:ss and h:mm:ss", async () => {
    const { formatDuration } = await import("./calling");
    expect(formatDuration(65)).toBe("01:05");
    expect(formatDuration(3725)).toBe("1:02:05");
  });
  it("says where the typical time comes from", async () => {
    const { typicalNote } = await import("./calling");
    expect([typicalNote("target"), typicalNote("today"), typicalNote("days30")]).toEqual(["target", "today", "30 days"]);
  });
});
