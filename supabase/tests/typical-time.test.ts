/** The typical service time, false overruns and how full a waiting area is: one rule on every screen (D-0306 to D-0308). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cid, closeDb } from "./helpers";
import { call, one, openBranch, rows, type OpenBranch } from "./open-branch";

afterAll(closeDb);
type Counter = { stats: { typical_minutes: number; typical_source: string; median_30: number | null; median_today: number | null; target: number } };
const stats = async (b: OpenBranch) => (await call<Counter>(b.manager, "counter_view", [b.c1])).stats;
/** Services of a provider in the past: `seconds` each, `daysAgo` days ago. */
const history = async (b: OpenBranch, n: number, seconds: number, daysAgo: number, o: { low?: boolean; provider?: string } = {}) =>
  rows(`insert into public.events (entity_id, location_id, kind, occurred_at, client_event_id, counter_id, data)
    select $1, $2, 'queue.served', private.day_start_at($2, $3::date - $5::int) + interval '10 hours' + g * interval '1 minute', gen_random_uuid(), $4,
      jsonb_build_object('service_seconds', $6::int, 'provider_id', $7::text, 'low_confidence', $8::boolean, 'business_date', ($3::date - $5::int)::text)
    from generate_series(1, $9::int) g`,
  [b.org.entityId, b.org.locationId, b.today, b.c1, daysAgo, seconds, o.provider ?? b.leena, o.low ?? false, n]);

describe("the typical service time", () => {
  let b: OpenBranch;
  beforeAll(async () => { b = await openBranch("typical"); await b.shift(b.c1, b.leena, -60, 240); });

  it("is the target, and says so, until 30 visits were served", async () => {
    await history(b, 10, 300, 3);
    await history(b, 19, 300, 2);
    expect(await stats(b)).toMatchObject({ typical_minutes: 13, typical_source: "target", median_30: null });
  });

  it("is the 30-day median from the 30th served visit on, whatever the number of days", async () => {
    await history(b, 1, 300, 1);
    expect(await stats(b)).toMatchObject({ typical_minutes: 5, typical_source: "days30", median_30: 5 });
  });

  it("leaves out services under 30 seconds, over 4 times the usual, and doubtful ones", async () => {
    await history(b, 40, 20, 4);
    await history(b, 10, 1201, 4);
    await history(b, 40, 900, 4, { low: true });
    expect(await stats(b)).toMatchObject({ typical_minutes: 5, typical_source: "days30" });
  });

  it("is the same on every screen that estimates a wait", async () => {
    const minutes = async () => {
      const desk = await call<{ providers: { median_minutes: number; typical_source: string }[] }>(b.desk, "front_desk_view", [b.org.locationId, null]);
      const live = await call<{ providers: { median_min: number; typical_source: string }[] }>(b.manager, "live_view", [b.org.locationId]);
      const today = await call<{ providers: { typical_min: number; typical_source: string }[] }>(b.org.adminId, "today_summary", [b.org.locationId]);
      const hall = await one<{ id: string }>(`select id from public.halls where location_id = $1 and is_default`, [b.org.locationId]);
      const h = await call<{ columns: { median_minutes: number; typical_source: string }[] }>(b.manager, "hall_desk_view", [hall.id]);
      return [[desk.providers[0]!.median_minutes, desk.providers[0]!.typical_source], [live.providers[0]!.median_min, live.providers[0]!.typical_source],
        [today.providers[0]!.typical_min, today.providers[0]!.typical_source], [h.columns[0]!.median_minutes, h.columns[0]!.typical_source]];
    };
    expect(await minutes()).toEqual(Array(4).fill([5, "days30"]));
  });

  it("follows today's pace once 5 were served today, and the desk's strip and the report leave out the same services", async () => {
    await history(b, 5, 480, 0);
    await history(b, 6, 10, 0);
    await history(b, 6, 1500, 0);
    await history(b, 6, 60, 0, { low: true });
    expect(await stats(b)).toMatchObject({ typical_minutes: 8, typical_source: "today", median_today: 8 });
    const strip = await call<{ live: { median_minutes: number; mean_minutes: number; providers: { median_minutes: number }[] } }>(b.desk, "front_desk_lists", [b.org.locationId]);
    expect(strip.live).toMatchObject({ median_minutes: 8, mean_minutes: 8, providers: [{ median_minutes: 8 }] });
    const f = await one<{ n: number; m: number }>(`select count(*)::int n, max(seconds)::int m from private.facts_for_day($1, $2) where fact = 'service' and flag`, [b.org.locationId, b.today]);
    expect(f).toEqual({ n: 5, m: 480 });
  });

  it("without a history the target decides what is too long, live and in the report", async () => {
    await b.shift(b.c2, b.arjun, -60, 240);
    await history(b, 5, 600, 0, { provider: b.arjun });
    await history(b, 5, 2401, 0, { provider: b.arjun });
    const v = await one<{ m: number; s: string }>(`select minutes::float m, source s from private.typical_time($1, $2)`, [b.arjun, b.org.locationId]);
    expect(v).toEqual({ m: 10, s: "today" });
    const f = await one<{ n: number }>(`select count(*)::int n from private.facts_for_day($1, $2) where fact = 'service' and flag and provider_id = $3`, [b.org.locationId, b.today, b.arjun]);
    expect(f.n).toBe(5);
  });
});

