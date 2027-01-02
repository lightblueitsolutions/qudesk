"use client";

import { PhoneBox } from "@/components/ui/phone-input";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { advanceOrderAction, collectOrderAction, createOrderAction, lastVisitsAction, otcTokenAction, visitTrailAction, type LastVisit, type Trail } from "@/lib/onward/actions";
import { ConsentTick, useConsentTick } from "@/components/booking/consent-tick";
import { UndoBar, type UndoItem } from "@/components/arrival/undo-bar";
import { useLive } from "@/components/calling/use-live";
import { useNow } from "@/components/calling/use-now";
import { Modal } from "@/components/ui/modal";
import { Badge } from "@/components/ui/panel";
import { formatDuration } from "@/lib/derivations/calling";
import { createT, type Labels } from "@/lib/labels/format";
import { printInFrame, slipPrintUrl } from "@/lib/print/print-frame";
import { formatPlainDate, formatTimeOf, type DateFormat, type TimeFormat } from "@/lib/time/clock";
import { Matches, TokenSearchField, useTokenSearch } from "./token-search";
import { TrailChips } from "./trail";

export interface PipelineOrder {
  id: string; visit_id: string; stage_position: number; stage_name: string; last_position: number; next_name: string | null;
  opened_at: string; stage_entered_at: string; started_at: string | null; ready_at: string | null; token: string;
  person_name: string | null; phone: string | null;
}
export interface PipelineBoard {
  id: string; name: string; capacity: number | null; ready_minutes: number;
  stages: { position: number; name: string; is_done: boolean }[]; orders: PipelineOrder[];
}
export interface PipelineView {
  counter: { id: string; name: string; type: string; location_id: string };
  sees_trail: boolean; sees_last_visits: boolean;
  entry_for: { id: string; name: string; capacity: number | null; open: number }[];
  boards: PipelineBoard[];
}

const stamp = () => Date.now();

