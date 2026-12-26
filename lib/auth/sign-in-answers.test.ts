/** The sign-in page says the same for a name somebody has and a name nobody has (D-0283). Supabase and the cookies are stood in for. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  denied: [] as string[],
  jar: new Map<string, string>(),
  calls: [] as { name: string; args: Record<string, unknown> }[],
  auth: [] as { name: string; args: Record<string, unknown> }[],
  later: [] as (() => unknown)[],
  authError: null as { code: string } | null,
  locked: false,
  codes: 0,
  tries: 0,
  session: null as { access_token: string; refresh_token: string } | null,
  usedUp: false,
  ended: 0,
}));
const KNOWN = { user_id: "0b3c1e0e-1d2f-4a51-9a52-6c7f8e9d0a1b", email: "asha.a.rather.long.name.indeed@front-office.example.test" };

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (fn: () => unknown) => void world.later.push(fn) }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (k: string) => (world.jar.has(k) ? { value: world.jar.get(k) } : undefined),
    set: (k: string, v: string) => void world.jar.set(k, v),
    delete: (k: string) => void world.jar.delete(k),
    getAll: () => [],
  }),
  headers: async () => new Headers({ "x-forwarded-for": "198.51.100.7" }),
}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("@/lib/supabase/server", () => {
  // A client that signed somebody in speaks as that person, and the sign-in functions answer only the website.
  const client = () => { let person = false; return ({
    auth: {
      signInWithPassword: async (args: Record<string, unknown>) => { world.auth.push({ name: "password", args }); return { data: { session: null }, error: world.authError ?? { code: "invalid_credentials" } }; },
      signInWithOtp: async (args: Record<string, unknown>) => { world.auth.push({ name: "send", args }); return { error: null }; },
      verifyOtp: async (args: Record<string, unknown>) => { world.auth.push({ name: "verify", args }); person = !!world.session; return { data: { session: world.session }, error: world.session ? null : { code: "otp_expired" } }; },
      signOut: async () => { world.ended++; return {}; },
    },
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      if (person && name.startsWith("auth_")) { world.denied.push(name); return { data: null, error: { code: "42501" } }; }
      world.calls.push({ name, args });
      const known = args.p_identifier === "asha";
      const data = name === "auth_login_lookup" ? (world.locked ? { ok: false, reason: "locked" } : known ? { ok: true, ...KNOWN, two_factor: null, try: 7 } : { ok: false, reason: "unknown", try: 8 })
        : name === "auth_otp_request" ? (++world.codes > 3 ? { ok: false, reason: "too_many_codes" } : { ok: true, request: "5a5a5a5a-1111-4222-8333-444444444444", ...(known ? KNOWN : {}) })
        : name === "auth_otp_can_try" ? world.tries < 3
        : name === "auth_otp_result" ? (world.usedUp ? { ok: false } : world.session ? { ok: true } : { ok: false, tries_left: 3 - ++world.tries })
        : null;
      return { data, error: null };
    },
  }); };
  return { serverRpcSecret: () => "s".repeat(64), supabaseAnon: client, supabaseServer: async () => client() };
});

import { requestCode, signInWithPassword, verifyCode } from "@/lib/auth/actions";

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const called = (name: string) => world.calls.filter((c) => c.name === name).map((c) => c.args);
const reset = () => { world.jar.clear(); Object.assign(world, { calls: [], auth: [], later: [], authError: null, locked: false, codes: 0, tries: 0, session: null, usedUp: false, ended: 0 }); };
afterEach(() => expect(world.denied.splice(0), "sign-in functions called as the person").toEqual([]));
beforeEach(() => { vi.useRealTimers(); reset(); });

/** Runs the same steps for both names and gives what the browser gets for each. */
async function both<T>(steps: (name: string) => Promise<T>): Promise<[T, T]> {
  const known = await steps("asha");
  reset();
  return [known, await steps("nobody")];
}

