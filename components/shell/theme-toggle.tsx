"use client";

import { Moon, Sun } from "lucide-react";
import { useState, useTransition } from "react";
import { setThemeAction } from "@/lib/theme/actions";
import type { Theme } from "@/lib/context/types";

/** Light/dark switch (ux-spec §4.6 item 6), a line of the profile menu. Switches at once and saves the choice. */
export function ThemeToggle({ initial }: { initial: Theme }) {
  const [theme, setTheme] = useState<Theme>(initial);
  const [, startTransition] = useTransition();
  const next: Theme = theme === "light" ? "dark" : "light";
  return (
    <button type="button" className="qd-menu__item"
      onClick={() => {
        document.documentElement.dataset.theme = next;
        setTheme(next);
        startTransition(() => void setThemeAction(next));
      }}>
      {theme === "light" ? <Moon size={16} aria-hidden /> : <Sun size={16} aria-hidden />}
      {theme === "light" ? "Switch to dark" : "Switch to light"}
    </button>
  );
}
