import { describe, expect, it } from "vitest";
import { isRefusedLocationWord, LOCATION_WORD_PRESETS, presetOf } from "./location-words";

describe("location word (v6.1 §3.2)", () => {
  it("offers the standard's presets", () => {
    expect(LOCATION_WORD_PRESETS.map((p) => p.word)).toEqual(["Location", "Store", "Outlet", "Branch", "Site", "Office", "Unit"]);
  });
  it("refuses Brand in any case", () => {
    for (const w of ["Brand", "brands", " BRAND "]) expect(isRefusedLocationWord(w)).toBe(true);
    for (const w of ["Branch", "Brandon", "Centre"]) expect(isRefusedLocationWord(w)).toBe(false);
  });
  it("finds the preset of a saved pair", () => {
    expect(presetOf("Branch", "Branches")).toBe("Branch");
    expect(presetOf("Centre", "Centres")).toBe("custom");
  });
});
