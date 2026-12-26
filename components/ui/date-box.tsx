"use client";

import { Calendar } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { DEFAULT_CLOCK, dateProblem, formatPlainDate, parseDate, type DateFormat } from "@/lib/time/clock";

const DateStyle = createContext<DateFormat>(DEFAULT_CLOCK.dateFormat);
/** The date style of the current {location}, for every page inside the menu (D-0330). */
export function DateStyleProvider({ format, children }: { format: DateFormat; children: ReactNode }) {
  return <DateStyle.Provider value={format}>{children}</DateStyle.Provider>;
}
export const useDateStyle = () => useContext(DateStyle);

/** Opens the browser's own calendar of a date input that is not itself shown. */
export function openCalendar(el: HTMLInputElement | null) {
  if (typeof el?.showPicker !== "function") return;
  try { el.showPicker(); } catch { /* a browser that refuses: the date can still be typed */ }
}

/**
 * A date box in the {location}'s own date style (D-0330). The browser's own box always writes a date in the style of the
 * computer, so that one stays out of sight: it holds the value of the form (YYYY-MM-DD) and opens the calendar.
 */
export function DateBox({ name, value, defaultValue = "", onValue, min, max, required, disabled, className = "w-48", "aria-label": label }: {
  name?: string; value?: string; defaultValue?: string; onValue?: (date: string) => void; min?: string; max?: string;
  required?: boolean; disabled?: boolean; className?: string; "aria-label"?: string;
}) {
  const format = useDateStyle();
  const text = useRef<HTMLInputElement>(null);
  const native = useRef<HTMLInputElement>(null);
  const [own, setOwn] = useState(defaultValue);
  const [draft, setDraft] = useState<string | null>(null); // what is being typed, until it is a date
  const [start, setStart] = useState(defaultValue);
  if (start !== defaultValue) { setStart(defaultValue); setOwn(defaultValue); setDraft(null); }
  const date = value ?? own;
  const problem = draft === null ? null : dateProblem(draft, { format, min, max });

  useEffect(() => { text.current?.setCustomValidity(problem ?? ""); }, [problem]);
  useEffect(() => {
    const form = native.current?.form;
    const back = () => { setOwn(defaultValue); setDraft(null); };
    form?.addEventListener("reset", back);
    return () => form?.removeEventListener("reset", back);
  }, [defaultValue]);

  // Through the browser's own box, so that a form hears one change when there is a new date, not one for every key.
  const put = (next: string) => {
    const el = native.current;
    if (!el || el.value === next) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, next);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const done = () => {
    if (draft === null || problem) return;
    put(draft.trim() ? parseDate(draft, format)! : "");
    setDraft(null);
  };

  return (
    <span className={`relative inline-flex ${className}`}>
      <input ref={text} type="text" value={draft ?? (date ? formatPlainDate(date, format) : "")} placeholder={format.replace("ddd, ", "")} autoComplete="off"
        required={required} disabled={disabled} aria-label={label} aria-invalid={problem ? true : undefined} data-testid={name ? `date-${name}` : undefined}
        className="qd-input figures w-full" style={{ paddingRight: 36 }}
        onChange={(e) => { e.stopPropagation(); setDraft(e.target.value); }} onBlur={done} onKeyDown={(e) => { if (e.key === "Enter") done(); }} />
      <button type="button" className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-ink-3 hover:text-ink" disabled={disabled}
        aria-label="Open calendar" title="Open calendar" onClick={() => openCalendar(native.current)}>
        <Calendar size={16} aria-hidden />
      </button>
      <input ref={native} type="date" name={name} value={date} min={min} max={max} disabled={disabled} tabIndex={-1} aria-hidden
        className="pointer-events-none absolute inset-0 opacity-0" onChange={(e) => { setOwn(e.target.value); setDraft(null); onValue?.(e.target.value); }} />
    </span>
  );
}
