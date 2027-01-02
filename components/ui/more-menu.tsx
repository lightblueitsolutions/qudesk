"use client";

import { Ellipsis } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

/** The actions of a page that are needed less often, in a small menu. Its items close it. */
export function MoreMenu({ children, label = "More", small, row, side = "right", testId }: { children: ReactNode; label?: string; small?: boolean; /** In a table: only the dots, and the menu lies over the table, not inside its scrolling. */ row?: boolean; side?: "left" | "right"; testId?: string }) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); box.current?.querySelector("button")?.focus(); } };
    const close = () => setOpen(false);
    if (row) window.addEventListener("scroll", close, true);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); window.removeEventListener("scroll", close, true); };
  }, [open, row]);
  const items = () => [...(box.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])];
  useEffect(() => { if (open) items()[0]?.focus({ preventScroll: true }); }, [open]);
  /** Up, Down, Home and End walk through the lines, as in every menu. */
  const walk = (e: KeyboardEvent<HTMLDivElement>) => {
    const all = items();
    const i = all.indexOf(document.activeElement as HTMLElement);
    const to = e.key === "ArrowDown" ? (i + 1) % all.length : e.key === "ArrowUp" ? (i - 1 + all.length) % all.length : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : null;
    if (to === null) { if (e.key === "Tab") setOpen(false); return; }
    e.preventDefault();
    e.stopPropagation();
    all[to]?.focus();
  };
  const press = () => {
    const r = box.current?.getBoundingClientRect();
    if (row && r) setAt({ top: Math.min(r.bottom + 4, window.innerHeight - 120), left: Math.max(8, Math.min(r.right, document.documentElement.clientWidth - 8) - 256) });
    setOpen((o) => !o);
  };
  return (
    <div ref={box} className="relative">
      <button type="button" className={`qd-btn ${row ? "qd-btn--ghost qd-btn--sm qd-btn--icon" : small ? "qd-btn--ghost qd-btn--sm" : "qd-btn--secondary"}`} aria-label={row ? label : undefined} aria-haspopup="menu" aria-expanded={open} data-testid={testId} onClick={press}><Ellipsis size={16} aria-hidden />{row ? null : label}</button>
      {open ? (
        <div role="menu" style={row && at ? at : undefined} className={`${row ? "fixed" : "absolute top-full mt-1"} z-30 max-h-80 w-64 overflow-y-auto rounded-row border border-line bg-raised p-1 shadow-menu ${row ? "" : side === "left" ? "right-0 tablet:right-auto tablet:left-0" : "right-0"}`} onKeyDown={walk}
          // Back to the button first: what an item opens then gives the focus back to it when it closes.
          onClickCapture={() => box.current?.querySelector("button")?.focus({ preventScroll: true })} onClick={() => setOpen(false)}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
