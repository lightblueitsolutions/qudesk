import { describe, expect, it } from "vitest";
import { isValidTimeZone, readClock, zoneAbbreviation } from "./clock";

// 2026-12-04T03:27:32Z is 08:57:32 in Asia/Kolkata (UTC+05:30) on Fri 04 Dec 2026.
const instant = new Date("2026-12-04T03:27:32Z");
const base = { timeFormat: "12h", seconds: true, dateFormat: "ddd, DD MMM YYYY", timeZone: "Asia/Kolkata" } as const;

describe("location clock", () => {
  it("reads the location's zone, not the device's", () => {
    expect(readClock(instant, base)).toEqual({ date: "Fri, 04 Dec 2026", time: "08:57:32", period: "AM" });
  });

  it("handles 24-hour, no seconds and other date formats", () => {
    expect(readClock(new Date("2026-12-04T09:00:05Z"), { ...base, timeFormat: "24h", seconds: false, dateFormat: "DD/MM/YY" }))
      .toEqual({ date: "04/12/26", time: "14:30", period: null });
  });

  it("shows 12 at noon and midnight", () => {
    expect(readClock(new Date("2026-12-04T06:30:00Z"), base).time).toBe("12:00:00");
    expect(readClock(new Date("2026-12-04T06:30:00Z"), base).period).toBe("PM");
    expect(readClock(new Date("2026-12-03T18:30:00Z"), base)).toMatchObject({ time: "12:00:00", period: "AM", date: "Fri, 04 Dec 2026" });
  });

  it("serves a second location in another zone", () => {
    expect(readClock(instant, { ...base, timeZone: "Asia/Dubai" })).toMatchObject({ time: "07:27:32", period: "AM" });
  });

  it("validates zones and names them", () => {
    expect(isValidTimeZone("Asia/Kolkata")).toBe(true);
    expect(isValidTimeZone("Mars/Base")).toBe(false);
    expect(zoneAbbreviation(instant, "Asia/Kolkata")).toBe("IST");
  });
});
