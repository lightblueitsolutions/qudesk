"use client";

import { MessageCircle, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  bookAction, bookingDayAction, bracketInputsAction, lookupMobileAction, shiftDatesAction, startNoMobileAction,
  type Booked, type DayShift, type LookupPerson,
} from "@/app/actions/booking";
import { computeBracketFill, quieterSuggestion, type BracketFill, type BracketInputs } from "@/lib/derivations/bracket-fill";
import { createT, type Labels } from "@/lib/labels/format";
import { fillTemplate, PROVIDED_TEMPLATES, waMeLink } from "@/lib/messaging/templates";
import { formatBusinessDate, formatTimeOf, type TimeFormat } from "@/lib/time/clock";
import { Modal } from "@/components/ui/modal";
import { CountdownConfirm } from "./countdown-confirm";
import { BracketWhy, bracketRange, BAND_CLASS } from "./bracket-why";

export interface BookTokenProps {
  labels: Labels;
  locationId: string;
  locationName: string;
  organisationName: string;
  countryCode: string;
  timeZone: string;
  timeFormat: TimeFormat;
  today: string;
  canNoMobile: boolean;
  canOverride: boolean;
  /** "top": the 32 px top-bar button with the B shortcut; "inline": a plain primary button. */
  variant?: "top" | "inline";
}

const SOFT_REASONS = ["Comes regularly", "Came back as asked", "Urgent", "Manager approved"];

