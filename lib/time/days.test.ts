import { describe, expect, it } from "vitest";
import { dayBounds, realDate } from "./days";

describe("days of a filter", () => {
  it("takes a real date only", () => {
    expect(["2026-12-07", "2028-02-29"].map(realDate)).toEqual(["2026-12-07", "2028-02-29"]);
    expect(["", undefined, "abc", "2026-13-40", "2026-02-30", "2026-12-07T00:00:00Z"].map(realDate)).toEqual(Array(6).fill(undefined));
  });
  it("runs from midnight to midnight on the clock of the location, not on the world clock", () => {
    expect(dayBounds("2026-12-07", "2026-12-07", "Asia/Kolkata")).toEqual({ from: "2026-12-06T18:30:00.000Z", until: "2026-12-07T18:30:00.000Z" });
    expect(dayBounds(undefined, "2026-12-07", "America/New_York")).toEqual({ from: undefined, until: "2026-12-08T05:00:00.000Z" });
  });
  it("begins at the first moment of the day where the clocks jump over midnight", () => {
    expect(dayBounds("2026-03-08", undefined, "America/Havana").from).toBe("2026-03-08T05:00:00.000Z");
    expect(dayBounds("2026-09-06", undefined, "America/Santiago").from).toBe("2026-09-06T04:00:00.000Z");
    expect(dayBounds(undefined, "2026-03-28", "Atlantic/Azores").until).toBe("2026-03-29T01:00:00.000Z");
  });
  it("a day on which the clocks change is as long as it is", () => {
    expect(dayBounds("2026-10-25", "2026-10-25", "Europe/London")).toEqual({ from: "2026-10-24T23:00:00.000Z", until: "2026-10-26T00:00:00.000Z" });
  });
});
