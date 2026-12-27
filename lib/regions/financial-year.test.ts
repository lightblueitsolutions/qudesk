import { describe, expect, it } from "vitest";
import { financialYear, usualYearStart, yearStartOf } from "./financial-year";

describe("the financial year", () => {
  it("starts in April in India, January in most countries, or where the company says", () => {
    expect([usualYearStart("IN"), usualYearStart("DE"), usualYearStart("AE")]).toEqual([4, 1, 1]);
    expect(yearStartOf({ financialYearStart: null, country: "IN" })).toBe(4);
    expect(yearStartOf({ financialYearStart: 10, country: "IN" })).toBe(10);
  });
  it("runs from its first day to today, and the one before is whole", () => {
    expect(financialYear("2026-12-27", 4)).toEqual({ from: "2026-04-01", to: "2026-12-27" });
    expect(financialYear("2027-03-31", 4)).toEqual({ from: "2026-04-01", to: "2027-03-31" });
    expect(financialYear("2027-04-01", 4)).toEqual({ from: "2027-04-01", to: "2027-04-01" });
    expect(financialYear("2026-12-27", 4, 1)).toEqual({ from: "2025-04-01", to: "2026-03-31" });
    expect(financialYear("2028-03-10", 3, 1)).toEqual({ from: "2027-03-01", to: "2028-02-29" });
    expect(financialYear("2026-12-27", 1, 1)).toEqual({ from: "2025-01-01", to: "2025-12-31" });
  });
});
