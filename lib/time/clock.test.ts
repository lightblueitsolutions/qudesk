import { describe, expect, it } from "vitest";
import { businessDate, formatDayOf, isValidTimeZone, readClock, zoneAbbreviation } from "./clock";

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

describe("the business day (D-0310)", () => {
  it("begins at the location's own day-start hour, in its own zone", () => {
    // 11:30 pm and 1:30 am in India are one business day when the day starts at 4.
    expect(businessDate(new Date("2026-12-26T18:00:00Z"), "Asia/Kolkata", 4)).toBe("2026-12-26");
    expect(businessDate(new Date("2026-12-26T20:00:00Z"), "Asia/Kolkata", 4)).toBe("2026-12-26");
    expect(businessDate(new Date("2026-12-26T22:29:00Z"), "Asia/Kolkata", 4)).toBe("2026-12-26");
    expect(businessDate(new Date("2026-12-26T22:30:00Z"), "Asia/Kolkata", 4)).toBe("2026-12-27");
    expect(businessDate(new Date("2026-12-26T20:00:00Z"), "Asia/Kolkata", 0)).toBe("2026-12-27");
  });
  it("crosses the end of a month and a year", () => {
    expect(businessDate(new Date("2027-01-01T01:00:00Z"), "Etc/GMT", 4)).toBe("2026-12-31");
  });
  it("is right on the days the clocks change", () => {
    expect(businessDate(new Date("2026-03-29T01:30:00Z"), "Europe/Berlin", 4)).toBe("2026-03-28");
    expect(businessDate(new Date("2026-03-29T02:00:00Z"), "Europe/Berlin", 4)).toBe("2026-03-29");
  });
});

it("an instant is shown with its own calendar day", () => {
  expect(formatDayOf("2027-03-12T19:00:00Z", "Asia/Kolkata")).toBe("Sat, 13 Mar");
  expect(formatDayOf("2027-03-12T18:00:00Z", "Asia/Kolkata", true)).toBe("Fri, 12 Mar 2027");
});

it("no screen works out \"today\" from the calendar (D-0310)", async () => {
  const { globSync, readFileSync } = await import("node:fs");
  const own = [...globSync("app/**/*.tsx"), ...globSync("components/**/*.tsx")].filter((f) => /"en-CA"/.test(readFileSync(f, "utf8")));
  expect(own).toEqual([]);
});
