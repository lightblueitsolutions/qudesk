import { describe, expect, it } from "vitest";
import { expiryBounds, linkExpiry } from "./link-expiry";

describe("booking link expiry (D-0196)", () => {
  const now = Date.parse("2026-12-12T10:00:00Z");
  it("shows the last day the link works, in the location's zone", () => {
    // Closes at the start of 1 Jan 2027 in India = 31 Dec 18:30 UTC.
    expect(linkExpiry("2026-12-31T18:30:00Z", "Asia/Kolkata", now)).toEqual({ expired: false, expiresOn: "2026-12-31", shown: "31 Dec 2026" });
    expect(linkExpiry("2026-12-12T09:59:59Z", "Asia/Kolkata", now).expired).toBe(true);
  });
  it("allows tomorrow up to two years ahead", () => {
    expect(expiryBounds("Asia/Kolkata", now)).toEqual({ today: "2026-12-12", min: "2026-12-13", max: "2028-12-11", aYear: "2027-12-12" });
  });
});
