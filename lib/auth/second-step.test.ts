/** The second step when something goes wrong on the way (D-0257): Supabase and the cookies are stood in for. */
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  denied: [] as string[],
  jar: new Map<string, string>(),
  state: {} as Record<string, unknown>,
  mail: null as { code: string; message: string } | null,
  otpOk: true,
  mails: 0,
  canTry: true,
  backup: "",
  recorded: true,
  steps: [] as unknown[],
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
  const session = { access_token: "a.b.c", refresh_token: "r" };
  // A client that signed somebody in speaks as that person, and the sign-in functions answer only the website.
  const client = () => { let person = false; return ({
    auth: {
      signInWithPassword: async () => { person = true; return { data: { session }, error: null }; },
      signInWithOtp: async () => { if (!world.mail) world.mails++; return { error: world.mail }; },
      verifyOtp: async () => ({ data: { session: null }, error: { code: "otp_expired" } }),
      setSession: async () => { person = true; return { data: { session }, error: null }; },
      signOut: async () => ({}),
    },
    rpc: async (name: string, args: Record<string, unknown>) => person && name.startsWith("auth_") ? (world.denied.push(name), { data: null, error: { code: "42501" } }) : (name === "auth_session_complete" && world.steps.push(args.p_second_step), {
      data: name === "auth_login_lookup" ? { ok: true, user_id: "u1", email: "owner@example.com", two_factor: world.state }
        : name === "auth_two_factor_state" ? world.state
        : name === "auth_otp_request" ? { ok: world.otpOk }
        : name === "auth_session_complete" ? world.recorded
        : name === "auth_otp_can_try" ? world.canTry
        : name === "auth_otp_result" ? { tries_left: 0 }
        : name === "auth_backup_code_use" ? args.p_code_hash === createHash("sha256").update(world.backup).digest("hex")
        : null,
      error: null,
    }),
  }); };
  return { serverRpcSecret: () => "s".repeat(64), supabaseAnon: client, supabaseServer: async () => client() };
});

import { emailInstead, resendSecondCode, signInWithPassword, verifyApp, verifyCode } from "@/lib/auth/actions";

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const password = () => signInWithPassword({ step: "password" }, form({ identifier: "owner", password: "right" }));
const backup = () => verifyApp({ step: "app" }, form({ kind: "backup", code: world.backup }));

afterEach(() => expect(world.denied.splice(0), "sign-in functions called as the person").toEqual([]));
beforeEach(() => {
  world.jar.clear();
  Object.assign(world, { mail: null, mails: 0, otpOk: true, canTry: true, backup: "abcde12345", recorded: true, steps: [] });
  world.state = { mode: "mandatory", applies: true, methods: ["email", "app"], remember_days: 0, has_app: false, backup_codes: true, backup_codes_left: 5, first_code: false };
});

describe("an emailed code that does not go out", () => {
  it("is said, and a backup code opens the account", async () => {
    world.mail = { code: "unexpected_failure", message: "hook failed" };
    const r = await password();
    expect(r).toMatchObject({ step: "code", canBackup: true });
    expect(r.info).toBeUndefined();
    expect(r.error).toContain("could not be emailed");
    await expect(backup()).rejects.toThrow("redirect /");
    expect(world.steps).toEqual(["backup"]); // the session is told how its second step was passed (D-0287)
  });

  it("where two-factor does not apply the session is told that there was no second step", async () => {
    world.state.applies = false;
    await expect(password()).rejects.toThrow("redirect /");
    expect(world.steps).toEqual(["none"]);
  });

  it("without backup codes leads back to the password with the reason", async () => {
    world.state.backup_codes_left = 0;
    world.mail = { code: "over_email_send_rate_limit", message: "email rate limit exceeded" };
    expect(await password()).toEqual({ step: "password", error: expect.stringContaining("could not be emailed") });
  });

  it("asked for from the app step keeps the app step working", async () => {
    world.state.has_app = true;
    expect(await password()).toMatchObject({ step: "app", canEmail: true });
    world.mail = { code: "unexpected_failure", message: "hook failed" };
    expect(await emailInstead()).toMatchObject({ step: "app", canBackup: true, error: expect.stringContaining("could not be emailed") });
    await expect(backup()).rejects.toThrow("redirect /");
  });
});

it("a code sent a moment ago still counts", async () => {
  world.mail = { code: "over_email_send_rate_limit", message: "For security purposes, you can only request this after 40 seconds." };
  expect((await password()).info).toContain("less than a minute ago");
});

it("a second code stays the second step", async () => {
  await password();
  expect(await resendSecondCode()).toMatchObject({ step: "code", canBackup: true, info: expect.stringContaining("new") });
  expect(world.mails).toBe(2);
  await expect(backup()).rejects.toThrow("redirect /");
});

it("an expired or worn-out code leads back to the password, not to an emailed code alone", async () => {
  await password();
  expect(await verifyCode({ step: "code" }, form({ code: "123456" }))).toMatchObject({ step: "password", error: expect.stringContaining("expired") });
  world.canTry = false;
  expect(await verifyCode({ step: "code" }, form({ code: "123456" }))).toMatchObject({ step: "password" });
});

it("an app code is never taken in place of the emailed code", async () => {
  await password();
  expect(await verifyApp({ step: "app" }, form({ kind: "app", code: "123456" }))).toMatchObject({ step: "password" });
});
