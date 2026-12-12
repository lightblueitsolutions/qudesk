"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { realtimeTokenAction } from "@/app/actions/calling";
import { SAFETY_REFRESH_MS, useSafetyRefresh } from "@/components/arrival/use-refresh";

export interface LiveMessage { topic: string; kind: string; payload: Record<string, unknown> }

/**
 * Live updates (06 §3): joins private Realtime channels that carry only kinds and ids, and
 * re-reads the screen on each message (debounced). The safety re-read runs as well, so a
 * missed message costs at most `safetyMs`.
 */
export function useLive(topics: string[], opts: { safetyMs?: number; onMessage?: (m: LiveMessage) => void } = {}) {
  const router = useRouter();
  useSafetyRefresh(opts.safetyMs ?? SAFETY_REFRESH_MS);
  const onMessage = useRef(opts.onMessage);
  useEffect(() => { onMessage.current = opts.onMessage; });
  const key = [...topics].sort().join("|");

  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anon = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (!url || !anon || !key) return;
    let client: SupabaseClient | null = null;
    let stopped = false;
    let pending: ReturnType<typeof setTimeout> | null = null;
    let renew: ReturnType<typeof setTimeout> | null = null;
    const refresh = () => {
      if (pending) return;
      pending = setTimeout(() => { pending = null; router.refresh(); }, 150);
    };
    const auth = async () => {
      const r = await realtimeTokenAction();
      if (!r.ok || stopped || !client) return;
      await client.realtime.setAuth(r.data.token);
      const wait = Math.max(60_000, r.data.expiresAt - Date.now() - 120_000);
      renew = setTimeout(() => void auth(), wait);
    };
    (async () => {
      client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
      await auth();
      if (stopped) return;
      for (const topic of key.split("|")) {
        client.channel(topic, { config: { private: true } })
          .on("broadcast", { event: "*" }, (msg) => {
            onMessage.current?.({ topic, kind: String(msg.event), payload: (msg.payload ?? {}) as Record<string, unknown> });
            refresh();
          })
          .subscribe();
      }
    })();
    return () => {
      stopped = true;
      if (pending) clearTimeout(pending);
      if (renew) clearTimeout(renew);
      if (client) void client.removeAllChannels();
    };
  }, [key, router]);
}
