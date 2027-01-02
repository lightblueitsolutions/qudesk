/** The second step inside an open session, and what the proxy does meanwhile (D-0287). The database is stood in for. */
import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  calls: [] as [string, Record<string, unknown>][],
  mailCode: "123456",
  answer: "ok",
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => undefined, delete: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("@/lib/server/fail", () => ({ failWith: async (code: string) => ({ ok: false, code, error: code }) }));
vi.mock("@/lib/auth/step-up", () => ({
  sendStepUpCode: async () => ({ ok: true, email: "o•••@example.com" }),
  verifyStepUp: async (c: string) => (c === world.mailCode ? { ok: true } : { ok: false, error: "not right" }),
}));
vi.mock("@/lib/supabase/server", () => ({
  serverRpcSecret: () => "s".repeat(64),
  supabaseServer: async () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: "u1", session_id: "s1", email: "one@example.com" } } }) } }),
  supabaseAnon: () => ({ rpc: async (name: string, args: Record<string, unknown>) => {
    world.calls.push([name, args]);
    return { error: null, data: name === "auth_two_factor_state" ? world.state : name === "auth_second_step_done" ? true : name === "auth_backup_code_use" ? false : null };
  } }),
}));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: "u1", session_id: "s1" } } }), signOut: async () => ({}) } }) }));

import { passSecondStepAction, secondStepOffer } from "@/lib/auth/second-step-actions";
import { checkSession } from "@/lib/auth/session-proxy";
import { IDLE_COOKIE } from "@/lib/auth/cookies";
import { sign } from "@/lib/auth/signed";

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const done = () => world.calls.filter(([n]) => n === "auth_second_step_done").map(([, a]) => a);

beforeEach(() => {
  world.calls = [];
  world.answer = "ok";
  world.state = { mode: "mandatory", methods: ["email", "app"], has_app: false, backup_codes: false, backup_codes_left: 0, set_up: false, mail_reaches: true };
});

describe("the second step inside a session", () => {
  it("offers only what can prove who the person is; a first app is set up here only when nothing else can", async () => {
    expect(await secondStepOffer()).toEqual({ app: false, email: true, backup: false, enrol: false, setUp: false, passwordFirst: false });
    world.state.methods = ["app"];
    expect(await secondStepOffer()).toMatchObject({ email: false, enrol: true });
    world.state.has_app = true;
    expect(await secondStepOffer()).toMatchObject({ app: true, enrol: false });
  });

  it("after a sign-in with an emailed code the mailbox is no second step, nor is a first app", async () => {
    world.state.mailbox_only = true;
    expect(await secondStepOffer()).toMatchObject({ email: false, enrol: false, passwordFirst: true });
    for (const kind of ["email", "enrol"]) expect(await passSecondStepAction({}, form({ kind, code: "123456" }))).toMatchObject({ ok: false });
    expect(done()).toEqual([]);
    world.state.has_app = true;
    expect(await secondStepOffer()).toMatchObject({ app: true, email: false, passwordFirst: false });
  });

  it("a right emailed code is noted on this session, for this person; a wrong one is not", async () => {
    expect(await passSecondStepAction({}, form({ kind: "email", code: "000000" }))).toMatchObject({ ok: false });
    expect(done()).toEqual([]);
    expect(await passSecondStepAction({}, form({ kind: "email", code: "123 456" }))).toMatchObject({ ok: true });
    expect(done()).toEqual([expect.objectContaining({ p_session: "s1", p_user: "u1", p_by: "email" })]);
  });

  it("a way that was not offered is refused, whatever the form says", async () => {
    for (const kind of ["app", "backup", "enrol", "remembered", ""]) expect(await passSecondStepAction({}, form({ kind, code: "123456" }))).toMatchObject({ ok: false });
    expect(done()).toEqual([]);
  });

  it("on its own page it goes on to the start page", async () => {
    await expect(passSecondStepAction({}, form({ kind: "email", code: "123456", then: "home" }))).rejects.toThrow("redirect /");
  });
});

describe("the proxy while the second step is missing", () => {
  const go = async (path: string, init: { method?: string } = {}) => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://db.test"); vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "k"); vi.stubEnv("SERVER_RPC_SECRET", "s".repeat(64));
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(world.answer), { status: 200 }));
    const req = new NextRequest(`http://localhost${path}`, init);
    req.cookies.set(IDLE_COOKIE, await sign(String(Math.floor(Date.now() / 1000)), "s".repeat(64)));
    const res = await checkSession(req, NextResponse.next());
    vi.unstubAllGlobals(); vi.unstubAllEnvs();
    return res.headers.get("location");
  };

  it("leads every page and every write to the two-factor page, and lets that page work", async () => {
    world.answer = "second_step";
    expect(await go("/today")).toBe("http://localhost/two-factor");
    expect(await go("/settings/users", { method: "POST" })).toBe("http://localhost/two-factor");
    expect(await go("/two-factor")).toBeNull();
    expect(await go("/two-factor", { method: "POST" })).toBeNull();
    world.answer = "ok";
    expect(await go("/today")).toBeNull();
  });
});
