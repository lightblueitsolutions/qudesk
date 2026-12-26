"use client";

import { LogOut, PanelLeft } from "lucide-react";
import { MenuLink } from "@/components/shell/menu-link";
import { useSelectedLayoutSegments } from "next/navigation";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { SignOutForm } from "@/components/offline/sign-out-form";
import type { NavEntry, NavLink } from "@/lib/nav/menu";
import type { WorkspaceItem } from "@/lib/nav/workspaces";
import { NavIcon } from "./nav-icon";
import { WorkspacesGroup } from "./workspaces-group";

export interface SidebarProps {
  entries: NavEntry[];
  workspaces?: WorkspaceItem[];
  homeHref: string;
  subtitle: string;
  settings?: { href: string; label: string; icon: "settings" | "user"; segment: string };
  /** Fixed item just above Settings (Central dashboard, D-0230). */
  pinned?: NavLink | null;
  profile: { firstName: string; secondLine: string; secondLineIsId: boolean; avatarUrl: string | null; initials: string };
  initialCollapsed: boolean;
}

const COOKIE = "qd_nav";
/** The top bar's menu button (phones) opens the drawer with this window event (v6.1 §9.1). */
export const MENU_OPEN_EVENT = "qd:menu-open";
const PHONE = "(max-width: 767.98px)";
const subscribePhone = (cb: () => void) => {
  const m = window.matchMedia(PHONE);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};

function isTextField(el: Element | null) {
  return !!el && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el as HTMLElement).isContentEditable);
}

/**
 * Left menu (ux-spec §4.1–4.5, §4.8). Header and footer never scroll; the nav list scrolls
 * on its own. The collapsed state lives in a cookie so the server renders the right width.
 * The active item comes from the route segment during server rendering, so there is no flash.
 * Under 768 px the menu is a drawer (v6.1 §9.1): hidden until the top bar's menu button opens
 * it; a link, the close button, the scrim or Esc closes it. Closed, it is inert (no tab stops).
 */
