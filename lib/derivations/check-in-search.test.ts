import { describe, expect, it } from "vitest";
import { matchesBooking, referenceFixedPart } from "./check-in-search";

const o = { fixed: "BK-1206-", countryCode: "+91" };
const arjun = { reference: "BK-1206-003", person_name: "Arjun Menon", phone: "+919876543210" };
const leena = { reference: "BK-1206-012", person_name: "Leena", phone: "••••••4455" };

describe("referenceFixedPart", () => {
  it("joins prefix and date as the database does", () => {
    expect(referenceFixedPart({ prefix: "BK", date: "MMDD", sequenceDigits: 3 }, "2026-12-06")).toBe("BK-1206-");
    expect(referenceFixedPart({ prefix: "ds", date: "DDMM" }, "2026-12-06")).toBe("DS-0612-");
    expect(referenceFixedPart({ prefix: "BK", date: "YYMMDD" }, "2026-12-06")).toBe("BK-261206-");
    expect(referenceFixedPart({ prefix: "", date: "none" }, "2026-12-06")).toBe("");
    expect(referenceFixedPart(null, "2026-12-06")).toBe("BK-1206-");
  });
});

describe("matchesBooking", () => {
  it("matches everything on an empty query", () => expect(matchesBooking(arjun, "mobile", " ", o)).toBe(true));
  it("reference: only the number after the fixed part", () => {
    expect(matchesBooking(arjun, "reference", "3", o)).toBe(true);
    expect(matchesBooking(arjun, "reference", "003", o)).toBe(true);
    expect(matchesBooking(arjun, "reference", "00", o)).toBe(true);
    expect(matchesBooking(leena, "reference", "3", o)).toBe(false);
    expect(matchesBooking(leena, "reference", "12", o)).toBe(true);
  });
  it("name: every word, any order, any case", () => {
    expect(matchesBooking(arjun, "name", "menon arj", o)).toBe(true);
    expect(matchesBooking(arjun, "name", "leena", o)).toBe(false);
  });
  it("mobile: national digits, pasted forms too", () => {
    expect(matchesBooking(arjun, "mobile", "98765", o)).toBe(true);
    expect(matchesBooking(arjun, "mobile", "+91 98765 43210", o)).toBe(true);
    expect(matchesBooking(arjun, "mobile", "09876543210", o)).toBe(true);
    expect(matchesBooking(arjun, "mobile", "11111", o)).toBe(false);
  });
  it("mobile: a masked number matches only on its last 4", () => {
    expect(matchesBooking(leena, "mobile", "9000004455", o)).toBe(true);
    expect(matchesBooking(leena, "mobile", "445", o)).toBe(true);
    expect(matchesBooking(leena, "mobile", "9000001234", o)).toBe(false);
  });
});
