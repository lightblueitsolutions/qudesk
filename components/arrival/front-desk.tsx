"use client";

import { Footprints, Printer, Search } from "lucide-react";
import { firstOf } from "@/lib/format/shown";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  checkInAction, declineSwitchAction, overrunCheckAction, walkInAction, type OverrunCheck, type TokenView,
} from "@/lib/arrival/actions";
import { Attempts, LINE_LOST } from "@/lib/arrival/attempts";
import type { Prompt } from "@/lib/arrival/prompt";
import { bookAction, moveBookingAction, startNoMobileAction, type Booked } from "@/lib/booking/actions";
import { BookedLater } from "@/components/booking/booked-later";
import { ConsentTick, useConsentTick } from "@/components/booking/consent-tick";
import { CountdownConfirm } from "@/components/booking/countdown-confirm";
import { ReadBack } from "@/components/booking/read-back";
import { HeadcountField, MobileInput, PersonPicker, useMobilePerson } from "@/components/booking/mobile-person";
import { LiveStrip, VisitSheet, type DeskLists } from "@/components/onward/desk-extras";
import { Modal } from "@/components/ui/modal";
import { Badge } from "@/components/ui/panel";
import { createT, type Labels } from "@/lib/labels/format";
import { printInFrame, tokenPrintUrl } from "@/lib/print/print-frame";
import { formatTimeOf, type TimeFormat } from "@/lib/time/clock";
import { useLive } from "@/components/calling/use-live";
import { CheckIn } from "./check-in";
import { nextShiftAnswer, OverrunDialog } from "./overrun-dialog";
import { TokenScreen } from "./token-screen";
import { UndoBar, type UndoItem } from "./undo-bar";

export interface DeskBooking {
  id: string; reference: string; person_name: string | null; phone: string | null; provider_name: string; provider_id: string;
  shift_id: string; starts_at: string; ends_at: string; source_kind: "counter" | "link"; no_mobile: boolean; provider_on_shift: boolean;
}
export interface DeskVisit {
  id: string; token: string; person_name: string | null; provider_name: string | null; kind: string; status: string; outcome: string | null;
  checked_in_at: string; checked_out_at: string | null; state: string | null; last_called_at: string | null; ahead: number | null;
  source_counter_id: string | null; cap_override: boolean; booking_source: string | null; label: string | null;
}
export interface DeskProvider {
  shift_id: string; provider_name: string; counter_name: string; hall_id: string; starts_at: string; ends_at: string; on_now: boolean;
  waiting: number; median_minutes: number; prebook_cap: number | null; prebook_block: string; booked: number;
  walkin_cap: number | null; walkin_block: "hard" | "soft"; walkins: number; online_cap: number | null; online: number;
}
export interface DeskView {
  business_date: string; auto_print: boolean; booked: DeskBooking[]; visits: DeskVisit[]; providers: DeskProvider[];
  halls: { id: string; name: string | null; seats: number; occupied: number }[];
  desk: { check_ins: number; walk_ins: number; bookings: number; no_mobile: number; overrides: number } | null;
}

interface Props {
  labels: Labels; view: DeskView; locationId: string; counterId: string; countryCode: string; organisationName: string;
  timeZone: string; timeFormat: TimeFormat; canWalkIn: boolean; canCheckIn: boolean; canNoMobile: boolean; canOverride: boolean; canReprint: boolean;
  /** Phase 6 lists (front_desk_lists): all bookings, missed, last seen at each touchpoint or pipeline, tags, live strip. */
  lists: DeskLists | null; canCheckout: boolean; canTag: boolean;
}

type BaseTab = "booked" | "waiting" | "in_service" | "incomplete" | "checked_out";
type Tab = BaseTab | "all_bookings" | "missed" | `seen:${string}`;
const isBase = (k: Tab): k is BaseTab => ["booked", "waiting", "in_service", "incomplete", "checked_out"].includes(k);
type Flow =
  | { step: "switch"; booking: DeskBooking }
  | { step: "overrun"; check: OverrunCheck; shiftId: string; go: (shiftId: string, answer: string) => void; next?: (shiftId: string) => void; close: () => void }
  | { step: "booked"; booked: Booked; phone: string | null; name: string }
  | { step: "token"; token: TokenView }
  | null;

const SOFT_REASONS = ["Comes regularly", "Came back as asked", "Urgent", "Manager approved"];
const digits = (s: string) => s.replace(/\D/g, "");

