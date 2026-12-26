"use client";

import { TOP_BAR_BUTTON } from "@/components/shell/top-bar-button";
import { LogIn, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  checkInAction, checkInSetupAction, declineSwitchAction, overrunCheckAction, type CheckInSetup, type OverrunCheck, type TokenView,
} from "@/lib/arrival/actions";
import { HeadcountField } from "@/components/booking/mobile-person";
import { Modal } from "@/components/ui/modal";
import { Badge } from "@/components/ui/panel";
import { matchesBooking, type CheckInMode } from "@/lib/derivations/check-in-search";
import { createT, type Labels } from "@/lib/labels/format";
import { formatTimeOf, type TimeFormat } from "@/lib/time/clock";
import { Attempts, LINE_LOST } from "@/lib/arrival/attempts";
import type { Prompt } from "@/lib/arrival/prompt";
import { moveBookingAction, type Booked } from "@/lib/booking/actions";
import { BookedLater } from "@/components/booking/booked-later";
import { nextShiftAnswer, OverrunDialog } from "./overrun-dialog";
import type { DeskBooking } from "./front-desk";
import { SwitchDialog } from "./switch-dialog";
import { TokenScreen } from "./token-screen";
import { UndoBar, type UndoItem } from "./undo-bar";

type T = ReturnType<typeof createT>;

export interface CheckInProps {
  labels: Labels; locationId: string; countryCode: string; timeZone: string; timeFormat: TimeFormat;
  /** The front desk this is opened from; none from the top bar. */
  counterId?: string;
  variant?: "top" | "desk";
}

type Flow =
  | { step: "switch"; booking: DeskBooking }
  | { step: "overrun"; check: OverrunCheck; shiftId: string; go: (shiftId: string, answer: string) => void; next?: (shiftId: string) => void }
  | { step: "booked"; booked: Booked; phone: string | null; name: string }
  | { step: "token"; token: TokenView }
  | null;

/**
 * Check in (03 §5.1, D-0120): one button that opens today's bookings at this location.
 * Pick one from the list or find it by mobile, name or reference (the fixed start of
 * today's reference is already filled in), set how many people came, then Check in.
 */
export function CheckIn(props: CheckInProps) {
  const { labels, variant = "top" } = props;
  const t = useMemo(() => createT(labels), [labels]);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);
  const [token, setToken] = useState<{ token: TokenView; autoPrint: boolean } | null>(null);
  const [undo, setUndo] = useState<UndoItem | null>(null);

  const issued = useCallback((tv: TokenView, autoPrint: boolean) => {
    setOpen(false);
    setToken({ token: tv, autoPrint });
    if (tv.event_id) setUndo({ label: t("{Token} {n} checked in", { n: tv.token }), eventId: tv.event_id, at: Date.now() });
    router.refresh();
  }, [router, t]);

  return (
    <>
      <button type="button" className={`qd-btn ${variant === "top" ? `qd-btn--secondary qd-btn--sm ${TOP_BAR_BUTTON}` : "qd-btn--primary"}`}
        onClick={() => { setSession((s) => s + 1); setOpen(true); }} data-testid={variant === "top" ? "check-in-open" : "desk-check-in-open"}>
        <LogIn size={16} aria-hidden />
        <span className={variant === "top" ? "sr-only tablet:not-sr-only" : undefined}>Check in</span>
      </button>
      {open ? <CheckInDialog key={session} {...props} t={t} onClose={() => setOpen(false)} onIssued={issued} /> : null}
      {token ? (
        <TokenScreen t={t} labels={labels} token={token.token} autoPrint={token.autoPrint} onDone={() => setToken(null)}
          onHeadcount={(eventId, n) => setUndo({ label: t("People with {token} {k} set to {n}", { k: token.token.token, n }), eventId, at: Date.now() })} />
      ) : null}
      <UndoBar item={undo} onDone={(undone) => { setUndo(null); if (undone) router.refresh(); }} />
    </>
  );
}

const MODES: [CheckInMode, string][] = [["mobile", "Mobile"], ["name", "Name"], ["reference", "Reference"]];

