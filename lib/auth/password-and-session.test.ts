/** The end of a sign-in and a password change (D-0280, D-0282), with Supabase and the cookies stood in for. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  calls: [] as { name: string; args: Record<string, unknown> }[],
  recorded: true as boolean | null,
  needs: "current" as string | null,
  password: "Right-1",
  locked: false,
  signedOut: 0,
  saved: null as string | null,
  authError: null as { code: string } | null,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (k: string) => (world.jar.has(k) ? { value: world.jar.get(k) } : undefined),
    set: (k: string, v: string) => void world.jar.set(k, v),
    delete: (k: string) => void world.jar.delete(k),
    getAll: () => [],
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("@/lib/supabase/server", () => {
  const token = `h.${Buffer.from(JSON.stringify({ session_id: "0b3c1e0e-1d2f-4a51-9a52-6c7f8e9d0a1b" })).toString("base64url")}.s`;
  const client = () => ({
    auth: {
      signInWithPassword: async ({ password }: { password: string }) => {
        const error = world.authError ?? (password === world.password ? null : { code: "invalid_credentials" });
        return { data: { session: error ? null : { access_token: token, refresh_token: "r" } }, error };
      },
      getUser: async () => ({ data: { user: { id: "u1", email: "asha@example.test" } } }),
      updateUser: async ({ password }: { password: string }) => { world.saved = password; return { error: null }; },
      signOut: async () => { world.signedOut++; return {}; },
    },
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      world.calls.push({ name, args });
      const data = name === "auth_login_lookup" ? (world.locked ? { ok: false, reason: "locked" } : { ok: true, user_id: "u1", email: "asha@example.test", two_factor: null })
        : name === "auth_session_complete" ? world.recorded
        : name === "password_change_needs" ? world.needs
        : null;
      return { data, error: null };
    },
  });
  return { serverRpcSecret: () => "s".repeat(64), supabaseAnon: client, supabaseServer: async () => client() };
});

import { setPassword, signInWithPassword } from "@/lib/auth/actions";

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const called = (name: string) => world.calls.filter((c) => c.name === name).map((c) => c.args);

beforeEach(() => {
  world.jar.clear();
  Object.assign(world, { calls: [], recorded: true, needs: "current", locked: false, signedOut: 0, saved: null, authError: null });
});

describe("the end of a sign-in", () => {
  const signIn = () => signInWithPassword({ step: "password" }, form({ identifier: "asha", password: "Right-1" }));

  it("records the session with how it was done, and only then lets the person in", async () => {
    await expect(signIn()).rejects.toThrow("redirect /");
    expect(called("auth_session_complete")[0]).toMatchObject({ p_session: "0b3c1e0e-1d2f-4a51-9a52-6c7f8e9d0a1b", p_user: "u1", p_method: "password" });
    expect(world.jar.has("qd_seen")).toBe(true);
  });

  it("that could not be recorded signs nobody in and says so", async () => {
    for (const answer of [false, null]) {
      world.recorded = answer;
      expect(await signIn()).toEqual({ step: "password", error: expect.stringContaining("could not finish") });
      expect(world.jar.has("qd_seen")).toBe(false);
    }
    expect(world.signedOut).toBe(2);
    expect(called("auth_record_sign_in")).toEqual([]);
  });
});

describe("a password change", () => {
  const change = (o: Record<string, string>) => setPassword({}, form({ password: "Fresh-22", confirm: "Fresh-22", ...o }));

  it("asks for the current password and changes nothing without it", async () => {
    expect((await change({})).currentError).toContain("current password");
    expect((await change({ current: "wrong" })).currentError).toContain("not your current password");
    expect(world.saved).toBeNull();
    expect(called("password_change_start")).toEqual([]);
    expect(called("auth_login_result")).toEqual([expect.objectContaining({ p_user_id: "u1", p_success: false })]); // counts towards the lock
  });

  it("does not try the password while the account is locked, or when Supabase does not answer", async () => {
    world.locked = true;
    expect((await change({ current: "Right-1" })).currentError).toContain("Too many attempts");
    Object.assign(world, { locked: false, authError: { code: "unexpected_failure" } });
    expect((await change({ current: "Right-1" })).currentError).toContain("could not be checked");
    expect(called("auth_login_result")).toEqual([]);
    expect(world.saved).toBeNull();
  });

  it("with the current password right is opened by the server, saved and finished", async () => {
    await expect(change({ current: "Right-1" })).rejects.toThrow("redirect /");
    expect(world.saved).toBe("Fresh-22");
    expect(called("password_change_start")).toEqual([{ p_secret: "s".repeat(64), p_current_ok: true }]);
    expect(called("password_changed")).toEqual([{ p_secret: "s".repeat(64) }]);
  });

  it("does not ask when the database says the person has just proved who they are", async () => {
    world.needs = "nothing";
    await expect(change({})).rejects.toThrow("redirect /");
    expect(called("password_change_start")[0]).toMatchObject({ p_current_ok: false });
  });

  it("sends an old sign-in back to sign in again", async () => {
    for (const needs of ["sign_in", null]) {
      world.needs = needs;
      await expect(change({ current: "Right-1" })).rejects.toThrow("redirect /set-password");
    }
    expect(world.saved).toBeNull();
  });
});
