"use client";

import { WifiOff } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ConsentTick, useConsentTick } from "@/components/booking/consent-tick";
import { Modal } from "@/components/ui/modal";
import { PhoneBox } from "@/components/ui/phone-input";
import { createT } from "@/lib/labels/format";
import { CLOCK_LEEWAY_MS, dayFor, findBookings, freeNumbers, prepareCheckIn, tokenHtml, type CheckIn, type Day, type KeptBooking, type Who } from "@/lib/offline/queue";
import { addCheckIn, changeCheckIn, isSignedOut, listCheckIns, loadBookings, loadDesk, type DeskProfile, type Opened } from "@/lib/offline/store";
import { lineState, syncDesk, type DeskFrame, type Line } from "@/lib/offline/sync";
import { printHtml } from "@/lib/print/print-frame";
import { formatDayOf, formatTimeOf } from "@/lib/time/clock";

type T = ReturnType<typeof createT>;
const LOOK: Record<string, string> = {
  shift_cancelled: "The {shift} was cancelled. Send the {person} to another {provider}.",
  shift_over: "The {shift} is over. Send the {person} to another {provider}.",
  booking_closed: "The {booking} was closed meanwhile, so they are in the line without it.",
};
const nonce = () => document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce ?? "";

/**
 * Check-in without internet at the front desk (06 §5). While online it keeps numbers, shifts
 * and bookings on the device; without a connection it checks people in from them, and sends
 * each one when the connection is back. `sends` is false on the offline page, which has no
 * sign-in: it only collects, and the desk sends. Once the sign-in is over nobody can say who read a
 * consent out, so none is taken, and no booking can be looked up.
 */
