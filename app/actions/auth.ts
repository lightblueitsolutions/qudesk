"use server";

import { createHash, randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { DEVICE_COOKIE, IDLE_COOKIE, IDLE_LIMIT_SECONDS, PENDING_COOKIE, PENDING_TTL_SECONDS, secureCookie } from "@/lib/auth/cookies";
import { readPayload, sign, signPayload } from "@/lib/auth/signed";
import { PASSWORD_RULE_TEXT, PasswordRule } from "@/lib/validation/password";
import { hashPassword } from "@/lib/auth/hash-password";
import { serverRpcSecret, supabaseAnon, supabaseServer } from "@/lib/supabase/server";

/**
 * Sign-in (07 §3.2; decision-log D-0019, D-0020).
 *
 * Password: resolve username, email or mobile number (D-0154) → check lockout → sign in. A right password
 * is enough on its own (D-0173) unless the organisation turned on two-factor sign-in (D-0174): then, on
 * a device the account has not trusted, the password is checked without a session and a code is emailed.
 * Every refusal shows the same message.
 * Code: Supabase Auth emails and checks the code; QuDesk limits requests and wrong tries.
 */

export interface SignInState {
  step: "password" | "code" | "request_code";
  error?: string;
  info?: string;
  email?: string;
}

const WRONG = "Sign-in details incorrect.";
const LOCKED = "Too many attempts. Try again in 15 minutes.";
const CODE_WRONG = "That code is not right. Check the email and try again.";
const CODE_EXPIRED = "That code has expired or was tried too many times. Ask for a new code.";
const CODE_SENT = "If the account exists, a 6-digit code is on its way. It works for 10 minutes.";

interface Pending { uid: string; email: string; purpose: "second_factor" | "sign_in" }

async function clientIp(): Promise<string> {
  const h = await headers();
  return (h.get("x-forwarded-for") ?? h.get("x-real-ip") ?? "").split(",")[0]!.trim().slice(0, 64);
}

const maskEmail = (e: string) => e.replace(/^(.)[^@]*(@.*)$/, "$1•••$2");

/** Keeps the sign-in for the user's own history on their profile (v4.1 §10.3). Never fails the sign-in. */
async function recordSignIn(userId: string, method: "password" | "code", ip: string) {
  const ua = ((await headers()).get("user-agent") ?? "").slice(0, 300);
  await supabaseAnon().rpc("auth_record_sign_in", { p_secret: serverRpcSecret(), p_user_id: userId, p_method: method, p_ip: ip, p_user_agent: ua }).then(() => null, () => null);
}

async function startSession() {
  const jar = await cookies();
  jar.set(IDLE_COOKIE, await sign(String(Math.floor(Date.now() / 1000)), serverRpcSecret()), secureCookie(IDLE_LIMIT_SECONDS));
}

async function sendCode(email: string, uid: string, purpose: Pending["purpose"]) {
  const supabase = supabaseAnon();
  await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
  (await cookies()).set(PENDING_COOKIE, await signPayload({ uid, email, purpose }, PENDING_TTL_SECONDS, serverRpcSecret()), secureCookie(PENDING_TTL_SECONDS));
}

/**
 * A mobile number typed in the sign-in field becomes the username it belongs to (D-0154);
 * anything else comes back unchanged. Runs only on the server; the browser never learns
 * whether a number is registered.
 */
async function resolveIdentifier(identifier: string): Promise<string> {
  if (!/^[+\d][\d\s().-]{6,24}$/.test(identifier)) return identifier;
  const { data } = await supabaseAnon().rpc("auth_resolve_identifier", { p_secret: serverRpcSecret(), p_identifier: identifier });
  return typeof data === "string" && data ? data : identifier;
}

const PasswordForm = z.object({
  identifier: z.string().trim().min(3).max(254),
  password: z.string().min(1).max(128),
});

export async function signInWithPassword(_: SignInState, form: FormData): Promise<SignInState> {
  const parsed = PasswordForm.safeParse({ identifier: form.get("identifier"), password: form.get("password") });
  if (!parsed.success) return { step: "password", error: WRONG };
  const { password } = parsed.data;
  const identifier = await resolveIdentifier(parsed.data.identifier);
  const ip = await clientIp();
  const secret = serverRpcSecret();
  const anon = supabaseAnon();

  const { data: found } = await anon.rpc("auth_login_lookup", { p_secret: secret, p_identifier: identifier, p_ip: ip });
  const lookup = (found ?? {}) as { ok?: boolean; reason?: string; user_id?: string; email?: string; mfa_required?: boolean };
  if (lookup.reason === "locked" || lookup.reason === "rate_limited") return { step: "password", error: LOCKED };
  if (!lookup.ok || !lookup.email || !lookup.user_id) {
    // Same message and similar work whether or not the account exists.
    await anon.auth.signInWithPassword({ email: "nobody@invalid.example", password }).catch(() => null);
    return { step: "password", error: WRONG };
  }

  // A right password signs in on its own (D-0173) unless the organisation turned on two-factor
  // sign-in (D-0174): then a device the account has not trusted yet also needs an emailed code.
  const jar = await cookies();
  const device = jar.get(DEVICE_COOKIE)?.value;
  let needsCode = false;
  if (lookup.mfa_required) {
    const { data: trusted } = await anon.rpc("auth_device_trusted", { p_secret: secret, p_user_id: lookup.user_id, p_device: device ?? null });
    needsCode = !trusted;
  }

  if (needsCode) {
    // Check the password without giving the browser a session, then ask for a code.
    const probe = supabaseAnon();
    const { error } = await probe.auth.signInWithPassword({ email: lookup.email, password });
    await anon.rpc("auth_login_result", { p_secret: secret, p_user_id: lookup.user_id, p_success: !error, p_ip: ip });
    if (error) return { step: "password", error: WRONG };
    await probe.auth.signOut({ scope: "local" });
    const { data: req } = await anon.rpc("auth_otp_request", { p_secret: secret, p_identifier: lookup.email, p_purpose: "second_factor", p_ip: ip });
    if (!(req as { ok?: boolean })?.ok) return { step: "password", error: LOCKED };
    await sendCode(lookup.email, lookup.user_id, "second_factor");
    return { step: "code", email: maskEmail(lookup.email), info: "We emailed a 6-digit code to confirm it is you." };
  }

  const supabase = await supabaseServer();
  const { error } = await supabase.auth.signInWithPassword({ email: lookup.email, password });
  await anon.rpc("auth_login_result", { p_secret: secret, p_user_id: lookup.user_id, p_success: !error, p_ip: ip });
  if (error) return { step: "password", error: WRONG };
  await recordSignIn(lookup.user_id, "password", ip);
  await startSession();
  redirect("/");
}

export async function requestCode(_: SignInState, form: FormData): Promise<SignInState> {
  const identifier = z.string().trim().min(3).max(254).safeParse(form.get("identifier"));
  if (!identifier.success) return { step: "request_code", error: "Enter your username, email or mobile number." };
  const secret = serverRpcSecret();
  const anon = supabaseAnon();
  const { data } = await anon.rpc("auth_otp_request", { p_secret: secret, p_identifier: await resolveIdentifier(identifier.data), p_purpose: "sign_in", p_ip: await clientIp() });
  const r = (data ?? {}) as { ok?: boolean; reason?: string; user_id?: string; email?: string };
  if (r.reason === "too_many_codes" || r.reason === "locked" || r.reason === "rate_limited") {
    return { step: "request_code", error: "Too many codes asked for. Wait 5 minutes and try again." };
  }
  if (r.ok && r.email && r.user_id) {
    await sendCode(r.email, r.user_id, "sign_in");
    return { step: "code", email: maskEmail(r.email), info: CODE_SENT };
  }
  return { step: "code", info: CODE_SENT };
}

export async function verifyCode(_: SignInState, form: FormData): Promise<SignInState> {
  const code = z.string().trim().regex(/^[0-9]{6}$/).safeParse(form.get("code"));
  const secret = serverRpcSecret();
  const jar = await cookies();
  const pending = await readPayload<Pending>(jar.get(PENDING_COOKIE)?.value, secret);
  if (!pending) return { step: "request_code", error: CODE_EXPIRED };
  if (!code.success) return { step: "code", error: CODE_WRONG };
  const anon = supabaseAnon();
  const ip = await clientIp();
  const { data: canTry } = await anon.rpc("auth_otp_can_try", { p_secret: secret, p_user_id: pending.uid });
  if (!canTry) return { step: "request_code", error: CODE_EXPIRED };

  const supabase = await supabaseServer();
  const { error } = await supabase.auth.verifyOtp({ email: pending.email, token: code.data, type: "email" });
  const { data: res } = await anon.rpc("auth_otp_result", { p_secret: secret, p_user_id: pending.uid, p_success: !error, p_ip: ip });
  if (error) {
    const left = (res as { tries_left?: number })?.tries_left ?? 0;
    return left > 0 ? { step: "code", error: CODE_WRONG } : { step: "request_code", error: CODE_EXPIRED };
  }

  jar.delete(PENDING_COOKIE);
  const device = jar.get(DEVICE_COOKIE)?.value ?? randomBytes(32).toString("base64url");
  await anon.rpc("auth_trust_device", { p_secret: secret, p_user_id: pending.uid, p_device: device });
  jar.set(DEVICE_COOKIE, device, secureCookie(30 * 24 * 60 * 60));
  await recordSignIn(pending.uid, pending.purpose === "second_factor" ? "password" : "code", ip);
  await startSession();
  redirect("/");
}

export interface PasswordState { error?: string }

/** Sets a new password (first sign-in, forced reset, or by choice). */
export async function setPassword(_: PasswordState, form: FormData): Promise<PasswordState> {
  const pw = PasswordRule.safeParse(form.get("password"));
  if (!pw.success) return { error: PASSWORD_RULE_TEXT };
  if (form.get("password") !== form.get("confirm")) return { error: "The two entries do not match." };
  const supabase = await supabaseServer();
  const { error } = await supabase.auth.updateUser({ password: pw.data });
  if (error) return { error: "The new password could not be saved. Try a different one." };
  await supabase.rpc("password_changed");
  redirect("/");
}

/**
 * Sets the first password from an invite link (v4.1 §5.2, D-0149). The link's hash is looked up;
 * the password is hashed here and only the hash goes to the database. Then the person signs in.
 */
export async function acceptInvite(_: PasswordState, form: FormData): Promise<PasswordState> {
  const token = String(form.get("token") ?? "");
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return { error: "This link no longer works. Ask for a new one." };
  const pw = PasswordRule.safeParse(form.get("password"));
  if (!pw.success) return { error: PASSWORD_RULE_TEXT };
  if (form.get("password") !== form.get("confirm")) return { error: "The two entries do not match." };
  const { data } = await supabaseAnon().rpc("auth_invite_accept", {
    p_secret: serverRpcSecret(), p_token_hash: createHash("sha256").update(token).digest("hex"), p_password_hash: await hashPassword(pw.data),
  });
  const r = (data ?? {}) as { ok?: boolean };
  if (!r.ok) return { error: "This link no longer works. Ask for a new one." };
  redirect("/sign-in");
}

/** Sign out (07 §3.4): a POST server action, no confirmation, session ended on the server. */
export async function signOutAction(): Promise<void> {
  const jar = await cookies();
  try {
    const supabase = await supabaseServer();
    await supabase.rpc("auth_signed_out");
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // Without Supabase configured (local preview) there is no session to end.
  }
  for (const c of jar.getAll()) if (c.name.startsWith("sb-")) jar.delete(c.name);
  jar.delete(IDLE_COOKIE);
  redirect("/sign-in");
}
