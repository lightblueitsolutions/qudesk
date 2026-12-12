import { describe, expect, it } from "vitest";
import { cachedOk, forget, ipFromHeaders, mayUseCache, placeFromHeaders, rememberOk, SESSION_CACHE_MS, sessionIdOf } from "./session-check";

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

describe("sessionIdOf", () => {
  const tok = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
  it("reads the session_id claim", () => {
    expect(sessionIdOf(tok({ session_id: "0b3c1e0e-1d2f-4a51-9a52-6c7f8e9d0a1b" }))).toBe("0b3c1e0e-1d2f-4a51-9a52-6c7f8e9d0a1b");
  });
  it("answers null for a missing or odd claim", () => {
    expect(sessionIdOf(null)).toBeNull();
    expect(sessionIdOf("not-a-token")).toBeNull();
    expect(sessionIdOf(tok({ session_id: "x; drop" }))).toBeNull();
  });
});
