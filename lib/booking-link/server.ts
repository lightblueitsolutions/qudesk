import "server-only";

import { headers } from "next/headers";
import { currentRobotCheck } from "@/lib/booking-link/robot-check";
import { withOneRetry } from "@/lib/server/retry";
import { isTrouble } from "@/lib/server/trouble";
import { serverRpcSecret, supabaseAnon } from "@/lib/supabase/server";

/**
 * Server side of the public booking link. Every call goes to a database function with the
 * server secret and the visitor's IP (for the fixed rate limits); the browser never talks
 * to the database.
 */

export async function clientIp(): Promise<string> {
  const h = await headers();
  const fwd = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  return (fwd || h.get("x-real-ip") || "unknown").slice(0, 64);
}

export async function linkRpc<T>(fn: string, args: Record<string, unknown>): Promise<{ ok: true; data: T } | { ok: false; code: string }> {
  const { data, error, status } = await withOneRetry(() => supabaseAnon().rpc(fn, { p_secret: serverRpcSecret(), ...args }));
  if (!error) return { ok: true, data: data as T };
  const m = /^QD:([a-z_]+)/.exec(error.message ?? "");
  if (m) return { ok: false, code: m[1]! };
  console.error(`${fn} failed: ${error.code ?? "?"}`);
  return { ok: false, code: isTrouble(error, status) ? "unreachable" : "unexpected" };
}

export async function verifyTurnstile(token: string, ip: string): Promise<boolean> {
  const check = currentRobotCheck();
  if (!check || !token || token.length > 2048) return false;
  const body = new URLSearchParams({ secret: check.secret, response: token });
  if (ip !== "unknown") body.set("remoteip", ip);
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body, signal: AbortSignal.timeout(8000) });
    const out = (await res.json()) as { success?: boolean };
    return out.success === true;
  } catch {
    return false;
  }
}
