import { describe, expect, it } from "vitest";
import { isPublicPath } from "./cookies";

describe("isPublicPath", () => {
  it("lets a TV (no session) reach its page and its API", () => {
    expect(isPublicPath("/tv")).toBe(true);
    expect(isPublicPath("/offline-desk")).toBe(true);
    expect(isPublicPath("/offline-desk/x")).toBe(false);
    expect(isPublicPath("/api/tv")).toBe(true);
  });
  it("keeps every other API behind sign-in", () => {
    expect(isPublicPath("/api/reports/export")).toBe(false);
    expect(isPublicPath("/api/privacy/export")).toBe(false);
    expect(isPublicPath("/api/tvx")).toBe(false);
    expect(isPublicPath("/api/replies/a.b")).toBe(true);
    expect(isPublicPath("/api/repliesx")).toBe(false);
  });
});

describe("AI connector paths (v6.1 §22)", () => {
  it("leaves the endpoint and its OAuth documents public, the connect page behind sign-in", async () => {
    const { connectNext } = await import("./cookies");
    expect(isPublicPath("/connect-ai")).toBe(true);
    expect(isPublicPath("/.well-known/oauth-protected-resource/connect-ai")).toBe(true);
    expect(isPublicPath("/connect-ai/allow")).toBe(false);
    expect(connectNext("/connect-ai/allow", "?authorization_id=abc_DEF-123")).toBe("/connect-ai/allow?authorization_id=abc_DEF-123");
    expect(connectNext("/connect-ai/allow", "?authorization_id=x&next=//evil")).toBeNull();
    expect(connectNext("/settings", "?authorization_id=abcdefgh")).toBeNull();
  });
});
