import { describe, expect, it } from "vitest";
import {
  businessDate, DATE_FORMATS, formatBusinessDate, formatDateOf, formatDayMonth, formatDayOf, formatPlainDate, formatWhen, isValidTimeZone, readClock, WRITTEN,
  zoneAbbreviation, type DateFormat,
} from "./clock";
import { dateProblem, parseDate } from "./typed-date";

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
  expect(formatDayOf("2027-03-12T19:00:00Z", "Asia/Kolkata", WRITTEN)).toBe("Sat, 13 Mar");
  expect(formatDayOf("2027-03-12T18:00:00Z", "Asia/Kolkata", WRITTEN, true)).toBe("Fri, 12 Mar 2027");
});

describe("one date style (D-0330)", () => {
  // Style, a whole date, day and month only, a weekday with it, and a moment with its time.
  const shown: [DateFormat, string, string, string][] = [
    ["ddd, DD MMM YYYY", "Mon, 07 Dec 2026", "07 Dec", "Mon, 07 Dec"],
    ["DD/MM/YY", "07/12/26", "07/12", "Mon, 07/12"],
    ["MM/DD/YY", "12/07/26", "12/07", "Mon, 12/07"],
    ["DD-MM-YYYY", "07-12-2026", "07-12", "Mon, 07-12"],
    ["YYYY-MM-DD", "2026-12-07", "12-07", "Mon, 12-07"],
    ["DD/MM/YYYY", "07/12/2026", "07/12", "Mon, 07/12"],
  ];
  it.each(shown)("%s is followed by every form of a date", (f, whole, short, day) => {
    expect(formatPlainDate("2026-12-07", f)).toBe(whole);
    expect(formatDayMonth("2026-12-07", f)).toBe(short);
    expect(formatBusinessDate("2026-12-07", f)).toBe(day);
    expect(formatBusinessDate("2026-12-07", f, true)).toBe(f === WRITTEN ? whole : `Mon, ${whole}`);
    const clock = { timeZone: "Asia/Kolkata", timeFormat: "12h", dateFormat: f } as const;
    expect(formatDateOf("2026-12-06T20:00:00Z", clock)).toBe(whole);
    expect(formatWhen("2026-12-06T20:00:00Z", clock)).toBe(`${whole}, 1:30 AM`);
    expect(formatWhen("2026-12-06T20:00:00Z", { ...clock, timeFormat: "24h" })).toBe(`${whole}, 01:30`);
    expect(formatWhen("2026-12-06T20:00:07Z", clock, true)).toBe(`${whole}, 1:30:07 AM`);
  });
  it("knows every style", () => expect(shown.map((x) => x[0]).sort()).toEqual([...DATE_FORMATS].sort()));

  it("reads back what it shows, and a date typed in a shorter way", () => {
    for (const f of DATE_FORMATS) expect(parseDate(formatPlainDate("2026-12-07", f), f), f).toBe("2026-12-07");
    expect(parseDate("7.12.26", "DD/MM/YYYY")).toBe("2026-12-07");
    expect(parseDate("7 12 2026", "DD-MM-YYYY")).toBe("2026-12-07");
    expect(parseDate("12/7/26", "MM/DD/YY")).toBe("2026-12-07");
    expect(parseDate("7 dec 2026", "DD/MM/YY")).toBe("2026-12-07");
    expect(parseDate("7 December 26", WRITTEN)).toBe("2026-12-07");
    expect(parseDate("7/12/2026", WRITTEN)).toBe("2026-12-07");
    expect(parseDate("2026-12-07", "MM/DD/YY")).toBe("2026-12-07");
    expect(parseDate("29/02/2028", "DD/MM/YYYY")).toBe("2028-02-29");
    expect(parseDate("26-12-07", "YYYY-MM-DD")).toBe("2026-12-07");
    expect(parseDate("7 dec 2026", "YYYY-MM-DD")).toBe("2026-12-07");
    expect(parseDate("7-12-2026", "YYYY-MM-DD")).toBe("2026-12-07");
  });
  it("takes nothing that is not a date", () => {
    for (const x of ["", "soon", "31/02/2026", "29/02/2027", "13/13/2026", "00/01/2026", "7/12", "7/12/202", "7 foo 2026", "1/2/3/4"]) expect(parseDate(x, "DD/MM/YYYY"), x).toBeNull();
    expect(parseDate("25/12/2026", "MM/DD/YY")).toBeNull();
    expect(parseDate("26-13-07", "YYYY-MM-DD")).toBeNull();
  });
  it("says what is wrong with a typed date, in the same style", () => {
    const o = { format: "DD/MM/YYYY", min: "2026-12-07", max: "2026-12-20" } as const;
    expect(dateProblem("8/12/2026", o)).toBeNull();
    expect(dateProblem("", o)).toBeNull();
    expect(dateProblem("8/12", o)).toBe("Write the date like 31/12/2026.");
    expect(dateProblem("6/12/2026", o)).toBe("Choose 07/12/2026 or later.");
    expect(dateProblem("21/12/2026", o)).toBe("Choose 20/12/2026 or earlier.");
  });
});

it("no page writes or asks for a date in a style of its own (D-0330)", async () => {
  const { globSync, readFileSync } = await import("node:fs");
  const own = [...globSync("app/**/*.tsx"), ...globSync("components/**/*.tsx")].filter((f) => {
    const s = readFileSync(f, "utf8");
    return /DateTimeFormat\([^)]*\b(day|month|dateStyle)\b/.test(s) || /toLocaleDateString/.test(s)
      || /_at\.slice\(0, 10\)|toISOString\(\)\.slice\(0, 1[06]\)\.replace/.test(s)
      || /[>`{]\$?\{[\w.]+\.(date|valid_from|valid_to|business_date|expires_on)\}(?!T)/.test(s.replace(/=\{[\w.]+\}/g, "")) || />\{[\w.]+\.(date|valid_from|business_date)\}/.test(s) || (/type="date"/.test(s) && !/ui\/date-box|shifts\/date-jump/.test(f));
  });
  expect(own).toEqual([]);
});

it("no screen works out \"today\" from the calendar (D-0310)", async () => {
  const { globSync, readFileSync } = await import("node:fs");
  const own = [...globSync("app/**/*.tsx"), ...globSync("components/**/*.tsx")].filter((f) => /"en-CA"/.test(readFileSync(f, "utf8")));
  expect(own).toEqual([]);
});
