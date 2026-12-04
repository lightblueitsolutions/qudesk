"use client";

import { MessageCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  bookingDayAction, bracketInputsAction, callListAction, cancelBookingAction, markReachedAction, moveBookingAction,
  type CallItem, type DayShift,
} from "@/app/actions/booking";
import { Modal } from "@/components/ui/modal";
import { Badge } from "@/components/ui/panel";
import { SideSheet } from "@/components/ui/side-sheet";
import { computeBracketFill, type BracketFill, type BracketInputs } from "@/lib/derivations/bracket-fill";
import { createT, type Labels } from "@/lib/labels/format";
import type { DayBooking } from "@/lib/server/booking-queries";
import { formatBusinessDate, formatTimeOf, type TimeFormat } from "@/lib/time/clock";
import { BAND_CLASS, BracketWhy } from "./bracket-why";

type Clock = { timeZone: string; timeFormat: TimeFormat };

/** Bracket grid (ux-spec 6.29): one row per provider on shift, one cell per 30-minute bracket. */
export function BracketGrid({ labels, shifts, timeZone, timeFormat }: Clock & {
  labels: Labels; shifts: (DayShift & { inputs: BracketInputs | null })[];
}) {
  const t = useMemo(() => createT(labels), [labels]);
  const time = (iso: string) => formatTimeOf(iso, timeZone, timeFormat);
  const rows = useMemo(() => shifts.map((s) => ({ s, fills: s.inputs ? computeBracketFill(s.inputs) : [] })), [shifts]);
  const [sel, setSel] = useState<{ shift: string; start: string } | null>(null);
  if (shifts.length === 0) return <p className="text-body text-ink-3">{t("No {provider} has a {shift} on this date.")}</p>;
  const chosen = sel ? rows.find((r) => r.s.shift_id === sel.shift) : null;
  const chosenFill = chosen?.fills.find((f) => f.start === sel?.start) ?? null;
  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-x-auto">
        <table className="border-collapse text-table" data-testid="bracket-grid">
          <tbody>
            {rows.map(({ s, fills }) => {
              const left = s.prebook_cap === null ? `${s.booked} booked` : `${Math.max(0, s.prebook_cap - s.booked)} of ${s.prebook_cap} left`;
              return (
                <tr key={s.shift_id} className="border-b border-line last:border-0">
                  <th scope="row" className="sticky left-0 z-10 w-38 bg-surface px-2 py-1 text-left align-top font-normal">
                    <span className="block truncate font-medium">{s.provider_name}</span>
                    <span className="block text-caption text-ink-3 figures">{time(s.starts_at)}–{time(s.ends_at)} · {left}</span>
                  </th>
                  {fills.map((f) => {
                    const on = sel?.shift === s.shift_id && sel.start === f.start;
                    return (
                      <td key={f.start} className="p-0.5">
                        <button
                          type="button"
                          aria-pressed={on}
                          onClick={() => setSel({ shift: s.shift_id, start: f.start })}
                          className={`relative flex h-13 w-18 flex-col items-center justify-center overflow-hidden rounded-xs border border-line hover:bg-sunken ${on ? "bg-brand-subtle" : ""}`}
                          title={time(f.start)}
                        >
                          <span className="figures text-caption text-ink-3">{time(f.start)}</span>
                          <span className="figures font-semibold">{Number.isFinite(f.fill) ? `${f.percent}%` : "full"}</span>
                          <span className={`absolute inset-x-0 bottom-0 h-1 ${BAND_CLASS[f.band]}`} aria-hidden />
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {chosen && chosenFill && chosen.s.inputs ? (
        <BracketWhy t={t} fill={chosenFill} inputs={chosen.s.inputs} time={time} who={chosen.s.provider_name} />
      ) : (
        <p className="text-caption text-ink-3">{t("Select a {bracket} to see why it is that full.")}</p>
      )}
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
      <div className="overflow-x-auto">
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

  // Move: date, provider, bracket.
  const [day, setDay] = useState(today);
  const [shifts, setShifts] = useState<DayShift[] | null>(null);
  const [shiftId, setShiftId] = useState("");
  const [fills, setFills] = useState<BracketFill[]>([]);
  const [bracket, setBracket] = useState("");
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
    void bracketInputsAction(shiftId).then((r) => { if (alive) setFills(r.ok ? computeBracketFill(r.data) : []); });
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
        disabled={pending || !shift || !bracket || (overCap && (shift.prebook_block === "hard" || !canOverride || override.trim().length < 3))}
        onClick={() => run(() => moveBookingAction(booking.id, { shiftId, bracketStart: bracket, overrideReason: overCap ? override : undefined }, cid))}>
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
              <input type="date" min={today} value={day} onChange={(e) => { setDay(e.target.value); setShifts(null); setShiftId(""); setFills([]); setBracket(""); }} className="qd-input w-44" />
            </label>
            <label className="qd-field">
              <span className="qd-label">{t("{Provider}")}</span>
              <select className="qd-select" value={shiftId} onChange={(e) => { setShiftId(e.target.value); setFills([]); setBracket(""); }}>
                <option value="">{shifts === null ? "Loading…" : shifts.length ? "Choose" : t("No {shift} on this date")}</option>
                {(shifts ?? []).map((s) => {
                  const hard = s.prebook_cap !== null && s.booked >= s.prebook_cap && s.prebook_block === "hard";
                  return <option key={s.shift_id} value={s.shift_id} disabled={hard}>{s.provider_name} · {time(s.starts_at)}–{time(s.ends_at)}{hard ? " · Limit reached" : ""}</option>;
                })}
              </select>
            </label>
            <label className="qd-field">
              <span className="qd-label">{t("{Bracket}")}</span>
              <select className="qd-select" value={bracket} onChange={(e) => setBracket(e.target.value)} disabled={!fills.length}>
                <option value="">Choose</option>
                {fills.map((f) => <option key={f.start} value={f.start}>{time(f.start)} · {Number.isFinite(f.fill) ? `${f.percent}%` : "full"}</option>)}
              </select>
            </label>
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
    ref: i.reference, name: i.provider_name, d: formatBusinessDate(i.business_date),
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
