"use client";

import { ArrowLeft, ChevronDown, Search, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { SETTINGS_MENU_GROUPS, SETTINGS_MENU_HEADS, type SettingsSection } from "@/lib/nav/settings";

/**
 * Settings menu (v6 §8, D-0155, D-0490): a search box, then the three headings (Master Settings, Rule Settings, Audit
 * Trail); under each, groups that fold open to their screens. It stands beside the screen from 768 px. On a phone the
 * screen has the whole width, and a line on top opens the menu over it. Only screens the user may view are passed in,
 * so empty groups and headings never show. Labels are fixed English (v6 §8.2).
 */
export function SettingsSubNav({ sections, active }: { sections: SettingsSection[]; active: string }) {
  const [q, setQ] = useState("");
  /** Phones only: the menu lies over the screen. */
  const [over, setOver] = useState(false);
  const menu = useRef<HTMLElement>(null);
  useEffect(() => { menu.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" }); }, [over]);
  const opener = useRef<HTMLButtonElement>(null);
  const shut = () => { setOver(false); opener.current?.focus(); };
  useEffect(() => { if (over) (menu.current?.querySelector<HTMLElement>("[aria-current]") ?? menu.current?.querySelector<HTMLElement>("a, button"))?.focus(); }, [over]);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const term = q.trim().toLowerCase();

  const tree = useMemo(() => SETTINGS_MENU_HEADS.map((h) => ({
    ...h,
    groups: SETTINGS_MENU_GROUPS.filter((g) => g.head === h.id).map((g) => ({
      ...g,
      items: sections.filter((s) => s.group === g.id && (!term || s.label.toLowerCase().includes(term) || g.name.toLowerCase().includes(term))),
    })).filter((g) => g.items.length),
  })).filter((h) => h.groups.length), [sections, term]);

  const toggle = (id: string) => setClosed((c) => {
    const n = new Set(c);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  return (
    <>
      <button ref={opener} type="button" className="qd-setbar" aria-expanded={over} onClick={() => setOver(true)}><ArrowLeft size={16} aria-hidden />All settings</button>
      <nav ref={menu} aria-label="Settings" data-testid="settings-menu" data-open={over} className="qd-setnav"
        onKeyDown={(e) => { if (over && e.key === "Escape") { e.stopPropagation(); shut(); } }}
        onBlur={(e) => { if (over && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOver(false); }}
        onClick={(e) => { if ((e.target as Element).closest("a")) setOver(false); }}>
        <div className="flex items-center gap-2">
          <span className="qd-find flex-1">
            <Search size={16} aria-hidden />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search settings" aria-label="Search settings" className="qd-input" />
          </span>
          <button type="button" className="qd-btn qd-btn--ghost qd-btn--icon tablet:hidden" aria-label="Close" onClick={shut}><X size={18} aria-hidden /></button>
        </div>
        {tree.length === 0 ? <p className="px-2.5 pt-4 text-small text-ink-3">No screen matches.</p> : null}
        {tree.map((h) => (
          <div key={h.id}>
            <p className="qd-setnav__head">{h.name}</p>
            {h.groups.map((g) => {
              const open = term !== "" || !closed.has(g.id) || g.items.some((s) => s.id === active);
              return (
                <div key={g.id}>
                  <button type="button" onClick={() => toggle(g.id)} aria-expanded={open} className="qd-setnav__group">{g.name}<ChevronDown size={13} aria-hidden /></button>
                  {open ? (
                    <ul>
                      {g.items.map((s) => <li key={s.id}><Link href={`/settings/${s.id}`} aria-current={s.id === active ? "page" : undefined} className="qd-setnav__item">{s.label}</Link></li>)}
                    </ul>
                  ) : null}
                </div>
              );
            })}
          </div>
        ))}
      </nav>
    </>
  );
}
