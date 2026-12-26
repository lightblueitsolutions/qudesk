"use client";

import { PhoneBox } from "@/components/ui/phone-input";
import { useMemo, useRef, useState } from "react";
import { linkConfirmAction, linkDayAction, linkRequestCodeAction, linkVerifyCodeAction, type Confirmed } from "@/lib/booking-link/actions";
import { BAND_CLASS } from "@/components/booking/band-class";
import { withStop } from "@/lib/booking/consent-line";
import { quieterShift, type PublicShift } from "@/lib/booking-link/view";
import type { Band } from "@/lib/derivations/bracket-fill";
import { createT, resolveLabels, type LabelOverrides } from "@/lib/labels/format";
import { fillTemplate, PROVIDED_TEMPLATES, waMeLink } from "@/lib/messaging/templates";
import { formatBusinessDate, formatDayOf, formatSpan, messageSpan, WRITTEN, type TimeFormat } from "@/lib/time/clock";
import { RobotCheck } from "./robot-check";

/**
 * The visitor's own booking flow (03 §4): mobile, the one-time code when on, name, date, the
 * provider's shift with its online places and one colour for how busy it looks (D-0380), a
 * consent line, then Confirm behind the robot check. The same check stands before a code is sent.
 */

const BAND_WORD: Record<Band, string> = { green: "Quiet", blue: "Light", amber: "Busy", red: "Very busy", black: "Expected full" };
/** A phone that loses its line gets an answer instead of a page that hangs. The same press is safe to repeat. */
const offline = () => ({ ok: false as const, code: "offline", error: "No connection. Check your internet and press again." });

