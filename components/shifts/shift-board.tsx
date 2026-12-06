"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type PointerEvent as ReactPointerEvent } from "react";
import { applyShiftPlanAction, type BoardChange } from "@/app/actions/shift-board";
import { createT, type Labels } from "@/lib/labels/format";
import { bySlotTime, overlaps, pickCounter, slotKey, type Placed, type Slot, type SlotCaps } from "@/lib/shifts/board";
import type { ShiftBoardData } from "@/lib/server/shift-board";
import { ShiftTimesButton } from "./shift-times";

/**
 * The Shifts board (D-0116). Rows are the location's shift times, columns are days. A
 * {provider} is dragged (mouse or touch) or picked and placed (tap or keyboard) onto a
 * slot; the change shows as pending until Confirm saves every change through the same
 * checked database functions as Settings and the sheet upload.
 */

type Pending =
  | { cid: string; op: "add"; providerId: string; counterId: string; date: string; start: string; end: string; caps?: SlotCaps; error?: string }
  | { cid: string; op: "move"; shiftId: string; providerId: string; counterId: string; date: string; start: string; end: string; error?: string }
  | { cid: string; op: "cancel"; shiftId: string; error?: string };

/** What is being dragged or was picked: a provider from the list, a saved shift, or a pending add. */
type Held = { kind: "provider"; id: string } | { kind: "shift"; id: string } | { kind: "pending"; cid: string };

interface Props {
  labels: Labels;
  locationId: string;
  days: string[];
  today: string;
  timeFormat: "12h" | "24h";
  canEdit: boolean;
  data: ShiftBoardData;
}

const uid = () => crypto.randomUUID();

