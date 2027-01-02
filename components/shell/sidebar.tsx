"use client";

import { ChevronDown, LogOut, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Avatar } from "@/components/people/avatar";
import { SignOutForm } from "@/components/offline/sign-out-form";
import { MenuLink } from "@/components/shell/menu-link";
import { IconButton } from "@/components/ui/icon-button";
import { useSingleKeys } from "@/components/ui/single-keys";
import type { MenuFold, MenuState } from "@/lib/context/types";
import { isHere } from "@/lib/nav/here";
import type { Menu, NavLink } from "@/lib/nav/menu";
import type { WorkspaceItem } from "@/lib/nav/workspaces";
import { NavIcon } from "./nav-icon";

export interface SidebarProps {
  menu: Menu;
  homeHref: string;
  subtitle: string;
  settings: NavLink;
  /** Fixed item just above Settings (Central dashboard, D-0230). */
  pinned?: NavLink | null;
  profile: { name: string; role: string; avatarUrl: string | null; fullName: string };
  state: MenuState;
}

/** The top bar's menu button (phones) opens the drawer, and its fold button folds the menu, with these window events (v6.1 §9.1). */
export const MENU_OPEN_EVENT = "qd:menu-open";
export const MENU_FOLD_EVENT = "qd:menu-fold";
const PHONE = "(max-width: 767.98px)";
const subscribePhone = (cb: () => void) => {
  const m = window.matchMedia(PHONE);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};
const keep = (name: string, value: string) => { document.cookie = `${name}=${value}; path=/; max-age=31536000; samesite=lax`; };

function isTextField(el: Element | null) {
  return !!el && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el as HTMLElement).isContentEditable);
}

/**
 * Left menu (ux-spec §4.1–4.5, §4.8, D-0490): groups that open and shut, each on its own. Header and footer never scroll; the
 * list does. The fold and the shut groups live in cookies, so the server draws the menu as the person left it.
 * Under 768 px the menu is a drawer (v6.1 §9.1): hidden until the top bar's menu button opens
 * it; a link, the close button, the scrim or Esc closes it. Closed, it is inert (no tab stops).
 */
