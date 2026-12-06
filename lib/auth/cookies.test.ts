import { describe, expect, it } from "vitest";
import { isPublicPath } from "./cookies";

describe("isPublicPath", () => {
  it("lets a TV (no session) reach its page and its API", () => {
    expect(isPublicPath("/tv")).toBe(true);
    expect(isPublicPath("/api/tv")).toBe(true);
  });
  it("keeps every other API behind sign-in", () => {
    expect(isPublicPath("/api/reports/export")).toBe(false);
    expect(isPublicPath("/api/privacy/export")).toBe(false);
    expect(isPublicPath("/api/tvx")).toBe(false);
  });
});
