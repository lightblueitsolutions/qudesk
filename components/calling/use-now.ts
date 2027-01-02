"use client";

import { createContext, createElement, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

const At = createContext<number | null>(null);
/** The moment the server drew the page, set once around everything inside the menu. */
export const DrawnAt = ({ at, children }: { at: number; children: ReactNode }) => createElement(At.Provider, { value: at }, children);
const never = () => () => undefined;

/**
 * The current time, ticking once a second (aligned to the second), for stopwatches and countdowns. While the page wakes up
 * it is the server's moment, so the browser draws the same figure the server drew (D-0472).
 */
export function useNow(): number {
  const drawnAt = useContext(At);
  const awake = useSyncExternalStore(never, () => true, () => false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let h: ReturnType<typeof setInterval> | undefined;
    const start = setTimeout(() => {
      setNow(Date.now());
      h = setInterval(() => setNow(Date.now()), 1000);
    }, 1000 - (Date.now() % 1000));
    return () => { clearTimeout(start); if (h) clearInterval(h); };
  }, []);
  return awake ? now : drawnAt ?? now;
}
