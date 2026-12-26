import "server-only";

import { cookies, headers } from "next/headers";
import { secureCookie } from "@/lib/auth/cookies";
import { readPayload, signPayload } from "@/lib/auth/signed";
import { serverRpcSecret, supabaseAnon, supabaseServer } from "@/lib/supabase/server";

/**
 * A fresh emailed code for a signed-in user (v4.1 §5.4 step-up, D-0149). Supabase Auth sends
 * and checks the code; QuDesk limits requests and wrong tries as it does for sign-in. The
 * session the check makes is ended at once: it only proves the person holds the mailbox.
 */
const STEP_UP_COOKIE = "qd_step_up";
const TTL = 10 * 60;
interface StepUp { uid: string; email: string; request?: string }

async function ip(): Promise<string> {
  const h = await headers();
  return (h.get("x-forwarded-for") ?? h.get("x-real-ip") ?? "").split(",")[0]!.trim().slice(0, 64);
}

export async function sendStepUpCode(): Promise<{ ok: true; email: string } | { ok: false; error: string }> {
  const { data } = await (await supabaseServer()).auth.getUser();
  const user = data.user;
  if (!user?.email) return { ok: false, error: "Sign in again, then try once more." };
  const anon = supabaseAnon();
  const secret = serverRpcSecret();
  const { data: r } = await anon.rpc("auth_otp_request", { p_secret: secret, p_identifier: user.email, p_purpose: "step_up", p_ip: await ip() });
  const res = (r ?? {}) as { ok?: boolean; reason?: string; user_id?: string; request?: string };
  if (!res.ok || res.user_id !== user.id) {
    return { ok: false, error: res.reason === "locked" ? "Too many wrong codes. Try again in 15 minutes." : res.reason === "too_many_codes" || res.reason === "rate_limited" ? "Too many codes asked for. Wait 5 minutes and try again." : "A code could not be sent. Try again later." };
  }
  await anon.auth.signInWithOtp({ email: user.email, options: { shouldCreateUser: false } });
  (await cookies()).set(STEP_UP_COOKIE, await signPayload({ uid: user.id, email: user.email, request: res.request }, TTL, secret), secureCookie(TTL));
  return { ok: true, email: user.email.replace(/^(.)[^@]*(@.*)$/, "$1•••$2") };
}

/** True when the code is right for the signed-in user. Spends the code either way it is tried. */
export async function verifyStepUp(code: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!/^[0-9]{6}$/.test(code)) return { ok: false, error: "Enter the 6-digit code from the email." };
  const secret = serverRpcSecret();
  const jar = await cookies();
  const pending = await readPayload<StepUp>(jar.get(STEP_UP_COOKIE)?.value, secret);
  const { data } = await (await supabaseServer()).auth.getUser();
  if (!pending?.request || pending.uid !== data.user?.id) return { ok: false, error: "That code has expired. Ask for a new one." };
  const anon = supabaseAnon();
  const { data: canTry } = await anon.rpc("auth_otp_can_try", { p_secret: secret, p_user_id: pending.uid, p_request: pending.request });
  if (!canTry) return { ok: false, error: "That code has expired or was tried too many times. Ask for a new one." };
  const { error } = await anon.auth.verifyOtp({ email: pending.email, token: code, type: "email" });
  const { data: judged } = await anon.rpc("auth_otp_result", { p_secret: secret, p_user_id: pending.uid, p_success: !error, p_ip: await ip(), p_request: pending.request });
  if (error) return { ok: false, error: "That code is not right. Check the email and try again." };
  await anon.auth.signOut({ scope: "local" }).catch(() => null);
  // Right, but after the last try or while the second step is closed (D-0283).
  if ((judged as { ok?: boolean } | null)?.ok !== true) return { ok: false, error: "That code has expired or was tried too many times. Ask for a new one." };
  jar.delete(STEP_UP_COOKIE);
  return { ok: true };
}
