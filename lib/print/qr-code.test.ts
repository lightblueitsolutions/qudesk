import { describe, expect, it, vi } from "vitest";
import { qrCodeOf } from "./qr-code";

vi.mock("server-only", () => ({}));

const S = "s".repeat(64);
const at = (x: string) => new Date(x);

describe("the code behind a printed QR (D-0383)", () => {
  it("is 32 bytes, the same all month and different per branch, month and secret", () => {
    const a = qrCodeOf("loc-1", S, at("2027-01-01T00:00:00Z"));
    expect(a.code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(qrCodeOf("loc-1", S, at("2027-01-31T23:59:59Z"))).toEqual(a);
    expect(new Set([a.code, qrCodeOf("loc-2", S, at("2027-01-01T00:00:00Z")).code, qrCodeOf("loc-1", S, at("2027-02-01T00:00:00Z")).code, qrCodeOf("loc-1", "t".repeat(64), at("2027-01-01T00:00:00Z")).code]).size).toBe(4);
  });
  it("a print of the last day of a month still opens for four weeks", () => {
    expect(qrCodeOf("loc-1", S, at("2026-12-31T23:00:00Z")).expiresAt).toBe("2027-02-01T00:00:00.000Z");
    expect(qrCodeOf("loc-1", S, at("2027-01-31T23:00:00Z")).expiresAt).toBe("2027-03-01T00:00:00.000Z");
  });
});