function CheckInDialog(p: CheckInProps & { t: T; onClose: () => void; onIssued: (tv: TokenView, autoPrint: boolean) => void }) {
  const { t } = p;
  const router = useRouter();
  const time = (iso: string) => formatTimeOf(iso, p.timeZone, p.timeFormat);
  const [setup, setSetup] = useState<CheckInSetup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<CheckInMode>("mobile");
  const [q, setQ] = useState("");
  const [selId, setSelId] = useState<string | null>(null);
  const [headcount, setHeadcount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [flow, setFlow] = useState<Flow>(null);
  const input = useRef<HTMLInputElement>(null);
  const [attempts] = useState(() => new Attempts());

  const load = useCallback(() => {
    void checkInSetupAction(p.locationId).then((r) => (r.ok ? setSetup(r.data) : setError(r.error)));
  }, [p.locationId]);
  useEffect(load, [load]);

  const fixed = setup?.reference_fixed ?? "";
  const list = useMemo(
    () => (setup?.booked ?? []).filter((b) => matchesBooking(b, mode, q, { fixed, countryCode: p.countryCode })),
    [setup, mode, q, fixed, p.countryCode],
  );
  const sel = list.find((b) => b.id === selId) ?? (list.length === 1 || (q.trim() && list.length > 0) ? list[0] : undefined);

  function pickMode(m: CheckInMode) { setMode(m); setQ(""); setSelId(null); input.current?.focus(); }

  async function go(b: DeskBooking, switchShiftId?: string) {
    if (busy) return;
    if (!b.provider_on_shift && !switchShiftId) { setFlow({ step: "switch", booking: b }); return; }
    setBusy(true);
    setError(null);
    const cid = attempts.id(b.id);
    /** Runs one try to its end: the buttons come back whatever happens, and a lost line is said. */
    const run = (work: () => Promise<void>) => work().catch(() => setError(LINE_LOST)).finally(() => setBusy(false));
    const issue = async (shiftId: string, prompt?: Prompt) => {
      const r = await checkInAction({
        cid, bookingId: b.id, locationId: p.locationId, counterId: p.counterId, headcount,
        switchShiftId: switchShiftId || shiftId !== b.shift_id ? shiftId : undefined,
        prompt: prompt ?? (switchShiftId ? { prompt: "provider_switch", offered: [switchShiftId], answer: "accepted" } : undefined),
      });
      if (r.ok) { attempts.done(b.id); p.onIssued(r.data, setup?.auto_print ?? true); } else setError(r.error);
    };
    const shiftId = switchShiftId ?? b.shift_id;
    const check = await overrunCheckAction(shiftId).catch(() => null);
    if (!check) { setError(LINE_LOST); setBusy(false); return; }
    if (!check.ok || !check.data.over) return run(() => issue(shiftId));
    const c = check.data;
    setFlow({
      step: "overrun", check: c, shiftId,
      go: (chosen, answer) => {
        setFlow(null);
        void run(() => issue(chosen, { prompt: "overrun", offered: (c.alternatives ?? []).map((a) => a.shift_id), answer }));
      },
      next: c.next_shift?.can_move ? (chosen) => {
        setFlow(null);
        void run(async () => {
          const r = await moveBookingAction(b.id, { shiftId: chosen, prompt: nextShiftAnswer(chosen) }, cid);
          if (!r.ok) return setError(r.error);
          attempts.done(b.id);
          setFlow({ step: "booked", booked: r.data, phone: b.phone, name: b.person_name ?? "" });
          router.refresh();
        });
      } : undefined,
    });
  }

  function onKey(e: React.KeyboardEvent) {
    if (flow) return;
    const i = sel ? list.indexOf(sel) : -1;
    if (e.key === "ArrowDown") { e.preventDefault(); const n = list[Math.min(i + 1, list.length - 1)]; if (n) setSelId(n.id); }
    else if (e.key === "ArrowUp") { e.preventDefault(); const n = list[Math.max(i - 1, 0)]; if (n) setSelId(n.id); }
    else if (e.altKey && (e.key === "ArrowRight" || e.key === "ArrowLeft")) { e.preventDefault(); setHeadcount((h) => Math.min(50, Math.max(1, h + (e.key === "ArrowRight" ? 1 : -1)))); }
    else if (e.key === "Enter" && sel && (e.target as HTMLElement).tagName !== "BUTTON") { e.preventDefault(); void go(sel); }
  }

  const adorn = mode === "mobile" ? p.countryCode : mode === "reference" ? fixed : null;
  const placeholder = mode === "mobile" ? "Mobile number" : mode === "name" ? t("{Person} name") : "Number";

  return (
    <>
    <Modal open onClose={() => { if (!flow) p.onClose(); }} size="lg" title="Check in" helper="↑ ↓ to pick · Alt + ← → people · Enter to check in"
      footer={
        <>
          <button type="button" className="qd-btn qd-btn--secondary" onClick={p.onClose}>Cancel</button>
          <button type="button" className="qd-btn qd-btn--primary qd-btn--lg" disabled={!sel || busy} onClick={() => sel && go(sel)} data-testid="check-in-confirm">
            <LogIn size={18} aria-hidden /> Check in{sel ? ` ${sel.person_name ?? sel.reference}` : ""}
          </button>
        </>
      }>
      <div className="flex flex-col gap-4" onKeyDown={onKey}>
        <div className="flex flex-col gap-2 tablet:flex-row tablet:items-center">
          <div className="qd-seg shrink-0" role="tablist" aria-label="Find by">
            {MODES.map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={mode === k} className={mode === k ? "is-active" : undefined}
                onClick={() => pickMode(k)} data-testid={`check-in-mode-${k}`}>{label === "Reference" ? t("{Booking_ref}") : label}</button>
            ))}
          </div>
          <div className="qd-mobile flex-1">
            {adorn ? <span className="qd-mobile__cc figures" data-testid="check-in-fixed">{adorn}</span>
              : <span className="qd-mobile__cc"><Search size={16} aria-hidden /></span>}
            <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setSelId(null); }} autoFocus autoComplete="off"
              inputMode={mode === "name" ? "text" : mode === "mobile" ? "tel" : "text"} placeholder={placeholder}
              className={`qd-mobile__num${mode === "name" ? "" : " figures"}`} aria-label={placeholder} data-testid="check-in-search" />
          </div>
        </div>

        {error ? <p className="qd-msg qd-msg--danger text-body" role="alert">{error}</p> : null}

        <div className="overflow-hidden rounded-md border border-line">
          <div className="max-h-[42dvh] overflow-y-auto" role="listbox" aria-label={t("{Booking_plural} today")}>
            {!setup && !error ? <p className="px-3.5 py-6 text-ink-3">Loading…</p> : null}
            {setup && list.length === 0 ? (
              <p className="px-3.5 py-6 text-ink-3" data-testid="check-in-empty">
                {setup.booked.length === 0 ? t("No {booking_plural} left to check in today.") : t("No {booking} today matches that.")}
              </p>
            ) : null}
            {list.map((b) => {
              const on = sel?.id === b.id;
              return (
                <button key={b.id} type="button" role="option" aria-selected={on} onClick={() => setSelId(b.id)} onDoubleClick={() => go(b)}
                  className={`grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 border-b border-line px-3.5 py-2.5 text-left last:border-0 tablet:grid-cols-[7.5rem_minmax(0,1fr)_9rem_minmax(0,10rem)_max-content] ${on ? "bg-brand-subtle" : "hover:bg-sunken"}`}
                  data-testid="check-in-row">
                  <span className="figures text-table text-ink-2 max-tablet:order-2">{b.reference}</span>
                  <span className="min-w-0 truncate font-semibold max-tablet:order-1">{b.person_name ?? "—"}</span>
                  <span className="figures text-table text-ink-2 max-tablet:order-3">{b.phone ?? (b.no_mobile ? "No mobile" : "—")}</span>
                  <span className="min-w-0 truncate text-table max-tablet:order-4">
                    {b.provider_name}
                    {b.provider_on_shift ? null : <> <Badge tone="warn">Not on {t("{shift}")}</Badge></>}
                    {b.source_kind === "link" ? <> <Badge tone="info">Online</Badge></> : null}
                  </span>
                  <span className="figures text-right text-table text-ink-3 max-tablet:order-5">{time(b.starts_at)}–{time(b.ends_at)}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="rounded-md border border-line bg-sunken px-3.5 py-2.5">
          <HeadcountField t={t} value={headcount} onChange={setHeadcount} />
        </div>
      </div>
    </Modal>

      {flow?.step === "switch" && setup ? (
        <SwitchDialog t={t} booking={flow.booking} providers={setup.providers.filter((x) => x.shift_id !== flow.booking.shift_id)} time={time}
          onPick={(shiftId) => { const b = flow.booking; setFlow(null); void go(b, shiftId); }}
          onLeaving={async () => {
            const r = await declineSwitchAction(crypto.randomUUID(), flow.booking.id);
            setFlow(null);
            if (!r.ok) setError(r.error); else { router.refresh(); load(); }
          }}
          onClose={() => setFlow(null)} />
      ) : null}
      {flow?.step === "overrun" ? (
        <OverrunDialog t={t} check={flow.check} shiftId={flow.shiftId} time={time} timeZone={p.timeZone} onAnswer={flow.go} onNext={flow.next} onClose={() => { setFlow(null); setBusy(false); }} />
      ) : null}
      {flow?.step === "booked" ? (
        <BookedLater {...p} t={t} booked={flow.booked} phone={flow.phone} personName={flow.name} time={time} onClose={p.onClose} />
      ) : null}
    </>
  );
}
