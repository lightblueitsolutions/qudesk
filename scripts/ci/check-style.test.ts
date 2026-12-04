import { describe, expect, it } from "vitest";
import { scanLine } from "./check-style";

describe("style guard", () => {
  it("flags raw colours and pixel values", () => {
    expect(scanLine(`<div className="bg-[#fff]" />`)).toBe("raw hex colour");
    expect(scanLine(`<p className="text-[13px]">`)).toBe("arbitrary px value");
    expect(scanLine(`style={{ color: "rgb(1, 2, 3)" }}`)).toBe("raw rgb/hsl colour");
  });
  it("allows token references", () => {
    expect(scanLine(`<div className="w-[var(--sb-width)] text-ink" />`)).toBeNull();
    expect(scanLine(`<a href="#main">`)).toBeNull();
  });
});
