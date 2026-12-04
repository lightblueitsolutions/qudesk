import type { ButtonHTMLAttributes, ReactNode } from "react";

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  children: ReactNode;
  tone?: "default" | "danger";
}

/** 32 px icon-only button with an accessible name and a native tooltip (ux-spec §6.3). */
export function IconButton({ label, children, tone = "default", className = "", ...rest }: IconButtonProps) {
  const toneClass =
    tone === "danger"
      ? "text-bad hover:bg-bad-bg hover:border-bad"
      : "text-ink-2 hover:bg-hover hover:text-ink";
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`inline-flex size-8 shrink-0 items-center justify-center rounded-control border border-transparent transition-colors duration-[var(--m-fast)] ${toneClass} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
