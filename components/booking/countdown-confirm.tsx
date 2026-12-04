"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Modal } from "@/components/ui/modal";

/**
 * Countdown confirm (ux-spec 6.25): the primary button stays disabled and counts down
 * once per second; the safe choice is enabled at once. `start` asks the server to begin
 * the countdown and returns its length, so the server can enforce it too.
 */
export function CountdownConfirm({ open, title, action, start, onCancel, onConfirm, children }: {
  open: boolean; title: string; action: string; start: () => Promise<number | null>;
  onCancel: () => void; onConfirm: () => void; children: ReactNode;
}) {
  const [left, setLeft] = useState<number | null>(null);
  const startRef = useRef(start);
  useEffect(() => { startRef.current = start; }, [start]);
  useEffect(() => {
    if (!open) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    let alive = true;
    void startRef.current().then((s) => {
      if (!alive || s === null) return;
      const until = Date.now() + s * 1000;
      setLeft(s);
      timer = setInterval(() => {
        const n = Math.max(0, Math.ceil((until - Date.now()) / 1000));
        setLeft(n);
        if (n === 0 && timer) clearInterval(timer);
      }, 250);
    });
    return () => { alive = false; if (timer) clearInterval(timer); };
  }, [open]);
  const ready = left === 0;
  return (
    <Modal
      open={open}
      onClose={onCancel}
      size="sm"
      title={title}
      footer={
        <>
          <button type="button" className="qd-btn qd-btn--secondary" onClick={onCancel}>Cancel</button>
          <button type="button" className="qd-btn qd-btn--primary" disabled={!ready} onClick={onConfirm} data-testid="countdown-confirm">
            {ready ? action : `${action} (${left ?? "…"})`}
          </button>
        </>
      }
    >
      <div className="qd-msg qd-msg--warning"><div className="qd-msg__body">{children}</div></div>
    </Modal>
  );
}
