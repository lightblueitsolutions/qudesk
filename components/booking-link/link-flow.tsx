"use client";

import { PhoneBox } from "@/components/ui/phone-input";
import { useEffect, useMemo, useRef, useState } from "react";
import { linkConfirmAction, linkDayAction, linkRequestCodeAction, linkVerifyCodeAction, type Confirmed } from "@/lib/booking-link/actions";
import { BAND_CLASS } from "@/components/booking/bracket-why";
import type { PublicShift } from "@/lib/booking-link/view";
import type { Band } from "@/lib/derivations/bracket-fill";
import { createT, resolveLabels, type LabelOverrides } from "@/lib/labels/format";
import { fillTemplate, PROVIDED_TEMPLATES, waMeLink } from "@/lib/messaging/templates";
import { formatBusinessDate, formatDayOf, formatTimeOf, WRITTEN, type TimeFormat } from "@/lib/time/clock";

/**
 * The visitor's own booking flow (03 §4): mobile, the one-time code when on, name, date,
 * provider with online places left, arrival time as colours only with the quieter
 * suggestion, a consent line, then Confirm behind a Turnstile check.
 */

const BAND_WORD: Record<Band, string> = { green: "Quiet", blue: "Light", amber: "Busy", red: "Very busy", black: "Full" };

declare global {
  interface Window {
    turnstile?: { render: (el: HTMLElement, o: Record<string, unknown>) => string; reset: (id?: string) => void };
  }
}

