import { describe, expect, it } from "vitest";
import { pageRule } from "./fit-page";

describe("pageRule", () => {
  it("is always two lengths, 80 mm wide (Chrome drops `80mm auto` and prints A4)", () => {
    expect(pageRule(400)).toMatch(/^@page \{ size: 80mm \d+mm; margin: 0; \}$/);
    expect(pageRule(400)).not.toContain("auto");
  });
  it("fits the height of the slip plus a little slack", () => {
    // 378 px = 100 mm at 96 dpi.
    expect(pageRule(378)).toBe("@page { size: 80mm 103mm; margin: 0; }");
  });
  it("never goes below 40 mm", () => {
    expect(pageRule(0)).toBe("@page { size: 80mm 40mm; margin: 0; }");
  });
});
