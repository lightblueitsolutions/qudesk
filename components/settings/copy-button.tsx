"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

/** Copies a fixed value (an ID) to the clipboard and says so for two seconds. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm gap-1.5" aria-label={label}
      onClick={async () => {
        try { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 2000); } catch { /* clipboard blocked: nothing to do */ }
      }}>
      {done ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}{done ? "Copied" : "Copy"}
    </button>
  );
}
