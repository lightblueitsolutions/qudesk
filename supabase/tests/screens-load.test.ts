/**
 * Phase 10 load test (07 §7): one location with 30 days of 600 visits a day, 20,000
 * contacts and 150 visitors waiting now. Every screen read stays under 500 ms at p95.
 * Data is made set-based in the database, in the shapes the real functions write.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asCommit, cid, closeDb, db, makeOrg, makeUser, signedIn, type Org } from "./helpers";

const DESKS = 10;
let org: Org;
let L: string;
let desk: string;
let manager: string;
let providerUser: string;
let frontCounter: string;
const counters: string[] = [];
let hall: string;
let touch: string;
let toucher: string;
let someVisit: string;
let today: string;

const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args));
  return r.rows[0].r as T;
};

beforeAll(async () => {
  org = await makeOrg("screensload");
  L = org.locationId;
  const c = await db();
  await c.query(`update public.locations set time_zone = 'Asia/Kolkata', day_start_hour = 4 where id = $1`, [L]);
  desk = await makeUser(org, "front_desk_queue");
  manager = await makeUser(org, "branch_manager");
  toucher = await makeUser(org, "touchpoint");
  hall = (await c.query(`select id from public.halls where location_id = $1 and is_default`, [L])).rows[0].id;
  await call(org.adminId, "save_hall", [cid(), L, hall, { seats: 200 }]);
  frontCounter = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), L, null, { name: "Reception", type: "front_desk", user_ids: [desk] }])).id;
  touch = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), L, null, { name: "Document check", type: "touchpoint", user_ids: [toucher] }])).id;
  const providers: string[] = [];
  for (let i = 1; i <= DESKS; i++) {
    const u = await makeUser(org, "provider");
    if (i === 1) providerUser = u;
    counters.push((await call<{ id: string }>(org.adminId, "save_counter", [cid(), L, null, { name: `Desk ${i}`, type: "service", user_ids: [u], default_hall_id: hall }])).id);
    providers.push((await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: `P${i}`, target_minutes: 10, user_id: u, location_ids: [L] }])).id);
  }
  today = (await c.query(`select private.business_date($1)::text d`, [L])).rows[0].d as string;

  // Shifts 09:00 to 19:00 for the 30 past days and today, one per desk.
  await c.query(
    `insert into public.shifts (entity_id, location_id, provider_id, counter_id, queue_id, hall_id, business_date, starts_at, ends_at, prebook_cap, walkin_cap, online_cap)
     select $1, $2, p.provider, p.counter, qc.queue_id, $3, d::date, (d::date + time '09:00') at time zone 'Asia/Kolkata', (d::date + time '19:00') at time zone 'Asia/Kolkata', 60, 60, 10
     from unnest($4::uuid[], $5::uuid[]) p(provider, counter) join public.queue_counters qc on qc.counter_id = p.counter,
       generate_series($6::date - 30, $6::date, interval '1 day') d`,
    [org.entityId, L, hall, providers, counters, today]);

  // 20,000 contacts, one person each.
  await c.query(
    `with ct as (insert into public.contacts (entity_id, phone_e164) select $1, '+9191' || lpad(n::text, 8, '0') from generate_series(1, 20000) n returning id, phone_e164)
     insert into public.persons (entity_id, contact_id, name) select $1, id, (array['Asha','Biju','Chitra','Deepa','Eldho','Fathima','Gopal','Hari'])[1 + (right(phone_e164, 3)::int % 8)] || ' ' || right(phone_e164, 4) from ct`,
    [org.entityId]);

  // 30 closed days of 600 visits: check-in, call and serve each.
  await c.query(
    `with pa as (select array_agg(id order by id) ids from public.persons where entity_id = $1),
     v as (
       select gen_random_uuid() visit, gen_random_uuid() entry, d::date bday, n, s.id shift, s.provider_id, s.counter_id, s.queue_id,
         (d::date + time '09:00') at time zone 'Asia/Kolkata' + (n * interval '55 seconds') checkin,
         pa.ids[1 + ((n * 31 + extract(doy from d)::int * 7) % 20000)] person
       from pa, generate_series($3::date - 30, $3::date - 1, interval '1 day') d, generate_series(1, 600) n
       join lateral (select * from public.shifts s where s.location_id = $2 and s.business_date = d::date order by s.counter_id offset (n % ${DESKS}) limit 1) s on true
     ), vi as (
       insert into public.visits (id, entity_id, location_id, business_date, person_id, kind, token_series, token_number, hall_id, first_provider_id, source_counter_id,
         status, outcome, checked_in_at, checked_out_at, checkout_kind, last_activity_at, created_at)
       select visit, $1, $2, bday, person, 'walk_in', 'main', n, $4, provider_id, $5, 'closed', 'complete', checkin, checkin + interval '40 minutes', 'idle', checkin + interval '40 minutes', checkin from v
     ), qe as (
       insert into public.queue_entries (id, entity_id, location_id, queue_id, visit_id, shift_id, provider_id, sort_key, state, entered_at, origin_checkin_at, closed_at)
       select entry, $1, $2, queue_id, visit, shift, provider_id, extract(epoch from checkin), 'served', checkin, checkin, checkin + interval '30 minutes' from v
     )
     insert into public.events (entity_id, location_id, occurred_at, client_event_id, kind, counter_id, visit_id, queue_entry_id, data)
     select $1, $2, e.at, gen_random_uuid(), e.kind, e.counter, v.visit, v.entry, e.data from v cross join lateral (values
       (v.checkin, 'visit.walk_in', $5::uuid, jsonb_build_object('business_date', v.bday, 'provider_id', v.provider_id)),
       (v.checkin + interval '20 minutes', 'queue.called', v.counter_id, jsonb_build_object('business_date', v.bday, 'provider_id', v.provider_id)),
       (v.checkin + interval '30 minutes', 'queue.served', v.counter_id, jsonb_build_object('business_date', v.bday, 'provider_id', v.provider_id, 'service_seconds', 600, 'low_confidence', false))
     ) e(at, kind, counter, data)`,
    [org.entityId, L, today, hall, frontCounter]);
  await c.query(`select private.build_report_day($1, d::date) from generate_series($2::date - 30, $2::date - 1, interval '1 day') d`, [L, today]);

  // Today: 150 waiting, spread over the desks.
  await c.query(
    `with v as (
       select gen_random_uuid() visit, n, s.id shift, s.provider_id, s.queue_id, now() - (150 - n) * interval '30 seconds' checkin,
         (select id from public.persons where entity_id = $1 order by id offset n limit 1) person
       from generate_series(1, 150) n
       join lateral (select * from public.shifts s where s.location_id = $2 and s.business_date = $3::date order by s.counter_id offset (n % ${DESKS}) limit 1) s on true
     ), vi as (
       insert into public.visits (id, entity_id, location_id, business_date, person_id, kind, token_series, token_number, hall_id, first_provider_id, source_counter_id,
         status, checked_in_at, last_activity_at, created_at)
       select visit, $1, $2, $3::date, person, 'walk_in', 'main', n, $4, provider_id, $5, 'open', checkin, checkin, checkin from v
     ), qe as (
       insert into public.queue_entries (entity_id, location_id, queue_id, visit_id, shift_id, provider_id, sort_key, state, entered_at, origin_checkin_at)
       select $1, $2, queue_id, visit, shift, provider_id, extract(epoch from checkin), 'waiting', checkin, checkin from v
     )
     insert into public.events (entity_id, location_id, occurred_at, client_event_id, kind, counter_id, visit_id, data)
     select $1, $2, checkin, gen_random_uuid(), 'visit.walk_in', $5, visit, jsonb_build_object('business_date', $3::text, 'provider_id', provider_id) from v`,
    [org.entityId, L, today, hall, frontCounter]);
  await c.query(`insert into public.token_counters (entity_id, location_id, business_date, series, last_number) values ($1, $2, $3, 'main', 150)`, [org.entityId, L, today]);
  someVisit = (await c.query(`select id from public.visits where location_id = $1 and status = 'open' limit 1`, [L])).rows[0].id;
  await c.query(`analyze`);
}, 600_000);
afterAll(closeDb);

/** Times only the read, as the user, inside a transaction that is rolled back. */
async function timeRead(user: string, sql: string, args: unknown[], runs = 20): Promise<number> {
  const c = await db();
  const times: number[] = [];
  const claims = await signedIn(user);
  for (let i = 0; i < runs; i++) {
    await c.query("begin");
    try {
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
      await c.query(`set local role authenticated`);
      const t0 = performance.now();
      await c.query(sql, args);
      times.push(performance.now() - t0);
    } finally {
      await c.query("rollback");
    }
  }
  times.sort((a, b) => a - b);
  return times[Math.ceil(times.length * 0.95) - 1]!;
}

