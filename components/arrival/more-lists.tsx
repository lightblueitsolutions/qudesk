"use client";

import { Ellipsis } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/** The lists of the desk that are needed less often, in a small menu beside the others. */
export function MoreLists({ items, onPick }: { items: { id: string; label: string; n: number }[]; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  if (!items.length) return null;
  return (
    <div ref={box} className="relative">
      <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}><Ellipsis size={16} aria-hidden />More</button>
      {open ? (
        <div role="menu" className="absolute top-full right-0 z-30 mt-1 max-h-80 w-64 overflow-y-auto rounded-row border border-line bg-raised p-1 shadow-menu tablet:right-auto tablet:left-0">
          {items.map((x) => (
            <button key={x.id} type="button" role="menuitem" className="qd-menu__item" onClick={() => { setOpen(false); onPick(x.id); }}>
              <span className="min-w-0 flex-1 truncate">{x.label}</span><span className="figures text-ink-3">{x.n}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
