/** A fresh code of a signed-in person: only the one asked for here counts, and not after the last try (D-0283). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ result: { ok: true } as { ok: boolean }, ended: 0, cookie: {} as object, calls: [] as [string, Record<string, unknown>][] }));
const ME = { id: "u1", email: "u1@office.example.test" };
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "x" }), set: () => {}, delete: () => {} }), headers: async () => new Headers() }));
vi.mock("@/lib/auth/signed", () => ({ readPayload: async () => world.cookie, signPayload: async (p: object) => { world.cookie = p; return "x"; } }));
vi.mock("@/lib/supabase/server", () => ({
  serverRpcSecret: () => "s",
  supabaseServer: async () => ({ auth: { getUser: async () => ({ data: { user: ME } }) } }),
  // As the real client: once it has checked a code it speaks as that person, and the sign-in functions are closed to them.
  supabaseAnon: () => { let person = false; return ({
    auth: { signInWithOtp: async () => ({}), verifyOtp: async () => { person = true; return { data: {}, error: null }; }, signOut: async () => { world.ended++; return {}; } },
    rpc: async (name: string, args: Record<string, unknown>) => {
      world.calls.push([name, args]);
      if (person) return { data: null, error: { message: `permission denied for function ${name}` } };
      return { data: name === "auth_otp_request" ? { ok: true, user_id: ME.id, request: "r1" } : name === "auth_otp_can_try" ? true : world.result, error: null };
    },
  }); },
}));
import { sendStepUpCode, verifyStepUp } from "@/lib/auth/step-up";

beforeEach(async () => { Object.assign(world, { result: { ok: true }, ended: 0, calls: [] }); await sendStepUpCode(); });

describe("the fresh code", () => {
  it("counts only when the database takes it, and its session is ended either way", async () => {
    expect(await verifyStepUp("123456")).toEqual({ ok: true });
    world.result = { ok: false };
    expect(await verifyStepUp("123456")).toEqual({ ok: false, error: expect.stringContaining("Ask for a new one") });
    expect(world.ended).toBe(2);
  });

  it("belongs to its own request, never to one asked for on the sign-in page", async () => {
    await verifyStepUp("123456");
    expect(world.calls.filter(([n]) => n !== "auth_otp_request").map(([n, a]) => [n, a.p_request])).toEqual([["auth_otp_can_try", "r1"], ["auth_otp_result", "r1"]]);
  });
});
