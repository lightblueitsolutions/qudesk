"use client";

import { WifiOff } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { offlineCheckInAction, reserveTokensAction } from "@/app/actions/offline";
import { Modal } from "@/components/ui/modal";
import { createT, type Labels } from "@/lib/labels/format";
import { deviceKey, idbGet, idbSet } from "@/lib/offline/idb";
import { makeCheckIn, outcomeOf, replayPayload, tokenHtml, type PendingCheckIn, type Reservation } from "@/lib/offline/queue";
import { printHtml } from "@/lib/print/print-frame";
import { formatTimeOf, type TimeFormat } from "@/lib/time/clock";

const QUEUE = "pending";
const REFUSED_TEXT: Record<string, string> = {
  offline_day_over: "It is from an earlier day. Check them in again.",
  reservation_used: "That number was already used. Check them in again.",
  reservation_unknown: "That number was not reserved for this device. Check them in again.",
};

/**
 * Offline check-in at the front desk (06 §5). While online it keeps 5 reserved numbers and
 * today's open shifts on the device. With the connection down it issues those numbers from a
 * short form and prints the token locally; when the connection returns it sends each
 * check-in once, oldest first, with its real arrival time.
 */
export function OfflineDesk({ labels, locationId, counterId, countryCode, timeZone, timeFormat, canNoMobile }: {
  labels: Labels; locationId: string; counterId: string; countryCode: string; timeZone: string; timeFormat: TimeFormat; canNoMobile: boolean;
}) {
  const t = useMemo(() => createT(labels), [labels]);
  const [online, setOnline] = useState(true);
  const [res, setRes] = useState<Reservation | null>(null);
  const [pending, setPending] = useState<PendingCheckIn[]>([]);
  const [refused, setRefused] = useState<{ token: number; text: string }[]>([]);
  const [form, setForm] = useState(false);
  const syncing = useRef(false);
  const resKey = `reservation:${locationId}`;

  const sync = useCallback(async () => {
    if (syncing.current || !navigator.onLine) return;
    syncing.current = true;
    try {
      const key = await deviceKey();
      let queue = (await idbGet<PendingCheckIn[]>(QUEUE)) ?? [];
      // Send what was issued offline first, oldest first, one at a time.
      for (const item of [...queue].sort((a, b) => a.occurred_at.localeCompare(b.occurred_at))) {
        let r;
        try {
          r = await offlineCheckInAction(item.cid, item.location_id, replayPayload(item, key, item.location_id === locationId ? counterId : null));
        } catch {
          setOnline(false);
          break;
        }
        const o = outcomeOf(r);
        if (o.kind === "retry") break;
        queue = queue.filter((x) => x.cid !== item.cid);
        await idbSet(QUEUE, queue);
        if (o.kind === "refused") setRefused((x) => [...x, { token: item.token_number, text: REFUSED_TEXT[o.code] ?? "It could not be sent. Check them in again." }]);
      }
      setPending(queue);
      const r = await reserveTokensAction(locationId, key);
      if (r.ok) {
        const saved: Reservation = { ...r.data, location_id: locationId, saved_at: new Date().toISOString() };
        await idbSet(resKey, saved);
        setRes(saved);
        setOnline(true);
      }
    } catch {
      setOnline(false);
    } finally {
      syncing.current = false;
    }
  }, [counterId, locationId, resKey]);

  useEffect(() => {
    if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    void (async () => {
      setRes((await idbGet<Reservation>(resKey)) ?? null);
      setPending((await idbGet<PendingCheckIn[]>(QUEUE)) ?? []);
      setOnline(navigator.onLine);
      await sync();
    })();
    const up = () => { setOnline(true); void sync(); };
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    const timer = setInterval(() => void sync(), 60_000);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); clearInterval(timer); };
  }, [resKey, sync]);

  const mine = pending.filter((p) => p.location_id === locationId);
  const left = res ? res.numbers.filter((n) => !mine.some((p) => p.token_number === n && p.business_date === res.business_date)).length : 0;
  if (online && mine.length === 0 && refused.length === 0) return null;

  return (
    <>
      {!online ? (
        <div className="qd-msg qd-msg--warning flex flex-wrap items-center gap-3" role="status">
          <WifiOff size={18} aria-hidden />
          <div className="qd-msg__body flex-1">
            {t("Offline. Check-ins are kept on this device and sent when the connection returns.")}{" "}
            <span className="figures">{mine.length}</span> waiting to send · <span className="figures">{left}</span> reserved numbers left.
          </div>
          <button type="button" className="qd-btn qd-btn--primary" disabled={!res || left === 0} onClick={() => setForm(true)}>Offline check-in</button>
        </div>
      ) : mine.length ? (
        <div className="qd-msg flex items-center gap-3" role="status"><div className="qd-msg__body">Sending {mine.length} offline check-ins…</div></div>
      ) : null}
      {refused.map((r, i) => (
        <div key={i} className="qd-msg qd-msg--danger flex items-center gap-3" role="alert">
          <div className="qd-msg__body flex-1">{t("{Token}")} <span className="figures">{r.token}</span> was not sent. {r.text}</div>
          <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => setRefused((x) => x.filter((_, j) => j !== i))}>Dismiss</button>
        </div>
      ))}
      {form && res ? (
        <OfflineForm t={t} res={res} pending={pending} countryCode={countryCode} canNoMobile={canNoMobile}
          onClose={() => setForm(false)}
          onIssued={async (item) => {
            const next = [...((await idbGet<PendingCheckIn[]>(QUEUE)) ?? []), item];
            await idbSet(QUEUE, next);
            setPending(next);
            printHtml(tokenHtml(item, res, formatTimeOf(item.occurred_at, timeZone, timeFormat), { token: t("{Token}"), provider: t("{Provider}") },
              document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce ?? ""));
            setForm(false);
          }} />
      ) : null}
    </>
  );
}

