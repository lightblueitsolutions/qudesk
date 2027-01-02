"use client";

import { useState } from "react";
import { offlineReviewDoneAction } from "@/lib/offline/actions";

/** Marks one "Checked in offline" replay as reviewed by a manager (06 §5). */
export function ReviewButton({ id }: { id: string }) {
  const [busy, setBusy] = useState(false);
  const [cid] = useState(() => crypto.randomUUID());
  const [error, setError] = useState(false);
  return (
    <button type="button" className="qd-btn qd-btn--primary qd-btn--sm" disabled={busy}
      onClick={async () => { setBusy(true); const r = await offlineReviewDoneAction(cid, id); setBusy(false); setError(!r.ok); }}>
      {error ? "Try again" : "Mark reviewed"}
    </button>
  );
}
