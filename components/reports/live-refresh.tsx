"use client";

import { useLive } from "@/components/calling/use-live";

/** Re-reads an overview page on each live message, with the 15-second safety re-read (06 §3). */
export function LiveRefresh({ topics }: { topics: string[] }) {
  useLive(topics, { safetyMs: 15_000 });
  return null;
}

