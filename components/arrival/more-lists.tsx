"use client";

import { MoreMenu } from "@/components/ui/more-menu";

/** The lists of the desk that are needed less often, in a small menu beside the others. */
export function MoreLists({ items, onPick }: { items: { id: string; label: string; n: number }[]; onPick: (id: string) => void }) {
  if (!items.length) return null;
  return (
    <MoreMenu small side="left">
      {items.map((x) => (
        <button key={x.id} type="button" role="menuitem" className="qd-menu__item" onClick={() => onPick(x.id)}>
          <span className="min-w-0 flex-1 truncate">{x.label}</span><span className="figures text-ink-3">{x.n}</span>
        </button>
      ))}
    </MoreMenu>
  );
}