describe("an emailed code", () => {
  const steps = async (identifier: string) => {
    const out: unknown[] = [];
    for (let i = 0; i < 4; i++) {
      out.push(await requestCode({ step: "request_code" }, form({ identifier })));
      out.push(world.jar.get("qd_pending")?.length);
    }
    for (let i = 0; i < 4; i++) out.push(await verifyCode({ step: "code" }, form({ code: "123456" })));
    return { out, auth: world.auth.map((a) => a.name), calls: world.calls.map((c) => c.name) };
  };

  it("is asked for and tried with the same words, the same cookie size and the same calls", async () => {
    const [known, unknown] = await both(steps);
    expect(unknown).toEqual(known);
    expect(JSON.stringify(known.out)).not.toMatch(/example|•/); // no part of the address either
  }, 20_000); // eight answers of a second each

  it("that is wrong is not refused sooner for a name nobody has", async () => {
    for (const identifier of ["asha", "nobody"]) {
      reset();
      await requestCode({ step: "request_code" }, form({ identifier }));
      const from = Date.now();
      await verifyCode({ step: "code" }, form({ code: "123456" }));
      expect([identifier, Date.now() - from >= 950]).toEqual([identifier, true]);
    }
  });

  it("that is right but came after the last try lets nobody in", async () => {
    await requestCode({ step: "request_code" }, form({ identifier: "asha" }));
    Object.assign(world, { session: { access_token: "a", refresh_token: "r" }, usedUp: true });
    expect(await verifyCode({ step: "code" }, form({ code: "123456" }))).toEqual({ step: "request_code", error: expect.stringContaining("expired") });
    expect(called("auth_session_complete")).toEqual([]);
    expect(world.ended).toBe(1);
  });

  it("is sent after the answer, so the time says nothing; only to an account that exists", async () => {
    await requestCode({ step: "request_code" }, form({ identifier: "asha" }));
    expect(world.auth).toEqual([]);
    for (const f of world.later) await f();
    expect(world.auth).toEqual([{ name: "send", args: { email: KNOWN.email, options: { shouldCreateUser: false } } }]);
    reset();
    await requestCode({ step: "request_code" }, form({ identifier: "nobody" }));
    for (const f of world.later) await f();
    expect(world.auth).toEqual([]);
  });

  it("the cookie of the waiting step cannot be read", async () => {
    await requestCode({ step: "request_code" }, form({ identifier: "asha" }));
    const cookie = world.jar.get("qd_pending")!;
    for (const part of cookie.split(".")) expect(Buffer.from(part, "base64url").toString("latin1")).not.toMatch(/asha|uid|sign_in/);
  });
});

describe("a wrong password", () => {
  const steps = async (identifier: string) => {
    const from = Date.now();
    const answer = await signInWithPassword({ step: "password" }, form({ identifier, password: "wrong" }));
    return { answer, slow: Date.now() - from >= 950, auth: world.auth.map((a) => a.name) };
  };

  it("gets the same answer, not sooner for a name nobody has", async () => {
    const [known, unknown] = await both(steps);
    expect(unknown).toEqual(known);
    expect(known).toEqual({ answer: { step: "password", error: "Sign-in details incorrect." }, slow: true, auth: ["password"] });
  });

  it("is counted by the name typed, before it is judged", async () => {
    await signInWithPassword({ step: "password" }, form({ identifier: "98123 00001", password: "wrong" }));
    expect(called("auth_login_lookup")).toEqual([expect.objectContaining({ p_identifier: "98123 00001", p_ip: "198.51.100.7", p_try: true })]);
    reset();
    await signInWithPassword({ step: "password" }, form({ identifier: "asha", password: "wrong" }));
    expect(called("auth_login_result")).toEqual([expect.objectContaining({ p_success: false, p_try: 7 })]);
  });

  it("does not count when Supabase could not judge it, and says so", async () => {
    world.authError = { code: "unexpected_failure" };
    const [known, unknown] = await both(async (identifier) => {
      world.authError = { code: "unexpected_failure" };
      const r = await signInWithPassword({ step: "password" }, form({ identifier, password: "Right-1" }));
      return { r, taken: called("auth_try_done").map((a) => a.p_right), judged: called("auth_login_result") };
    });
    expect(unknown).toEqual(known);
    expect(known).toEqual({ r: { step: "password", error: expect.stringContaining("could not check") }, taken: [null], judged: [] });
  });
});
