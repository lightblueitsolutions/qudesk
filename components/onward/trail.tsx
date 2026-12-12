"use client";
import type { Trail } from "@/lib/onward/actions";
import { createT, type Labels } from "@/lib/labels/format";

/** One-line label for a trail step kind (event kinds are neutral keys). */
const STEP: Record<string, string> = {
  "visit.checked_in": "Checked in",
  "visit.walk_in": "Arrived",
  "visit.direct": "Sent straight in",
  "visit.otc": "Arrived",
  "queue.called": "Called",
  "queue.recalled": "Called again",
  "queue.moved_back": "Moved back",
  "queue.missed": "Did not answer",
  "queue.returning": "Came back",
  "queue.served": "Finished",
  "queue.transferred": "Moved",
  "queue.transferred_in": "Moved in",
  "queue.left": "Left",
  "touch.tapped": "Logged",
  "order.created": "Sent",
  "order.stage_advanced": "Moved on",
  "order.ready": "Ready",
  "order.collected": "Collected",
  "order.closed": "Closed",
  "visit.checked_out": "Checked out",
};

/**
 * A visit's trail as chips (ux-spec 6.18): every stop in order with its time, the current
 * counter highlighted. Names of counters and stages are tenant text.
 */
export function TrailChips({ trail, time, current }: { trail: Trail; time: (iso: string) => string; current?: string }) {
  return (
    <ol className="mt-2 flex flex-wrap gap-1.5" aria-label="Trail">
      {trail.steps.map((s, i) => {
        const where = s.stage ?? s.counter_name ?? "";
        const here = !!current && s.counter_name === current;
        return (
          <li key={`${s.kind}-${s.at}-${i}`} className={`qd-chip${here ? " qd-chip--on" : ""}`}>
            <span>{STEP[s.kind] ?? s.kind}{where ? ` · ${where}` : ""}</span>
            <span className="figures text-ink-3"> {time(s.at)}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Full trail list for the front desk side sheet. */
export function TrailList({ trail, time, labels }: { trail: Trail; time: (iso: string) => string; labels: Labels }) {
  const t = createT(labels);
  return (
    <ol className="flex flex-col gap-2" aria-label="Trail">
      {trail.booking ? <li className="text-small text-ink-3">{t("{Booking}")} made {time(trail.booking.created_at)}{trail.booking.booked_by ? ` by ${trail.booking.booked_by}` : ""}</li> : null}
      {trail.steps.map((s, i) => (
        <li key={`${s.kind}-${s.at}-${i}`} className="flex items-baseline justify-between gap-3 border-b border-line pb-1">
          <span>{STEP[s.kind] ?? s.kind}{s.stage ? ` · ${s.stage}` : s.counter_name ? ` · ${s.counter_name}` : ""}{s.provider_name ? ` · ${s.provider_name}` : ""}{s.recall ? ` (${s.recall})` : ""}</span>
          <span className="figures text-caption text-ink-3">{time(s.at)}{s.by ? ` · ${s.by}` : ""}</span>
        </li>
      ))}
    </ol>
  );
}
