import { describe, expect, it } from "vitest";
import { toSessionViews } from "./view";

describe("session rows", () => {
  it("formats a row in the viewer's zone and names the device", () => {
    const [v] = toSessionViews([{
      id: "s1", user_id: "u1", user_name: "Arjun", username: "arjun",
      user_agent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
      ip: "10.0.0.1", place: null, signed_in_at: "2026-12-12T03:30:00Z", last_active_at: "2026-12-12T04:00:00Z", current: true,
    }], "Asia/Kolkata");
    expect(v).toMatchObject({ device: "Chrome on Windows", place: "Unknown", userName: "Arjun", current: true });
    expect(v!.signedIn).toMatch(/9:00/);
  });
  it("handles no rows", () => expect(toSessionViews(null, "UTC")).toEqual([]));
});
