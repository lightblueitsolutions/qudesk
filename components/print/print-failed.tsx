"use client";

import { useEffect, useState } from "react";
import { PRINT_FAILED } from "@/lib/print/print-frame";

/** Says on the screen that nothing came out of the printer, where a print page could not be loaded (D-0288). */
export function PrintFailed() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const show = () => setShown(true);
    window.addEventListener(PRINT_FAILED, show);
    return () => window.removeEventListener(PRINT_FAILED, show);
  }, []);
  if (!shown) return null;
  return (
    <div className="qd-msg qd-msg--danger mx-3.5 mt-3.5 tablet:mx-5 flex items-center gap-3" role="alert">
      <div className="qd-msg__body flex-1">Nothing was printed, because the page to print could not be loaded. Wait a moment, then print again.</div>
      <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => setShown(false)}>Dismiss</button>
    </div>
  );
}
