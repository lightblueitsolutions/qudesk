import "server-only";

import { cookies } from "next/headers";
import { readPayload } from "@/lib/auth/signed";
import { serverRpcSecret, supabaseAnon, supabaseServer } from "@/lib/supabase/server";
import type { MyAiState } from "@/lib/ai/data";

/**
 * Reads for the AI connect page (LBIT v6.1 §22.2). Supabase's OAuth server sends the browser
 * here with an authorization id; the page shows who is signed in, the {organisation}, the AI
 * app's registered name, and asks for the second step when the user's role needs it.
 */

export const AI_CONFIRM_COOKIE = "qd_ai_ok";
export const AI_CONFIRM_TTL = 10 * 60;
export const validAuthorizationId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{8,200}$/.test(v);

export interface TwoFactorInfo { applies: boolean; methods: string[]; has_app: boolean }

export type ConnectView =
  | { kind: "expired" }
  | { kind: "redirect"; url: string }
  | { kind: "refused"; reason: string; appName: string; state: MyAiState | null }
  | { kind: "second_step"; appName: string; state: MyAiState; canApp: boolean; canEmail: boolean }
  | { kind: "allow"; appName: string; state: MyAiState };

/** True when this browser confirmed the second step for this authorization in the last 10 minutes. */
export async function secondStepConfirmed(uid: string, authorizationId: string): Promise<boolean> {
  const c = await readPayload<{ uid: string; aid: string }>((await cookies()).get(AI_CONFIRM_COOKIE)?.value, serverRpcSecret());
  return !!c && c.uid === uid && c.aid === authorizationId;
}

export async function twoFactorOf(uid: string): Promise<TwoFactorInfo> {
  const { data } = await supabaseAnon().rpc("auth_two_factor_state", { p_secret: serverRpcSecret(), p_user_id: uid });
  const tf = (data ?? {}) as Partial<TwoFactorInfo>;
  return { applies: !!tf.applies, methods: tf.methods ?? [], has_app: !!tf.has_app };
}

/** Everything the connect page needs to decide what to show. */
export async function connectView(authorizationId: string): Promise<ConnectView> {
  const supabase = await supabaseServer();
  const { data: user } = await supabase.auth.getUser();
  const uid = user.user?.id;
  if (!uid) return { kind: "expired" };
  const { data: details, error } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId);
  if (error || !details) return { kind: "expired" };
  if (!("authorization_id" in details)) return { kind: "redirect", url: details.redirect_url };
  const appName = (details.client.name || "AI assistant").slice(0, 80);
  const { data: st } = await supabase.rpc("my_ai_state");
  const state = (st ?? null) as MyAiState | null;
  // Checks the switches and records a refusal (§22.7); nothing is connected yet.
  const { data: check } = await supabaseAnon().rpc("ai_connection_open", {
    p_secret: serverRpcSecret(), p_user: uid, p_client: details.client.id, p_commit: false,
  });
  const res = (check ?? {}) as { ok?: boolean; reason?: string };
  if (!res.ok || !state) return { kind: "refused", reason: res.reason ?? "inactive", appName, state };
  const tf = await twoFactorOf(uid);
  if (tf.applies && !(await secondStepConfirmed(uid, authorizationId))) {
    return { kind: "second_step", appName, state, canApp: tf.methods.includes("app") && tf.has_app, canEmail: tf.methods.includes("email") };
  }
  return { kind: "allow", appName, state };
}
