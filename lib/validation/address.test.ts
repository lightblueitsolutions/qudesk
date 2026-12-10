import { describe, expect, it } from "vitest";
import { parseAddress } from "./address";

const form = (o: Record<string, string>) => (k: string) => (o[k] ?? "").trim();
const base = { address_line1: "12 Main Road", city: "Kochi", region: "IN-KL", postal_code: "682001", address_country: "IN" };

describe("parseAddress (v4.1 §12.5)", () => {
  it("accepts a complete Indian address", () => {
    expect(parseAddress(form(base), true)).toEqual({ ok: true, value: { ...base, address_line2: "", address_line3: "" } });
  });
  it("needs line 1, city, state and PIN where the country uses them", () => {
    for (const k of ["address_line1", "city", "region", "postal_code"]) {
      expect(parseAddress(form({ ...base, [k]: "" }), true)).toEqual({ ok: false, code: "address_required" });
    }
  });
  it("refuses a state from another country and a bad PIN", () => {
    expect(parseAddress(form({ ...base, region: "AE-DU" }), true)).toEqual({ ok: false, code: "invalid_region" });
    expect(parseAddress(form({ ...base, postal_code: "01234" }), true)).toEqual({ ok: false, code: "invalid_postal_code" });
  });
  it("takes free-text state and no postal code where the country has none", () => {
    expect(parseAddress(form({ address_line1: "Tower 2", city: "Doha", region: "", postal_code: "", address_country: "QA" }), true).ok).toBe(true);
  });
  it("refuses an unknown country", () => {
    expect(parseAddress(form({ ...base, address_country: "ZZ" }), true)).toEqual({ ok: false, code: "invalid_country" });
  });
});
