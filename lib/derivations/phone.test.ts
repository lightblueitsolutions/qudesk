import { describe, expect, it } from "vitest";
import { isCompleteNational, nationalDigits, toE164 } from "./phone";

describe("desk mobile numbers", () => {
  it("keeps only the national digits", () => {
    expect(nationalDigits("98765 43210", "+91")).toBe("9876543210");
    expect(nationalDigits("+91 98765 43210", "+91")).toBe("9876543210");
    expect(nationalDigits("919876543210", "+91")).toBe("9876543210");
    expect(nationalDigits("0091 9876543210", "+91")).toBe("9876543210");
    expect(nationalDigits("09876543210", "+91")).toBe("9876543210");
    expect(nationalDigits("98765432109999", "+91")).toBe("9876543210");
  });
  it("does not strip a number that only starts like the code", () => {
    expect(nationalDigits("9198765432", "+91")).toBe("9198765432");
  });
  it("knows when a number is complete", () => {
    expect(isCompleteNational("987654321", "+91")).toBe(false);
    expect(isCompleteNational("9876543210", "+91")).toBe(true);
    expect(isCompleteNational("50123456", "+974")).toBe(true);
    expect(isCompleteNational("1234567", "+999")).toBe(true);
  });
  it("builds E.164 only for complete numbers", () => {
    expect(toE164("9876543210", "+91")).toBe("+919876543210");
    expect(toE164("98765", "+91")).toBeNull();
  });
});
