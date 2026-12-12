import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { seal, unseal } = await import("./seal");

describe("seal (D-0198)", () => {
  const key = "k".repeat(40);
  it("round-trips and never shows the plain text", () => {
    const s = seal("JBSWY3DPEHPK3PXP", key);
    expect(s).toMatch(/^v1\./);
    expect(s).not.toContain("JBSWY3DPEHPK3PXP");
    expect(unseal(s, key)).toBe("JBSWY3DPEHPK3PXP");
  });
  it("refuses a wrong key or a changed text", () => {
    const s = seal("secret", key);
    expect(unseal(s, "x".repeat(40))).toBeNull();
    expect(unseal(s.slice(0, -2) + "AA", key)).toBeNull();
  });
});
