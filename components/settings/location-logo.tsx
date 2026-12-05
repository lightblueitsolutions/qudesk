"use client";

import { useState } from "react";
import { removeLocationLogoAction, uploadLocationLogoAction } from "@/app/actions/displays";

/**
 * A location's logo for its TVs (D-0102). Each location may have its own. PNG, JPEG or
 * WebP up to 500 KB; a wide logo on a transparent background reads best on the dark TV.
 */
export function LocationLogo({ locationId, url, canEdit, hint }: { locationId: string; url: string | null; canEdit: boolean; hint: string }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex h-16 w-48 items-center justify-center rounded-control border border-line bg-sunken p-2">
          {url
            // eslint-disable-next-line @next/next/no-img-element -- public logo from Storage, shown as uploaded
            ? <img src={url} alt="" className="max-h-full max-w-full object-contain" data-testid="location-logo" />
            : <span className="text-caption text-ink-3">No logo</span>}
        </div>
        {canEdit ? (
          <form className="flex flex-wrap items-end gap-3" onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const fd = new FormData(form);
            fd.set("location_id", locationId);
            setBusy(true);
            const r = await uploadLocationLogoAction(fd);
            setBusy(false);
            setMsg(r.ok ? "Saved. TVs show it from their next read." : r.error);
            if (r.ok) form.reset();
          }}>
            <label className="qd-field"><span className="qd-label">Logo file</span>
              <input name="file" type="file" accept="image/png,image/jpeg,image/webp" required className="block w-full text-table text-ink-2 file:mr-3 file:h-9 file:cursor-pointer file:rounded-control file:border file:border-solid file:border-line-control file:bg-surface file:px-3 file:text-small file:font-semibold file:text-ink hover:file:bg-hover" />
            </label>
            <button type="submit" className="qd-btn qd-btn--primary" disabled={busy}>Upload</button>
            {url ? (
              <button type="button" className="qd-btn qd-btn--ghost" disabled={busy} onClick={async () => {
                setBusy(true);
                const r = await removeLocationLogoAction(locationId);
                setBusy(false);
                setMsg(r.ok ? "Removed. TVs show the name only." : r.error);
              }}>Remove</button>
            ) : null}
          </form>
        ) : null}
      </div>
      <p className="text-caption text-ink-3">{hint}</p>
      {msg ? <p className="text-body text-ink-2" role="status">{msg}</p> : null}
    </div>
  );
}
