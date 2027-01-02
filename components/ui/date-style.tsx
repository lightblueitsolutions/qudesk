"use client";

import { createContext, useContext, type ReactNode } from "react";
import { DEFAULT_CLOCK, type DateFormat } from "@/lib/time/clock";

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