export function Sidebar({ menu, homeHref, subtitle, settings, pinned, profile, state }: SidebarProps) {
  const keys = useSingleKeys();
  const path = usePathname();
  const inSettings = isHere(["/settings"], path);
  const [fold, setFold] = useState<Record<"main" | "settings", MenuFold>>({ main: state.main, settings: state.settings });
  const [shut, setShut] = useState<string[]>(state.shut);
  const [open, setOpen] = useState(false);
  const isPhone = useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE).matches, () => false);
  const side = useRef<HTMLElement>(null);

  // What the person sees now decides what the button does, whether they chose it or the screen did.
  const toggle = useCallback(() => {
    const next: MenuFold = (side.current?.offsetWidth ?? 0) > 100 ? "fold" : "wide";
    const where = inSettings ? "settings" : "main";
    keep(where === "main" ? "qd_nav" : "qd_nav_settings", next === "fold" ? "collapsed" : "expanded");
    setFold((f) => ({ ...f, [where]: next }));
  }, [inSettings]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
      if (keys && e.key === "[" && !e.metaKey && !e.ctrlKey && !e.altKey && !isTextField(document.activeElement)) { e.preventDefault(); toggle(); }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(MENU_OPEN_EVENT, onOpen);
    window.addEventListener(MENU_FOLD_EVENT, toggle);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(MENU_OPEN_EVENT, onOpen);
      window.removeEventListener(MENU_FOLD_EVENT, toggle);
    };
  }, [toggle, keys]);
  useEffect(() => {
    if (open && isPhone) side.current?.querySelector<HTMLElement>("a, button")?.focus();
  }, [open, isPhone]);

  const flip = (id: string) => {
    const next = shut.includes(id) ? shut.filter((s) => s !== id) : [...shut, id];
    keep("qd_nav_shut", next.join("."));
    setShut(next);
  };
  const group = (id: string, label: string, items: ReactNode, here: boolean, type = false, out = false) => (
    <div key={id} data-shut={out}>
      <button type="button" className={type ? "qd-side__type" : "qd-side__group"} aria-expanded={!shut.includes(id)} data-here={here && shut.includes(id)} onClick={() => flip(id)}>
        <span className="min-w-0 truncate">{label}</span><ChevronDown size={14} aria-hidden />
      </button>
      <div data-shut={shut.includes(id)}>{items}</div>
    </div>
  );
  const item = (i: NavLink, testId?: string) => (
    <MenuLink key={i.id} href={i.href} title={i.label} aria-current={isHere(i.paths, path) ? "page" : undefined} className="qd-side__item" data-testid={testId}>
      <NavIcon name={i.icon} /><span className="qd-side__words min-w-0 truncate">{i.label}</span>
    </MenuLink>
  );
  const links = (g: { id: string; label: string; items: NavLink[] }) => (g.items.length ? group(g.id, g.label, g.items.map((i) => item(i)), g.items.some((i) => isHere(i.paths, path))) : null);

  return (
    <>
    {open && isPhone ? <div className="qd-drawer-scrim" aria-hidden onClick={() => setOpen(false)} data-testid="menu-scrim" /> : null}
    <nav
      ref={side}
      aria-label="Main menu"
      data-open={open && isPhone}
      inert={isPhone && !open}
      onClick={(e) => { if (isPhone && (e.target as Element).closest("a")) setOpen(false); }}
      data-fold={inSettings ? fold.settings : fold.main}
      data-settings={inSettings}
      data-testid="sidebar"
      className="qd-side"
    >
      <div className="qd-side__brand">
        <MenuLink href={homeHref} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-control" title="QuDesk, Home" data-testid="logo">
          {/* eslint-disable-next-line @next/next/no-img-element -- static SVG asset from the design system */}
          <img src="/brand/qudesk-icon.svg" alt="" width={30} height={30} className="size-7.5 shrink-0" />
          <span className="qd-side__words flex min-w-0 flex-col">
            <span className="text-h3 leading-4 font-bold text-ink">QuDesk</span>
            <span className="truncate text-caption text-ink-3" title={subtitle}>{subtitle}</span>
          </span>
        </MenuLink>
        <IconButton label="Close menu" className="tablet:hidden" onClick={() => setOpen(false)}><X size={18} /></IconButton>
      </div>

      <div className="qd-side__nav" data-testid="sidebar-nav">
        {links(menu.overview)}
        {menu.counters.groups.length ? group(menu.counters.id, menu.counters.label, <Counters groups={menu.counters.groups} path={path} group={group} />, menu.counters.groups.some((g) => g.items.some((i) => isHere([i.href], path)))) : null}
        {links(menu.planning)}
        {links(menu.reports)}
      </div>

      <div className="qd-side__foot">
        {pinned ? item(pinned, "central-link") : null}
        {item(settings)}
        <div className="qd-side__row flex items-center gap-1" data-testid="profile-row">
          <MenuLink href="/profile" title="My profile" className="qd-side__me">
            <Avatar url={profile.avatarUrl} name={profile.fullName} className="size-8 text-caption" />
            <span className="qd-side__words flex min-w-0 flex-col">
              <span className="truncate text-body leading-4.5 font-semibold text-ink" data-testid="profile-name">{profile.name}</span>
              <span className="truncate text-caption text-ink-3">{profile.role}</span>
            </span>
          </MenuLink>
          <SignOutForm>
            <IconButton type="submit" label="Sign out" data-testid="sign-out"><LogOut size={16} /></IconButton>
          </SignOutForm>
        </div>
      </div>
    </nav>
    </>
  );
}

/** The counters under their types. More than twelve get a box to find one by name; the folded menu has no box and shows them all. */
function Counters({ groups, path, group }: { groups: Menu["counters"]["groups"]; path: string; group: (id: string, label: string, items: ReactNode, here: boolean, type?: boolean, out?: boolean) => ReactNode }) {
  const [filter, setFilter] = useState("");
  const many = groups.reduce((n, g) => n + g.items.length, 0) > 12;
  const out = (i: WorkspaceItem) => filter !== "" && !i.label.toLowerCase().includes(filter.toLowerCase());
  const row = (i: WorkspaceItem, sub: boolean) => (
    <MenuLink key={i.id} data-shut={out(i)} href={i.href} title={`${i.label} · ${i.sub}`} aria-current={isHere([i.href], path) ? "page" : undefined} className={`qd-side__item${sub ? " qd-side__item--sub" : ""}`}>
      <NavIcon name={i.icon} />
      <span className="qd-side__code" aria-hidden>{i.code}</span>
      <span className="qd-side__words min-w-0 truncate">{i.label}</span>
      {i.count ? <span className="qd-side__count" title="Waiting">{i.count}</span> : null}
    </MenuLink>
  );
  return (
    <>
      {many ? <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter workspaces" aria-label="Filter workspaces" className="qd-input qd-side__words my-1" /> : null}
      {groups.map((g) => {
        if (g.label === null) return g.items.map((i) => row(i, false));
        return group(g.id, g.label, g.items.map((i) => row(i, true)), g.items.some((i) => isHere([i.href], path)), true, g.items.every(out));
      })}
    </>
  );
}
