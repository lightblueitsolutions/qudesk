"use client";

import { isToken } from "@/lib/format/token";
import { ArrowRight, Check, Megaphone, Play, Volume2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  answerPromptAction, callNextAction, callTokenAction, finishAction, markReturningAction, transferAction, transferGuardAction, type GuardResult,
} from "@/lib/calling/actions";
import { UndoBar, type UndoItem } from "@/components/arrival/undo-bar";
import { CountdownConfirm } from "@/components/booking/countdown-confirm";
import { Badge, Panel } from "@/components/ui/panel";
import {
  backOfQueue, mayShowAgain, occupancy, overrunPrompt, projectedWait, typicalNote, waitGapPrompt, type Prompt, type ProviderLoad,
} from "@/lib/derivations/calling";
import { createT, type Labels } from "@/lib/labels/format";
import { formatDayOf, formatTimeOf, type TimeFormat } from "@/lib/time/clock";
import { IN_SERVICE, RowBadges } from "./provider-screen";
import { SeatMap } from "./seat-map";
import type { HallColumn, HallView, QueueRow } from "./types";
import { useLive } from "./use-live";
import { useNow } from "./use-now";
import { WaitBadge } from "./wait-badge";
import { useDateStyle } from "@/components/ui/date-style";

interface Props { labels: Labels; view: HallView; timeZone: string; timeFormat: TimeFormat; canTransfer: boolean; canReturning: boolean }

type Guard = { row: QueueRow; to: HallColumn; result: GuardResult; prompt?: PromptLog };
type PromptLog = { prompt: "wait_gap" | "overrun"; offered: unknown; answer: "started" };

const minutesSince = (iso: string, now: number) => Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
const MESSAGE_MS = 2 * 60_000;
const stamp = () => Date.now();

/** One short 440 Hz, 120 ms tone when a provider sends a message (ux-spec 2.12). */
function tone() {
  try {
    const Ctx = window.AudioContext;
    const ctx = new Ctx();
    const o = ctx.createOscillator();
    o.frequency.value = 440;
    o.connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.12);
    o.onended = () => void ctx.close();
  } catch {
    // no audio device; the banner still shows
  }
}

