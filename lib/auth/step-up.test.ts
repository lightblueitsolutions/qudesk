/**
 * A fresh code of a signed-in person: only the one asked for here counts, and not after the last
 * try (D-0283). The real Supabase library runs against a stand-in server that, like the real one,
 * looks at whose token comes with each call: the code functions answer the website, not a person.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ code: "123456", taken: true, cookie: {} as object, calls: [] as { name: string; as: string; args: Record<string, unknown> }[] }));
const ME = { id: "u1", email: "u1@office.example.test" };
const KEY = "website-key";
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "x" }), getAll: () => [], set: () => {}, delete: () => {} }), headers: async () => new Headers(),
}));
vi.mock("@/lib/auth/signed", () => ({ readPayload: async () => world.cookie, signPayload: async (p: object) => { world.cookie = p; return "x"; } }));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: ME } }) } }) }));
import { sendStepUpCode, verifyStepUp } from "@/lib/auth/step-up";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
async function server(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const path = new URL(String(input)).pathname;
  const name = path.split("/").pop()!;
  const as = (new Headers(init?.headers).get("authorization") ?? `Bearer ${KEY}`) === `Bearer ${KEY}` ? "website" : "person";
  const args = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
  world.calls.push({ name, as, args });
  if (path.startsWith("/auth/")) {
    if (name !== "verify") return json({});
    if (args.token !== world.code) return json({ code: "otp_expired", msg: "Token has expired or is invalid" }, 403);
    return json({ access_token: "a.b.c", refresh_token: "r", token_type: "bearer", expires_in: 3600, user: ME });
  }
  if (name === "auth_otp_request") return json({ ok: true, user_id: ME.id, request: "r1" });
  if (as === "person") return json({ code: "42501", message: `permission denied for function ${name}` }, 403);
  return json(name === "auth_otp_can_try" ? true : { ok: args.p_success === true && world.taken });
}
const called = (name: string) => world.calls.filter((c) => c.name === name);

beforeEach(async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://db.test"); vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", KEY); vi.stubEnv("SERVER_RPC_SECRET", "s".repeat(64));
  vi.stubGlobal("fetch", server);
  Object.assign(world, { taken: true, calls: [] });
  expect(await sendStepUpCode()).toMatchObject({ ok: true });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("the fresh code", () => {
  it("is accepted when it is right, and the session it opened is ended", async () => {
    expect(await verifyStepUp("123456")).toEqual({ ok: true });
    expect(called("auth_otp_result")).toMatchObject([{ as: "website", args: { p_success: true, p_user_id: ME.id } }]);
    expect(called("logout")).toMatchObject([{ as: "person" }]);
  });

  it("is refused when it is wrong, and the try is counted", async () => {
    expect(await verifyStepUp("000000")).toEqual({ ok: false, error: expect.stringContaining("not right") });
    expect(called("auth_otp_result")).toMatchObject([{ as: "website", args: { p_success: false } }]);
  });

  it("does not count when the database refuses it, and its session is ended all the same", async () => {
    world.taken = false;
    expect(await verifyStepUp("123456")).toEqual({ ok: false, error: expect.stringContaining("Ask for a new one") });
    expect(called("logout")).toHaveLength(1);
  });

  it("belongs to its own request, never to one asked for on the sign-in page", async () => {
    await verifyStepUp("123456");
    expect(world.calls.filter((c) => /^auth_otp_(can_try|result)$/.test(c.name)).map((c) => [c.name, c.args.p_request])).toEqual([["auth_otp_can_try", "r1"], ["auth_otp_result", "r1"]]);
  });

  it("asked for on the mobile confirms a mobile and nothing else, and the other way round (D-0444)", async () => {
    await sendStepUpCode("mobile");
    expect(await verifyStepUp("123456")).toMatchObject({ ok: false });
    expect(called("verify"), "not even tried").toEqual([]);
    expect(await verifyStepUp("123456", "mobile")).toEqual({ ok: true });
    await sendStepUpCode();
    expect(await verifyStepUp("123456", "mobile")).toMatchObject({ ok: false });
  });
});
