/** Writes days of visits straight into the records and the event log, with fixed times, for the report tests. */
import { randomUUID } from "node:crypto";
import { db } from "./helpers";
import { call, one, rows, type OpenBranch } from "./open-branch";

export type Row = Record<string, unknown>;
export type Report = { rows: Row[]; from: string; to: string; updating?: number } & Row;

let n = 0;

/** `day`: the business day the visits belong to. Times are the branch's own clock, "09:05"; "24:30" is after midnight. */
export function reportDay(b: OpenBranch, day: string, o: { zone?: string } = {}) {
  const { entityId, locationId } = b.org;
  const zone = o.zone ?? b.zone;
  const at = async (hhmm: string) => {
    const [h, m] = hhmm.split(":").map(Number);
    return (await one<{ t: Date }>(`select (($1::date + make_interval(hours => $2, mins => $3)) at time zone $4) t`, [day, h, m, zone])).t.toISOString();
  };
  const insert = async (table: string, r: Row) => {
    const keys = Object.keys(r);
    const v = keys.map((k) => (r[k] !== null && typeof r[k] === "object" ? JSON.stringify(r[k]) : r[k]));
    return (await (await db()).query(`insert into public.${table} (entity_id, location_id, ${keys.join(", ")}) values ($1, $2, ${keys.map((_, i) => `$${i + 3}`).join(", ")}) returning id`,
      [entityId, locationId, ...v])).rows[0].id as string;
  };
  const shift = async (counter: string, provider: string, from: string, to: string, extra: Row = {}) => {
    const c = await one<{ queue_id: string; hall_id: string }>(`select (select queue_id from public.queue_counters where counter_id = $1) queue_id,
      (select id from public.halls where location_id = $2 and is_default) hall_id`, [counter, locationId]);
    return insert("shifts", { provider_id: provider, counter_id: counter, ...c, business_date: day, starts_at: await at(from), ends_at: await at(to), walkin_cap: 500, ...extra });
  };
  const booking = async (shiftId: string, o: { made?: string; outcome?: string; link?: string; user?: string } = {}) => {
    const s = await one<{ provider_id: string; starts_at: Date }>(`select provider_id, starts_at from public.shifts where id = $1`, [shiftId]);
    const ct = (await rows<{ id: string }>(`insert into public.contacts (entity_id, phone_e164) values ($1, $2) returning id`, [entityId, `+9197${String(10000000 + ++n)}`]))[0]!.id;
    const p = (await rows<{ id: string }>(`insert into public.persons (entity_id, contact_id, name) values ($1, $2, 'Made up') returning id`, [entityId, ct]))[0]!.id;
    return insert("bookings", {
      person_id: p, shift_id: shiftId, provider_id: s.provider_id, business_date: day, bracket_start: s.starts_at.toISOString(), reference: `RD-${++n}`, ref_year: 2026,
      source_kind: o.link ? "link" : "counter", source_counter_id: o.link ? null : b.front, source_user_id: o.link ? null : o.user ?? b.desk, booking_link_id: o.link ?? null,
      status: o.outcome ? "closed" : "booked", outcome: o.outcome ?? null, created_at: o.made ?? new Date(s.starts_at.getTime() - 24 * 3600_000).toISOString(),
    });
  };
  const visit = async (kind: string, provider: string | null, from: string, o: { booking?: string; out?: string; outcome?: string; how?: string } = {}) => {
    const id = await insert("visits", {
      business_date: day, booking_id: o.booking ?? null, kind, token_series: kind === "direct" ? "D" : kind === "otc" ? "P" : "main", token_number: ++n,
      first_provider_id: provider, source_counter_id: b.front, status: o.out ? "closed" : "open", outcome: o.out ? o.outcome ?? "complete" : null,
      checked_in_at: await at(from), checked_out_at: o.out ? await at(o.out) : null, checkout_kind: o.out ? o.how ?? "manual" : null, created_by: b.desk,
    });
    return id;
  };
  const entry = async (visitId: string, shiftId: string, from: string, state: string, o: { label?: string; closed?: string; called?: string } = {}) => {
    const s = await one<{ provider_id: string; queue_id: string }>(`select provider_id, queue_id from public.shifts where id = $1`, [shiftId]);
    const t = await at(from);
    return insert("queue_entries", { queue_id: s.queue_id, visit_id: visitId, shift_id: shiftId, provider_id: s.provider_id, sort_key: Date.parse(t) / 1000, state,
      label: o.label ?? null, entered_at: t, origin_checkin_at: t, closed_at: o.closed ? await at(o.closed) : null, last_called_at: o.called ? await at(o.called) : null });
  };
  const event = async (kind: string, when: string, f: { actor?: string; counter?: string; visit?: string; entry?: string; order?: string; booking?: string; reverses?: string; data?: Row } = {}) =>
    insert("events", { occurred_at: await at(when), client_event_id: randomUUID(), kind, actor_user_id: f.actor ?? b.manager, counter_id: f.counter ?? null, visit_id: f.visit ?? null,
      queue_entry_id: f.entry ?? null, pipeline_order_id: f.order ?? null, booking_id: f.booking ?? null, reverses_event_id: f.reverses ?? null, data: { business_date: day, ...f.data } });
  const called = (e: string, v: string, counter: string, when: string) => event("queue.called", when, { counter, visit: v, entry: e });
  const served = async (e: string, v: string, counter: string, from: string, to: string, o: { low?: boolean; provider?: string } = {}) => {
    const p = o.provider ?? (await one<{ p: string }>(`select provider_id p from public.queue_entries where id = $1`, [e])).p;
    const [a, z] = [Date.parse(await at(from)), Date.parse(await at(to))];
    return event("queue.served", to, { counter, visit: v, entry: e, data: { provider_id: p, service_seconds: Math.round((z - a) / 1000), low_confidence: o.low ?? false } });
  };
  const report = (id: string, extra: Row = {}, user = b.manager) => call<Report>(user, "report_run", [id, { location_ids: [locationId], from: day, to: day, ...extra }]);
  const facts = (fact: string) => rows<{ provider_id: string | null; tag: string | null; flag: boolean | null; hour: number | null; weekday: number | null; seconds: string | null; extra: Row }>(
    `select * from private.facts_for_day($1, $2) where fact = $3`, [locationId, day, fact]);
  return { day, at, shift, booking, visit, entry, event, called, served, report, facts };
}
export type ReportDay = ReturnType<typeof reportDay>;
export const forProvider = (r: Report, id: string) => r.rows.find((x) => x.provider_id === id);
