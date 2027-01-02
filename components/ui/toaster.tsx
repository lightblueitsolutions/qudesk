"use client";

import { X } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";
import { dismissToast, readToasts, watchToasts, type Toast } from "@/lib/ui/toast";

const NONE: readonly Toast[] = [];

function One({ t }: { t: Toast }) {
  useEffect(() => {
    if (t.tone === "bad") return; // a fault stays until it is read
    const h = setTimeout(() => dismissToast(t.id), 4000);
    return () => clearTimeout(h);
  }, [t]);
  return (
    <div className="pointer-events-auto flex items-center gap-3.5 rounded-row bg-inverse py-2.5 pr-3 pl-4 font-medium text-ink-inverse shadow-toast" role={t.tone === "bad" ? "alert" : "status"} data-testid="toast">
      <span className="text-body">{t.text}</span>
      {t.retry ? <button type="button" className="h-7 rounded-sm bg-ink-inverse/20 px-2.5 font-semibold" onClick={() => { dismissToast(t.id); t.retry!(); }}>Try again</button> : null}
      <button type="button" className="inline-flex size-6 items-center justify-center" aria-label="Close" onClick={() => dismissToast(t.id)}><X size={14} aria-hidden /></button>
    </div>
  );
}

/** The layer for short messages, above everything and never in the way of the page (v8.1 §25.2). */
export function Toaster() {
  const toasts = useSyncExternalStore(watchToasts, readToasts, () => NONE);
  if (!toasts.length) return null;
  return <div className="pointer-events-none fixed inset-x-3 top-auto bottom-5 z-[var(--z-toast)] m-0 flex w-auto flex-col items-center gap-2 overflow-visible border-0 bg-transparent p-0" popover="manual" ref={(el) => { if (el && !el.matches(":popover-open")) el.showPopover(); }}>{toasts.map((t) => <One key={t.id} t={t} />)}</div>;
}
