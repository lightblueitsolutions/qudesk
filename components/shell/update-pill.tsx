"use client";

import { useState } from "react";
import { ArrowUp, LoaderCircle } from "lucide-react";
import { useNewVersion } from "./use-new-version";

/**
 * The update pill (07 §3.4, ux-spec §4.9, D-0100): a small floating pill that slides in
 * at the top of the workspace when a newer QuDesk deployment is live. One click reloads
 * the page. It never reloads by itself, so nothing typed is lost; it is not dismissible.
 * The offline front desk keeps its replay queue in IndexedDB and resumes on load, and
 * every replay carries its client event id, so a reload never loses or doubles a token.
 */
export function UpdatePill({ builtSha }: { builtSha: string }) {
  const stale = useNewVersion(builtSha);
  const [updating, setUpdating] = useState(false);

  if (!stale) return null;
  const update = () => {
    if (updating || !navigator.onLine) return;
    setUpdating(true);
    window.location.reload();
  };
  return (
    <div className="qd-update" role="status" aria-live="polite">
      <button type="button" className="qd-update__pill" onClick={update} disabled={updating} data-testid="update-pill">
        <span className="qd-update__dot" aria-hidden />
        <span className="qd-update__text">{updating ? "Updating…" : "A new update is available"}</span>
        <span className="qd-update__action" aria-hidden>
          {updating ? <LoaderCircle size={14} className="qd-update__spin" /> : <ArrowUp size={14} strokeWidth={2.25} />}
          {updating ? null : <span>Update</span>}
        </span>
      </button>
    </div>
  );
}
