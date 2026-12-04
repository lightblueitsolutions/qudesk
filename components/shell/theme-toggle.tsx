"use client";

import { Moon, Sun } from "lucide-react";
import { useState, useTransition } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { setThemeAction } from "@/app/actions/preferences";
import type { Theme } from "@/lib/context/types";

/** Light/dark switch (ux-spec §4.6 item 6). Switches at once and saves the choice. */
export function ThemeToggle({ initial }: { initial: Theme }) {
  const [theme, setTheme] = useState<Theme>(initial);
  const [, startTransition] = useTransition();
  const next: Theme = theme === "light" ? "dark" : "light";
  return (
    <IconButton
      label={theme === "light" ? "Switch to dark" : "Switch to light"}
      onClick={() => {
        document.documentElement.dataset.theme = next;
        setTheme(next);
        startTransition(() => void setThemeAction(next));
      }}
    >
      {theme === "light" ? <Moon size={18} strokeWidth={1.75} /> : <Sun size={18} strokeWidth={1.75} />}
    </IconButton>
  );
}
