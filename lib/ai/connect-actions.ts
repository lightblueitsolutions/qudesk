"use server";

import { cookies, headers } from "next/headers";
import { signPayload } from "@/lib/auth/signed";
import { secureCookie } from "@/lib/auth/cookies";
import { sendStepUpCode, verifyStepUp } from "@/lib/auth/step-up";
import { verifyTotp } from "@/lib/auth/totp";
import { unseal } from "@/lib/auth/seal";
import { serverRpcSecret, supabaseAnon, supabaseServer } from "@/lib/supabase/server";
import { refusalText } from "@/lib/ai/view";
import { AI_CONFIRM_COOKIE, AI_CONFIRM_TTL, secondStepConfirmed, twoFactorOf, validAuthorizationId } from "@/lib/ai/connect-data";

/**
 * The AI connect page's decisions (LBIT v6.1 §22.2): the second step, Allow and Cancel.
 * Allow records the connection through the server-secret function (D-0213) and only then
 * approves the request at Supabase, which hands control back to the AI app.
 */

export interface ConnectState { error?: string; info?: string; done?: { url: string; appName: string }; cancelled?: string; confirmed?: boolean }

const EXPIRED = "This connection request has expired. Start again from your AI app.";

async function ip(): Promise<string> {
  const h = await headers();
  return (h.get("x-forwarded-for") ?? h.get("x-real-ip") ?? "").split(",")[0]!.trim().slice(0, 64);
}

async function me(): Promise<string | null> {
  const { data } = await (await supabaseServer()).auth.getUser();
  return data.user?.id ?? null;
}

export async function sendConnectCodeAction(_: ConnectState, f: FormData): Promise<ConnectState> {
  if (!validAuthorizationId(f.get("authorization_id"))) return { error: EXPIRED };
  const r = await sendStepUpCode();
  return r.ok ? { info: `We emailed a 6-digit code to ${r.email}.` } : { error: r.error };
}

/** The authenticator code, or the emailed code, for a user whose role needs two-factor. */
export async function confirmConnectAction(_: ConnectState, f: FormData): Promise<ConnectState> {
  const aid = f.get("authorization_id");
  const uid = await me();
  if (!validAuthorizationId(aid) || !uid) return { error: EXPIRED };
  const code = String(f.get("code") ?? "").replace(/[\s-]/g, "");
  const secret = serverRpcSecret();
  if (f.get("method") === "email") {
    const v = await verifyStepUp(code);
    if (!v.ok) return { error: v.error };
  } else {
    const tf = await twoFactorOf(uid);
    if (!tf.methods.includes("app") || !tf.has_app) return { error: "Your role does not allow the authenticator app." };
    const anon = supabaseAnon();
    const { data } = await anon.rpc("auth_totp_get", { p_secret: secret, p_user_id: uid });
    const t = (data ?? {}) as { ok?: boolean; reason?: string; secret_enc?: string; last_step?: number; confirmed?: boolean };
    if (t.reason === "locked") return { error: "Too many wrong codes. Wait 10 minutes and try again." };
    const key = t.ok && t.confirmed && t.secret_enc ? unseal(t.secret_enc, secret) : null;
    const step = key && /^[0-9]{6}$/.test(code) ? verifyTotp(key, code, Date.now(), Number(t.last_step ?? 0)) : null;
    const { data: ok } = await anon.rpc("auth_totp_result", { p_secret: secret, p_user_id: uid, p_step: step, p_ip: await ip() });
    if (ok !== true) return { error: "That code is not right. Check the authenticator app and try again." };
  }
  (await cookies()).set(AI_CONFIRM_COOKIE, await signPayload({ uid, aid }, AI_CONFIRM_TTL, secret), secureCookie(AI_CONFIRM_TTL));
  return { confirmed: true };
}

export async function allowConnectAction(_: ConnectState, f: FormData): Promise<ConnectState> {
  const aid = f.get("authorization_id");
  const uid = await me();
  if (!validAuthorizationId(aid) || !uid) return { error: EXPIRED };
  const supabase = await supabaseServer();
  const { data: details } = await supabase.auth.oauth.getAuthorizationDetails(aid);
  if (!details) return { error: EXPIRED };
  if (!("authorization_id" in details)) return { done: { url: details.redirect_url, appName: "your AI app" } };
  const tf = await twoFactorOf(uid);
  if (tf.applies && !(await secondStepConfirmed(uid, aid))) return { error: "Confirm it is you first." };
  const appName = (details.client.name || "AI assistant").slice(0, 80);
  const { data: opened } = await supabaseAnon().rpc("ai_connection_open", {
    p_secret: serverRpcSecret(), p_user: uid, p_client: details.client.id, p_commit: true,
  });
  const res = (opened ?? {}) as { ok?: boolean; reason?: string; id?: string };
  if (!res.ok) return { error: refusalText(res.reason) ?? EXPIRED };
  const { data: approved, error } = await supabase.auth.oauth.approveAuthorization(aid, { skipBrowserRedirect: true });
  if (error || !approved?.redirect_url) {
    if (res.id) await supabase.rpc("ai_disconnect", { p_client_event_id: crypto.randomUUID(), p_id: res.id, p_scope: null });
    return { error: EXPIRED };
  }
  (await cookies()).delete(AI_CONFIRM_COOKIE);
  return { done: { url: approved.redirect_url, appName } };
}

export async function cancelConnectAction(_: ConnectState, f: FormData): Promise<ConnectState> {
  const aid = f.get("authorization_id");
  if (!validAuthorizationId(aid)) return { error: EXPIRED };
  const { data } = await (await supabaseServer()).auth.oauth.denyAuthorization(aid, { skipBrowserRedirect: true });
  (await cookies()).delete(AI_CONFIRM_COOKIE);
  return { cancelled: data?.redirect_url ?? "" };
}