export function OfflineDesk({ frame: given, sends = true, onBusy }: { frame: DeskFrame; sends?: boolean; onBusy?: (open: boolean) => void }) {
  // The page hands over a new object at every re-read; only a real change starts anything here.
  const same = JSON.stringify(given);
  const frame = useMemo(() => JSON.parse(same) as DeskFrame, [same]);
  const t = useMemo(() => createT(frame.labels), [frame.labels]);
  const [line, setLine] = useState<Line>(sends ? "up" : "down");
  const [desk, setDesk] = useState<DeskProfile | null>(null);
  const [list, setList] = useState<Opened[]>([]);
  const [busy, setBusy] = useState(false);
  const [again, setAgain] = useState(0);
  const [report, setReport] = useState<{ sent: number; late: number } | null>(null);
  const [last, setLast] = useState<{ made: CheckIn; who: Who } | null>(null);
  const [form, setForm] = useState<{ day: Day; bookings: KeptBooking[] } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { location_id: here } = frame;

  const [shut, setShut] = useState(false);
  const read = useCallback(async () => {
    const over = await isSignedOut();
    const [d, l] = await Promise.all([loadDesk(here), listCheckIns()]);
    setShut(over);
    if (over) setLast(null);
    setDesk(d);
    setList(l);
  }, [here]);
  const sync = useCallback(async () => {
    if (!sends) return;
    if (!navigator.onLine) { setLine("down"); return; }
    setBusy(true);
    const r = await syncDesk(frame, () => void read()).catch(() => null);
    setBusy(false);
    // Another window, or the round before this one, is still sending: look again shortly.
    if (!r) { setAgain((x) => x + 1); return; }
    setLine(r.line);
    if (r.sent) setReport((x) => ({ sent: (x?.sent ?? 0) + r.sent, late: (x?.late ?? 0) + r.late }));
  }, [frame, read, sends]);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready).then((r) => { if (sends) r.active?.postMessage("keep-page"); }).catch(() => undefined);
    }
    // Ask the browser not to clear this store when the disk gets full.
    void navigator.storage?.persist?.().catch(() => undefined);
    void (async () => { await read().catch(() => undefined); await sync(); })();
    const down = () => setLine("down");
    const up = () => void sync();
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, [read, sends, sync]);
  // Once a minute everything; in between, every 20 seconds, only whether QuDesk still answers: a line can be dead while the network looks fine.
  useEffect(() => {
    if (!sends) return;
    let n = 0;
    const timer = setInterval(() => {
      if (line !== "up" || ++n % 3 === 0) void sync();
      else void lineState().then((x) => { if (x !== "up") setLine(x); });
    }, line === "up" ? 20_000 : 15_000);
    return () => clearInterval(timer);
  }, [line, sends, sync]);
  // The sign-in can run out while the page stands open, with or without internet.
  useEffect(() => {
    const timer = setInterval(() => void read().catch(() => undefined), 30_000);
    return () => clearInterval(timer);
  }, [read]);
  useEffect(() => {
    if (!again) return;
    const timer = setTimeout(() => void sync(), 5_000);
    return () => clearTimeout(timer);
  }, [again, sync]);
  useEffect(() => { onBusy?.(form !== null); }, [form, onBusy]);

  const start = async () => {
    setProblem(null);
    await read();
    const d = await loadDesk(here);
    const now = new Date();
    const found = d ? dayFor(d, now) : { problem: "no_desk" as const };
    if ("day" in found) { setForm({ day: found.day, bookings: await loadBookings(here, found.day) }); return; }
    const says = `${formatDayOf(now.toISOString(), frame.time_zone, frame.date_format, true)}, ${formatTimeOf(now.toISOString(), frame.time_zone, frame.time_format)}`;
    setProblem(found.problem === "no_desk" ? t("Nothing is kept on this computer yet. Open the {counter_type.front_desk} once with internet.")
      : found.problem === "clock" ? `This computer's clock is wrong: it says ${says}. Set the right date and time, then try again.`
      : t("No {token} numbers are kept for today. This computer says it is {when}. If that is wrong, set the right date. If it is right, write the names on paper until the internet is back.", { when: says }));
  };
  const print = (made: CheckIn, who: Who) => printHtml(tokenHtml({ token: made.token, provider: who.provider }, desk ?? frame,
    `${formatTimeOf(made.occurred_at, frame.time_zone, frame.time_format)} · ${formatDayOf(made.occurred_at, frame.time_zone, frame.date_format)}`, { token: t("{Token}"), provider: t("{Provider}") }, nonce()));

  // Names only at the place they belong to; what another one left here is a number.
  const ours = list.filter((c) => c.location_id === here);
  const others = list.length - ours.length;
  const waiting = ours.filter((c) => c.state === "waiting");
  const stuck = waiting.filter((c) => c.note);
  const today = desk ? dayFor(desk, new Date()) : null;
  const left = today && "day" in today ? freeNumbers(today.day, ours).length : 0;
  const off = line !== "up";
  const wrong = desk && Math.abs(desk.clock_ms) > CLOCK_LEEWAY_MS ? Math.round(Math.abs(desk.clock_ms) / 60_000) : 0;
  const named = (c: Opened) => <><span className="figures font-semibold">{c.token}</span>{c.who?.name ? ` · ${c.who.name}` : ""}</>;
  if (!off && !list.length && !report && !form && !wrong) return null;

  return (
    <div className="flex flex-col gap-3">
      {off ? (
        <div className="qd-msg qd-msg--warning flex flex-wrap items-center gap-3" role="status" data-testid="offline-banner">
          <WifiOff size={18} aria-hidden />
          <div className="qd-msg__body flex-1">
            {line === "signed_out" ? "You are signed out. Sign in again to go on; nothing is lost." : t("Offline. Check-ins are kept on this device and sent when the connection returns.")}{" "}
            <span className="figures">{waiting.length}</span> waiting to send · <span className="figures">{left}</span> reserved numbers left.
          </div>
          {line === "signed_out" ? <a className="qd-btn qd-btn--primary" href="/sign-in">Sign in</a>
            : <button type="button" className="qd-btn qd-btn--primary" onClick={() => void start()}>Offline check-in</button>}
        </div>
      ) : waiting.length > stuck.length || (busy && waiting.length) ? (
        <div className="qd-msg flex items-center gap-3" role="status"><div className="qd-msg__body">Sending {waiting.length} offline {waiting.length === 1 ? "check-in" : "check-ins"}…</div></div>
      ) : null}
      {wrong ? <p className="qd-msg qd-msg--warning" role="status" data-testid="clock-wrong">This computer&apos;s clock is <span className="figures">{wrong}</span> minutes {desk!.clock_ms > 0 ? "behind" : "ahead"}. Set the right date and time.</p> : null}
      {problem && off ? <p className="qd-msg qd-msg--danger" role="alert">{problem}</p> : null}
      {last && line === "down" ? (
        <div className="qd-msg flex flex-wrap items-center gap-3" role="status" data-testid="offline-last">
          <div className="qd-msg__body flex-1">{t("Last {token}:")} <span className="figures font-semibold">{last.made.token}</span>{last.who.name ? ` · ${last.who.name}` : ""}</div>
          <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => print(last.made, last.who)}>Print again</button>
        </div>
      ) : null}
      {report ? (
        <div className="qd-msg flex items-center gap-3" role="status" data-testid="offline-report">
          <div className="qd-msg__body flex-1">
            <span className="figures">{report.sent}</span> {report.sent === 1 ? "offline check-in was sent." : "offline check-ins were sent."}{report.late ? <> <span className="figures">{report.late}</span> of them went into the earlier day {report.late === 1 ? "it was" : "they were"} made on.</> : null}
          </div>
          <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => setReport(null)}>Close</button>
        </div>
      ) : null}
      {ours.filter((c) => c.state === "sent").map((c) => (
        <div key={c.cid} className="qd-msg qd-msg--warning flex flex-wrap items-center gap-3" role="alert" data-testid="offline-look">
          <div className="qd-msg__body flex-1">{named(c)}. {c.review.map((x) => t(LOOK[x] ?? "")).join(" ")}</div>
          <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => void changeCheckIn(c.cid, null).then(read)}>Done</button>
        </div>
      ))}
      {!off ? stuck.map((c) => (
        <div key={c.cid} className="qd-msg qd-msg--warning" role="status"><div className="qd-msg__body">{named(c)} is not sent yet. {c.note} It is tried again by itself.</div></div>
      )) : null}
      {ours.filter((c) => c.state === "refused").map((c) => (
        <div key={c.cid} className="qd-msg qd-msg--danger flex flex-wrap items-center gap-3" role="alert" data-testid="offline-refused">
          <div className="qd-msg__body flex-1">{named(c)}{c.who?.phone ? <> · <span className="figures">{c.who.phone}</span></> : null} was not sent. {c.note}</div>
          {sends ? <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => void changeCheckIn(c.cid, { state: "waiting", note: null }).then(read).then(sync)}>Try again</button> : null}
          <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => void changeCheckIn(c.cid, null).then(read)}>Clear</button>
        </div>
      ))}
      {others ? <p className="text-caption text-ink-3"><span className="figures">{others}</span> {others === 1 ? "check-in" : "check-ins"} made at another place still on this computer, sent when somebody of that place signs in here.</p> : null}
      {form && desk ? (
        <OfflineForm t={t} frame={frame} desk={desk} day={form.day} by={shut ? null : frame.user_id}
          bookings={shut ? [] : form.bookings} used={new Set(list.flatMap((c) => c.booking_id ?? []))} onClose={() => setForm(null)}
          onIssued={async (made, who) => { print(made, who); if (!shut) setLast({ made, who }); setForm(null); await read(); void sync(); }} />
      ) : null}
    </div>
  );
}

