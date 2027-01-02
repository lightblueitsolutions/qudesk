"use client";

import { Monitor } from "lucide-react";
import { useNow } from "@/components/calling/use-now";
import { displayHealth } from "@/lib/derivations/display";
import type { TimeFormat } from "@/lib/time/clock";
import { useDateStyle } from "@/components/ui/date-style";

export interface DisplayHealthRow { id: string; name: string; paired: boolean; paired_at: string | null; last_heartbeat_at: string | null; counter_ids: string[] }

/**
 * The screen health chip in a counter's top bar (03 §12): one chip per TV bound to the
 * counter, recomputed every second from the last heartbeat; the page re-reads on its own.
 */
export function HealthChips({ displays, timeZone, timeFormat, word }: {
  displays: DisplayHealthRow[]; timeZone: string; timeFormat: TimeFormat; word: string;
}) {
  const dateStyle = useDateStyle();
  const now = useNow();
  if (!displays.length) return null;
  return (
    <span className="flex min-w-0 items-center gap-2 overflow-hidden" data-testid="tv-health">
      {displays.map((d) => {
        const h = displayHealth(d, now, timeZone, timeFormat, dateStyle, displays.length > 1 ? d.name : word);
        return (
          <span key={d.id} className={`inline-flex items-center gap-1 whitespace-nowrap ${h.tone === "ok" || h.tone === "neutral" ? "text-ink-3" : h.tone === "warn" ? "text-warn" : "text-bad"}`}>
            <Monitor size={12} aria-hidden />{h.text}
          </span>
        );
      })}
    </span>
  );
}