export function LinkFlow(p: {
  slug: string; code: string; nonce?: string; siteKey: string; organisation: string; location: string; timeZone: string; timeFormat: TimeFormat;
  provider: { id: string; name: string } | null; requireCode: boolean; countryCode: string; dates: string[];
  labels: { organisation: LabelOverrides | null; location: LabelOverrides | null };
}) {
  const labels = useMemo(() => resolveLabels(p.labels.organisation, p.labels.location), [p.labels]);
  const t = useMemo(() => createT(labels), [labels]);
  const time = (iso: string) => formatTimeOf(iso, p.timeZone, p.timeFormat);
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
  const [bracket, setBracket] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Confirmed | null>(null);
  const [human, setHuman] = useState<string | null>(null);
  const [cid] = useState(() => crypto.randomUUID());
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);

  const verified = !p.requireCode || !!token;
  const nameOk = !!personId || name.trim().length > 0;
  const shift = shifts?.find((s) => s.shiftId === shiftId) ?? null;
  const chosen = shift?.brackets.find((b) => b.start === bracket) ?? null;
  const quieter = shift && bracket ? shift.quieter[bracket] ?? null : null;
  const ready = mobileDone && verified && nameOk && !!date && !!shift && !!chosen?.open;

  // Turnstile renders once the visitor reaches Confirm.
  useEffect(() => {
    if (!ready || widget.current || !box.current) return;
    const el = box.current;
    const render = () => {
      if (!window.turnstile || widget.current) return;
      widget.current = window.turnstile.render(el, { sitekey: p.siteKey, callback: (tok: string) => setHuman(tok), "expired-callback": () => setHuman(null) });
    };
    if (window.turnstile) return render();
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    if (p.nonce) s.nonce = p.nonce;
    s.onload = render;
    document.head.appendChild(s);
  }, [ready, p.siteKey, p.nonce]);

  async function pickDate(d: string) {
    setDate(d);
    setShifts(null);
    setShiftId(null);
    setBracket(null);
    const r = await linkDayAction(p.slug, p.code, d);
    if (r.ok) {
      setShifts(r.data);
      if (r.data.length === 1) setShiftId(r.data[0]!.shiftId);
    } else setError(r.error);
  }

  async function sendCode() {
    setBusy(true);
    setError(null);
    const r = await linkRequestCodeAction(p.slug, p.code, mobile);
    setBusy(false);
    if (r.ok) setCodeSent(true);
    else setError(r.error);
  }

  async function verify() {
    setBusy(true);
    setError(null);
    const r = await linkVerifyCodeAction(p.slug, p.code, mobile, otp);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setToken(r.data.token);
    setPersons(r.data.persons);
  }

  async function confirm() {
    if (!shift || !bracket || !human) return;
    setBusy(true);
    setError(null);
    const r = await linkConfirmAction(p.slug, p.code, {
      phone: mobile, name: personId ? undefined : name.trim(), person_id: personId ?? undefined, shift_id: shift.shiftId, bracket_start: bracket,
      consent, token: token ?? undefined, turnstile: human, client_event_id: cid,
    });
    setBusy(false);
    if (r.ok) return setDone(r.data);
    setError(r.error);
    setHuman(null);
    if (widget.current) window.turnstile?.reset(widget.current);
  }

  if (done) {
    const doneLabels = resolveLabels(done.labels.organisation, done.labels.location);
    const template = typeof done.template === "string" && done.template !== "provided" ? done.template : PROVIDED_TEMPLATES["messages.booking_reference_template"];
    const text = fillTemplate(template, doneLabels, {
      reference: done.reference, organisation: done.organisation_name, location: done.location_name,
      date: dayOf(done.bracket_start), bracket: time(done.bracket_start), provider: done.provider_name, name: done.name,
    });
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 p-6" data-testid="link-done">
        <p className="text-caption uppercase tracking-wide text-ink-3">{p.organisation} · {p.location}</p>
        <h1 className="text-h2 font-semibold">{t("{Booking} confirmed")}</h1>
        <p className="text-caption text-ink-3">{t("{Booking_ref}")}</p>
        <p className="figures text-[2.75rem] leading-none font-bold" data-testid="link-reference">{done.reference}</p>
        <p className="text-body text-ink-2">{dayOf(done.bracket_start)} · {time(done.bracket_start)} · {done.provider_name}</p>
        <a className="qd-btn qd-btn--primary qd-btn--lg" href={waMeLink(mobile, text)} target="_blank" rel="noopener noreferrer">Send to my WhatsApp</a>
        <p className="text-caption text-ink-3">Show this when you arrive.</p>
      </main>
    );
  }

  const step = "flex flex-col gap-2 border-b border-line pb-4";
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 p-6">
      <header className="flex flex-col gap-1">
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
          {!codeSent ? (
            <button type="button" className="qd-btn qd-btn--primary" disabled={busy} onClick={sendCode}>Send me a code</button>
          ) : (
            <div className="flex gap-2">
              <input aria-label="Code" className="qd-input figures w-32 tracking-widest" inputMode="numeric" maxLength={6} value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))} autoComplete="one-time-code" />
              <button type="button" className="qd-btn qd-btn--primary" disabled={busy || otp.length !== 6} onClick={verify}>Check</button>
              <button type="button" className="qd-btn qd-btn--ghost" disabled={busy} onClick={sendCode}>Send again</button>
            </div>
          )}
        </section>
      ) : null}

      {mobileDone && verified ? (
        <section className={step}>
          <label className="text-table font-semibold" htmlFor="n">{p.requireCode ? "3." : "2."} Name</label>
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
          <span className="text-table font-semibold">Date</span>
          {p.dates.length === 0 ? <p className="text-body text-ink-3">{t("No {shift_plural} are open for {booking_plural} yet.")}</p> : (
            <div className="flex flex-wrap gap-1.5">
              {p.dates.map((d) => <button key={d} type="button" className="qd-opt" aria-pressed={d === date} onClick={() => pickDate(d)}>{formatBusinessDate(d, WRITTEN)}</button>)}
            </div>
          )}
        </section>
      ) : null}

      {date && shifts ? (
        <section className={step}>
          <span className="text-table font-semibold">{t("{Provider}")}</span>
          {shifts.length === 0 ? <p className="text-body text-ink-3">{t("No {provider} is available that day.")}</p> : (
            <div className="flex flex-col gap-1.5">
              {shifts.map((s) => (
                <button key={s.shiftId} type="button" className="qd-opt" aria-pressed={s.shiftId === shiftId} disabled={s.placesLeft === 0}
                  onClick={() => { setShiftId(s.shiftId); setBracket(null); }}>
                  <span>{s.providerName}</span>
                  <span className="qd-opt__sub figures">
                    {time(s.startsAt)}–{time(s.endsAt)} · {s.placesLeft === null ? "Open" : s.placesLeft === 0 ? "Full online" : `${s.placesLeft} online places left`}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {shift ? (
        <section className={step}>
          <span className="text-table font-semibold">{t("{Bracket}")}</span>
          <div className="flex flex-wrap gap-1.5">
            {shift.brackets.map((b) => (
              <button key={b.start} type="button" className="qd-opt qd-opt--bracket" aria-pressed={b.start === bracket} disabled={!b.open}
                onClick={() => setBracket(b.start)} data-testid="link-bracket">
                <span className="figures">{time(b.start)}</span>
                <span className="qd-opt__sub">{dayOf(b.start) === formatBusinessDate(date!, WRITTEN) ? "" : `${dayOf(b.start)} · `}{BAND_WORD[b.band]}</span>
                <span className={`qd-opt__band ${BAND_CLASS[b.band]}`} aria-hidden />
              </button>
            ))}
          </div>
          {quieter ? (
            <p className="flex flex-wrap items-center gap-2 text-table">
              {time(quieter)} is quieter.
              <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm" onClick={() => setBracket(quieter)}>Choose {time(quieter)}</button>
            </p>
          ) : null}
        </section>
      ) : null}

      {ready ? (
        <section className="flex flex-col gap-3">
          <label className="flex items-start gap-2 text-table">
            <input type="checkbox" className="qd-check mt-0.5" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>{t("Send me messages about this {booking} and my {token} by SMS or WhatsApp.")}</span>
          </label>
          <div ref={box} />
          <button type="button" className="qd-btn qd-btn--primary qd-btn--lg" disabled={busy || !human} onClick={confirm} data-testid="link-confirm">
            {busy ? "Saving…" : "Confirm"}
          </button>
        </section>
      ) : null}

      {error ? <p role="alert" className="text-table text-bad">{error}</p> : null}
    </main>
  );
}
