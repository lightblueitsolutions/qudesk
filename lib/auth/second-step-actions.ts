"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/lib/admin/actions";
import { appCode, BACKUP_CODE, backupCode, clientIp, landing, twoFactorOf, whoIsHere } from "@/lib/auth/second-factor";
import { sendStepUpCode, verifyStepUp } from "@/lib/auth/step-up";
import { confirmAuthenticator } from "@/lib/auth/authenticator";
import { serverRpcSecret, supabaseAnon } from "@/lib/supabase/server";

/**
 * The second step inside a session that is open already (standard §5.7, D-0287): when
 * two-factor starts to apply to somebody, and before the rule is weakened. The code is
 * checked here; then the database notes on this session that it was given, and when.
 */
export interface SecondStepOffer {
  app: boolean; email: boolean; backup: boolean; enrol: boolean; setUp: boolean;
  /** Signed in with an emailed code: that mailbox proves nothing more, so without an app the password comes first. */
  passwordFirst: boolean;
}

/** What this person can use. The authenticator is set up here only where nothing else can prove who they are. */
export async function secondStepOffer(): Promise<SecondStepOffer | null> {
  const me = await whoIsHere();
  const tf = me ? await twoFactorOf(me.uid, me.session) : null;
  if (!tf) return null;
  const app = tf.has_app && tf.methods.includes("app");
  const email = tf.methods.includes("email") && tf.mail_reaches && !tf.mailbox_only;
  const backup = tf.backup_codes && tf.backup_codes_left > 0;
  return { app, email, backup, enrol: !app && !email && !tf.mailbox_only, setUp: tf.set_up, passwordFirst: !!tf.mailbox_only && !app && !backup };
}

export async function sendSecondStepCodeAction(): Promise<ActionState & { sentTo?: string }> {
  const offer = await secondStepOffer();
  if (!offer?.email) return { ok: false, error: "An emailed code is not possible for you.", at: Date.now() };
  const r = await sendStepUpCode();
  return r.ok ? { sentTo: r.email, at: Date.now() } : { ok: false, error: r.error, at: Date.now() };
}

export async function passSecondStepAction(_: ActionState, f: FormData): Promise<ActionState> {
  const no = (error: string): ActionState => ({ ok: false, error, at: Date.now() });
  const me = await whoIsHere();
  const offer = me ? await secondStepOffer() : null;
  if (!me || !offer) return no("Sign in again, then try once more.");
  const kind = String(f.get("kind") ?? "");
  const typed = String(f.get("code") ?? "").replace(/[\s-]/g, "");

  if (kind === "enrol" && offer.enrol) {
    const r = await confirmAuthenticator(me, String(f.get("sealed") ?? ""), typed);
    if (!r.ok) return r;
  } else {
    if (kind === "app" && offer.app) {
      const answer = await appCode(me.uid, typed, await clientIp());
      if (answer !== "right") return no(answer === "locked" ? "Too many wrong codes. Try again in 15 minutes." : "That code is not right. Check the time on your phone and try the newest code.");
    } else if (kind === "backup" && offer.backup) {
      if (!BACKUP_CODE.test(typed) || !await backupCode(me.uid, typed, await clientIp())) return no("That backup code is not right, or was used already.");
    } else if (kind === "email" && offer.email) {
      const r = await verifyStepUp(typed);
      if (!r.ok) return no(r.error);
    } else return no("That way is not possible for you. Refresh the page.");
    const { data } = await supabaseAnon().rpc("auth_second_step_done", { p_secret: serverRpcSecret(), p_session: me.session, p_user: me.uid, p_by: kind });
    if (data !== true) return no("QuDesk could not finish this. Try again in a minute.");
  }
  if (f.get("then") === "home") redirect(await landing(me.uid));
  return { ok: true, at: Date.now() };
}