function OfflineForm({ t, res, pending, countryCode, canNoMobile, onClose, onIssued }: {
  t: ReturnType<typeof createT>; res: Reservation; pending: PendingCheckIn[]; countryCode: string; canNoMobile: boolean;
  onClose: () => void; onIssued: (p: PendingCheckIn) => Promise<void>;
}) {
  const [shiftId, setShiftId] = useState(res.shifts[0]?.shift_id ?? "");
  const [name, setName] = useState("");
  const [cc, setCc] = useState(countryCode);
  const [num, setNum] = useState("");
  const [noMobile, setNoMobile] = useState(false);
  const [headcount, setHeadcount] = useState(1);
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errors: Record<string, string> = {
    no_numbers: "No reserved numbers are left on this device.", invalid_shift: t("Choose a {provider}."),
    invalid_name: "Enter a name.", invalid_phone: "Enter the mobile with its country code.",
  };
  const submit = async () => {
    const phone = noMobile ? null : `${cc.trim()}${num.replace(/\D/g, "")}`;
    const c = makeCheckIn(res, pending, { cid: crypto.randomUUID(), shiftId, name, phone, headcount, consent, now: new Date() });
    if ("error" in c) { setError(errors[c.error] ?? c.error); return; }
    await onIssued(c);
  };
  return (
    <Modal open onClose={onClose} size="md" title="Offline check-in"
      footer={<>
        <button type="button" className="qd-btn qd-btn--secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="qd-btn qd-btn--primary" onClick={() => void submit()}>Issue and print</button>
      </>}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label className="qd-field">
          <span className="qd-label">{t("{Provider}")}</span>
          <select className="qd-select" value={shiftId} onChange={(e) => setShiftId(e.target.value)}>
            {res.shifts.map((s) => <option key={s.shift_id} value={s.shift_id}>{s.provider}{s.counter ? ` · ${s.counter}` : ""}</option>)}
          </select>
        </label>
        <label className="qd-field">
          <span className="qd-label">Name</span>
          <input className="qd-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus />
        </label>
        <div className="qd-field">
          <span className="qd-label">Mobile</span>
          <span className="flex gap-2">
            <input className="qd-input figures w-20" value={cc} onChange={(e) => setCc(e.target.value)} aria-label="Country code" disabled={noMobile} />
            <input className="qd-input figures" value={num} onChange={(e) => setNum(e.target.value)} inputMode="tel" aria-label="Number" disabled={noMobile} />
          </span>
          {canNoMobile ? (
            <label className="qd-check mt-1"><input type="checkbox" checked={noMobile} onChange={(e) => setNoMobile(e.target.checked)} />No mobile</label>
          ) : null}
        </div>
        <label className="qd-field">
          <span className="qd-label">People</span>
          <input type="number" min={1} max={50} className="qd-input figures w-24" value={headcount} onChange={(e) => setHeadcount(Number(e.target.value))} />
        </label>
        {!noMobile ? (
          <label className="qd-check">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            {t("Your name and mobile are kept by {org} for {booking_plural} and {visit} updates, shared across its {location_plural}. Reply STOP or ask at the {counter_type.front_desk} to stop messages.", { org: res.organisation })}
          </label>
        ) : null}
        {error ? <p role="alert" className="text-caption text-bad">{error}</p> : null}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
