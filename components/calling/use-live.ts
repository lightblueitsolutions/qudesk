"use client";

import type { RealtimeChannel } from "@supabase/realtime-js";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { realtimeTokenAction } from "@/lib/calling/actions";
import { SAFETY_REFRESH_MS, useSafetyRefresh } from "@/components/arrival/use-refresh";
import { authorise, realtimeSocket } from "@/lib/realtime/client";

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
    if (!key) return;
    let stopped = false;
    let pending: ReturnType<typeof setTimeout> | null = null;
    const channels: RealtimeChannel[] = [];
    const refresh = () => {
      if (pending) return;
      pending = setTimeout(() => { pending = null; router.refresh(); }, 150);
    };
    (async () => {
      const client = await realtimeSocket();
      if (!client || stopped) return;
      await authorise(realtimeTokenAction);
      if (stopped) return;
      for (const topic of key.split("|")) {
        channels.push(client.channel(topic, { config: { private: true } })
          .on("broadcast", { event: "*" }, (msg) => {
            onMessage.current?.({ topic, kind: String(msg.event), payload: (msg.payload ?? {}) as Record<string, unknown> });
            refresh();
          })
          .subscribe());
      }
    })();
    return () => {
      stopped = true;
      if (pending) clearTimeout(pending);
      void realtimeSocket().then((client) => { for (const ch of channels) void client?.removeChannel(ch); });
    };
  }, [key, router]);
}
