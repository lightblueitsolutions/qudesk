"use client";

import { TOP_BAR_BUTTON } from "@/components/shell/top-bar-button";
import { PhoneBox } from "@/components/ui/phone-input";
import { Footprints, MessageCircle, Plus } from "lucide-react";
import Link from "next/link";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ComponentType } from "react";
import {
  bookAction, bookingDayAction, bracketInputsAction, shiftDatesAction, startNoMobileAction,
  type Booked, type DayShift,
} from "@/lib/booking/actions";
import { CONSENT_LINE } from "@/lib/booking/consent-line";
import { overrunCheckAction, walkInAction, walkInSetupAction, type OverrunCheck, type TokenView, type WalkInSetup } from "@/lib/arrival/actions";
import { OverrunDialog } from "@/components/arrival/front-desk";
import { TokenScreen } from "@/components/arrival/token-screen";
import { computeBracketFill, type BracketFill, type BracketInputs } from "@/lib/derivations/bracket-fill";
import { blockBracketCandidates, blockFill } from "@/lib/derivations/shift-block";
import { createT, type Labels } from "@/lib/labels/format";
import { fillTemplate, PROVIDED_TEMPLATES, waMeLink } from "@/lib/messaging/templates";
import { formatBusinessDate, formatDayOf, formatTimeOf, WRITTEN, type TimeFormat } from "@/lib/time/clock";
import { Modal } from "@/components/ui/modal";
import { CountdownConfirm } from "./countdown-confirm";
import { BAND_CLASS } from "./bracket-why";
import { HeadcountField, MobileInput, PersonPicker, useMobilePerson } from "./mobile-person";
import type { DateBoxProps } from "@/components/ui/date-box";
import { useDateStyle } from "@/components/ui/date-style";

// Every page has this dialog in its top bar; the date box comes when somebody books. Without it the days beside it still work.
const DateBox = lazy<ComponentType<DateBoxProps>>(() => import("@/components/ui/date-box").then((x) => ({ default: x.DateBox }), () => ({ default: () => null })));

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
  /** May issue walk-in tokens (visits.walk_in): shows the Walk-in button and choice (D-0117). */
  canWalkIn?: boolean;
  /** "top": the 32 px top-bar buttons with the B shortcut; "inline": a plain primary button. */
  variant?: "top" | "inline";
}

type Mode = "walk_in" | "book";
/** Default same-day buffer (05 #34); the server applies the tenant's value and the desk retries later brackets. */
const SAME_DAY_BUFFER = 30;
const SOFT_REASONS = ["Comes regularly", "Came back as asked", "Urgent", "Manager approved"];

