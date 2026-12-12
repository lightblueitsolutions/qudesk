"use client";

import { Menu } from "lucide-react";
import { MENU_OPEN_EVENT } from "./sidebar";

/** Phones only (v6.1 §9.1): opens the menu drawer. Hidden from 768 px, where the menu is always shown. */
export function MenuButton() {
  return (
    <button type="button" aria-label="Open menu" data-testid="menu-button"
      onClick={() => window.dispatchEvent(new Event(MENU_OPEN_EVENT))}
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-control text-ink-2 hover:bg-hover hover:text-ink tablet:hidden">
      <Menu size={20} strokeWidth={1.75} />
    </button>
  );
}
