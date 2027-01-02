"use client";

import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

const WIDTH = { sm: "qd-modal--sm", md: "qd-modal--md", lg: "qd-modal--lg" } as const;

/**
 * Centred dialog (ux-spec §6.24) on <dialog>: focus is trapped and Escape closes it.
 * Only for the actions the spec lists as dialogs; everything else happens in place.
 */
export function Modal({ open, onClose, title, size = "md", children, footer, helper, pinned }: {
  open: boolean; onClose: () => void; title: string; size?: keyof typeof WIDTH;
  children: ReactNode; footer?: ReactNode; helper?: ReactNode;
  /** Stays in sight right above the footer while the rest scrolls: what must be read before the big button. */
  pinned?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} className={`qd-modal ${WIDTH[size]}`} aria-label={title}>
      {/* On a very low screen (a phone on its side, a magnified page) everything scrolls together, or the form would have no room. */}
      {open ? (
        <div className="flex max-h-[90dvh] flex-col [@media(max-height:35rem)]:block [@media(max-height:35rem)]:overflow-y-auto">
          <div className="flex shrink-0 items-start gap-3 px-5 pt-4.5 pb-3">
            <h2 className="min-w-0 flex-1 text-h2 font-semibold tracking-tight">{title}</h2>
            <button type="button" className="qd-btn qd-btn--ghost qd-btn--icon qd-btn--sm" onClick={onClose} aria-label="Close">
              <X size={16} aria-hidden />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-1 pb-4.5">{children}</div>
          {pinned ? <div className="flex max-h-[45dvh] shrink-0 flex-col gap-3 overflow-y-auto border-t border-line px-5 py-3" data-testid="modal-pinned">{pinned}</div> : null}
          {footer ? (
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">
              {helper ? <span className="mr-auto text-caption text-ink-3">{helper}</span> : null}
              {footer}
            </div>
          ) : null}
        </div>
      ) : null}
    </dialog>
  );
}
