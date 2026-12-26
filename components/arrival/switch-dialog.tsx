"use client";

import { Modal } from "@/components/ui/modal";
import type { createT } from "@/lib/labels/format";
import type { DeskBooking, DeskProvider } from "./front-desk";

/** Who a visitor was to see is not there: somebody else who is, or they leave. On its own, because the top bar of every page needs it. */
export function SwitchDialog({ t, booking, providers, time, onPick, onLeaving, onClose }: {
  t: ReturnType<typeof createT>; booking: DeskBooking; providers: DeskProvider[]; time: (iso: string) => string;
  onPick: (shiftId: string) => void; onLeaving: () => void; onClose: () => void;
}) {
  return (
    <Modal open onClose={onClose} size="md" title="Check in"
      footer={<button type="button" className="qd-btn qd-btn--secondary" onClick={onLeaving}>{t("{Person} is leaving")}</button>}>
      <div className="flex flex-col gap-3">
        <div className="qd-msg qd-msg--warning"><div className="qd-msg__body">{t("{name} is not on {shift} now.", { name: booking.provider_name })}</div></div>
        <div className="flex flex-wrap gap-1.5">
          {providers.length === 0 ? <span className="text-ink-3">{t("No other {provider} is on {shift} now.")}</span> : providers.map((x) => (
            <button key={x.shift_id} type="button" className="qd-opt" onClick={() => onPick(x.shift_id)}>
              <span>{x.provider_name}</span>
              <span className="qd-opt__sub figures">{x.waiting} waiting · until {time(x.ends_at)}</span>
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}
