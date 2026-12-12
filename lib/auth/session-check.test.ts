import { describe, expect, it } from "vitest";
import { cachedOk, forget, ipFromHeaders, mayUseCache, placeFromHeaders, rememberOk, SESSION_CACHE_MS } from "./session-check";

describe("proxy session answer", () => {
  it("reuses an answer only for in-app page reads", () => {
    expect(mayUseCache("GET", new Headers({ rsc: "1" }))).toBe(true);
    expect(mayUseCache("GET", new Headers())).toBe(false); // full page load
    expect(mayUseCache("POST", new Headers({ rsc: "1" }))).toBe(false); // writes always ask
  });
  it("keeps an ok answer for at most 60 seconds", () => {
    rememberOk("a", 1000);
    expect(cachedOk("a", 1000 + SESSION_CACHE_MS)).toBe(true);
    expect(cachedOk("a", 1001 + SESSION_CACHE_MS)).toBe(false);
    rememberOk("b", 0);
    forget("b");
    expect(cachedOk("b", 1)).toBe(false);
  });
  it("reads the place and IP from the host headers", () => {
    const h = new Headers({ "x-vercel-ip-city": "Kochi", "x-vercel-ip-country-region": "KL", "x-vercel-ip-country": "IN", "x-forwarded-for": "1.2.3.4, 5.6.7.8" });
    expect(placeFromHeaders(h)).toBe("Kochi, KL, IN");
    expect(ipFromHeaders(h)).toBe("1.2.3.4");
    expect(placeFromHeaders(new Headers())).toBeNull();
    expect(placeFromHeaders(new Headers({ "x-vercel-ip-city": "S%C3%A3o%20Paulo" }))).toBe("São Paulo");
  });
});
