import { describe, expect, it } from "vitest";
import type { ErrorEvent } from "@sentry/nextjs";
import { DROPPED_CONNECTION, scrubEvent, scrubText } from "./sentry-options";

describe("scrubText (D-0153)", () => {
  it("masks email addresses and phone numbers", () => {
    expect(scrubText("send to arjun@example.com now")).toBe("send to [email] now");
    expect(scrubText("mobile +91 98765 43210 failed")).toBe("mobile [number] failed");
    expect(scrubText("call 9876543210")).toBe("call [number]");
  });
  it("keeps short numbers and ordinary text", () => {
    expect(scrubText("token A-12 at Desk 3, 2026")).toBe("token A-12 at Desk 3, 2026");
  });
});

describe("scrubEvent (D-0153)", () => {
  it("removes identity and request data and masks what is left", () => {
    const event = {
      type: undefined,
      user: { id: "u1", email: "leena@example.com" },
      message: "lookup 9876543210",
      request: { url: "https://x.test/visits?phone=9876543210", data: "{}", cookies: { a: "b" }, headers: { a: "b" }, query_string: "phone=1" },
      exception: { values: [{ type: "Error", value: "no visit for 98765 43210", stacktrace: { frames: [{ filename: "a.js", vars: { phone: "1" } }] } }] },
      breadcrumbs: [{ message: "sent to a@b.co", data: { mobile: "9876543210", count: 2 } }],
      extra: { name: "Arjun", note: "ok" },
      tags: { area: "desk" },
    } as unknown as ErrorEvent;
    const out = scrubEvent(event);
    expect(out.user).toBeUndefined();
    expect(out.message).toBe("lookup [number]");
    expect(out.request).toEqual({ url: "https://x.test/visits" });
    expect(out.exception?.values?.[0]?.value).toBe("no visit for [number]");
    expect(out.exception?.values?.[0]?.stacktrace?.frames?.[0]?.vars).toBeUndefined();
    expect(out.breadcrumbs?.[0]).toMatchObject({ message: "sent to [email]", data: { mobile: "[filtered]", count: 2 } });
    expect(out.extra).toEqual({ name: "[filtered]", note: "ok" });
    expect(out.tags).toEqual({ area: "desk" });
  });
});

describe("dropped connections (D-0267)", () => {
  it("are left out, and nothing else is", () => {
    for (const m of ["Load failed", "Load failed (www.qudesk.in)", "TypeError: Load failed (www.qudesk.in)", "Failed to fetch", "NetworkError when attempting to fetch resource."])
      expect(DROPPED_CONNECTION.test(m), m).toBe(true);
    for (const m of ["Loading chunk 12 failed", "Failed to fetch dynamically imported module: /a.js", "Image load failed", "Load failed because x is undefined", "fetch failed"])
      expect(DROPPED_CONNECTION.test(m), m).toBe(false);
  });
});