/** Pipeline entry (ux-spec 10.6) and stages (10.7) for one counter. */
export function PipelineScreen({ labels, view, timeZone, timeFormat, dateStyle, countryCode, organisationName, canCreate, canOtc, canAdvance, autoSlip }: {
  labels: Labels; view: PipelineView; timeZone: string; timeFormat: TimeFormat; dateStyle: DateFormat; countryCode: string; organisationName: string;
  canCreate: boolean; canOtc: boolean; canAdvance: boolean; autoSlip: boolean;
}) {
  const t = useMemo(() => createT(labels), [labels]);
  const router = useRouter();
  const now = useNow();
  useLive([`counter:${view.counter.id}`, ...[...view.entry_for, ...view.boards].map((p) => `pipeline:${p.id}`)]);
  const time = (iso: string) => formatTimeOf(iso, timeZone, timeFormat);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [undo, setUndo] = useState<UndoItem | null>(null);
  const [otc, setOtc] = useState<string | null>(null);

  async function act<D extends { event_id?: string | null }>(label: string, fn: () => Promise<{ ok: true; data: D } | { ok: false; error: string }>, after?: (d: D) => void) {
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await fn();
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    if (r.data.event_id) setUndo({ label, eventId: r.data.event_id, at: stamp() });
    after?.(r.data);
    router.refresh();
  }
  const advance = (o: PipelineOrder) => act(t("{Token} {n} moved on", { n: o.token }), () => advanceOrderAction(crypto.randomUUID(), o.id, view.counter.id),
    (d) => { if (d.ready && autoSlip) printInFrame(slipPrintUrl(o.id)); });
  const collect = (o: PipelineOrder) => act(t("{Token} {n} collected", { n: o.token }), () => collectOrderAction(crypto.randomUUID(), o.id, view.counter.id));

  return (
    <div className="flex flex-col gap-4">
      {error ? <p className="qd-banner qd-banner--danger" role="alert">{error}</p> : null}
      {notice ? <p className="qd-banner qd-banner--warn" role="status">{notice}</p> : null}
      {view.entry_for.length && canCreate ? (
        <Entry t={t} view={view} time={time} dateStyle={dateStyle} busy={busy} onOtc={canOtc ? setOtc : undefined}
          onSend={(pipelineId, visitId, token) => act(t("{Token} {n} sent", { n: token }), () => createOrderAction(crypto.randomUUID(), pipelineId, visitId, view.counter.id),
            (d) => setNotice((d as { over_capacity?: boolean }).over_capacity ? t("This {counter_type.pipeline} is over its capacity. The {order} was still sent.") : null))} />
      ) : null}
      {view.boards.map((b) => (
        <section key={b.id} className="flex flex-col gap-3" data-testid="pipeline-board">
          <h2 className="text-h2 font-semibold">{b.name}</h2>
          <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${b.stages.length}, minmax(200px, 1fr))` }}>
            {b.stages.map((s) => {
              const here = b.orders.filter((o) => o.stage_position === s.position);
              const oldest = here[0];
              return (
                <div key={s.position} className="flex min-w-0 flex-col rounded-panel border border-line bg-sunken">
                  <header className="flex items-baseline justify-between gap-2 border-b border-line px-3 py-2">
                    <span className="truncate font-semibold">{s.name}</span>
                    <span className="figures text-caption text-ink-3">
                      {s.is_done ? `${here.length} · on TV ${b.ready_minutes} min` : `${here.length}${oldest ? ` · oldest ${Math.round((now - new Date(oldest.stage_entered_at).getTime()) / 60_000)} min` : ""}`}
                    </span>
                  </header>
                  {here.map((o) => (
                    <div key={o.id} className="qd-order">
                      <span className="qd-order__token">{o.token}</span>
                      <span className="min-w-0 truncate text-small font-semibold">{o.person_name ?? ""}</span>
                      <span className="qd-order__clock">{formatDuration((now - new Date(o.stage_entered_at).getTime()) / 1000)}</span>
                      <span className="text-caption text-ink-3">sent {time(o.opened_at)}{o.phone ? ` · ${o.phone}` : ""}</span>
                      {canAdvance ? (
                        s.is_done ? (
                          <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => void collect(o)} disabled={busy}>Collected</button>
                        ) : (
                          <button type="button" className="qd-btn qd-btn--primary qd-btn--sm" onClick={() => void advance(o)} disabled={busy}>
                            {o.stage_position === 1 ? "Start" : o.stage_position + 1 === o.last_position ? "Ready" : `Move to ${o.next_name ?? ""}`}
                          </button>
                        )
                      ) : <span />}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
          <p className="text-caption text-ink-3">First in, first out. The stopwatch on each card counts from its last stage change.</p>
        </section>
      ))}
      {otc ? <OtcDialog t={t} countryCode={countryCode} organisationName={organisationName} onClose={() => setOtc(null)} onIssue={async (p) => {
        const r = await otcTokenAction({ cid: crypto.randomUUID(), pipelineId: otc, counterId: view.counter.id, ...p });
        if (!r.ok) return r.error;
        setOtc(null);
        setNotice(null);
        if (r.data.event_id) setUndo({ label: t("{Token} {n} issued", { n: r.data.token }), eventId: r.data.event_id, at: stamp() });
        router.refresh();
        return null;
      }} /> : null}
      <UndoBar item={undo} onDone={(undone, err) => { setUndo(null); if (err) setError(err); if (undone) router.refresh(); }} />
    </div>
  );
}

function Entry({ t, view, time, dateStyle, busy, onSend, onOtc }: {
  t: ReturnType<typeof createT>; view: PipelineView; time: (iso: string) => string; dateStyle: DateFormat; busy: boolean;
  onSend: (pipelineId: string, visitId: string, token: string) => Promise<void>; onOtc?: (pipelineId: string) => void;
}) {
  const s = useTokenSearch(view.counter.location_id);
  const [trail, setTrail] = useState<Trail | null>(null);
  const [last, setLast] = useState<{ of: string; visits: LastVisit[] } | null>(null);
  const m = s.match;
  const [pipe, setPipe] = useState(view.entry_for[0]?.id ?? "");
  const p = view.entry_for.find((x) => x.id === pipe) ?? view.entry_for[0];
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let alive = true;
    if (!m || !view.sees_trail) return;
    void visitTrailAction(m.visit_id).then((r) => { if (alive) setTrail(r.ok ? r.data : null); });
    return () => { alive = false; };
  }, [m, view.sees_trail]);
  useEffect(() => {
    let alive = true;
    if (!m || !view.sees_last_visits) return;
    void lastVisitsAction(view.counter.id, m.visit_id).then((r) => { if (alive) setLast(r.ok ? { of: m.visit_id, visits: r.data } : null); });
    return () => { alive = false; };
  }, [m, view.sees_last_visits, view.counter.id]);
  const openOrders = view.boards.flatMap((b) => b.orders.filter((o) => o.visit_id === m?.visit_id).map((o) => ({ ...o, pipeline: b.name })));
  async function send() {
    if (!m || !p) return;
    await onSend(p.id, m.visit_id, m.token);
    s.reset();
    setTrail(null);
    input.current?.focus();
  }
  return (
    <section className="flex flex-col gap-4 rounded-panel border border-line bg-surface p-5" data-testid="pipeline-entry">
      {view.entry_for.length > 1 ? (
        <div className="qd-seg flex flex-wrap gap-2" role="radiogroup" aria-label={t("{Counter_type.pipeline}")}>
          {view.entry_for.map((x) => <button key={x.id} type="button" className="qd-opt" aria-pressed={x.id === p?.id} onClick={() => setPipe(x.id)}>{x.name}</button>)}
        </div>
      ) : null}
      <TokenSearchField value={s.q} onChange={s.setQ} placeholder={t("{Token} number, mobile or name")} inputRef={input} />
      <Matches found={s.found} chosen={m?.visit_id ?? null} onChoose={s.choose} />
      <div className="qd-card-ctx min-h-20" aria-live="polite">
        {m ? (
          <>
            <p className="flex items-baseline justify-between gap-3">
              <span className="text-counter font-semibold"><span className="figures">{m.token}</span>{m.person_name ? ` · ${m.person_name}` : ""}</span>
              <span className="figures text-caption text-ink-3">{m.phone ?? ""}</span>
            </p>
            {view.sees_trail && trail && trail.visit_id === m.visit_id ? <TrailChips trail={trail} time={time} current={view.counter.name} /> : null}
            {last && last.of === m.visit_id ? (
              <p className="mt-1 text-small text-ink-3" data-testid="last-visits">
                {last.visits.length ? <>{t("Last {visit_plural}:")} {last.visits.map((v) => <span key={v.date + (v.provider_name ?? "")} className="mr-3 inline-block"><span className="figures">{formatPlainDate(v.date, dateStyle)}</span>{v.provider_name ? ` · ${v.provider_name}` : ""}</span>)}</> : t("Last {visit_plural}: none")}
              </p>
            ) : null}
            <p className="mt-1 text-small text-ink-3">
              {openOrders.length ? <>{t("Open {order_plural}:")} {openOrders.map((o) => <Badge key={o.id} tone="info">{o.pipeline} · {o.stage_name}</Badge>)}</> : t("Open {order_plural}: none today")}
            </p>
          </>
        ) : s.q.trim() ? <p className="text-ink-3">{t("No checked-in {token} {n} today.", { n: s.q.trim() })}</p> : <p className="text-ink-3">{t("Type a {token} number, mobile or name.")}</p>}
      </div>
      <div className="flex flex-col items-center gap-3">
        <button type="button" className="qd-big" onClick={() => void send()} disabled={!m || !p || busy} data-testid="big-action">Send to {p?.name ?? ""}</button>
        {onOtc && p ? <button type="button" className="qd-btn qd-btn--secondary" onClick={() => onOtc(p.id)}>Issue P-{t("{token}")}</button> : null}
      </div>
    </section>
  );
}

function OtcDialog({ t, countryCode, organisationName, onClose, onIssue }: {
  t: ReturnType<typeof createT>; countryCode: string; organisationName: string; onClose: () => void;
  onIssue: (p: { phone?: string; name?: string; consentAgreed: boolean }) => Promise<string | null>;
}) {
  const [cc, setCc] = useState(countryCode);
  const [num, setNum] = useState("");
  const digits = num.replace(/\D/g, "");
  const phone = /^\+\d{1,4}$/.test(cc) && digits.length >= 6 ? `${cc}${digits}` : "";
  const [name, setName] = useState("");
  const consent = useConsentTick(phone || null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <Modal open onClose={onClose} size="sm" title={`Issue P-${t("{token}")}`}
      pinned={consent.mobile ? <ConsentTick t={t} organisationName={organisationName} consent={consent} /> : null}
      footer={<>
        <button type="button" className="qd-btn qd-btn--secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="qd-btn qd-btn--primary" disabled={pending || !phone || !name.trim()} onClick={async () => {
          setPending(true);
          setErr(await onIssue({ phone, name: name.trim(), consentAgreed: consent.agreed }));
          setPending(false);
        }}>Issue P-{t("{token}")}</button>
      </>}>
      <div className="qd-field"><span className="qd-label">Mobile</span>
        <span className="flex gap-2">
          <PhoneBox dial={cc} onDial={setCc} value={num} onValue={setNum} />
        </span>
      </div>
      <label className="qd-field"><span className="qd-label">Name</span><input className="qd-input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></label>
      {err ? <p className="text-body text-bad" role="alert">{err}</p> : null}
    </Modal>
  );
}
