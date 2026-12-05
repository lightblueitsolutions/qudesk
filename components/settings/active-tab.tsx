"use client";

import { useEffect } from "react";

/** Brings the open section's tab into view when the sub-nav is a scrolling row (narrow screens). */
export function ScrollActiveTab() {
  useEffect(() => {
    document.querySelector<HTMLElement>('nav[aria-label="Settings sections"] [aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "center" });
  }, []);
  return null;
}
