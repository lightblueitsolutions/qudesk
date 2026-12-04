"use client";

import { useEffect, useState } from "react";

const POLL_MS = 60_000;

/**
 * New-version banner (07 §3.4, ux-spec §4.9). Polls /api/version every minute and
 * compares with the commit this bundle was built from. The poll never counts as user
 * activity (the route does not touch the session). Not dismissible.
 */
export function VersionBanner({ builtSha }: { builtSha: string }) {
  const [stale, setStale] = useState(false);

  useEffect(() => {
    if (builtSha === "local") return;
    let cancelled = false;
    const check = async () => {
      try {
        const res = await fetch(`/api/version?t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) return;
        const { sha } = (await res.json()) as { sha?: string };
        if (!cancelled && sha && sha !== builtSha) setStale(true);
      } catch {
        // Offline or the deploy is mid-swap: try again next minute.
      }
    };
    void check();
    const id = setInterval(check, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [builtSha]);

  if (!stale) return null;
  return (
    <div role="status" className="flex h-10 shrink-0 items-center justify-center gap-3 border-b border-line bg-info-bg px-6 text-table text-info">
      <span>A new version of QuDesk is ready.</span>
      <button type="button" className="qd-btn qd-btn--primary qd-btn--sm" onClick={() => window.location.reload()}>
        Reload now
      </button>
    </div>
  );
}
