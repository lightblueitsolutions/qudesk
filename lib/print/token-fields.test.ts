import { describe, expect, it } from "vitest";
import { ALL_ON, tokenFieldsOf } from "./token-fields";

describe("tokenFieldsOf", () => {
  it("treats the default and junk as all lines on", () => {
    expect(tokenFieldsOf("all_fields_on")).toEqual(ALL_ON);
    expect(tokenFieldsOf(null)).toEqual(ALL_ON);
    expect(tokenFieldsOf([1])).toEqual(ALL_ON);
  });
  it("keeps switches and caps the texts", () => {
    const f = tokenFieldsOf({ provider: false, footer: "x".repeat(400), header: 5, reference: true });
    expect(f.provider).toBe(false);
    expect(f.counter).toBe(true);
    expect(f.footer).toHaveLength(300);
    expect(f.header).toBe("");
    expect("reference" in f).toBe(false);
  });
});