/** Book token (ux-spec 10.2, 03 §2): numbered steps, all visible, then read-back and the reference. */
export function BookToken(props: BookTokenProps) {
  const { labels, variant = "top" } = props;
  const t = useMemo(() => createT(labels), [labels]);
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);

  const openDialog = useCallback(() => { setSession((n) => n + 1); setOpen(true); }, []);
  useEffect(() => {
    if (variant !== "top") return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key.toLowerCase() !== "b" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (document.querySelector("dialog[open]")) return;
      e.preventDefault();
      openDialog();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [variant, openDialog]);

  const label = t("Book {token}");
  return (
    <>
      <button
        type="button"
        className={variant === "top" ? "qd-btn qd-btn--primary qd-btn--sm" : "qd-btn qd-btn--primary"}
        onClick={openDialog}
        aria-keyshortcuts={variant === "top" ? "B" : undefined}
        data-testid="book-token"
        title={variant === "top" ? `${label} (B)` : undefined}
      >
        <Plus size={16} aria-hidden />
        <span className={variant === "top" ? "hidden tablet:inline" : undefined}>{label}</span>
      </button>
      {open ? <BookTokenDialog key={session} {...props} t={t} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

type T = ReturnType<typeof createT>;
type PersonChoice = { kind: "existing"; id: string } | { kind: "new" } | null;

function BookTokenDialog(p: BookTokenProps & { t: T; onClose: () => void }) {
  const { t } = p;
  const time = (iso: string) => formatTimeOf(iso, p.timeZone, p.timeFormat);
  const [cid] = useState(() => crypto.randomUUID());

  // Step 1: mobile
  const [cc, setCc] = useState(p.countryCode);
  const [num, setNum] = useState("");
  const [noMobile, setNoMobile] = useState(false);
  const [countdown, setCountdown] = useState(false);
  const mobile = `${cc.trim()}${num.replace(/\D/g, "")}`;
  const mobileValid = /^\+[1-9][0-9]{6,14}$/.test(mobile) && num.replace(/\D/g, "").length >= 6;
  const [persons, setPersons] = useState<LookupPerson[] | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);

  // Step 2: person
  const [person, setPerson] = useState<PersonChoice>(null);
  const [newName, setNewName] = useState("");

  // Step 3: date and provider
  const [dates, setDates] = useState<string[]>([p.today]);
  const [day, setDay] = useState(p.today);
  const [shifts, setShifts] = useState<DayShift[] | null>(null);
  const [shiftId, setShiftId] = useState<string | null>(null);

  // Step 4: bracket
  const [inputs, setInputs] = useState<BracketInputs | null>(null);
  const [bracket, setBracket] = useState<string | null>(null);
  const [offered, setOffered] = useState<{ offered: string; taken: boolean } | null>(null);
  const [reason, setReason] = useState("");

  // Confirm
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState<Booked | null>(null);

  const lookupSeq = useRef(0);
  const runLookup = useCallback(async () => {
    if (!mobileValid) return;
    const seq = ++lookupSeq.current;
    const r = await lookupMobileAction(p.locationId, mobile);
    if (seq !== lookupSeq.current) return;
    if (r.ok) {
      setPersons(r.data.persons);
      setLookupError(null);
      setPerson(r.data.persons.length === 1 ? { kind: "existing", id: r.data.persons[0]!.id } : r.data.persons.length === 0 ? { kind: "new" } : null);
    } else setLookupError(r.error);
  }, [mobile, mobileValid, p.locationId]);

  const mobileChanged = () => { setPersons(null); setPerson(null); };
  useEffect(() => {
    if (!mobileValid || noMobile) return;
    const h = setTimeout(runLookup, 350);
    return () => clearTimeout(h);
  }, [mobile, mobileValid, noMobile, runLookup]);

  useEffect(() => {
    void shiftDatesAction(p.locationId, p.today).then((r) => { if (r.ok) setDates([p.today, ...r.data]); });
  }, [p.locationId, p.today]);

  const chooseDay = (d: string) => { if (d === day) return; setShifts(null); chooseShift(null); setDay(d); };
  useEffect(() => {
    void bookingDayAction(p.locationId, day).then((r) => (r.ok ? setShifts(r.data) : setError(r.error)));
  }, [p.locationId, day]);

  function chooseShift(id: string | null) { setInputs(null); setBracket(null); setOffered(null); setReason(""); setShiftId(id); }
  useEffect(() => {
    if (!shiftId) return;
    void bracketInputsAction(shiftId).then((r) => (r.ok ? setInputs(r.data) : setError(r.error)));
  }, [shiftId]);

  const fills = useMemo<BracketFill[]>(() => (inputs ? computeBracketFill(inputs) : []), [inputs]);
  const chosenFill = fills.find((f) => f.start === bracket) ?? null;
  const suggestion = bracket ? quieterSuggestion(fills, bracket) : null;
  // The offer is logged once, the first time it is shown for this booking (03 §3.3).
  function chooseBracket(start: string) {
    setBracket(start);
    if (offered) { if (start === offered.offered) setOffered({ ...offered, taken: true }); return; }
    const s = quieterSuggestion(fills, start);
    if (s) setOffered({ offered: s.start, taken: false });
  }

  const shift = shifts?.find((s) => s.shift_id === shiftId) ?? null;
  const overCap = !!shift && shift.prebook_cap !== null && shift.booked >= shift.prebook_cap;
  const needsReason = overCap && shift?.prebook_block === "soft";
  const personName = noMobile ? newName.trim() : person?.kind === "existing" ? persons?.find((x) => x.id === person.id)?.name ?? "" : newName.trim();

  const step1 = noMobile || (mobileValid && persons !== null);
  const step2 = step1 && (noMobile || person?.kind === "existing" || (person?.kind === "new" && newName.trim().length > 0));
  const step3 = step2 && !!shift && !(overCap && shift.prebook_block === "hard");
  const step4 = step3 && !!bracket && (!needsReason || (p.canOverride && reason.trim().length >= 3));

  async function confirm() {
    if (!step4 || !shift || !bracket) return;
    setPending(true);
    setError(null);
    const r = await bookAction({
      cid, locationId: p.locationId, shiftId: shift.shift_id, bracketStart: bracket, noMobile,
      personId: !noMobile && person?.kind === "existing" ? person.id : undefined,
      phone: noMobile ? undefined : mobile,
      name: noMobile || person?.kind === "new" ? newName.trim() || undefined : undefined,
      overrideReason: needsReason ? reason.trim() : undefined,
      consent: !noMobile,
      quieter: offered ?? undefined,
    });
    setPending(false);
    if (r.ok) setDone(r.data);
    else setError(r.error);
  }

  if (done) return <Confirmed t={t} booked={done} props={p} phone={noMobile ? null : mobile} personName={personName} time={time} onClose={p.onClose} />;

  return (
    <Modal
      open
      onClose={p.onClose}
      size="lg"
      title={t("Book {token}")}
      helper="Read the details back before you confirm."
      footer={
        <>
          <button type="button" className="qd-btn qd-btn--secondary" onClick={p.onClose}>Cancel</button>
          <button type="button" className="qd-btn qd-btn--primary" disabled={!step4 || pending} onClick={confirm} data-testid="confirm-booking">
            {t("Confirm {booking}")}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <Step n={1} done={step1} locked={false} title="Mobile number">
          {noMobile ? (
            <p className="text-body text-ink-2">
              {t("{Booking} without a mobile number. It is flagged.")}{" "}
              <button type="button" className="underline text-caption text-ink-3" onClick={() => setNoMobile(false)}>Use a number</button>
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              <span className="flex gap-2">
                <input value={cc} onChange={(e) => { setCc(e.target.value); mobileChanged(); }} className="qd-input figures w-20" aria-label="Country code" />
                <input
                  value={num}
                  onChange={(e) => { setNum(e.target.value); mobileChanged(); }}
                  onKeyDown={(e) => { if (e.key === "Enter") void runLookup(); }}
                  className="qd-input figures flex-1"
                  inputMode="tel"
                  aria-label="Mobile number"
                  autoFocus
                  maxLength={15}
                  data-testid="book-mobile"
                />
              </span>
              {lookupError ? <span className="text-caption text-bad">{lookupError}</span> : null}
              {p.canNoMobile ? (
                <button type="button" className="self-start text-caption text-ink-3 underline" onClick={() => setCountdown(true)}>
                  Book without mobile number
                </button>
              ) : null}
            </div>
          )}
        </Step>

        <Step n={2} done={step2} locked={!step1} title={t("{Person} under this number")}>
          {noMobile ? (
            <label className="qd-field">
              <span className="qd-label">Name (optional)</span>
              <input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={80} className="qd-input" />
            </label>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap gap-1.5">
                {(persons ?? []).map((x) => (
                  <button key={x.id} type="button" className="qd-opt" aria-pressed={person?.kind === "existing" && person.id === x.id}
                    onClick={() => setPerson({ kind: "existing", id: x.id })}>
                    <span>{x.name}</span>
                    <span className="qd-opt__sub">{x.last_date ? `last ${formatBusinessDate(x.last_date)}${x.last_provider ? ` · ${x.last_provider}` : ""}` : t("No {visit_plural} yet")}</span>
                  </button>
                ))}
                <button type="button" className="qd-opt" aria-pressed={person?.kind === "new"} onClick={() => setPerson({ kind: "new" })}>
                  <span>{t("+ Add {person}")}</span>
                  <span className="qd-opt__sub">name only</span>
                </button>
              </div>
              {person?.kind === "new" ? (
                <label className="qd-field">
                  <span className="qd-label">Name</span>
                  <input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={80} className="qd-input" autoFocus data-testid="book-name" />
                </label>
              ) : null}
            </div>
          )}
        </Step>

        <Step n={3} done={step3} locked={!step2} title={t("Date and {provider}")}>
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-1.5">
              {dates.map((d) => (
                <button key={d} type="button" className="qd-opt" aria-pressed={d === day} onClick={() => chooseDay(d)}>
                  <span>{d === p.today ? "Today" : formatBusinessDate(d)}</span>
                </button>
              ))}
              <label className="qd-opt">
                <span>Pick date</span>
                <input type="date" min={p.today} value={day} onChange={(e) => e.target.value && chooseDay(e.target.value)} className="qd-opt__sub bg-transparent" aria-label="Pick date" />
              </label>
            </div>
            {shifts === null ? <span className="text-caption text-ink-3">Loading…</span> : shifts.length === 0 ? (
              <span className="text-body text-ink-3">{t("No {provider} has a {shift} on this date.")}</span>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {shifts.map((s) => {
                  const hard = s.prebook_cap !== null && s.booked >= s.prebook_cap && s.prebook_block === "hard";
                  const left = s.prebook_cap === null ? `${s.booked} booked` : `${Math.max(0, s.prebook_cap - s.booked)} of ${s.prebook_cap} left`;
                  return (
                    <button key={s.shift_id} type="button" className="qd-opt" disabled={hard} aria-pressed={s.shift_id === shiftId}
                      onClick={() => chooseShift(s.shift_id)} data-testid="book-provider">
                      <span>{s.provider_name}</span>
                      <span className="qd-opt__sub figures">{time(s.starts_at)}–{time(s.ends_at)} · {hard ? "Limit reached" : left}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </Step>

        <Step n={4} done={step4} locked={!step3} title={t("{Bracket}")}>
          <div className="flex flex-col gap-3">
            {inputs === null ? <span className="text-caption text-ink-3">{shift ? "Loading…" : ""}</span> : fills.length === 0 ? (
              <span className="text-body text-ink-3">{t("This {shift} has ended.")}</span>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {fills.map((f) => (
                  <button key={f.start} type="button" className="qd-opt qd-opt--bracket" aria-pressed={f.start === bracket}
                    onClick={() => chooseBracket(f.start)}
                    data-testid="book-bracket">
                    <span className="figures">{time(f.start)}</span>
                    <span className="qd-opt__sub figures">{Number.isFinite(f.fill) ? `${f.percent}% expected` : "full"}</span>
                    <span className={`qd-opt__band ${BAND_CLASS[f.band]}`} aria-hidden />
                  </button>
                ))}
              </div>
            )}
            {chosenFill && inputs ? (
              <BracketWhy t={t} fill={chosenFill} inputs={inputs} time={time}>
                {suggestion ? (
                  <span className="flex flex-wrap items-center gap-2">
                    <strong>
                      {bracketRange(chosenFill, time)} is full. {bracketRange(suggestion, time)} is quiet. Offer it?
                    </strong>
                    <button type="button" className="qd-btn qd-btn--secondary qd-btn--sm"
                      onClick={() => { setBracket(suggestion.start); setOffered({ offered: suggestion.start, taken: true }); }}>
                      Use {bracketRange(suggestion, time)}
                    </button>
                  </span>
                ) : null}
              </BracketWhy>
            ) : null}
            {needsReason ? (
              p.canOverride ? (
                <div className="flex flex-col gap-2 rounded-md border border-warn bg-warn-bg p-3" data-testid="soft-cap">
                  <span className="text-body">{t("This {shift} is over its limit. Give a reason to book anyway.")}</span>
                  <div className="flex flex-wrap gap-1.5">
                    {SOFT_REASONS.map((r) => (
                      <button key={r} type="button" className="qd-opt" aria-pressed={reason === r} onClick={() => setReason(r)}>{r}</button>
                    ))}
                  </div>
                  <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} className="qd-input" aria-label="Reason" placeholder="Reason" />
                </div>
              ) : (
                <span className="text-body text-bad">{t("This {shift} is over its limit. Ask someone who may override limits.")}</span>
              )
            ) : null}
          </div>
        </Step>

        {step4 && shift && bracket ? (
          <Step n={5} done={false} locked={false} title="Read back">
            <ReadBack
              t={t}
              rows={[
                ["Mobile", noMobile ? "None" : mobile, true],
                [t("{Person}"), personName || "—", false],
                ["Date", day === p.today ? `Today, ${formatBusinessDate(day)}` : formatBusinessDate(day, true), false],
                [t("{Provider}"), shift.provider_name, false],
                [t("{Shift}"), `${time(shift.starts_at)}–${time(shift.ends_at)}`, true],
                [t("{Bracket}"), chosenFill ? bracketRange(chosenFill, time) : time(bracket), true],
              ]}
              consent={noMobile ? null : t(
                "Your name and mobile are kept by {org} for {booking_plural} and {visit} updates, shared across its {location_plural}. Reply STOP or ask at the {counter_type.front_desk} to stop messages.",
                { org: p.organisationName },
              )}
            />
          </Step>
        ) : null}
        {error ? <p className="text-body text-bad" role="alert">{error}</p> : null}
      </div>
      {countdown ? <CountdownConfirm
        open
        title="Book without mobile number"
        action="Continue"
        start={async () => { const r = await startNoMobileAction(); return r.ok ? r.data.seconds : null; }}
        onCancel={() => setCountdown(false)}
        onConfirm={() => { setCountdown(false); setNoMobile(true); setPerson(null); }}
      >
        {t("Without a mobile number this {person} gets no updates and cannot be found again. Ask once more for a number.")}
      </CountdownConfirm> : null}
    </Modal>
  );
}

function Step({ n, done, locked, title, children }: { n: number; done: boolean; locked: boolean; title: string; children: React.ReactNode }) {
  return (
    <section className="qd-step" data-done={done} data-locked={locked} inert={locked}>
      <span className="qd-step__n">{n}</span>
      <div className="flex min-w-0 flex-col gap-2">
        <h3 className="text-body font-semibold">{title}</h3>
        {children}
      </div>
    </section>
  );
}

function ReadBack({ rows, consent }: { t: T; rows: [string, string, boolean][]; consent: string | null }) {
  return (
    <div className="flex flex-col gap-3">
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-body">
        {rows.map(([k, v, mono]) => (
          <div key={k} className="contents">
            <dt className="text-ink-3">{k}</dt>
            <dd className={`font-medium ${mono ? "figures" : ""}`}>{v}</dd>
          </div>
        ))}
      </dl>
      {consent ? <p className="text-caption text-ink-3">{consent}</p> : null}
    </div>
  );
}

function Confirmed({ t, booked, props, phone, personName, time, onClose }: {
  t: T; booked: Booked; props: BookTokenProps; phone: string | null; personName: string; time: (iso: string) => string; onClose: () => void;
}) {
  const [other, setOther] = useState<string | null>(null);
  const template = typeof booked.template === "string" && booked.template !== "provided"
    ? booked.template : PROVIDED_TEMPLATES["messages.booking_reference_template"];
  const text = fillTemplate(template, props.labels, {
    reference: booked.reference, organisation: booked.organisation_name, location: booked.location_name,
    date: formatBusinessDate(booked.business_date), bracket: time(booked.bracket_start), provider: booked.provider_name,
  });
  const masked = phone ? `••••••${phone.slice(-4)}` : "";
  const otherValid = other !== null && /^\+[1-9][0-9]{6,14}$/.test(other.replace(/\s/g, ""));
  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={t("{Booking} confirmed")}
      footer={
        <>
          <button type="button" className="qd-btn qd-btn--ghost" onClick={onClose}>{"Don't send"}</button>
          {other === null ? (
            <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setOther(props.countryCode)}>Send to another number</button>
          ) : (
            <a className={`qd-btn qd-btn--secondary ${otherValid ? "" : "pointer-events-none opacity-50"}`} aria-disabled={!otherValid}
              href={otherValid ? waMeLink(other.replace(/\s/g, ""), text) : undefined} target="_blank" rel="noreferrer" onClick={onClose}>
              Send to this number
            </a>
          )}
          {phone ? (
            <a className="qd-btn qd-btn--primary" href={waMeLink(phone, text)} target="_blank" rel="noreferrer" onClick={onClose} data-testid="send-whatsapp">
              <MessageCircle size={16} aria-hidden /> Send on WhatsApp
            </a>
          ) : null}
        </>
      }
    >
      <div className="flex flex-col items-center gap-3 text-center">
        <span className="text-caption text-ink-3">{t("{Booking_ref}")}</span>
        <span className="figures text-ref font-bold" data-testid="booking-reference">{booked.reference}</span>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-left text-body">
          <dt className="text-ink-3">{t("{Person}")}</dt>
          <dd className="font-medium">{personName || "—"}{masked ? <span className="figures text-ink-3"> · {masked}</span> : null}</dd>
          <dt className="text-ink-3">When</dt>
          <dd className="figures font-medium">{formatBusinessDate(booked.business_date)}, {time(booked.bracket_start)}</dd>
          <dt className="text-ink-3">{t("{Provider}")}</dt>
          <dd className="font-medium">{booked.provider_name}</dd>
        </dl>
        {booked.no_mobile ? <span className="text-caption text-warn">{t("Flagged: {booking} without a mobile number.")}</span> : null}
        {other !== null ? (
          <label className="qd-field w-full text-left">
            <span className="qd-label">Other number, with country code</span>
            <input value={other} onChange={(e) => setOther(e.target.value)} className="qd-input figures" inputMode="tel" autoFocus />
          </label>
        ) : null}
      </div>
    </Modal>
  );
}
