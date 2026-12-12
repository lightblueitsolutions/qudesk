"use client";

import { useEffect, useState } from "react";
import { isNewBuild, VERSION_POLL_MS } from "@/lib/version/update";

/**
 * Watches /api/version and returns true once a newer deployment is live. Checks on load,
 * every minute while the tab is visible, and whenever the tab comes back into view or the network returns. The
 * poll never touches the session, so it does not count as user activity.
 */
export function useNewVersion(builtSha: string): boolean {
  const [stale, setStale] = useState(false);

  useEffect(() => {
    if (builtSha === "local" || stale) return;
    let cancelled = false;
    let inFlight = false;
    const check = async () => {
      // Never in a hidden tab (v6 §13.3 A21): the visibility listener checks again on return.
      if (inFlight || !navigator.onLine || document.visibilityState !== "visible") return;
      inFlight = true;
      try {
        const res = await fetch(`/api/version?t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) return;
        const { sha } = (await res.json()) as { sha?: string };
        if (!cancelled && isNewBuild(builtSha, sha)) setStale(true);
      } catch {
        // Offline or the deploy is mid-swap: try again on the next tick.
      } finally {
        inFlight = false;
      }
    };
    const onVisible = () => { if (document.visibilityState === "visible") void check(); };
    void check();
    const id = window.setInterval(check, VERSION_POLL_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    window.addEventListener("online", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("online", onVisible);
    };
  }, [builtSha, stale]);

  return stale;
}
