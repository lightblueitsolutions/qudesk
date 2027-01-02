"use client";

import { ArrowRight, Check, ChevronDown, CornerUpLeft, MessageSquare, Play, Send, Ticket, Volume2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  answerPromptAction, callAgainAction, callNextAction, callTokenAction, directTokenAction, finishAction, messageOperatorsAction, moveBackAction,
} from "@/lib/calling/actions";
import { createOrderAction } from "@/lib/onward/actions";
import { UndoBar, type UndoItem } from "@/components/arrival/undo-bar";
import { Modal } from "@/components/ui/modal";
import { Badge, Panel, Table, Td } from "@/components/ui/panel";
import { useSingleKeys } from "@/components/ui/single-keys";
import {
  bigAction, effectiveState, formatDuration, GRACE_MINUTES, overrunMinutes, pressureAlert, statColour,
} from "@/lib/derivations/calling";
import { createT, type Labels } from "@/lib/labels/format";
import { formatTimeOf, type TimeFormat } from "@/lib/time/clock";
import type { CounterView, QueueRow } from "./types";
import { useLive } from "./use-live";
import { useNow } from "./use-now";
import { WaitBadge } from "./wait-badge";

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
  const [more, setMore] = useState(false);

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
  const BigIcon = action === "call_again" ? Volume2 : action === "move_back" ? CornerUpLeft : action === "finish_and_call" ? ArrowRight : action === "finish" ? Check : Play;
  const stats = [
    ["Median today", s.median_today, statColour(s.median_today, s.target)],
    ["30-day median", s.median_30, statColour(s.median_30, s.target)],
    ["Target", s.target, "none"],
    ["Served today", s.served_today, "none"],
  ] as const;

  return (
    <div className="qd-work qd-work--one" data-testid="provider-screen">
      <div>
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

        <section className={`qd-now rounded-panel border border-line bg-surface ${cur ? "qd-now--live" : "shadow-card"}`}>
          <div className="qd-now__top">
            <Badge tone={cur ? "brand" : "neutral"}>{cur ? (state === "called" ? "Now calling" : IN_SERVICE) : "Nothing called"}</Badge>
            {cur ? (
              <span className="text-ink-3">
                {state === "called" ? null : <span className="max-tablet:sr-only">{t("{Service_time}")} </span>}
                <span className="figures" aria-live="off" data-testid="stopwatch">{formatDuration(elapsed)}</span>
                {state === "called" ? <span className="max-tablet:sr-only"> · grace ends at {graceEnds}</span> : null}
              </span>
            ) : <span />}
            <b className="figures font-semibold">{view.waiting.length} waiting</b>
          </div>
          <p className={`qd-token-now ${cur ? "text-ink" : "text-line-strong"}`} data-testid="current-token">{cur ? cur.token : "—"}</p>
          {cur ? (
            <>
              {cur.person_name ? <p className="qd-now__name">{cur.person_name}</p> : null}
              {cur.phone ? <p className="figures text-body text-ink-3">{cur.phone}</p> : null}
              <div className="qd-marks mt-2 justify-center">
                {state === "called" && cur.recall_count ? <Badge tone="warn">Recall {cur.recall_count}</Badge> : null}
                {cur.label ? <Badge tone="brand">{t(LABEL_KEY[cur.label])}</Badge> : null}
                {cur.tags.map((g) => <Badge key={g.name}>{g.name}</Badge>)}
              </div>
            </>
          ) : <p className="qd-now__name text-ink-3">{empty ? "No one waiting" : t("Ready for the next {person}")}</p>}
        </section>

        <button type="button" data-testid="big-action" onClick={() => void big()} aria-busy={busy}
          disabled={busy || (!view.shift && action !== "finish") || (action === "call_next" && empty && !cur)}
          className={`qd-big ${action === "move_back" ? "qd-big--caution" : ""}`} aria-keyshortcuts="Enter">
          <BigIcon size={20} aria-hidden />{bigLabel}{bigHint ? <span className="qd-big__hint">{bigHint}</span> : null}<kbd className="qd-kbd max-tablet:hidden" aria-hidden>Enter</kbd>
        </button>
        <div className="qd-acts empty:hidden">
          {(action === "call_again" || action === "move_back") && !empty ? (
            <button type="button" className="qd-btn qd-btn--secondary" onClick={() => void callNext()} disabled={busy} aria-keyshortcuts={keys ? "N" : undefined}><ArrowRight size={16} aria-hidden /> Finish and call next{keys ? <Key k="N" /> : null}</button>
          ) : null}
          {cur && action !== "finish" ? (
            <button type="button" className="qd-btn qd-btn--secondary" onClick={() => void finish()} disabled={busy} aria-keyshortcuts={keys ? "F" : undefined}><Check size={16} aria-hidden /> Finish{keys ? <Key k="F" /> : null}</button>
          ) : null}
          {cur && state === "in_service" && cur.recall_count < view.rules.recall_limit ? (
            <button type="button" className="qd-btn qd-btn--secondary" onClick={() => void callAgain()} disabled={busy}><Volume2 size={16} aria-hidden /> Call again</button>
          ) : null}
          {canDirect ? (
            <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setDirect(true)} disabled={!view.shift} aria-keyshortcuts={keys ? "D" : undefined}>
              <Ticket size={16} aria-hidden /> {t("{Direct_token}")}{keys ? <Key k="D" /> : null}
            </button>
          ) : null}
          {cur ? sendTo.map((p) => (
            <button key={p.id} type="button" className="qd-btn qd-btn--secondary" disabled={busy}
              onClick={() => void run(`Sent ${cur.token} to ${p.name}`, () => createOrderAction(crypto.randomUUID(), p.id, cur.visit_id, counterId))}>
              <Send size={16} aria-hidden /> <span className="min-w-0 truncate">Send to {p.name}</span>
            </button>
          )) : null}
          {view.can_message ? (
            <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setMessage(true)} disabled={!view.shift} aria-keyshortcuts={keys ? "M" : undefined}>
              <MessageSquare size={16} aria-hidden /> Message operators{keys ? <Key k="M" /> : null}
            </button>
          ) : null}
          {action === "call_again" ? (
            <button type="button" className="qd-btn qd-btn--secondary" onClick={() => void moveBack()} disabled title="After the recalls"><CornerUpLeft size={16} aria-hidden /> Move back</button>
          ) : null}
        </div>
        {error ? <p className="qd-msg qd-msg--danger" role="alert">{error}</p> : null}

        <dl className="qd-figs qd-figs--4">
          {stats.map(([label, value, colour], i) => (
            <div key={label} className="px-5 py-3">
              <dt className="text-small text-ink-3">{label}</dt>
              <dd className={`figures text-fig-m font-semibold tracking-tight ${STAT_CLASS[colour]}`}>
                {value == null ? "—" : i < 3 ? <>{Math.round(value * 10) / 10} <span className="text-body font-medium tracking-normal text-ink-3">min</span></> : value}
              </dd>
            </div>
          ))}
        </dl>

        <button type="button" className="qd-btn qd-btn--ghost qd-more" aria-expanded={more} onClick={() => setMore((m) => !m)}>{more ? "Show less" : "More: served today"}<ChevronDown size={16} aria-hidden /></button>
        {more ? (
          <Panel title={t("Served today at this {counter}")} bodyClassName="">
            <div role="region" aria-label="Served today">
              <Table head={[t("{Token}"), t("{Person}"), "Called", "Waited", t("{Service_time}"), "Went on to"]} empty={view.served.length ? undefined : "None yet today."}>
                {view.served.map((r) => (
                  <tr key={r.id + r.served_at}>
                    <Td mono className="font-bold">{r.token}</Td>
                    <Td>{r.person_name ?? "—"}</Td>
                    <Td mono>{r.called_at ? time(r.called_at) : "—"}</Td>
                    <Td mono>{r.waited_seconds != null ? `${Math.round(r.waited_seconds / 60)} min` : "—"}</Td>
                    <Td mono>
                      {r.service_seconds != null ? formatDuration(r.service_seconds) : "—"}
                      {r.low_confidence ? <> <Badge tone="warn">Low confidence</Badge></> : null}
                    </Td>
                    <Td><span className="qd-marks">{(r.went_to ?? []).map((w) => <Badge key={w}>{w}</Badge>)}</span></Td>
                  </tr>
                ))}
              </Table>
            </div>
            {view.served.length >= 50 ? (
              <p className="border-t border-line px-4 py-2.5 text-small text-ink-3">This list shows the last {view.served.length} served, not more.</p>
            ) : null}
          </Panel>
        ) : null}
      </div>

      <aside>
        <Panel title={`Waiting for ${view.counter.name}`} meta={<span className="figures">{view.waiting.length}{next ? ` · oldest ${minutes(next.origin_checkin_at, now)} min` : ""}</span>} bodyClassName="">
          <div role={view.waiting.length ? "list" : undefined} className="qd-rows--head">
            {view.waiting.length === 0 ? <p className="px-4 pt-1 pb-4 text-ink-3">No one waiting.</p> : view.waiting.map((r, i) => (
              <div key={r.id} role="listitem" className={`qd-qrow group ${i ? "" : "qd-qrow--next"}`}>
                <span className="qd-qrow__token">{r.token}</span>
                <span className="qd-qrow__name">{r.person_name ?? ""}<span className="qd-marks"><RowBadges row={r} t={t} /></span></span>
                <WaitBadge minutes={minutes(r.origin_checkin_at, now)} />
                {view.can_out_of_order && r.id !== next?.id ? (
                  <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" aria-label={`Call ${r.token}`} onClick={() => void callOne(r)} disabled={busy}>Call</button>
                ) : null}
              </div>
            ))}
          </div>
        </Panel>
        {view.missed.length ? (
          <Panel title={t("{Missed}")} meta={t("A {queue_operator} can call these by number.")} bodyClassName="">
            <div className="qd-rows--head">
            {view.missed.map((r) => (
              <div key={r.id} className="qd-qrow">
                <span className="qd-qrow__token">{r.token}</span>
                <span className="qd-qrow__name">{r.person_name ?? ""}</span>
                <Badge tone="bad">{r.moveback_cycles} cycles</Badge>
              </div>
            ))}
            </div>
          </Panel>
        ) : null}
        {view.others?.length ? (
          <Panel title={t("Other {provider_plural}")}>
            {view.others.map((o) => (
              <p key={o.provider_name} className="flex justify-between gap-3 py-1.25"><span className="text-ink-3">{o.provider_name}</span><b className="figures font-semibold">{o.waiting} waiting</b></p>
            ))}
          </Panel>
        ) : null}
        {view.show_occupancy && view.hall?.seats ? (
          <Panel title={view.shift?.hall_name ?? t("{Hall}")}>
            <p className="figures font-semibold">{view.hall.occupied} of {view.hall.seats} seats · {Math.round((view.hall.occupied / view.hall.seats) * 100)}%</p>
          </Panel>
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

const Key = ({ k }: { k: string }) => <kbd className="qd-kbd max-tablet:hidden" aria-hidden>{k}</kbd>;

export function RowBadges({ row, t }: { row: QueueRow; t: ReturnType<typeof createT> }) {
  return (
    <>
      {row.label === "returning" ? <Badge tone="brand">{t("{Returning}")}</Badge> : null}
      {row.label === "transferred" ? <Badge tone="brand">{t("{Transferred}")}</Badge> : null}
      {row.label === "direct" ? <Badge tone="brand">{t("{Direct_token}")}</Badge> : null}
      {row.state === "moved_back" ? <Badge tone="outline">Moved back</Badge> : null}
      {row.headcount > 1 ? <Badge tone="outline">+{row.headcount - 1}</Badge> : null}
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
      {err ? <p className="qd-msg qd-msg--danger" role="alert">{err}</p> : null}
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
        {presets.map((p) => <button key={p} type="button" className="qd-opt w-full" onClick={() => void send(p)}>{p}</button>)}
      </div>
      <label className="qd-field">
        <span className="qd-label">Or write a message</span>
        <input className="qd-input" value={text} maxLength={200} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && text.trim()) void send(text); }} />
      </label>
      {err ? <p className="qd-msg qd-msg--danger" role="alert">{err}</p> : null}
    </Modal>
  );
}
