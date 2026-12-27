"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type PointerEvent as ReactPointerEvent } from "react";
import { applyShiftPlanAction, type BoardChange } from "@/lib/shifts/board-actions";
import { createT, type Labels } from "@/lib/labels/format";
import { bySlotTime, initials, nextDayNote, overlaps, pickCounter, slotKey, slotMinutes, type Placed, type Slot, type SlotCaps } from "@/lib/shifts/board";
import type { ShiftBoardData } from "@/lib/shifts/board-data";
import { CalendarCheck, Check, CircleDashed, GripVertical, Info, Lock, MousePointerClick, Move, Plus, Search, Ticket, Undo2, Users, X } from "lucide-react";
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

/** A stable colour per {provider}, from the design system's tag colours, so a person is easy to follow across the week. The initials are black where white is too faint to read. */
const TONES = [
  { dot: "bg-tag-blue", on: "text-white", edge: "border-l-tag-blue" }, { dot: "bg-tag-green", on: "text-black", edge: "border-l-tag-green" },
  { dot: "bg-tag-violet", on: "text-white", edge: "border-l-tag-violet" }, { dot: "bg-tag-teal", on: "text-white", edge: "border-l-tag-teal" },
  { dot: "bg-tag-amber", on: "text-black", edge: "border-l-tag-amber" }, { dot: "bg-tag-brown", on: "text-white", edge: "border-l-tag-brown" },
  { dot: "bg-tag-red", on: "text-white", edge: "border-l-tag-red" }, { dot: "bg-tag-grey", on: "text-white", edge: "border-l-tag-grey" },
] as const;
const hash = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };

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
  const toneOf = useMemo(() => new Map(data.providers.map((p, i) => [p.id, TONES[(i + hash(locationId)) % TONES.length]!])), [data.providers, locationId]);
  const tone = (id: string) => toneOf.get(id) ?? TONES[hash(id) % TONES.length]!;
  const dateStyle = useDateStyle();
  const weekday = (iso: string) => new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  const dayNum = (iso: string) => formatDayMonth(iso, dateStyle);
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
    return <p className="rounded-panel border border-line bg-surface p-4 text-table text-ink-3">{t("Add a {counter_type.service} and a {provider} at this {location} first, in Settings.")}</p>;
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
    <div className="flex flex-col gap-3">
      {/* At a glance (D-0133): counts include the changes not saved yet. */}
      <ul aria-label="At a glance" className="grid grid-cols-2 gap-2 tablet:grid-cols-4" data-testid="board-summary">
        {[
          { k: "shifts", icon: <CalendarCheck className="size-4" aria-hidden />, label: t(days.length > 1 ? "{Shift_plural} this week" : "{Shift_plural} this day"), value: String(planned.length) },
          { k: "rota", icon: <Users className="size-4" aria-hidden />, label: t("{Provider_plural} with a {shift}"), value: `${onRota} of ${data.providers.length}` },
          { k: "empty", icon: <CircleDashed className="size-4" aria-hidden />, label: "Empty times ahead", value: openCells ? `${emptyCells} of ${openCells}` : "–", warn: emptyCells > 0 },
          { k: "booked", icon: <Ticket className="size-4" aria-hidden />, label: t("{Booking_plural} held"), value: String(heldBookings) },
        ].map((x) => (
          <li key={x.k} className="flex items-center gap-3 rounded-panel border border-line bg-surface px-3 py-2">
            <span className={`grid size-8 shrink-0 place-items-center rounded-control ${x.warn ? "bg-warn-bg text-warn" : "bg-sunken text-ink-3"}`}>{x.icon}</span>
            <div className="min-w-0">
              <span className="block text-caption leading-tight text-ink-3">{x.label}</span>
              <span className="figures block text-table font-semibold text-ink">{x.value}</span>
            </div>
          </li>
        ))}
      </ul>

      <div className="flex flex-col gap-3">
        {/* Provider list: drag from here, tap one and then tap a time, or use + in an empty time. */}
        <section aria-label={t("{Provider_plural}")} className="flex flex-col gap-2 rounded-panel border border-line bg-surface p-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2 className="flex items-center gap-2 text-caption font-semibold uppercase tracking-wide text-ink-3">
              {t("{Provider_plural}")}<span className="figures rounded-pill bg-sunken px-2 font-normal">{data.providers.length}</span>
            </h2>
            {data.providers.length > 5 ? (
              <label className="relative block w-48">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-4" aria-hidden />
                <input className="qd-input h-8" style={{ paddingLeft: 32 }} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find by name" aria-label={t("Find a {provider}")} />
              </label>
            ) : null}
            <span className="flex-1" />
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-ink-3">
              {canEdit ? (
                <>
                  <span className="flex items-center gap-1"><Move className="size-3.5 shrink-0" aria-hidden />{t("Drag a {provider} onto a time, or tap one and then tap the time.")}</span>
                  <span className="flex items-center gap-1"><Plus className="size-3.5 shrink-0" aria-hidden />{t("Or press + in an empty time and pick a {provider}.")}</span>
                  <span className="flex items-center gap-1"><Check className="size-3.5 shrink-0" aria-hidden />Nothing is saved until you press Confirm.</span>
                </>
              ) : <span>{t("You can see {shift_plural} here; changing them needs a role that manages them.")}</span>}
            </span>
          </div>
          <ul className="flex gap-2 overflow-x-auto pb-0.5">
            {shown.map((p) => {
              const w: Held = { kind: "provider", id: p.id };
              const n = Math.max(0, weekCount(p.id));
              const on = isHeld(w);
              return (
                <li key={p.id} className="shrink-0">
                  <button
                    type="button"
                    data-testid="board-provider"
                    aria-pressed={on}
                    disabled={!canEdit}
                    onMouseEnter={() => setHoverProvider(p.id)}
                    onMouseLeave={() => setHoverProvider(null)}
                    className={`group flex w-full min-w-40 max-w-60 touch-none select-none items-center gap-2.5 rounded-control border px-2.5 py-1.5 text-left text-table transition-colors ${on ? "border-brand bg-brand-subtle ring-2 ring-brand/30" : "border-line bg-raised hover:border-line-strong hover:bg-hover"} ${canEdit ? "cursor-grab active:cursor-grabbing" : ""}`}
                    {...dragProps(w, p.name)}
                  >
                    <span className={`grid size-8 shrink-0 place-items-center rounded-pill text-caption font-bold ${tone(p.id).dot} ${tone(p.id).on}`} aria-hidden>{initials(p.name)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-ink" title={p.name}>{p.name}</span>
                      <span className="block truncate text-caption text-ink-3">
                        <span className="figures" title={t("{Shift_plural} on this board")}>{n === 1 ? t("1 {shift}") : t("{n} {shift_plural}", { n })}</span>
                        {p.usual && counterName.get(p.usual) ? ` · ${counterName.get(p.usual)}` : ""}
                      </span>
                    </span>
                    {canEdit ? <GripVertical className="size-4 shrink-0 text-ink-4" aria-hidden /> : null}
                  </button>
                </li>
              );
            })}
            {!shown.length ? <li className="px-1 text-caption text-ink-3">No match.</li> : null}
          </ul>
        </section>

        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div aria-live="polite" className="empty:hidden">
            {held ? (
              <div className="qd-msg qd-msg--info flex items-center gap-3" role="status">
                <MousePointerClick className="size-4 shrink-0 text-brand-text" aria-hidden />
                <div className="qd-msg__body flex-1">{t("Placing {name}. Tap a time to put them there. Esc to stop.", { name: heldLabel ?? "" })}</div>
                <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => setHeld(null)}>Stop</button>
              </div>
            ) : notice ? (
              <div className="qd-msg qd-msg--warn flex items-center gap-3" role="alert">
                <div className="qd-msg__body flex-1">{notice}</div>
                <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => setNotice(null)} aria-label="Dismiss" style={{ padding: 0, width: 28 }}><X className="size-4" aria-hidden /></button>
              </div>
            ) : saved ? (
              <div className="qd-msg qd-msg--ok" role="status"><div className="qd-msg__body">{saved === 1 ? "1 change saved." : `${saved} changes saved.`}</div></div>
            ) : null}
          </div>

          <div className="overflow-x-auto rounded-panel border border-line bg-surface">
            <table className="w-full table-fixed border-collapse text-table" data-testid="shift-board" style={{ minWidth: days.length > 1 ? 840 : undefined }}>
              <colgroup>
                <col style={{ width: 136 }} />
                {days.map((d) => <col key={d} />)}
              </colgroup>
              <thead>
                <tr className="border-b border-line text-left">
                  <th scope="col" className="sticky left-0 z-1 bg-sunken px-3 py-2 align-bottom text-caption font-semibold text-ink-3">
                    {t("{Shift} time")}
                  </th>
                  {days.map((d) => {
                    const isToday = d === today;
                    const past = d < today;
                    const n = perDay(d);
                    return (
                      <th key={d} scope="col" className={`border-l border-line px-2 py-2 align-bottom font-semibold ${isToday ? "bg-brand-subtle" : past || closed.has(d) ? "bg-sunken" : "bg-sunken/50"}`}>
                        <span className={`block text-caption uppercase tracking-wide ${isToday ? "text-brand-text" : "text-ink-3"}`}>{weekday(d)}</span>
                        <span className="flex items-baseline justify-between gap-1">
                          <span className={`figures text-body ${isToday ? "text-brand-text" : past ? "text-ink-3" : "text-ink"}`}>{dayNum(d)}</span>
                          <span className="figures text-caption font-normal text-ink-3" title={t("{Shift_plural} this day")}>{n ? n : ""}</span>
                        </span>
                        {isToday ? <span className="mt-0.5 inline-block rounded-pill bg-brand px-1.5 text-caption text-on-brand">Today</span> : null}
                        {closed.has(d) ? <span className="mt-0.5 inline-flex items-center gap-1 rounded-pill bg-sunken px-1.5 text-caption text-ink-3"><Lock className="size-3" aria-hidden />Closed</span> : null}
                        {past && !isToday ? <span className="sr-only">Past</span> : null}
                        <span className="sr-only">{dayLabel(d)}{isToday ? " · Today" : ""}{closed.has(d) ? " · Closed" : ""}</span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {slots.map((slot) => (
                  <tr key={slotKey(slot)} className="border-b border-line align-top last:border-b-0">
                    <th scope="row" className="sticky left-0 z-1 bg-surface px-3 py-2.5 text-left font-normal">
                      {slot.name ? <span className="block truncate text-caption font-semibold uppercase tracking-wide text-ink-2">{slot.name}</span> : null}
                      <span className="figures block font-semibold text-ink">{clock(slot.start)}</span>
                      <span className="figures block text-caption text-ink-3">to {clock(slot.end)}{nextDayNote(slot, data.dayStartHour)} · {hours(slot)}</span>
                      {slot.caps ? (
                        <ul className="mt-1.5 flex flex-col gap-0.5" aria-label={t("Default limits: pre-book / {walk_in} / online")} title={t("Default limits: pre-book / {walk_in} / online")}>
                          {capRows(slot.caps).map((c) => (
                            <li key={c.k} className="flex items-center justify-between gap-1 text-caption">
                              <span className="truncate text-ink-3">{c.label}</span>
                              <span className={`figures inline-flex items-center gap-0.5 ${c.n === null ? "text-ink-4" : c.hard ? "font-semibold text-bad" : "text-ink-2"}`}>
                                {c.n === null ? "–" : c.n}{c.n !== null && c.hard ? <Lock className="size-3" aria-label="hard limit" /> : null}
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
                      const empty = !inSlot.length && !adds.length;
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
                          className={`group/cell border-l border-line p-1.5 transition-colors ${closed.has(date) || date < today ? "bg-sunken" : date === today ? "bg-brand-subtle/25" : ""} ${over === key ? "bg-brand-subtle outline-2 -outline-offset-2 outline-brand" : target ? "outline-1 -outline-offset-4 outline-dashed outline-brand/50" : ""}`}
                        >
                          <div className="flex min-h-20 flex-col gap-1">
                            {inSlot.map((s) => {
                              const moved = pending.find((p) => p.op === "move" && p.shiftId === s.id);
                              const cancel = pending.find((p) => p.op === "cancel" && p.shiftId === s.id);
                              const w: Held = { kind: "shift", id: s.id };
                              const name = providerName.get(s.providerId) ?? "";
                              const locked = s.booked > 0 || s.date < today;
                              const dim = spot !== null && spot !== s.providerId;
                              return (
                                <div key={s.id} className={`flex items-stretch overflow-hidden rounded-control border border-l-4 text-caption transition-opacity ${tone(s.providerId).edge} ${cancel ? "border-bad bg-bad-bg" : moved ? "border-dashed border-line-strong opacity-60" : isHeld(w) ? "border-brand bg-brand-subtle" : "border-line bg-raised"} ${dim && !cancel && !moved ? "opacity-40" : ""}`} data-testid="board-shift">
                                  <button
                                    type="button"
                                    aria-pressed={isHeld(w)}
                                    disabled={!canEdit || locked || Boolean(cancel)}
                                    title={s.booked ? t("{n} {booking_plural} hold this {shift}; it stays where it is. Cancel it in Settings to move them.", { n: s.booked }) : name}
                                    className={`min-w-0 flex-1 touch-none select-none px-2 py-1 text-left ${canEdit && !locked && !cancel ? "cursor-grab" : ""}`}
                                    {...(locked || cancel ? {} : dragProps(w, name))}
                                  >
                                    <span className={`line-clamp-2 block font-semibold leading-tight break-words text-ink ${cancel ? "line-through" : ""}`}>{name}</span>
                                    <span className="flex flex-wrap items-center gap-x-1 text-ink-3">
                                      <span className="min-w-0 truncate">{counterName.get(s.counterId) ?? ""}</span>
                                      {s.booked ? <span className="figures inline-flex shrink-0 items-center gap-0.5 rounded-pill bg-info-bg px-1 text-info" title={`${s.booked} booked`}><Ticket className="size-3" aria-hidden />{s.booked}<span className="sr-only"> booked</span></span> : null}
                                      {cancel ? <span className="shrink-0 text-bad">removing</span> : moved ? <span className="shrink-0">moving</span> : null}
                                    </span>
                                  </button>
                                  {canEdit && s.date >= today ? (
                                    cancel ? (
                                      <button type="button" className="px-2 font-semibold text-ink-2 hover:text-ink" onClick={() => undo(cancel.cid)} aria-label={`Keep ${name}`}>Keep</button>
                                    ) : (
                                      <button type="button" className="grid w-6 shrink-0 place-items-center text-ink-4 hover:bg-bad-bg hover:text-bad" onClick={() => remove(s.id)} aria-label={`Remove ${name}`} title="Remove"><X className="size-3.5" aria-hidden /></button>
                                    )
                                  ) : null}
                                </div>
                              );
                            })}
                            {adds.map((p) => {
                              const name = providerName.get(p.providerId) ?? "";
                              const w: Held = p.op === "add" ? { kind: "pending", cid: p.cid } : { kind: "shift", id: p.shiftId };
                              return (
                                <div key={p.cid} className={`flex flex-col gap-1 rounded-control border border-dashed border-l-4 px-2 py-1 text-caption ${tone(p.providerId).edge} ${p.error ? "border-bad bg-bad-bg" : "border-brand bg-brand-subtle"}`} data-testid="board-pending">
                                  <button type="button" aria-pressed={isHeld(w)} className="line-clamp-2 min-w-0 cursor-grab touch-none select-none text-left leading-tight font-semibold break-words text-ink" {...dragProps(w, name)}>
                                    {name}
                                  </button>
                                  <div className="flex items-center gap-1">
                                    <span className="shrink-0 rounded-pill bg-brand px-1.5 text-on-brand">{p.op === "add" ? "New" : "Moved"}</span>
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
                              <button type="button" className="flex min-h-9 flex-1 items-center justify-center gap-1 rounded-control border border-dashed border-brand bg-brand-subtle/40 px-2 py-1 text-caption font-semibold text-brand-text hover:bg-brand-subtle" onClick={() => { place(held!, date, slot); if (held!.kind !== "provider") setHeld(null); }} data-testid="board-place">
                                <Plus className="size-3.5" aria-hidden />Place here
                              </button>
                            ) : open && menuOpen ? (
                              <div className="flex flex-col gap-1 rounded-control border border-line-strong bg-raised p-1 shadow-md" data-testid="board-cell-menu">
                                <div className="flex items-center justify-between px-1 text-caption text-ink-3">
                                  <span>{t("Add a {provider}")}</span>
                                  <button type="button" className="grid size-6 place-items-center hover:text-ink" onClick={() => setMenu(null)} aria-label="Close"><X className="size-3.5" aria-hidden /></button>
                                </div>
                                <ul className="flex max-h-48 flex-col overflow-y-auto">
                                  {data.providers.map((pr) => {
                                    const busy = planned.some((x) => x.date === date && x.providerId === pr.id && overlaps(x, slot, data.dayStartHour));
                                    return (
                                      <li key={pr.id}>
                                        <button type="button" disabled={busy} className="flex w-full items-center gap-2 rounded-control px-1.5 py-1 text-left text-caption hover:bg-hover disabled:opacity-40"
                                          onClick={() => { place({ kind: "provider", id: pr.id }, date, slot); setMenu(null); }}>
                                          <span className={`grid size-5 shrink-0 place-items-center rounded-pill ${tone(pr.id).dot} ${tone(pr.id).on}`} aria-hidden style={{ fontSize: 9 }}>{initials(pr.name)}</span>
                                          <span className="line-clamp-2 min-w-0 flex-1 leading-tight font-semibold break-words text-ink">{pr.name}</span>
                                        </button>
                                      </li>
                                    );
                                  })}
                                </ul>
                              </div>
                            ) : open ? (
                              <button type="button" data-testid="board-cell-add"
                                className={`flex items-center justify-center gap-1 rounded-control border border-dashed border-line-strong px-2 text-caption text-ink-3 hover:border-brand hover:bg-brand-subtle/40 hover:text-brand-text focus-visible:opacity-100 ${empty ? "min-h-9 flex-1 opacity-70" : "h-7 opacity-0 group-hover/cell:opacity-100"}`}
                                onClick={() => { setMenu(key); setNotice(null); }} aria-label={t("Add a {provider} on {day} at {time}", { day: dayLabel(date), time: clock(slot.start) })}>
                                <Plus className="size-3.5" aria-hidden />{empty ? "Add" : null}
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

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-ink-3">
            <span className="flex items-center gap-1.5"><Info className="size-3.5" aria-hidden />
              {data.savedTimes
                ? t("Rows are this {location}'s {shift} times. Limits under each time read pre-book / {walk_in} / online; a lock marks a hard limit.")
                : t("No {shift} times saved for this {location} yet, so these rows are suggested from its recent {shift_plural}.")}
            </span>
          </div>

          {pending.length ? (
            <div className="sticky bottom-2 z-2 flex flex-wrap items-center gap-3 rounded-panel border border-brand bg-raised p-3 shadow-lg" data-testid="board-confirm-bar">
              <span className="flex items-center gap-2 text-table font-semibold text-ink">
                <span className="figures grid size-6 place-items-center rounded-pill bg-brand text-caption text-on-brand">{pending.length}</span>
                {pending.length === 1 ? "1 change not saved yet" : `${pending.length} changes not saved yet`}
              </span>
              {cancels ? (
                <div className="flex min-w-60 flex-1 flex-col gap-2 text-caption text-ink-2">
                  <span>{t("Why remove {n} {shift}?", { n: cancels })}</span>
                  <ReasonPick reasons={reasons} value={reason} onChange={setReason} testId="board-reason" />
                </div>
              ) : <span className="flex-1" />}
              {bookedLost ? <span className="basis-full text-caption text-bad">{t("Removing cancels {n} {booking_plural}. They go on the call list.", { n: bookedLost })}</span> : null}
              <button type="button" className="qd-btn qd-btn--ghost" onClick={() => { setPending([]); setNotice(null); }} disabled={saving}>Discard</button>
              <button type="button" className="qd-btn qd-btn--primary" onClick={confirm} disabled={saving || (cancels > 0 && !pickedOk(reason, reasons))} data-testid="board-confirm">
                {saving ? "Saving…" : "Confirm"}
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {ghost ? (
        <div className="pointer-events-none fixed z-50 flex items-center gap-2 rounded-control border border-brand bg-raised px-3 py-2 text-table font-semibold text-ink shadow-lg" style={{ left: ghost.x + 12, top: ghost.y + 12 }} aria-hidden>
          <GripVertical className="size-4 text-ink-4" />{ghost.label}
        </div>
      ) : null}
    </div>
  );
}