/** The hall desk (ux-spec 10.4): every provider's queue in the hall as columns, prompts, moves and occupancy. */
export function HallDesk({ labels, view, timeZone, timeFormat, canTransfer, canReturning }: Props) {
  const t = useMemo(() => createT(labels), [labels]);
  const router = useRouter();
  const now = useNow();
  const time = (iso: string) => formatTimeOf(iso, timeZone, timeFormat);
  const dateStyle = useDateStyle();
  const day = (iso: string) => formatDayOf(iso, timeZone, dateStyle);
  useLive([`hall:${view.hall.id}`, ...view.columns.flatMap((c) => [`counter:${c.counter_id}`, `queue:${c.queue_id}`])], {
    onMessage: (m) => { if (m.kind === "provider.messaged") tone(); },
  });

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [undo, setUndo] = useState<UndoItem | null>(null);
  const [guard, setGuard] = useState<Guard | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [offering, setOffering] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [shownKey, setShownKey] = useState<string | null>(null);
  const [byNumber, setByNumber] = useState<Record<string, string>>({});
  const [flash, setFlash] = useState<string | null>(null);

  // ---- prompts (03 §7.2, §7.3)
  // A move goes to another counter, so of two shifts at one counter only the one that has it now takes part.
  const loads: ProviderLoad[] = view.columns.filter((c) => c.calls_now).map((c) => ({
    id: c.shift_id, name: c.provider_name, waiting: c.waiting.length, median: Number(c.median_minutes) || 10,
    limitAt: new Date(new Date(c.ends_at).getTime() + (c.overrun_minutes ?? 15) * 60_000).toISOString(),
  }));
  const candidate: Prompt | null = (view.overrun_enabled ? overrunPrompt(loads, now) : null) ?? waitGapPrompt(loads, view.wait_gap_minutes);
  const promptKey = candidate ? `${candidate.kind}:${candidate.from.id}:${candidate.to.id}` : null;
  const lastShown = candidate ? view.last_prompt_at?.[candidate.kind] ?? null : null;
  const prompt = candidate && promptKey !== dismissed && (shownKey === promptKey || mayShowAgain(lastShown, now)) ? candidate : null;
  const logging = useRef<string | null>(null);
  useEffect(() => {
    if (!prompt || !promptKey || shownKey === promptKey || logging.current === promptKey) return;
    logging.current = promptKey;
    void answerPromptAction({
      cid: crypto.randomUUID(), locationId: view.hall.location_id, hallId: view.hall.id, prompt: prompt.kind, answer: "shown",
      offered: { from: prompt.from.id, to: prompt.to.id, offer: prompt.offer },
    }).then(() => setShownKey(promptKey));
  }, [prompt, promptKey, shownKey, view.hall.id, view.hall.location_id]);

  const fromCol = prompt ? view.columns.find((c) => c.shift_id === prompt.from.id) : undefined;
  const toCol = prompt ? view.columns.find((c) => c.shift_id === prompt.to.id) : undefined;
  const offerIds = new Set(offering === promptKey && fromCol && prompt ? backOfQueue(fromCol.waiting, prompt.offer).map((r) => r.id) : []);
  const promptLog: PromptLog | undefined = prompt && offering === promptKey ? { prompt: prompt.kind, offered: { from: prompt.from.id, to: prompt.to.id, offer: prompt.offer }, answer: "started" } : undefined;

  async function answer(kind: "started" | "dismissed") {
    if (!prompt || !promptKey) return;
    if (kind === "dismissed") setDismissed(promptKey); else setOffering(promptKey);
    await answerPromptAction({
      cid: crypto.randomUUID(), locationId: view.hall.location_id, hallId: view.hall.id, prompt: prompt.kind, answer: kind,
      offered: { from: prompt.from.id, to: prompt.to.id, offer: prompt.offer },
    });
    if (kind === "started") document.getElementById(`col-${prompt.from.id}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  // ---- actions
  async function act<D extends { event_id?: string | null }>(label: string, fn: () => Promise<{ ok: true; data: D } | { ok: false; error: string; code?: string }>, after?: (d: D) => void) {
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await fn();
    setBusy(false);
    setMenu(null);
    if (!r.ok) { setError(r.error); if (r.code === "queue_moved_on") router.refresh(); return; }
    if (r.data.event_id) setUndo({ label, eventId: r.data.event_id, at: stamp() });
    after?.(r.data);
    router.refresh();
  }
  // Every press says whom the column was showing; if the queue has moved on, it is refused and the board reads again.
  // Only Call next depends on who is next in line.
  const atCounter = (c: HallColumn) => ({ current: c.current?.id ?? null });
  const seen = (c: HallColumn) => ({ ...atCounter(c), next: c.waiting[0]?.id ?? null });
  const callNext = (c: HallColumn) => act(`Called at ${c.counter_name}`, () => callNextAction(crypto.randomUUID(), c.counter_id, seen(c)));
  const finish = (c: HallColumn) => act(t("{Token} {n} finished", { n: c.current?.token ?? "" }), () => finishAction(crypto.randomUUID(), c.counter_id, atCounter(c)));
  const callRow = (c: HallColumn, r: QueueRow) => act(t("{Token} {n} called", { n: r.token }), () => callTokenAction(crypto.randomUUID(), c.counter_id, r.id, atCounter(c)));
  async function move(r: QueueRow, to: HallColumn) {
    if (busy) return;
    setBusy(true);
    const g = await transferGuardAction(r.id, to.shift_id);
    setBusy(false);
    if (!g.ok) { setError(g.error); return; }
    if (g.data.fires) { setGuard({ row: r, to, result: g.data, prompt: promptLog }); return; }
    await doMove(r, to, false, promptLog);
  }
  const doMove = (r: QueueRow, to: HallColumn, override: boolean, p?: PromptLog) =>
    act(t("{Token} {n} moved to {who}", { n: r.token, who: to.provider_name }),
      () => transferAction({ cid: crypto.randomUUID(), entryId: r.id, toShiftId: to.shift_id, guardOverride: override, prompt: p }),
      (d) => setFlash(d.queue_entry_id));
  const returning = (visitId: string, token: string, from: string, to: HallColumn) =>
    act(t("{Token} {n} marked {returning}", { n: token }), () => markReturningAction(crypto.randomUUID(), visitId, from, to.shift_id), (d) => setFlash(d.queue_entry_id));
  function callByNumber(c: HallColumn) {
    const row = c.missed.find((m) => isToken(byNumber[c.shift_id] ?? "", m));
    if (!row) { setError(t("No {missed} {token} with that number in this column.")); return; }
    setByNumber((b) => ({ ...b, [c.shift_id]: "" }));
    void callRow(c, row);
  }

  // ---- keyboard: arrows move between rows and columns, Enter opens the row menu
  function onBoardKey(e: ReactKeyboardEvent<HTMLDivElement>) {
    const el = e.target as HTMLElement;
    const col = Number(el.dataset.col);
    const row = Number(el.dataset.row);
    if (Number.isNaN(col) || Number.isNaN(row)) return;
    const go = (c: number, r: number) => {
      const target = e.currentTarget.querySelector<HTMLElement>(`[data-col="${c}"][data-row="${r}"]`)
        ?? e.currentTarget.querySelector<HTMLElement>(`[data-col="${c}"][data-row="0"]`);
      if (target) { e.preventDefault(); target.focus(); }
    };
    if (e.key === "ArrowDown") go(col, row + 1);
    else if (e.key === "ArrowUp") go(col, Math.max(0, row - 1));
    else if (e.key === "ArrowRight") go(col + 1, row);
    else if (e.key === "ArrowLeft") go(Math.max(0, col - 1), row);
    else if (e.key === "Enter" && el.dataset.entry) { e.preventDefault(); setMenu((m) => (m === el.dataset.entry ? null : el.dataset.entry ?? null)); }
    else if (e.key === "Escape") setMenu(null);
  }

  const occ = occupancy(view.hall.occupied, view.hall.seats);
  const hallWaiting = view.columns.reduce((n, c) => n + c.waiting.length, 0);
  const recentMessages = view.messages.filter((m) => now - new Date(m.created_at).getTime() < MESSAGE_MS);

  return (
    <div className="flex flex-col gap-4" data-testid="hall-desk">
      {recentMessages.map((m) => (
        <div key={m.id} className="qd-banner qd-banner--warn" role="status">
          <Megaphone size={18} aria-hidden />
          <span className="qd-banner__body"><b>{m.provider_name ?? t("{Provider}")} · {time(m.created_at)}:</b> {m.body}</span>
        </div>
      ))}
      {prompt ? (
        <div className="qd-banner qd-banner--warn flex-wrap" role="status" data-testid="prompt-banner">
          <span className="qd-banner__body">
            {prompt.kind === "overrun" ? <b>{prompt.from.name} will overrun by about {prompt.overBy} min. </b> : <b>{prompt.from.name} {prompt.fromMinutes} min, {prompt.to.name} {prompt.toMinutes} min. </b>}
            Offer up to {prompt.offer} from the back of {prompt.from.name}&apos;s {t("{queue}")}. {t("Ask each {person} before you move them.")}
          </span>
          {offering !== promptKey && canTransfer ? <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => void answer("started")}>Start offering</button> : null}
          <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => void answer("dismissed")}>Dismiss</button>
        </div>
      ) : null}
      {error ? <p className="qd-msg qd-msg--danger" role="alert">{error}</p> : null}

      <div className="qd-work">
        <div className="qd-board" onKeyDown={onBoardKey}>
          {view.columns.length === 0 ? <div className="rounded-panel border border-line bg-surface p-9 text-center text-ink-3 shadow-card">{t("No {provider} is on {shift} in this {hall} now.")}</div> : null}
          {view.columns.map((c, ci) => {
            const others = view.columns.filter((o) => o.counter_id !== c.counter_id);
            const rows = c.waiting;
            const back = fromCol?.shift_id === c.shift_id;
            const comingBack = view.returning_soon.filter((r) => r.provider_id === c.provider_id);
            const calls = c.call_by !== "provider" && c.calls_now;
            let ri = 0;
            return (
              <section key={c.shift_id} id={`col-${c.shift_id}`} className="qd-col">
                <header>
                  <div className="flex items-center gap-2">
                    <h2 className="min-w-0 flex-1 truncate text-body font-semibold">{c.provider_name}</h2>
                    <Badge tone="outline"><span className="figures">{rows.length} waiting</span></Badge>
                  </div>
                  <p className="figures text-small text-ink-3">{c.counter_name} · ~{Math.round(projectedWait({ waiting: rows.length, median: Number(c.median_minutes) || 10 }))} min · {Math.round(Number(c.median_minutes))} min each ({typicalNote(c.typical_source)})</p>
                </header>
                <div className="qd-job" {...(c.current ? { tabIndex: 0, "data-col": ci, "data-row": ri++ } : {})}>
                  <div className="flex items-center justify-between gap-2 text-small">
                    <span className="text-ink-3">{c.current ? (c.current.state === "called" ? "Now calling" : IN_SERVICE) : "Nothing called"}</span>
                    {c.current?.last_called_at ? <span className="figures">{minutesSince(c.current.last_called_at, now)} min</span> : null}
                  </div>
                  {c.current ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="qd-job__token qd-job__token--now">{c.current.token}</span>
                      <span className="min-w-0 flex-1 truncate">{c.current.person_name ?? ""}</span>
                      {c.current.state === "called" && c.current.recall_count ? <Badge tone="warn">Recall {c.current.recall_count}</Badge> : null}
                    </div>
                  ) : null}
                  {calls ? (
                    <>
                      <button type="button" className="qd-btn qd-btn--primary qd-btn--lg w-full" onClick={() => void callNext(c)} disabled={busy || !rows.length} aria-label={`${c.current ? "Finish and call next" : "Call next"} at ${c.counter_name}`}>
                        {c.current ? <ArrowRight size={16} aria-hidden /> : <Play size={16} aria-hidden />}{c.current ? "Finish and call next" : "Call next"}
                      </button>
                      {c.current ? <button type="button" className="qd-btn qd-btn--secondary w-full" onClick={() => void finish(c)} disabled={busy} aria-label={`Finish ${c.current.token} at ${c.counter_name}`}><Check size={16} aria-hidden />Finish</button> : null}
                    </>
                  ) : null}
                </div>
                <div className="qd-rows rounded-panel border border-line bg-surface shadow-card">
                {rows.length === 0 ? <p className="px-4 py-5 text-center text-ink-3">No one waiting.</p> : rows.map((r) => {
                  const offer = back && offerIds.has(r.id);
                  return (
                    <div key={r.id}>
                      <div className={`qd-qrow ${offer ? "qd-qrow--offer" : ""} ${flash === r.id ? "qd-qrow--flash" : ""}`} tabIndex={0} data-col={ci} data-row={ri++} data-entry={r.id}
                        onClick={() => setMenu((m) => (m === r.id ? null : r.id))}>
                        <span className="qd-qrow__token">{r.token}</span>
                        <span className="qd-qrow__name">{r.person_name ?? ""}<span className="qd-marks"><RowBadges row={r} t={t} /></span></span>
                        {offer && toCol && canTransfer ? (
                          <button type="button" className="qd-btn qd-btn--primary qd-btn--sm" onClick={(e) => { e.stopPropagation(); void move(r, toCol); }} disabled={busy}>Move to {toCol.provider_name}</button>
                        ) : null}
                        <WaitBadge minutes={minutesSince(r.origin_checkin_at, now)} />
                      </div>
                      {menu === r.id ? (
                        <div className="flex flex-wrap gap-2 border-t border-line bg-sunken px-4 py-2.5" role="menu">
                          {calls ? <button type="button" role="menuitem" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => void callRow(c, r)} disabled={busy}><Volume2 size={14} aria-hidden />Call</button> : null}
                          {canTransfer ? others.map((o) => (
                            <button key={o.shift_id} type="button" role="menuitem" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => void move(r, o)} disabled={busy}><ArrowRight size={14} aria-hidden />Move to {o.provider_name}</button>
                          )) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
                </div>
                {c.missed.length ? (
                  <div className="rounded-panel border border-line bg-surface shadow-card">
                    <h3 className="px-4 pt-3 pb-1.5 text-small font-semibold">{t("{Missed}")}</h3>
                    {c.missed.map((r) => (
                      <div key={r.id} className="qd-qrow" tabIndex={0} data-col={ci} data-row={ri++}>
                        <span className="qd-qrow__token">{r.token}</span>
                        <span className="qd-qrow__name">{r.person_name ?? ""}</span>
                        <Badge tone="bad">{r.moveback_cycles} cycles</Badge>
                      </div>
                    ))}
                    {c.call_by !== "provider" && c.missed_now ? (
                      <form className="flex gap-2 border-t border-line px-4 py-2.5" onSubmit={(e) => { e.preventDefault(); callByNumber(c); }}>
                        <input className="qd-input min-w-0 flex-1" placeholder="Call by number" aria-label={`Call by number for ${c.provider_name}`}
                          value={byNumber[c.shift_id] ?? ""} onChange={(e) => setByNumber((b) => ({ ...b, [c.shift_id]: e.target.value }))} inputMode="numeric" />
                        <button type="submit" className="qd-btn qd-btn--secondary" disabled={busy}>Call</button>
                      </form>
                    ) : null}
                  </div>
                ) : null}
                {comingBack.length && canReturning ? (
                  <div className="rounded-panel border border-line bg-surface shadow-card">
                    <h3 className="px-4 pt-3 pb-1.5 text-small font-semibold">{t("{Returning} soon")}</h3>
                    {comingBack.map((r) => (
                      <div key={r.visit_id}>
                        <div className="qd-qrow" tabIndex={0} data-col={ci} data-row={ri++}>
                          <span className="qd-qrow__token">{r.token}</span>
                          <span className="qd-qrow__name">{r.person_name ?? ""}</span>
                          <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => setMenu((m) => (m === `ret:${r.visit_id}` ? null : `ret:${r.visit_id}`))}>{t("{Returning}")}</button>
                        </div>
                        {menu === `ret:${r.visit_id}` ? (
                          <div className="flex flex-wrap gap-2 border-t border-line bg-sunken px-4 py-2.5" role="menu">
                            {view.return_from.length === 0 ? <span className="text-small text-ink-3">{t("Add a {counter_type.touchpoint} or {counter_type.pipeline} first.")}</span> : view.return_from.map((f) => (
                              <button key={f.id} type="button" role="menuitem" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => void returning(r.visit_id, r.token, f.id, c)} disabled={busy}>
                                {t("{Returning}")} from {f.name}
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>

        <aside>
          {view.messages.length ? (
            <Panel title="Messages">
              <ul className="flex flex-col gap-2.5">
                {view.messages.slice(0, 10).map((m) => (
                  <li key={m.id} className="flex flex-col items-start gap-0.5">
                    <span className="rounded-row bg-sunken px-3 py-1.75">{m.body}</span>
                    <span className="figures text-caption text-ink-3">{m.provider_name ? `${m.provider_name}, ` : ""}{time(m.created_at)}</span>
                  </li>
                ))}
              </ul>
              {view.messages.length > 10 ? <p className="mt-2 text-caption text-ink-3">{view.messages.length - 10} earlier messages are not shown.</p> : null}
            </Panel>
          ) : null}
          <Panel title={t("{Hall} occupancy")} meta={view.hall.name ?? undefined}>
            <p className="mb-2.5 flex items-center justify-between gap-2"><b className="figures font-semibold">{view.hall.occupied} of {view.hall.seats ?? "—"} seats</b><Badge><span className="figures">{Math.round(occ.share * 100)}% full</span></Badge></p>
            <SeatMap occupied={view.hall.occupied} seats={view.hall.seats ?? 0} band={occ.band} />
          </Panel>
          <Panel title={t("{Provider} pressure")} meta="Share of everyone waiting here">
            {view.columns.map((c) => {
              const share = hallWaiting ? c.waiting.length / hallWaiting : 0;
              return (
                <div key={c.shift_id} className="py-1.5">
                  <div className="mb-1 flex justify-between gap-2 text-small"><span className="font-medium">{c.provider_name}</span><span className="figures">{c.waiting.length} of {hallWaiting} waiting</span></div>
                  <div className="qd-meter" role="meter" aria-label={`${c.provider_name} share`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}><span style={{ width: `${Math.round(share * 100)}%` }} /></div>
                </div>
              );
            })}
          </Panel>
        </aside>
      </div>

      {guard ? (
        <CountdownConfirm open title="Check before you move" action={`Move to ${guard.to.provider_name}`}
          start={async () => guard.result.seconds} onCancel={() => setGuard(null)}
          onConfirm={() => { const g = guard; setGuard(null); void doMove(g.row, g.to, true, g.prompt); }}>
          <ul className="flex flex-col gap-2 text-body">
            {guard.result.rules.map((r) => (
              <li key={r.rule}>
                {r.rule === "continuation"
                  ? <>{t("{Person}")} was served by <b>{r.provider_name}</b> on {day(r.at)}. A follow-up usually stays with the same {t("{provider}")}.</>
                  : <>{t("{Person}")} was served by <b>{r.provider_name}</b> on {day(r.at)}. They may have chosen to leave that {t("{provider}")}.</>}
              </li>
            ))}
          </ul>
          <p className="text-caption text-ink-3">Ask the {t("{person}")}. Moving anyway is recorded.</p>
        </CountdownConfirm>
      ) : null}
      <UndoBar item={undo} onDone={(undone, err) => { setUndo(null); if (err) setError(err); if (undone) router.refresh(); }} />
    </div>
  );
}