it("counts the services of both branches of a provider, but only this branch for today, with a day that begins at 4", async () => {
  const b = await openBranch("twobranches");
  await rows(`update public.locations set day_start_hour = 4 where id = $1`, [b.org.locationId]);
  const { today } = await one<{ today: string }>(`select private.business_date($1)::text today`, [b.org.locationId]);
  const other = await one<{ id: string }>(`insert into public.locations (entity_id, name, location_code, day_start_hour) values ($1, 'Second', 'SEC', 4) returning id`, [b.org.entityId]);
  const there = { ...b, today, org: { ...b.org, locationId: other.id } };
  await b.shift(b.c1, b.leena, -60, 240);
  await history({ ...b, today }, 20, 300, 2);
  await history(there, 10, 300, 2);
  await history(there, 8, 60, 0);
  expect(await stats(b)).toMatchObject({ typical_minutes: 5, typical_source: "days30", median_today: null });
  await history({ ...b, today }, 5, 420, 0);
  expect(await stats(b)).toMatchObject({ typical_minutes: 7, typical_source: "today" });
  // A service that was undone no longer counts.
  await rows(`insert into public.events (entity_id, location_id, kind, client_event_id, reverses_event_id, data)
    select entity_id, location_id, 'event.undone', gen_random_uuid(), id, '{}' from public.events
    where location_id = $1 and kind = 'queue.served' and data ->> 'business_date' = $2 limit 1`, [b.org.locationId, today]);
  expect((await stats(b)).typical_source).toBe("days30");
});

describe("overrun", () => {
  type P = { provider: string; over_minutes: number; projected_finish: string | null; waiting: number };
  const both = async (b: OpenBranch) => [
    (await call<{ providers: P[] }>(b.manager, "live_view", [b.org.locationId])).providers[0]!,
    (await call<{ providers: P[] }>(b.org.adminId, "today_summary", [b.org.locationId])).providers[0]!,
  ];
  it("a shift that ended hours ago with nobody waiting shows no overrun and no finish time", async () => {
    const b = await openBranch("noover");
    await b.shift(b.c1, b.leena, -400, -200);
    for (const p of await both(b)) expect(p).toMatchObject({ waiting: 0, over_minutes: 0, projected_finish: null });
  });
  it("a visitor still at the counter keeps an ended shift from reading as finished", async () => {
    const b = await openBranch("stillthere");
    const s = await b.shift(b.c1, b.leena, -400, 5);
    await b.walkIn(s);
    const serving = async () => (await call<{ providers: { serving: boolean }[] }>(b.org.adminId, "today_summary", [b.org.locationId])).providers[0]!.serving;
    expect(await serving()).toBe(false);
    await call(b.manager, "call_next", [cid(), b.c1, null]);
    await rows(`update public.shifts set ends_at = now() - interval '5 minutes' where id = $1`, [s]);
    expect(await serving()).toBe(true);
  });
  it("somebody still waiting for it does", async () => {
    const b = await openBranch("stillover");
    const s = await b.shift(b.c1, b.leena, -400, 5);
    await b.walkIn(s);
    await rows(`update public.shifts set ends_at = now() - interval '60 minutes' where id = $1`, [s]);
    for (const p of await both(b)) {
      expect(p.waiting).toBe(1);
      expect(Number(p.over_minutes)).toBe(73);
      expect(p.projected_finish).not.toBeNull();
    }
  });
});

it("how full a waiting area is: every screen counts those who wait or are being called, nobody else", async () => {
  const b = await openBranch("full");
  const s = await b.shift(b.c1, b.leena, -60, 240);
  const [served, inService, waiting] = [await b.walkIn(s), await b.walkIn(s), await b.walkIn(s)];
  await call(b.desk, "set_headcount", [cid(), waiting.visit_id, 3]);
  await call(b.manager, "call_next", [cid(), b.c1, null]);
  await call(b.manager, "call_next", [cid(), b.c1, null]);
  await b.calledAgo(inService.queue_entry_id, 10);
  expect((await b.entry(served.queue_entry_id)).state).toBe("served");
  const desk = await call<{ halls: { occupied: number }[] }>(b.desk, "front_desk_view", [b.org.locationId, null]);
  const live = await call<{ halls: { occupied: number }[] }>(b.manager, "live_view", [b.org.locationId]);
  const today = await call<{ halls: { now: number }[] }>(b.org.adminId, "today_summary", [b.org.locationId]);
  const counter = await call<{ hall: { occupied: number } }>(b.manager, "counter_view", [b.c1]);
  expect([desk.halls[0]!.occupied, live.halls[0]!.occupied, today.halls[0]!.now, counter.hall.occupied]).toEqual([3, 3, 3, 3]);
});
