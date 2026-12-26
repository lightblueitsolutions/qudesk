"use client";

import { MessageCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useMemo, useState } from "react";
import { bookListAction, checkListAction, markListSentAction, type ListState } from "@/lib/booking/list-actions";
import { LIST_MAX, LIST_PROBLEMS, type CheckedRow, type ListRow } from "@/lib/booking/list";
import { createT, type Labels } from "@/lib/labels/format";
import { fillTemplate, PROVIDED_TEMPLATES, waMeLink } from "@/lib/messaging/templates";
import { toCsv } from "@/lib/shifts/sheet";
import { formatDayOf, formatSpan, messageSpan, WRITTEN, type DateFormat, type TimeFormat } from "@/lib/time/clock";
import { Badge } from "@/components/ui/panel";

type Clock = { timeZone: string; timeFormat: TimeFormat; dateFormat: DateFormat };
type T = ReturnType<typeof createT>;
const TH = "h-10 px-3 text-left font-medium";
const TD = "px-3 py-2 align-top";

/** Book from a list (D-0387): choose the sheet, see every row that is wrong, answer the consent question, book the rest. */
export function BookFromList({ labels, locationId, organisationName, sample, clock }: { labels: Labels; locationId: string; organisationName: string; sample: string[][]; clock: Clock }) {
  const t = useMemo(() => createT(labels), [labels]);
  const [state, check, checking] = useActionState<ListState, FormData>(checkListAction, { step: "start" });
  // A list that was given back at the last moment stands in place of the first check until the next file.
  const [back, setBack] = useState<{ at: number; rows: ListRow[]; checked: CheckedRow[] } | null>(null);
  const shown = state.step === "checked" ? (back?.at === state.at ? { rows: back.rows, checked: back.checked, changed: true } : { ...state, changed: false }) : null;
  return (
    <div className="flex flex-col gap-5">
      <form action={check} className="flex flex-col gap-3">
        <input type="hidden" name="location_id" value={locationId} />
        <p className="text-body text-ink-2">
          {t("The first row holds the column names: {columns}. Write the start only when the {provider} has more than one {shift} that day. At most {max} rows.", { columns: sample[0]!.join(", "), max: LIST_MAX })}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <input type="file" name="file" accept=".xlsx,.csv" required className="text-table" aria-label="Sheet" />
          <button type="submit" className={`qd-btn ${shown ? "qd-btn--secondary" : "qd-btn--primary"}`} disabled={checking}>{checking ? "Checking…" : "Check the list"}</button>
          <a className="qd-btn qd-btn--ghost" download="booking-list.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent("\uFEFF" + toCsv(sample))}`}>Download an empty sheet</a>
        </div>
        <p className="text-caption text-ink-3">Nothing is saved before you confirm, and the file itself is never kept.</p>
        {state.step === "start" && state.error ? <p className="text-body text-bad" role="alert">{state.error}</p> : null}
      </form>
      {shown ? (
        <Checked key={`${state.at}-${shown.changed}`} t={t} {...shown} locationId={locationId} organisationName={organisationName} clock={clock}
          onBack={(rows, checked) => setBack({ at: state.at!, rows, checked })} />
      ) : null}
    </div>
  );
}