export function LinkFlow(p: {
  slug: string; code: string; nonce?: string; siteKey: string; organisation: string; location: string; phone: string | null; logo: string | null; timeZone: string; timeFormat: TimeFormat;
  provider: { id: string; name: string } | null; requireCode: boolean; stopWorks: boolean; countryCode: string; dates: string[];
  labels: { organisation: LabelOverrides | null; location: LabelOverrides | null };
}) {
  const labels = useMemo(() => resolveLabels(p.labels.organisation, p.labels.location), [p.labels]);
  const t = useMemo(() => createT(labels), [labels]);
  const span = (x: PublicShift) => formatSpan({ starts_at: x.startsAt, ends_at: x.endsAt }, p.timeZone, p.timeFormat);
  const dayOf = (iso: string) => formatDayOf(iso, p.timeZone, WRITTEN);

  const [cc, setCc] = useState(p.countryCode);
  const [number, setNumber] = useState("");
  const mobile = `${cc}${number.replace(/\D/g, "").replace(/^0+/, "")}`;
  const mobileOk = /^\+[1-9][0-9]{6,14}$/.test(mobile) && number.replace(/\D/g, "").length >= 6;
  const [mobileDone, setMobileDone] = useState(false);
  const [codeSent, setCodeSent] = useState(false);
  const [otp, setOtp] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [persons, setPersons] = useState<{ id: string; name: string }[]>([]);
  const [personId, setPersonId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [date, setDate] = useState<string | null>(null);
  const [shifts, setShifts] = useState<PublicShift[] | null>(null);
  const [shiftId, setShiftId] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Confirmed | null>(null);
  const [human, setHuman] = useState<string | null>(null);
  /** Each answer of the robot check works once: the next number shows a new check. */
  const [round, setRound] = useState(0);
  const newCheck = () => { setHuman(null); setRound((n) => n + 1); };
  const [cid] = useState(() => crypto.randomUUID());

  const verified = !p.requireCode || !!token;
  const nameOk = !!personId || name.trim().length > 0;
  const shift = shifts?.find((s) => s.shiftId === shiftId) ?? null;
  const quieter = shift && shifts ? quieterShift(shifts, shift) : null;
  const ready = mobileDone && verified && nameOk && !!date && !!shift?.open;

  const asked = useRef(0);
  async function pickDate(d: string) {
    const mine = ++asked.current;
    setDate(d);
    setShifts(null);
    setShiftId(null);
    setError(null);
    const r = await linkDayAction(p.slug, p.code, d).catch(offline);
    // Another day was pressed since: this answer belongs to the day before.
    if (mine !== asked.current) return;
    if (r.ok) {
      setShifts(r.data);
      if (r.data.length === 1 && r.data[0]!.open) setShiftId(r.data[0]!.shiftId);
    } else {
      setDate(null);
      setError(t(r.error));
    }
  }

  async function sendCode() {
    setBusy(true);
    setError(null);
    const r = await linkRequestCodeAction(p.slug, p.code, mobile, human ?? "").catch(offline);
    setBusy(false);
    newCheck();
    if (r.ok) setCodeSent(true);
    else setError(t(r.error));
  }

  async function verify() {
    setBusy(true);
    setError(null);
    const r = await linkVerifyCodeAction(p.slug, p.code, mobile, otp).catch(offline);
    setBusy(false);
    if (!r.ok) return setError(t(r.error));
    newCheck();
    setToken(r.data.token);
    setPersons(r.data.persons);
  }

  async function confirm() {
    if (!shift || !human) return;
    setBusy(true);
    setError(null);
    const r = await linkConfirmAction(p.slug, p.code, {
      phone: mobile, name: personId ? undefined : name.trim(), person_id: personId ?? undefined, shift_id: shift.shiftId,
      consent, token: token ?? undefined, turnstile: human, client_event_id: cid,
    }).catch(offline);
    setBusy(false);
    if (r.ok) return setDone(r.data);
    newCheck();
    // The places of that day have changed since they were read: show them as they are now.
    if (date && (r.code === "cap_reached" || r.code === "same_day_too_soon" || r.code === "invalid_shift")) await pickDate(date);
    setError(t(r.error));
  }

  const logo = p.logo ? (
    // eslint-disable-next-line @next/next/no-img-element -- the company's own picture from public storage, shown as uploaded
    <img src={p.logo} alt={p.organisation} className="h-14 max-w-48 self-start object-contain" />
  ) : null;

  if (done) {
    const doneLabels = resolveLabels(done.labels.organisation, done.labels.location);
    const template = typeof done.template === "string" && done.template !== "provided" ? done.template : PROVIDED_TEMPLATES["messages.booking_reference_template"];
    const text = fillTemplate(template, doneLabels, {
      reference: done.reference, organisation: done.organisation_name, location: done.location_name,
      date: dayOf(done.starts_at), bracket: messageSpan(done, p.timeZone, p.timeFormat), provider: done.provider_name, name: done.name,
    });
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 p-6" data-testid="link-done">
        {logo}
        <p className="text-caption uppercase tracking-wide text-ink-3">{p.organisation} · {p.location}</p>
        <h1 className="text-h2 font-semibold">{t("{Booking} confirmed")}</h1>
        <p className="text-caption text-ink-3">{t("{Booking_ref}")}</p>
        <p className="figures text-[2.75rem] leading-none font-bold" data-testid="link-reference">{done.reference}</p>
        <p className="text-body text-ink-2">{dayOf(done.starts_at)} · <span className="figures">{formatSpan(done, p.timeZone, p.timeFormat)}</span> · {done.provider_name}</p>
        <a className="qd-btn qd-btn--primary qd-btn--lg" href={waMeLink(mobile, text)} target="_blank" rel="noopener noreferrer">Send to my WhatsApp</a>
        <p className="text-caption text-ink-3">Show this when you arrive.</p>
      </main>
    );
  }

  const step = "flex flex-col gap-2 border-b border-line pb-4";
  const n = p.requireCode ? 3 : 2;
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 p-6">
      <header className="flex flex-col gap-1">
        {logo}
        <p className="text-caption uppercase tracking-wide text-ink-3">{p.organisation}</p>
        <h1 className="text-h2 font-semibold">{t("Book at {name}", { name: p.location })}{p.provider ? ` · ${p.provider.name}` : ""}</h1>
      </header>

      <section className={step}>
        <label className="text-table font-semibold" htmlFor="m">1. Mobile number</label>
        <div className="flex gap-2">
          <span id="m" className="flex-1"><PhoneBox dial={cc} onDial={setCc} value={number} onValue={(v) => setNumber(v.slice(0, 16))} disabled={mobileDone} label="Mobile number" /></span>
        </div>
        {!mobileDone ? (
          <button type="button" className="qd-btn qd-btn--primary" disabled={!mobileOk} onClick={() => setMobileDone(true)}>Continue</button>
        ) : <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm self-start" onClick={() => { setMobileDone(false); setToken(null); setPersons([]); setPersonId(null); setCodeSent(false); }}>Change number</button>}
      </section>

      {mobileDone && p.requireCode && !token ? (
        <section className={step}>
          <span className="text-table font-semibold">2. Code</span>
          <RobotCheck key={round} siteKey={p.siteKey} nonce={p.nonce} phone={p.phone} onToken={setHuman} />
          {!codeSent ? (
            <button type="button" className="qd-btn qd-btn--primary" disabled={busy || !human} onClick={sendCode}>{busy ? "Sending…" : "Send me a code"}</button>
          ) : (
            <div className="flex gap-2">
              <input aria-label="Code" className="qd-input figures w-32 tracking-widest" inputMode="numeric" maxLength={6} value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))} autoComplete="one-time-code" />
              <button type="button" className="qd-btn qd-btn--primary" disabled={busy || otp.length !== 6} onClick={verify}>Check</button>
              <button type="button" className="qd-btn qd-btn--ghost" disabled={busy || !human} onClick={sendCode}>Send again</button>
            </div>
          )}
        </section>
      ) : null}

      {mobileDone && verified ? (
        <section className={step}>
          <label className="text-table font-semibold" htmlFor="n">{n}. Name</label>
          {persons.length ? (
            <div className="flex flex-wrap gap-1.5">
              {persons.map((x) => (
                <button key={x.id} type="button" className="qd-opt" aria-pressed={personId === x.id} onClick={() => { setPersonId(x.id); setName(""); }}>{x.name}</button>
              ))}
              <button type="button" className="qd-opt" aria-pressed={!personId} onClick={() => setPersonId(null)}>Someone else</button>
            </div>
          ) : null}
          {!personId ? <input id="n" className="qd-input" maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /> : null}
        </section>
      ) : null}

      {mobileDone && verified && nameOk ? (
        <section className={step}>
          <span className="text-table font-semibold">{n + 1}. Date</span>
          {p.dates.length === 0 ? <p className="text-body text-ink-3">{t("No {shift_plural} are open for {booking_plural} yet.")}</p> : (
            <div className="flex flex-wrap gap-1.5">
              {p.dates.map((d) => <button key={d} type="button" className="qd-opt" aria-pressed={d === date} onClick={() => pickDate(d)}>{formatBusinessDate(d, WRITTEN)}</button>)}
            </div>
          )}
        </section>
      ) : null}

      {date && !shifts ? <p role="status" className="text-body text-ink-3">Loading…</p> : null}
      {date && shifts ? (
        <section className={step}>
          <span className="text-table font-semibold">{n + 2}. {t("{Provider} and {shift}")}</span>
          {shifts.length === 0 ? <p className="text-body text-ink-3">{t("No {provider} is available that day.")}</p> : (
            <div className="flex flex-col gap-1.5">
              {shifts.map((s) => (
                <button key={s.shiftId} type="button" className="qd-opt qd-opt--bracket" aria-pressed={s.shiftId === shiftId} disabled={!s.open}
                  onClick={() => setShiftId(s.shiftId)} data-testid="link-shift">
                  <span>{s.providerName} · <span className="figures">{span(s)}</span></span>
                  <span className="qd-opt__sub figures">
                    {s.tooLate ? "Too late to book" : s.placesLeft === 0 ? "Full online" : [s.band ? BAND_WORD[s.band] : null, s.placesLeft === null ? null : `${s.placesLeft} online places left`].filter(Boolean).join(" · ") || "Open"}
                  </span>
                  {s.band && s.open ? <span className={`qd-opt__band ${BAND_CLASS[s.band]}`} aria-hidden /> : null}
                </button>
              ))}
            </div>
          )}
          {quieter ? (
            <p className="flex flex-wrap items-center gap-2 text-table">
              {quieter.providerName}, {span(quieter)} is quieter.
              <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => setShiftId(quieter.shiftId)}>Choose it</button>
            </p>
          ) : null}
        </section>
      ) : null}

      {ready ? (
        <section className="flex flex-col gap-3">
          <label className="flex items-start gap-2 text-table">
            <input type="checkbox" className="qd-check mt-0.5" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>{t(withStop("Send me messages about this {booking} and my {token} by SMS or WhatsApp.", p.stopWorks))}</span>
          </label>
          <RobotCheck key={round} siteKey={p.siteKey} nonce={p.nonce} phone={p.phone} onToken={setHuman} />
          <button type="button" className="qd-btn qd-btn--primary qd-btn--lg" disabled={busy || !human} onClick={confirm} data-testid="link-confirm">
            {busy ? "Saving…" : "Confirm"}
          </button>
        </section>
      ) : null}

      {error ? <p role="alert" className="text-table text-bad">{error}</p> : null}
      {p.phone ? <p className="text-table text-ink-3">Or call <a className="figures underline" href={`tel:${p.phone.replace(/[^\d+]/g, "")}`}>{p.phone}</a>.</p> : null}
    </main>
  );
}
