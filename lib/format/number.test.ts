import { describe, expect, it } from "vitest";
import { formatCount, numberLocale } from "./number";

describe("number format (v6.1 §2.4)", () => {
  it("follows the country", () => {
    expect(formatCount(123456, numberLocale("IN"))).toBe("1,23,456");
    expect(formatCount(123456, numberLocale("GB"))).toBe("123,456");
    expect(formatCount(1234.6, numberLocale("in"))).toBe("1,235");
  });
  it("falls back when a locale is unknown", () => {
    expect(formatCount(1000, "zz-!!")).toBe("1,000");
  });
});
