import { describe, expect, it, vi } from "vitest";
import { toAllowedPage } from "./allowed";

vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(to); } }));

describe("a page a person may not open", () => {
  it("leads to one they may, and never round in a circle", () => {
    const go = (at: boolean, isSuperAdmin: boolean) => { try { toAllowedPage({ currentLocation: at ? {} : null, user: { isSuperAdmin } } as never); } catch (e) { return (e as Error).message; } };
    expect(go(true, false)).toBe("/");
    expect(go(true, true)).toBe("/");
    // "/" opens Today for a Super Admin, which needs a location: that would come back here.
    expect(go(false, true)).toBe("/settings/locations");
    expect(go(false, false)).toBe("/profile");
  });
});
