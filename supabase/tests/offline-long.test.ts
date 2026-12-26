/**
 * A long outage (06 §5, D-0344 to D-0347): enough numbers for the day, the next two days with
 * shifts and their bookings on the device, late check-ins in the day they happened, and a flag
 * where somebody has to look.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cid, closeDb, errorOf, makeUser } from "./helpers";
import { call, openBranch, one, rows, type OpenBranch } from "./open-branch";

interface Day {
  business_date: string; starts_at: string; ends_at: string; numbers: number[];
  shifts: { shift_id: string; provider: string; prefix: string | null }[];
  bookings: { booking_id: string; reference: string; name: string; mobile: string | null; shift_id: string; at: string }[];
}
interface Kept { business_date: string; numbers: number[]; now: string; days: Day[] }
interface Sent { visit_id: string; token_number: number; review: string[]; day_over: boolean }

let b: OpenBranch;
let morning: string;
let n = 0;
const mobile = () => `+9198333${String(++n).padStart(5, "0")}`;
const keep = (device: string, user = b.desk) => call<Kept>(user, "reserve_tokens", [b.org.locationId, device, true]);
/** The device has been at the branch for a while. */
const settle = (device: string) => rows(`update public.token_reservations set created_at = created_at - interval '11 minutes' where device_key = $1`, [device]);
const send = (p: Record<string, unknown>, id = cid(), user = b.desk) => call<Sent>(user, "offline_check_in", [id, b.org.locationId,
  { source_counter_id: b.front, name: "Visitor", phone: mobile(), shift_id: morning, ...p }]);
const visit = (id: string) => one<Record<string, unknown>>(`select v.kind, v.status, v.outcome, v.checkout_kind, v.business_date::text d, v.checked_in_at, v.token_number, v.booking_id,
  (select state from public.queue_entries where visit_id = v.id) state from public.visits v where v.id = $1`, [id]);
const book = (phone: string, minutes: number, name = "Booked") => rows<{ s: string }>(`select (starts_at + make_interval(mins => $2))::text s from public.shifts where id = $1`, [morning, minutes])
  .then(([x]) => call<{ booking_id: string; reference: string }>(b.desk, "book", [cid(), { phone, name, shift_id: morning, bracket_start: x!.s }]));
/** The night passes: what the branch had today is now yesterday's. */
async function nightPasses(device: string, shifts: string[]) {
  await rows(`update public.token_reservations set business_date = business_date - 1 where device_key = $1 and business_date = $2`, [device, b.today]);
  await rows(`update public.shifts set business_date = business_date - 1, starts_at = starts_at - interval '1 day', ends_at = ends_at - interval '1 day' where id = any ($1)`, [shifts]);
  await rows(`update public.bookings set business_date = business_date - 1, bracket_start = bracket_start - interval '1 day' where shift_id = any ($1)`, [shifts]);
  return (await one<{ d: string }>(`select ($1::date - 1)::text d`, [b.today])).d;
}
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

beforeAll(async () => {
  b = await openBranch("offlinelong");
  morning = await b.shift(b.c1, b.leena, -60, 240);
});
afterAll(closeDb);

