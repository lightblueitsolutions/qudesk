"use client";

import { ChevronDown } from "lucide-react";
import { MenuLink } from "@/components/shell/menu-link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type { WorkspaceItem } from "@/lib/nav/workspaces";
import { NavIcon } from "./nav-icon";

const KEY = "qd.nav.ws";

/**
 * The Workspaces group (ux-spec 4.4): a toggling header, then one two-line sub-item per
 * workspace on a tree line; collapsed, each sub-item is a tile with its code. The open
 * state is remembered per device.
 */
export function WorkspacesGroup({ label, items, collapsed }: { label: string; items: WorkspaceItem[]; collapsed: boolean }) {
  const path = usePathname();
  const [open, setOpen] = useState(true);
  const [filter, setFilter] = useState("");
  useEffect(() => {
    const stored = window.localStorage.getItem(KEY);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the per-device choice once after hydration
    if (stored === "closed") setOpen(false);
  }, []);
  const toggle = () => {
    setOpen((o) => {
      window.localStorage.setItem(KEY, o ? "closed" : "open");
      return !o;
    });
  };
  const activeId = items.find((i) => path === i.href || path.startsWith(`${i.href}/`))?.id;
  const shown = filter ? items.filter((i) => i.label.toLowerCase().includes(filter.toLowerCase())) : items;
  const headerActive = !open && !!activeId;

  if (collapsed) {
    return (
      <>
        {items.map((i) => (
          <li key={i.id}>
            <MenuLink href={i.href} title={`${i.label} · ${i.sub}`} aria-current={activeId === i.id ? "page" : undefined}
              className={`mx-auto flex size-10 items-center justify-center rounded-control font-mono text-caption font-semibold ${activeId === i.id ? "bg-brand-subtle text-brand-text" : "text-ink-2 hover:bg-sunken hover:text-ink"}`}>
              {i.code}
            </MenuLink>
          </li>
        ))}
      </>
    );
  }
  return (
    <li>
      <button type="button" onClick={toggle} aria-expanded={open}
        className={`relative flex h-10 w-full items-center gap-3 rounded-control px-2.5 text-body font-medium ${headerActive ? "bg-brand-subtle text-brand-text" : "text-ink-2 hover:bg-sunken hover:text-ink"}`}>
        <NavIcon name="layers" />
        <span className="min-w-0 flex-1 truncate text-left">{label}</span>
        <ChevronDown size={16} aria-hidden className={`transition-transform duration-[var(--m-base)] ${open ? "rotate-180" : ""}`} />
      </button>
      {open ? (
        <ul className="mt-0.5 ml-4 flex flex-col gap-0.5 border-l border-line pl-2.5">
          {items.length > 12 ? (
            <li><input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter workspaces" aria-label="Filter workspaces" className="qd-input h-8 w-full" /></li>
          ) : null}
          {shown.map((i) => (
            <li key={i.id}>
              <MenuLink href={i.href} aria-current={activeId === i.id ? "page" : undefined}
                className={`flex min-h-11.5 items-center gap-2.5 rounded-control px-2 py-1 ${activeId === i.id ? "bg-brand-subtle" : "hover:bg-sunken"}`}>
                <NavIcon name={i.icon} size={16} className={activeId === i.id ? "text-brand-text" : "text-ink-3"} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className={`truncate text-table ${activeId === i.id ? "font-medium text-brand-text" : "text-ink-2"}`}>{i.label}</span>
                  <span className="truncate text-caption text-ink-3">{i.sub}</span>
                </span>
                {i.count ? <span className="figures rounded-full border border-line bg-sunken px-1.5 text-caption text-ink-3">{i.count}</span> : null}
              </MenuLink>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
