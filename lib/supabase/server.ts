import "server-only";

import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { aiProof, AI_PROOF_HEADER } from "@/lib/auth/ai-proof";
import { fetchWithLimit } from "@/lib/server/trouble";
import { supabaseEnv } from "./env";

/**
 * The signed-in user's client for server components and server actions. It carries the
 * user's session cookie, so every query runs as that user under row-level security.
 */
export async function supabaseServer() {
  const { url, key } = supabaseEnv();
  const jar = await cookies();
  return createServerClient(url, key, {
    global: { fetch: fetchWithLimit },
    db: { retry: false }, // the library would wait for a silent database four times over (D-0288)
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (list) => {
        try {
          for (const c of list) jar.set(c.name, c.value, c.options);
        } catch {
          // Server components cannot set cookies; the proxy refreshes the session instead.
        }
      },
    },
  });
}

/**
 * A client with no session, for the sign-in helpers that run before a session exists
 * (each needs SERVER_RPC_SECRET; decision-log D-0019) and for checking a password
 * without handing the browser a session.
 */
export function supabaseAnon() {
  const { url, key } = supabaseEnv();
  return createClient(url, key, { global: { fetch: fetchWithLimit }, db: { retry: false }, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}

export function serverRpcSecret(): string {
  const s = process.env.SERVER_RPC_SECRET;
  if (!s || s.length < 32) throw new Error("SERVER_RPC_SECRET must be set (32+ characters)");
  return s;
}

/**
 * A client that runs as the holder of one access token: an AI app's token on the AI
 * connector endpoint (LBIT v6.1 §22.3). Never the service role: row-level security and every
 * database check apply exactly as for the user on screen. The proof tells the database that
 * the call came through QuDesk: the same token used anywhere else opens nothing (D-0281).
 */
export function supabaseAs(accessToken: string) {
  const { url, key } = supabaseEnv();
  return createClient(url, key, {
    global: { fetch: fetchWithLimit, headers: { Authorization: `Bearer ${accessToken}`, [AI_PROOF_HEADER]: aiProof(accessToken, serverRpcSecret()) } },
    db: { retry: false },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