describe("what a device keeps", () => {
  it("20 numbers from the top of the three digits; numbers at the desk go on from the start and step over them", async () => {
    const device = randomUUID();
    const k = await keep(device);
    expect(k.numbers).toEqual(Array.from({ length: 20 }, (_, i) => 980 + i));
    expect(k.days[0]).toMatchObject({ business_date: b.today, numbers: k.numbers });
    expect((await keep(device)).numbers).toEqual(k.numbers);
    const second = await keep(randomUUID());
    expect(second.numbers).toEqual(Array.from({ length: 20 }, (_, i) => 960 + i));
    expect((await b.walkIn(morning)).token_number).toBe(1);
    await rows(`update public.token_counters set last_number = 959 where location_id = $1 and business_date = $2 and series = 'main'`, [b.org.locationId, b.today]);
    expect((await b.walkIn(morning)).token_number).toBe(1000);
    await rows(`update public.token_counters set last_number = 5 where location_id = $1 and business_date = $2 and series = 'main'`, [b.org.locationId, b.today]);
  });

  it("as many as the busiest day of four weeks, at most 200, and again when fewer than 20 are left", async () => {
    const add = (count: number, days: number) => rows(`insert into public.visits (entity_id, location_id, business_date, kind, token_series, token_number, status, outcome, checked_in_at, checked_out_at, checkout_kind)
      select $1, $2, $3::date - $5::int, 'walk_in', 'main', g, 'closed', 'complete', now() - make_interval(days => $5::int), now() - make_interval(days => $5::int), 'manual' from generate_series(1, $4::int) g`, [b.org.entityId, b.org.locationId, b.today, count, days]);
    await add(47, 5);
    const used = (from: number) => rows(`update public.token_reservations set visit_id = (select id from public.visits where location_id = $4 and business_date < $2 limit 1) where device_key = $1 and business_date = $2 and token_number >= $3`, [device, b.today, from, b.org.locationId]);
    const device = randomUUID();
    // A page that only just opened takes little; ten minutes later it is a desk.
    expect((await keep(device)).numbers).toHaveLength(20);
    await settle(device);
    const k = await keep(device);
    expect(k.numbers).toHaveLength(47);
    await used(k.numbers[30]!);
    expect((await keep(device)).numbers).toHaveLength(30);
    await used(k.numbers[19]!);
    expect((await keep(device)).numbers).toHaveLength(47);
    await add(260, 6);
    const busy = randomUUID();
    await keep(busy); await settle(busy);
    expect((await keep(busy)).numbers).toHaveLength(200);
    // However many computers open the page, the desk keeps room for its own busiest day.
    for (let i = 0; i < 5; i++) { const d = randomUUID(); await keep(d); await settle(d); await keep(d); }
    await rows(`update public.token_counters set last_number = 200 where location_id = $1 and business_date = $2 and series = 'main'`, [b.org.locationId, b.today]);
    expect((await b.walkIn(morning)).token_number).toBeLessThan(300);
    await rows(`update public.token_counters set last_number = 5 where location_id = $1 and business_date = $2 and series = 'main'`, [b.org.locationId, b.today]);
    await rows(`delete from public.token_reservations where location_id = $1`, [b.org.locationId]);
    await rows(`delete from public.visits where location_id = $1 and business_date < $2 and person_id is null`, [b.org.locationId, b.today]);
  });

  it("each device's numbers stay together, right below the last ones given, also on a busy day", async () => {
    const day = (await one<{ d: string }>(`select ($1::date + 60)::text d`, [b.today])).d;
    const take = (device: string) => rows<{ n: number }>(`with k as (select private.keep_numbers($1, $2, $3, $4, 0)) select 1 from k`, [b.org.entityId, b.org.locationId, day, device])
      .then(() => rows<{ n: number }>(`select token_number n from public.token_reservations where device_key = $1 and business_date = $2 order by 1`, [device, day])).then((r) => r.map((x) => x.n));
    // Enough rows for the database to read them in another order.
    await rows(`insert into public.token_reservations (entity_id, location_id, business_date, token_number, device_key) select $1, $2, $3, 1000 + g, gen_random_uuid() from generate_series(1, 3000) g`, [b.org.entityId, b.org.locationId, day]);
    await rows("analyze public.token_reservations");
    expect(await take(randomUUID())).toEqual(Array.from({ length: 20 }, (_, i) => 980 + i));
    await rows(`delete from public.token_reservations where business_date = $1`, [day]);
  });

  it("a branch that starts its numbers high keeps its low ones for the desk", async () => {
    const top = async (start: number) => {
      await rows(`update public.locations set token_start = $2 where id = $1`, [b.org.locationId, start]);
      const day = (await one<{ d: string }>(`select ($1::date + 70)::text d`, [b.today])).d;
      const device = randomUUID();
      await rows(`with k as (select private.keep_numbers($1, $2, $3, $4, 0)) select 1 from k`, [b.org.entityId, b.org.locationId, day, device]);
      const [r] = await rows<{ lo: number; hi: number }>(`select min(token_number) lo, max(token_number) hi from public.token_reservations where device_key = $1`, [device]);
      await rows(`delete from public.token_reservations where device_key = $1`, [device]);
      return [r!.lo, r!.hi];
    };
    try {
      expect([await top(500), await top(901), await top(1001)]).toEqual([[980, 999], [1880, 1899], [1980, 1999]]);
    } finally { await rows(`update public.locations set token_start = 1 where id = $1`, [b.org.locationId]); }
  });

  it("two desks that ask at the same moment never get the same number", async () => {
    const all = (await Promise.all(Array.from({ length: 4 }, () => keep(randomUUID())))).flatMap((k) => k.numbers);
    expect(new Set(all).size).toBe(all.length);
  });

  it("the next two days that have shifts, each with its hours, shifts, numbers and bookings", async () => {
    const on = (days: number) => rows<{ id: string }>(`insert into public.shifts (entity_id, location_id, provider_id, counter_id, queue_id, hall_id, business_date, starts_at, ends_at)
      select entity_id, location_id, provider_id, counter_id, queue_id, hall_id, business_date + $2::int, starts_at + make_interval(days => $2::int), ends_at + make_interval(days => $2::int) from public.shifts where id = $1 returning id`, [morning, days]);
    const [next] = await on(2);
    await on(4); await on(5);
    const at = (await one<{ s: string }>(`select (starts_at + interval '60 minutes')::text s from public.shifts where id = $1`, [next!.id])).s;
    const made = await call<{ booking_id: string; reference: string }>(b.desk, "book", [cid(), { phone: "+919833399999", name: "Coming Soon", shift_id: next!.id, bracket_start: at }]);
    const k = await keep(randomUUID());
    const day = async (d: number) => (await one<{ d: string }>(`select ($1::date + $2::int)::text d`, [b.today, d])).d;
    expect(k.days.map((d) => d.business_date)).toEqual([b.today, await day(2), await day(4)]);
    expect(k.days[1]!.numbers).toHaveLength(20);
    expect(k.days[1]!.shifts.map((s) => s.shift_id)).toEqual([next!.id]);
    expect(k.days[1]!.bookings).toMatchObject([{ booking_id: made.booking_id, reference: made.reference, name: "Coming Soon", shift_id: next!.id }]);
    expect(k.days[1]!.bookings[0]!.mobile).toMatch(/9999$/);
    expect(new Date(k.days[0]!.starts_at).getTime()).toBeLessThanOrEqual(Date.now());
    expect(new Date(k.days[0]!.ends_at).getTime()).toBeGreaterThan(Date.now());
    // Names only for a page that asks for them, and only for somebody who may check people in.
    expect(JSON.stringify(await call(b.desk, "reserve_tokens", [b.org.locationId, randomUUID()]))).not.toContain("Coming Soon");
    expect(k).toMatchObject({ user_id: b.desk, idle_hours: 8, signed_out_at: null });
    const role = (await one<{ id: string }>(`select id from public.roles where entity_id = $1 and template_key = 'front_desk'`, [b.org.entityId])).id;
    const other = await makeUser(b.org, "front_desk");
    await rows(`delete from public.role_permissions where role_id = $1 and permission_key = 'visits.create'`, [role]);
    try {
      expect((await keep(randomUUID(), other)).days.every((d) => d.bookings.length === 0)).toBe(true);
    } finally { await rows(`insert into public.role_permissions (entity_id, role_id, permission_key) values ($1, $2, 'visits.create')`, [b.org.entityId, role]); }
  });
});

