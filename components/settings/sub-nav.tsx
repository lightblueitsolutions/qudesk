"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  Archive, Armchair, BellRing, Bot, Building2, CalendarCheck, CalendarClock, CalendarX, ChevronDown, CreditCard, FileText, Landmark, Languages,
  LayoutGrid, Link as LinkIcon, List, ListOrdered, LogOut, MapPin, Megaphone, MessageSquare, Monitor, Repeat, ScrollText, Search, ShieldCheck,
  SlidersHorizontal, Tag, Type, User, UserRound, Users, Workflow, type LucideIcon,
} from "lucide-react";
import { SETTINGS_MENU_GROUPS, SETTINGS_MENU_HEADS, type SettingsSection } from "@/lib/nav/settings";
import type { ScreenIcon } from "@/lib/settings/screens";

const ICONS: Record<ScreenIcon, LucideIcon> = {
  "building-2": Building2, users: Users, languages: Languages, list: List, megaphone: Megaphone, "calendar-clock": CalendarClock,
  "sliders-horizontal": SlidersHorizontal, "message-square": MessageSquare, "shield-check": ShieldCheck, landmark: Landmark,
  "credit-card": CreditCard, "map-pin": MapPin, user: User, type: Type, "file-text": FileText, link: LinkIcon, "calendar-x": CalendarX,
  tag: Tag, armchair: Armchair, "layout-grid": LayoutGrid, "user-round": UserRound, workflow: Workflow, monitor: Monitor, repeat: Repeat,
  archive: Archive, "list-ordered": ListOrdered, "bell-ring": BellRing, "log-out": LogOut, "calendar-check": CalendarCheck, "scroll-text": ScrollText, bot: Bot,
};

/**
 * Settings menu (v6 §8, D-0155). From 1280 px: a search box, then the three headings (Master
 * Settings, Rule Settings, Audit Trail); under each, groups with an icon tile that fold open
 * to their screens along a tree line. Only screens the user may view are passed in, so empty
 * groups and headings never show. Narrower screens get one grouped picker above the screen,
 * so the screen keeps the full width (D-0107). Labels are fixed English (v6 §8.2).
 */
export function SettingsSubNav({ sections, active }: { sections: SettingsSection[]; active: string }) {
  const router = useRouter();
  const [q, setQ] = useState("");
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
    <div className="min-w-0 desktop:sticky desktop:top-0 desktop:self-start">
      {/* Below 1280 px: one picker, grouped the same way. */}
      <div className="desktop:hidden">
      <label className="qd-field">
        <span className="sr-only">Settings screen</span>
        <select className="qd-input" value={active} onChange={(e) => router.push(`/settings/${e.target.value}`)}>
          {SETTINGS_MENU_HEADS.map((h) => SETTINGS_MENU_GROUPS.filter((g) => g.head === h.id).map((g) => {
            const items = sections.filter((s) => s.group === g.id);
            return items.length ? (
              <optgroup key={g.id} label={`${h.name} · ${g.name}`}>
                {items.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </optgroup>
            ) : null;
          }))}
        </select>
      </label>
      </div>

      <nav aria-label="Settings" data-testid="settings-menu"
        className="hidden desktop:flex desktop:max-h-[calc(100dvh-7rem)] desktop:flex-col desktop:gap-3 desktop:overflow-y-auto desktop:rounded-panel desktop:border desktop:border-line desktop:bg-surface desktop:p-3">
        <label className="relative block">
          <span className="sr-only">Search settings</span>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-4" aria-hidden />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search settings" className="qd-input" style={{ paddingLeft: "2rem" }} />
        </label>
        {tree.length === 0 ? <p className="px-2 text-small text-ink-3">No screen matches.</p> : null}
        {tree.map((h) => (
          <div key={h.id} className="flex flex-col gap-1">
            <p className="px-2 pt-1 text-caption font-semibold uppercase tracking-wide text-ink-3">{h.name}</p>
            {h.groups.map((g) => {
              const Icon = ICONS[g.icon];
              const open = term !== "" || !closed.has(g.id) || g.items.some((s) => s.id === active);
              return (
                <div key={g.id}>
                  <button type="button" onClick={() => toggle(g.id)} aria-expanded={open}
                    className="flex w-full items-center gap-2.5 rounded-control px-2 py-1.5 text-left text-table font-semibold text-ink hover:bg-hover">
                    <span className="grid size-7 shrink-0 place-items-center rounded-control bg-brand-subtle text-brand-text" aria-hidden>
                      <Icon className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1 truncate">{g.name}</span>
                    <ChevronDown className={`size-4 shrink-0 text-ink-4 transition-transform ${open ? "" : "-rotate-90"}`} aria-hidden />
                  </button>
                  {open ? (
                    <ul className="ml-[1.375rem] mt-0.5 flex flex-col border-l border-line pl-2">
                      {g.items.map((s) => {
                        const on = s.id === active;
                        return (
                          <li key={s.id} className="relative">
                            <span className="absolute -left-2 top-1/2 h-px w-1.5 bg-line" aria-hidden />
                            <Link href={`/settings/${s.id}`} aria-current={on ? "page" : undefined}
                              className={`flex items-center whitespace-nowrap rounded-control px-2.5 py-1.5 text-table ${on ? "bg-brand-subtle font-semibold text-brand-text" : "text-ink-2 hover:bg-hover hover:text-ink"}`}>
                              {s.label}
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </div>
              );
            })}
          </div>
        ))}
      </nav>
    </div>
  );
}
