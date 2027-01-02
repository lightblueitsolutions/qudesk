import { describe, expect, it } from "vitest";
import { DEFAULTS, footLines, headLines, tokenFieldsOf, type HeadData } from "./token-fields";

const head: HeadData = {
  organisation_name: "Demo Customer Service Centre", organisation_logo: null, location_logo: null, location_name: "City Centre", local_name: "സിറ്റി സെന്റർ",
  address_line1: "12 Main Road", address_line2: null, city: "Kochi", region: "Kerala", postal_code: "682001", country: "IN", phone: "+914842000000",
};
const name = (c: string) => (c === "IN" ? "India" : c);

describe("tokenFieldsOf", () => {
  it("treats the default and junk as the defaults", () => {
    expect(tokenFieldsOf("all_fields_on")).toEqual(DEFAULTS);
    expect(tokenFieldsOf(null)).toEqual(DEFAULTS);
    expect(tokenFieldsOf([1])).toEqual(DEFAULTS);
  });
  it("keeps switches and caps the texts", () => {
    const f = tokenFieldsOf({ provider: false, head_organisation: true, footer: "x".repeat(400), header: 5, reference: true });
    expect(f.provider).toBe(false);
    expect(f.head_organisation).toBe(true);
    expect(f.counter).toBe(true);
    expect(f.footer).toHaveLength(300);
    expect(f.header).toBe("");
    expect("reference" in f).toBe(false);
  });
});

describe("footLines", () => {
  it("prints the own lines and then whom to ask for help, unless that is switched off", () => {
    const h = { ...head, support_name: "Help desk", support_phone: "+919847012345", support_email: null };
    const f = tokenFieldsOf({ foot_lines: ["Thank you", " ", "Open every day"] });
    expect(footLines(h, f, (p) => p.slice(1))).toEqual(["Thank you", "Open every day", "Help desk · 919847012345"]);
    expect(footLines(h, { ...f, foot_support: false }, String)).toEqual(["Thank you", "Open every day"]);
    expect(footLines(head, tokenFieldsOf(null), String)).toEqual([]);
  });
});

describe("headLines", () => {
  it("by default prints the names, the city and the phone, not the organisation", () => {
    expect(headLines(head, DEFAULTS, name).map((l) => l.text)).toEqual(["City Centre", "സിറ്റി സെന്റർ", "Kochi", "+914842000000"]);
  });
  it("prints only the local name, or the full address, as ticked", () => {
    const localOnly = tokenFieldsOf({ head_location_name: false, head_city: false, head_phone: false });
    expect(headLines(head, localOnly, name).map((l) => l.text)).toEqual(["സിറ്റി സെന്റർ"]);
    const all = tokenFieldsOf({ head_organisation: true, head_address_line1: true, head_address_line2: true, head_region: true, head_postal_code: true, head_country: true });
    expect(headLines(head, all, name).map((l) => l.text)).toEqual(
      ["Demo Customer Service Centre", "City Centre", "സിറ്റി സെന്റർ", "12 Main Road", "Kochi, Kerala 682001", "India", "+914842000000"]);
  });
  it("prints the third address line, the email and the organisation's own lines when chosen", () => {
    const f = tokenFieldsOf({ head_address_line3: true, head_email: true, head_lines: ["Reg. no. 12345", 7, "x".repeat(120), "c", "d", "e"], head_local_name: false, head_city: false, head_phone: false });
    expect(headLines({ ...head, address_line3: "Near the park", email: "desk@example.test" }, f, name).map((l) => l.text)).toEqual(["City Centre", "Near the park", "desk@example.test", "Reg. no. 12345", "x".repeat(100), "c", "d"]);
  });
  it("skips empty details", () => {
    expect(headLines({ ...head, local_name: null, city: null, phone: null }, DEFAULTS, name).map((l) => l.text)).toEqual(["City Centre"]);
  });
});
