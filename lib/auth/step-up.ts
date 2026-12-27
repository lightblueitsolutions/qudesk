import "server-only";

import { cookies } from "next/headers";
import { secureCookie } from "@/lib/auth/cookies";
import { clientIp } from "@/lib/auth/second-factor";
import { readPayload, signPayload } from "@/lib/auth/signed";
import { serverRpcSecret, supabaseAnon, supabaseServer } from "@/lib/supabase/server";

/**
 * A fresh emailed code for a signed-in user (v4.1 §5.4 step-up, D-0149). Supabase Auth sends
 * and checks the code; QuDesk limits requests and wrong tries as it does for sign-in. The
 * session the check makes is ended at once: it only proves the person holds the mailbox.
 */
const STEP_UP_COOKIE = "qd_step_up";
const TTL = 10 * 60;
interface StepUp { uid: string; email: string; request?: string; purpose?: Purpose }
/** step_up: a fresh code by email. mobile: one to the mobile on the account, which confirms that number (D-0444); the caller has checked the password. */
type Purpose = "step_up" | "mobile";

export async function sendStepUpCode(purpose: Purpose = "step_up"): Promise<{ ok: true; email: string } | { ok: false; error: string }> {
  const { data } = await (await supabaseServer()).auth.getUser();
  const user = data.user;
  if (!user?.email) return { ok: false, error: "Sign in again, then try once more." };
  const anon = supabaseAnon();
  const secret = serverRpcSecret();
  const { data: r } = await anon.rpc("auth_otp_request", { p_secret: secret, p_identifier: user.email, p_purpose: purpose, p_ip: await clientIp(), ...(purpose === "mobile" ? { p_by: "mobile", p_password_ok: true } : {}) });
  const res = (r ?? {}) as { ok?: boolean; reason?: string; user_id?: string; request?: string };
  if (!res.ok || res.user_id !== user.id) {
    return { ok: false, error: res.reason === "no_mobile" ? "Save a mobile number first, and ask your administrator if codes by SMS or WhatsApp are switched on." : res.reason === "wait" ? "You were sent another code less than a minute ago. Wait a minute, then try again." : res.reason === "locked" ? "Too many wrong codes. Try again in 15 minutes." : res.reason === "too_many_codes" || res.reason === "rate_limited" ? "Too many codes asked for. Wait 5 minutes and try again." : "A code could not be sent. Try again later." };
  }
  const { error } = await anon.auth.signInWithOtp({ email: user.email, options: { shouldCreateUser: false } });
  // "... only request this after 40 seconds": the code sent a moment ago still works.
  if (error && !(error.code === "over_email_send_rate_limit" && /after \d+ second/i.test(error.message))) return { ok: false, error: "The code could not be sent. Try again in a minute." };
  (await cookies()).set(STEP_UP_COOKIE, await signPayload({ uid: user.id, email: user.email, request: res.request, purpose }, TTL, secret), secureCookie(TTL));
  return { ok: true, email: user.email.replace(/^(.)[^@]*(@.*)$/, "$1•••$2") };
}

/** True when the code is right for the signed-in user. Spends the code either way it is tried. */
export async function verifyStepUp(code: string, purpose: Purpose = "step_up"): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!/^[0-9]{6}$/.test(code)) return { ok: false, error: "Enter the 6-digit code." };
  const secret = serverRpcSecret();
  const jar = await cookies();
  const pending = await readPayload<StepUp>(jar.get(STEP_UP_COOKIE)?.value, secret);
  const { data } = await (await supabaseServer()).auth.getUser();
  // A code to the mobile stands for nothing but that mobile: it is never the fresh code of another step.
  if (!pending?.request || pending.uid !== data.user?.id || pending.purpose !== purpose) return { ok: false, error: "That code has expired. Ask for a new one." };
  const anon = supabaseAnon();
  const { data: canTry } = await anon.rpc("auth_otp_can_try", { p_secret: secret, p_user_id: pending.uid, p_request: pending.request, p_code: code });
  if (!canTry) return { ok: false, error: "That code has expired or was tried too many times. Ask for a new one." };
  // On a client of its own: after a right code it speaks as that person, who may not run the sign-in functions.
  const probe = supabaseAnon();
  const { error } = await probe.auth.verifyOtp({ email: pending.email, token: code, type: "email" });
  const { data: judged } = await anon.rpc("auth_otp_result", { p_secret: secret, p_user_id: pending.uid, p_success: !error, p_ip: await clientIp(), p_request: pending.request, p_code: code });
  if (error) return { ok: false, error: "That code is not right. Check it and try again." };
  await probe.auth.signOut({ scope: "local" }).catch(() => null);
  // Right, but after the last try or while the second step is closed (D-0283).
  if ((judged as { ok?: boolean } | null)?.ok !== true) return { ok: false, error: "That code has expired or was tried too many times. Ask for a new one." };
  jar.delete(STEP_UP_COOKIE);
  return { ok: true };
}
