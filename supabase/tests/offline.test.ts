/**
 * Offline check-in (06 §5, 08 phase 10 check): with the network off the desk issues 2
 * tokens from reserved numbers; when the network returns both appear in the right queue
 * with their real arrival times. Replays are idempotent and flagged for review where needed.
 * Outages that last longer are in offline-long.test.ts.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, type Org, useNoonZone } from "./helpers";

let org: Org;
let desk: string;
let manager: string;
let deskCounter: string;
let shiftL: string;
let shiftA: string;
const device = randomUUID();

const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args));
  return r.rows[0].r as T;
};
type Reserve = { business_date: string; numbers: number[]; shifts: { shift_id: string; provider: string }[] };

beforeAll(async () => {
  org = await makeOrg("offline");
  desk = await makeUser(org, "front_desk");
  manager = await makeUser(org, "branch_manager");
  const c = await db();
  await useNoonZone(org.locationId);
  const today = (await c.query(`select private.business_date($1)::text d`, [org.locationId])).rows[0].d;
  deskCounter = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Reception", type: "front_desk" }])).id;
  const c1 = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk 1", type: "service" }])).id;
  const c2 = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk 2", type: "service" }])).id;
  const leena = (await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: "Leena", target_minutes: 13, location_ids: [org.locationId] }])).id;
  const arjun = (await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: "Arjun", target_minutes: 10, location_ids: [org.locationId] }])).id;
  shiftL = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null,
    { date: today, start: "04:00", end: "23:30", counter_id: c2, provider_id: leena, prebook_cap: "10", walkin_cap: "1", walkin_block: "hard" }])).id;
  shiftA = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null,
    { date: today, start: "04:00", end: "23:30", counter_id: c1, provider_id: arjun, prebook_cap: "10", walkin_cap: "10" }])).id;
  await c.query(`update public.shifts set walkin_block = 'hard' where id = $1`, [shiftL]);
});
afterAll(closeDb);

describe("offline check-in", () => {
  let reserve: Reserve;

  it("reserves at least 20 numbers per device, topped up, never reused online", async () => {
    reserve = await call<Reserve>(desk, "reserve_tokens", [org.locationId, device]);
    expect(reserve.numbers).toHaveLength(20);
    expect(reserve.shifts.map((s) => s.provider).sort()).toEqual(["Arjun", "Leena"]);
    const again = await call<Reserve>(desk, "reserve_tokens", [org.locationId, device]);
    expect(again.numbers).toEqual(reserve.numbers);
    // An online walk-in never takes a reserved number: the desk counts on from the start (D-0344).
    const online = await call<{ token_number: number }>(desk, "walk_in", [cid(), { shift_id: shiftA, phone: "+919822200001", name: "Online", source_counter_id: deskCounter }]);
    expect(reserve.numbers).not.toContain(online.token_number);
    expect(online.token_number).toBeLessThan(Math.min(...reserve.numbers));
  });

  it("two offline tokens replay into the right queues with their real arrival times", async () => {
    const c = await db();
    const t1 = new Date(Date.now() - 25 * 60_000).toISOString();
    const t2 = new Date(Date.now() - 20 * 60_000).toISOString();
    const base = { device_key: device, business_date: reserve.business_date, source_counter_id: deskCounter, headcount: 1 };
    const id1 = cid();
    const r1 = await call<{ visit_id: string; token_number: number; review: string[] }>(desk, "offline_check_in",
      [id1, org.locationId, { ...base, token_number: reserve.numbers[0], occurred_at: t1, shift_id: shiftA, name: "Offline One", phone: "+919822200002" }]);
    const r2 = await call<{ visit_id: string; token_number: number }>(desk, "offline_check_in",
      [cid(), org.locationId, { ...base, token_number: reserve.numbers[1], occurred_at: t2, shift_id: shiftA, name: "Offline Two", phone: "+919822200003" }]);
    // A retried replay is recorded once.
    const again = await call<{ visit_id: string }>(desk, "offline_check_in",
      [id1, org.locationId, { ...base, token_number: reserve.numbers[0], occurred_at: t1, shift_id: shiftA, name: "Offline One", phone: "+919822200002" }]);
    expect(again.visit_id).toBe(r1.visit_id);
    expect(r1.review).toEqual([]);

    const q = (await c.query(
      `select v.token_number, v.checked_in_at, qe.entered_at, qe.shift_id, qe.state from public.queue_entries qe join public.visits v on v.id = qe.visit_id
       where qe.shift_id = $1 order by qe.sort_key`, [shiftA])).rows;
    // Both come ahead of the online walk-in made after them, in arrival order.
    expect(q.map((x) => x.token_number).slice(0, 2)).toEqual([r1.token_number, r2.token_number]);
    expect(new Date(q[0].checked_in_at).toISOString()).toBe(t1);
    expect(new Date(q[0].entered_at).toISOString()).toBe(t1);
    expect(q[0].state).toBe("waiting");
    const ev = (await c.query(`select client_occurred_at from public.events where visit_id = $1 and kind = 'visit.walk_in'`, [r1.visit_id])).rows[0];
    expect(new Date(ev.client_occurred_at).toISOString()).toBe(t1);
    // The reservation is spent; the device is topped up to 20 again.
    expect(await errorOf(call(desk, "offline_check_in",
      [cid(), org.locationId, { ...base, token_number: reserve.numbers[0], occurred_at: t1, shift_id: shiftA, name: "X", phone: "+919822200009" }]))).toBe("reservation_used");
    const top = await call<Reserve>(desk, "reserve_tokens", [org.locationId, device]);
    expect(top.numbers).toHaveLength(20);
    expect(top.numbers).not.toContain(reserve.numbers[0]);
  });

  it("flags a possible duplicate and a hard cap passed, and lists them for a manager", async () => {
    const base = { device_key: device, business_date: reserve.business_date, source_counter_id: deskCounter };
    await call(desk, "walk_in", [cid(), { shift_id: shiftL, phone: "+919822200004", name: "Fills the cap", source_counter_id: deskCounter }]);
    const r = await call<{ review: string[] }>(desk, "offline_check_in",
      [cid(), org.locationId, { ...base, token_number: reserve.numbers[2], occurred_at: new Date().toISOString(), shift_id: shiftL, name: "Same", phone: "+919822200004" }]);
    expect(r.review.sort()).toEqual(["past_hard_cap", "possible_duplicate"]);
    const list = await call<{ id: string; reasons: string[]; reviewed: boolean }[]>(manager, "offline_review_list", [org.locationId]);
    const flagged = list.find((x) => x.reasons.length === 2)!;
    expect(flagged.reviewed).toBe(false);
    expect(await errorOf(call(desk, "offline_review_done", [cid(), flagged.id]))).toBe("forbidden");
    await call(manager, "offline_review_done", [cid(), flagged.id]);
    const after = await call<{ id: string; reviewed: boolean }[]>(manager, "offline_review_list", [org.locationId]);
    expect(after.find((x) => x.id === flagged.id)!.reviewed).toBe(true);
  });

  it("refuses a number that this device did not hold on that day", async () => {
    const base = { device_key: device, source_counter_id: deskCounter, shift_id: shiftA, name: "Late", phone: "+919822200005" };
    expect(await errorOf(call(desk, "offline_check_in", [cid(), org.locationId, { ...base, business_date: "2026-01-01", token_number: reserve.numbers[3] }])))
      .toBe("reservation_unknown");
    expect(await errorOf(call(desk, "offline_check_in", [cid(), org.locationId, { ...base, business_date: reserve.business_date, token_number: 9999 }])))
      .toBe("reservation_unknown");
    expect(await errorOf(call(desk, "offline_check_in", [cid(), org.locationId,
      { ...base, device_key: randomUUID(), business_date: reserve.business_date, token_number: reserve.numbers[3] }]))).toBe("reservation_unknown");
  });
});
