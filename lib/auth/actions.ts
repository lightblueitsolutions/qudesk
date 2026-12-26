"use server";

import { createHash, randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { DEVICE_COOKIE, IDLE_COOKIE, IDLE_LIMIT_SECONDS, PENDING_COOKIE, PENDING_TTL_SECONDS, secureCookie } from "@/lib/auth/cookies";
import { sign } from "@/lib/auth/signed";
import { PASSWORD_RULE_TEXT, PasswordRule } from "@/lib/validation/password";
import { hashPassword } from "@/lib/auth/hash-password";
import { seal, unseal } from "@/lib/auth/seal";
import { groupKey, newTotpSecret, otpauthUri, verifyTotp } from "@/lib/auth/totp";
import { qrSvg } from "@/lib/print/qr";
import { serverRpcSecret, supabaseAnon, supabaseServer } from "@/lib/supabase/server";
import { placeFromHeaders, sessionIdOf } from "@/lib/auth/session-check";

/**
 * Sign-in (07 §3.2; decision-log D-0019, D-0020; two-factor v6.1 §5.7, D-0197..D-0200).
 *
 * Password: resolve username, email or mobile number (D-0154) → check lockout → check the
 * password. If two-factor applies to the user (their role Mandatory, or Optional and on for
 * them) and this computer is not remembered, a second step follows: the authenticator app,
 * or an emailed code, as the role allows. It always applies to a Super Admin (D-0257), who
 * can also use a backup code, and is sent to make those while none are left. A new
 * organisation's Super Admin also gets an emailed code at their first sign-in (decision 2).
 * Email code: Supabase Auth emails and checks the code. If two-factor applies, the second
 * step must be the authenticator app: never an email code twice. A user whose role allows
 * only email codes signs in with the password.
 * The first step says and does the same for a name somebody has and a name nobody has: the
 * same words, the same steps, the same cookie size and no quicker (D-0283).
 */

export interface SignInState {
  step: "password" | "code" | "request_code" | "app" | "enrol";
  error?: string;
  info?: string;
  email?: string;
  /** Second step offers: email a code instead of the app; use a backup code. */
  canEmail?: boolean;
  canBackup?: boolean;
  /** Authenticator set-up during sign-in (role allows only the app): QR image and typed key. */
  qr?: string;
  key?: string;
}

const WRONG = "Sign-in details incorrect.";
const LOCKED = "Too many attempts. Try again in 15 minutes.";
const CODE_WRONG = "That code is not right. Check the email and try again.";
const CODE_EXPIRED = "That code has expired or was tried too many times. Start again for a new one.";
const TOO_MANY_CODES = "Too many codes asked for. Wait 5 minutes and try again.";
const NOT_SENT = "The code could not be emailed. Try again in a minute.";
const SENT = "We emailed a 6-digit code to confirm it is you.";
const SENT_JUST_NOW = "We emailed you a code less than a minute ago. Use that one, or wait a minute for a new one.";
const CODE_SENT = "If the account exists, a 6-digit code is on its way. It works for 10 minutes.";
const APP_WRONG = "That code is not right. Check the time on your phone and try the newest code.";
const NOT_JUDGED = "QuDesk could not check your sign-in. Try again in a minute.";
const NOT_FINISHED = "QuDesk could not finish your sign-in. Try again in a minute.";
const APP_EXPIRED = "This sign-in has timed out. Start again.";
const USE_PASSWORD = "Your account needs your password and a second step. Sign in with your password. If you forgot it, ask your administrator or support to reset it.";

interface TwoFactor {
  mode: "off" | "optional" | "mandatory"; applies: boolean; methods: ("email" | "app")[]; remember_days: number;
  has_app: boolean; backup_codes: boolean; backup_codes_left: number; first_code: boolean;
}
interface Pending {
  /** Empty while a code is asked for under a name nobody has (D-0283). */
  uid: string; email: string;
  /** The code request this step belongs to. */
  request?: string;
  /** second_factor: email code after the password. sign_in: email code first. app / enrol: authenticator after a first step. */
  purpose: "second_factor" | "sign_in" | "app" | "enrol";
  first?: "password" | "code";
  remember?: number;
  canEmail?: boolean;
  canBackup?: boolean;
  /** Sealed session tokens from the first step, set as the session only after the second. */
  tokens?: string;
  /** Sealed authenticator secret being set up. */
  enrol?: string;
}

async function clientIp(): Promise<string> {
  const h = await headers();
  return (h.get("x-forwarded-for") ?? h.get("x-real-ip") ?? "").split(",")[0]!.trim().slice(0, 64);
}

const maskEmail = (e: string) => e.replace(/^(.)[^@]*(@.*)$/, "$1•••$2");

/**
 * Ends a sign-in: records the new session, without which the database refuses it everywhere
 * (D-0280), then keeps the sign-in for the user's own history on their profile (v4.1 §10.3).
 * False: the session could not be recorded, so it is ended and nobody is signed in.
 */
async function finishSignIn(userId: string, method: "password" | "code", ip: string, accessToken: string | null | undefined): Promise<boolean> {
  const h = await headers();
  const ua = (h.get("user-agent") ?? "").slice(0, 300);
  const anon = supabaseAnon();
  const { data: recorded } = await anon.rpc("auth_session_complete", { p_secret: serverRpcSecret(), p_session: sessionIdOf(accessToken), p_user: userId,
    p_user_agent: ua, p_ip: ip, p_place: placeFromHeaders(h), p_method: method });
  if (recorded !== true) {
    await (await supabaseServer()).auth.signOut({ scope: "local" }).catch(() => null);
    return false;
  }
  await anon.rpc("auth_record_sign_in", { p_secret: serverRpcSecret(), p_user_id: userId, p_method: method, p_ip: ip, p_user_agent: ua }).then(() => null, () => null);
  const jar = await cookies();
  jar.set(IDLE_COOKIE, await sign(String(Math.floor(Date.now() / 1000)), serverRpcSecret()), secureCookie(IDLE_LIMIT_SECONDS));
  return true;
}

/** Keeps the waiting step in a cookie the browser cannot read, padded so its size says nothing. */
async function setPending(p: Pending) {
  const text = JSON.stringify({ ...p, exp: Math.floor(Date.now() / 1000) + PENDING_TTL_SECONDS });
  const padded = text.padEnd(Math.ceil((text.length + 1) / 512) * 512);
  (await cookies()).set(PENDING_COOKIE, seal(padded, serverRpcSecret(), "waiting-step-v1"), secureCookie(PENDING_TTL_SECONDS));
}

async function readPending(): Promise<Pending | null> {
  const plain = unseal((await cookies()).get(PENDING_COOKIE)?.value ?? "", serverRpcSecret(), "waiting-step-v1");
  if (!plain) return null;
  const p = JSON.parse(plain) as Pending & { exp: number };
  return p.exp > Date.now() / 1000 ? p : null;
}

/** An address nobody has, for the calls that keep both cases alike. */
const NOBODY = "nobody@invalid.example";
/** Every "no" to a password or an emailed code takes at least this long, whether or not the account exists. */
const NO_TAKES_MS = 1000;
async function refuse(since: number, error: string, step: SignInState["step"] = "password"): Promise<SignInState> {
  await new Promise((r) => setTimeout(r, Math.max(0, since + NO_TAKES_MS - Date.now())));
  return { step, error };
}

/** Emails a code. "just_now": the one sent a moment ago still works, so no new one went out. */
async function sendCode(email: string, uid: string, extra: Partial<Pending>): Promise<"sent" | "just_now" | "failed"> {
  const { error } = await supabaseAnon().auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
  await setPending({ uid, email, purpose: "second_factor", ...extra });
  // "... only request this after 40 seconds" is the wait of this one person; the same code without it is a full mailbox limit.
  return !error ? "sent" : error.code === "over_email_send_rate_limit" && /after \d+ second/i.test(error.message) ? "just_now" : "failed";
}

/**
 * The emailed code as the second step. When none could be sent, a backup code still opens the
 * account; without one the answer is null and the caller says what went wrong.
 */
async function emailSecondStep(p: { uid: string; email: string; remember?: number; canBackup?: boolean; tokens?: string }, ip: string, info = SENT): Promise<{ ok: true; state: SignInState } | { ok: false; error: string }> {
  const keep = { remember: p.remember, first: "password" as const, canBackup: p.canBackup, tokens: p.canBackup ? p.tokens : undefined };
  const state: SignInState = { step: "code", email: maskEmail(p.email), canBackup: p.canBackup };
  const { data: req } = await supabaseAnon().rpc("auth_otp_request", { p_secret: serverRpcSecret(), p_identifier: p.email, p_purpose: "second_factor", p_ip: ip });
  const asked = (req ?? {}) as { ok?: boolean; reason?: string; request?: string };
  let error = asked.reason === "locked" ? LOCKED : TOO_MANY_CODES;
  if (asked.ok) {
    const sent = await sendCode(p.email, p.uid, { ...keep, request: asked.request });
    if (sent !== "failed") return { ok: true, state: { ...state, info: sent === "sent" ? info : SENT_JUST_NOW } };
    error = NOT_SENT;
  }
  if (!keep.tokens) return { ok: false, error };
  await setPending({ uid: p.uid, email: p.email, purpose: "second_factor", ...keep });
  return { ok: true, state: { ...state, email: undefined, error: `${error} Or use a backup code.` } };
}

/**
 * Remembers this computer for the role's days after a second step (0 = ask every time). A
 * computer remembered before two-factor started keeps a cookie that no longer counts (D-0257),
 * so it gets a new one.
 */
async function trustDevice(uid: string, days: number) {
  if (days < 1) return;
  const jar = await cookies();
  const trust = (device: string) => supabaseAnon().rpc("auth_trust_device", { p_secret: serverRpcSecret(), p_user_id: uid, p_device: device, p_days: days });
  const known = jar.get(DEVICE_COOKIE)?.value;
  if (known) await trust(known);
  const device = known && await isTrusted(uid, known) ? known : randomBytes(32).toString("base64url");
  if (device !== known) await trust(device);
  jar.set(DEVICE_COOKIE, device, secureCookie(days * 24 * 60 * 60));
}

async function isTrusted(uid: string, device: string): Promise<boolean> {
  const { data } = await supabaseAnon().rpc("auth_device_trusted", { p_secret: serverRpcSecret(), p_user_id: uid, p_device: device });
  return data === true;
}

async function deviceTrusted(uid: string): Promise<boolean> {
  const device = (await cookies()).get(DEVICE_COOKIE)?.value;
  return !!device && isTrusted(uid, device);
}

/** Where a sign-in lands: a Super Admin without backup codes makes them first. */
async function landing(uid: string): Promise<string> {
  const { data } = await supabaseAnon().rpc("auth_two_factor_state", { p_secret: serverRpcSecret(), p_user_id: uid });
  const tf = data as TwoFactor | null;
  return tf?.backup_codes && tf.backup_codes_left === 0 ? "/profile#two-factor" : "/";
}

/** Sets the session kept from the first step, once the second step passed. Answers its access token. */
async function adoptTokens(sealed: string | undefined): Promise<string | null> {
  const plain = sealed ? unseal(sealed, serverRpcSecret()) : null;
  if (!plain) return null;
  const t = JSON.parse(plain) as { a: string; r: string };
  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.setSession({ access_token: t.a, refresh_token: t.r });
  return error ? null : (data.session?.access_token ?? t.a);
}

const sealTokens = (session: { access_token: string; refresh_token: string }) =>
  seal(JSON.stringify({ a: session.access_token, r: session.refresh_token }), serverRpcSecret());

const PasswordForm = z.object({
  identifier: z.string().trim().min(3).max(254),
  password: z.string().min(1).max(128),
});

/** The second step to show after a right password, or null for none. */
function secondStep(tf: TwoFactor | undefined, trusted: boolean): "first_code" | "app" | "email" | "enrol" | null {
  // Decision 2 starts once the email provider is set up (QD_AUTH_EMAIL_READY=1), so a new
  // organisation's Super Admin is never locked out by a code that cannot be delivered.
  if (tf?.first_code && process.env.QD_AUTH_EMAIL_READY === "1") return "first_code";
  if (!tf?.applies || trusted) return null;
  const app = tf.methods.includes("app"), email = tf.methods.includes("email");
  if (app && tf.has_app) return "app";
  if (email) return "email";
  return "enrol";
}

export async function signInWithPassword(_: SignInState, form: FormData): Promise<SignInState> {
  const parsed = PasswordForm.safeParse({ identifier: form.get("identifier"), password: form.get("password") });
  if (!parsed.success) return { step: "password", error: WRONG };
  const { identifier, password } = parsed.data;
  const since = Date.now();
  const ip = await clientIp();
  const secret = serverRpcSecret();
  const anon = supabaseAnon();

  // Counts the try under the name typed and this address before it is judged (D-0283). A mobile
  // number is matched to its account in the database (D-0154).
  const { data: found } = await anon.rpc("auth_login_lookup", { p_secret: secret, p_identifier: identifier, p_ip: ip, p_try: true });
  const lookup = (found ?? {}) as { ok?: boolean; reason?: string; user_id?: string; email?: string; two_factor?: TwoFactor | null; try?: number };
  if (lookup.reason === "locked" || lookup.reason === "rate_limited") return refuse(since, LOCKED);
  if (!lookup.reason && !lookup.ok) return refuse(since, NOT_JUDGED);
  const taken = (right: true | null) => anon.rpc("auth_try_done", { p_secret: secret, p_try: lookup.try, p_right: right });
  /** Wrong, or not judged because Supabase did not answer; the second does not count. */
  const no = async (error: { code?: string } | null, uid?: string) => {
    if (error && error.code !== "invalid_credentials") { await taken(null); return refuse(since, NOT_JUDGED); }
    if (uid) await anon.rpc("auth_login_result", { p_secret: secret, p_user_id: uid, p_success: false, p_ip: ip, p_try: lookup.try });
    return refuse(since, WRONG);
  };
  if (!lookup.ok || !lookup.email || !lookup.user_id) {
    const { error } = await anon.auth.signInWithPassword({ email: NOBODY, password });
    return no(error, lookup.user_id);
  }
  const uid = lookup.user_id;
  const tf = lookup.two_factor ?? undefined;
  const next = secondStep(tf, tf?.applies ? await deviceTrusted(uid) : false);

  if (next) {
    // Check the password without giving the browser a session yet.
    const probe = supabaseAnon();
    const { data: auth, error } = await probe.auth.signInWithPassword({ email: lookup.email, password });
    if (error || !auth.session) return no(error, uid);
    await taken(true);
    const remember = tf?.applies ? tf.remember_days : 0;
    const canBackup = !!tf?.backup_codes && tf.backup_codes_left > 0;
    if (next === "app" || next === "enrol") {
      const base: Pending = { uid, email: lookup.email, purpose: next, first: "password", remember, tokens: sealTokens(auth.session),
        canEmail: !!tf?.methods.includes("email"), canBackup };
      if (next === "app") {
        await setPending(base);
        return { step: "app", canEmail: base.canEmail, canBackup };
      }
      const key = newTotpSecret();
      await setPending({ ...base, enrol: seal(key, secret) });
      return { step: "enrol", key: groupKey(key), qr: qrSvg(otpauthUri(key, lookup.email), 4) };
    }
    if (!canBackup) await probe.auth.signOut({ scope: "local" });
    // With backup codes left, the first step's session waits (sealed) in case the email does not arrive.
    const mailed = await emailSecondStep({ uid, email: lookup.email, remember, canBackup, tokens: canBackup ? sealTokens(auth.session) : undefined }, ip,
      next === "first_code" ? "First sign-in: we emailed a 6-digit code to confirm it is you." : SENT);
    return mailed.ok ? mailed.state : { step: "password", error: mailed.error };
  }

  const supabase = await supabaseServer();
  const { data: signed, error } = await supabase.auth.signInWithPassword({ email: lookup.email, password });
  if (error) return no(error, uid);
  await taken(true);
  await anon.rpc("auth_login_result", { p_secret: secret, p_user_id: uid, p_success: true, p_ip: ip });
  if (!await finishSignIn(uid, "password", ip, signed.session?.access_token)) return { step: "password", error: NOT_FINISHED };
  redirect(await landing(uid));
}

export async function requestCode(_: SignInState, form: FormData): Promise<SignInState> {
  const identifier = z.string().trim().min(3).max(254).safeParse(form.get("identifier"));
  if (!identifier.success) return { step: "request_code", error: "Enter your username, email or mobile number." };
  const secret = serverRpcSecret();
  const anon = supabaseAnon();
  const { data } = await anon.rpc("auth_otp_request", { p_secret: secret, p_identifier: identifier.data, p_purpose: "sign_in", p_ip: await clientIp() });
  const r = (data ?? {}) as { ok?: boolean; request?: string; user_id?: string; email?: string };
  if (!r.ok) return { step: "request_code", error: data ? TOO_MANY_CODES : NOT_SENT };
  const email = r.email;
  await setPending({ uid: r.user_id ?? "", email: email ?? "", purpose: "sign_in", request: r.request });
  // Sent once the answer is on its way, so how long it takes does not tell that there is an account.
  after(async () => { if (email) await supabaseAnon().auth.signInWithOtp({ email, options: { shouldCreateUser: false } }); });
  return { step: "code", info: CODE_SENT };
}

export async function verifyCode(_: SignInState, form: FormData): Promise<SignInState> {
  const code = z.string().trim().regex(/^[0-9]{6}$/).safeParse(form.get("code"));
  const since = Date.now();
  const secret = serverRpcSecret();
  const jar = await cookies();
  const pending = await readPending();
  if (!pending || (pending.purpose !== "sign_in" && pending.purpose !== "second_factor")) return { step: "request_code", error: CODE_EXPIRED };
  if (!code.success) return { step: "code", error: CODE_WRONG };
  const anon = supabaseAnon();
  const ip = await clientIp();
  const { data: canTry } = await anon.rpc("auth_otp_can_try", { p_secret: secret, p_user_id: pending.uid || null, p_request: pending.request });
  // After a password the way back is the password: an emailed code alone is not enough there.
  const back = pending.purpose === "second_factor" ? "password" as const : "request_code" as const;
  if (!canTry) return refuse(since, CODE_EXPIRED, back);

  // An email code as the first step: if two-factor applies, the authenticator must follow (§5.7).
  let tf: TwoFactor | null = null;
  if (pending.purpose === "sign_in") { // asked for a name nobody has too, so both take the same calls
    const { data } = await anon.rpc("auth_two_factor_state", { p_secret: secret, p_user_id: pending.uid || null });
    tf = (data ?? null) as TwoFactor | null;
  }
  const needsApp = !!tf?.applies && !(await deviceTrusted(pending.uid));

  const probe = needsApp ? supabaseAnon() : await supabaseServer();
  const { data: auth, error } = await probe.auth.verifyOtp({ email: pending.email || NOBODY, token: code.data, type: "email" });
  const { data: res } = await anon.rpc("auth_otp_result", { p_secret: secret, p_user_id: pending.uid || null, p_success: !error, p_ip: ip, p_request: pending.request });
  const judged = (res ?? {}) as { ok?: boolean; tries_left?: number };
  // The database has the last word: a right code after the last try, or while the second step is closed, is refused.
  if (error || !pending.uid || judged.ok !== true) {
    if (auth?.session) await probe.auth.signOut({ scope: "local" }).catch(() => null);
    return (judged.tries_left ?? 0) > 0 ? refuse(since, CODE_WRONG, "code") : refuse(since, CODE_EXPIRED, back);
  }

  if (needsApp && tf) {
    const canBackup = tf.backup_codes && tf.backup_codes_left > 0;
    if (!auth.session || !tf.methods.includes("app") || (!tf.has_app && !canBackup)) {
      if (auth.session) await probe.auth.signOut({ scope: "local" });
      jar.delete(PENDING_COOKIE);
      return { step: "request_code", error: USE_PASSWORD };
    }
    await setPending({ uid: pending.uid, email: pending.email, purpose: "app", first: "code", remember: tf.remember_days,
      tokens: sealTokens(auth.session), canEmail: false, canBackup });
    return { step: "app", canEmail: false, canBackup };
  }

  jar.delete(PENDING_COOKIE);
  if (pending.purpose === "second_factor") {
    await anon.rpc("auth_login_result", { p_secret: secret, p_user_id: pending.uid, p_success: true, p_ip: ip });
    await trustDevice(pending.uid, pending.remember ?? 0);
  }
  if (!await finishSignIn(pending.uid, pending.purpose === "second_factor" ? "password" : "code", ip, auth.session?.access_token)) return { step: back, error: NOT_FINISHED };
  redirect(await landing(pending.uid));
}

/** The authenticator code (or a backup code) after the first step. */
export async function verifyApp(_: SignInState, form: FormData): Promise<SignInState> {
  const secret = serverRpcSecret();
  const jar = await cookies();
  const pending = await readPending();
  const backup = form.get("kind") === "backup";
  // After a password the emailed code may be replaced by a backup code, never by an app code.
  const backupForEmail = pending?.purpose === "second_factor" && backup && !!pending.canBackup && !!pending.tokens;
  if (!pending || (pending.purpose !== "app" && pending.purpose !== "enrol" && !backupForEmail)) return { step: "password", error: APP_EXPIRED };
  const again: SignInState = { step: pending.purpose === "enrol" ? "enrol" : "app", canEmail: pending.canEmail, canBackup: pending.canBackup };
  const anon = supabaseAnon();
  const ip = await clientIp();
  const raw = String(form.get("code") ?? "").replace(/[\s-]/g, "");

  if (pending.purpose === "enrol") {
    const key = pending.enrol ? unseal(pending.enrol, secret) : null;
    if (!key) return { step: "password", error: APP_EXPIRED };
    const step = verifyTotp(key, raw, Date.now());
    if (step === null) {
      await anon.rpc("auth_totp_result", { p_secret: secret, p_user_id: pending.uid, p_step: null, p_ip: ip });
      return { ...again, key: groupKey(key), qr: qrSvg(otpauthUri(key, pending.email), 4), error: APP_WRONG };
    }
    const { error } = await anon.rpc("auth_totp_enrol", { p_secret: secret, p_user_id: pending.uid, p_secret_enc: pending.enrol, p_step: step });
    if (error) { jar.delete(PENDING_COOKIE); return { step: "password", error: APP_EXPIRED }; } // set up meanwhile, elsewhere
  } else if (backup) {
    if (!pending.canBackup || !/^[a-z0-9]{10}$/i.test(raw)) return { ...again, error: "That backup code is not right." };
    const { data: ok } = await anon.rpc("auth_backup_code_use", { p_secret: secret, p_user_id: pending.uid,
      p_code_hash: createHash("sha256").update(raw.toLowerCase()).digest("hex"), p_ip: ip });
    if (ok !== true) return { ...again, error: "That backup code is not right, or was used already." };
  } else {
    const { data } = await anon.rpc("auth_totp_get", { p_secret: secret, p_user_id: pending.uid });
    const t = (data ?? {}) as { ok?: boolean; reason?: string; secret_enc?: string; last_step?: number; confirmed?: boolean };
    if (t.reason === "locked") { jar.delete(PENDING_COOKIE); return { step: "password", error: LOCKED }; }
    const key = t.ok && t.confirmed && t.secret_enc ? unseal(t.secret_enc, secret) : null;
    const step = key ? verifyTotp(key, raw, Date.now(), Number(t.last_step ?? 0)) : null;
    const { data: ok } = await anon.rpc("auth_totp_result", { p_secret: secret, p_user_id: pending.uid, p_step: step, p_ip: ip });
    if (ok !== true) return { ...again, error: APP_WRONG };
  }

  const adopted = await adoptTokens(pending.tokens);
  if (!adopted) { jar.delete(PENDING_COOKIE); return { step: "password", error: APP_EXPIRED }; }
  jar.delete(PENDING_COOKIE);
  if (pending.first === "password") await anon.rpc("auth_login_result", { p_secret: secret, p_user_id: pending.uid, p_success: true, p_ip: ip });
  await trustDevice(pending.uid, pending.remember ?? 0);
  if (!await finishSignIn(pending.uid, pending.first === "code" ? "code" : "password", ip, adopted)) return { step: "password", error: NOT_FINISHED };
  redirect(await landing(pending.uid));
}

/** On the authenticator step after a password: email a code instead, where the role allows it. */
export async function emailInstead(): Promise<SignInState> {
  const pending = await readPending();
  if (!pending || pending.purpose !== "app" || pending.first !== "password" || !pending.canEmail) return { step: "password", error: APP_EXPIRED };
  const mailed = await emailSecondStep({ ...pending, canBackup: false, tokens: undefined }, await clientIp());
  if (!mailed.ok) await setPending(pending); // the app and the backup codes still work
  if (!mailed.ok) return { step: "app", canEmail: pending.canEmail, canBackup: pending.canBackup, error: mailed.error };
  if (pending.canBackup) await setPending({ ...pending, purpose: "second_factor" });
  return { ...mailed.state, canBackup: pending.canBackup };
}

/** Another emailed code for the second step. The password was right already, so it stays the second step. */
export async function resendSecondCode(): Promise<SignInState> {
  const pending = await readPending();
  if (!pending || pending.purpose !== "second_factor") return { step: "password", error: APP_EXPIRED };
  const mailed = await emailSecondStep(pending, await clientIp(), "We emailed a new 6-digit code.");
  return mailed.ok ? mailed.state : { step: "code", email: maskEmail(pending.email), error: mailed.error };
}

export interface PasswordState { error?: string; currentError?: string }

/** Is this the signed-in person's password? A wrong one counts like a wrong one at sign-in. Null: yes. */
async function wrongCurrentPassword(email: string, password: string): Promise<string | null> {
  const secret = serverRpcSecret();
  const anon = supabaseAnon();
  const ip = await clientIp();
  const { data } = await anon.rpc("auth_login_lookup", { p_secret: secret, p_identifier: email, p_ip: ip, p_try: true });
  const lookup = (data ?? {}) as { ok?: boolean; user_id?: string; reason?: string; try?: number };
  if (!lookup.ok) return lookup.reason ? LOCKED : NOT_CHECKED;
  const probe = supabaseAnon();
  const { data: auth, error } = await probe.auth.signInWithPassword({ email, password });
  if (error?.code === "invalid_credentials") {
    await anon.rpc("auth_login_result", { p_secret: secret, p_user_id: lookup.user_id, p_success: false, p_ip: ip, p_try: lookup.try });
  } else {
    await anon.rpc("auth_try_done", { p_secret: secret, p_try: lookup.try, p_right: error ? null : true });
    if (error) return NOT_CHECKED;
  }
  if (auth.session) await probe.auth.signOut({ scope: "local" }).catch(() => null);
  return error ? "That is not your current password." : null;
}
const NOT_CHECKED = "Your current password could not be checked. Try again in a minute.";

/**
 * Sets a new password (first sign-in, forced change, or by choice). By choice asks for the
 * current one first; the database says when that is not needed. The password is scrambled
 * here and saved in one step that only this server can take (D-0282).
 */
export async function setPassword(_: PasswordState, form: FormData): Promise<PasswordState> {
  const supabase = await supabaseServer();
  const { data: needs } = await supabase.rpc("password_change_needs");
  if (needs !== "current" && needs !== "nothing") redirect("/set-password"); // the page says to sign in again
  const pw = PasswordRule.safeParse(form.get("password"));
  if (!pw.success) return { error: PASSWORD_RULE_TEXT };
  if (form.get("password") !== form.get("confirm")) return { error: "The two entries do not match." };
  const { data } = await supabase.auth.getUser();
  const email = data.user?.email;
  if (!email) return { error: NOT_SAVED };
  if (needs === "current") {
    // The page was opened when the current password was not needed yet; opened again, it asks.
    if (!form.has("current")) redirect("/set-password");
    const current = z.string().min(1).max(128).safeParse(form.get("current"));
    if (!current.success) return { currentError: "Type your current password." };
    const wrong = await wrongCurrentPassword(email, current.data);
    if (wrong) return { currentError: wrong };
  }
  if (await isPasswordOf(email, pw.data)) return { error: "Choose a password that is different from the one you have now." };
  const { error } = await supabase.rpc("password_save", {
    p_secret: serverRpcSecret(), p_password_hash: await hashPassword(pw.data), p_current_ok: needs === "current",
  });
  if (error) return { error: NOT_SAVED };
  redirect("/");
}
const NOT_SAVED = "The new password could not be saved. Try again in a minute.";

/** Would this password sign the person in now? Only asked for the person who is signed in. */
async function isPasswordOf(email: string, password: string): Promise<boolean> {
  const probe = supabaseAnon();
  const { data } = await probe.auth.signInWithPassword({ email, password });
  if (!data.session) return false;
  await probe.auth.signOut({ scope: "local" }).catch(() => null);
  return true;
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