describe("screen reads under load", () => {
  it("the data is at the stated size", async () => {
    const c = await db();
    const r = (await c.query(
      `select (select count(*) from public.visits where location_id = $1)::int visits, (select count(*) from public.contacts where entity_id = $2)::int contacts,
        (select count(*) from public.queue_entries where location_id = $1 and state = 'waiting')::int waiting`, [L, org.entityId])).rows[0];
    expect(r.visits).toBe(30 * 600 + 150);
    expect(r.contacts).toBeGreaterThanOrEqual(20000);
    expect(r.waiting).toBe(150);
  });

  it("every screen read is under 500 ms at p95", async () => {
    const screens: [string, string, string, unknown[]][] = [
      ["app shell", desk, `select public.app_shell_context($1)`, [L]],
      ["front desk", desk, `select public.front_desk_view($1, $2)`, [L, frontCounter]],
      ["front desk lists", desk, `select public.front_desk_lists($1)`, [L]],
      ["call list", desk, `select public.call_list($1)`, [L]],
      ["hall desk", desk, `select public.hall_desk_view($1)`, [hall]],
      ["counter (provider)", providerUser, `select public.counter_view($1)`, [counters[0]]],
      ["touchpoint", toucher, `select public.touchpoint_view($1)`, [touch]],
      ["find token", desk, `select public.find_token($1, '75')`, [L]],
      ["find visits", desk, `select public.find_visits($1, 'Asha')`, [L]],
      ["phone lookup", desk, `select public.desk_contact_lookup($1, '+919100012345')`, [L]],
      ["register search", desk, `select public.register_search('Asha')`, []],
      ["bookings for day", desk, `select public.bookings_for_day($1, $2::date)`, [L, today]],
      ["token", desk, `select public.token_view($1)`, [someVisit]],
      ["visit trail", manager, `select public.visit_trail($1)`, [someVisit]],
      ["today", manager, `select public.today_summary($1)`, [L]],
      ["live view", manager, `select public.live_view($1)`, [L]],
      ["display health", manager, `select public.display_health($1)`, [L]],
    ];
    const out: string[] = [];
    const slow: string[] = [];
    for (const [name, user, sql, args] of screens) {
      const p95 = await timeRead(user, sql, args);
      out.push(`${name} ${Math.round(p95)}`);
      if (p95 >= 500) slow.push(`${name} ${Math.round(p95)} ms`);
    }
    console.log(`screen p95 ms: ${out.join(", ")}`);
    expect(slow).toEqual([]);
  }, 300_000);
});

