"use client";

import { useSyncExternalStore } from "react";

function subscribe(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

/**
 * Live status chip (ux-spec §4.6 item 3). Phase 0 shows the network state; the realtime
 * channel state ("Reconnecting") is wired in with live updates.
 */
export function LiveStatus() {
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
  return (
    <span
      className="inline-flex h-8 items-center gap-2 rounded-control border border-line px-2.5 text-small text-ink-2"
      title={online ? "Connected" : "No network"}
      data-testid="live-status"
    >
      <span className={`size-2 rounded-full ${online ? "bg-link-ok ring-3 ring-ok-bg" : "bg-link-down"}`} aria-hidden />
      {online ? "Live" : "Offline"}
    </span>
  );
}
