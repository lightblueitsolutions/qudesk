"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type PointerEvent as ReactPointerEvent } from "react";
import { applyShiftPlanAction, type BoardChange } from "@/lib/shifts/board-actions";
import { createT, type Labels } from "@/lib/labels/format";
import { bySlotTime, nextDayNote, overlaps, pickCounter, slotKey, slotMinutes, type Placed, type Slot, type SlotCaps } from "@/lib/shifts/board";
import type { ShiftBoardData } from "@/lib/shifts/board-data";
import { GripVertical, Lock, MousePointerClick, Plus, Search, Ticket, Undo2, X } from "lucide-react";
import { formatBusinessDate, formatDayMonth } from "@/lib/time/clock";
import { useDateStyle } from "@/components/ui/date-style";
import { ReasonPick, useReasons } from "@/components/ui/reason-pick";
import { NOTHING, pickedOk } from "@/lib/reasons/types";

/**
 * The Shifts board (D-0122). Rows are the location's shift times, columns are days. A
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
  const [reason, setReason] = useState(NOTHING);
  const [saving, startSaving] = useTransition();
  const [saved, setSaved] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [hoverProvider, setHoverProvider] = useState<string | null>(null);
  /** On a phone the board shows one day of the week. */
  const [phoneDay, setPhoneDay] = useState(days.includes(today) ? today : days[0]!);
  /** The empty time whose "add a provider" list is open ("date|start-end"). */
  const [menu, setMenu] = useState<string | null>(null);

  const providerName = useMemo(() => new Map(data.providers.map((p) => [p.id, p.name])), [data.providers]);
  const counterName = useMemo(() => new Map(data.counters.map((c) => [c.id, c.name])), [data.counters]);
  const shiftById = useMemo(() => new Map(data.shifts.map((s) => [s.id, s])), [data.shifts]);
  const usual = useMemo(() => new Map(data.providers.map((p) => [p.id, p.usual])), [data.providers]);
  const counterIds = useMemo(() => data.counters.map((c) => c.id), [data.counters]);

  const slots = useMemo(() => [...data.slots].sort(bySlotTime(data.dayStartHour)), [data.slots, data.dayStartHour]);

  const clock = useCallback((hhmm: string) => {
    if (timeFormat === "24h") return hhmm;
    const [h, m] = hhmm.split(":").map(Number) as [number, number];
    return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
  }, [timeFormat]);
  const dateStyle = useDateStyle();
  const weekday = (iso: string) => new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  const dayNum = (iso: string) => formatDayMonth(iso, dateStyle);
  const only = (d: string) => (days.length > 1 && d !== phoneDay ? "max-tablet:hidden" : "");
  const dayLabel = (iso: string) => formatBusinessDate(iso, dateStyle);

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
      const r = pickCounter({ date, slot, providerId: what.id, usual: usual.get(what.id) ?? null, counters: counterIds, dayStartHour: data.dayStartHour, placed: placedExcept({}) });
      if (!r.counterId) return say(r.problem!, providerName.get(what.id));
      setPending((ps) => [...ps, { cid: uid(), op: "add", providerId: what.id, counterId: r.counterId!, date, start: slot.start, end: slot.end, caps: slot.caps }]);
    } else if (what.kind === "shift") {
      const s = shiftById.get(what.id);
      if (!s || s.booked > 0) return;
      if (s.date === date && s.start === slot.start && s.end === slot.end) { setPending((ps) => ps.filter((p) => !(p.op === "move" && p.shiftId === s.id))); return; }
      const r = pickCounter({ date, slot, providerId: s.providerId, usual: s.counterId, counters: counterIds, dayStartHour: data.dayStartHour, placed: placedExcept({ shiftId: s.id }) });
      if (!r.counterId) return say(r.problem!, providerName.get(s.providerId));
      setPending((ps) => [...ps.filter((p) => !(p.op !== "add" && p.shiftId === s.id)),
        { cid: uid(), op: "move", shiftId: s.id, providerId: s.providerId, counterId: r.counterId!, date, start: slot.start, end: slot.end }]);
    } else {
      const p = pending.find((x) => x.cid === what.cid);
      if (!p || p.op === "cancel") return;
      const r = pickCounter({ date, slot, providerId: p.providerId, usual: p.counterId, counters: counterIds, dayStartHour: data.dayStartHour, placed: placedExcept({ cid: p.cid }) });
      if (!r.counterId) return say(r.problem!, providerName.get(p.providerId));
      setPending((ps) => ps.map((x) => (x.cid === p.cid ? { ...p, cid: uid(), counterId: r.counterId!, date, start: slot.start, end: slot.end, caps: slot.caps, error: undefined } : x)));
    }
    setNotice(null);
  }, [closed, today, usual, counterIds, placedExcept, providerName, shiftById, pending, say, data.dayStartHour]);

  const setCounter = (cid: string, counterId: string) => {
    const p = pending.find((x) => x.cid === cid);
    if (!p || p.op === "cancel") return;
    const clash = placedExcept({ cid }).some((x) => x.date === p.date && x.counterId === counterId && overlaps(x, p, data.dayStartHour));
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
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setHeld(null); setMenu(null); } };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);

  const isHeld = (w: Held) => held !== null && JSON.stringify(held) === JSON.stringify(w);
  const heldLabel = held ? (held.kind === "provider" ? providerName.get(held.id) : held.kind === "shift" ? providerName.get(shiftById.get(held.id)?.providerId ?? "") : providerName.get((pending.find((p) => p.cid === held.cid) as { providerId?: string } | undefined)?.providerId ?? "")) : null;

  // ------------------------------------------------------------ confirm
  const cancels = pending.filter((p) => p.op === "cancel").length;
  const reasons = useReasons("cancel_shift", locationId, cancels > 0);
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
      if (!bad.size) setReason(NOTHING);
      setHeld(null);
      router.refresh();
    });
  };


  // ------------------------------------------------------------ render
  const weekCount = (providerId: string) =>
    data.shifts.filter((s) => s.providerId === providerId).length + pending.filter((p) => p.op === "add" && p.providerId === providerId).length
    - pending.filter((p) => p.op === "cancel" && shiftById.get(p.shiftId)?.providerId === providerId).length;

  if (!data.providers.length || !data.counters.length) {
    return <p className="rounded-panel border border-line bg-surface p-5 text-center text-ink-3 shadow-card">{t("Add a {counter_type.service} and a {provider} at this {location} first, in Settings.")}</p>;
  }

  // Summary of the board as it will be once the pending changes are saved.
  const planned = placedExcept({});
  const onRota = new Set(planned.map((p) => p.providerId)).size;
  const openCells = days.filter((d) => d >= today && !closed.has(d)).length * slots.length;
  const emptyCells = days.filter((d) => d >= today && !closed.has(d))
    .reduce((n, d) => n + slots.filter((sl) => !planned.some((p) => p.date === d && p.start === sl.start && p.end === sl.end)).length, 0);
  const heldBookings = data.shifts.reduce((n, s) => n + s.booked, 0);
  const perDay = (d: string) => planned.filter((p) => p.date === d).length;

  const shown = query.trim() ? data.providers.filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase())) : data.providers;
  const heldProvider = held?.kind === "provider" ? held.id : null;
  const spot = heldProvider ?? hoverProvider;
  const hours = (sl: Slot) => {
    const n = slotMinutes(sl);
    return n % 60 ? `${Math.floor(n / 60)}h ${n % 60}m` : `${n / 60}h`;
  };
  const capRows = (c: SlotCaps) => [
    { k: "prebook", label: "Pre-book", n: c.prebook_cap, hard: c.prebook_block === "hard" },
    { k: "walkin", label: t("{Walk_in}"), n: c.walkin_cap, hard: c.walkin_block === "hard" },
    { k: "online", label: "Online", n: c.online_cap, hard: c.online_block === "hard" },
  ];

  return (
    <>
      {/* At a glance (D-0133): counts include the changes not saved yet. */}
      <dl aria-label="At a glance" className="qd-figs qd-figs--4" data-testid="board-summary">
        {[
          { k: "shifts", label: t(days.length > 1 ? "{Shift_plural} this week" : "{Shift_plural} this day"), value: String(planned.length), sub: "" },
          { k: "rota", label: t("{Provider_plural} with a {shift}"), value: String(onRota), sub: `Of ${data.providers.length}` },
          { k: "empty", label: "Empty times ahead", value: openCells ? String(emptyCells) : "–", sub: openCells ? `Of ${openCells}` : "" },
          { k: "booked", label: t("{Booking_plural} held"), value: String(heldBookings), sub: "" },
        ].map((x) => (
          <div key={x.k} className="px-4 py-3.5">
            <dt className="text-small text-ink-3">{x.label}</dt>
            <dd className="figures text-fig-m font-semibold tracking-tight">{x.value}</dd>
            {x.sub ? <dd className="figures text-caption text-ink-3">{x.sub}</dd> : null}
          </div>
        ))}
      </dl>

      {/* Always there, so that a screen reader hears the first message too. */}
        <div aria-live="polite" className={held || notice || saved ? undefined : "-mt-4"}>
          {held ? (
            <div className="qd-msg qd-msg--info items-center" role="status">
              <MousePointerClick size={16} aria-hidden />
              <div className="qd-msg__body">{t("Placing {name}. Tap a time to put them there. Esc to stop.", { name: heldLabel ?? "" })}</div>
              <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => setHeld(null)}>Stop</button>
            </div>
          ) : notice ? (
            <div className="qd-msg qd-msg--warning items-center" role="alert">
              <div className="qd-msg__body">{notice}</div>
              <button type="button" className="qd-btn qd-btn--ghost qd-btn--icon qd-btn--sm" onClick={() => setNotice(null)} aria-label="Dismiss"><X size={16} aria-hidden /></button>
            </div>
          ) : saved ? (
            <div className="qd-msg qd-msg--success" role="status"><div className="qd-msg__body">{saved === 1 ? "1 change saved." : `${saved} changes saved.`}</div></div>
          ) : null}
        </div>

      {days.length > 1 ? (
        <div className="qd-pills tablet:hidden" role="group" aria-label="Day">
          {days.map((d) => <button key={d} type="button" className="qd-pill" aria-pressed={d === phoneDay} onClick={() => setPhoneDay(d)}>{weekday(d)} {dayNum(d)}</button>)}
        </div>
      ) : null}

      <div className="relative overflow-x-auto rounded-panel border border-line bg-surface" tabIndex={0} role="group" aria-label={t("{Shift_plural}")}>
        <table className={`qd-shifts ${days.length > 1 ? "qd-shifts--week" : ""}`} data-testid="shift-board">
          <colgroup>
            <col className="w-28" />
            {days.map((d) => <col key={d} className={only(d)} />)}
          </colgroup>
          <thead>
            <tr>
              <th scope="col"><span className="sr-only">{t("{Shift} time")}</span></th>
              {days.map((d) => {
                const n = perDay(d);
                return (
                  <th key={d} scope="col" className={`${only(d)} ${d === today ? "text-brand-text" : d < today || closed.has(d) ? "text-ink-3" : ""}`}>
                    <span className="flex items-baseline gap-1" aria-hidden>
                      <span className="min-w-0 flex-1">{weekday(d)} {dayNum(d)}{d === today ? " · Today" : ""}</span>
                      {n ? <span className="figures text-caption font-normal text-ink-3" title={t("{Shift_plural} this day")}>{n}</span> : null}
                    </span>
                    <span className="sr-only">{dayLabel(d)}{d === today ? " · Today" : d < today ? " · Past" : ""}{closed.has(d) ? " · Closed" : ""}</span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {slots.map((slot) => (
              <tr key={slotKey(slot)}>
                <th scope="row">
                  {slot.name ? <span className="block truncate">{slot.name}</span> : null}
                  <span className={`figures block ${slot.name ? "text-caption font-normal text-ink-3" : ""}`} >{clock(slot.start)} to {clock(slot.end)}{nextDayNote(slot, data.dayStartHour)} · {hours(slot)}</span>
                  {slot.caps ? (
                    <ul className="mt-1.5 flex flex-col" aria-label={t("Default limits: pre-book / {walk_in} / online")} title={t("Default limits: pre-book / {walk_in} / online")}>
                      {capRows(slot.caps).map((c) => (
                        <li key={c.k} className="flex items-center justify-between gap-1 text-caption font-normal text-ink-3">
                          <span className="truncate">{c.label}</span>
                          <span className="figures inline-flex items-center gap-0.5">
                            {c.n === null ? "–" : c.n}{c.n !== null && c.hard ? <Lock size={11} aria-label="hard limit" /> : null}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </th>
                {days.map((date) => {
                  const key = `${date}|${slotKey(slot)}`;
                  const open = cellOpen(date);
                  const inSlot = data.shifts.filter((s) => s.date === date && s.start === slot.start && s.end === slot.end);
                  const adds = pending.filter((p): p is Extract<Pending, { op: "add" | "move" }> => (p.op === "add" || p.op === "move") && p.date === date && p.start === slot.start && p.end === slot.end);
                  const target = open && held !== null;
                  const menuOpen = menu === key;
                  return (
                    <td
                      key={date}
                      data-cell={key}
                      data-date={date}
                      data-start={slot.start}
                      data-end={slot.end}
                      data-open={open ? "1" : "0"}
                      className={`${only(date)} ${over === key ? "is-over" : ""}`}
                    >
                      <div className="flex min-h-14 flex-col gap-1.5">
                        {closed.has(date) ? <span className="text-small text-ink-3">Closed</span> : null}
                        {inSlot.map((s) => {
                          const moved = pending.find((p) => p.op === "move" && p.shiftId === s.id);
                          const cancel = pending.find((p) => p.op === "cancel" && p.shiftId === s.id);
                          const w: Held = { kind: "shift", id: s.id };
                          const name = providerName.get(s.providerId) ?? "";
                          const locked = s.booked > 0 || s.date < today;
                          const dim = spot !== null && spot !== s.providerId;
                          return (
                            <div key={s.id} className={`qd-shift ${cancel ? "qd-shift--off" : moved ? "opacity-60" : isHeld(w) ? "qd-shift--held" : ""} ${dim && !cancel && !moved ? "opacity-40" : ""}`} data-testid="board-shift">
                              <button
                                type="button"
                                aria-pressed={isHeld(w)}
                                disabled={!canEdit || locked || Boolean(cancel)}
                                title={s.booked ? t("{n} {booking_plural} hold this {shift}; it stays where it is. Cancel it in Settings to move them.", { n: s.booked }) : name}
                                className={`min-w-0 flex-1 touch-none select-none text-left ${canEdit && !locked && !cancel ? "cursor-grab" : ""}`}
                                {...(locked || cancel ? {} : dragProps(w, name))}
                              >
                                <span className={`line-clamp-2 block leading-tight break-words ${cancel ? "line-through" : ""}`}>{name}</span>
                                <span className="mt-0.5 flex flex-wrap items-center gap-x-1 text-caption text-ink-3">
                                  <span className="min-w-0 truncate">{counterName.get(s.counterId) ?? ""}</span>
                                  {s.booked ? <span className="figures inline-flex shrink-0 items-center gap-0.5 rounded-pill bg-brand-subtle px-1.5 text-brand-text" title={`${s.booked} booked`}><Ticket className="size-3" aria-hidden />{s.booked}<span className="sr-only"> booked</span></span> : null}
                                  {cancel ? <span className="shrink-0 text-bad">removing</span> : moved ? <span className="shrink-0">moving</span> : null}
                                </span>
                              </button>
                              {canEdit && s.date >= today ? (
                                cancel ? (
                                  <button type="button" className="self-center text-small font-medium text-brand-text hover:underline" onClick={() => undo(cancel.cid)} aria-label={`Keep ${name}`}>Keep</button>
                                ) : (
                                  <button type="button" className="-mr-1 grid w-6 shrink-0 max-tablet:w-11 place-items-center rounded-control text-ink-4 hover:text-bad" onClick={() => remove(s.id)} aria-label={`Remove ${name}`} title="Remove"><X className="size-3.5" aria-hidden /></button>
                                )
                              ) : null}
                            </div>
                          );
                        })}
                        {adds.map((p) => {
                          const name = providerName.get(p.providerId) ?? "";
                          const w: Held = p.op === "add" ? { kind: "pending", cid: p.cid } : { kind: "shift", id: p.shiftId };
                          return (
                            <div key={p.cid} className={`qd-shift qd-shift--new ${p.error ? "qd-shift--off" : ""}`} data-testid="board-pending">
                              <button type="button" aria-pressed={isHeld(w)} className="line-clamp-2 min-w-0 cursor-grab touch-none select-none text-left leading-tight break-words" {...dragProps(w, name)}>
                                {name}
                              </button>
                              <div className="flex items-center gap-1 text-caption">
                                <span className="shrink-0 text-ink-3">{p.op === "add" ? "New" : "Moved"}</span>
                                {data.counters.length > 1 ? (
                                  <select
                                    aria-label={t("{Counter_type.service} for {name}", { name })}
                                    className="h-7 min-w-0 flex-1 rounded-control border border-line-control bg-surface px-1 text-caption text-ink"
                                    value={p.counterId}
                                    onChange={(e) => setCounter(p.cid, e.target.value)}
                                  >
                                    {data.counters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                                  </select>
                                ) : <span className="min-w-0 flex-1 truncate text-ink-3">{counterName.get(p.counterId)}</span>}
                                <button type="button" className="grid w-6 shrink-0 place-items-center text-ink-3 hover:text-bad" onClick={() => undo(p.cid)} aria-label={`Undo ${name}`} title="Undo"><Undo2 className="size-3.5" aria-hidden /></button>
                              </div>
                              {p.error ? <span className="text-bad" role="alert">{p.error}</span> : null}
                            </div>
                          );
                        })}
                        {target ? (
                          <button type="button" className="flex min-h-9 flex-1 items-center justify-center gap-1 rounded-control border border-dashed border-brand bg-brand-subtle px-2 py-1 text-small font-medium text-brand-text" onClick={() => { place(held!, date, slot); if (held!.kind !== "provider") setHeld(null); }} data-testid="board-place">
                            <Plus className="size-3.5" aria-hidden />Place here
                          </button>
                        ) : open && menuOpen ? (
                          <div className="flex flex-col gap-1 rounded-row border border-line bg-raised p-1 shadow-menu" data-testid="board-cell-menu">
                            <div className="flex items-center justify-between px-1 text-caption text-ink-3">
                              <span>{t("Add a {provider}")}</span>
                              <button type="button" className="grid size-6 place-items-center hover:text-ink" onClick={() => setMenu(null)} aria-label="Close"><X className="size-3.5" aria-hidden /></button>
                            </div>
                            <ul className="flex max-h-48 flex-col overflow-y-auto">
                              {data.providers.map((pr) => {
                                const busy = planned.some((x) => x.date === date && x.providerId === pr.id && overlaps(x, slot, data.dayStartHour));
                                return (
                                  <li key={pr.id}>
                                    <button type="button" disabled={busy} className="flex w-full items-center gap-2 rounded-control px-2 py-1.5 text-left text-small hover:bg-hover disabled:opacity-40"
                                      onClick={() => { place({ kind: "provider", id: pr.id }, date, slot); setMenu(null); }}>
                                                                                <span className="line-clamp-2 min-w-0 flex-1 leading-tight break-words">{pr.name}</span>
                                    </button>
                                  </li>
                                );
                              })}
                            </ul>
                          </div>
                        ) : open ? (
                          <button type="button" data-testid="board-cell-add"
                            className="qd-addc"
                            onClick={() => { setMenu(key); setNotice(null); }} aria-label={t("Add a {provider} on {day} at {time}", { day: dayLabel(date), time: clock(slot.start) })}>
                            + Add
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

      <p className="text-caption text-ink-3">
        {data.savedTimes
          ? t("Rows are this {location}'s {shift} times. Limits under each time read pre-book / {walk_in} / online; a lock marks a hard limit.")
          : t("No {shift} times saved for this {location} yet, so these rows are suggested from its recent {shift_plural}.")}
      </p>

      {/* The names and the save bar stay in sight together, the bar under the names. On a phone only the bar does. */}
      <div className={`z-1 flex flex-col max-tablet:contents tablet:sticky ${pending.length ? "tablet:bottom-0" : "tablet:-bottom-5"}`}>
      {/* The names to drag from: stays in sight under a long board. Tap one and then tap a time, or press + Add in a time. */}
      <section aria-label={t("{Provider_plural}")} className="flex flex-wrap items-center gap-2 bg-page py-2 text-small">
        <span className="basis-full text-ink-3">{canEdit ? t("Drag a {provider} onto a time, or tap one and then tap the time. Or press + Add in a time. Nothing is saved until you press Confirm.") : t("You can see {shift_plural} here; changing them needs a role that manages them.")}</span>
        {data.providers.length > 5 ? (
          <span className="qd-find w-44">
            <Search size={14} aria-hidden />
            <input className="qd-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find by name" aria-label={t("Find a {provider}")} />
          </span>
        ) : null}
        <ul className="contents">
          {shown.map((p) => {
            const w: Held = { kind: "provider", id: p.id };
            const n = Math.max(0, weekCount(p.id));
            return (
              <li key={p.id} className="min-w-0">
                <button
                  type="button"
                  data-testid="board-provider"
                  aria-pressed={isHeld(w)}
                  disabled={!canEdit}
                  onMouseEnter={() => setHoverProvider(p.id)}
                  onMouseLeave={() => setHoverProvider(null)}
                  className={`qd-shift max-w-60 touch-none items-center select-none ${isHeld(w) ? "qd-shift--held" : ""} ${canEdit ? "cursor-grab active:cursor-grabbing" : ""}`}
                  {...dragProps(w, p.name)}
                >
                  {canEdit ? <GripVertical size={13} className="shrink-0" aria-hidden /> : null}
                  <span className="min-w-0">
                    <span className="block truncate">{p.name}</span>
                    <span className="figures block truncate text-caption text-ink-3">{n === 1 ? t("1 {shift}") : t("{n} {shift_plural}", { n })}{p.usual && counterName.get(p.usual) ? ` · ${counterName.get(p.usual)}` : ""}</span>
                  </span>
                </button>
              </li>
            );
          })}
          {!shown.length ? <li className="text-ink-3">No match.</li> : null}
        </ul>
      </section>

      {pending.length ? (
        <div className="qd-savebar is-dirty" data-testid="board-confirm-bar">
          <span className="qd-savebar__state"><i aria-hidden />{pending.length === 1 ? "1 change not saved yet" : `${pending.length} changes not saved yet`}</span>
          {cancels ? (
            <div className="flex min-w-60 flex-[2_1_320px] flex-col gap-1.5 text-small">
              <span>{t("Why remove {n} {shift}?", { n: cancels })}{bookedLost ? <span className="text-bad"> {t("Removing cancels {n} {booking_plural}. They go on the call list.", { n: bookedLost })}</span> : null}</span>
              <ReasonPick reasons={reasons} value={reason} onChange={setReason} testId="board-reason" />
            </div>
          ) : null}
          <button type="button" className="qd-btn qd-btn--secondary" onClick={() => { setPending([]); setNotice(null); }} disabled={saving}>Discard</button>
          <button type="button" className="qd-btn qd-btn--primary" onClick={confirm} disabled={saving || (cancels > 0 && !pickedOk(reason, reasons))} data-testid="board-confirm">
            {saving ? "Saving…" : "Confirm"}
          </button>
        </div>
      ) : null}
      </div>

      {ghost ? (
        <div className="qd-shift pointer-events-none fixed z-50 items-center shadow-menu" style={{ left: ghost.x + 12, top: ghost.y + 12 }} aria-hidden>
          <GripVertical size={13} />{ghost.label}
        </div>
      ) : null}
    </>
  );
}
