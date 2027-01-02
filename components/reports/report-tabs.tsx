"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

/** The reports of one family, beside each other. On a phone they scroll, so the open one is brought into view. */
export function ReportTabs({ items }: { items: { href: string; label: string; open: boolean }[] }) {
  const nav = useRef<HTMLElement>(null);
  const open = items.find((i) => i.open)?.label;
  useEffect(() => {
    const box = nav.current, tab = box?.querySelector<HTMLElement>("[aria-current]");
    if (box && tab) box.scrollLeft = tab.offsetLeft - box.offsetLeft - (box.clientWidth - tab.clientWidth) / 2;
  }, [open]);
  return (
    <nav ref={nav} aria-label="Reports" className="qd-tabs">
      {items.map((i) => <Link key={i.href} href={i.href} aria-current={i.open ? "page" : undefined}>{i.label}</Link>)}
    </nav>
  );
}
