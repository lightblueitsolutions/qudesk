"use client";

import { useEffect } from "react";
import { offlineAtHand } from "@/lib/offline/at-hand";

/**
 * On every signed-in page: somebody signed out here while QuDesk could not be reached, so this sign-in ends now (D-0347).
 * The code comes after the page itself (speed budget, D-0170), and is then at hand for a sign-out without internet.
 */
export function FinishLeaving() {
  useEffect(() => {
    const again = () => void offlineAtHand().then((m) => m.finishLeaving()).catch(() => undefined);
    again();
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, []);
  return null;
}