/** Front desk (ux-spec 10.1): tabs of today's visitors, check-in as the big action, walk-in, the token screen. */
export function FrontDesk(p: Props) {
  const t = useMemo(() => createT(p.labels), [p.labels]);
  const router = useRouter();
  // Live updates (06 §3): a call, move or change anywhere at the location re-reads the desk at once; the safety re-read stays as the backup.
  useLive([`location:${p.locationId}:frontdesk`, ...p.view.halls.map((h) => `hall:${h.id}`)]); // words-ok: Realtime topic key, never shown
  const time = (iso: string) => formatTimeOf(iso, p.timeZone, p.timeFormat);
  const [tab, setTab] = useState<Tab>("booked");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [flow, setFlow] = useState<Flow>(null);
  const [walkIn, setWalkIn] = useState(false);
  const [undo, setUndo] = useState<UndoItem | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempts] = useState(() => new Attempts());
  const [sheet, setSheet] = useState<{ id: string; token: string } | null>(null);

  const match = (...vals: (string | null | undefined)[]) => {
    const s = q.trim().toLowerCase();
    if (!s) return true;
    return vals.some((v) => v && (v.toLowerCase().includes(s) || (digits(s).length >= 3 && digits(v).endsWith(digits(s)))));
  };
  const lists = {
    booked: p.view.booked.filter((b) => match(b.reference, b.person_name, b.phone)),
    waiting: p.view.visits.filter((v) => v.status === "open" && (v.state === "waiting" || v.state === "moved_back") && match(v.token, v.person_name)),
    in_service: p.view.visits.filter((v) => v.status === "open" && (v.state === "called" || v.state === "in_service") && match(v.token, v.person_name)),
    incomplete: p.view.visits.filter((v) => v.outcome === "incomplete" && match(v.token, v.person_name)),
    checked_out: p.view.visits.filter((v) => v.status === "closed" && match(v.token, v.person_name)),
  };
  const extra = p.lists;
  const allBookings = (extra?.all_bookings ?? []).filter((b) => match(b.reference, b.person_name));
  const missed = (extra?.missed ?? []).filter((m) => match(m.token, m.person_name));
  const seen = (extra?.last_seen ?? []).map((c) => ({ ...c, visits: c.visits.filter((v) => match(v.token, v.person_name)) }));
  const tabs: [Tab, string][] = [
    ["booked", "Booked, not checked in"], ["waiting", "Waiting"], ["in_service", "In service"], ["incomplete", "Incomplete"], ["checked_out", "Checked out"], // words-ok: queue state names (02 §7.1), not the service noun
    ...(extra ? [["all_bookings", t("All {booking_plural} today")], ["missed", t("{Missed}")]] as [Tab, string][] : []),
    ...seen.map((c) => [`seen:${c.counter_id}`, `Last seen at ${c.counter_name}`] as [Tab, string]),
  ];
  const count = (k: Tab) => isBase(k) ? lists[k].length : k === "all_bookings" ? allBookings.length : k === "missed" ? missed.length
    : seen.find((c) => `seen:${c.counter_id}` === k)?.visits.length ?? 0;
  const seenTab = !isBase(tab) && tab.startsWith("seen:") ? seen.find((c) => `seen:${c.counter_id}` === tab) : undefined;

  const issued = useCallback((token: TokenView) => {
    setFlow({ step: "token", token });
    if (token.event_id) setUndo({ label: t("{Token} {n} checked in", { n: token.token }), eventId: token.event_id, at: Date.now() });
    router.refresh();
  }, [router, t]);

  /** Runs the overrun check (03 §5.3) before the token is issued on a shift; then issues, or books the next shift. Ends when that is done or the question is closed. */
  const withOverrun = useCallback(async (shiftId: string, issue: (shiftId: string, prompt?: Prompt) => Promise<void>,
    next: { may: "can_book" | "can_move"; book: (shiftId: string, prompt: Prompt) => Promise<void> }) => {
    const r = await overrunCheckAction(shiftId);
    if (!r.ok || !r.data.over) return issue(shiftId);
    await new Promise<void>((done, lost) => {
      const then = (work?: Promise<void>) => { setFlow(null); if (work) void work.then(done, lost); else done(); };
      setFlow({
        step: "overrun", check: r.data, shiftId, close: () => then(),
        go: (chosen, answer) => then(issue(chosen, { prompt: "overrun", offered: (r.data.alternatives ?? []).map((a) => a.shift_id), answer })),
        next: r.data.next_shift?.[next.may] ? (chosen) => then(next.book(chosen, nextShiftAnswer(chosen))) : undefined,
      });
    });
  }, []);

  const booked = useCallback((b: Booked, phone: string | null, name: string) => { setFlow({ step: "booked", booked: b, phone, name }); router.refresh(); }, [router]);

  async function checkIn(b: DeskBooking, switchShiftId?: string) {
    if (!p.canCheckIn || busy) return;
    if (!b.provider_on_shift && !switchShiftId) { setFlow({ step: "switch", booking: b }); return; }
    setBusy(true);
    setMessage(null);
    const cid = attempts.id(b.id);
    const worked = () => attempts.done(b.id);
    try {
      await withOverrun(switchShiftId ?? b.shift_id, async (shiftId, prompt) => {
        const r = await checkInAction({
          cid, bookingId: b.id, locationId: p.locationId, counterId: p.counterId,
          switchShiftId: switchShiftId || shiftId !== b.shift_id ? shiftId : undefined,
          prompt: prompt ?? (switchShiftId ? { prompt: "provider_switch", offered: [switchShiftId], answer: "accepted" } : undefined),
        });
        if (r.ok) { worked(); issued(r.data); } else setMessage(r.error);
      }, {
        may: "can_move", book: async (shiftId, prompt) => {
          const r = await moveBookingAction(b.id, { shiftId, prompt }, cid);
          if (r.ok) { worked(); booked(r.data, b.phone, b.person_name ?? ""); } else setMessage(r.error);
        },
      });
    } catch { setMessage(LINE_LOST); } finally { setBusy(false); }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (document.querySelector("dialog[open]")) return;
      const inField = !!el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
      if (!inField && e.key.toLowerCase() === "w" && p.canWalkIn && !e.metaKey && !e.ctrlKey) { e.preventDefault(); setWalkIn(true); return; }
      if (tab !== "booked") return;
      if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, lists.booked.length - 1)); }
      if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
      if (e.key === "Enter" && lists.booked[sel] && (!inField || el?.getAttribute("data-desk-search") !== null)) { e.preventDefault(); void checkIn(lists.booked[sel]!); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const onNow = p.view.providers.filter((x) => x.on_now);
  const { rows: mine, more: moreMine } = firstOf(p.view.visits.filter((v) => v.source_counter_id === p.counterId), 5);
  const reprint = (id: string) => printInFrame(tokenPrintUrl(id, true));

  return (
    <div className="grid gap-4 narrow:grid-cols-[minmax(0,1fr)_360px]">
      <div className="flex min-w-0 flex-col gap-4">
        {extra ? <LiveStrip t={t} live={extra.live} /> : null}
        <section className="flex min-w-0 flex-col rounded-panel border border-line bg-surface" data-testid="front-desk">
          <div className="flex overflow-x-auto border-b border-line" role="tablist">
            {tabs.map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setSel(0); }}
                className={`flex h-12 shrink-0 items-center gap-2 border-b-2 px-3.5 text-table font-medium ${tab === k ? "border-brand text-brand-text" : "border-transparent text-ink-3 hover:text-ink"}`}>
                {label}<span className="figures rounded-full bg-sunken px-1.5 text-caption">{count(k)}</span>
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
            <span className="relative flex-1">
              <Search size={16} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-3" aria-hidden />
              <input value={q} onChange={(e) => { setQ(e.target.value); setSel(0); }} placeholder="Search reference, mobile or name"
                className="qd-input w-full pl-8" aria-label="Search" data-desk-search="" autoFocus />
            </span>
            {p.canCheckIn ? (
              <CheckIn variant="desk" labels={p.labels} locationId={p.locationId} counterId={p.counterId} countryCode={p.countryCode} timeZone={p.timeZone} timeFormat={p.timeFormat} />
            ) : null}
            {p.canWalkIn ? (
              <button type="button" className="qd-btn qd-btn--secondary" onClick={() => setWalkIn(true)} aria-keyshortcuts="W">
                <Footprints size={16} aria-hidden /> {t("{Walk_in}")}
              </button>
            ) : null}
          </div>
          {message ? <p className="border-b border-line bg-bad-bg px-3 py-2 text-body text-bad" role="alert">{message}</p> : null}
          {!isBase(tab) ? (
            <ExtraTable t={t} tab={tab} time={time} allBookings={allBookings} missed={missed} seen={seenTab?.visits ?? []}
              onOpen={(id, token) => setSheet({ id, token })} />
          ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-table">
              <thead>
                <tr className="border-b border-line bg-sunken text-left text-caption text-ink-3">
                  {(tab === "booked"
                    ? ["Reference", t("{Person}"), "Mobile", t("{Provider}"), t("{Shift}"), "Source", ""]
                    : tab === "waiting" ? [t("{Token}"), t("{Person}"), t("{Provider}"), "Checked in", "Ahead", "Labels", ""]
                    : tab === "in_service" ? [t("{Token}"), t("{Person}"), t("{Provider}"), "Called", ""]
                    : [t("{Token}"), t("{Person}"), t("{Provider}"), "Checked in", "Left at", ""]).map((h, i) => (
                    <th key={i} className="h-10 px-3.5 font-medium">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tab === "booked" ? lists.booked.map((b, i) => (
                  <tr key={b.id} className={`h-12 border-b border-line last:border-0 ${i === sel ? "bg-brand-subtle" : ""}`} onClick={() => setSel(i)}>
                    <td className="px-3.5 figures">{b.reference}</td>
                    <td className="px-3.5 font-semibold">{b.person_name ?? "—"}</td>
                    <td className="px-3.5 figures">{b.phone ?? (b.no_mobile ? "None" : "—")}</td>
                    <td className="px-3.5">{b.provider_name}{b.provider_on_shift ? null : <> <Badge tone="warn">Not on {t("{shift}")}</Badge></>}</td>
                    <td className="px-3.5 figures">{time(b.starts_at)}–{time(b.ends_at)}</td>
                    <td className="px-3.5">{b.source_kind === "link" ? <Badge tone="info">Online</Badge> : "Desk"}</td>
                    <td className="px-3.5 text-right">
                      {p.canCheckIn ? (
                        <button type="button" className="qd-btn qd-btn--primary" disabled={busy} onClick={() => checkIn(b)} data-testid="check-in">Check in</button>
                      ) : null}
                    </td>
                  </tr>
                )) : (lists[tab] as DeskVisit[]).map((v) => (
                  <tr key={v.id} className="h-12 border-b border-line last:border-0">
                    <td className="px-3.5 figures font-semibold">
                      <button type="button" className="underline-offset-2 hover:underline" onClick={() => setSheet({ id: v.id, token: v.token })}>{v.token}</button>
                    </td>
                    <td className="px-3.5">{v.person_name ?? "—"}</td>
                    <td className="px-3.5">{v.provider_name ?? "—"}</td>
                    {tab === "waiting" ? (
                      <>
                        <td className="px-3.5 figures">{time(v.checked_in_at)}</td>
                        <td className="px-3.5 figures">{v.ahead ?? "—"}</td>
                        <td className="px-3.5">{v.label ? <Badge tone="info">{v.label}</Badge> : null}</td>
                      </>
                    ) : tab === "in_service" ? (
                      <td className="px-3.5 figures">{v.last_called_at ? time(v.last_called_at) : "—"}</td>
                    ) : (
                      <>
                        <td className="px-3.5 figures">{time(v.checked_in_at)}</td>
                        <td className="px-3.5 figures">{v.checked_out_at ? time(v.checked_out_at) : "—"}</td>
                      </>
                    )}
                    <td className="px-3.5 text-right">
                      {p.canReprint && v.status === "open" ? (
                        <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => reprint(v.id)}><Printer size={14} aria-hidden /> Reprint</button>
                      ) : null}
                    </td>
                  </tr>
                ))}
                {lists[tab].length === 0 ? (
                  <tr><td colSpan={7} className="px-3.5 py-6 text-ink-3">Nothing here.</td></tr>
                ) : null}
              </tbody>
            </table>
          </div>
          )}
          <p className="flex justify-between gap-4 px-3.5 py-2 text-caption text-ink-3">
            <span>Enter checks in the selected row. Read the details back before you confirm.</span>
            <span className="figures">{count(tab)} shown</span>
          </p>
        </section>

        <section className="flex min-w-0 flex-col rounded-panel border border-line bg-surface">
          <h2 className="flex h-13 items-center border-b border-line px-4 text-h3 font-semibold">Checked in at this desk{moreMine ? <span className="ml-2 text-caption font-normal text-ink-3">last 5</span> : null}</h2>
          <table className="w-full border-collapse text-table">
            <tbody>
              {mine.length === 0 ? <tr><td className="px-3.5 py-4 text-ink-3">None yet today.</td></tr> : mine.map((v) => (
                <tr key={v.id} className="h-11 border-b border-line last:border-0">
                  <td className="px-3.5 figures font-semibold">{v.token}</td>
                  <td className="px-3.5">{v.person_name ?? "—"}</td>
                  <td className="px-3.5">{v.provider_name ?? "—"}</td>
                  <td className="px-3.5 figures">{time(v.checked_in_at)}</td>
                  <td className="px-3.5 figures">{v.ahead ?? "—"}</td>
                  <td className="px-3.5">
                    <span className="flex flex-wrap gap-1">
                      <Badge>{v.kind === "walk_in" ? t("{Walk_in}") : v.booking_source === "link" ? "Online" : "Booked"}</Badge>
                      {v.cap_override ? <Badge tone="warn">Override</Badge> : null}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <aside className="flex flex-col gap-4">
        <section className="rounded-panel border border-line bg-surface">
          <div className="flex h-13 flex-col justify-center border-b border-line px-4">
            <h2 className="text-h3 font-semibold">{t("{Provider_plural} now")}</h2>
            <span className="text-caption text-ink-3">places left today</span>
          </div>
          <table className="w-full border-collapse text-table">
            <thead>
              <tr className="border-b border-line bg-sunken text-left text-caption text-ink-3">
                <th className="h-9 px-3 font-medium">{t("{Provider}")}</th><th className="px-2 font-medium">Waiting</th>
                <th className="px-2 font-medium">Pre-book</th><th className="px-2 font-medium">{t("{Walk_in}")}</th>
              </tr>
            </thead>
            <tbody>
              {p.view.providers.map((x) => (
                <tr key={x.shift_id} className="h-11 border-b border-line last:border-0">
                  <td className="px-3"><span className="block font-semibold">{x.provider_name}</span><span className="block text-caption text-ink-3">{x.counter_name}</span></td>
                  <td className="px-2 figures">{x.waiting}</td>
                  <td className="px-2 figures">{x.booked}/{x.prebook_cap ?? "–"}</td>
                  <td className="px-2 figures">
                    {x.walkins}/{x.walkin_cap ?? "–"}
                    {x.walkin_cap !== null && x.walkins >= x.walkin_cap && x.walkin_block === "hard" ? <> <Badge tone="bad">Hard</Badge></> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {p.view.halls.map((h) => {
            const pct = h.seats ? Math.round((h.occupied / h.seats) * 100) : 0;
            const band = pct >= 100 ? "bg-fill-black" : pct >= 70 ? "bg-fill-red" : pct >= 40 ? "bg-fill-amber" : pct >= 10 ? "bg-fill-blue" : "bg-fill-green";
            return (
              <div key={h.id} className="flex flex-col gap-1 border-t border-line px-4 py-3">
                <span className="text-caption text-ink-3">{h.name ?? t("{Hall}")} <span className="figures">{h.occupied} of {h.seats} seats · {pct}%</span></span>
                <span className="h-2.5 overflow-hidden rounded-xs border border-line bg-sunken"><span className={`block h-full ${band}`} style={{ width: `${Math.min(100, pct)}%` }} /></span>
              </div>
            );
          })}
        </section>
        {p.view.desk ? (
          <section className="rounded-panel border border-line bg-surface">
            <h2 className="flex h-13 items-center border-b border-line px-4 text-h3 font-semibold">This desk today</h2>
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 p-4 text-body">
              <dt className="text-ink-3">Check-ins</dt><dd className="figures">{p.view.desk.check_ins}</dd>
              <dt className="text-ink-3">{t("{Walk_in_plural} issued")}</dt><dd className="figures">{p.view.desk.walk_ins}</dd>
              <dt className="text-ink-3">{t("{Booking_plural} made")}</dt><dd className="figures">{p.view.desk.bookings}</dd>
              <dt className="text-ink-3">Without mobile</dt><dd className={`figures ${p.view.desk.no_mobile > 0 ? "text-bad" : ""}`}>{p.view.desk.no_mobile}</dd>
              <dt className="text-ink-3">Cap overrides</dt><dd className="figures">{p.view.desk.overrides}</dd>
            </dl>
          </section>
        ) : null}
      </aside>

      {flow?.step === "switch" ? (
        <SwitchDialog t={t} booking={flow.booking} providers={onNow.filter((x) => x.shift_id !== flow.booking.shift_id)} time={time}
          onPick={(shiftId) => { const b = flow.booking; setFlow(null); void checkIn(b, shiftId); }}
          onLeaving={async () => {
            const r = await declineSwitchAction(crypto.randomUUID(), flow.booking.id);
            setFlow(null);
            if (!r.ok) setMessage(r.error); else router.refresh();
          }}
          onClose={() => setFlow(null)} />
      ) : null}
      {flow?.step === "overrun" ? <OverrunDialog t={t} check={flow.check} shiftId={flow.shiftId} time={time} timeZone={p.timeZone} onAnswer={flow.go} onNext={flow.next} onClose={flow.close} /> : null}
      {flow?.step === "booked" ? <BookedLater {...p} t={t} booked={flow.booked} phone={flow.phone} personName={flow.name} time={time} onClose={() => setFlow(null)} /> : null}
      {flow?.step === "token" ? (
        <TokenScreen t={t} labels={p.labels} token={flow.token} autoPrint={p.view.auto_print} onDone={() => setFlow(null)}
          onHeadcount={(eventId, n) => setUndo({ label: t("People with {token} {k} set to {n}", { k: flow.token.token, n }), eventId, at: Date.now() })} />
      ) : null}
      {walkIn ? (
        <WalkInDialog {...p} t={t} providers={onNow} time={time} onClose={() => setWalkIn(false)}
          issue={async (input) => {
            let out: string | null = null;
            await withOverrun(input.shiftId, async (shiftId, prompt) => {
              const r = await walkInAction({ ...input, counterId: p.counterId, shiftId, prompt });
              if (r.ok) { setWalkIn(false); issued(r.data); } else out = r.error;
            }, {
              may: "can_book", book: async (shiftId, prompt) => {
                const { cid, locationId, personId, phone, name, noMobile, consentAgreed } = input;
                const r = await bookAction({ cid, locationId, personId, phone, name, noMobile, consentAgreed, shiftId, prompt });
                if (r.ok) { setWalkIn(false); booked(r.data, phone ?? null, input.personName); } else out = r.error;
              },
            });
            return out;
          }} />
      ) : null}
      {sheet ? (
        <VisitSheet t={t} labels={p.labels} visitId={sheet.id} token={sheet.token} counterId={p.counterId} tags={extra?.tags ?? []}
          canCheckout={p.canCheckout} canTag={p.canTag} time={time} onClose={() => setSheet(null)}
          onDone={(label, eventId) => { if (eventId) setUndo({ label, eventId, at: Date.now() }); router.refresh(); }} />
      ) : null}
      <UndoBar item={undo} onDone={(undone, error) => { setUndo(null); if (error) setMessage(error); if (undone) router.refresh(); }} />
    </div>
  );
}

export function SwitchDialog({ t, booking, providers, time, onPick, onLeaving, onClose }: {
  t: ReturnType<typeof createT>; booking: DeskBooking; providers: DeskProvider[]; time: (iso: string) => string;
  onPick: (shiftId: string) => void; onLeaving: () => void; onClose: () => void;
}) {
  return (
    <Modal open onClose={onClose} size="md" title="Check in"
      footer={<button type="button" className="qd-btn qd-btn--secondary" onClick={onLeaving}>{t("{Person} is leaving")}</button>}>
      <div className="flex flex-col gap-3">
        <div className="qd-msg qd-msg--warning"><div className="qd-msg__body">{t("{name} is not on {shift} now.", { name: booking.provider_name })}</div></div>
        <div className="flex flex-wrap gap-1.5">
          {providers.length === 0 ? <span className="text-ink-3">{t("No other {provider} is on {shift} now.")}</span> : providers.map((x) => (
            <button key={x.shift_id} type="button" className="qd-opt" onClick={() => onPick(x.shift_id)}>
              <span>{x.provider_name}</span>
              <span className="qd-opt__sub figures">{x.waiting} waiting · until {time(x.ends_at)}</span>
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}

function WalkInDialog(p: Props & {
  t: ReturnType<typeof createT>; providers: DeskProvider[]; time: (iso: string) => string; onClose: () => void;
  issue: (input: { cid: string; locationId: string; shiftId: string; personId?: string; phone?: string; name?: string; personName: string; noMobile: boolean; overrideReason?: string; consentAgreed: boolean; headcount: number }) => Promise<string | null>;
}) {
  const { t } = p;
  const [cid] = useState(() => crypto.randomUUID());
  const m = useMobilePerson(p.locationId, p.countryCode);
  const [noMobile, setNoMobile] = useState(false);
  const consent = useConsentTick(noMobile ? null : m.mobile);
  const [countdown, setCountdown] = useState(false);
  const [name, setName] = useState("");
  const [shiftId, setShiftId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [headcount, setHeadcount] = useState(1);

  const shift = p.providers.find((x) => x.shift_id === shiftId);
  const over = !!shift && shift.walkin_cap !== null && shift.walkins >= shift.walkin_cap;
  const needsReason = over && shift?.walkin_block === "soft";
  const personOk = noMobile || m.personOk;
  const ready = personOk && !!shift && !(over && shift.walkin_block === "hard") && (!needsReason || (p.canOverride && reason.trim().length >= 3));

  async function issue() {
    if (!ready || !shift) return;
    setPending(true);
    setError(null);
    let err: string | null;
    try { err = await p.issue({
      cid, locationId: p.locationId, shiftId: shift.shift_id, noMobile, consentAgreed: consent.agreed, headcount, personName: noMobile ? name.trim() : m.personName,
      personId: !noMobile && m.person?.kind === "existing" ? m.person.id : undefined,
      phone: noMobile ? undefined : m.mobile ?? undefined,
      name: noMobile ? name.trim() || undefined : m.person?.kind === "new" ? m.name.trim() || undefined : undefined,
      overrideReason: needsReason ? reason.trim() : undefined,
    }); } catch { err = LINE_LOST; }
    setPending(false);
    if (err) setError(err);
  }

  return (
    <Modal open onClose={p.onClose} size="lg" title={t("{Walk_in}")} helper="Read the details back before you confirm."
      pinned={ready || error ? (
        <>
          {ready && shift ? (
            <>
              <ReadBack rows={[
                ["Mobile", noMobile ? "None" : m.mobile ?? "", true],
                [t("{Person}"), (noMobile ? name.trim() : m.personName) || "—", false],
                [t("{Provider}"), shift.provider_name, false],
                ["People", String(headcount), true],
              ]} />
              <ConsentTick t={t} organisationName={p.organisationName} consent={consent} />
            </>
          ) : null}
          {error ? <p className="text-body text-bad" role="alert">{error}</p> : null}
        </>
      ) : null}
      footer={
        <>
          <button type="button" className="qd-btn qd-btn--secondary" onClick={p.onClose}>Cancel</button>
          <button type="button" className="qd-btn qd-btn--primary" disabled={!ready || pending} onClick={issue} data-testid="issue-token">{t("Issue {token}")}</button>
        </>
      }>
      <div className="flex flex-col gap-5">
        <section className="flex flex-col gap-2">
          <h3 className="text-body font-semibold">Mobile number</h3>
          {noMobile ? (
            <p className="text-body text-ink-2">Without a mobile number. <button type="button" className="text-caption text-ink-3 underline" onClick={() => setNoMobile(false)}>Use a number</button></p>
          ) : (
            <>
              <MobileInput m={m} testId="walkin-mobile" />
              {p.canNoMobile ? <button type="button" className="self-start text-caption text-ink-3 underline" onClick={() => setCountdown(true)}>Without mobile number</button> : null}
            </>
          )}
        </section>
        <section className="flex flex-col gap-2">
          <h3 className="text-body font-semibold">{t("{Person}")}</h3>
          {noMobile ? (
            <label className="qd-field"><span className="qd-label">Name (optional)</span>
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className="qd-input" data-testid="walkin-name" />
            </label>
          ) : <PersonPicker m={m} t={t} nameTestId="walkin-name" />}
          <HeadcountField t={t} value={headcount} onChange={setHeadcount} />
        </section>
        <section className="flex flex-col gap-2">
          <h3 className="text-body font-semibold">{t("{Provider}")}</h3>
          <div className="flex flex-wrap gap-1.5">
            {p.providers.length === 0 ? <span className="text-ink-3">{t("No {provider} is on {shift} now.")}</span> : p.providers.map((x) => {
              const hard = x.walkin_cap !== null && x.walkins >= x.walkin_cap && x.walkin_block === "hard";
              const left = x.walkin_cap === null ? `${x.waiting} waiting` : `${Math.max(0, x.walkin_cap - x.walkins)} of ${x.walkin_cap} left · ${x.waiting} waiting`;
              return (
                <button key={x.shift_id} type="button" className="qd-opt" disabled={hard} aria-pressed={x.shift_id === shiftId} onClick={() => { setShiftId(x.shift_id); setReason(""); }} data-testid="walkin-provider">
                  <span>{x.provider_name}</span>
                  <span className="qd-opt__sub figures">{hard ? "Limit reached" : left}</span>
                </button>
              );
            })}
          </div>
          {needsReason ? (
            p.canOverride ? (
              <div className="flex flex-col gap-2 rounded-md border border-warn bg-warn-bg p-3">
                <span className="text-body">{t("This {shift} is over its limit. Give a reason to issue anyway.")}</span>
                <div className="flex flex-wrap gap-1.5">
                  {SOFT_REASONS.map((r) => <button key={r} type="button" className="qd-opt" aria-pressed={reason === r} onClick={() => setReason(r)}>{r}</button>)}
                </div>
                <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} className="qd-input" aria-label="Reason" placeholder="Reason" />
              </div>
            ) : <p className="text-body text-bad">{t("This {shift} is over its limit. Ask someone who may override limits.")}</p>
          ) : null}
        </section>
      </div>
      {countdown ? (
        <CountdownConfirm open title="Without mobile number" action="Continue"
          start={async () => { const r = await startNoMobileAction(); return r.ok ? r.data.seconds : null; }}
          onCancel={() => setCountdown(false)} onConfirm={() => { setCountdown(false); setNoMobile(true); }}>
          {t("Without a mobile number this {person} gets no updates and cannot be found again. Ask once more for a number.")}
        </CountdownConfirm>
      ) : null}
    </Modal>
  );
}

/** The phase 6 tabs: all bookings today, missed tokens, and last seen at a touchpoint or pipeline counter. */
function ExtraTable({ t, tab, time, allBookings, missed, seen, onOpen }: {
  t: ReturnType<typeof createT>; tab: Tab; time: (iso: string) => string;
  allBookings: DeskLists["all_bookings"]; missed: DeskLists["missed"]; seen: DeskLists["last_seen"][number]["visits"];
  onOpen: (visitId: string, token: string) => void;
}) {
  const head = tab === "all_bookings" ? ["Reference", t("{Person}"), t("{Provider}"), t("{Shift}"), "Status"]
    : tab === "missed" ? [t("{Token}"), t("{Person}"), t("{Provider}"), "Moved back"]
    : [t("{Token}"), t("{Person}"), "Seen at"];
  const n = tab === "all_bookings" ? allBookings.length : tab === "missed" ? missed.length : seen.length;
  const tok = (id: string, token: string) => (
    <button type="button" className="underline-offset-2 hover:underline" onClick={() => onOpen(id, token)}>{token}</button>
  );
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-table">
        <thead>
          <tr className="border-b border-line bg-sunken text-left text-caption text-ink-3">
            {head.map((h, i) => <th key={i} className="h-10 px-3.5 font-medium">{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {tab === "all_bookings" ? allBookings.map((b) => (
            <tr key={b.id} className="h-12 border-b border-line last:border-0">
              <td className="px-3.5 figures">{b.reference}</td>
              <td className="px-3.5">{b.person_name ?? "—"}</td>
              <td className="px-3.5">{b.provider_name ?? "—"}</td>
              <td className="px-3.5 figures">{time(b.starts_at)}–{time(b.ends_at)}</td>
              <td className="px-3.5"><Badge tone={b.status === "booked" ? "info" : b.status === "cancelled" || b.status === "no_show" ? "warn" : "ok"}>{(b.outcome ?? b.status).replace(/_/g, " ")}</Badge></td>
            </tr>
          )) : tab === "missed" ? missed.map((m) => (
            <tr key={m.queue_entry_id} className="h-12 border-b border-line last:border-0">
              <td className="px-3.5 figures font-semibold">{tok(m.visit_id, m.token)}</td>
              <td className="px-3.5">{m.person_name ?? "—"}</td>
              <td className="px-3.5">{m.provider_name ?? "—"}</td>
              <td className="px-3.5 figures">{m.cycles}</td>
            </tr>
          )) : seen.map((v) => (
            <tr key={v.visit_id} className="h-12 border-b border-line last:border-0">
              <td className="px-3.5 figures font-semibold">{tok(v.visit_id, v.token)}</td>
              <td className="px-3.5">{v.person_name ?? "—"}</td>
              <td className="px-3.5 figures">{time(v.at)}</td>
            </tr>
          ))}
          {n === 0 ? <tr><td colSpan={5} className="px-3.5 py-6 text-ink-3">Nothing here.</td></tr> : null}
        </tbody>
      </table>
    </div>
  );
}
