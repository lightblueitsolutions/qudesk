/** A corrected day is counted again by itself, however old it is (D-0324), and what the arrivals forecast expects (D-0325). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cid, closeDb } from "./helpers";
import { call, one, openBranch, rows, type OpenBranch } from "./open-branch";
import { reportDay, type ReportDay } from "./report-day";

afterAll(closeDb);
const back = async (b: OpenBranch, days: number) => (await one<{ d: string }>(`select ($1::date - $2::int)::text d`, [b.today, days])).d;
const waiting = async (b: OpenBranch) => (await rows<{ d: string }>(`select distinct business_date::text d from private.report_queue where location_id = $1 order by 1`, [b.org.locationId])).map((x) => x.d);
/** The job runs every minute: 10 runs are 10 minutes. */
const minutes = async (n: number, until: () => Promise<boolean>) => {
  for (let i = 1; i <= n; i++) { await rows(`select private.job_report_facts()`); if (await until()) return i; }
  return Infinity;
};

describe("a visit of 40 days ago is corrected", () => {
  let b: OpenBranch; let d: ReportDay; let tap: string;
  beforeAll(async () => {
    b = await openBranch("corrected");
    d = reportDay(b, await back(b, 40));
    const s = await d.shift(b.c1, b.leena, "09:00", "13:00");
    for (const from of ["09:00", "09:20"]) {
      const v = await d.visit("walk_in", b.leena, from, { out: "10:30" });
      const e = await d.entry(v, s, from, "served", { closed: "09:40" });
      await d.called(e, v, b.c1, "09:30");
      await d.served(e, v, b.c1, "09:30", "09:40");
      tap = await d.event("touch.tapped", "09:45", { counter: b.stop, visit: v });
    }
    // The day was counted long ago, and nothing is in line.
    await rows(`select private.build_report_day($1, $2)`, [b.org.locationId, d.day]);
    await rows(`delete from private.report_queue where location_id = $1`, [b.org.locationId]);
  });

  it("the report says it is updating, and shows the corrected number within 10 minutes", async () => {
    expect(await d.report("onward")).toMatchObject({ updating: 0, rows: [{ served: 2, any: 2, any_pct: 100 }] });
    await call(b.manager, "correct_event", [cid(), tap, "Tapped by mistake"]);
    expect(await waiting(b)).toEqual([d.day]);
    expect(await d.report("onward")).toMatchObject({ updating: 1, rows: [{ served: 2, any: 2 }] });
    // Another period is not touched.
    expect(await d.report("onward", { from: await back(b, 30), to: await back(b, 20) })).toMatchObject({ updating: 0 });
    expect(await minutes(10, async () => (await waiting(b)).length === 0)).toBeLessThanOrEqual(10);
    expect(await d.report("onward")).toMatchObject({ updating: 0, rows: [{ served: 2, any: 1, any_pct: 50 }] });
  });

  it("what happens today puts no day in line", async () => {
    const s = await b.shift(b.c1, b.leena, -30, 240);
    await b.walkIn(s);
    const r = await call<{ event_id: string }>(b.manager, "call_next", [cid(), b.c1, null]);
    await call(b.manager, "undo_event", [cid(), r.event_id]);
    expect(await waiting(b)).toEqual([]);
  });

  it("a service that is written down late also moves the usual time of the days after it", async () => {
    const later = reportDay(b, await back(b, 25));
    const s = await later.shift(b.c1, b.leena, "09:00", "13:00");
    const w = await later.visit("walk_in", b.leena, "09:00", { out: "10:00" });
    await later.served(await later.entry(w, s, "09:00", "served", { closed: "09:20" }), w, b.c1, "09:10", "09:20");
    await rows(`delete from private.report_queue where location_id = $1`, [b.org.locationId]);
    const v = await d.visit("walk_in", b.leena, "11:00", { out: "11:30" });
    await d.served(await d.entry(v, (await one<{ id: string }>(`select id from public.shifts where business_date = $1 and location_id = $2`, [d.day, b.org.locationId])).id, "11:00", "served", { closed: "11:20" }), v, b.c1, "11:10", "11:20");
    expect(await waiting(b)).toEqual([d.day, later.day]);
  });

  it("a day that can't be counted stays in line and stops no other", async () => {
    const [bad, good] = [await back(b, 38), await back(b, 37)];
    await rows(`delete from private.report_queue where location_id = $1`, [b.org.locationId]);
    for (const day of [bad, good]) await rows(`select private.build_report_day($1, $2)`, [b.org.locationId, day]);
    await rows(`insert into private.report_queue (location_id, business_date) values ($1, $2), ($1, $3)`, [b.org.locationId, bad, good]);
    await rows(`create function qd_test.no_day() returns trigger language plpgsql as $f$ begin if new.location_id = '${b.org.locationId}' and new.business_date = '${bad}' then raise exception 'made up'; end if; return new; end $f$`);
    await rows(`create trigger qd_no_day before insert or update on private.report_days for each row execute function qd_test.no_day()`);
    try {
      await minutes(3, async () => !(await waiting(b)).includes(good));
      expect(await waiting(b)).toEqual([bad]);
      expect(await d.report("mix", { from: bad, to: good })).toMatchObject({ updating: 1 });
    } finally {
      await rows(`drop trigger qd_no_day on private.report_days`);
      await rows(`drop function qd_test.no_day()`);
    }
  });
});

