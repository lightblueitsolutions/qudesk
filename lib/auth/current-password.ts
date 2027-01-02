import "server-only";

import { clientIp } from "@/lib/auth/second-factor";
import { serverRpcSecret, supabaseAnon } from "@/lib/supabase/server";

export const LOCKED = "Too many attempts. Try again in 15 minutes.";
const NOT_CHECKED = "Your current password could not be checked. Try again in a minute.";

/** Is this the signed-in person's password? A wrong one counts like a wrong one at sign-in. Null: yes. */
export async function wrongCurrentPassword(email: string, password: string): Promise<string | null> {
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
