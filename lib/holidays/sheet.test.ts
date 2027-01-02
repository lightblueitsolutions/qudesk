import { describe, expect, it } from "vitest";
import { parseCsv, toCsv } from "@/lib/shifts/sheet";
import { parseHolidaySheet, sampleHolidaySheet } from "./sheet";

describe("the holiday sheet (§8.11)", () => {
  it("reads its own sample back", () => {
    const r = parseHolidaySheet(parseCsv(toCsv(sampleHolidaySheet(2027, ["L001", "L002", "L003"]))));
    expect(r.ok && r.rows).toHaveLength(3);
    expect(r.ok && r.rows[2]).toEqual({ name: "Local festival", starts_on: "2027-08-15", ends_on: "", repeats: "no", applies_to: "L001; L002" });
  });
  it("takes dates written the Indian way and dates of a spreadsheet", () => {
    const r = parseHolidaySheet([["Name", "Starts on", "Ends on"], ["A", "15/08/2027", new Date(Date.UTC(2027, 7, 16))]]);
    expect(r.ok && r.rows).toEqual([{ name: "A", starts_on: "2027-08-15", ends_on: "2027-08-16" }]);
  });
  it("says which column is missing, and takes no more than 300", () => {
    expect(parseHolidaySheet([["name"], ["A"]])).toEqual({ ok: false, problem: "missing_columns", columns: ["starts_on"] });
    expect(parseHolidaySheet([["name", "starts_on"], ...Array.from({ length: 301 }, () => ["A", "2027-01-01"])])).toEqual({ ok: false, problem: "too_many_rows" });
  });
});
