"use client";

import { useState } from "react";
import { ArrowUp, LoaderCircle } from "lucide-react";
import { hasUnsaved } from "@/lib/ui/unsaved";
import { useNewVersion } from "./use-new-version";

/**
 * The update pill (07 §3.4, ux-spec §4.9, D-0100): a small floating pill that slides in
 * at the top of the workspace when a newer QuDesk deployment is live. One click reloads
 * the page. It never reloads by itself, so nothing typed is lost; it is not dismissible.
 * With unsaved changes on the page it asks first, in the page, never a browser dialog (v6.1 §9.6).
 * The offline front desk keeps its replay queue in IndexedDB and resumes on load, and
 * every replay carries its client event id, so a reload never loses or doubles a token.
 */
export function UpdatePill({ builtSha }: { builtSha: string }) {
  const stale = useNewVersion(builtSha);
  const [updating, setUpdating] = useState(false);
  const [asking, setAsking] = useState(false);

  if (!stale) return null;
  const reload = () => {
    if (updating || !navigator.onLine) return;
    setAsking(false);
    setUpdating(true);
    window.location.reload();
  };
  const update = () => (hasUnsaved() ? setAsking(true) : reload());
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
      {asking ? (
        <div className="qd-update__ask" role="alertdialog" aria-label="Unsaved changes" data-testid="update-ask">
          <p>You have unsaved changes. Updating now loses them.</p>
          <span className="flex gap-2">
            <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => setAsking(false)} autoFocus>Keep editing</button>
            <button type="button" className="qd-btn qd-btn--danger qd-btn--sm" onClick={reload}>Update anyway</button>
          </span>
        </div>
      ) : null}
    </div>
  );
}
