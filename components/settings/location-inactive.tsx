"use client";

import { useActionState, useEffect, useState } from "react";
import type { ActionState } from "@/lib/admin/actions";
import { locationUsageAction, markLocationInactiveAction, reactivateLocationAction, type LocationUsage } from "@/lib/setup/master-actions";
import { FormStatus } from "@/components/ui/form-status";

/** The words this card needs, already in the tenant's terms (the server resolves them). */
export interface LocationInactiveText {
  title: string; intro: string; records: string; openVisits: string; upcoming: string; onlyUsers: string; done: string;
}

const fill = (s: string, n: number) => s.replace("{n}", n.toLocaleString("en-IN"));

/**
 * Mark a {location} inactive (v6.1 §8.5, §12.2, D-0195). Shows "In use on N records" and what
 * blocks it, before the button. A secondary button, never the primary one (ux-spec).
 */
export function LocationMarkInactive({ id, text }: { id: string; text: LocationInactiveText }) {
  const [cid] = useState(() => crypto.randomUUID());
  const [usage, setUsage] = useState<LocationUsage | null | undefined>(undefined);
  const [state, action, pending] = useActionState(markLocationInactiveAction, {} as ActionState);
  useEffect(() => {
    let live = true;
    locationUsageAction(id).then((u) => { if (live) setUsage(u); }, () => { if (live) setUsage(null); });
    return () => { live = false; };
  }, [id]);
  const blocked = !!usage && (usage.open_visits > 0 || usage.upcoming_bookings > 0);
  return (
    <div className="flex flex-col gap-2" data-testid="location-inactive">
      <p className="text-small text-ink-2">{text.intro}</p>
      <p className="text-small text-ink-2" data-testid="master-usage">
        {usage === undefined ? "Checking where this is used…" : usage === null ? "" : fill(text.records, usage.records)}
      </p>
      {usage && usage.open_visits > 0 ? <p className="text-small text-warn">{fill(text.openVisits, usage.open_visits)}</p> : null}
      {usage && usage.upcoming_bookings > 0 ? <p className="text-small text-warn">{fill(text.upcoming, usage.upcoming_bookings)}</p> : null}
      {usage && usage.only_users > 0 ? <p className="text-small text-ink-2">{fill(text.onlyUsers, usage.only_users)}</p> : null}
      <form action={action} className="flex flex-wrap items-center gap-3">
        <input type="hidden" name="cid" value={cid} />
        <input type="hidden" name="id" value={id} />
        <button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm" disabled={pending || blocked || usage === undefined}>Mark inactive</button>
        <FormStatus state={state} savedText={text.done} />
      </form>
    </div>
  );
}

export interface InactiveLocationRow { id: string; name: string; when: string }

function Row({ row }: { row: InactiveLocationRow }) {
  const [cid] = useState(() => crypto.randomUUID());
  const [state, action, pending] = useActionState(reactivateLocationAction, {} as ActionState);
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2">
      <span className="flex flex-col">
        <span className="text-table">{row.name}</span>
        <span className="text-caption text-ink-3">Inactive since {row.when}</span>
      </span>
      <span className="flex flex-wrap items-center gap-2">
        <FormStatus state={state} savedText="Done." />
        <form action={action}><input type="hidden" name="cid" value={cid} /><input type="hidden" name="id" value={row.id} />
          <button type="submit" className="qd-btn qd-btn--secondary qd-btn--sm" disabled={pending}>Reactivate</button></form>
      </span>
    </li>
  );
}

/** Inactive {location_plural}, folded under the list, each with Reactivate. No Delete for good. */
export function InactiveLocations({ rows }: { rows: InactiveLocationRow[] }) {
  if (!rows.length) return null;
  return (
    <details className="border-t border-line" data-testid="inactive-list">
      <summary className="cursor-pointer px-4 py-3 text-small text-ink-2">Inactive ({rows.length})</summary>
      <ul className="divide-y divide-line">{rows.map((r) => <Row key={r.id} row={r} />)}</ul>
    </details>
  );
}
