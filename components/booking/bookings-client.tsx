"use client";

import { MessageCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  bookingDayAction, bracketInputsAction, callListAction, cancelBookingAction, markReachedAction, moveBookingAction,
  type CallItem, type DayShift,
} from "@/lib/booking/actions";
import { Modal } from "@/components/ui/modal";
import { Badge } from "@/components/ui/panel";
import { SideSheet } from "@/components/ui/side-sheet";
import { computeBracketFill, type BracketInputs } from "@/lib/derivations/bracket-fill";
import { blockBracketCandidates, blockFill } from "@/lib/derivations/shift-block";
import { createT, type Labels } from "@/lib/labels/format";
import type { DayBooking } from "@/lib/booking/data";
import { formatDayOf, formatTimeOf, WRITTEN, type TimeFormat } from "@/lib/time/clock";
import { BAND_CLASS } from "./bracket-why";
import { DateBox } from "@/components/ui/date-box";

type Clock = { timeZone: string; timeFormat: TimeFormat };

/** Shift grid (owner change D-0118, replaces the 30-minute bracket grid): one row per provider's shift, its limit and expected fill. */
export function BracketGrid({ labels, shifts, timeZone, timeFormat }: Clock & {
  labels: Labels; shifts: (DayShift & { inputs: BracketInputs | null })[];
}) {
  const t = useMemo(() => createT(labels), [labels]);
  const time = (iso: string) => formatTimeOf(iso, timeZone, timeFormat);
  const rows = useMemo(() => shifts.map((s) => ({ s, block: s.inputs ? blockFill(computeBracketFill(s.inputs)) : null })), [shifts]);
  if (shifts.length === 0) return <p className="text-body text-ink-3">{t("No {provider} has a {shift} on this date.")}</p>;
  return (
    <div className="flex flex-wrap gap-2" data-testid="bracket-grid">
      {rows.map(({ s, block }) => {
        const left = s.prebook_cap === null ? `${s.booked} booked` : `${s.booked} booked · ${Math.max(0, s.prebook_cap - s.booked)} of ${s.prebook_cap} left`;
        return (
          <div key={s.shift_id} className="relative flex min-w-56 flex-col gap-0.5 overflow-hidden rounded-sm border border-line px-3 py-2">
            <span className="font-medium">{s.provider_name} <span className="figures text-ink-3">· {time(s.starts_at)}–{time(s.ends_at)}</span></span>
            <span className="figures text-caption text-ink-3">{left}{s.prebook_cap !== null ? ` · ${s.prebook_block} limit` : ""}</span>
            <span className="figures text-caption text-ink-2">
              {block ? (Number.isFinite(block.fill) ? t("About {n}% full expected", { n: block.percent }) : "Looks full") : t("This {shift} has ended.")}
            </span>
            {block ? <span className={`absolute inset-x-0 bottom-0 h-1 ${BAND_CLASS[block.band]}`} aria-hidden /> : null}
          </div>
        );
      })}
    </div>
  );
}

