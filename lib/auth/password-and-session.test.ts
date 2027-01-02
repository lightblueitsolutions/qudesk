/** The end of a sign-in and a password change (D-0280, D-0282), with Supabase and the cookies stood in for. */
import { createHash } from "node:crypto";
import bcrypt from "bcryptjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  denied: [] as string[],
  jar: new Map<string, string>(),
  calls: [] as { name: string; args: Record<string, unknown> }[],
  recorded: true as boolean | null,
  needs: "current" as string | null,
  password: "Right-1",
  locked: false,
  signedOut: 0,
  refuses: false,
  saved: null as string | null,
  authError: null as { code: string } | null,
  codes: 0,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: () => undefined }));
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
  // A client that signed somebody in speaks as that person, and the sign-in functions answer only the website.
  const client = () => { let person = false; return ({
    auth: {
      signInWithPassword: async ({ password }: { password: string }) => {
        const error = world.authError ?? (password === world.password ? null : { code: "invalid_credentials" });
        person = !error;
        return { data: { session: error ? null : { access_token: token, refresh_token: "r" } }, error };
      },
      getUser: async () => ({ data: { user: { id: "u1", email: "asha@example.test" } } }),
      signOut: async () => { world.signedOut++; return {}; },
      signInWithOtp: async () => { world.codes++; return { error: null }; },
    },
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      if (person && name.startsWith("auth_")) { world.denied.push(name); return { data: null, error: { code: "42501" } }; }
      world.calls.push({ name, args });
      if (name === "password_save" && !world.refuses) world.saved = String(args.p_password_hash);
      const data = name === "auth_login_lookup" ? (world.locked ? { ok: false, reason: "locked" } : { ok: true, user_id: "u1", email: "asha@example.test", two_factor: null })
        : name === "auth_session_complete" ? world.recorded
        : name === "password_change_needs" ? world.needs
        : name === "auth_invite_accept" ? { ok: true }
        : name === "auth_otp_request" ? { ok: true, user_id: "u1", request: "r1" }
        : null;
      return { data, error: name === "password_save" && world.refuses ? { message: "QD:invalid_password" } : null };
    },
  }); };
  return { serverRpcSecret: () => "s".repeat(64), supabaseAnon: client, supabaseServer: async () => client() };
});

import { acceptInvite, setPassword, signInWithPassword } from "@/lib/auth/actions";
import { sendMobileCodeAction } from "@/lib/auth/code-mobile-actions";

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const called = (name: string) => world.calls.filter((c) => c.name === name).map((c) => c.args);

/** The public list of stolen passwords (D-0483): it holds one. */
const STOLEN = "Welcome-123";

afterEach(() => expect(world.denied.splice(0), "sign-in functions called as the person").toEqual([]));
beforeEach(() => {
  const print = createHash("sha1").update(STOLEN).digest("hex").toUpperCase();
  vi.stubGlobal("fetch", async (url: string) => new Response(url.endsWith(print.slice(0, 5)) ? `${print.slice(5)}:12` : ""));
  world.jar.clear();
  Object.assign(world, { calls: [], recorded: true, needs: "current", locked: false, password: "Right-1", signedOut: 0, refuses: false, saved: null, authError: null, codes: 0 });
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

describe("confirming the mobile for sign-in codes", () => {
  it("sends no code without the current password: an open screen is not enough", async () => {
    expect((await sendMobileCodeAction("")).error).toContain("current password");
    expect((await sendMobileCodeAction("wrong")).error).toContain("not your current password");
    expect(called("auth_login_result")).toEqual([expect.objectContaining({ p_success: false })]);
    expect([called("auth_otp_request"), world.codes]).toEqual([[], 0]);
    expect(await sendMobileCodeAction("Right-1")).toEqual({ sent: true });
    expect(called("auth_otp_request")).toEqual([expect.objectContaining({ p_purpose: "mobile", p_by: "mobile", p_password_ok: true })]);
  });
});

describe("a password change", () => {
  const change = (o: Record<string, string>) => setPassword({}, form({ password: "Fresh-22", confirm: "Fresh-22", ...o }));

  it("asks for the current password and changes nothing without it", async () => {
    expect((await change({ current: "" })).currentError).toContain("current password");
    expect((await change({ current: "wrong" })).currentError).toContain("not your current password");
    expect(world.saved).toBeNull();
    expect(called("password_save")).toEqual([]);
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

  it("with the current password right is scrambled here and saved in one step", async () => {
    await expect(change({ current: "Right-1" })).rejects.toThrow("redirect /");
    expect(called("password_save")).toEqual([{ p_secret: "s".repeat(64), p_password_hash: world.saved, p_current_ok: true }]);
    expect(await bcrypt.compare("Fresh-22", world.saved!)).toBe(true);
  });

  it("refuses one that is on the list of stolen passwords, also from an invite link", async () => {
    expect((await change({ current: "Right-1", password: STOLEN, confirm: STOLEN })).error).toContain("list of stolen passwords");
    expect(world.saved).toBeNull();
    const invite = (password: string) => acceptInvite({}, form({ token: "a".repeat(43), password, confirm: password }));
    expect((await invite(STOLEN)).error).toContain("list of stolen passwords");
    expect(called("auth_invite_accept")).toEqual([]);
    await expect(invite("Fresh-22")).rejects.toThrow("redirect /sign-in");
  });

  it("does not ask when the database says the person has just proved who they are", async () => {
    world.needs = "nothing";
    await expect(change({})).rejects.toThrow("redirect /");
    expect(called("password_save")[0]).toMatchObject({ p_current_ok: false });
  });

  it("wants a different password, also when the current one was not asked for", async () => {
    Object.assign(world, { needs: "nothing", password: "Same-same-1" });
    expect((await change({ password: "Same-same-1", confirm: "Same-same-1" })).error).toContain("different");
    expect(world.saved).toBeNull();
    expect(called("auth_login_result").filter((c) => c.p_success === false)).toEqual([]); // trying the new one is no wrong password
  });

  it("says so when it could not be saved", async () => {
    world.refuses = true;
    expect((await change({ current: "Right-1" })).error).toContain("could not be saved");
  });

  it("opens the page again when the form has no place for the current password that is now asked for", async () => {
    await expect(change({})).rejects.toThrow("redirect /set-password");
  });

  it("sends an old sign-in back to sign in again", async () => {
    for (const needs of ["sign_in", null]) {
      world.needs = needs;
      await expect(change({ current: "Right-1" })).rejects.toThrow("redirect /set-password");
    }
    expect(world.saved).toBeNull();
  });
});
