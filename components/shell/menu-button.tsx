"use client";

import { Menu, PanelLeft } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { MENU_FOLD_EVENT, MENU_OPEN_EVENT } from "./sidebar";

/** Phones only (v6.1 §9.1): opens the menu drawer. Hidden from 768 px, where the menu is always shown. */
export function MenuButton() {
  return (
    <IconButton label="Open menu" data-testid="menu-button" className="tablet:hidden" onClick={() => window.dispatchEvent(new Event(MENU_OPEN_EVENT))}>
      <Menu size={18} />
    </IconButton>
  );
}

/** From 768 px: folds the menu to icons and opens it again. It stands in the top bar, so it is there in both states. */
export function FoldButton({ shortcut }: { shortcut: boolean }) {
  return (
    <IconButton label={`Open or fold the menu${shortcut ? " ([)" : ""}`} data-testid="collapse" className="max-tablet:hidden" onClick={() => window.dispatchEvent(new Event(MENU_FOLD_EVENT))}>
      <PanelLeft size={16} />
    </IconButton>
  );
}
