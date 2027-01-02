"use client";

import { Upload } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { Avatar } from "@/components/people/avatar";
import type { ActionState } from "@/lib/admin/actions";
import { LINE_LOST } from "@/lib/arrival/attempts";
import { squarePhoto } from "@/lib/people/photo";
import { savePhotoAction } from "@/lib/people/photo-actions";

/** Upload or remove one's own photo (ux-spec, My profile; D-0465). */
export function PhotoRow({ url, name }: { url: string | null; name: string }) {
  const [state, setState] = useState<ActionState>({});
  const [busy, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const send = (work: () => Promise<ActionState>) => start(async () => { setState({}); setState(await work().catch((): ActionState => ({ error: LINE_LOST }))); });
  return (
    <div className="mb-5 flex items-center gap-4">
      <Avatar url={url} name={name} className="size-16 text-h2" />
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap gap-2">
          <input ref={input} type="file" accept="image/jpeg,image/png" className="sr-only" tabIndex={-1} aria-hidden data-testid="photo-file" onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) send(async () => { const r = await squarePhoto(file); return "photo" in r ? savePhotoAction(crypto.randomUUID(), r.photo) : savePhotoAction(crypto.randomUUID(), null, r.fault); });
          }} />
          <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" disabled={busy} aria-busy={busy || undefined} onClick={() => input.current?.click()}><Upload size={16} aria-hidden />{busy ? "Saving…" : "Upload photo"}</button>
          {url ? <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" disabled={busy} onClick={() => send(() => savePhotoAction(crypto.randomUUID(), null))}>Remove photo</button> : null}
        </div>
        <p className="qd-help">Square JPG or PNG, at least 160 px. Only you see it.</p>
        <p role="status" className={state.error ? "text-small text-bad" : "text-small text-ink-2"}>{state.error ?? (state.ok ? "Saved." : "")}</p>
      </div>
    </div>
  );
}
