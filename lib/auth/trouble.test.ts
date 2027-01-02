/** What people see while QuDesk's database cannot be reached (D-0288). The database is stood in for. */
import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  /** What the session check gets back: an answer, or nothing at all. */
  answers: [] as (string | Error | number)[],
  asked: 0,
  claims: { data: { claims: { sub: "u1", session_id: "s1" } }, error: null } as { data: unknown; error: unknown },
  shell: { data: null, error: null } as { data: unknown; error: unknown; status?: number },
  signedOut: 0,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => undefined }) }));
vi.mock("@/lib/supabase/env", () => ({ hasSupabase: () => true }));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: async () => ({ rpc: async () => world.shell }) }));
vi.mock("react", async (original) => ({ ...(await original<object>()), cache: (f: unknown) => f }));
vi.mock("@supabase/ssr", () => ({ createServerClient: (_u: string, _k: string, o: { cookies: { setAll: (l: unknown[]) => void } }) => ({ auth: {
  getClaims: async () => { o.cookies.setAll([{ name: "sb-token", value: "renewed", options: { path: "/" } }]); return world.claims; },
  signOut: async () => { world.signedOut++; return {}; },
} }) }));

import { AuthRetryableFetchError } from "@supabase/auth-js";
import { getShellContext, loadShell } from "@/lib/context/shell";
import { IDLE_COOKIE } from "@/lib/auth/cookies";
import { forget, rememberOk, SESSION_CACHE_MS } from "@/lib/auth/session-check";
import { checkSession } from "@/lib/auth/session-proxy";
import { sign } from "@/lib/auth/signed";
import { UNREACHABLE } from "@/lib/server/trouble";
import { rpc } from "@/lib/server/rpc";

const SECRET = "s".repeat(64);
const go = async (path: string, init: { method?: string; headers?: Record<string, string> } = {}) => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://db.test"); vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "k"); vi.stubEnv("SERVER_RPC_SECRET", SECRET);
  vi.stubGlobal("fetch", async () => {
    const a = world.answers[Math.min(world.asked++, world.answers.length - 1)];
    if (a instanceof Error) throw a;
    return typeof a === "number" ? new Response("{}", { status: a }) : new Response(JSON.stringify(a), { status: 200 });
  });
  const req = new NextRequest(`http://localhost${path}`, init);
  req.cookies.set(IDLE_COOKIE, await sign(String(Math.floor(Date.now() / 1000)), SECRET));
  const res = await checkSession(req, NextResponse.next());
  vi.unstubAllGlobals(); vi.unstubAllEnvs();
  return res;
};
const opened = (r: NextResponse) => r.headers.get("x-middleware-next") === "1";

beforeEach(() => {
  world.answers = [new Error("connection refused")];
  world.asked = 0;
  world.claims = { data: { claims: { sub: "u1", session_id: "s1" } }, error: null };
  world.signedOut = 0;
  forget("s1");
});

describe("the door while the database does not answer", () => {
  it("shows a clear page that tries again by itself, keeps the person signed in, and opens nothing", async () => {
    for (const answer of [new Error("connection refused"), 500, 503, "something odd"]) {
      world.answers = [answer];
      const r = await go("/today");
      expect(r.status).toBe(503);
      expect(r.headers.get("location")).toBeNull();
      expect(r.headers.get("retry-after")).toBe("10");
      expect(r.headers.get("cache-control")).toBe("no-store");
      expect(r.headers.get("content-type")).toContain("text/html");
      const page = await r.text();
      expect(page).toContain("QuDesk cannot be reached right now");
      expect(page).toContain('http-equiv="refresh" content="10"');
      expect(r.cookies.get("sb-token")?.value).toBe("renewed");
      expect(world.signedOut).toBe(0);
    }
  });

  it("asks once more before it gives up, so one lost call disturbs nobody", async () => {
    world.answers = [new Error("reset"), "ok"];
    expect(opened(await go("/today"))).toBe(true);
    expect(world.asked).toBe(2);
    world.answers = [new Error("reset"), "revoked"]; world.asked = 0;
    expect((await go("/today")).headers.get("location")).toBe("http://localhost/sign-in");
  });

  it("lets a device read on for a minute after its last good check, and no longer", async () => {
    rememberOk("s1", Date.now() - SESSION_CACHE_MS + 5_000);
    expect(opened(await go("/today"))).toBe(true);
    expect(opened(await go("/today", { headers: { rsc: "1" } }))).toBe(true);
    rememberOk("s1", Date.now() - SESSION_CACHE_MS - 1);
    expect((await go("/today")).status).toBe(503);
    expect((await go("/today", { headers: { rsc: "1" } })).status).toBe(503);
  });

  it("a device signed out a moment ago is not let in by an older good check", async () => {
    rememberOk("s1", Date.now());
    world.answers = ["revoked"];
    expect((await go("/today")).headers.get("location")).toBe("http://localhost/sign-in");
    world.answers = [new Error("down")];
    expect((await go("/today")).status).toBe(503);
  });

  it("a button press gets its answer in place: the database itself refuses what it does not know", async () => {
    expect(opened(await go("/w/1", { method: "POST", headers: { "next-action": "abc" } }))).toBe(true);
    rememberOk("s1", Date.now());
    expect((await go("/api/privacy/export", { method: "POST" })).status).toBe(503);
  });

  it("public pages still open", async () => {
    for (const path of ["/b/demo/abcde", "/tv", "/api/version"]) expect(opened(await go(path))).toBe(true);
  });

  it("a sign-in service that does not answer is not a sign-out", async () => {
    world.claims = { data: null, error: new AuthRetryableFetchError("fetch failed", 0) };
    expect((await go("/today")).status).toBe(503);
    expect(opened(await go("/sign-in"))).toBe(true);
    world.claims = { data: null, error: null };
    expect((await go("/today")).headers.get("location")).toBe("http://localhost/sign-in");
  });
});

describe("the page behind the door", () => {
  const down = [
    { data: null, error: { message: "TypeError: fetch failed", code: "" }, status: 0 },
    { data: null, error: { message: "could not connect", code: "PGRST001" }, status: 503 },
    { data: null, error: { message: "canceling statement due to statement timeout", code: "57014" }, status: 500 },
    { data: null, error: { message: "too many clients", code: "53300" }, status: 500 },
  ];

  it("never takes trouble for a sign-out, which would send people round in circles", async () => {
    for (const s of down) {
      world.shell = s;
      expect(await loadShell()).toEqual({ kind: "unavailable" });
      await expect(getShellContext()).rejects.toMatchObject({ digest: UNREACHABLE });
    }
  });

  it("still sees a real sign-out", async () => {
    world.shell = { data: null, error: null, status: 200 };
    expect(await loadShell()).toEqual({ kind: "signed_out" });
    for (const code of ["PGRST301", "PGRST303", "42501"]) {
      world.shell = { data: null, error: { message: "no", code }, status: 401 };
      expect(await loadShell()).toEqual({ kind: "signed_out" });
    }
  });

  it("an action says that QuDesk cannot be reached, not that something is wrong with the input", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const s of down) {
      world.shell = s;
      expect(await rpc("call_next")).toEqual({ ok: false, code: "unreachable" });
    }
    world.shell = { data: null, error: { message: "QD:not_found", code: "P0001" }, status: 400 };
    expect(await rpc("call_next")).toEqual({ ok: false, code: "not_found" });
    world.shell = { data: null, error: { message: "division by zero", code: "22012" }, status: 400 };
    expect(await rpc("call_next")).toEqual({ ok: false, code: "unexpected" });
  });
});