describe("a check-in that comes late", () => {
  it("goes into the day it happened, with its own number and time, closed, and sends nothing", async () => {
    const device = randomUUID();
    const k = await keep(device);
    const shift = await b.shift(b.c2, b.arjun, -60, 60);
    const yesterday = await nightPasses(device, [shift]);
    const phone = mobile();
    const p = { device_key: device, business_date: yesterday, shift_id: shift, consent_agreed: true };
    const [first, second] = [await send({ ...p, phone, token_number: k.numbers[0], occurred_at: ago(25) }), await send({ ...p, token_number: k.numbers[1], occurred_at: ago(24.5) })];
    expect(first).toMatchObject({ token_number: k.numbers[0], day_over: true, review: ["day_over"] });
    const v = await visit(first.visit_id);
    expect(v).toMatchObject({ d: yesterday, status: "closed", checkout_kind: "day_end", token_number: k.numbers[0], state: "left" });
    expect(Math.abs((v.checked_in_at as Date).getTime() - (Date.now() - 25 * 3_600_000))).toBeLessThan(5_000);
    expect(second.token_number).toBe(k.numbers[1]);
    // Closed at the end of its own day, not now.
    const at = await one<{ closed: Date; ends: Date }>(`select q.closed_at closed, private.day_start_at($2, $3) ends from public.queue_entries q where q.visit_id = $1`, [first.visit_id, b.org.locationId, b.today]);
    expect(at.ends.getTime() - at.closed.getTime()).toBe(1000);
    expect(await rows(`select 1 from public.outbox where visit_id = any ($1)`, [[first.visit_id, second.visit_id]])).toEqual([]);
    // The consent was given at the desk, at that time.
    expect((await one<{ at: Date }>(`select s.confirmed_at at from public.consents s join public.contacts c on c.id = s.contact_id where c.phone_e164 = $1`, [phone])).at.getTime()).toBeLessThan(Date.now() - 20 * 3_600_000);
    // A manager has nothing to do for it.
    const list = await call<{ visit_id: string; reviewed: boolean }[]>(b.manager, "offline_review_list", [b.org.locationId]);
    expect(list.find((x) => x.visit_id === first.visit_id)!.reviewed).toBe(true);
  });

  it("a time outside the day is put at its edge; a day that has not come is refused", async () => {
    const device = randomUUID();
    const k = await keep(device);
    const p = { device_key: device, business_date: b.today };
    const r = await send({ ...p, token_number: k.numbers[0], occurred_at: ago(60) });
    expect((await visit(r.visit_id)).checked_in_at).toEqual(new Date(k.days[0]!.starts_at));
    const f = await send({ ...p, token_number: k.numbers[1], occurred_at: ago(-5) });
    expect(((await visit(f.visit_id)).checked_in_at as Date).getTime()).toBeLessThanOrEqual(Date.now());
    const next = k.days[1]!;
    expect(await errorOf(send({ device_key: device, business_date: next.business_date, shift_id: next.shifts[0]!.shift_id, token_number: next.numbers[0] }))).toBe("offline_day_ahead");
    expect(await errorOf(send({ device_key: device, token_number: k.numbers[2] }))).toBe("invalid_date");
  });

  it("the same check-in sent again days later is still recorded once", async () => {
    const device = randomUUID();
    const k = await keep(device);
    const [id, p] = [cid(), { device_key: device, business_date: b.today, token_number: k.numbers[0], occurred_at: ago(0.1) }];
    const first = await send(p, id);
    await rows(`delete from private.action_receipts where client_event_id = $1`, [id]);
    expect(await send(p, id)).toEqual(first);
    expect(await errorOf(send(p))).toBe("reservation_used");
  });

  it("counts as a visit in the reports of its day, not as somebody who was lost", async () => {
    const device = randomUUID();
    const k = await keep(device);
    const shift = await b.shift(b.c2, b.arjun, 400, 430);
    const day = await nightPasses(device, [shift]);
    const facts = async () => Object.fromEntries((await rows<{ fact: string; n: number }>(
      `select fact, count(*)::int n from private.facts_for_day($1, $2) where fact in ('visit', 'lost') group by 1`, [b.org.locationId, day])).map((x) => [x.fact, x.n]));
    const before = await facts();
    await send({ device_key: device, token_number: k.numbers[0], occurred_at: ago(24), shift_id: shift, business_date: day });
    const after = await facts();
    expect(after.visit).toBe((before.visit ?? 0) + 1);
    // When they were served nobody wrote it down, so nobody can say that they left without it.
    expect(after.lost ?? 0).toBe(before.lost ?? 0);
    expect((await one<{ n: number }>(`select count(*)::int n from private.report_queue where location_id = $1 and business_date = $2`, [b.org.locationId, day])).n).toBeGreaterThan(0);
  });

  it("sent the same day, after the shift: no loss either, unless somebody was called and did not come", async () => {
    const device = randomUUID();
    const k = await keep(device);
    const shift = await b.shift(b.c2, b.arjun, -300, -240);
    const lost = async () => (await one<{ n: number }>(`select count(*)::int n from private.facts_for_day($1, $2) where fact = 'lost'`, [b.org.locationId, b.today])).n;
    const before = await lost();
    const [silent, called] = [await send({ device_key: device, token_number: k.numbers[0], occurred_at: ago(4.5), shift_id: shift, business_date: b.today }),
      await send({ device_key: device, token_number: k.numbers[1], occurred_at: ago(4.4), shift_id: shift, business_date: b.today })];
    expect([silent.review, called.review]).toEqual([["shift_over"], ["shift_over"]]);
    // The night closes both.
    await rows(`update public.queue_entries set state = 'left', closed_at = now(), last_called_at = case when visit_id = $2 then now() end where visit_id in ($1, $2)`, [silent.visit_id, called.visit_id]);
    await rows(`update public.visits set status = 'closed', outcome = 'incomplete', checkout_kind = 'day_end', checked_out_at = now() where id in ($1, $2)`, [silent.visit_id, called.visit_id]);
    expect(await lost()).toBe(before + 1);
  });
});