function OfflineForm({ t, frame, desk, day, by, bookings, used, onClose, onIssued }: {
  t: T; frame: DeskFrame; desk: DeskProfile; day: Day; by: string | null; bookings: KeptBooking[]; used: ReadonlySet<string>;
  onClose: () => void; onIssued: (made: CheckIn, who: Who) => Promise<void>;
}) {
  const [shiftId, setShiftId] = useState(day.shifts[0]?.shift_id ?? "");
  const [q, setQ] = useState("");
  const [booking, setBooking] = useState<KeptBooking | null>(null);
  const [name, setName] = useState("");
  const [cc, setCc] = useState(frame.country_code);
  const [num, setNum] = useState("");
  const [noMobile, setNoMobile] = useState(false);
  const [headcount, setHeadcount] = useState(1);
  const [cid] = useState(() => crypto.randomUUID());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const digits = num.replace(/\D/g, "");
  const phone = noMobile || booking ? null : `${cc.trim()}${digits}`;
  const consent = useConsentTick(phone && digits.length >= 6 ? phone : null);
  const time = (iso: string) => formatTimeOf(iso, frame.time_zone, frame.time_format);
  /** A visit is booked for a shift, not for a minute (D-0380). A shift that is over is no longer kept here. */
  const hours = (b: KeptBooking) => { const s = day.shifts.find((x) => x.shift_id === b.shift_id); return s ? `${time(s.starts_at)} – ${time(s.ends_at)}` : t("{Shift} is over"); };
  const errors: Record<string, string> = {
    invalid_shift: day.shifts.length ? t("Choose a {provider}.") : t("No {shift} is kept for today."), invalid_name: "Enter a name.",
    invalid_phone: "Enter the mobile with its country code.", no_numbers: t("No reserved {token} numbers are left on this computer. Write the names on paper until the internet is back."),
  };
  const submit = async () => {
    if (saving) return;
    if (!booking && !frame.can_walk_in) { setError(t("Find the {booking} first. You cannot give a {token} without one.")); return; }
    const now = new Date();
    // Midnight, or the start of the day, can pass while the form is open.
    const found = dayFor(desk, now);
    const c = "day" in found && found.day.business_date === day.business_date
      ? prepareCheckIn(desk, day, { cid, shiftId, name, phone, headcount, consent: consent.agreed, now, booking, by }) : null;
    if (!c) { setError("A new day has begun. Close this form and open it again."); return; }
    if ("error" in c) { setError(errors[c.error]!); return; }
    setSaving(true);
    const made = await addCheckIn(c.record, c.who).catch(() => undefined);
    setSaving(false);
    if (made) await onIssued(made, c.who);
    else setError(made === null ? errors.no_numbers! : "This computer could not save the check-in. Nothing was issued. Try again.");
  };
  const found = booking ? [] : findBookings(bookings, q, used).slice(0, 6);
  return (
    <Modal open onClose={onClose} size="md" title="Offline check-in"
      pinned={by && consent.mobile ? <ConsentTick t={t} organisationName={desk.organisation} consent={consent} /> : null}
      footer={<>
        <button type="button" className="qd-btn qd-btn--secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="qd-btn qd-btn--primary" disabled={saving} onClick={() => void submit()}>Issue and print</button>
      </>}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {booking ? (
          <div className="flex items-center gap-3 rounded-control border border-line bg-sunken px-3 py-2" data-testid="offline-booking">
            <span className="flex-1 text-table"><span className="font-semibold">{booking.name ?? t("{Person}")}</span> · {hours(booking)} · <span className="figures">{booking.reference}</span></span>
            <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => setBooking(null)}>{t("Without this {booking}")}</button>
          </div>
        ) : bookings.length || !frame.can_walk_in ? (
          <div className="qd-field">
            <label className="qd-label" htmlFor="offline-find">{t("Did they book? Find the {booking}")}</label>
            <input id="offline-find" className="qd-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, last digits or reference" autoComplete="off" />
            {q.trim() && !found.length ? <p className="text-caption text-ink-3">{frame.can_walk_in ? t("No {booking} kept on this computer fits. Check them in below.") : t("No {booking} kept on this computer fits.")}</p> : null}
            {found.map((b) => (
              <button key={b.booking_id} type="button" className="qd-opt mt-1 text-left" onClick={() => {
                setBooking(b);
                if (day.shifts.some((s) => s.shift_id === b.shift_id)) setShiftId(b.shift_id);
              }}>{b.name} · {hours(b)} · <span className="figures">{b.reference}{b.mobile ? ` · ${b.mobile}` : ""}</span></button>
            ))}
          </div>
        ) : null}
        <label className="qd-field">
          <span className="qd-label">{t("{Provider}")}</span>
          <select className="qd-select" value={shiftId} onChange={(e) => setShiftId(e.target.value)}>
            {day.shifts.map((s) => <option key={s.shift_id} value={s.shift_id}>{s.provider}{s.counter ? ` · ${s.counter}` : ""} · {time(s.starts_at)} – {time(s.ends_at)}</option>)}
          </select>
        </label>
        {!booking && frame.can_walk_in ? (
          <>
            <label className="qd-field">
              <span className="qd-label">Name</span>
              <input className="qd-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus={!bookings.length} />
            </label>
            <div className="qd-field">
              <span className="qd-label">Mobile</span>
              <span className="flex gap-2">
                <PhoneBox dial={cc} onDial={setCc} value={num} onValue={setNum} disabled={noMobile} />
              </span>
              {frame.can_no_mobile ? (
                <label className="qd-check mt-1"><input type="checkbox" checked={noMobile} onChange={(e) => setNoMobile(e.target.checked)} />No mobile</label>
              ) : null}
            </div>
          </>
        ) : null}
        <label className="qd-field">
          <span className="qd-label">People</span>
          <input type="number" min={1} max={50} className="qd-input figures w-24" value={headcount} onChange={(e) => setHeadcount(Number(e.target.value))} />
        </label>
        {error ? <p role="alert" className="text-caption text-bad">{error}</p> : null}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
