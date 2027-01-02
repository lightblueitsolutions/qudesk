"use client";

import { MessageCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  bookingDayAction, callListAction, cancelBookingAction, markReachedAction, moveBookingAction,
  type CallItem, type DayShift,
} from "@/lib/booking/actions";
import { Modal } from "@/components/ui/modal";
import { Badge, Table, Td } from "@/components/ui/panel";
import { SideSheet } from "@/components/ui/side-sheet";
import { ReasonPick, useReasons } from "@/components/ui/reason-pick";
import { NOTHING, pickedOk } from "@/lib/reasons/types";
import { computeBracketFill, type BracketInputs } from "@/lib/derivations/bracket-fill";
import { blockFill } from "@/lib/derivations/shift-block";
import { createT, type Labels } from "@/lib/labels/format";
import type { DayBooking } from "@/lib/booking/data";
import { formatDayOf, formatTimeOf, WRITTEN, type TimeFormat } from "@/lib/time/clock";
import { BAND_CLASS } from "./band-class";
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
    <div className="grid gap-4 tablet:grid-cols-2 desktop:grid-cols-3" data-testid="bracket-grid">
      {rows.map(({ s, block }) => {
        const left = s.prebook_cap === null ? `${s.booked} booked` : `${s.booked} booked · ${Math.max(0, s.prebook_cap - s.booked)} of ${s.prebook_cap} left`;
        return (
          <div key={s.shift_id} className="rounded-panel border border-line bg-surface px-4 py-3.5 shadow-card">
            <p className="flex items-baseline justify-between gap-2"><b className="min-w-0 font-semibold">{s.provider_name}</b><span className="figures text-small whitespace-nowrap text-ink-3">{time(s.starts_at)}–{time(s.ends_at)}</span></p>
            <p className="figures mt-1.5 text-small">{left}{s.prebook_cap !== null ? ` · ${s.prebook_block} limit` : ""}</p>
            {block ? (
              <span className="my-1.75 block h-2 overflow-hidden rounded-xs bg-sunken"><span className={`block h-full rounded-xs ${BAND_CLASS[block.band]}`} style={{ width: `${Number.isFinite(block.fill) ? Math.min(100, Math.max(2, block.percent)) : 100}%` }} /></span>
            ) : null}
            <p className="figures text-small text-ink-3">
              {block ? (Number.isFinite(block.fill) ? t("About {n}% full expected", { n: block.percent }) : "Looks full") : t("This {shift} has ended.")}
            </p>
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
  const head = [t("{Person}"), "Reference", "Mobile", t("{Provider}"), t("{Shift}"), "Source", "Booked by", "Status"];
  return (
    <>
      <Table head={head} testId="bookings-table" empty={bookings.length ? undefined : t("No {booking_plural} on this date.")}>
        {bookings.map((b) => (
          <tr key={b.id} className="cursor-pointer" onClick={() => setOpen(b)}>
            <Td className="font-semibold">{b.person_name ?? "—"} {b.no_mobile ? <Badge tone="warn">No mobile</Badge> : null}</Td>
            <Td mono><span className="font-mono text-small">{b.reference}</span></Td>
            <Td mono>{b.phone ?? "—"}</Td>
            <Td>{b.provider_name}</Td>
            <Td mono>{time(b.starts_at)}–{time(b.ends_at)}</Td>
            <Td nowrap>{b.source_kind === "link" ? <Badge tone="info">Online</Badge> : <Badge>Desk</Badge>}</Td>
            <Td>{b.booked_by ?? "—"}<span className="figures block text-caption text-ink-3">{time(b.created_at)}</span></Td>
            <Td nowrap>{b.status === "booked" ? <Badge>Booked</Badge> : <Badge tone="ok">Arrived</Badge>}</Td>
          </tr>
        ))}
      </Table>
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
  const [reason, setReason] = useState(NOTHING);
  const reasons = useReasons("cancel_booking", locationId, mode === "cancel");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // Move: date and the provider's shift (D-0118).
  const [day, setDay] = useState(today);
  const [wrongDate, setWrongDate] = useState(false);
  const [shifts, setShifts] = useState<DayShift[] | null>(null);
  const [shiftId, setShiftId] = useState("");
  const [override, setOverride] = useState(NOTHING);
  useEffect(() => {
    if (mode !== "move") return;
    let alive = true;
    void bookingDayAction(locationId, day).then((r) => { if (alive) setShifts(r.ok ? r.data : []); });
    return () => { alive = false; };
  }, [mode, day, locationId]);
  const shift = shifts?.find((s) => s.shift_id === shiftId);
  const overCap = !!shift && shift.prebook_cap !== null && shift.booked >= shift.prebook_cap;
  const overReasons = useReasons("over_limit", locationId, overCap && canOverride);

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
      <button type="button" className="qd-btn qd-btn--danger" disabled={pending || !pickedOk(reason, reasons)}
        onClick={() => run(() => cancelBookingAction(booking.id, reason, cid))}>{t("Cancel {booking}")}</button>
    </>
  ) : (
    <>
      <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setMode("view")}>Back</button>
      <button type="button" className="qd-btn qd-btn--primary"
        disabled={pending || wrongDate || !shift || shift.too_late || (overCap && (shift.prebook_block === "hard" || !canOverride || !pickedOk(override, overReasons)))}
        onClick={() => run(() => moveBookingAction(booking.id, { shiftId, override: overCap ? override : undefined }, cid))}>
        Move
      </button>
    </>
  );

  return (
    <SideSheet open onClose={onClose} title={booking.reference} footer={footer}>
      <div className="flex flex-col gap-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
          <dt className="text-ink-3">{t("{Person}")}</dt><dd>{booking.person_name ?? "—"}</dd>
          <dt className="text-ink-3">Mobile</dt><dd className="figures">{booking.phone ?? (booking.no_mobile ? "None" : "—")}</dd>
          <dt className="text-ink-3">{t("{Provider}")}</dt><dd>{booking.provider_name}</dd>
          <dt className="text-ink-3">{t("{Shift}")}</dt><dd className="figures">{time(booking.starts_at)}–{time(booking.ends_at)}</dd>
          <dt className="text-ink-3">Booked by</dt><dd>{booking.booked_by ?? (booking.source_kind === "link" ? "Online" : "—")}</dd>
        </dl>
        {mode === "cancel" ? (
          <div className="qd-field">
            <span className="qd-label">Reason</span>
            <ReasonPick reasons={reasons} value={reason} onChange={setReason} />
            <span className="qd-help">{t("The {person} is not told automatically. Send them a message if needed.")}</span>
          </div>
        ) : null}
        {mode === "move" ? (
          <div className="flex flex-col gap-3">
            <label className="qd-field">
              <span className="qd-label">New date</span>
              <DateBox aria-label="New date" min={today} value={day} onProblem={setWrongDate} onValue={(d) => { setDay(d); setShifts(null); setShiftId(""); }} />
            </label>
            <label className="qd-field">
              <span className="qd-label">{t("{Provider}")}</span>
              <select className="qd-select" value={shiftId} onChange={(e) => setShiftId(e.target.value)}>
                <option value="">{shifts === null ? "Loading…" : shifts.length ? "Choose" : t("No {shift} on this date")}</option>
                {(shifts ?? []).map((s) => {
                  const hard = s.prebook_cap !== null && s.booked >= s.prebook_cap && s.prebook_block === "hard";
                  return <option key={s.shift_id} value={s.shift_id} disabled={hard}>{s.provider_name} · {time(s.starts_at)}–{time(s.ends_at)}{hard ? " · Limit reached" : ""}</option>;
                })}
              </select>
            </label>
            {shift?.too_late ? <p className="text-body text-ink-3">{t("Too late to book this {shift} today.")}</p> : null}
            {overCap && shift?.prebook_block === "soft" ? (
              canOverride ? (
                <div className="qd-field">
                  <span className="qd-label">{t("Reason to go over the {shift} limit")}</span>
                  <ReasonPick reasons={overReasons} value={override} onChange={setOverride} label={t("Reason to go over the {shift} limit")} />
                </div>
              ) : <p className="text-body text-bad">{t("This {shift} is over its limit. Ask someone who may override limits.")}</p>
            ) : null}
          </div>
        ) : null}
        {error ? <p className="qd-msg qd-msg--danger" role="alert">{error}</p> : null}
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
    ref: i.reference, name: i.provider_name, d: formatDayOf(i.starts_at, timeZone, WRITTEN),
  });
  return (
    <>
      <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => { setOpen(true); void load(); }}>Open call list</button>
      <Modal open={open} onClose={() => { setOpen(false); router.refresh(); }} size="lg" title="Call list">
        {error ? <p className="qd-msg qd-msg--danger mb-3" role="alert">{error}</p> : null}
        {items === null ? <p className="text-ink-3">Loading…</p> : (
          <Table testId="call-list" head={[t("{Person}"), "Mobile", t("{Booking}"), "Message", "Reached"]}>
            {items.map((i) => (
              <tr key={i.id}>
                <Td className="font-semibold">{i.person_name ?? "—"}</Td>
                <Td mono>{i.phone ?? "—"}</Td>
                <Td mono>{i.reference} · {time(i.starts_at)}–{time(i.ends_at)}</Td>
                <Td>
                  {i.wa_phone ? (
                    <a className="qd-btn qd-btn--secondary qd-btn--sm" target="_blank" rel="noreferrer"
                      href={`https://wa.me/${i.wa_phone}?text=${encodeURIComponent(text(i))}`}>
                      <MessageCircle size={14} aria-hidden /> Send on WhatsApp
                    </a>
                  ) : null}
                </Td>
                <Td><input type="checkbox" checked={!!i.reached_at} onChange={(e) => toggle(i, e.target.checked)} aria-label="Reached" /></Td>
              </tr>
            ))}
          </Table>
        )}
      </Modal>
    </>
  );
}
