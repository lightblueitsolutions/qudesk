"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** The safety re-read (06 §3, v6 §13.3 A21): every `ms` while the page is visible, never more often than 20 s. */
export const SAFETY_REFRESH_MS = 20_000;

export function useSafetyRefresh(ms = SAFETY_REFRESH_MS) {
  const router = useRouter();
  useEffect(() => {
    if (ms <= 0) return; // 0 = no timed re-read (the shell's settings listener)
    const tick = () => { if (document.visibilityState === "visible") router.refresh(); };
    const h = setInterval(tick, ms);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(h); document.removeEventListener("visibilitychange", tick); };
  }, [router, ms]);
}
