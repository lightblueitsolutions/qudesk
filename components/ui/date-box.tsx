"use client";

import { Calendar } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { formatPlainDate } from "@/lib/time/clock";
import { realDate } from "@/lib/time/days";
import { dateProblem, parseDate } from "@/lib/time/typed-date";
import { openCalendar, useDateStyle } from "./date-style";

export interface DateBoxProps {
  /** What a screen reader calls the box. A label around it would be read together with the calendar button inside. */
  "aria-label": string;
  name?: string; value?: string; defaultValue?: string; onValue?: (date: string) => void;
  /** Told while something is typed that is not a date yet, so that nothing is confirmed with the date from before. */
  onProblem?: (wrong: boolean) => void;
  min?: string; max?: string; required?: boolean; disabled?: boolean; className?: string;
}

/**
 * A date box in the {location}'s own date style (D-0330). The browser's own box always writes a date in the style of the
 * computer, so that one stays out of sight: it holds the value of the form (YYYY-MM-DD) and opens the calendar.
 */
export function DateBox({ name, value, defaultValue: given = "", onValue, onProblem, min, max, required, disabled, className = "w-48", "aria-label": label }: DateBoxProps) {
  const format = useDateStyle();
  const text = useRef<HTMLInputElement>(null);
  const native = useRef<HTMLInputElement>(null);
  const help = useId();
  const defaultValue = realDate(given) ?? ""; // an address can hold anything
  const [own, setOwn] = useState(defaultValue);
  const [draft, setDraft] = useState<string | null>(null); // what is being typed, until it is a date
  const [left, setLeft] = useState(false);
  const outside = value ?? defaultValue;
  const [start, setStart] = useState(outside);
  if (start !== outside) { setStart(outside); setOwn(defaultValue); setDraft(null); }
  const date = value ?? own;
  // Where the page holds the date itself, an emptied box is no date either: the page would go on with the one from before.
  const problem = draft === null ? null : value !== undefined && !draft.trim() ? dateProblem("-", { format }) : dateProblem(draft, { format, min, max });
  const wrong = problem !== null;

  useEffect(() => { text.current?.setCustomValidity(problem ?? ""); }, [problem]);
  useEffect(() => {
    if (!wrong) return;
    onProblem?.(true);
    return () => onProblem?.(false);
  }, [wrong, onProblem]);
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
    setLeft(true);
    if (draft === null || wrong) return;
    put(draft.trim() ? parseDate(draft, format)! : "");
    setDraft(null);
  };

  return (
    <span className={`inline-flex flex-col gap-1 ${className}`}>
      <span className="relative flex">
        <input ref={text} type="text" value={draft ?? (date ? formatPlainDate(date, format) : "")} placeholder={format.replace("ddd, ", "")} autoComplete="off"
          required={required} disabled={disabled} aria-label={label} aria-invalid={wrong || undefined} aria-describedby={wrong && left ? help : undefined}
          data-testid={name ? `date-${name}` : undefined} className="qd-input figures w-full" style={{ paddingRight: 36 }}
          onChange={(e) => { e.stopPropagation(); if (draft === null) setLeft(false); setDraft(e.target.value); }} onBlur={done} onKeyDown={(e) => { if (e.key === "Enter") done(); }} />
        <button type="button" className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-ink-3 hover:text-ink" disabled={disabled}
          aria-label="Open calendar" title="Open calendar" onClick={() => openCalendar(native.current)}>
          <Calendar size={16} aria-hidden />
        </button>
        <input ref={native} type="date" name={name} value={date} min={min} max={max} disabled={disabled} tabIndex={-1} aria-hidden
          className="pointer-events-none absolute inset-0 opacity-0" onChange={(e) => { setOwn(e.target.value); setDraft(null); onValue?.(e.target.value); }} />
      </span>
      {wrong && left ? <span id={help} role="alert" className="text-caption text-bad">{problem}</span> : null}
    </span>
  );
}