describe("a shift that is not there any more", () => {
  it("cancelled or over: checked in, and flagged for the desk to move", async () => {
    const device = randomUUID();
    const k = await keep(device);
    const [gone, over] = [await b.shift(b.c2, b.arjun, -30, 100), await b.shift(b.c2, b.arjun, -200, -60)];
    await rows(`update public.shifts set status = 'cancelled' where id = $1`, [gone]);
    const p = { device_key: device, business_date: b.today, occurred_at: ago(1.2) };
    const r = await send({ ...p, shift_id: gone, token_number: k.numbers[0] });
    expect(r.review).toEqual(["shift_cancelled"]);
    expect((await visit(r.visit_id)).state).toBe("waiting");
    expect((await send({ ...p, shift_id: over, token_number: k.numbers[1] })).review).toEqual(["shift_over"]);
  });
});

describe("what happened at the desk stands", () => {
  it("a generated shift that was taken off the board meanwhile: checked in, and flagged", async () => {
    const device = randomUUID();
    const k = await keep(device);
    const shift = await b.shift(b.c2, b.arjun, -30, 100);
    await rows(`delete from public.shifts where id = $1`, [shift]);
    const p = { device_key: device, business_date: b.today, shift_id: shift, occurred_at: ago(0.2) };
    expect((await send({ ...p, token_number: k.numbers[0] })).review).toEqual(["shift_cancelled"]);
    expect((await send({ ...p, token_number: k.numbers[1] })).review).toEqual(["shift_cancelled"]);
    expect(await one(`select status, business_date::text d from public.shifts where id = $1`, [shift])).toEqual({ status: "cancelled", d: b.today });
    expect(await errorOf(send({ ...p, shift_id: randomUUID(), token_number: k.numbers[2] }))).toBe("invalid_shift");
  });

  it("one that was made again from its pattern: the new one is meant, without a flag", async () => {
    const device = randomUUID();
    const k = await keep(device);
    const old = await b.shift(b.c2, b.arjun, -30, 110);
    await rows(`delete from public.shifts where id = $1`, [old]);
    const now = await b.shift(b.c2, b.arjun, -30, 110);
    const r = await send({ device_key: device, business_date: b.today, shift_id: old, occurred_at: ago(0.2), token_number: k.numbers[0] });
    expect(r.review).toEqual([]);
    expect(await one(`select shift_id from public.queue_entries where visit_id = $1`, [r.visit_id])).toEqual({ shift_id: now });
    await rows(`update public.shifts set status = 'cancelled' where id = $1`, [now]);
  });

  it("one that somebody changed, or whose pattern changed after a cancelled booking: the new one is meant too", async () => {
    const device = randomUUID();
    const k = await keep(device);
    const old = await b.shift(b.c2, b.arjun, -30, 110);
    const p = { device_key: device, business_date: b.today, shift_id: old, occurred_at: ago(0.2) };
    // As save_shift and take_away_shifts leave it: the old one stays, cancelled as "edited".
    await rows(`update public.shifts set status = 'cancelled', cancel_reason = 'edited' where id = $1`, [old]);
    const now = await b.shift(b.c2, b.arjun, -30, 170);
    const r = await send({ ...p, token_number: k.numbers[0] });
    expect(r.review).toEqual([]);
    expect(await one(`select shift_id from public.queue_entries where visit_id = $1`, [r.visit_id])).toEqual({ shift_id: now });
    // Nobody took its place: the desk has to move the visitor.
    await rows(`update public.shifts set status = 'cancelled', cancel_reason = 'edited' where id = $1`, [now]);
    const alone = await send({ ...p, token_number: k.numbers[1] });
    expect(alone.review).toEqual(["shift_cancelled"]);
    expect(await one(`select shift_id from public.queue_entries where visit_id = $1`, [alone.visit_id])).toEqual({ shift_id: old });
  });

  it("a later no beats a consent that was sent after it, and the one who read it out is named", async () => {
    const device = randomUUID();
    const k = await keep(device);
    const phone = mobile();
    const other = await makeUser(b.org, "front_desk");
    const p = { device_key: device, business_date: b.today, phone, consent_agreed: true, made_by: other };
    await send({ ...p, token_number: k.numbers[0], occurred_at: ago(0.5) });
    const contact = (await one<{ id: string }>(`select id from public.contacts where phone_e164 = $1`, [phone])).id;
    const has = async () => (await one<{ y: boolean }>(`select private.has_consent($1, $2) y`, [b.org.entityId, contact])).y;
    expect(await has()).toBe(true);
    await rows(`insert into public.consents (entity_id, contact_id, given, channel, source, created_at) values ($1, $2, false, 'messages', 'desk', now() - interval '10 minutes')`, [b.org.entityId, contact]);
    const late = await send({ ...p, token_number: k.numbers[1], occurred_at: ago(0.4) });
    expect(await has()).toBe(false);
    expect(await rows(`select distinct recorded_by from public.consents where contact_id = $1 and given`, [contact])).toEqual([{ recorded_by: other }]);
    expect(await one(`select created_by from public.visits where id = $1`, [late.visit_id])).toEqual({ created_by: other });
    // Somebody of another organisation is never named.
    const r = await send({ ...p, made_by: randomUUID(), token_number: k.numbers[2], occurred_at: ago(0.1) });
    expect(await one(`select created_by from public.visits where id = $1`, [r.visit_id])).toEqual({ created_by: b.desk });
  });
});

