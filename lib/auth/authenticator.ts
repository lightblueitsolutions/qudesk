import "server-only";

import type { ActionState } from "@/lib/admin/actions";
import { clientIp } from "@/lib/auth/second-factor";
import { unseal } from "@/lib/auth/seal";
import { verifyTotp } from "@/lib/auth/totp";
import { failWith } from "@/lib/server/fail";
import { serverRpcSecret, supabaseAnon } from "@/lib/supabase/server";

/**
 * Sets up, or replaces, the authenticator app of the person signed in, after one right code
 * of the new app. Whoever can already prove who they are gives a fresh second step first; the
 * database checks that (D-0287).
 */
export async function confirmAuthenticator(me: { uid: string; session: string }, sealed: string, typed: string): Promise<ActionState> {
  const secret = serverRpcSecret();
  const key = sealed.length <= 400 ? unseal(sealed, secret) : null;
  if (!key) return failWith("invalid_setting");
  const step = verifyTotp(key, typed.replace(/\D/g, ""), Date.now());
  const anon = supabaseAnon();
  if (step === null) {
    await anon.rpc("auth_totp_result", { p_secret: secret, p_user_id: me.uid, p_step: null, p_ip: await clientIp() });
    return { ok: false, error: "That code is not right. Check the time on your phone and try the newest code.", at: Date.now() };
  }
  const { error } = await anon.rpc("auth_authenticator_save", { p_secret: secret, p_session: me.session, p_user: me.uid, p_secret_enc: sealed, p_step: step });
  if (!error) return { ok: true, at: Date.now() };
  return failWith(/^QD:([a-z_]+)/.exec(error.message ?? "")?.[1] ?? "unexpected");
}
