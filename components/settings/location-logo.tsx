"use client";

import { Upload } from "lucide-react";
import { useRef, useState } from "react";
import { removeLocationLogoAction, removeOrganisationLogoAction, uploadLocationLogoAction, uploadOrganisationLogoAction } from "@/lib/displays/actions";

/**
 * A location's logo for its TVs (D-0102). Each location may have its own. PNG, JPEG or
 * WebP up to 500 KB; a wide logo on a transparent background reads best on the dark TV.
 */
export function LocationLogo({ locationId, url, canEdit, hint, savedText = "Saved. TVs show it from their next read.", removedText = "Removed. TVs show the name only." }: {
  /** null: the organisation's own logo (receipt head, D-0126). */
  locationId: string | null; url: string | null; canEdit: boolean; hint: string; savedText?: string; removedText?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const run = async (send: () => Promise<{ ok: true } | { ok: false; error: string }>, done: string) => {
    setBusy(true);
    const r = await send();
    setBusy(false);
    setMsg(r.ok ? done : r.error);
    if (r.ok && file.current) file.current.value = "";
  };
  const upload = () => {
    const chosen = file.current?.files?.[0];
    if (!chosen) { file.current?.click(); return; }
    const fd = new FormData();
    fd.set("file", chosen);
    if (locationId) fd.set("location_id", locationId);
    void run(() => (locationId ? uploadLocationLogoAction(fd) : uploadOrganisationLogoAction(fd)), savedText);
  };
  // No form of its own and no field name: it stands inside the form of the page, which must not take it along.
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex h-16 min-w-16 max-w-48 items-center justify-center rounded-panel border border-line bg-sunken p-2">
          {url
            // eslint-disable-next-line @next/next/no-img-element -- public logo from Storage, shown as uploaded
            ? <img src={url} alt="" className="max-h-full max-w-full object-contain" data-testid="location-logo" />
            : <span className="text-caption text-ink-3">No logo</span>}
        </div>
        {canEdit ? (
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" aria-label="Logo file" className="qd-file min-w-48 flex-1" />
            <button type="button" className="qd-btn qd-btn--secondary" disabled={busy} onClick={upload}><Upload size={16} aria-hidden />Upload</button>
            {url ? <button type="button" className="qd-btn qd-btn--ghost" disabled={busy} onClick={() => run(() => (locationId ? removeLocationLogoAction(locationId) : removeOrganisationLogoAction()), removedText)}>Remove</button> : null}
          </div>
        ) : null}
      </div>
      <p className="text-small text-ink-3">{hint}</p>
      {msg ? <p className="text-body text-ink-2" role="status">{msg}</p> : null}
    </div>
  );
}
