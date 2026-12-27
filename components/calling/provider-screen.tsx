"use client";

import { MessageSquare, Ticket } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  answerPromptAction, callAgainAction, callNextAction, callTokenAction, directTokenAction, finishAction, messageOperatorsAction, moveBackAction,
} from "@/lib/calling/actions";
import { createOrderAction } from "@/lib/onward/actions";
import { UndoBar, type UndoItem } from "@/components/arrival/undo-bar";
import { Modal } from "@/components/ui/modal";
import { Badge } from "@/components/ui/panel";
import { useSingleKeys } from "@/components/ui/single-keys";
import {
  bigAction, effectiveState, formatDuration, GRACE_MINUTES, overrunMinutes, pressureAlert, statColour,
} from "@/lib/derivations/calling";
import { createT, type Labels } from "@/lib/labels/format";
import { formatTimeOf, type TimeFormat } from "@/lib/time/clock";
import type { CounterView, QueueRow } from "./types";
import { useLive } from "./use-live";
import { useNow } from "./use-now";

interface Props {
  labels: Labels; view: CounterView; timeZone: string; timeFormat: TimeFormat; canDirect: boolean;
  /** Pipelines this counter may send a visit into (its entry counters), when the user may create orders. */
  sendTo?: { id: string; name: string }[];
}

/** Queue state names (02 §7.1), not the tenant's service noun. */
export const IN_SERVICE = "In service"; // words-ok: queue state name
const LABEL_KEY = { direct: "{Direct_token}", returning: "{Returning}", transferred: "{Transferred}" } as const;
const STAT_CLASS = { good: "text-ok", warn: "text-warn", bad: "text-bad", none: "text-ink" } as const;
const minutes = (iso: string, now: number) => Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));