export function Sidebar({ entries, workspaces = [], homeHref, subtitle, settings, pinned, profile, initialCollapsed }: SidebarProps) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [open, setOpen] = useState(false);
  const isPhone = useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE).matches, () => false);
  // On a phone the drawer always shows labels; the rail is a desktop choice.
  const rail = collapsed && !isPhone;
  const segments = useSelectedLayoutSegments();
  const active = segments.find((s) => !s.startsWith("(")) ?? "";

  const toggle = useCallback(() => {
    setCollapsed((c) => {
      const next = !c;
      document.cookie = `${COOKIE}=${next ? "collapsed" : "expanded"}; path=/; max-age=31536000; samesite=lax`;
      document.documentElement.style.setProperty("--sb-current", next ? "var(--sb-rail)" : "var(--sb-width)");
      return next;
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "[" && !e.metaKey && !e.ctrlKey && !e.altKey && !isTextField(document.activeElement)) {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener(MENU_OPEN_EVENT, onOpen);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener(MENU_OPEN_EVENT, onOpen); window.removeEventListener("keydown", onKey); };
  }, []);
  useEffect(() => {
    if (open && isPhone) document.querySelector<HTMLElement>('[data-testid="sidebar"] a, [data-testid="sidebar"] button')?.focus();
  }, [open, isPhone]);

  const itemBase =
    "relative flex items-center rounded-control text-body font-medium transition-colors duration-[var(--m-fast)] focus-visible:outline-2 focus-visible:outline-offset-1";
  const itemShape = rail ? "mx-auto size-10 justify-center" : "h-10 w-full gap-3 px-2.5";
  const stateClass = (isActive: boolean) =>
    isActive ? "bg-brand-subtle text-brand-text" : "text-ink-2 hover:bg-sunken hover:text-ink";

  return (
    <>
    {open && isPhone ? <div className="qd-drawer-scrim" aria-hidden onClick={() => setOpen(false)} data-testid="menu-scrim" /> : null}
    <nav
      aria-label="Main menu"
      data-open={open && isPhone}
      inert={isPhone && !open}
      onClick={(e) => { if (isPhone && (e.target as Element).closest("a")) setOpen(false); }}
      data-collapsed={rail}
      data-testid="sidebar"
      className="z-[var(--z-side)] flex h-dvh flex-col border-r border-line bg-surface transition-[width] duration-[var(--m-base)]"
      style={{ width: rail ? "var(--sb-rail)" : "var(--sb-width)" }}
    >
      {/* Header */}
      <div className={`flex shrink-0 border-b border-line ${rail ? "flex-col items-center gap-2 py-2.5" : "h-top items-center gap-3 px-3"}`}>
        <MenuLink href={homeHref} className="flex min-w-0 flex-1 items-center gap-3" aria-label={rail ? "QuDesk, Home" : undefined} title="Home" data-testid="logo">
          {/* eslint-disable-next-line @next/next/no-img-element -- static SVG asset from the design system */}
          <img src="/brand/qudesk-icon.svg" alt="" width={32} height={32} className="size-8 shrink-0" />
          {!rail ? (
            <span className="flex min-w-0 flex-col">
              <span className="font-display text-counter leading-5 font-extrabold text-ink">QuDesk</span>
              <span className="truncate text-caption text-ink-3" title={subtitle}>{subtitle}</span>
            </span>
          ) : null}
        </MenuLink>
        <button
          type="button"
          onClick={isPhone ? () => setOpen(false) : toggle}
          aria-label={isPhone ? "Close menu" : rail ? "Expand menu" : "Collapse menu"}
          title={rail ? "Expand menu  [" : "Collapse menu  ["}
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-control text-ink-3 hover:bg-hover hover:text-ink"
          data-testid="collapse"
        >
          <PanelLeft size={18} strokeWidth={1.75} />
        </button>
      </div>

      {/* Navigation: the only part of the sidebar that scrolls */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2.5" data-testid="sidebar-nav">
        <ul className="flex flex-col gap-0.5">
          {entries.map((e) =>
            e.kind === "workspaces" ? (
              <WorkspacesGroup key={e.id} label={e.label} items={workspaces} collapsed={rail} />
            ) : e.kind === "label" ? (
              rail ? (
                <li key={e.id} aria-hidden className="mx-3 my-2 border-t border-line" />
              ) : (
                <li key={e.id} className="pt-3 pb-1 pl-2 text-caption font-medium text-ink-3">{e.label}</li>
              )
            ) : (
              <li key={e.id}>
                <MenuLink
                  href={e.href}
                  title={rail ? e.label : undefined}
                  aria-current={active === e.segment ? "page" : undefined}
                  className={`${itemBase} ${itemShape} ${stateClass(active === e.segment)}`}
                >
                  {active === e.segment && !rail ? (
                    <span aria-hidden className="absolute top-1.5 bottom-1.5 -left-2 w-0.75 bg-brand" />
                  ) : null}
                  <NavIcon name={e.icon} />
                  {!rail ? <span className="min-w-0 flex-1 truncate">{e.label}</span> : null}
                  {!rail && e.count ? (
                    <span className="figures rounded-full border border-line bg-sunken px-1.5 text-caption text-ink-3">{e.count}</span>
                  ) : null}
                </MenuLink>
              </li>
            ),
          )}
        </ul>
      </div>

      {/* Footer: never scrolls */}
      <div className="shrink-0 border-t border-line p-2">
        {pinned ? (
          <MenuLink
            href={pinned.href}
            title={rail ? pinned.label : undefined}
            aria-current={active === pinned.segment ? "page" : undefined}
            className={`${itemBase} ${itemShape} mb-0.5 ${stateClass(active === pinned.segment)}`}
            data-testid="central-link"
          >
            <NavIcon name={pinned.icon} />
            {!rail ? <span className="truncate">{pinned.label}</span> : null}
          </MenuLink>
        ) : null}
        {settings ? (
          <MenuLink
            href={settings.href}
            title={rail ? settings.label : undefined}
            aria-current={active === settings.segment ? "page" : undefined}
            className={`${itemBase} ${itemShape} ${stateClass(active === settings.segment)}`}
          >
            <NavIcon name={settings.icon} />
            {!rail ? <span className="truncate">{settings.label}</span> : null}
          </MenuLink>
        ) : null}

        <div
          className={rail ? "mt-1 flex flex-col items-center gap-1" : "mt-1 flex h-14 items-center gap-2 rounded-panel border border-line bg-sunken p-2"}
          data-testid="profile-row"
        >
          <MenuLink href="/profile" title="My profile" className="flex min-w-0 flex-1 items-center gap-2">
            {profile.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- avatar served resized from storage
              <img src={profile.avatarUrl} alt="" className={`${rail ? "size-9" : "size-9.5"} shrink-0 rounded-full border border-line-strong object-cover`} />
            ) : (
              <span className={`${rail ? "size-9" : "size-9.5"} flex shrink-0 items-center justify-center rounded-full bg-brand-subtle text-small font-semibold text-brand-text`} aria-hidden>
                {profile.initials}
              </span>
            )}
            {!rail ? (
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-body font-semibold text-ink" data-testid="profile-first-name">{profile.firstName}</span>
                <span className={`truncate text-caption text-ink-3 ${profile.secondLineIsId ? "figures font-medium" : ""}`}>{profile.secondLine}</span>
              </span>
            ) : null}
          </MenuLink>
          <SignOutForm>
            <button
              type="submit"
              aria-label="Sign out"
              title="Sign out"
              data-testid="sign-out"
              className="inline-flex size-8 items-center justify-center rounded-control border border-transparent text-bad hover:border-bad hover:bg-bad-bg"
            >
              <LogOut size={18} strokeWidth={1.75} />
            </button>
          </SignOutForm>
        </div>
      </div>
    </nav>
    </>
  );
}
