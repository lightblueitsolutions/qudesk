"use client";

import type { OverrunCheck } from "@/lib/arrival/actions";
import type { Prompt } from "@/lib/arrival/prompt";
import type { createT } from "@/lib/labels/format";
import { formatDayOf } from "@/lib/time/clock";
import { useDateStyle } from "@/components/ui/date-style";
import { Modal } from "@/components/ui/modal";

/** The answer "book the next shift", as the database keeps it. */
export const nextShiftAnswer = (shiftId: string): Prompt => ({ prompt: "overrun", offered: [shiftId], answer: "next_shift" });

/**
 * The provider would finish late (03 §5.3): keep the visitor, give them to somebody who can finish
 * in time, or book them into the provider's next shift with one tap. `onNext` is only given when
 * this person may do that.
 */
export function OverrunDialog({ t, check, shiftId, time, timeZone, onAnswer, onNext, onClose }: {
  t: ReturnType<typeof createT>; check: OverrunCheck; shiftId: string; time: (iso: string) => string; timeZone: string;
  onAnswer: (shiftId: string, answer: string) => void; onNext?: (shiftId: string) => void; onClose: () => void;
}) {
  const dateStyle = useDateStyle();
  const alt = check.alternatives?.[0];
  const next = alt ? null : check.next_shift ?? null;
  return (
    <Modal open onClose={onClose} size="sm" title={t("Before the {token} prints")}
      footer={
        <>
          <button type="button" className="qd-btn qd-btn--secondary" onClick={() => onAnswer(shiftId, "kept")}>Keep with {check.provider_name}</button>
          {alt ? (
            <button type="button" className="qd-btn qd-btn--primary" onClick={() => onAnswer(alt.shift_id, "moved")} data-testid="overrun-give">Give to {alt.provider_name}</button>
          ) : next && onNext ? (
            <button type="button" className="qd-btn qd-btn--primary" onClick={() => onNext(next.shift_id)} data-testid="overrun-next">{t("Book the next {shift}")}</button>
          ) : null}
        </>
      }>
      <div className="qd-msg qd-msg--warning" data-testid="overrun-check">
        <div className="qd-msg__body">
          {check.provider_name} would finish at <span className="figures">{check.finish_at ? time(check.finish_at) : "—"}</span>, {check.over_minutes} min past the limit.{" "}
          {alt ? t("{name} can serve this {person} by about {at}.", { name: alt.provider_name, at: time(alt.finish_at) }) : t("No other {provider} can finish in time.")}
          {next ? " " + t("The next {shift} of {name} is {day}, {from}–{to}.", {
            name: check.provider_name ?? "", day: formatDayOf(next.starts_at, timeZone, dateStyle), from: time(next.starts_at), to: time(next.ends_at),
          }) : null}
        </div>
      </div>
    </Modal>
  );
}
