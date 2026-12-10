import { describe, expect, it } from "vitest";
import { countries, countryForDial, dialFor, splitE164 } from "./countries";

describe("countries", () => {
  it("lists every country once with a valid dialling code", () => {
    const all = countries();
    expect(all.length).toBeGreaterThan(200);
    expect(new Set(all.map((c) => c.code)).size).toBe(all.length);
    for (const c of all) expect(c.dial).toMatch(/^\+[1-9][0-9]{0,3}$/);
  });
  it("splits a saved number by its code", () => {
    expect(splitE164("+919876543210")).toEqual({ dial: "+91", national: "9876543210" });
    expect(splitE164("+971501234567")).toEqual({ dial: "+971", national: "501234567" });
    expect(splitE164("+14165550100", "CA")).toEqual({ dial: "+1", national: "4165550100" });
    expect(splitE164("12345")).toBeNull();
  });
  it("maps codes and countries both ways", () => {
    expect(dialFor("IN")).toBe("+91");
    expect(countryForDial("+1", "CA")).toBe("CA");
    expect(countryForDial("+1")).toBe("US");
  });
});
