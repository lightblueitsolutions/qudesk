"use client";

import { useEffect, useState } from "react";

/** The current time, ticking once a second aligned to the second (ux-spec 6.19). */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let h: ReturnType<typeof setInterval> | undefined;
    const start = setTimeout(() => {
      setNow(Date.now());
      h = setInterval(() => setNow(Date.now()), 1000);
    }, 1000 - (Date.now() % 1000));
    return () => { clearTimeout(start); if (h) clearInterval(h); };
  }, []);
  return now;
}
