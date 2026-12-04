"use client";

import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { IconButton } from "@/components/ui/icon-button";

/** Re-reads the page's data without a full reload (07 §3.4, LBIT Part C §4). */
export function RefreshButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [spin, setSpin] = useState(0);
  return (
    <IconButton
      label="Refresh"
      aria-busy={pending}
      onClick={() => {
        setSpin((n) => n + 1);
        startTransition(() => router.refresh());
      }}
    >
      <RefreshCw key={spin} size={18} strokeWidth={1.75} className={spin ? "animate-spin-once" : ""} />
    </IconButton>
  );
}
