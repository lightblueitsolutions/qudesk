"use client";

import { CopyButton } from "./copy-button";

/** A {booking} link once made (D-0383): the full address is shown now and never again, as QuDesk does not keep it. */
export function LinkReady({ link, qr, share }: { link: string; qr?: string; share: string }) {
  return (
    <div className="flex flex-col gap-3 rounded-panel border border-ok bg-ok-bg/40 p-4" data-testid="link-ready">
      <p className="text-table font-semibold text-ink">The address is ready</p>
      <p className="text-caption text-ink-2">Copy it or save the QR code now. The full address is shown only once. If it gets lost, make a new address here.</p>
      <input readOnly value={link} className="qd-input w-full font-mono text-caption" aria-label="Link" onFocus={(e) => e.currentTarget.select()} />
      <div className="flex flex-wrap items-center gap-2">
        <CopyButton value={link} label="Copy the link" />
        <a className="qd-btn qd-btn--secondary qd-btn--sm" href={`https://wa.me/?text=${encodeURIComponent(`${share}: ${link}`)}`} target="_blank" rel="noreferrer">Share on WhatsApp</a>
        {qr ? <a className="qd-btn qd-btn--secondary qd-btn--sm" download="qr-code.svg" href={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr)}`}>Save the QR code</a> : null}
      </div>
      {qr ? <div className="w-40 rounded-panel bg-white p-2" role="img" aria-label="QR code of the link" dangerouslySetInnerHTML={{ __html: qr }} /> : null}
    </div>
  );
}