/** The provider screen (ux-spec 10.3): one big action driven by the current token's call cycle. */
export function ProviderScreen({ labels, view, timeZone, timeFormat, canDirect, sendTo = [] }: Props) {
  const t = useMemo(() => createT(labels), [labels]);
  const router = useRouter();
  const keys = useSingleKeys();
  const now = useNow();
  const time = (iso: string) => formatTimeOf(iso, timeZone, timeFormat);
  const counterId = view.counter.id;
  const topics = [`counter:${counterId}`, ...(view.shift ? [`queue:${view.shift.queue_id}`] : [])];
  useLive(topics);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<UndoItem | null>(null);
  const [direct, setDirect] = useState(false);
  const [message, setMessage] = useState(false);

  const cur = view.current;
  const state = cur ? effectiveState(cur, now) : null;
  const action = bigAction(cur, view.rules.recall_limit, now, view.shift ? view.waiting.length : 0);
  const empty = view.waiting.length === 0;
  const next = view.waiting[0];
  // Every press says whom this screen was showing; if the queue has moved on, it is refused and the screen reads again.
  // Only Call next depends on who is next in line.
  const atCounter = { current: cur?.id ?? null };
  const seen = { ...atCounter, next: next?.id ?? null };

  async function run(label: string, fn: () => Promise<{ ok: true; data: { event_id?: string | null } } | { ok: false; error: string; code?: string }>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await fn();
    setBusy(false);
    if (!r.ok) { setError(r.error); if (r.code === "queue_moved_on") router.refresh(); return; }
    if (r.data.event_id) setUndo({ label, eventId: r.data.event_id, at: Date.now() });
    router.refresh();
  }
  const callNext = () => run(next ? t("{Token} {n} called", { n: next.token }) : "Done", () => callNextAction(crypto.randomUUID(), counterId, seen));
  const finish = () => run(t("{Token} {n} finished", { n: cur?.token ?? "" }), () => finishAction(crypto.randomUUID(), counterId, atCounter));
  const callAgain = () => run(t("{Token} {n} called again", { n: cur?.token ?? "" }), () => callAgainAction(crypto.randomUUID(), counterId, atCounter));
  const moveBack = () => run(t("{Token} {n} moved back", { n: cur?.token ?? "" }), () => moveBackAction(crypto.randomUUID(), counterId, atCounter));
  const callOne = (row: QueueRow) => run(t("{Token} {n} called", { n: row.token }), () => callTokenAction(crypto.randomUUID(), counterId, row.id, atCounter));
  const big = () => (action === "call_again" ? callAgain() : action === "move_back" ? moveBack() : action === "finish" ? finish() : empty && !cur ? undefined : callNext());

  const onKey = useRef<(e: KeyboardEvent) => void>(() => undefined);
  useEffect(() => {
    onKey.current = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (document.querySelector("dialog[open]") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (el && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(el.tagName)) return;
      const k = keys ? e.key.toLowerCase() : "";
      if (e.key === "Enter") { e.preventDefault(); void big(); }
      else if (k === "n" && cur && !empty) { e.preventDefault(); void callNext(); }
      else if (k === "f" && cur) { e.preventDefault(); void finish(); }
      else if (k === "d" && canDirect) { e.preventDefault(); setDirect(true); }
      else if (k === "m" && view.can_message) { e.preventDefault(); setMessage(true); }
    };
  });
  useEffect(() => {
    const h = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  // Banners: overrun at the current pace, and the pressure alert (logged so it re-shows only after 15 min).
  const median = Number(view.stats.typical_minutes ?? 10);
  const limitAt = view.shift ? new Date(new Date(view.shift.ends_at).getTime() + (view.shift.overrun_minutes ?? 15) * 60_000).toISOString() : undefined;
  const overBy = view.shift ? overrunMinutes({ id: "", name: "", waiting: view.waiting.length, median, limitAt }, now) : 0;
  const pressure = !!view.hall && pressureAlert({ occupied: view.hall.occupied, seats: view.hall.seats, hallWaiting: view.hall.waiting, mine: view.hall.mine, lastShownAt: view.last_pressure_at }, now);
  const logged = useRef(false);
  useEffect(() => {
    if (!pressure || logged.current) return;
    logged.current = true;
    void answerPromptAction({ cid: crypto.randomUUID(), locationId: view.counter.location_id, prompt: "pressure", answer: "shown", counterId, offered: { mine: view.hall?.mine } });
  }, [pressure, counterId, view.counter.location_id, view.hall?.mine]);

  const elapsed = cur?.last_called_at ? (now - new Date(cur.last_called_at).getTime()) / 1000 : 0;
  const graceEnds = formatDuration(GRACE_MINUTES * 60);
  const s = view.stats;

  const bigLabel = action === "call_again" ? "Call again" : action === "move_back" ? "Move back and call next"
    : action === "finish_and_call" ? "Finish and call next" : action === "finish" ? "Finish" : empty ? "No one waiting" : "Call next";
  const bigHint = action === "call_again" ? `recall ${(cur?.recall_count ?? 0) + 1} of ${view.rules.recall_limit}`
    : (action === "call_next" || action === "finish_and_call") && next ? t("{token} {n}", { n: next.token }) : null;

  return (
    <div className="grid gap-4 narrow:grid-cols-[minmax(0,1fr)_360px]" data-testid="provider-screen">
      <div className="flex min-w-0 flex-col gap-4">
        {!view.shift ? (
          <div className="qd-banner qd-banner--warn" role="status"><span className="qd-banner__body">{t("No {shift} is open on this {counter} now.")}</span></div>
        ) : null}
        {pressure ? (
          <div className="qd-banner qd-banner--danger" role="alert">
            <span className="qd-banner__body"><b>{t("{n} {person_plural} are waiting for you.", { n: view.hall?.mine ?? 0 })}</b> Please pick up the pace.</span>
          </div>
        ) : overBy > 0 && view.shift ? (
          <div className="qd-banner qd-banner--warn" role="status">
            <span className="qd-banner__body">
              {s.typical_source === "target" ? <>At the target of {s.typical_minutes} min each</> : "At your current pace"} you finish about <b>{overBy} min after</b> {t("your {shift} ends")} ({time(view.shift.ends_at)} + {view.shift.overrun_minutes ?? 15} min limit).
            </span>
            {view.can_message ? <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => setMessage(true)}><MessageSquare size={14} aria-hidden /> Message operators</button> : null}
          </div>
        ) : null}

        <section className="rounded-panel border border-line bg-surface">
          <div className="grid gap-4 border-b border-line p-5 tablet:grid-cols-2">
            <div className="min-w-0">
              <p className="text-small text-ink-3">
                {cur ? (state === "called" ? "Now calling" : IN_SERVICE) : "Nothing called"}
                {` · ${view.counter.name}${view.shift?.hall_name ? ` · ${view.shift.hall_name}` : ""}`}
              </p>
              <p className="qd-token-now text-ink" data-testid="current-token">{cur ? cur.token : "—"}</p>
              {cur ? (
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  {cur.person_name ? <span className="text-counter font-semibold">{cur.person_name}</span> : null}
                  {cur.phone ? <span className="figures text-caption text-ink-3">{cur.phone}</span> : null}
                  <Badge tone={state === "called" ? "info" : "ok"}>{state === "called" ? (cur.recall_count ? `Recall ${cur.recall_count}` : "Called") : IN_SERVICE}</Badge>
                  {cur.label ? <Badge tone="info">{t(LABEL_KEY[cur.label])}</Badge> : null}
                  {cur.tags.map((g) => <Badge key={g.name}>{g.name}</Badge>)}
                </div>
              ) : null}
            </div>
            <div className="tablet:text-right">
              <p className="qd-stopwatch" aria-live="off" data-testid="stopwatch">{cur ? formatDuration(elapsed) : "00:00"}</p>
              <p className="text-caption text-ink-3">{state === "called" ? `grace ends at ${graceEnds}` : t("{service_time}")}</p>
            </div>
          </div>

          <div className="flex flex-col items-center gap-3 p-5">
            <button type="button" data-testid="big-action" onClick={() => void big()} aria-busy={busy}
              disabled={busy || (!view.shift && action !== "finish") || (action === "call_next" && empty && !cur)}
              className={`qd-big ${action === "move_back" ? "qd-big--caution" : ""}`} aria-keyshortcuts="Enter">
              {bigLabel}{bigHint ? <span className="qd-big__hint">{bigHint}</span> : null}
            </button>
            <div className="flex flex-wrap justify-center gap-2">
              {(action === "call_again" || action === "move_back") && !empty ? (
                <button type="button" className="qd-btn qd-btn--secondary" onClick={() => void callNext()} disabled={busy} aria-keyshortcuts={keys ? "N" : undefined}>Finish and call next</button>
              ) : null}
              {cur && action !== "finish" ? (
                <button type="button" className="qd-btn qd-btn--secondary" onClick={() => void finish()} disabled={busy} aria-keyshortcuts={keys ? "F" : undefined}>Finish</button>
              ) : null}
              {cur && state === "in_service" && cur.recall_count < view.rules.recall_limit ? (
                <button type="button" className="qd-btn qd-btn--secondary" onClick={() => void callAgain()} disabled={busy}>Call again</button>
              ) : null}
              {canDirect ? (
                <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setDirect(true)} disabled={!view.shift} aria-keyshortcuts={keys ? "D" : undefined}>
                  <Ticket size={16} aria-hidden /> {t("{Direct_token}")}
                </button>
              ) : null}
              {cur ? sendTo.map((p) => (
                <button key={p.id} type="button" className="qd-btn qd-btn--secondary" disabled={busy}
                  onClick={() => void run(`Sent ${cur.token} to ${p.name}`, () => createOrderAction(crypto.randomUUID(), p.id, cur.visit_id, counterId))}>
                  Send to {p.name}
                </button>
              )) : null}
              {view.can_message ? (
                <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setMessage(true)} disabled={!view.shift} aria-keyshortcuts={keys ? "M" : undefined}>
                  <MessageSquare size={16} aria-hidden /> Message operators
                </button>
              ) : null}
              {action === "call_again" ? (
                <button type="button" className="qd-btn qd-btn--danger" onClick={() => void moveBack()} disabled title="After the recalls">Move back</button>
              ) : null}
            </div>
            {error ? <p className="text-body text-bad" role="alert">{error}</p> : null}
          </div>

          <dl className="grid grid-cols-2 border-t border-line tablet:grid-cols-4">
            {[
              ["Median today", s.median_today, statColour(s.median_today, s.target)],
              ["30-day median", s.median_30, statColour(s.median_30, s.target)],
              ["Target", s.target, "none"],
              ["Served today", s.served_today, "none"],
            ].map(([label, value, colour], i) => (
              <div key={String(label)} className={`flex flex-col gap-0.5 px-4 py-3 ${i ? "border-l border-line" : ""}`}>
                <dt className="text-caption text-ink-3">{label as string}</dt>
                <dd className={`figures text-h2 font-semibold ${STAT_CLASS[colour as keyof typeof STAT_CLASS]}`}>
                  {value == null ? "—" : typeof value === "number" && i < 3 ? `${Math.round(value * 10) / 10} min` : String(value)}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="rounded-panel border border-line bg-surface">
          <h2 className="flex h-13 items-center border-b border-line px-4 text-h3 font-semibold">Served today at this {t("{counter}")}</h2>
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Served today">
            <table className="w-full border-collapse text-table">
              <thead>
                <tr className="border-b border-line bg-sunken text-left text-caption text-ink-3">
                  {[t("{Token}"), t("{Person}"), "Called", "Waited", t("{Service_time}"), "Went on to"].map((h) => <th key={h} className="h-10 px-3.5 font-medium">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {view.served.length === 0 ? <tr><td colSpan={6} className="px-3.5 py-4 text-ink-3">None yet today.</td></tr> : view.served.map((r) => (
                  <tr key={r.id + r.served_at} className="h-11 border-b border-line last:border-0">
                    <td className="px-3.5 figures font-semibold">{r.token}</td>
                    <td className="px-3.5">{r.person_name ?? "—"}</td>
                    <td className="px-3.5 figures">{r.called_at ? time(r.called_at) : "—"}</td>
                    <td className="px-3.5 figures">{r.waited_seconds != null ? `${Math.round(r.waited_seconds / 60)} min` : "—"}</td>
                    <td className="px-3.5 figures">
                      {r.service_seconds != null ? formatDuration(r.service_seconds) : "—"}
                      {r.low_confidence ? <> <Badge tone="warn">Low confidence</Badge></> : null}
                    </td>
                    <td className="px-3.5"><span className="flex flex-wrap gap-1">{(r.went_to ?? []).map((w) => <Badge key={w}>{w}</Badge>)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {view.served.length >= 50 ? (
            <p className="border-t border-line px-3.5 py-2 text-caption text-ink-3">This list shows the last {view.served.length} served, not more.</p>
          ) : null}
        </section>
      </div>

      <aside className="flex flex-col gap-4">
        <section className="rounded-panel border border-line bg-surface">
          <div className="flex h-13 flex-col justify-center border-b border-line px-4">
            <h2 className="text-h3 font-semibold">Waiting for {view.counter.name}</h2>
            <span className="figures text-caption text-ink-3">
              {view.waiting.length}{view.waiting[0] ? ` · oldest ${minutes(view.waiting[0].origin_checkin_at, now)} min` : ""}
            </span>
          </div>
          <div role={view.waiting.length ? "list" : undefined}>
            {view.waiting.length === 0 ? <p className="px-4 py-4 text-ink-3">No one waiting.</p> : view.waiting.map((r) => (
              <div key={r.id} role="listitem" className="qd-qrow group">
                <span className="qd-qrow__token">{r.token}</span>
                <span className="qd-qrow__name">{r.person_name ?? ""}</span>
                <RowBadges row={r} t={t} />
                <span className="qd-qrow__wait">{minutes(r.origin_checkin_at, now)} min</span>
                {view.can_out_of_order && r.id !== view.waiting[0]?.id ? (
                  <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm opacity-0 group-focus-within:opacity-100 group-hover:opacity-100" onClick={() => void callOne(r)} disabled={busy}>Call</button>
                ) : null}
              </div>
            ))}
          </div>
        </section>
        {view.missed.length ? (
          <section className="rounded-panel border border-line bg-surface">
            <h2 className="flex h-13 items-center border-b border-line px-4 text-h3 font-semibold">{t("{Missed}")}</h2>
            {view.missed.map((r) => (
              <div key={r.id} className="qd-qrow">
                <span className="qd-qrow__token">{r.token}</span>
                <span className="qd-qrow__name">{r.person_name ?? ""}</span>
                <Badge tone="bad">{r.moveback_cycles} cycles</Badge>
              </div>
            ))}
            <p className="px-4 py-2 text-caption text-ink-3">{t("A {queue_operator} can call these by number.")}</p>
          </section>
        ) : null}
        {view.others?.length ? (
          <section className="rounded-panel border border-line bg-surface">
            <h2 className="flex h-13 items-center border-b border-line px-4 text-h3 font-semibold">{t("Other {provider_plural}")}</h2>
            {view.others.map((o) => (
              <div key={o.provider_name} className="qd-qrow"><span className="qd-qrow__name">{o.provider_name}</span><span className="qd-qrow__wait">{o.waiting} waiting</span></div>
            ))}
          </section>
        ) : null}
        {view.show_occupancy && view.hall?.seats ? (
          <section className="rounded-panel border border-line bg-surface p-4">
            <p className="text-caption text-ink-3">{view.shift?.hall_name ?? t("{Hall}")}</p>
            <p className="figures text-h3 font-semibold">{view.hall.occupied} of {view.hall.seats} seats · {Math.round((view.hall.occupied / view.hall.seats) * 100)}%</p>
          </section>
        ) : null}
      </aside>

      <DirectDialog open={direct} t={t} onClose={() => setDirect(false)} onIssue={async (name) => {
        const r = await directTokenAction(crypto.randomUUID(), counterId, name, atCounter);
        if (!r.ok) { if (r.code === "queue_moved_on") router.refresh(); return r.error; }
        setDirect(false);
        if (r.data.event_id) setUndo({ label: t("{Direct_token} {n} issued", { n: r.data.token }), eventId: r.data.event_id, at: Date.now() });
        router.refresh();
        return null;
      }} />
      <MessageDialog open={message} t={t} onClose={() => setMessage(false)} onSend={async (body) => {
        const r = await messageOperatorsAction(crypto.randomUUID(), counterId, body);
        if (!r.ok) return r.error;
        setMessage(false);
        return null;
      }} />
      <UndoBar item={undo} onDone={(undone, err) => { setUndo(null); if (err) setError(err); if (undone) router.refresh(); }} />
    </div>
  );
}

export function RowBadges({ row, t }: { row: QueueRow; t: ReturnType<typeof createT> }) {
  return (
    <>
      {row.label === "returning" ? <Badge tone="info">{t("{Returning}")}</Badge> : null}
      {row.label === "transferred" ? <Badge tone="info">{t("{Transferred}")}</Badge> : null}
      {row.label === "direct" ? <Badge>{t("{Direct_token}")}</Badge> : null}
      {row.state === "moved_back" ? <Badge tone="warn">Moved back</Badge> : null}
      {row.headcount > 1 ? <Badge>+{row.headcount - 1}</Badge> : null}
      {row.tags.map((g) => <Badge key={g.name}>{g.name}</Badge>)}
    </>
  );
}

function DirectDialog({ open, t, onClose, onIssue }: { open: boolean; t: ReturnType<typeof createT>; onClose: () => void; onIssue: (name: string) => Promise<string | null> }) {
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  async function submit() {
    setPending(true);
    const e = await onIssue(name);
    setPending(false);
    setErr(e);
    if (!e) setName("");
  }
  return (
    <Modal open={open} onClose={onClose} size="sm" title={t("{Direct_token}")}
      footer={<>
        <button type="button" className="qd-btn qd-btn--secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="qd-btn qd-btn--primary" onClick={() => void submit()} disabled={pending}>Issue D-{t("{token}")}</button>
      </>}>
      <label className="qd-field">
        <span className="qd-label">Name (optional)</span>
        <input className="qd-input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void submit(); }} autoFocus />
      </label>
      <p className="text-caption text-ink-3">{t("The {token} goes straight to you, already in progress.")}</p>
      {err ? <p className="text-body text-bad" role="alert">{err}</p> : null}
    </Modal>
  );
}

function MessageDialog({ open, t, onClose, onSend }: { open: boolean; t: ReturnType<typeof createT>; onClose: () => void; onSend: (body: string) => Promise<string | null> }) {
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const presets = [t("No more {walk_in_plural} for me today"), "Taking 10 minutes", t("Send {returning} {person_plural} next")];
  async function send(body: string) {
    const e = await onSend(body);
    setErr(e);
    if (!e) setText("");
  }
  return (
    <Modal open={open} onClose={onClose} size="sm" title="Message operators"
      footer={<>
        <button type="button" className="qd-btn qd-btn--secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="qd-btn qd-btn--primary" onClick={() => void send(text)} disabled={!text.trim()}>Send</button>
      </>}>
      <div className="flex flex-col gap-2">
        {presets.map((p) => <button key={p} type="button" className="qd-opt w-full text-left" onClick={() => void send(p)}>{p}</button>)}
      </div>
      <label className="qd-field">
        <span className="qd-label">Or write a message</span>
        <input className="qd-input" value={text} maxLength={200} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && text.trim()) void send(text); }} />
      </label>
      {err ? <p className="text-body text-bad" role="alert">{err}</p> : null}
    </Modal>
  );
}
