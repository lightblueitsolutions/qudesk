"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { mergePersonsAction, registerContactAction, renamePersonAction, type RegisterContact } from "@/lib/booking/actions";
import { num, Table, Td } from "@/components/ui/panel";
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
  const head = [t("{Person}"), "Mobile", num(t("{Household} size")), num(t("{Booking_plural}")), "Last date", t("Last {provider}"), t("{Location}")];
  return (
    <>
      <Table testId="register-table" head={head} empty={rows.length ? undefined : t("No {person_plural} found.")}>
        {rows.map((r) => (
          <tr key={r.contact_id} className="cursor-pointer" onClick={() => setOpen(r.contact_id)}>
            <Td className="font-semibold">{(r.names ?? []).filter(Boolean).join(", ") || "—"}</Td>
            <Td mono>{r.phone ?? "—"}</Td>
            <Td r>{r.household}</Td>
            <Td r>{r.bookings}</Td>
            <Td mono>{r.last_date ? formatPlainDate(r.last_date, dateStyle) : "—"}</Td>
            <Td>{r.last_provider ?? "—"}</Td>
            <Td>{r.last_location ?? "—"}</Td>
          </tr>
        ))}
      </Table>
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
      {error ? <p className="qd-msg qd-msg--danger mb-3" role="alert">{error}</p> : null}
      {data ? (
        <div className="flex flex-col gap-5">
          <section className="flex flex-col gap-2">
            <h3 className="text-body font-semibold">{t("{Person_plural} under this number")}</h3>
            <ul className="flex flex-col">
              {data.persons.map((p) => (
                <li key={p.id} className="flex min-h-11 items-center gap-2 border-t border-line py-1.5">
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
              <div className="flex flex-wrap items-end gap-2 rounded-row border border-line p-3">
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
              <ul>
                {data.history.map((h) => (
                  <li key={h.reference + h.business_date} className="flex flex-wrap items-baseline gap-x-3 border-t border-line py-2">
                    <span className="figures w-28 shrink-0 text-small text-ink-3">{formatPlainDate(h.business_date, dateStyle)}</span>
                    <span className="min-w-0 flex-1">{h.person_name ?? "—"}<span className="block text-small text-ink-3">{h.location_name} · {h.provider_name}</span></span>
                    <span className="text-small text-ink-3">{h.outcome ?? "booked"}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {data.consents ? (
            <section className="flex flex-col gap-2">
              <h3 className="text-body font-semibold">Message consent</h3>
              {data.consents.length === 0 ? <p className="text-ink-3">None recorded.</p> : (
                <ul className="flex flex-col gap-1">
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
