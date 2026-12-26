/** The door while the sign-in service is silent, with the real sign-in library and a token that must be renewed (D-0288). */
import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IDLE_COOKIE } from "@/lib/auth/cookies";
import { checkSession } from "@/lib/auth/session-proxy";
import { sign } from "@/lib/auth/signed";
import { fetchThatGivesUp, fetchWithLimit } from "@/lib/server/trouble";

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
  ])("%s: the clear page comes within seconds, and a public page still opens", async (_, answer) => {
    const calls = vi.fn(answer);
    vi.stubGlobal("fetch", calls);
    const { res, took } = await open("/today");
    expect(res.status).toBe(503);
    expect(took).toBeLessThan(3_000);
    expect(calls).toHaveBeenCalledTimes(2);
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

  it("ends everywhere else too, and the caller's own stop still works", async () => {
    vi.stubGlobal("fetch", silent);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => { expect(ms).toBe(15_000); const c = new AbortController(); setTimeout(() => c.abort(new Error("too long")), 20); return c.signal; });
    await expect(fetchWithLimit("http://db.test/a")).rejects.toThrow("too long");
    const mine = new AbortController();
    setTimeout(() => mine.abort(new Error("mine")), 1);
    await expect(fetchWithLimit("http://db.test/a", { signal: mine.signal })).rejects.toThrow("mine");
  });
});
