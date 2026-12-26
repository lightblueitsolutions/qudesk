import { beforeEach, describe, expect, it, vi } from "vitest";

/** D-0256: the public booking link books nobody until the robot check has its own two keys. */

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Map([["x-forwarded-for", "203.0.113.9"]]) }));
vi.mock("@/lib/jobs/auth", () => ({ kickOutbox: vi.fn() }));
const rpc = vi.fn(async () => ({ data: { ok: true, shifts: [], token: "t", persons: [] }, error: null }));
vi.mock("@/lib/supabase/server", () => ({ serverRpcSecret: () => "x", supabaseAnon: () => ({ rpc }) }));

import { linkConfirmAction, linkDayAction, linkRequestCodeAction, linkVerifyCodeAction } from "./actions";
import { robotCheck } from "./robot-check";

const REAL = { NEXT_PUBLIC_TURNSTILE_SITE_KEY: "0x4AAAAAAAsite", TURNSTILE_SECRET_KEY: "0x4AAAAAAAsecret" };
const TEST = { NEXT_PUBLIC_TURNSTILE_SITE_KEY: "1x00000000000000000000AA", TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA" };
const booking = {
  phone: "+919812345678", name: "Asha", shift_id: "7f1e0c1e-3f2c-4c1e-9d57-0a1b2c3d4e5f", consent: false, turnstile: "token",
};
const all = () => [
  linkDayAction("demo", "ABCD12", "2026-12-26"), linkRequestCodeAction("demo", "ABCD12", booking.phone, "token"),
  linkVerifyCodeAction("demo", "ABCD12", booking.phone, "123456"), linkConfirmAction("demo", "ABCD12", booking),
];
const answer = vi.fn(async () => Response.json({ success: true }));

beforeEach(() => {
  vi.unstubAllEnvs();
  for (const k of ["VERCEL_ENV", ...Object.keys(REAL)]) vi.stubEnv(k, "");
  vi.stubGlobal("fetch", answer);
  rpc.mockClear();
  answer.mockClear();
});

describe("robot check keys", () => {
  it("needs both keys", () => {
    expect(robotCheck({})).toBeNull();
    expect(robotCheck({ NEXT_PUBLIC_TURNSTILE_SITE_KEY: REAL.NEXT_PUBLIC_TURNSTILE_SITE_KEY })).toBeNull();
    expect(robotCheck({ TURNSTILE_SECRET_KEY: REAL.TURNSTILE_SECRET_KEY })).toBeNull();
    expect(robotCheck({ NEXT_PUBLIC_TURNSTILE_SITE_KEY: "  ", TURNSTILE_SECRET_KEY: "  " })).toBeNull();
    expect(robotCheck(REAL)).toEqual({ siteKey: REAL.NEXT_PUBLIC_TURNSTILE_SITE_KEY, secret: REAL.TURNSTILE_SECRET_KEY });
  });

  it("never takes Cloudflare's published test keys on Vercel", () => {
    expect(robotCheck(TEST)).not.toBeNull();
    for (const VERCEL_ENV of ["production", "preview"]) {
      expect(robotCheck({ ...TEST, VERCEL_ENV })).toBeNull();
      expect(robotCheck({ ...REAL, TURNSTILE_SECRET_KEY: TEST.TURNSTILE_SECRET_KEY, VERCEL_ENV })).toBeNull();
      expect(robotCheck({ ...REAL, NEXT_PUBLIC_TURNSTILE_SITE_KEY: "2x00000000000000000000AB", VERCEL_ENV })).toBeNull();
      expect(robotCheck({ ...REAL, VERCEL_ENV })).not.toBeNull();
    }
  });
});

describe("the public booking actions", () => {
  it("refuse every step without the keys, before the database is asked", async () => {
    for (const r of await Promise.all(all())) expect(r).toMatchObject({ ok: false, code: "link_no_robot_check" });
    expect(rpc).not.toHaveBeenCalled();
    expect(answer).not.toHaveBeenCalled();
  });

  it("work with the keys, and Confirm asks Cloudflare with the secret", async () => {
    for (const [k, v] of Object.entries(REAL)) vi.stubEnv(k, v);
    for (const r of await Promise.all(all())) expect(r.ok).toBe(true);
    expect(rpc).toHaveBeenCalledTimes(4);
    const body = (answer.mock.calls[0] as unknown as [string, { body: URLSearchParams }])[1].body;
    expect(body.get("secret")).toBe(REAL.TURNSTILE_SECRET_KEY);
  });

  it("send no paid code when Cloudflare says no, or when nothing was checked (D-0381)", async () => {
    for (const [k, v] of Object.entries(REAL)) vi.stubEnv(k, v);
    answer.mockResolvedValueOnce(Response.json({ success: false }));
    for (const robot of ["token", ""]) {
      expect(await linkRequestCodeAction("demo", "ABCD12", booking.phone, robot)).toMatchObject({ ok: false, code: "turnstile_failed" });
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuse the booking when Cloudflare says no", async () => {
    for (const [k, v] of Object.entries(REAL)) vi.stubEnv(k, v);
    answer.mockResolvedValueOnce(Response.json({ success: false }));
    expect(await linkConfirmAction("demo", "ABCD12", booking)).toMatchObject({ ok: false, code: "turnstile_failed" });
    expect(rpc).not.toHaveBeenCalled();
  });
});
