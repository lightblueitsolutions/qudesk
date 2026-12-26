"use client";

import { useEffect } from "react";
import { finishLeaving } from "@/lib/offline/sync";

/** On every signed-in page: somebody signed out here while QuDesk could not be reached, so this sign-in ends now (D-0347). */
export function FinishLeaving() {
  useEffect(() => {
    void finishLeaving();
    const again = () => void finishLeaving();
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, []);
  return null;
}
