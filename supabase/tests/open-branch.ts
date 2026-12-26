/** One open branch for the calling, queue and day-end tests: two service counters, a front desk, a touchpoint and a two-step job. */
import { asCommit, cid, db, makeOrg, makeUser, useNoonZone, type Org } from "./helpers";

export type Token = { visit_id: string; token: string; token_number: number; queue_entry_id: string };

export const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args));
  return r.rows[0].r as T;
};
export const rows = async <T = Record<string, unknown>>(q: string, args: unknown[] = []): Promise<T[]> => (await (await db()).query(q, args)).rows as T[];
export const one = async <T = Record<string, unknown>>(q: string, args: unknown[] = []): Promise<T> => (await rows<T>(q, args))[0]!;

/** Lines of the audit trail as they stood at an earlier moment. Each is a whole chain of its own, so the nightly tamper check stays silent. */
export const auditLines = (entity: string, action: string, type: string, id: string, at: string, n = 1) => rows(
  `insert into public.audit_logs (entity_id, chain_key, seq, actor_kind, action, resource_type, resource_id, prev_hash, hash, created_at)
   select $1::uuid, k.key, 1, 'system', $2::text, $3::text, $4::text, 'genesis',
     private.audit_row_hash('genesis', k.key, 1, $1::uuid, null, null, 'system', $2::text, $3::text, $4::text, '{}', $5::timestamptz), $5::timestamptz
   from (select gen_random_uuid()::text as key from generate_series(1, $6::int)) k`, [entity, action, type, id, at, n]);

let phoneN = 1000;

/** `atNight`: the branch's clock says between 3 and 4 at night, and its business day began at 5 the day before. */
export async function openBranch(tag: string, o: { atNight?: boolean } = {}) {
  const org: Org = await makeOrg(tag);
  // eslint-disable-next-line react-hooks/rules-of-hooks -- a test helper, not a React hook
  let { zone } = await useNoonZone(org.locationId);
  if (o.atNight) {
    const ahead = ((3 - new Date().getUTCHours() + 36) % 24) - 12;
    zone = ahead === 0 ? "Etc/GMT" : `Etc/GMT${ahead > 0 ? "-" : "+"}${Math.abs(ahead)}`;
    await rows(`update public.locations set time_zone = $2, day_start_hour = 5 where id = $1`, [org.locationId, zone]);
  }
  await rows(`update public.locations set token_start = 1 where id = $1`, [org.locationId]);
  const { today } = await one<{ today: string }>(`select private.business_date($1)::text today`, [org.locationId]);
  const make = async (fn: string, args: unknown[]) => (await call<{ id: string }>(org.adminId, fn, [cid(), ...args])).id;
  const counter = (name: string, type: string, extra = {}) => make("save_counter", [org.locationId, null, { name, type, ...extra }]);
  const desk = await makeUser(org, "front_desk");
  const manager = await makeUser(org, "branch_manager");
  const front = await counter("Reception", "front_desk");
  const c1 = await counter("Desk 1", "service");
  const c2 = await counter("Desk 2", "service");
  const stop = await counter("Document check", "touchpoint");
  const jobs = await counter("Issue desk", "pipeline");
  const leena = await make("save_provider", [null, { name: "Leena", target_minutes: 13, location_ids: [org.locationId] }]);
  const arjun = await make("save_provider", [null, { name: "Arjun", target_minutes: 10, location_ids: [org.locationId] }]);
  const pipeline = await make("save_pipeline", [org.locationId, null, { name: "Kit issue", stages: ["Queued", "Preparing", "Ready"].map((name) => ({ name, counter_id: jobs })), entry_counter_ids: [jobs] }]);

  /** A shift from and to a number of minutes from now, written past the calendar checks of the screen. */
  const shift = async (counterId: string, provider: string, from: number, to: number, overrun = 15) => {
    const s = await one<{ id: string }>(
      `insert into public.shifts (entity_id, location_id, provider_id, counter_id, queue_id, hall_id, business_date, starts_at, ends_at, overrun_minutes, walkin_cap)
       select c.entity_id, c.location_id, $2, c.id, (select queue_id from public.queue_counters where counter_id = c.id),
         (select id from public.halls where location_id = c.location_id and is_default), $3, now() + make_interval(mins => $4), now() + make_interval(mins => $5), $6, 500
       from public.counters c where c.id = $1 returning id`, [counterId, provider, today, from, to, overrun]);
    return s.id;
  };
  const walkIn = (shiftId: string, name = "Visitor") =>
    call<Token>(desk, "walk_in", [cid(), { phone: `+91982300${phoneN++}`, name, shift_id: shiftId, source_counter_id: front }]);
  /** Makes the call of an entry look this many minutes old. */
  const calledAgo = (entryId: string, minutes: number) =>
    rows(`update public.queue_entries set last_called_at = now() - make_interval(mins => $2) where id = $1`, [entryId, minutes]);
  const entry = (id: string) => one<{ state: string; closed_at: Date | null; recall_count: number }>(`select state, closed_at, recall_count from public.queue_entries where id = $1`, [id]);
  const visit = (id: string) => one<{ status: string; outcome: string | null; checkout_kind: string | null; checked_out_at: Date | null }>(
    `select status, outcome, checkout_kind, checked_out_at from public.visits where id = $1`, [id]);
  /** How many facts of a kind the day's report holds. */
  const facts = async (fact: string) => (await one<{ n: number }>(`select count(*)::int n from private.facts_for_day($1, $2) where fact = $3`, [org.locationId, today, fact])).n;
  return { org, zone, today, desk, manager, front, c1, c2, stop, jobs, leena, arjun, pipeline, shift, walkIn, calledAgo, entry, visit, facts, make, counter };
}
export type OpenBranch = Awaited<ReturnType<typeof openBranch>>;
