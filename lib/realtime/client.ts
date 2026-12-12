"use client";

import type { RealtimeClient } from "@supabase/realtime-js";

/**
 * One Realtime socket per browser tab (v6 §13.3 C11). Only the Realtime part of Supabase is
 * loaded, and only when a live screen asks for it, so it stays out of first-load JavaScript.
 * Private channels share one access token, renewed by `authorise` before it expires.
 */
let socket: Promise<RealtimeClient | null> | null = null;
let authorised: Promise<void> | null = null;

export function realtimeSocket(): Promise<RealtimeClient | null> {
  if (socket) return socket;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return Promise.resolve(null);
  socket = import("@supabase/realtime-js").then(({ RealtimeClient }) => {
    const endpoint = new URL("realtime/v1", url.endsWith("/") ? url : `${url}/`);
    endpoint.protocol = endpoint.protocol.replace("http", "ws");
    return new RealtimeClient(endpoint.href, { params: { apikey: key } });
  });
  return socket;
}

/**
 * Sets the signed-in user's Realtime token on the shared socket once, then renews it two
 * minutes before it expires. `fetchToken` is the server action that signs it.
 */
export function authorise(fetchToken: () => Promise<{ ok: boolean; data?: { token: string; expiresAt: number } }>): Promise<void> {
  if (authorised) return authorised;
  const run = async (): Promise<void> => {
    const client = await realtimeSocket();
    const r = await fetchToken();
    if (!client || !r.ok || !r.data) { authorised = null; return; }
    await client.setAuth(r.data.token);
    const wait = Math.max(60_000, r.data.expiresAt - Date.now() - 120_000);
    setTimeout(() => { void run(); }, wait);
  };
  authorised = run();
  return authorised;
}
