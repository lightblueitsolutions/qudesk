/** The door while the sign-in service is silent, with the real sign-in library and a token that must be renewed (D-0288). */
import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDLE_COOKIE } from "@/lib/auth/cookies";
import { checkSession } from "@/lib/auth/session-proxy";
import { sign } from "@/lib/auth/signed";
import { failWith } from "@/lib/server/fail";
import { fetchThatGivesUp, fetchWithLimit } from "@/lib/server/trouble";
import { supabaseAnon, supabaseServer } from "@/lib/supabase/server";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => undefined }) }));

const SECRET = "s".repeat(64);
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const old = Math.floor(Date.now() / 1000) - 60;
const session = {
  access_token: `${b64({ alg: "ES256", typ: "JWT", kid: "k" })}.${b64({ sub: "u1", session_id: "s1", exp: old, iat: old - 3600 })}.${b64("x")}`,
  refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: old, user: { id: "u1" },
};

async function open(path: string) {
  const req = new NextRequest(`http://localhost${path}`);
  req.cookies.set("sb-db-auth-token", `base64-${b64(session)}`);
  req.cookies.set(IDLE_COOKIE, await sign(String(Math.floor(Date.now() / 1000)), SECRET));
  const since = Date.now();
  const res = await checkSession(req, NextResponse.next());
  return { res, took: Date.now() - since };
}

/** Accepts the call and never answers, until the caller hangs up. */
const silent = (_: unknown, init?: RequestInit) => new Promise<Response>((_ok, no) => { init?.signal?.addEventListener("abort", () => no(init.signal!.reason)); });

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://db.test"); vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "k"); vi.stubEnv("SERVER_RPC_SECRET", SECRET);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("a sign-in service that fails", () => {
  it.each([
    ["refuses the connection", async () => { throw new TypeError("fetch failed"); }],
    ["answers with an error", async () => new Response("{}", { status: 503 })],
    ["has had too many calls from this website", async () => new Response(`{"code":"over_request_rate_limit"}`, { status: 429, headers: { "content-type": "application/json" } })],
  ])("%s: the clear page comes within seconds, and a public page still opens", async (_, answer) => {
    const calls = vi.fn(answer);
    vi.stubGlobal("fetch", calls);
    const { res, took } = await open("/today");
    expect(res.status).toBe(503);
    expect(took).toBeLessThan(3_000);
    expect(calls).toHaveBeenCalledTimes(2);
    expect(res.headers.get("set-cookie") ?? "").not.toMatch(/sb-db-auth-token=;/); // still signed in
    expect((await open("/sign-in")).res.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("a call nobody answers", () => {
  it("ends at the door after two short waits, and then no more calls are made", async () => {
    const calls = vi.fn(silent);
    vi.stubGlobal("fetch", calls);
    const door = fetchThatGivesUp(30);
    await expect(door.fetch("http://db.test/a")).rejects.toThrow();
    await expect(door.fetch("http://db.test/a")).rejects.toThrow();
    expect(await door.lost).toBeNull();
    await expect(door.fetch("http://db.test/a")).rejects.toThrow("fetch failed");
    expect(calls).toHaveBeenCalledTimes(2);
  });

  it("ends at the door also when the answer starts and never finishes", async () => {
    vi.stubGlobal("fetch", async () => new Response(new ReadableStream({ start() { /* no byte ever comes */ } }), { status: 200, headers: { "content-type": "application/json" } }));
    const door = fetchThatGivesUp(30, 60);
    const res = await door.fetch("http://db.test/a");
    expect(await Promise.race([res.json(), door.lost])).toBeNull();
    await expect(door.fetch("http://db.test/a")).rejects.toThrow("fetch failed");
  });

  it("is made once by the real database library, for reading as well", async () => {
    vi.spyOn(AbortSignal, "timeout").mockImplementation(() => { const c = new AbortController(); setTimeout(() => c.abort(new DOMException("too long", "TimeoutError")), 5); return c.signal; });
    const calls = vi.fn(silent);
    vi.stubGlobal("fetch", calls);
    const { error } = await supabaseAnon().from("users").select("id");
    expect(error).not.toBeNull();
    expect(calls).toHaveBeenCalledTimes(1);
    calls.mockClear();
    await (await supabaseServer()).from("users").select("id");
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it("the message about it does not ask the database for the organisation's words", async () => {
    const calls = vi.fn(silent);
    vi.stubGlobal("fetch", calls);
    expect(await failWith("unreachable")).toMatchObject({ ok: false, code: "unreachable" });
    expect(calls).not.toHaveBeenCalled();
  });

  it("ends everywhere else too, and the caller's own stop still works", async () => {
    vi.stubGlobal("fetch", silent);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => { expect(ms).toBe(10_000); const c = new AbortController(); setTimeout(() => c.abort(new Error("too long")), 20); return c.signal; });
    await expect(fetchWithLimit("http://db.test/a")).rejects.toThrow("too long");
    const mine = new AbortController();
    setTimeout(() => mine.abort(new Error("mine")), 1);
    await expect(fetchWithLimit("http://db.test/a", { signal: mine.signal })).rejects.toThrow("mine");
  });
});
