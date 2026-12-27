"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { mergePersonsAction, registerContactAction, renamePersonAction, type RegisterContact } from "@/lib/booking/actions";
import { SideSheet } from "@/components/ui/side-sheet";
import { createT, type Labels } from "@/lib/labels/format";
import type { RegisterRow } from "@/lib/booking/data";
import { formatDateOf, formatPlainDate } from "@/lib/time/clock";
import { useDateStyle } from "@/components/ui/date-style";

const SOURCE: Record<string, string> = { desk: "at the desk", link: "online", request: "data request" };

/** Register table and contact side sheet (ux-spec 10.13). */
export function RegisterTable({ labels, rows, canManage, query, timeZone }: { timeZone: string; labels: Labels; rows: RegisterRow[]; canManage: boolean; query: string }) {
  const t = useMemo(() => createT(labels), [labels]);
  const dateStyle = useDateStyle();
  const [open, setOpen] = useState<string | null>(null);
  const head = [t("{Person}"), "Mobile", t("{Household} size"), t("{Booking_plural}"), "Last date", t("Last {provider}"), t("{Location}")];
  return (
    <>
      <div className="overflow-x-auto" tabIndex={0}>
        <table className="w-full border-collapse text-table" data-testid="register-table">
          <thead>
            <tr className="border-b border-line bg-sunken text-left text-caption text-ink-3">
              {head.map((h) => <th key={h} className="h-10 px-3.5 font-medium">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={head.length} className="px-3.5 py-6 text-ink-3">{t("No {person_plural} found.")}</td></tr>
            ) : rows.map((r) => (
              <tr key={r.contact_id} className="h-11.5 cursor-pointer border-b border-line last:border-0 hover:bg-sunken" onClick={() => setOpen(r.contact_id)}>
                <td className="px-3.5 font-semibold">{(r.names ?? []).filter(Boolean).join(", ") || "—"}</td>
                <td className="px-3.5 figures">{r.phone ?? "—"}</td>
                <td className="px-3.5 figures text-right">{r.household}</td>
                <td className="px-3.5 figures text-right">{r.bookings}</td>
                <td className="px-3.5 figures">{r.last_date ? formatPlainDate(r.last_date, dateStyle) : "—"}</td>
                <td className="px-3.5">{r.last_provider ?? "—"}</td>
                <td className="px-3.5">{r.last_location ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open ? <ContactSheet timeZone={timeZone} t={t} contactId={open} typed={query} canManage={canManage} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function ContactSheet({ t, contactId, typed, canManage: mayManage, onClose, timeZone }: { timeZone: string; t: ReturnType<typeof createT>; contactId: string; typed: string; canManage: boolean; onClose: () => void }) {
  const router = useRouter();
  const dateStyle = useDateStyle();
  const [data, setData] = useState<RegisterContact | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [merge, setMerge] = useState<{ keep: string; drop: string }>({ keep: "", drop: "" });
  const [tick, setTick] = useState(0);
  const canManage = mayManage && !!data?.can_change;
  useEffect(() => {
    let alive = true;
    void registerContactAction(contactId, typed).then((r) => { if (!alive) return; if (r.ok) setData(r.data); else setError(r.error); });
    return () => { alive = false; };
  }, [contactId, typed, tick]);
  const reload = () => { setTick((n) => n + 1); router.refresh(); };

  return (
    <SideSheet open onClose={onClose} title={data?.phone ?? "…"}>
      {error ? <p className="text-body text-bad" role="alert">{error}</p> : null}
      {data ? (
        <div className="flex flex-col gap-5">
          <section className="flex flex-col gap-2">
            <h3 className="text-body font-semibold">{t("{Person_plural} under this number")}</h3>
            <ul className="flex flex-col gap-1">
              {data.persons.map((p) => (
                <li key={p.id} className="flex items-center gap-2">
                  {editing?.id === p.id ? (
                    <>
                      <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} maxLength={80} className="qd-input flex-1" autoFocus />
                      <button type="button" className="qd-btn qd-btn--primary qd-btn--sm" onClick={async () => {
                        const r = await renamePersonAction(p.id, editing.name);
                        if (r.ok) { setEditing(null); reload(); } else setError(r.error);
                      }}>Save</button>
                      <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => setEditing(null)}>Cancel</button>
                    </>
                  ) : (
                    <>
                      <span className="flex-1">{p.name ?? "—"}</span>
                      {canManage ? <button type="button" className="qd-btn qd-btn--ghost qd-btn--sm" onClick={() => setEditing({ id: p.id, name: p.name ?? "" })}>Edit name</button> : null}
                    </>
                  )}
                </li>
              ))}
            </ul>
            {canManage && data.persons.length > 1 ? (
              <div className="flex flex-wrap items-end gap-2 rounded-sm border border-line p-3">
                <label className="qd-field"><span className="qd-label">Keep</span>
                  <select className="qd-select" value={merge.keep} onChange={(e) => setMerge({ ...merge, keep: e.target.value })}>
                    <option value="">Choose</option>
                    {data.persons.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>
                <label className="qd-field"><span className="qd-label">Merge into it</span>
                  <select className="qd-select" value={merge.drop} onChange={(e) => setMerge({ ...merge, drop: e.target.value })}>
                    <option value="">Choose</option>
                    {data.persons.filter((p) => p.id !== merge.keep).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>
                <button type="button" className="qd-btn qd-btn--secondary" disabled={!merge.keep || !merge.drop} onClick={async () => {
                  const r = await mergePersonsAction(merge.keep, merge.drop);
                  if (r.ok) { setMerge({ keep: "", drop: "" }); reload(); } else setError(r.error);
                }}>Merge</button>
              </div>
            ) : null}
          </section>
          <section className="flex flex-col gap-2">
            <h3 className="text-body font-semibold">History</h3>
            {data.history.length === 0 ? <p className="text-ink-3">—</p> : (
              <table className="w-full border-collapse text-table">
                <tbody>
                  {data.history.map((h) => (
                    <tr key={h.reference + h.business_date} className="h-10 border-b border-line last:border-0">
                      <td className="pr-3 figures">{formatPlainDate(h.business_date, dateStyle)}</td>
                      <td className="pr-3">{h.person_name ?? "—"}</td>
                      <td className="pr-3">{h.location_name}</td>
                      <td className="pr-3">{h.provider_name}</td>
                      <td className="text-ink-3">{h.outcome ?? "booked"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          {data.consents ? (
            <section className="flex flex-col gap-2">
              <h3 className="text-body font-semibold">Message consent</h3>
              {data.consents.length === 0 ? <p className="text-ink-3">None recorded.</p> : (
                <ul className="text-body">
                  {data.consents.map((c) => (
                    <li key={c.created_at} className="figures">{formatDateOf(c.created_at, { timeZone, dateFormat: dateStyle })} · {!c.given ? (c.source === "reply" ? "replied STOP, so no automatic messages" : "withdrawn") : c.confirmed ? "given" : "not confirmed, so no automatic messages"} {SOURCE[c.source] ? ` · ${SOURCE[c.source]}` : ""}{c.by ? ` · ${c.by}` : ""}</li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}
        </div>
      ) : null}
    </SideSheet>
  );
}
