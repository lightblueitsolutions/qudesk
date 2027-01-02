"use client";

import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore, useTransition } from "react";

function subscribe(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

/**
 * Refresh (07 §3.4, LBIT Part C §4): re-reads the page's data without a full reload. In the top bar the button carries the
 * live state (ux-spec §4.6 item 3), a dot and a word (the word alone from 1440 px while all is well), so the two take one place (D-0490). `row`: as a line of the profile menu, on a phone.
 */
export function RefreshButton({ row = false }: { row?: boolean }) {
  const router = useRouter();
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
  const [pending, startTransition] = useTransition();
  const [spin, setSpin] = useState(0);
  const refresh = () => {
    setSpin((n) => n + 1);
    startTransition(() => router.refresh());
  };
  const icon = <RefreshCw key={spin} size={row ? 16 : 14} className={spin ? "animate-spin-once" : ""} aria-hidden />;
  if (row) return <button type="button" className="qd-menu__item" aria-busy={pending} onClick={refresh}>{icon}Refresh</button>;
  return (
    <button type="button" className="qd-btn qd-btn--ghost max-tablet:hidden" title={`Refresh. ${online ? "Connected" : "No network"}`} aria-busy={pending} onClick={refresh}>
      <span className={`size-2 rounded-full ${online ? "bg-link-ok" : "bg-link-down"}`} aria-hidden />
      <span data-testid="live-status" className={online ? "max-wide:sr-only" : "font-semibold text-bad"}>{online ? "Live" : "Offline"}</span>
      <span className="sr-only">Refresh</span>
      {icon}
    </button>
  );
}