it("another clock of the branch, or a past shift that is taken away, puts the days in line that it changes", async () => {
  const b = await openBranch("newclock");
  const days = [await back(b, 30), await back(b, 20)];
  for (const d of days) await rows(`select private.build_report_day($1, $2)`, [b.org.locationId, d]);
  const clear = () => rows(`delete from private.report_queue where location_id = $1`, [b.org.locationId]);
  await clear();
  await rows(`update public.locations set name = name || '!' where id = $1`, [b.org.locationId]);
  expect(await waiting(b)).toEqual([]);
  await rows(`update public.locations set day_start_hour = 5 where id = $1`, [b.org.locationId]);
  expect(await waiting(b)).toEqual(days);
  await clear();
  await rows(`update public.locations set time_zone = 'Asia/Dubai' where id = $1`, [b.org.locationId]);
  expect(await waiting(b)).toEqual(days);
  await clear();
  // The clock of the organisation counts where the branch has none of its own.
  await rows(`update public.entities set default_time_zone = 'Europe/London' where id = $1`, [b.org.entityId]);
  expect(await waiting(b)).toEqual([]);
  await rows(`update public.locations set time_zone = null where id = $1`, [b.org.locationId]);
  await clear();
  await rows(`update public.entities set default_time_zone = 'Asia/Dubai' where id = $1`, [b.org.entityId]);
  expect(await waiting(b)).toEqual(days);

  await clear();
  const s = await reportDay(b, days[1]!).shift(b.c1, b.leena, "09:00", "13:00");
  await clear();
  await call(b.org.adminId, "cancel_shift", [cid(), s, "Never took place"]);
  expect(await waiting(b)).toEqual([days[1]]);
});

it("yesterday is stored a few minutes after it ended, so that the last press of the day is in it", async () => {
  const b = await openBranch("settled");
  const stored = async (minutesPast: number) => {
    // A made-up zone in which the business day began this many minutes ago.
    const now = await one<{ m: number }>(`select extract(hour from now() at time zone 'UTC')::int * 60 + extract(minute from now() at time zone 'UTC')::int m`);
    const behind = (((now.m - minutesPast) % 1440) + 1440) % 1440;
    await rows(`update public.locations set day_start_hour = 0, time_zone = $2 where id = $1`, [b.org.locationId, `XXX+${Math.floor(behind / 60)}:${String(behind % 60).padStart(2, "0")}`]);
    await rows(`delete from private.report_days where location_id = $1`, [b.org.locationId]);
    const { y } = await one<{ y: string }>(`select (private.business_date($1) - 1)::text y`, [b.org.locationId]);
    await rows(`insert into private.report_queue (location_id, business_date) values ($1, $2)`, [b.org.locationId, y]);
    await rows(`select private.job_report_facts()`);
    return (await one<{ n: number }>(`select count(*)::int n from private.report_days where location_id = $1 and business_date = $2`, [b.org.locationId, y])).n;
  };
  expect(await stored(2)).toBe(0);
  expect(await stored(8)).toBe(1);
});

describe("how many we expect in each hour of a shift", () => {
  const expected = (shift: string) => rows<{ h: string; booked: number; walk_ins: number }>(
    `select to_char(x.hour_start at time zone l.time_zone, 'HH24:MI') h, x.booked::float booked, x.walk_ins::float walk_ins
     from public.shifts s join public.locations l on l.id = s.location_id cross join lateral private.expected_arrivals(s.id) x where s.id = $1 order by x.hour_start`, [shift]);

  it("without a past: every booking, and the walk-in limit, spread over the shift", async () => {
    const b = await openBranch("expectnew");
    const d = reportDay(b, b.today);
    const s = await d.shift(b.c1, b.leena, "09:30", "11:30", { walkin_cap: 8 });
    for (let i = 0; i < 4; i++) await d.booking(s);
    expect(await expected(s)).toEqual([{ h: "09:00", booked: 1, walk_ins: 2 }, { h: "10:00", booked: 2, walk_ins: 4 }, { h: "11:00", booked: 1, walk_ins: 2 }]);
  });

  it("with a past: the share that usually comes, when they usually come, and the usual walk-ins", async () => {
    const b = await openBranch("expectpast");
    // Four earlier weeks: 5 booked, of whom 4 came 90 minutes after the start and 1 did not; 2 walk-ins in the first hour.
    for (const weeks of [1, 2, 3, 4]) {
      const p = reportDay(b, await back(b, 7 * weeks));
      const s = await p.shift(b.c1, b.leena, "09:00", "12:00");
      for (let i = 0; i < 4; i++) await p.visit("booking", b.leena, "10:30", { booking: await p.booking(s, { outcome: "checked_in" }), out: "11:00" });
      await p.booking(s, { outcome: "no_show" });
      for (const at of ["09:05", "09:15"]) await p.visit("walk_in", b.leena, at, { out: "10:00" });
    }
    const d = reportDay(b, b.today);
    const s = await d.shift(b.c1, b.leena, "09:00", "12:00", { walkin_cap: 50 });
    for (let i = 0; i < 10; i++) await d.booking(s);
    expect(await expected(s)).toEqual([{ h: "09:00", booked: 0, walk_ins: 2 }, { h: "10:00", booked: 8, walk_ins: 0 }, { h: "11:00", booked: 0, walk_ins: 0 }]);
  });
});
