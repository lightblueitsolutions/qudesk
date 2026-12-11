"use client";

import { CalendarSearch } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef } from "react";

const dateHref = (view: string, d: string) => `/shifts?view=${view}&date=${d}`; // words-ok: route path, not interface text

/** Jump the Shifts board to any date (D-0133): a native date picker behind a small button. */
export function DateJump({ view, date }: { view: "week" | "day" | "list"; date: string }) {
  const router = useRouter();
  const ref = useRef<HTMLInputElement>(null);
  return (
    <span className="relative inline-flex">
      <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" style={{ padding: 0, width: 32 }} aria-label="Go to a date" title="Go to a date"
        onClick={() => { const el = ref.current; if (!el) return; if (typeof el.showPicker === "function") { try { el.showPicker(); return; } catch { /* falls through to focus */ } } el.focus(); }}>
        <CalendarSearch className="size-4" aria-hidden />
      </button>
      <input ref={ref} type="date" tabIndex={-1} aria-hidden className="pointer-events-none absolute inset-0 opacity-0" value={date}
        onChange={(e) => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) router.push(dateHref(view, e.target.value)); }} />
    </span>
  );
}