export function ShiftBoard({ labels, locationId, days, today, timeFormat, canEdit, data }: Props) {
  const t = useMemo(() => createT(labels), [labels]);
  const router = useRouter();
  const [pending, setPending] = useState<Pending[]>([]);
  const [held, setHeld] = useState<Held | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [saving, startSaving] = useTransition();
  const [saved, setSaved] = useState<number | null>(null);

  const providerName = useMemo(() => new Map(data.providers.map((p) => [p.id, p.name])), [data.providers]);
  const counterName = useMemo(() => new Map(data.counters.map((c) => [c.id, c.name])), [data.counters]);
  const shiftById = useMemo(() => new Map(data.shifts.map((s) => [s.id, s])), [data.shifts]);
  const usual = useMemo(() => new Map(data.providers.map((p) => [p.id, p.usual])), [data.providers]);
  const counterIds = useMemo(() => data.counters.map((c) => c.id), [data.counters]);

  const slots = useMemo(() => [...data.slots].sort(bySlotTime), [data.slots]);

  const clock = useCallback((hhmm: string) => {
    if (timeFormat === "24h") return hhmm;
    const [h, m] = hhmm.split(":").map(Number) as [number, number];
    return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
  }, [timeFormat]);
  const limits = (c: SlotCaps) => [[c.prebook_cap, c.prebook_block], [c.walkin_cap, c.walkin_block], [c.online_cap, c.online_block]]
    .map(([n, b]) => (n === null ? "–" : `${n}${b === "hard" ? "!" : ""}`)).join(" / ");
  const dayLabel = (iso: string) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

  /** Every shift as it will be once the pending changes are saved, for clash checks. */
  const placedExcept = useCallback((skip: { shiftId?: string; cid?: string }): Placed[] => {
    const gone = new Set(pending.filter((p) => p.op !== "add").map((p) => (p as { shiftId: string }).shiftId));
    const out: Placed[] = data.shifts.filter((s) => !gone.has(s.id) && s.id !== skip.shiftId).map((s) => ({ ...s }));
    for (const p of pending) if (p.op !== "cancel" && p.cid !== skip.cid && (p.op === "add" || p.shiftId !== skip.shiftId)) out.push(p);
    return out;
  }, [data.shifts, pending]);

  const closed = useMemo(() => new Set(data.closed), [data.closed]);
  const cellOpen = (date: string) => canEdit && date >= today && !closed.has(date);

  const say = useCallback((code: "overlaps_provider" | "overlaps_counter" | "closed" | "past", who?: string) => {
    const words = {
      overlaps_provider: t("{name} already has a {shift} at that time.", { name: who ?? "" }),
      overlaps_counter: t("Every {counter_type.service} is taken at that time."),
      closed: t("The {location} is closed that day."),
      past: "That day has passed.",
    };
    setNotice(words[code]);
  }, [t]);

  /** Places what is held on one slot of one day. */
  const place = useCallback((what: Held, date: string, slot: Slot) => {
    setSaved(null);
    if (closed.has(date)) return say("closed");
    if (date < today) return say("past");
    if (what.kind === "provider") {
      const r = pickCounter({ date, slot, providerId: what.id, usual: usual.get(what.id) ?? null, counters: counterIds, placed: placedExcept({}) });
      if (!r.counterId) return say(r.problem!, providerName.get(what.id));
      setPending((ps) => [...ps, { cid: uid(), op: "add", providerId: what.id, counterId: r.counterId!, date, start: slot.start, end: slot.end, caps: slot.caps }]);
    } else if (what.kind === "shift") {
      const s = shiftById.get(what.id);
      if (!s || s.booked > 0) return;
      if (s.date === date && s.start === slot.start && s.end === slot.end) { setPending((ps) => ps.filter((p) => !(p.op === "move" && p.shiftId === s.id))); return; }
      const r = pickCounter({ date, slot, providerId: s.providerId, usual: s.counterId, counters: counterIds, placed: placedExcept({ shiftId: s.id }) });
      if (!r.counterId) return say(r.problem!, providerName.get(s.providerId));
      setPending((ps) => [...ps.filter((p) => !(p.op !== "add" && p.shiftId === s.id)),
        { cid: uid(), op: "move", shiftId: s.id, providerId: s.providerId, counterId: r.counterId!, date, start: slot.start, end: slot.end }]);
    } else {
      const p = pending.find((x) => x.cid === what.cid);
      if (!p || p.op === "cancel") return;
      const r = pickCounter({ date, slot, providerId: p.providerId, usual: p.counterId, counters: counterIds, placed: placedExcept({ cid: p.cid }) });
      if (!r.counterId) return say(r.problem!, providerName.get(p.providerId));
      setPending((ps) => ps.map((x) => (x.cid === p.cid ? { ...p, cid: uid(), counterId: r.counterId!, date, start: slot.start, end: slot.end, caps: slot.caps, error: undefined } : x)));
    }
    setNotice(null);
  }, [closed, today, usual, counterIds, placedExcept, providerName, shiftById, pending, say]);

  const setCounter = (cid: string, counterId: string) => {
    const p = pending.find((x) => x.cid === cid);
    if (!p || p.op === "cancel") return;
    const clash = placedExcept({ cid }).some((x) => x.date === p.date && x.counterId === counterId && overlaps(x, p));
    if (clash) return say("overlaps_counter");
    setPending((ps) => ps.map((x) => (x.cid === cid ? { ...p, cid: uid(), counterId, error: undefined } : x)));
  };
  const remove = (shiftId: string) => setPending((ps) => [...ps.filter((p) => p.op === "add" || p.shiftId !== shiftId), { cid: uid(), op: "cancel", shiftId }]);
  const undo = (cid: string) => setPending((ps) => ps.filter((p) => p.cid !== cid));

  // ------------------------------------------------------------ pointer drag (mouse, pen and touch)
  const drag = useRef<{ what: Held; x: number; y: number; moved: boolean; label: string } | null>(null);
  const [ghost, setGhost] = useState<{ x: number; y: number; label: string } | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const cellAt = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-cell]");
    return el && el.dataset.open === "1" ? el : null;
  };
  const onPointerDown = (what: Held, label: string) => (e: ReactPointerEvent<HTMLElement>) => {
    if (!canEdit || e.button !== 0) return;
    drag.current = { what, x: e.clientX, y: e.clientY, moved: false, label };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
    d.moved = true;
    setGhost({ x: e.clientX, y: e.clientY, label: d.label });
    setOver(cellAt(e.clientX, e.clientY)?.dataset.cell ?? null);
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    drag.current = null;
    setGhost(null);
    setOver(null);
    if (!d) return;
    if (!d.moved) { setHeld((h) => (h && JSON.stringify(h) === JSON.stringify(d.what) ? null : d.what)); return; }
    const cell = cellAt(e.clientX, e.clientY);
    if (cell) place(d.what, cell.dataset.date!, { start: cell.dataset.start!, end: cell.dataset.end! });
  };
  const onPointerCancel = () => { drag.current = null; setGhost(null); setOver(null); };
  const dragProps = (what: Held, label: string) => canEdit ? {
    onPointerDown: onPointerDown(what, label), onPointerMove, onPointerUp, onPointerCancel,
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setHeld((h) => (h && JSON.stringify(h) === JSON.stringify(what) ? null : what)); } },
  } : {};

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setHeld(null); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);

  const isHeld = (w: Held) => held !== null && JSON.stringify(held) === JSON.stringify(w);
  const heldLabel = held ? (held.kind === "provider" ? providerName.get(held.id) : held.kind === "shift" ? providerName.get(shiftById.get(held.id)?.providerId ?? "") : providerName.get((pending.find((p) => p.cid === held.cid) as { providerId?: string } | undefined)?.providerId ?? "")) : null;

  // ------------------------------------------------------------ confirm
  const cancels = pending.filter((p) => p.op === "cancel").length;
  const bookedLost = pending.reduce((n, p) => n + (p.op === "cancel" ? shiftById.get(p.shiftId)?.booked ?? 0 : 0), 0);
  const confirm = () => {
    setNotice(null);
    const changes: BoardChange[] = pending.map((p) => {
      if (p.op === "add") return { op: "add", cid: p.cid, providerId: p.providerId, counterId: p.counterId, date: p.date, start: p.start, end: p.end, caps: p.caps };
      if (p.op === "cancel") return { op: "cancel", cid: p.cid, shiftId: p.shiftId };
      const s = shiftById.get(p.shiftId)!;
      return {
        op: "move", cid: p.cid, shiftId: p.shiftId, providerId: p.providerId, counterId: p.counterId, hallId: p.counterId === s.counterId ? s.hallId : null,
        date: p.date, start: p.start, end: p.end, caps: s.caps,
      };
    });
    startSaving(async () => {
      const r = await applyShiftPlanAction({ locationId, reason, changes });
      if (r.error) { setNotice(r.error); return; }
      const bad = new Map(r.results.filter((x) => !x.ok).map((x) => [x.cid, x.error]));
      // A failed change keeps its place on the board with a fresh id, so trying again is a new attempt.
      setPending((ps) => ps.filter((p) => bad.has(p.cid)).map((p) => ({ ...p, cid: uid(), error: bad.get(p.cid) })));
      setSaved(r.results.length - bad.size);
      if (!bad.size) setReason("");
      setHeld(null);
      router.refresh();
    });
  };

  // ------------------------------------------------------------ render
  const weekCount = (providerId: string) =>
    data.shifts.filter((s) => s.providerId === providerId).length + pending.filter((p) => p.op === "add" && p.providerId === providerId).length
    - pending.filter((p) => p.op === "cancel" && shiftById.get(p.shiftId)?.providerId === providerId).length;

  if (!data.providers.length || !data.counters.length) {
    return <p className="rounded-panel border border-line bg-surface p-4 text-table text-ink-3">{t("Add a {counter_type.service} and a {provider} at this {location} first, in Settings.")}</p>;
  }

  return (
    <div className="flex flex-col gap-4 desktop:flex-row desktop:items-start">
      {/* Provider list: drag from here, or tap one and then tap a slot. */}
      <section aria-label={t("{Provider_plural}")} className="flex shrink-0 flex-col gap-2 rounded-panel border border-line bg-surface p-3 desktop:sticky desktop:top-0 desktop:w-44">
        <h2 className="text-caption font-semibold uppercase text-ink-3">{t("{Provider_plural}")}</h2>
        <p className="text-caption text-ink-3">{canEdit ? t("Drag a {provider} onto a time, or tap one and then tap the time.") : t("You can see {shift_plural} here; changing them needs a role that manages them.")}</p>
        <ul className="flex flex-wrap gap-2 desktop:flex-col">
          {data.providers.map((p) => {
            const w: Held = { kind: "provider", id: p.id };
            return (
              <li key={p.id}>
                <button
                  type="button"
                  data-testid="board-provider"
                  aria-pressed={isHeld(w)}
                  disabled={!canEdit}
                  className={`flex w-full touch-none select-none items-center justify-between gap-2 rounded-control border px-3 py-2 text-left text-table ${isHeld(w) ? "border-brand bg-brand-subtle" : "border-line bg-raised hover:border-line-strong"} ${canEdit ? "cursor-grab active:cursor-grabbing" : ""}`}
                  {...dragProps(w, p.name)}
                >
                  <span className="font-semibold text-ink">{p.name}</span>
                  <span className="figures text-caption text-ink-3" title={t("{Shift_plural} on this board")}>{Math.max(0, weekCount(p.id))}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div aria-live="polite" className="min-h-0">
          {held ? (
            <div className="qd-msg qd-msg--info flex items-center gap-3" role="status">
              <div className="qd-msg__body flex-1">{t("Placing {name}. Tap a time to put them there. Esc to stop.", { name: heldLabel ?? "" })}</div>
              <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => setHeld(null)}>Stop</button>
            </div>
          ) : notice ? (
            <div className="qd-msg qd-msg--warn" role="alert"><div className="qd-msg__body">{notice}</div></div>
          ) : saved ? (
            <div className="qd-msg qd-msg--ok" role="status"><div className="qd-msg__body">{saved === 1 ? "1 change saved." : `${saved} changes saved.`}</div></div>
          ) : null}
        </div>

        <div className="overflow-x-auto rounded-panel border border-line bg-surface">
          <table className="w-full border-collapse text-table" data-testid="shift-board">
            <thead>
              <tr className="border-b border-line text-left text-caption text-ink-3">
                <th scope="col" className="sticky left-0 z-1 h-10 w-28 bg-surface px-3 font-semibold">Time</th>
                {days.map((d) => (
                  <th key={d} scope="col" className={`min-w-28 px-2 font-semibold ${d === today ? "text-brand-text" : ""}`}>
                    {dayLabel(d)}{d === today ? " · Today" : ""}{closed.has(d) ? " · Closed" : ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {slots.map((slot) => (
                <tr key={slotKey(slot)} className="border-b border-line align-top last:border-b-0">
                  <th scope="row" className="figures sticky left-0 z-1 whitespace-nowrap bg-surface px-3 py-2 text-left font-semibold text-ink">
                    {slot.name ? <span className="block text-caption font-semibold uppercase text-ink-3">{slot.name}</span> : null}
                    {clock(slot.start)}<span className="block text-caption font-normal text-ink-3">to {clock(slot.end)}</span>
                    {slot.caps ? <span className="block text-caption font-normal text-ink-4" title={t("Default limits: pre-book / {walk_in} / online")}>{limits(slot.caps)}</span> : null}
                  </th>
                  {days.map((date) => {
                    const key = `${date}|${slotKey(slot)}`;
                    const open = cellOpen(date);
                    const inSlot = data.shifts.filter((s) => s.date === date && s.start === slot.start && s.end === slot.end);
                    const adds = pending.filter((p): p is Extract<Pending, { op: "add" | "move" }> => (p.op === "add" || p.op === "move") && p.date === date && p.start === slot.start && p.end === slot.end);
                    return (
                      <td
                        key={date}
                        data-cell={key}
                        data-date={date}
                        data-start={slot.start}
                        data-end={slot.end}
                        data-open={open ? "1" : "0"}
                        className={`h-16 px-2 py-2 ${closed.has(date) || date < today ? "bg-sunken" : date === today ? "bg-brand-subtle/30" : ""} ${over === key ? "outline-2 -outline-offset-2 outline-brand bg-brand-subtle" : ""}`}
                      >
                        <div className="flex flex-col gap-1">
                          {inSlot.map((s) => {
                            const moved = pending.find((p) => p.op === "move" && p.shiftId === s.id);
                            const cancel = pending.find((p) => p.op === "cancel" && p.shiftId === s.id);
                            const w: Held = { kind: "shift", id: s.id };
                            const name = providerName.get(s.providerId) ?? "";
                            const locked = s.booked > 0 || s.date < today;
                            return (
                              <div key={s.id} className={`flex items-stretch rounded-control border text-caption ${cancel ? "border-bad bg-bad-bg" : moved ? "border-dashed border-line-strong opacity-60" : isHeld(w) ? "border-brand bg-brand-subtle" : "border-line bg-raised"}`} data-testid="board-shift">
                                <button
                                  type="button"
                                  aria-pressed={isHeld(w)}
                                  disabled={!canEdit || locked || Boolean(cancel)}
                                  title={s.booked ? t("{n} {booking_plural} hold this {shift}; it stays where it is. Cancel it in Settings to move them.", { n: s.booked }) : undefined}
                                  aria-label={`${name}, ${counterName.get(s.counterId) ?? ""}${moved ? ", moving" : ""}${cancel ? ", removing" : ""}`}
                                  className={`min-w-0 flex-1 touch-none select-none px-2 py-1 text-left ${canEdit && !locked && !cancel ? "cursor-grab" : ""}`}
                                  {...(locked || cancel ? {} : dragProps(w, name))}
                                >
                                  <span className={`block truncate font-semibold text-ink ${cancel ? "line-through" : ""}`}>{name}</span>
                                  <span className="block truncate text-ink-3">
                                    {counterName.get(s.counterId) ?? ""}
                                    {s.booked ? <span className="figures"> · {s.booked} booked</span> : null}
                                    {cancel ? " · removing" : moved ? " · moving" : ""}
                                  </span>
                                </button>
                                {canEdit && s.date >= today ? (
                                  cancel ? (
                                    <button type="button" className="px-2 text-ink-2 hover:text-ink" onClick={() => undo(cancel.cid)} aria-label={`Keep ${name}`}>Keep</button>
                                  ) : (
                                    <button type="button" className="px-2 text-ink-3 hover:text-bad" onClick={() => remove(s.id)} aria-label={`Remove ${name}`} title="Remove">×</button>
                                  )
                                ) : null}
                              </div>
                            );
                          })}
                          {adds.map((p) => {
                            const name = providerName.get(p.providerId) ?? "";
                            const w: Held = p.op === "add" ? { kind: "pending", cid: p.cid } : { kind: "shift", id: p.shiftId };
                            return (
                              <div key={p.cid} className={`flex flex-col gap-1 rounded-control border border-dashed px-2 py-1 text-caption ${p.error ? "border-bad bg-bad-bg" : "border-brand bg-brand-subtle"}`} data-testid="board-pending">
                                <div className="flex items-center gap-1">
                                  <button type="button" aria-pressed={isHeld(w)} className="min-w-0 flex-1 cursor-grab touch-none select-none truncate text-left font-semibold text-ink" {...dragProps(w, name)}>
                                    {name}
                                  </button>
                                  <span className="text-brand-text">{p.op === "add" ? "New" : "Moved"}</span>
                                  <button type="button" className="px-1 text-ink-3 hover:text-bad" onClick={() => undo(p.cid)} aria-label={`Undo ${name}`} title="Undo">×</button>
                                </div>
                                {data.counters.length > 1 ? (
                                  <select
                                    aria-label={t("{Counter_type.service} for {name}", { name })}
                                    className="h-7 w-full rounded-control border border-line-control bg-surface px-1 text-caption text-ink"
                                    value={p.counterId}
                                    onChange={(e) => setCounter(p.cid, e.target.value)}
                                  >
                                    {data.counters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                                  </select>
                                ) : <span className="text-ink-3">{counterName.get(p.counterId)}</span>}
                                {p.error ? <span className="text-bad" role="alert">{p.error}</span> : null}
                              </div>
                            );
                          })}
                          {open && held ? (
                            <button type="button" className="rounded-control border border-dashed border-line-strong px-2 py-1 text-caption text-ink-2 hover:border-brand hover:text-brand-text" onClick={() => { place(held, date, slot); if (held.kind !== "provider") setHeld(null); }} data-testid="board-place">
                              Place here
                            </button>
                          ) : null}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-caption text-ink-3">
          {canEdit ? <ShiftTimesButton labels={labels} locationId={locationId} slots={data.slots} savedTimes={data.savedTimes} /> : null}
          <span>
            {data.savedTimes
              ? t("Rows are this {location}'s {shift} times. Limits under each time read pre-book / {walk_in} / online; ! marks a hard limit.")
              : t("No {shift} times saved for this {location} yet, so these rows are suggested from its recent {shift_plural}.")}
          </span>
        </div>

        {pending.length ? (
          <div className="sticky bottom-0 z-2 flex flex-wrap items-center gap-3 rounded-panel border border-line-strong bg-raised p-3 shadow-lg" data-testid="board-confirm-bar">
            <span className="text-table font-semibold text-ink">{pending.length === 1 ? "1 change not saved yet" : `${pending.length} changes not saved yet`}</span>
            {cancels ? (
              <label className="flex min-w-60 flex-1 items-center gap-2 text-caption text-ink-2">
                <span className="whitespace-nowrap">{t("Why remove {n} {shift}?", { n: cancels })}</span>
                <input className="qd-input h-9 flex-1" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="At least 5 characters" data-testid="board-reason" />
              </label>
            ) : <span className="flex-1" />}
            {bookedLost ? <span className="basis-full text-caption text-bad">{t("Removing cancels {n} {booking_plural}. They go on the call list.", { n: bookedLost })}</span> : null}
            <button type="button" className="qd-btn qd-btn--ghost" onClick={() => { setPending([]); setNotice(null); }} disabled={saving}>Discard</button>
            <button type="button" className="qd-btn qd-btn--primary" onClick={confirm} disabled={saving || (cancels > 0 && reason.trim().length < 5)} data-testid="board-confirm">
              {saving ? "Saving…" : "Confirm"}
            </button>
          </div>
        ) : null}
      </div>

      {ghost ? (
        <div className="pointer-events-none fixed z-50 rounded-control border border-brand bg-brand-subtle px-3 py-2 text-table font-semibold text-ink shadow-lg" style={{ left: ghost.x + 12, top: ghost.y + 12 }} aria-hidden>
          {ghost.label}
        </div>
      ) : null}
    </div>
  );
}
