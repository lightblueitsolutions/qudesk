import { describe, expect, it } from "vitest";
import { parseCsv, parseShiftSheet, sampleShiftSheet, toCsv } from "./sheet";

describe("parseCsv", () => {
  it("handles quotes, escaped quotes and CRLF", () => {
    expect(parseCsv('a,"b, c","d ""e"""\r\n1,2,3\n')).toEqual([["a", "b, c", 'd "e"'], ["1", "2", "3"]]);
  });
});

describe("parseShiftSheet", () => {
  const header = ["Date", "Start", "End", "Counter", "Provider", "Prebook cap", "Prebook block", "Walkin cap", "Walkin block", "Online cap", "Overrun minutes", "Hall (optional)"];

  it("maps headers, keeps text values and drops blank rows", () => {
    const r = parseShiftSheet([header, ["2031-01-06", "09:00", "13:00", "Desk 1", "Arjun", "12", "hard", "8", "soft", "4", "15", ""], ["", "", ""]]);
    expect(r).toEqual({ ok: true, rows: [{ date: "2031-01-06", start: "09:00", end: "13:00", counter: "Desk 1", provider: "Arjun", prebook_cap: "12", prebook_block: "hard", walkin_cap: "8", walkin_block: "soft", online_cap: "4", overrun_minutes: "15", hall: "" }] });
  });

  it("turns spreadsheet dates and times into text, and DD/MM/YYYY into ISO", () => {
    const r = parseShiftSheet([["date", "start", "end", "counter", "provider"],
      [new Date(Date.UTC(2031, 0, 7)), new Date(Date.UTC(1899, 11, 30, 9, 30)), 0.5, "Desk 2", "Leena"],
      ["08/01/2031", "2 pm", "6 pm", "Desk 2", "Leena"]]);
    expect(r.ok && r.rows.map((x) => [x.date, x.start, x.end])).toEqual([["2031-01-07", "09:30", "12:00"], ["2031-01-08", "2 pm", "6 pm"]]);
  });

  it("names missing required columns", () => {
    expect(parseShiftSheet([["date", "start", "counter"], ["x", "y", "z"]])).toEqual({ ok: false, problem: "missing_columns", columns: ["end", "provider"] });
  });

  it("refuses an empty sheet", () => {
    expect(parseShiftSheet([header])).toEqual({ ok: false, problem: "empty" });
  });
});

describe("sampleShiftSheet", () => {
  it("builds a sheet that parses back with every required column and the location's names", () => {
    const table = sampleShiftSheet("2026-12-14", ["Desk 1", "Desk, 2"], ["Arjun", "Leena"]);
    const back = parseShiftSheet(parseCsv(toCsv(table)));
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(back.rows).toHaveLength(4);
    expect(back.rows[0]).toMatchObject({ date: "2026-12-14", start: "09:00", end: "13:00", counter: "Desk 1", provider: "Arjun", prebook_block: "hard" });
    expect(back.rows[1]).toMatchObject({ counter: "Desk, 2", provider: "Leena", prebook_cap: "" });
    expect(back.rows[2]!.date).toBe("2026-12-15");
  });

  it("repeats the one counter and provider a location has", () => {
    const table = sampleShiftSheet("2026-12-31", ["Desk 1"], ["Arjun"]);
    expect(table.slice(1).every((r) => r[3] === "Desk 1" && r[4] === "Arjun")).toBe(true);
    expect(table[3]![0]).toBe("2027-01-01");
  });
});
