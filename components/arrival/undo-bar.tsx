"use client";

import { useEffect, useState } from "react";
import { undoAction } from "@/lib/arrival/actions";

export interface UndoItem { label: string; eventId: string; at: number }

/**
 * The 60-second Undo (03 §15, ux-spec 6.21): shown to the user who acted; Undo writes a
 * reversal event. Ctrl/⌘+Z undoes while the bar is visible.
 */
export function UndoBar({ item, onDone }: { item: UndoItem | null; onDone: (undone: boolean, error?: string) => void }) {
  const [now, setNow] = useState(() => Date.now());
  const [pending, setPending] = useState(false);
  const left = item ? Math.min(60, Math.max(0, 60 - Math.floor((now - item.at) / 1000))) : 0;

  useEffect(() => {
    if (!item) return;
    const h = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(h);
  }, [item]);

  useEffect(() => {
    if (item && left === 0) onDone(false);
  }, [item, left, onDone]);

  async function undo() {
    if (!item || pending) return;
    setPending(true);
    const r = await undoAction(crypto.randomUUID(), item.eventId);
    setPending(false);
    onDone(r.ok, r.ok ? undefined : r.error);
  }

  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z") return;
      if (el && /^(INPUT|TEXTAREA)$/.test(el.tagName)) return;
      e.preventDefault();
      void undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!item || left === 0) return null;
  return (
    <div role="status" className="fixed bottom-5 left-1/2 z-40 flex max-w-[calc(100vw-28px)] -translate-x-1/2 items-center gap-3.5 rounded-row bg-inverse py-2.5 pr-2.5 pl-4 text-ink-inverse shadow-dialog" data-testid="undo-bar">
      <span className="text-body">{item.label}</span>
      <span className="figures text-caption opacity-70">{left}s</span>
      <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm text-ink" onClick={undo} disabled={pending} aria-keyshortcuts="Control+Z">Undo</button>
    </div>
  );
}
