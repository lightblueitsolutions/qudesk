"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { checkoutAction, setTagAction, visitTrailAction, type Trail } from "@/lib/onward/actions";
import { SideSheet } from "@/components/ui/side-sheet";
import type { createT } from "@/lib/labels/format";
import type { Labels } from "@/lib/labels/format";
import { TrailList } from "./trail";

export interface DeskLists {
  last_seen: { counter_id: string; counter_name: string; type: string; visits: { visit_id: string; token: string; person_name: string | null; at: string }[] }[];
  missed: { visit_id: string; queue_entry_id: string; token: string; person_name: string | null; provider_name: string | null; cycles: number }[];
  all_bookings: { id: string; reference: string; person_name: string | null; provider_name: string | null; starts_at: string; ends_at: string; status: string; outcome: string | null }[];
  tags: { id: string; name: string; colour: string | null }[];
  live: { mean_minutes: number | null; median_minutes: number | null; providers: { provider_name: string; median_minutes: number }[] };
}

const fmt = (n: number | null | undefined) => (n == null ? "–" : String(Math.round(n)));

/** Live strip (ux-spec 10.1): today's service time at this location, median first and the mean beside it. */
export function LiveStrip({ t, live }: { t: ReturnType<typeof createT>; live: DeskLists["live"] }) {
  return (
    <section className="flex flex-wrap items-baseline gap-x-5 gap-y-1 rounded-panel border border-line bg-surface px-4 py-2.5 text-small" aria-label="Live">
      <span><span className="text-ink-3">Median today </span><b className="figures">{fmt(live.median_minutes)} min</b>
        <span className="text-ink-3"> · mean </span><span className="figures">{fmt(live.mean_minutes)} min</span></span>
      {live.providers.map((x) => (
        <span key={x.provider_name}><span className="text-ink-3">{x.provider_name} </span><span className="figures">{fmt(x.median_minutes)} min</span></span>
      ))}
      {live.providers.length === 0 ? <span className="text-ink-3">{t("No {provider} has finished a {token} yet today.")}</span> : null}
    </section>
  );
}

/**
 * A visit's side sheet (ux-spec 6.18): its trail, its tags and Check out. Undo of a check out
 * comes back through the desk's Undo bar.
 */
export function VisitSheet({ t, labels, visitId, token, counterId, tags, canCheckout, canTag, time, onClose, onDone }: {
  t: ReturnType<typeof createT>; labels: Labels; visitId: string; token: string; counterId: string;
  tags: DeskLists["tags"]; canCheckout: boolean; canTag: boolean; time: (iso: string) => string;
  onClose: () => void; onDone: (label: string, eventId: string | null, error?: string) => void;
}) {
  const router = useRouter();
  const [trail, setTrail] = useState<Trail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void visitTrailAction(visitId).then((r) => { if (!live) return; if (r.ok) setTrail(r.data); else setErr(r.error); });
    return () => { live = false; };
  }, [visitId]);

  async function toggle(tagId: string, on: boolean) {
    if (!trail) return;
    setBusy(true);
    const r = await setTagAction(crypto.randomUUID(), visitId, tagId, on);
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    setTrail({ ...trail, tag_ids: on ? [...trail.tag_ids, tagId] : trail.tag_ids.filter((x) => x !== tagId) });
    router.refresh();
  }
  async function checkout() {
    setBusy(true);
    const r = await checkoutAction(crypto.randomUUID(), visitId, counterId);
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    onDone(t("{Token} {n} checked out", { n: token }), r.data.event_id);
    onClose();
  }

  return (
    <SideSheet open onClose={onClose} title={`${t("{Token}")} ${token}`}
      footer={canCheckout && trail?.status === "open" ? (
        <button type="button" className="qd-btn qd-btn--secondary" disabled={busy} onClick={() => void checkout()} data-testid="check-out">{t("{Checkout}")}</button>
      ) : undefined}>
      {err ? <p className="mb-3 text-body text-bad" role="alert">{err}</p> : null}
      {trail ? (
        <div className="flex flex-col gap-5">
          {tags.length ? (
            <section className="flex flex-col gap-2">
              <h3 className="text-h3 font-semibold">{t("{Tag_plural}")}</h3>
              <div className="flex flex-wrap gap-2">
                {tags.map((g) => {
                  const on = trail.tag_ids.includes(g.id);
                  return (
                    <button key={g.id} type="button" className="qd-opt" aria-pressed={on} disabled={!canTag || busy} onClick={() => void toggle(g.id, !on)}>{g.name}</button>
                  );
                })}
              </div>
            </section>
          ) : null}
          <section className="flex flex-col gap-2">
            <h3 className="text-h3 font-semibold">Trail</h3>
            <TrailList trail={trail} time={time} labels={labels} />
            {trail.checked_out_at ? <p className="text-small text-ink-3">Left {time(trail.checked_out_at)}{trail.checkout_kind ? ` (${trail.checkout_kind.replace(/_/g, " ")})` : ""}</p> : null}
          </section>
        </div>
      ) : err ? null : <p className="text-ink-3">Loading…</p>}
    </SideSheet>
  );
}