/** Book token (ux-spec 10.2, 03 §2) with Walk-in (03 §5.2) on top: numbered steps, all visible, then read-back. */
export function BookToken(props: BookTokenProps) {
  const { labels, variant = "top", canWalkIn = false } = props;
  const t = useMemo(() => createT(labels), [labels]);
  const [open, setOpen] = useState<Mode | null>(null);
  const [session, setSession] = useState(0);

  const openDialog = useCallback((m: Mode) => { setSession((n) => n + 1); setOpen(m); }, []);
  useEffect(() => {
    if (variant !== "top") return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key.toLowerCase() !== "b" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (document.querySelector("dialog[open]")) return;
      e.preventDefault();
      openDialog("book");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [variant, openDialog]);

  const label = t("Book {token}");
  const small = variant === "top" ? ` qd-btn--sm ${TOP_BAR_BUTTON}` : "";
  return (
    <>
      {canWalkIn ? (
        <button type="button" className={`qd-btn qd-btn--secondary${small}`} onClick={() => openDialog("walk_in")} data-testid="walk-in-token">
          <Footprints size={16} aria-hidden />
          <span className={variant === "top" ? "sr-only tablet:not-sr-only" : undefined}>{t("{Walk_in} {token}")}</span>
        </button>
      ) : null}
      <button
        type="button"
        className={`qd-btn qd-btn--primary${small}`}
        onClick={() => openDialog("book")}
        aria-keyshortcuts={variant === "top" ? "B" : undefined}
        data-testid="book-token"
        title={variant === "top" ? `${label} (B)` : undefined}
      >
        <Plus size={16} aria-hidden />
        <span className={variant === "top" ? "sr-only tablet:not-sr-only" : undefined}>{label}</span>
      </button>
      {open ? <BookTokenDialog key={session} {...props} canWalkIn={canWalkIn} initialMode={open} t={t} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

type T = ReturnType<typeof createT>;

function BookTokenDialog(p: BookTokenProps & { t: T; initialMode: Mode; onClose: () => void }) {
  const { t } = p;
  const time = (iso: string) => formatTimeOf(iso, p.timeZone, p.timeFormat);
  const dateStyle = useDateStyle();
  const [cid] = useState(() => crypto.randomUUID());
  const [mode, setMode] = useState<Mode>(p.initialMode);
  const walk = mode === "walk_in";

  // Steps 1 and 2: mobile, then the person under it (or a new name), open as soon as the number is complete.
  const m = useMobilePerson(p.locationId, p.countryCode);
  const [noMobile, setNoMobile] = useState(false);
  const [countdown, setCountdown] = useState(false);
  const [noMobileName, setNoMobileName] = useState("");

  // Step 3 (book): date and provider
  const [dates, setDates] = useState<string[]>([p.today]);
  const [day, setDay] = useState(p.today);
  const [wrongDate, setWrongDate] = useState(false);
  const [presses, setPresses] = useState(0); // a day button takes the place of whatever stands in the box
  const [shifts, setShifts] = useState<DayShift[] | null>(null);
  const [shiftId, setShiftId] = useState<string | null>(null);

  // Step 3 (walk-in): providers on shift now
  const [setup, setSetup] = useState<WalkInSetup | null>(null);
  const [walkShiftId, setWalkShiftId] = useState<string | null>(null);
  const [headcount, setHeadcount] = useState(1);

  // The chosen shift's expected fill (advisory) and the bracket the engine stores (D-0118).
  const [inputs, setInputs] = useState<BracketInputs | null>(null);
  const [reason, setReason] = useState("");

  // Confirm
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState<Booked | null>(null);
  const [token, setToken] = useState<TokenView | null>(null);
  const [overrun, setOverrun] = useState<{ check: OverrunCheck; shiftId: string } | null>(null);

  useEffect(() => {
    void shiftDatesAction(p.locationId, p.today).then((r) => { if (r.ok) setDates([p.today, ...r.data]); });
  }, [p.locationId, p.today]);

  const chooseDay = (d: string) => { if (d === day) return; setShifts(null); chooseShift(null); setDay(d); };
  useEffect(() => {
    void bookingDayAction(p.locationId, day).then((r) => (r.ok ? setShifts(r.data) : setError(r.error)));
  }, [p.locationId, day]);

  useEffect(() => {
    if (!walk || !p.canWalkIn) return;
    void walkInSetupAction(p.locationId).then((r) => (r.ok ? setSetup(r.data) : setError(r.error)));
  }, [walk, p.canWalkIn, p.locationId]);

  function chooseShift(id: string | null) { setInputs(null); setReason(""); setShiftId(id); }
  useEffect(() => {
    if (!shiftId) return;
    void bracketInputsAction(shiftId).then((r) => (r.ok ? setInputs(r.data) : setError(r.error)));
  }, [shiftId]);
  function switchMode(next: Mode) { if (next === mode) return; setMode(next); setReason(""); setError(null); }

  const fills = useMemo<BracketFill[]>(() => (inputs ? computeBracketFill(inputs) : []), [inputs]);
  const block = blockFill(fills);
  const candidates = useMemo(() => (inputs ? blockBracketCandidates(fills, {
    isToday: !!inputs.isToday, now: inputs.now ?? new Date().toISOString(), bufferMinutes: SAME_DAY_BUFFER,
  }) : []), [fills, inputs]);
  const tooLate = !!inputs && candidates.length === 0;

  const shift = shifts?.find((s) => s.shift_id === shiftId) ?? null;
  const overCap = !!shift && shift.prebook_cap !== null && shift.booked >= shift.prebook_cap;
  const walkShift = setup?.providers.find((x) => x.shift_id === walkShiftId) ?? null;
  const walkOver = !!walkShift && walkShift.walkin_cap !== null && walkShift.walkins >= walkShift.walkin_cap;
  const needsReason = walk ? walkOver && walkShift?.walkin_block === "soft" : overCap && shift?.prebook_block === "soft";
  const reasonOk = !needsReason || (p.canOverride && reason.trim().length >= 3);
  const personName = noMobile ? noMobileName.trim() : m.personName;

  const step1 = noMobile || !!m.mobile;
  const step2 = noMobile || m.personOk;
  const step3 = walk
    ? step2 && !!walkShift && !(walkOver && walkShift.walkin_block === "hard") && reasonOk
    : step2 && !!shift && !(overCap && shift.prebook_block === "hard");
  const ready = walk ? step3 : step3 && !wrongDate && !tooLate && candidates.length > 0 && reasonOk;

  const personFields = {
    personId: !noMobile && m.person?.kind === "existing" ? m.person.id : undefined,
    phone: noMobile ? undefined : m.mobile ?? undefined,
    name: noMobile ? noMobileName.trim() || undefined : m.person?.kind === "new" ? m.name.trim() || undefined : undefined,
  };

  async function confirm() {
    if (!ready) return;
    setPending(true);
    setError(null);
    if (walk && walkShift) {
      const r = await overrunCheckAction(walkShift.shift_id);
      if (r.ok && r.data.over) { setOverrun({ check: r.data, shiftId: walkShift.shift_id }); setPending(false); return; }
      await issueWalkIn(walkShift.shift_id);
    } else if (shift) {
      // The desk books the block; the earliest bracket the server accepts is stored (D-0118).
      for (const bracketStart of candidates) {
        const r = await bookAction({
          cid, locationId: p.locationId, shiftId: shift.shift_id, bracketStart, noMobile, ...personFields,
          overrideReason: needsReason ? reason.trim() : undefined, consent: !noMobile,
        });
        if (r.ok) { setDone(r.data); break; }
        if (r.code !== "same_day_too_soon") { setError(r.error); break; }
        if (bracketStart === candidates[candidates.length - 1]) setError(r.error);
      }
    }
    setPending(false);
  }

  async function issueWalkIn(chosenShift: string, prompt?: object) {
    setPending(true);
    const r = await walkInAction({
      cid, locationId: p.locationId, shiftId: chosenShift, outsideDesk: true, headcount, noMobile, consent: !noMobile, ...personFields,
      overrideReason: needsReason ? reason.trim() : undefined, prompt: prompt as never,
    });
    setPending(false);
    if (r.ok) setToken(r.data); else setError(r.error);
  }

  if (done) return <Confirmed t={t} booked={done} props={p} phone={noMobile ? null : m.mobile} personName={personName} time={time} onClose={p.onClose} />;
  if (token) return <TokenScreen t={t} labels={p.labels} token={token} autoPrint={setup?.auto_print ?? true} onDone={p.onClose} onHeadcount={() => {}} />;

  const noShifts = (
    <span className="text-body text-ink-3" data-testid="no-shifts">
      {walk ? t("No {provider} is on {shift} now.") : t("No {provider} has a {shift} on this date.")}{" "}
      <Link href="/shifts" className="text-ink underline" onClick={p.onClose}>{t("Add {shift_plural}")}</Link>
    </span>
  );

  return (
    <Modal
      open
      onClose={p.onClose}
      size="lg"
      title={walk ? t("{Walk_in} {token}") : t("Book {token}")}
      helper="Read the details back before you confirm."
      footer={
        <>
          <button type="button" className="qd-btn qd-btn--secondary" onClick={p.onClose}>Cancel</button>
          <button type="button" className="qd-btn qd-btn--primary" disabled={!ready || pending} onClick={confirm} data-testid={walk ? "issue-token" : "confirm-booking"}>
            {walk ? t("Issue {token}") : t("Confirm {booking}")}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {p.canWalkIn ? (
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Kind">
            <button type="button" className="qd-opt" aria-pressed={walk} onClick={() => switchMode("walk_in")} data-testid="mode-walk-in">
              <span className="flex items-center gap-1.5 font-semibold"><Footprints size={16} aria-hidden /> {t("{Walk_in} {token}")}</span>
              <span className="qd-opt__sub">{t("{Token} now, today's {queue}")}</span>
            </button>
            <button type="button" className="qd-opt" aria-pressed={!walk} onClick={() => switchMode("book")} data-testid="mode-book">
              <span className="flex items-center gap-1.5 font-semibold"><Plus size={16} aria-hidden /> {t("Book {token}")}</span>
              <span className="qd-opt__sub">{t("Pick a date and {shift}")}</span>
            </button>
          </div>
        ) : null}

        <Step n={1} done={step1} locked={false} title="Mobile number">
          {noMobile ? (
            <p className="text-body text-ink-2">
              {walk ? "Without a mobile number. It is flagged." : t("{Booking} without a mobile number. It is flagged.")}{" "}
              <button type="button" className="underline text-caption text-ink-3" onClick={() => setNoMobile(false)}>Use a number</button>
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              <MobileInput m={m} testId="book-mobile" />
              {p.canNoMobile ? (
                <button type="button" className="self-start text-caption text-ink-3 underline" onClick={() => setCountdown(true)}>
                  Without mobile number
                </button>
              ) : null}
            </div>
          )}
        </Step>

        <Step n={2} done={step2} locked={!step1} title={noMobile ? t("{Person}") : t("{Person} under this number")}>
          {noMobile ? (
            <label className="qd-field">
              <span className="qd-label">Name (optional)</span>
              <input value={noMobileName} onChange={(e) => setNoMobileName(e.target.value)} maxLength={80} className="qd-input" data-testid="book-name" />
            </label>
          ) : (
            <PersonPicker m={m} t={t} nameTestId="book-name" />
          )}
          {walk ? <HeadcountField t={t} value={headcount} onChange={setHeadcount} /> : null}
        </Step>

        {walk ? (
          <Step n={3} done={step3} locked={!step2} title={t("{Provider} on {shift} now")}>
            <div className="flex flex-col gap-3">
              {setup === null ? <span className="text-caption text-ink-3">Loading…</span> : setup.providers.length === 0 ? noShifts : (
                <div className="flex flex-wrap gap-1.5">
                  {setup.providers.map((x) => {
                    const hard = x.walkin_cap !== null && x.walkins >= x.walkin_cap && x.walkin_block === "hard";
                    const left = x.walkin_cap === null ? `${x.waiting} waiting` : `${Math.max(0, x.walkin_cap - x.walkins)} of ${x.walkin_cap} left · ${x.waiting} waiting`;
                    return (
                      <button key={x.shift_id} type="button" className="qd-opt" disabled={hard} aria-pressed={x.shift_id === walkShiftId}
                        onClick={() => { setWalkShiftId(x.shift_id); setReason(""); }} data-testid="walkin-provider">
                        <span>{x.provider_name}</span>
                        <span className="qd-opt__sub figures">{hard ? "Limit reached" : left}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              {needsReason ? <ReasonBox t={t} canOverride={p.canOverride} reason={reason} setReason={setReason} verb="issue" /> : null}
            </div>
          </Step>
        ) : (
          <>
            <Step n={3} done={ready} locked={!step2} title={t("Date, {provider} and {shift}")}>
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap gap-1.5">
                  {dates.map((d) => (
                    <button key={d} type="button" className="qd-opt" aria-pressed={d === day} onClick={() => { chooseDay(d); setPresses((n) => n + 1); }}>
                      <span>{d === p.today ? "Today" : formatBusinessDate(d, dateStyle)}</span>
                    </button>
                  ))}
                  <Suspense fallback={<span className="w-48" />}>
                    <DateBox key={presses} min={p.today} value={day} onValue={(d) => d && chooseDay(d)} onProblem={setWrongDate} aria-label="Pick date" />
                  </Suspense>
                </div>
                {shifts === null ? <span className="text-caption text-ink-3">Loading…</span> : shifts.length === 0 ? noShifts : (
                  <div className="flex flex-wrap gap-1.5">
                    {shifts.map((s) => {
                      const hard = s.prebook_cap !== null && s.booked >= s.prebook_cap && s.prebook_block === "hard";
                      const left = s.prebook_cap === null ? `${s.booked} booked` : `${Math.max(0, s.prebook_cap - s.booked)} of ${s.prebook_cap} left`;
                      return (
                        <button key={s.shift_id} type="button" className="qd-opt" disabled={hard} aria-pressed={s.shift_id === shiftId}
                          onClick={() => chooseShift(s.shift_id)} data-testid="book-provider">
                          <span>{s.provider_name} <span className="figures">· {time(s.starts_at)}–{time(s.ends_at)}</span></span>
                          <span className="qd-opt__sub figures">{hard ? "Limit reached" : left}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
                {shift && inputs === null ? <span className="text-caption text-ink-3">Loading…</span> : null}
                {shift && tooLate ? (
                  <span className="text-body text-ink-3" data-testid="block-too-late">
                    {t("Too late to book this {shift} today.")}{" "}
                    {p.canWalkIn ? <button type="button" className="text-ink underline" onClick={() => switchMode("walk_in")}>{t("Issue a {walk_in} {token} instead")}</button> : null}
                  </span>
                ) : shift && block ? (
                  <span className="flex items-center gap-2 text-body text-ink-2" data-testid="block-fill">
                    <span className={`inline-block h-2.5 w-6 rounded-full ${BAND_CLASS[block.band]}`} aria-hidden />
                    {Number.isFinite(block.fill) ? t("About {n}% full expected for the rest of this {shift}.", { n: block.percent }) : t("This {shift} looks full. You can still book.")}
                  </span>
                ) : null}
                {needsReason ? <ReasonBox t={t} canOverride={p.canOverride} reason={reason} setReason={setReason} verb="book" /> : null}
              </div>
            </Step>
          </>
        )}

        {ready ? (
          <Step n={4} done={false} locked={false} title="Read back">
            <ReadBack
              t={t}
              rows={walk && walkShift ? [
                ["Mobile", noMobile ? "None" : m.mobile ?? "", true],
                [t("{Person}"), personName || "—", false],
                [t("{Provider}"), walkShift.provider_name, false],
                ["When", t("Now, today's {queue}"), false],
                ["People", String(headcount), true],
              ] : shift ? [
                ["Mobile", noMobile ? "None" : m.mobile ?? "", true],
                [t("{Person}"), personName || "—", false],
                ["Date", day === p.today && formatDayOf(shift.starts_at, p.timeZone, dateStyle) === formatBusinessDate(day, dateStyle) ? `Today, ${formatBusinessDate(day, dateStyle)}` : formatDayOf(shift.starts_at, p.timeZone, dateStyle, true), false],
                [t("{Provider}"), shift.provider_name, false],
                [t("{Shift}"), `${time(shift.starts_at)}–${time(shift.ends_at)}`, true],
              ] : []}
              consent={noMobile ? null : t(CONSENT_LINE, { org: p.organisationName })}
            />
          </Step>
        ) : null}
        {error ? <p className="text-body text-bad" role="alert">{error}</p> : null}
      </div>
      {countdown ? <CountdownConfirm
        open
        title="Without mobile number"
        action="Continue"
        start={async () => { const r = await startNoMobileAction(); return r.ok ? r.data.seconds : null; }}
        onCancel={() => setCountdown(false)}
        onConfirm={() => { setCountdown(false); setNoMobile(true); }}
      >
        {t("Without a mobile number this {person} gets no updates and cannot be found again. Ask once more for a number.")}
      </CountdownConfirm> : null}
      {overrun ? (
        <OverrunDialog t={t} check={overrun.check} shiftId={overrun.shiftId} time={time} onClose={() => setOverrun(null)}
          onAnswer={(chosen, answer) => {
            const offeredIds = (overrun.check.alternatives ?? []).map((a) => a.shift_id);
            setOverrun(null);
            void issueWalkIn(chosen, { prompt: "overrun", offered: offeredIds, answer });
          }} />
      ) : null}
    </Modal>
  );
}

function ReasonBox({ t, canOverride, reason, setReason, verb }: { t: T; canOverride: boolean; reason: string; setReason: (s: string) => void; verb: "book" | "issue" }) {
  if (!canOverride) return <span className="text-body text-bad">{t("This {shift} is over its limit. Ask someone who may override limits.")}</span>;
  return (
    <div className="flex flex-col gap-2 rounded-md border border-warn bg-warn-bg p-3" data-testid="soft-cap">
      <span className="text-body">{verb === "book" ? t("This {shift} is over its limit. Give a reason to book anyway.") : t("This {shift} is over its limit. Give a reason to issue anyway.")}</span>
      <div className="flex flex-wrap gap-1.5">
        {SOFT_REASONS.map((r) => (
          <button key={r} type="button" className="qd-opt" aria-pressed={reason === r} onClick={() => setReason(r)}>{r}</button>
        ))}
      </div>
      <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} className="qd-input" aria-label="Reason" placeholder="Reason" />
    </div>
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
  const dateStyle = useDateStyle();
  const [other, setOther] = useState<string | null>(null);
  const [otherCc, setOtherCc] = useState(props.countryCode);
  const otherE164 = other === null ? "" : `${otherCc}${other.replace(/\D/g, "").replace(/^0+/, "")}`;
  const template = typeof booked.template === "string" && booked.template !== "provided"
    ? booked.template : PROVIDED_TEMPLATES["messages.booking_reference_template"];
  const text = fillTemplate(template, props.labels, {
    reference: booked.reference, organisation: booked.organisation_name, location: booked.location_name,
    date: formatDayOf(booked.bracket_start, props.timeZone, WRITTEN), bracket: time(booked.bracket_start), provider: booked.provider_name,
  });
  const masked = phone ? `••••••${phone.slice(-4)}` : "";
  const otherValid = other !== null && /^\+[1-9][0-9]{6,14}$/.test(otherE164);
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
            <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setOther("")}>Send to another number</button>
          ) : (
            <a className={`qd-btn qd-btn--secondary ${otherValid ? "" : "pointer-events-none opacity-50"}`} aria-disabled={!otherValid}
              href={otherValid ? waMeLink(otherE164, text) : undefined} target="_blank" rel="noreferrer" onClick={onClose}>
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
          <dd className="figures font-medium">{formatDayOf(booked.bracket_start, props.timeZone, dateStyle)}, from {time(booked.bracket_start)}</dd>
          <dt className="text-ink-3">{t("{Provider}")}</dt>
          <dd className="font-medium">{booked.provider_name}</dd>
        </dl>
        {booked.no_mobile ? <span className="text-caption text-warn">{t("Flagged: {booking} without a mobile number.")}</span> : null}
        {other !== null ? (
          <label className="qd-field w-full text-left">
            <span className="qd-label">Other number</span>
            <PhoneBox dial={otherCc} onDial={setOtherCc} value={other} onValue={setOther} autoFocus />
          </label>
        ) : null}
      </div>
    </Modal>
  );
}
