"use client";

import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

/**
 * 560 px right-hand side sheet (ux-spec §10.15) built on <dialog>, so focus is trapped and
 * Escape closes it. The trigger is rendered by the caller.
 */
export function SideSheet({ open, onClose, title, children, footer, wide }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode;
  /** 800 px instead of 560 px, for sheets that lay out cards side by side. */
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      className={`fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-dvh w-full ${wide ? "max-w-200" : "max-w-140"} border-l border-line bg-surface p-0 text-ink shadow-dialog backdrop:bg-ink/30`}
    >
      <div className="flex h-full flex-col">
        <div className="flex h-14 shrink-0 items-center gap-3 border-b border-line px-5">
          <h2 className="flex-1 truncate text-h2 font-semibold">{title}</h2>
          <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={onClose} aria-label="Close">
            <X size={16} aria-hidden />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
        {footer ? <div className="flex shrink-0 justify-end gap-2 border-t border-line px-5 py-3">{footer}</div> : null}
      </div>
    </dialog>
  );
}
