import "server-only";

import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { unseal } from "@/lib/auth/seal";
import { verifyTotp } from "@/lib/auth/totp";
import { serverRpcSecret, supabaseAnon, supabaseServer } from "@/lib/supabase/server";

/** What sign-in, the second step inside an open session and the profile share (standard §5.7). */

export interface TwoFactor {
  mode: "off" | "optional" | "mandatory"; applies: boolean; methods: ("email" | "app")[]; remember_days: number;
  has_app: boolean; backup_codes: boolean; backup_codes_left: number; first_code: boolean;
  set_up: boolean; set_up_by: string | null; mail_reaches: boolean;
  /** This session was opened with an emailed code and nothing else (D-0287). */
  mailbox_only?: boolean;
}

export async function clientIp(): Promise<string> {
  const h = await headers();
  return (h.get("x-forwarded-for") ?? h.get("x-real-ip") ?? "").split(",")[0]!.trim().slice(0, 64);
}

export async function twoFactorOf(uid: string, session?: string): Promise<TwoFactor | null> {
  const { data } = await supabaseAnon().rpc("auth_two_factor_state", { p_secret: serverRpcSecret(), p_user_id: uid, ...(session ? { p_session: session } : {}) });
  return (data ?? null) as TwoFactor | null;
}

/** Where someone goes once they are in: a Super Admin without backup codes makes them first. */
export async function landing(uid: string): Promise<string> {
  const tf = await twoFactorOf(uid);
  return tf?.backup_codes && tf.backup_codes_left === 0 ? "/profile#two-factor" : "/";
}

/** A code of the authenticator app. Each code works once; a wrong one counts towards the lock. */
export async function appCode(uid: string, typed: string, ip: string): Promise<"right" | "wrong" | "locked"> {
  const secret = serverRpcSecret();
  const anon = supabaseAnon();
  const { data } = await anon.rpc("auth_totp_get", { p_secret: secret, p_user_id: uid });
  const t = (data ?? {}) as { ok?: boolean; reason?: string; secret_enc?: string; last_step?: number; confirmed?: boolean };
  if (t.reason === "locked") return "locked";
  const key = t.ok && t.confirmed && t.secret_enc ? unseal(t.secret_enc, secret) : null;
  const step = key ? verifyTotp(key, typed, Date.now(), Number(t.last_step ?? 0)) : null;
  const { data: ok } = await anon.rpc("auth_totp_result", { p_secret: secret, p_user_id: uid, p_step: step, p_ip: ip });
  return ok === true ? "right" : "wrong";
}

/** A backup code. Each works once; only its hash is kept. */
export async function backupCode(uid: string, typed: string, ip: string): Promise<boolean> {
  const { data: ok } = await supabaseAnon().rpc("auth_backup_code_use", { p_secret: serverRpcSecret(), p_user_id: uid,
    p_code_hash: createHash("sha256").update(typed.toLowerCase()).digest("hex"), p_ip: ip });
  return ok === true;
}
export const BACKUP_CODE = /^[a-z0-9]{10}$/i;

/** The person signed in on this device, and the session they are in. */
export async function whoIsHere(): Promise<{ uid: string; session: string; email: string } | null> {
  const { data } = await (await supabaseServer()).auth.getClaims();
  const c = data?.claims;
  return c?.sub && typeof c.session_id === "string" ? { uid: c.sub, session: c.session_id, email: typeof c.email === "string" ? c.email : "" } : null;
}