describe("a visitor who already booked", () => {
  const start = async () => { const device = randomUUID(); const k = await keep(device); return { k, p: (i: number, x: Record<string, unknown>) => ({ device_key: device, business_date: b.today, token_number: k.numbers[i], occurred_at: ago(0.05), phone: null, name: null, ...x }), device }; };

  it("is checked in on the booking", async () => {
    const { p } = await start();
    const bk = await book(mobile(), 120);
    const r = await send(p(0, { booking_id: bk.booking_id }));
    expect(r.review).toEqual([]);
    expect(await visit(r.visit_id)).toMatchObject({ kind: "booking", booking_id: bk.booking_id, status: "open", state: "waiting" });
    expect(await one(`select status, outcome from public.bookings where id = $1`, [bk.booking_id])).toEqual({ status: "closed", outcome: "checked_in" });
    expect((await rows(`select 1 from public.events where visit_id = $1 and booking_id = $2 and kind = 'visit.checked_in'`, [r.visit_id, bk.booking_id])).length).toBe(1);
  });

  it("with another provider: the booking says so", async () => {
    const { p } = await start();
    const bk = await book(mobile(), 120);
    const other = await b.shift(b.c2, b.arjun, -20, 60);
    await send(p(0, { booking_id: bk.booking_id, shift_id: other }));
    expect(await one(`select outcome from public.bookings where id = $1`, [bk.booking_id])).toEqual({ outcome: "switched_provider" });
  });

  it("whose booking the night had closed as not come: it is put right", async () => {
    const { p, device } = await start();
    const shift = await b.shift(b.c2, b.arjun, 70, 240);
    const [x] = await rows<{ s: string }>(`select (starts_at + interval '120 minutes')::text s from public.shifts where id = $1`, [shift]);
    const bk = await call<{ booking_id: string }>(b.desk, "book", [cid(), { phone: mobile(), name: "Came", shift_id: shift, bracket_start: x!.s }]);
    const yesterday = await nightPasses(device, [shift]);
    await rows(`update public.bookings set status = 'closed', outcome = 'no_show' where id = $1`, [bk.booking_id]);
    await rows(`select private.write_event($1, $2, 'booking.no_show', gen_random_uuid(), '{}', $3)`, [b.org.entityId, b.org.locationId, bk.booking_id]);
    const r = await send(p(0, { booking_id: bk.booking_id, shift_id: shift, business_date: yesterday, occurred_at: ago(23) }));
    expect(r.review).toEqual(["day_over"]);
    expect(await visit(r.visit_id)).toMatchObject({ kind: "booking", d: yesterday, status: "closed" });
    expect(await one(`select outcome from public.bookings where id = $1`, [bk.booking_id])).toEqual({ outcome: "checked_in" });
    expect((await rows(`select 1 from public.events r join public.events e on e.id = r.reverses_event_id where e.booking_id = $1 and e.kind = 'booking.no_show'`, [bk.booking_id])).length).toBe(1);
    // Nobody corrected anything by hand, so nobody is named in the report on corrections.
    expect(await rows(`select 1 from private.facts_for_day($1, $2) where fact = 'discipline' and tag = 'correction'`, [b.org.locationId, b.today])).toEqual([]);
  });

  it("whose booking was cancelled meanwhile: a walk-in under the same name, flagged; a moved one is followed", async () => {
    const { p } = await start();
    const [bk, mv] = [await book(mobile(), 150, "Cancelled"), await book(mobile(), 150, "Moved")];
    await call(b.desk, "cancel_booking", [cid(), bk.booking_id, "Called"]);
    const r = await send(p(0, { booking_id: bk.booking_id }));
    expect(r.review).toEqual(["booking_closed"]);
    expect(await visit(r.visit_id)).toMatchObject({ kind: "walk_in", booking_id: null });
    expect((await call<{ person_name: string }>(b.desk, "token_view", [r.visit_id])).person_name).toBe("Cancelled");
    const to = await one<{ s: string }>(`select (starts_at + interval '180 minutes')::text s from public.shifts where id = $1`, [morning]);
    const moved = await call<{ booking_id: string }>(b.desk, "move_booking", [cid(), mv.booking_id, { shift_id: morning, bracket_start: to.s }]);
    const m = await send(p(1, { booking_id: mv.booking_id }));
    expect(await visit(m.visit_id)).toMatchObject({ kind: "booking", booking_id: moved.booking_id });
    expect(await errorOf(send(p(2, { booking_id: randomUUID() })))).toBe("not_found");
  });

  it("needs the right to check people in, not the right to issue walk-in tokens", async () => {
    const { p } = await start();
    const bk = await book(mobile(), 210);
    const role = (await one<{ id: string }>(`select id from public.roles where entity_id = $1 and template_key = 'front_desk'`, [b.org.entityId])).id;
    const without = async (key: string, run: () => Promise<void>) => {
      await rows(`delete from public.role_permissions where role_id = $1 and permission_key = $2`, [role, key]);
      try { await run(); } finally { await rows(`insert into public.role_permissions (entity_id, role_id, permission_key) values ($1, $2, $3)`, [b.org.entityId, role, key]); }
    };
    await without("visits.create", async () => expect(await errorOf(send(p(0, { booking_id: bk.booking_id })))).toBe("forbidden"));
    await without("visits.walk_in", async () => expect((await send(p(0, { booking_id: bk.booking_id }))).review).toEqual([]));
  });
});

describe("leftovers", () => {
  it("reserved numbers of a day go after 35 days; those from before this rule wait for the owner", async () => {
    const device = randomUUID();
    const add = (age: number, made: string) => rows(`insert into public.token_reservations (entity_id, location_id, business_date, token_number, device_key, created_at) values ($1, $2, $3::date - $4::int, 7, $5, now() - $6::interval)`,
      [b.org.entityId, b.org.locationId, b.today, age, device, made]);
    await rows(`update private.app_config set value = (now() - interval '40 days')::text where key = 'receipts_kept_from'`);
    await add(36, "36 days"); await add(34, "34 days"); await add(50, "50 days");
    await rows(`select private.job_link_codes_cleanup()`);
    expect((await rows<{ a: number }>(`select $1::date - business_date a from public.token_reservations where device_key = $2 order by 1`, [b.today, device])).map((x) => x.a)).toEqual([34, 50]);
  });
});