function Checked({ t, rows, checked, changed, locationId, organisationName, clock, onBack }: {
  t: T; rows: ListRow[]; checked: CheckedRow[]; changed: boolean; locationId: string; organisationName: string; clock: Clock; onBack: (rows: ListRow[], checked: CheckedRow[]) => void;
}) {
  const router = useRouter();
  const [cid] = useState(() => crypto.randomUUID());
  const [consent, setConsent] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const all = rows.map((r, i) => ({ r, c: checked[i]! }));
  const wrong = all.filter((x) => x.c.problems.length), good = all.filter((x) => !x.c.problems.length);
  async function book() {
    setBusy(true); setError(null);
    try {
      const sent = good.map((x) => x.r);
      const a = await bookListAction({ cid, locationId, rows: sent, consent: consent! });
      if (a.ok) { router.push(`/bookings/list?id=${a.listId}`); return; }
      if ("checked" in a) onBack(sent, a.checked); else setError(a.error);
    } catch {
      setError("The connection was lost. Press the button again: nobody is booked twice.");
    }
    setBusy(false);
  }
  const person = (r: ListRow) => <><td className={`${TD} figures`}>{r.row}</td><td className={`${TD} figures`}>{r.phone || "—"}</td><td className={TD}>{r.name || "—"}</td></>;
  return (
    <div className="flex flex-col gap-4" data-testid="list-checked">
      {changed ? <p className="qd-banner qd-banner--warn" role="alert"><span className="qd-banner__body">Something changed while you were looking, so nothing was saved. Look at the rows again.</span></p> : null}
      <p className="text-body font-semibold" role="status">
        {t(good.length === 1 ? "1 row can be booked." : "{n} rows can be booked.", { n: good.length })} {wrong.length ? (wrong.length === 1 ? "1 row has a mistake." : `${wrong.length} rows have a mistake.`) : "No mistakes."}
      </p>
      {wrong.length ? (
        <section className="flex flex-col gap-2">
          <div className="overflow-x-auto rounded-panel border border-line" tabIndex={0}>
            <table className="w-full min-w-140 border-collapse text-table" data-testid="list-wrong">
              <thead><tr className="border-b border-line bg-sunken text-caption text-ink-3"><th className={TH}>Row</th><th className={TH}>Mobile</th><th className={TH}>Name</th><th className={TH}>What is wrong</th></tr></thead>
              <tbody>{wrong.map(({ r, c }) => (
                <tr key={r.row} className="border-b border-line last:border-0">{person(r)}
                  <td className={`${TD} text-bad`}>{c.problems.map((p) => <span key={p} className="block">{t(LIST_PROBLEMS[p] ?? "This row cannot be booked.", { example: clock.dateFormat === "MM/DD/YY" ? "12/31/2026" : "31/12/2026" })}</span>)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <p className="text-caption text-ink-3">{t("These rows are left out. Correct them in your sheet and upload it again, now or after confirming the others: whoever has a place already does not get a second one.")}</p>
        </section>
      ) : null}
      {good.length ? (
        <>
          <details open>
            <summary className="cursor-pointer text-table font-semibold">Show the rows that can be booked</summary>
            <div className="mt-2 max-h-96 overflow-auto rounded-panel border border-line" tabIndex={0}>
              <table className="w-full border-collapse text-table">
                <thead><tr className="border-b border-line bg-sunken text-caption text-ink-3"><th className={TH}>Row</th><th className={TH}>Mobile</th><th className={TH}>Name</th><th className={TH}>{t("{Provider}")}</th><th className={TH}>{t("{Shift}")}</th></tr></thead>
                <tbody>{good.map(({ r, c }) => (
                  <tr key={r.row} className="border-b border-line last:border-0">{person(r)}<td className={TD}>{r.provider}</td>
                    <td className={`${TD} figures`}>{formatDayOf(c.starts_at!, clock.timeZone, clock.dateFormat)}, {formatSpan({ starts_at: c.starts_at!, ends_at: c.ends_at! }, clock.timeZone, clock.timeFormat)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </details>
          <fieldset className="flex flex-col gap-2 rounded-panel border border-line p-4">
            <legend className="px-1 text-table font-semibold">{t("Did everybody on this list agree that {org} may send them messages about their {booking}?", { org: organisationName })}</legend>
            <label className="flex items-start gap-2 text-table"><input type="radio" name="list-consent" className="mt-1" checked={consent === true} onChange={() => setConsent(true)} /><span>Yes, everybody agreed. <span className="qd-help block">Your name is kept with this answer.</span></span></label>
            <label className="flex items-start gap-2 text-table"><input type="radio" name="list-consent" className="mt-1" checked={consent === false} onChange={() => setConsent(false)} /><span>No, or I am not sure. <span className="qd-help block">They are booked, and nobody on the list gets a message.</span></span></label>
          </fieldset>
          {error ? <p className="text-body text-bad" role="alert">{error}</p> : null}
          <button type="button" className="qd-btn qd-btn--primary self-start" disabled={consent === null || busy} onClick={book} data-testid="list-book">
            {busy ? "Saving…" : t(good.length === 1 ? "Confirm 1 {booking}" : "Confirm {n} {booking_plural}", { n: good.length })}
          </button>
        </>
      ) : null}
    </div>
  );
}

export interface BookedList {
  id: string; location_id: string; consent: boolean; created_at: string; confirmed_by: string | null; organisation_name: string; location_name: string; template: unknown;
  rows: { booking_id: string; reference: string; status: string; business_date: string; starts_at: string; ends_at: string; provider_name: string; person_name: string | null; phone: string | null; wa_phone: string | null; sent_at: string | null }[];
}

/** One booked list: every {booking}, and a WhatsApp button for each {person} who agreed. A person presses each one. */
export function BookedListTable({ labels, list, clock }: { labels: Labels; list: BookedList; clock: Clock }) {
  const t = useMemo(() => createT(labels), [labels]);
  const [sent, setSent] = useState(() => new Set(list.rows.filter((r) => r.sent_at).map((r) => r.booking_id)));
  const [error, setError] = useState<string | null>(null);
  const template = typeof list.template === "string" && list.template !== "provided" ? list.template : PROVIDED_TEMPLATES["messages.booking_reference_template"];
  const mark = async (id: string, on: boolean) => {
    const set = (x: boolean) => setSent((s) => { const n = new Set(s); if (x) n.add(id); else n.delete(id); return n; });
    set(on); setError(null);
    const r = await markListSentAction(id, on).catch(() => ({ ok: false, error: "The connection was lost. Try again." }));
    if (!r.ok) { set(!on); setError(r.error ?? null); }
  };
  const can = list.rows.filter((r) => r.wa_phone);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-body" role="status">
        {can.length ? t("{n} of {all} messages opened in WhatsApp.", { n: can.filter((r) => sent.has(r.booking_id)).length, all: can.length })
          : list.consent ? t("Nobody on this list can get a message from you: they said no, or you may not see full numbers.") : t("No messages: not everybody on this list agreed.")}
      </p>
      {error ? <p className="text-body text-bad" role="alert">{error}</p> : null}
      <div className="overflow-x-auto rounded-panel border border-line" tabIndex={0}>
        <table className="w-full min-w-180 border-collapse text-table" data-testid="booked-list">
          <thead><tr className="border-b border-line bg-sunken text-caption text-ink-3">
            <th className={TH}>Reference</th><th className={TH}>{t("{Person}")}</th><th className={TH}>Mobile</th><th className={TH}>{t("{Provider}")}</th><th className={TH}>{t("{Shift}")}</th><th className={TH}><span className="sr-only">Message</span></th>
          </tr></thead>
          <tbody>
            {list.rows.map((r) => {
              const text = fillTemplate(template, labels, {
                reference: r.reference, organisation: list.organisation_name, location: list.location_name, date: formatDayOf(r.starts_at, clock.timeZone, WRITTEN),
                bracket: messageSpan(r, clock.timeZone, clock.timeFormat), provider: r.provider_name,
              });
              const done = sent.has(r.booking_id);
              return (
                <tr key={r.booking_id} className="border-b border-line last:border-0">
                  <td className={`${TD} figures`}>{r.reference}</td><td className={TD}>{r.person_name ?? "—"}</td><td className={`${TD} figures whitespace-nowrap`}>{r.phone ?? "—"}</td><td className={TD}>{r.provider_name}</td>
                  <td className={`${TD} figures`}>{formatDayOf(r.starts_at, clock.timeZone, clock.dateFormat)}, {formatSpan(r, clock.timeZone, clock.timeFormat)}</td>
                  <td className={TD}>
                    <span className="flex flex-wrap items-center gap-2">
                      {r.status !== "booked" ? <Badge>Closed</Badge> : r.wa_phone ? (
                        <a className={`qd-btn qd-btn--sm ${done ? "qd-btn--ghost" : "qd-btn--secondary"}`} href={waMeLink(r.wa_phone, text)} target="_blank" rel="noreferrer" onClick={() => void mark(r.booking_id, true)}>
                          <MessageCircle size={14} aria-hidden /> {done ? "Open again" : "Send on WhatsApp"}
                        </a>
                      ) : null}
                      {done ? <><Badge tone="ok">Opened</Badge><button type="button" className="text-caption text-ink-3 underline" onClick={() => void mark(r.booking_id, false)}>Not sent</button></> : null}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