/** The day's list (ux-spec 10.12 item 3) with a side sheet to move or cancel a booking. */
export function BookingsTable({ labels, bookings, locationId, today, timeZone, timeFormat, canCancel, canMove, canOverride }: Clock & {
  labels: Labels; bookings: DayBooking[]; locationId: string; today: string; canCancel: boolean; canMove: boolean; canOverride: boolean;
}) {
  const t = useMemo(() => createT(labels), [labels]);
  const time = (iso: string) => formatTimeOf(iso, timeZone, timeFormat);
  const [open, setOpen] = useState<DayBooking | null>(null);
  const head = ["Reference", t("{Person}"), "Mobile", t("{Provider}"), t("{Bracket}"), "Source", "Booked by", "Booked at", ""];
  return (
    <>
      <div className="overflow-x-auto" tabIndex={0}>
        <table className="w-full border-collapse text-table" data-testid="bookings-table">
          <thead>
            <tr className="sticky top-0 border-b border-line bg-sunken text-left text-caption text-ink-3">
              {head.map((h, i) => <th key={i} className="h-10 px-3.5 font-medium">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {bookings.length === 0 ? (
              <tr><td colSpan={head.length} className="px-3.5 py-6 text-ink-3">{t("No {booking_plural} on this date.")}</td></tr>
            ) : bookings.map((b) => (
              <tr key={b.id} className="h-11.5 cursor-pointer border-b border-line last:border-0 hover:bg-sunken" onClick={() => setOpen(b)}>
                <td className="px-3.5 figures">{b.reference}</td>
                <td className="px-3.5">{b.person_name ?? "—"} {b.no_mobile ? <Badge tone="warn">No mobile</Badge> : null}</td>
                <td className="px-3.5 figures">{b.phone ?? "—"}</td>
                <td className="px-3.5">{b.provider_name}</td>
                <td className="px-3.5 figures">{time(b.bracket_start)}</td>
                <td className="px-3.5">{b.source_kind === "link" ? <Badge tone="info">Online</Badge> : "Desk"}</td>
                <td className="px-3.5">{b.booked_by ?? "—"}</td>
                <td className="px-3.5 figures">{time(b.created_at)}</td>
                <td className="px-3.5 text-right">{b.status === "booked" ? null : <Badge tone="ok">Arrived</Badge>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open ? (
        <BookingSheet t={t} booking={open} onClose={() => setOpen(null)} time={time} locationId={locationId} today={today}
          canCancel={canCancel && open.status === "booked"} canMove={canMove && open.status === "booked"} canOverride={canOverride} />
      ) : null}
    </>
  );
}

function BookingSheet({ t, booking, onClose, time, locationId, today, canCancel, canMove, canOverride }: {
  t: ReturnType<typeof createT>; booking: DayBooking; onClose: () => void; time: (iso: string) => string;
  locationId: string; today: string; canCancel: boolean; canMove: boolean; canOverride: boolean;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"view" | "move" | "cancel">("view");
  const [cid] = useState(() => crypto.randomUUID());
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // Move: date and the provider's shift; the stored bracket is chosen for the desk (D-0118).
  const [day, setDay] = useState(today);
  const [wrongDate, setWrongDate] = useState(false);
  const [shifts, setShifts] = useState<DayShift[] | null>(null);
  const [shiftId, setShiftId] = useState("");
  const [candidates, setCandidates] = useState<string[] | null>(null);
  const [override, setOverride] = useState("");
  useEffect(() => {
    if (mode !== "move") return;
    let alive = true;
    void bookingDayAction(locationId, day).then((r) => { if (alive) setShifts(r.ok ? r.data : []); });
    return () => { alive = false; };
  }, [mode, day, locationId]);
  useEffect(() => {
    if (!shiftId) return;
    let alive = true;
    void bracketInputsAction(shiftId).then((r) => {
      if (!alive) return;
      setCandidates(r.ok ? blockBracketCandidates(computeBracketFill(r.data), { isToday: !!r.data.isToday, now: r.data.now ?? new Date().toISOString(), bufferMinutes: 30 }) : []);
    });
    return () => { alive = false; };
  }, [shiftId]);
  const shift = shifts?.find((s) => s.shift_id === shiftId);
  const overCap = !!shift && shift.prebook_cap !== null && shift.booked >= shift.prebook_cap;

  async function run(fn: () => Promise<{ ok: boolean; error?: string }>) {
    setPending(true);
    setError(null);
    const r = await fn();
    setPending(false);
    if (r.ok) { onClose(); router.refresh(); } else setError(r.error ?? null);
  }

  const footer = mode === "view" ? (
    <>
      {canMove ? <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setMode("move")}>Move</button> : null}
      {canCancel ? <button type="button" className="qd-btn qd-btn--danger" onClick={() => setMode("cancel")}>{t("Cancel {booking}")}</button> : null}
    </>
  ) : mode === "cancel" ? (
    <>
      <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setMode("view")}>Back</button>
      <button type="button" className="qd-btn qd-btn--danger" disabled={pending || reason.trim().length < 3}
        onClick={() => run(() => cancelBookingAction(booking.id, reason, cid))}>{t("Cancel {booking}")}</button>
    </>
  ) : (
    <>
      <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setMode("view")}>Back</button>
      <button type="button" className="qd-btn qd-btn--primary"
        disabled={pending || wrongDate || !shift || !candidates?.length || (overCap && (shift.prebook_block === "hard" || !canOverride || override.trim().length < 3))}
        onClick={() => run(async () => {
          let last: { ok: boolean; error?: string; code?: string } = { ok: false };
          for (const bracketStart of candidates ?? []) {
            last = await moveBookingAction(booking.id, { shiftId, bracketStart, overrideReason: overCap ? override : undefined }, cid);
            if (last.ok || last.code !== "same_day_too_soon") break;
          }
          return last;
        })}>
        Move
      </button>
    </>
  );

  return (
    <SideSheet open onClose={onClose} title={booking.reference} footer={footer}>
      <div className="flex flex-col gap-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-body">
          <dt className="text-ink-3">{t("{Person}")}</dt><dd>{booking.person_name ?? "—"}</dd>
          <dt className="text-ink-3">Mobile</dt><dd className="figures">{booking.phone ?? (booking.no_mobile ? "None" : "—")}</dd>
          <dt className="text-ink-3">{t("{Provider}")}</dt><dd>{booking.provider_name}</dd>
          <dt className="text-ink-3">{t("{Bracket}")}</dt><dd className="figures">{time(booking.bracket_start)}</dd>
          <dt className="text-ink-3">Booked by</dt><dd>{booking.booked_by ?? (booking.source_kind === "link" ? "Online" : "—")}</dd>
        </dl>
        {mode === "cancel" ? (
          <label className="qd-field">
            <span className="qd-label">Reason</span>
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} className="qd-input" autoFocus />
            <span className="qd-help">{t("The {person} is not told automatically. Send them a message if needed.")}</span>
          </label>
        ) : null}
        {mode === "move" ? (
          <div className="flex flex-col gap-3">
            <label className="qd-field">
              <span className="qd-label">New date</span>
              <DateBox aria-label="New date" min={today} value={day} onProblem={setWrongDate} onValue={(d) => { setDay(d); setShifts(null); setShiftId(""); setCandidates(null); }} />
            </label>
            <label className="qd-field">
              <span className="qd-label">{t("{Provider}")}</span>
              <select className="qd-select" value={shiftId} onChange={(e) => { setShiftId(e.target.value); setCandidates(null); }}>
                <option value="">{shifts === null ? "Loading…" : shifts.length ? "Choose" : t("No {shift} on this date")}</option>
                {(shifts ?? []).map((s) => {
                  const hard = s.prebook_cap !== null && s.booked >= s.prebook_cap && s.prebook_block === "hard";
                  return <option key={s.shift_id} value={s.shift_id} disabled={hard}>{s.provider_name} · {time(s.starts_at)}–{time(s.ends_at)}{hard ? " · Limit reached" : ""}</option>;
                })}
              </select>
            </label>
            {shiftId && candidates !== null && candidates.length === 0 ? <p className="text-body text-ink-3">{t("Too late to book this {shift} today.")}</p> : null}
            {overCap && shift?.prebook_block === "soft" ? (
              canOverride ? (
                <label className="qd-field">
                  <span className="qd-label">{t("Reason to go over the {shift} limit")}</span>
                  <input value={override} onChange={(e) => setOverride(e.target.value)} maxLength={200} className="qd-input" />
                </label>
              ) : <p className="text-body text-bad">{t("This {shift} is over its limit. Ask someone who may override limits.")}</p>
            ) : null}
          </div>
        ) : null}
        {error ? <p className="text-body text-bad" role="alert">{error}</p> : null}
      </div>
    </SideSheet>
  );
}

/** "Open call list" for a cancelled shift (03 §2): name, masked mobile, WhatsApp, a "reached" tick. */
export function CallListButton({ labels, locationId, timeZone, timeFormat }: Clock & { labels: Labels; locationId: string }) {
  const t = useMemo(() => createT(labels), [labels]);
  const time = (iso: string) => formatTimeOf(iso, timeZone, timeFormat);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<CallItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function load() {
    const r = await callListAction(locationId);
    if (r.ok) setItems(r.data); else setError(r.error);
  }
  async function toggle(item: CallItem, reached: boolean) {
    setItems((xs) => xs?.map((x) => (x.id === item.id ? { ...x, reached_at: reached ? new Date().toISOString() : null } : x)) ?? null);
    const r = await markReachedAction(item.id, reached);
    if (!r.ok) { setError(r.error); void load(); }
  }
  const text = (i: CallItem) => t("Your {booking} {ref} with {name} on {d} is cancelled. Please call us or book again.", {
    ref: i.reference, name: i.provider_name, d: formatDayOf(i.bracket_start, timeZone, WRITTEN),
  });
  return (
    <>
      <button type="button" className="qd-btn qd-btn--primary qd-btn--sm" onClick={() => { setOpen(true); void load(); }}>Open call list</button>
      <Modal open={open} onClose={() => { setOpen(false); router.refresh(); }} size="lg" title="Call list">
        {error ? <p className="mb-3 text-body text-bad">{error}</p> : null}
        {items === null ? <p className="text-ink-3">Loading…</p> : (
          <table className="w-full border-collapse text-table" data-testid="call-list">
            <thead>
              <tr className="border-b border-line bg-sunken text-left text-caption text-ink-3">
                <th className="h-10 px-3 font-medium">{t("{Person}")}</th>
                <th className="px-3 font-medium">Mobile</th>
                <th className="px-3 font-medium">{t("{Booking}")}</th>
                <th className="px-3 font-medium" />
                <th className="px-3 font-medium">Reached</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.id} className="h-12 border-b border-line last:border-0">
                  <td className="px-3">{i.person_name ?? "—"}</td>
                  <td className="px-3 figures">{i.phone ?? "—"}</td>
                  <td className="px-3 figures">{i.reference} · {time(i.bracket_start)}</td>
                  <td className="px-3">
                    {i.wa_phone ? (
                      <a className="qd-btn qd-btn--secondary qd-btn--sm" target="_blank" rel="noreferrer"
                        href={`https://wa.me/${i.wa_phone}?text=${encodeURIComponent(text(i))}`}>
                        <MessageCircle size={14} aria-hidden /> Send on WhatsApp
                      </a>
                    ) : null}
                  </td>
                  <td className="px-3">
                    <input type="checkbox" className="qd-check" checked={!!i.reached_at} onChange={(e) => toggle(i, e.target.checked)} aria-label="Reached" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Modal>
    </>
  );
}
