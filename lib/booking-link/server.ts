import "server-only";

import { headers } from "next/headers";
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
  const { data, error } = await supabaseAnon().rpc(fn, { p_secret: serverRpcSecret(), ...args });
  if (!error) return { ok: true, data: data as T };
  const m = /^QD:([a-z_]+)/.exec(error.message ?? "");
  if (m) return { ok: false, code: m[1]! };
  console.error(`${fn} failed: ${error.code ?? "?"}`);
  return { ok: false, code: "unexpected" };
}

// Cloudflare's documented test keys (always pass) stand in until the owner's keys exist.
const TEST_SITE_KEY = "1x00000000000000000000AA";
const TEST_SECRET = "1x0000000000000000000000000000000AA";

export const turnstileSiteKey = () => process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || TEST_SITE_KEY;

export async function verifyTurnstile(token: string, ip: string): Promise<boolean> {
  if (!token || token.length > 2048) return false;
  const body = new URLSearchParams({ secret: process.env.TURNSTILE_SECRET_KEY || TEST_SECRET, response: token });
  if (ip !== "unknown") body.set("remoteip", ip);
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body, signal: AbortSignal.timeout(8000) });
    const out = (await res.json()) as { success?: boolean };
    return out.success === true;
  } catch {
    return false;
  }
}
