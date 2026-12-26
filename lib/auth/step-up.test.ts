/** A fresh code of a signed-in person: a right one after the last try is not taken (D-0283). */
import { describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ result: { ok: true } as { ok: boolean }, ended: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "x" }), set: () => {}, delete: () => {} }), headers: async () => new Headers() }));
vi.mock("@/lib/auth/signed", () => ({ readPayload: async () => ({ uid: "u1", email: "u1@office.example.test" }), signPayload: async () => "x" }));
vi.mock("@/lib/supabase/server", () => ({
  serverRpcSecret: () => "s",
  supabaseServer: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u1", email: "u1@office.example.test" } } }) } }),
  supabaseAnon: () => ({
    auth: { verifyOtp: async () => ({ data: {}, error: null }), signOut: async () => { world.ended++; return {}; } },
    rpc: async (name: string) => ({ data: name === "auth_otp_can_try" ? true : world.result, error: null }),
  }),
}));
import { verifyStepUp } from "@/lib/auth/step-up";

describe("the fresh code", () => {
  it("counts only when the database takes it, and its session is ended either way", async () => {
    expect(await verifyStepUp("123456")).toEqual({ ok: true });
    world.result = { ok: false };
    expect(await verifyStepUp("123456")).toEqual({ ok: false, error: expect.stringContaining("Ask for a new one") });
    expect(world.ended).toBe(2);
  });
});
