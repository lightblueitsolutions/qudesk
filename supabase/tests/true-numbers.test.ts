/** Days as they really go: a shift changed at the last minute, a visitor who leaves without a word, a call taken back (D-0320 to D-0326). */
import { afterAll, describe, expect, it } from "vitest";
import { cid, closeDb } from "./helpers";
import { auditLines, call, one, openBranch, rows, type OpenBranch } from "./open-branch";
import { forProvider, reportDay, type Row } from "./report-day";

afterAll(closeDb);
const back = async (b: OpenBranch, days: number) => (await one<{ d: string }>(`select ($1::date - $2::int)::text d`, [b.today, days])).d;
type Hour = { start: string; actual: number; expected: number | null; others: number };
type Today = Row & { hours: Hour[]; providers: Row[]; halls: { now: number; peak: number }[] };
const today = (b: OpenBranch) => call<Today>(b.org.adminId, "today_summary", [b.org.locationId]);

describe("whom we expect, when the shift changes", () => {
  // The branch's clock says between 12:00 and 13:00.
  const shift = (b: OpenBranch, id: string | null, start: string, end: string, counter: string, provider = b.leena) =>
    call<{ id: string }>(b.org.adminId, "save_shift", [cid(), b.org.locationId, id, { date: b.today, start, end, counter_id: counter, provider_id: provider, walkin_cap: 12 }]).then((r) => r.id);
  const expected = async (b: OpenBranch) => (await today(b)).hours.map((h) => h.expected);
  const report = (b: OpenBranch) => rows<{ e: number }>(`select expected::float e from private.arrivals_of($1, $2) order by hour_start`, [b.org.locationId, b.today]).then((r) => r.map((x) => x.e));

  it("another counter shortly before the start expects nobody twice", async () => {
    const b = await openBranch("expectedit");
    const s = await shift(b, null, "13:00", "16:00", b.c1);
    await rows(`select private.job_forecast_snapshot()`);
    expect(await expected(b)).toEqual([4, 4, 4]);
    await shift(b, s, "13:00", "16:00", b.c2);
    expect(await expected(b)).toEqual([4, 4, 4]);
    await rows(`select private.job_forecast_snapshot()`);
    expect([await expected(b), await report(b)]).toEqual([[4, 4, 4], [4, 4, 4]]);
  });

  it("a running shift that is changed keeps what was written down before it began", async () => {
    const b = await openBranch("expectrun");
    const s = await shift(b, null, "10:00", "13:00", b.c1);
    await rows(`delete from public.arrival_forecasts where shift_id = $1`, [s]);
    for (const h of ["10:00", "11:00", "12:00"])
      await rows(`insert into public.arrival_forecasts (entity_id, location_id, shift_id, provider_id, business_date, hour_start, booked, walk_ins) values ($1, $2, $3, $4, $5, $6, 0, 7)`,
        [b.org.entityId, b.org.locationId, s, b.leena, b.today, await reportDay(b, b.today).at(h)]);
    await shift(b, s, "10:00", "15:00", b.c2);
    // Two hours more: they have their own.
    expect(await report(b)).toEqual([7, 7, 7, 2.4, 2.4]);
  });

  it("a shift that is moved to begin at once, or made on the spot, has its expected arrivals too", async () => {
    const b = await openBranch("expectearly");
    const s = await shift(b, null, "15:00", "18:00", b.c1);
    expect(await report(b)).toEqual([]); // it begins in more than an hour: the job writes it down in time
    await shift(b, s, "12:00", "15:00", b.c1);
    expect(await report(b)).toEqual([4, 4, 4]);
    const b2 = await openBranch("expectnew");
    await shift(b2, null, "12:00", "15:00", b2.c1);
    expect(await report(b2)).toEqual([4, 4, 4]);
    // An hour that is over was never expected.
    const b3 = await openBranch("expectlate");
    await shift(b3, null, "10:00", "14:00", b3.c1);
    expect((await rows<{ h: string }>(`select to_char(hour_start at time zone private.location_tz($1), 'HH24:MI') h from private.arrivals_of($1, $2) order by 1`, [b3.org.locationId, b3.today])).map((x) => x.h)).toEqual(["12:00", "13:00"]);
  });

  it("a running shift that is given to another provider keeps the hours that were, and expects the rest for the new one", async () => {
    const b = await openBranch("expecthand");
    const d = reportDay(b, b.today);
    const s = await shift(b, null, "09:00", "15:00", b.c1);
    await rows(`delete from public.arrival_forecasts where shift_id = $1`, [s]);
    for (const h of ["09:00", "10:00", "11:00", "12:00", "13:00", "14:00"])
      await rows(`insert into public.arrival_forecasts (entity_id, location_id, shift_id, provider_id, business_date, hour_start, booked, walk_ins) values ($1, $2, $3, $4, $5, $6, 0, 7)`,
        [b.org.entityId, b.org.locationId, s, b.leena, b.today, await d.at(h)]);
    await d.visit("walk_in", b.leena, "09:20");
    await shift(b, s, "09:00", "15:00", b.c1, b.arjun);
    const by = async (p: string) => (await rows<{ e: number; a: number }>(`select expected::float e, actual a from private.arrivals_of($1, $2) where provider_id = $3 order by hour_start`, [b.org.locationId, b.today, p])).map((x) => [x.e, x.a]);
    expect(await by(b.leena)).toEqual([[7, 1], [7, 0], [7, 0], [7, 0]]);
    expect(await by(b.arjun)).toEqual([[2, 0], [2, 0]]);
  });

  const written = async (b: OpenBranch, id: string, provider: string, hours: string[], n: number) => {
    const d = reportDay(b, b.today);
    await rows(`delete from public.arrival_forecasts where shift_id = $1`, [id]);
    for (const h of hours)
      await rows(`insert into public.arrival_forecasts (entity_id, location_id, shift_id, provider_id, business_date, hour_start, booked, walk_ins) values ($1, $2, $3, $4, $5, $6, 0, $7)`,
        [b.org.entityId, b.org.locationId, id, provider, b.today, await d.at(h), n]);
  };

  it("a running shift that is moved to later keeps the hours that were, on Today and in the report, however often it moves", async () => {
    const b = await openBranch("expectmove");
    let s = await shift(b, null, "11:00", "14:00", b.c1);
    await written(b, s, b.leena, ["11:00", "12:00", "13:00"], 7);
    s = await shift(b, s, "15:00", "18:00", b.c1);
    expect([await expected(b), await report(b)]).toEqual([[7, 7, 4, 4, 4], [7, 7]]);
    s = await shift(b, s, "16:00", "19:00", b.c1);
    expect([await expected(b), await report(b)]).toEqual([[7, 7, 4, 4, 4], [7, 7]]);
    // Moved to tomorrow: the hours of today stay with today.
    const tomorrow = (await one<{ d: string }>(`select ($1::date + 1)::text d`, [b.today])).d;
    await call(b.org.adminId, "save_shift", [cid(), b.org.locationId, s, { date: tomorrow, start: "10:00", end: "12:00", counter_id: b.c1, provider_id: b.leena, walkin_cap: 12 }]);
    expect([await expected(b), await report(b)]).toEqual([[7, 7], [7, 7]]);
  });

  it("a running shift that is cut short leaves its later hours to whoever takes them", async () => {
    const b = await openBranch("expectshort");
    const s = await shift(b, null, "10:00", "16:00", b.c1);
    await written(b, s, b.leena, ["10:00", "11:00", "12:00", "13:00", "14:00", "15:00"], 2);
    await shift(b, s, "10:00", "13:00", b.c1);
    expect(await report(b)).toEqual([2, 2, 2]);
    await shift(b, null, "13:00", "16:00", b.c2);
    expect([await expected(b), await report(b)]).toEqual([[2, 2, 2, 4, 4, 4], [2, 2, 2, 4, 4, 4]]);
  });

  it("a shift that a weekly pattern makes for today has its expected arrivals too, also when it has begun", async () => {
    const b = await openBranch("expectpattern");
    const weekday = (await one<{ n: number }>(`select extract(isodow from $1::date)::int n`, [b.today])).n;
    const p = { provider_id: b.leena, counter_id: b.c1, weekday, start: "12:00", end: "15:00", walkin_cap: 12, valid_from: b.today };
    const { id } = await call<{ id: string }>(b.org.adminId, "save_shift_pattern", [cid(), b.org.locationId, null, p]);
    await rows(`select private.job_forecast_snapshot()`);
    expect(await report(b)).toEqual([4, 4, 4]);
    // The pattern can still be changed: the shift that runs stays as it is, the coming ones follow.
    await call(b.org.adminId, "save_shift_pattern", [cid(), b.org.locationId, id, { ...p, end: "16:00" }]);
    expect(await rows(`select business_date = $2::date as today, extract(epoch from ends_at - starts_at)::int / 3600 as h from public.shifts where pattern_id = $1 and status = 'active' group by 1, 2 order by 1`, [id, b.today]))
      .toEqual([{ today: false, h: 4 }, { today: true, h: 3 }]);
    expect(await report(b)).toEqual([4, 4, 4]);
  });

  it("a pattern whose shift of today begins within the hour can be changed, and a day can be closed", async () => {
    const b = await openBranch("expectsoon");
    const weekday = (await one<{ n: number }>(`select extract(isodow from $1::date)::int n`, [b.today])).n;
    const p = { provider_id: b.leena, counter_id: b.c1, weekday, start: "13:00", end: "16:00", walkin_cap: 12, valid_from: b.today };
    const { id } = await call<{ id: string }>(b.org.adminId, "save_shift_pattern", [cid(), b.org.locationId, null, p]);
    await rows(`select private.job_forecast_snapshot()`);
    await call(b.org.adminId, "save_shift_pattern", [cid(), b.org.locationId, id, { ...p, end: "15:00" }]);
    await rows(`select private.job_forecast_snapshot()`);
    expect(await expected(b)).toEqual([6, 6]);
    expect(await call(b.org.adminId, "set_closed_date", [cid(), b.org.locationId, b.today, true, "Holiday"])).toMatchObject({ removed: 1 });
    expect(await expected(b)).toEqual([]);
  });

  it("whoever usually comes early is expected once, wherever a shift that has not begun is moved", async () => {
    // Four weeks in a row: booked for 13:00, there at 12:30.
    const early = async (tag: string) => {
      const b = await openBranch(tag);
      for (const w of [7, 14, 21, 28]) {
        const d = reportDay(b, await back(b, w));
        const s = await d.shift(b.c1, b.leena, "13:00", "16:00");
        for (let i = 0; i < 3; i++) await d.visit("booking", b.leena, "12:30", { booking: await d.booking(s, { outcome: "checked_in" }), out: "15:00" });
      }
      const s = await shift(b, null, "13:00", "16:00", b.c1);
      return { b, s };
    };
    const hours = async (b: OpenBranch) => (await today(b)).hours.filter((h) => h.expected).map((h) => [new Date(h.start).getTime(), h.expected]);
    const { b, s } = await early("expectbefore");
    const d = reportDay(b, b.today);
    for (let i = 0; i < 10; i++) await d.booking(s);
    await rows(`delete from public.arrival_forecasts where shift_id = $1`, [s]);
    await rows(`select private.job_forecast_snapshot()`);
    expect(await hours(b)).toEqual([[Date.parse(await d.at("12:00")), 10]]);
    await shift(b, s, "15:00", "18:00", b.c1);
    expect(await hours(b)).toEqual([[Date.parse(await d.at("14:00")), 10]]);
    expect(await report(b)).toEqual([]);

    // Who comes without a booking, twenty minutes before the shift: the old provider is not expected to get them.
    const other = await openBranch("expectgiven");
    for (const w of [7, 14, 21, 28]) {
      const past = reportDay(other, await back(other, w));
      await past.shift(other.c1, other.leena, "13:00", "16:00");
      for (let i = 0; i < 6; i++) await past.visit("walk_in", other.leena, "12:40", { out: "15:00" });
    }
    const given = await shift(other, null, "13:00", "16:00", other.c1);
    expect((await rows<{ p: string }>(`select provider_id p from private.arrivals_of($1, $2) where expected > 0`, [other.org.locationId, other.today])).map((x) => x.p)).toEqual([other.leena]);
    const next = await shift(other, given, "13:00", "16:00", other.c1, other.arjun);
    expect(await rows(`select 1 from private.arrivals_of($1, $2) where provider_id = $3`, [other.org.locationId, other.today, other.leena])).toEqual([]);
    const again = await shift(other, next, "13:00", "16:00", other.c1);
    const tomorrow = (await one<{ d: string }>(`select ($1::date + 1)::text d`, [other.today])).d;
    await call(other.org.adminId, "save_shift", [cid(), other.org.locationId, again, { date: tomorrow, start: "10:00", end: "12:00", counter_id: other.c1, provider_id: other.leena, walkin_cap: 12 }]);
    expect([await expected(other), await report(other)]).toEqual([[], []]);
  });

  it("a running shift that is moved a few minutes and then again keeps the hour that had begun", async () => {
    const b = await openBranch("expecttwice");
    let s = await shift(b, null, "11:00", "14:00", b.c1);
    await written(b, s, b.leena, ["11:00", "12:00", "13:00"], 7);
    s = await shift(b, s, "12:59", "15:00", b.c1);
    s = await shift(b, s, "16:00", "19:00", b.c1);
    expect(await report(b)).toEqual([7, 7]);
  });

  it("another counter just before a shift at half past keeps the early hour that is over", async () => {
    const b = await openBranch("expecthalf");
    const s = await b.shift(b.c1, b.leena, 20, 200);
    await written(b, s, b.leena, ["11:00", "12:00", "13:00"], 6);
    const h = await one<{ f: string; t: string }>(`select to_char(starts_at at time zone $2, 'HH24:MI') f, to_char(ends_at at time zone $2, 'HH24:MI') t from public.shifts where id = $1`, [s, b.zone]);
    // The screen knows whole minutes: the start stays exactly as it was.
    await rows(`update public.shifts set starts_at = date_trunc('minute', starts_at), ends_at = date_trunc('minute', ends_at) where id = $1`, [s]);
    const moved = await shift(b, s, h.f, h.t, b.c2);
    expect((await report(b))[0]).toBe(6);
    // To another time: whoever comes early then comes early for that time.
    await shift(b, moved, "17:00", "19:00", b.c2);
    expect(await report(b)).toEqual([]);
  });

  describe("a weekly pattern whose coming shifts somebody already used", () => {
    const make = async (tag: string) => {
      const b = await openBranch(tag);
      const weekday = (await one<{ n: number }>(`select extract(isodow from $1::date)::int n`, [b.today])).n;
      const p = { provider_id: b.leena, counter_id: b.c1, weekday, start: "13:00", end: "16:00", walkin_cap: 12, prebook_cap: 12, valid_from: b.today };
      const { id } = await call<{ id: string }>(b.org.adminId, "save_shift_pattern", [cid(), b.org.locationId, null, p]);
      const change = (extra: Row) => call(b.org.adminId, "save_shift_pattern", [cid(), b.org.locationId, id, { ...p, ...extra }]);
      const of = (date: string) => rows<{ id: string; h: number }>(`select id, extract(epoch from ends_at - starts_at)::int / 3600 h from public.shifts where location_id = $1 and business_date = $2 and status = 'active'`, [b.org.locationId, date]);
      return { b, id, change, of };
    };

    it("a shift somebody waits for stays as it is, and the others follow", async () => {
      const { b, id, change, of } = await make("patternwait");
      const s = (await of(b.today))[0]!.id;
      const v = await b.walkIn(s);
      await change({ end: "17:00" });
      expect(await of(b.today)).toEqual([{ id: s, h: 3 }]);
      expect((await of(await back(b, -7)))[0]).toMatchObject({ h: 4 });
      expect(await call(b.org.adminId, "set_closed_date", [cid(), b.org.locationId, b.today, true, "Holiday"])).toMatchObject({ removed: 0 });
      await call(b.org.adminId, "delete_shift_pattern", [cid(), id]);
      expect([await of(b.today), await of(await back(b, -7))]).toEqual([[{ id: s, h: 3 }], []]);
      expect(await b.entry(v.queue_entry_id)).toMatchObject({ state: "waiting", closed_at: null });
    });

    it("a shift can be moved to a day that has one of the same pattern", async () => {
      const { b, id, of } = await make("patternmove");
      const [from, to] = [await back(b, -7), await back(b, -14)];
      const s = (await of(from))[0]!.id;
      await call(b.org.adminId, "save_shift", [cid(), b.org.locationId, s, { date: to, start: "08:00", end: "10:00", counter_id: b.c2, provider_id: b.arjun, walkin_cap: 12 }]);
      expect((await of(to)).map((x) => x.h).sort()).toEqual([2, 3]);
      // Gone again, so the nightly planning of other tests has nothing left to make here.
      await call(b.org.adminId, "delete_shift_pattern", [cid(), id]);
    });

    it("a shift whose only booking was cancelled follows the pattern, and the booking keeps its history", async () => {
      const { b, id, change, of } = await make("patterncancelled");
      const later = await back(b, -7);
      const s = (await of(later))[0]!.id;
      const booked = await reportDay(b, later).booking(s, { outcome: "cancelled" });
      await change({ end: "17:00" });
      const now = await of(later);
      expect(now).toEqual([{ id: expect.any(String), h: 4 }]);
      expect(now[0]!.id).not.toBe(s);
      expect(await one(`select b.outcome, s.status from public.bookings b join public.shifts s on s.id = b.shift_id where b.id = $1`, [booked])).toEqual({ outcome: "cancelled", status: "cancelled" });
      // A closed day takes it away, an opened day brings one back.
      await reportDay(b, later).booking(now[0]!.id, { outcome: "cancelled" });
      expect(await call(b.org.adminId, "set_closed_date", [cid(), b.org.locationId, later, true, "Holiday"])).toMatchObject({ removed: 1 });
      expect(await of(later)).toEqual([]);
      await call(b.org.adminId, "set_closed_date", [cid(), b.org.locationId, later, false, ""]);
      expect(await of(later)).toHaveLength(1);
      await call(b.org.adminId, "delete_shift_pattern", [cid(), id]);
      expect(await of(later)).toEqual([]);
    });
  });

  it("a cancelled shift expects nobody", async () => {
    const b = await openBranch("expectcancel");
    const s = await shift(b, null, "13:00", "16:00", b.c1);
    await rows(`select private.job_forecast_snapshot()`);
    await call(b.org.adminId, "cancel_shift", [cid(), s, "Called in sick"]);
    expect([await expected(b), await report(b)]).toEqual([[], []]);
  });

  it("Today compares the expected with those who came for the same people, and shows the others beside them", async () => {
    const b = await openBranch("expectothers");
    const d = reportDay(b, b.today);
    const s = await d.shift(b.c1, b.leena, "10:00", "12:00");
    await rows(`insert into public.arrival_forecasts (entity_id, location_id, shift_id, provider_id, business_date, hour_start, booked, walk_ins) values ($1, $2, $3, $4, $5, $6, 1, 1)`,
      [b.org.entityId, b.org.locationId, s, b.leena, b.today, await d.at("10:00")]);
    for (const p of [b.leena, b.leena, b.leena, b.arjun]) await d.visit("walk_in", p, "10:20");
    await d.visit("otc", null, "10:30");
    expect((await today(b)).hours).toEqual([expect.objectContaining({ expected: 2, actual: 3, others: 2 })]);
  });
});

describe("a visitor who leaves without a word", () => {
  it("is lost, but nobody says how long they waited", async () => {
    const b = await openBranch("silent");
    const d = reportDay(b, await back(b, 1));
    const s = await d.shift(b.c1, b.leena, "09:00", "13:00");
    const silent = await d.visit("walk_in", b.leena, "09:00");
    await d.entry(silent, s, "09:00", "waiting");
    await rows(`update public.visits set last_activity_at = checked_in_at where id = $1`, [silent]);
    // Another one is checked out at the desk after 20 minutes.
    const told = await d.visit("walk_in", b.leena, "09:10", { out: "09:30", outcome: "incomplete" });
    await d.entry(told, s, "09:10", "left", { closed: "09:30" });
    await rows(`select private.job_day_end()`);
    expect(await b.visit(silent)).toMatchObject({ status: "closed", checkout_kind: "day_end" });
    const r = await d.report("walked_out");
    expect(r).toMatchObject({ total: 2, rows: [{ hour: 9, n: 2, timed: 1, median_wait_min: 20, mean_wait_min: 20 }] });
  });

  it("a service that the nightly close ended stands in the hour it took place", async () => {
    const b = await openBranch("closedhour");
    const d = reportDay(b, await back(b, 1));
    const s = await d.shift(b.c1, b.leena, "09:00", "16:00");
    const v = await d.visit("walk_in", b.leena, "15:00");
    const e = await d.entry(v, s, "15:00", "called", { called: "15:29" });
    await rows(`update public.queue_entries set called_by_counter_id = $2 where id = $1`, [e, b.c1]);
    await rows(`update public.visits set last_activity_at = $2 where id = $1`, [v, await d.at("15:29")]);
    await d.called(e, v, b.c1, "15:29");
    await rows(`select private.job_day_end()`);
    expect((await d.facts("service")).map((x) => [x.hour, x.flag])).toEqual([[15, false]]);
  });
});

describe("who counts in the averages and among the lost", () => {
  it("a missed visitor, and one who was called and went away, are in no average wait", async () => {
    const b = await openBranch("waitrule");
    const d = reportDay(b, await back(b, 9));
    const s = await d.shift(b.c1, b.leena, "09:00", "13:00");
    const good = await d.visit("walk_in", b.leena, "09:00", { out: "09:30" });
    const ge = await d.entry(good, s, "09:00", "served", { closed: "09:20" });
    await d.called(ge, good, b.c1, "09:10"); await d.served(ge, good, b.c1, "09:10", "09:20");
    for (const state of ["missed", "left"]) {
      const v = await d.visit("walk_in", b.leena, "09:05", { out: "10:30", outcome: "incomplete" });
      await d.called(await d.entry(v, s, "09:05", state, { closed: "10:06", called: "10:05" }), v, b.c1, "10:05");
    }
    expect(forProvider(await d.report("wait"), b.leena)).toMatchObject({ n: 1, median_min: 10 });
    expect(forProvider(await d.report("lost"), b.leena)).toMatchObject({ missed: 1, walked_out: 1, total: 2 });
  });

  it("somebody was served today and is lost to nobody; a visit is lost once", async () => {
    const b = await openBranch("lostonce");
    const d = reportDay(b, await back(b, 9));
    const [sl, sa] = [await d.shift(b.c1, b.leena, "09:00", "13:00"), await d.shift(b.c2, b.arjun, "09:00", "13:00")];
    for (const state of ["missed", "left"]) {
      const v = await d.visit("walk_in", b.leena, "09:00", { out: "11:00" });
      const e = await d.entry(v, sl, "09:00", "served", { closed: "09:20" });
      await d.called(e, v, b.c1, "09:10"); await d.served(e, v, b.c1, "09:10", "09:20");
      await d.entry(v, sa, "09:20", state, { closed: "11:00" });
    }
    expect((await d.report("lost")).rows).toEqual([]);
    // Missed at one counter, then gone while waiting at the next: one lost visit, at the last one.
    const v = await d.visit("walk_in", b.leena, "10:00", { out: "11:00", outcome: "incomplete" });
    await d.entry(v, sl, "10:00", "missed", { closed: "10:30" });
    await d.entry(v, sa, "10:30", "left", { closed: "11:00" });
    expect((await d.report("lost")).rows).toEqual([expect.objectContaining({ provider_id: b.arjun, walked_out: 1, missed: 0, total: 1 })]);
  });
});

it("a waiting area that is full again after a call was taken back shows it", async () => {
  const b = await openBranch("peakback");
  const d = reportDay(b, await back(b, 4));
  const s = await d.shift(b.c1, b.leena, "06:00", "12:00");
  const one_ = await d.visit("walk_in", b.leena, "06:00", { out: "09:30" });
  const e = await d.entry(one_, s, "06:00", "served", { closed: "09:10" });
  await d.called(e, one_, b.c1, "06:20");
  await d.event("queue.moved_back", "06:22", { counter: b.c1, visit: one_, entry: e });
  await d.called(e, one_, b.c1, "09:00");
  await d.served(e, one_, b.c1, "09:00", "09:10");
  const two = await d.visit("walk_in", b.leena, "08:00", { out: "10:00", outcome: "incomplete" });
  await d.entry(two, s, "08:00", "left", { closed: "10:00" });
  // Missed: no longer in the waiting area.
  const gone = await d.visit("walk_in", b.leena, "08:10", { out: "11:00", outcome: "incomplete" });
  const g = await d.entry(gone, s, "08:10", "missed", { closed: "11:00" });
  await d.called(g, gone, b.c1, "08:12");
  await d.event("queue.missed", "08:14", { counter: b.c1, visit: gone, entry: g });
  const hall = (await one<{ id: string }>(`select id from public.halls where location_id = $1 and is_default`, [b.org.locationId])).id;
  expect((await one<{ n: number }>(`select private.hall_peak($1, $2) n`, [hall, d.day])).n).toBe(3);
  await rows(`update public.visits set status = 'undone' where id = $1`, [gone]);
  expect((await one<{ n: number }>(`select private.hall_peak($1, $2) n`, [hall, d.day])).n).toBe(2);
});

it("a provider with two shifts is one line on Today, with the shift that is running", async () => {
  const b = await openBranch("twoshifts");
  const d = reportDay(b, b.today);
  const early = await d.shift(b.c1, b.leena, "06:00", "08:00");
  await d.shift(b.c2, b.leena, "17:00", "20:00");
  const v = await d.visit("walk_in", b.leena, "06:10", { out: "06:40" });
  const e = await d.entry(v, early, "06:10", "served", { closed: "06:30" });
  await d.called(e, v, b.c1, "06:20"); await d.served(e, v, b.c1, "06:20", "06:30");
  expect((await today(b)).providers).toEqual([expect.objectContaining({ provider_id: b.leena, served: 1, median_min: 10, counter: "Desk 2", waiting: 0, over_minutes: 0 })]);
  await rows(`update public.shifts set starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' where id = $1`, [early]);
  await b.walkIn(early);
  expect((await today(b)).providers).toEqual([expect.objectContaining({ served: 1, counter: "Desk 1", waiting: 1 })]);
});

describe("displays", () => {
  const offline = async (b: OpenBranch, day: string) => (await reportDay(b, day).report("uptime")).rows.map((r) => r.offline_min);
  const dead = async (b: OpenBranch, from: string) => (await one<{ id: string }>(
    `insert into public.displays (entity_id, location_id, name, secret_hash, paired_at, last_heartbeat_at, created_at) values ($1, $2, 'Hall screen', $3, $4::timestamptz - interval '1 hour', $4, $4::timestamptz - interval '1 hour') returning id`,
    [b.org.entityId, b.org.locationId, cid(), from])).id;

  it("a dead screen that is unpaired keeps the time it was off", async () => {
    const b = await openBranch("tvunpair");
    const d = reportDay(b, await back(b, 1));
    const tv = await dead(b, await d.at("09:00"));
    expect(await offline(b, d.day)).toEqual([900]);
    await call(b.org.adminId, "display_unpair", [cid(), tv]);
    expect(await offline(b, d.day)).toEqual([900]);
  });

  it("has no line for the days on which it was not in use", async () => {
    const b = await openBranch("tvunused");
    const day = (n: number) => back(b, n);
    const tv = await dead(b, await reportDay(b, await day(6)).at("10:00"));
    const said = async (action: string, n: number, time: string) => auditLines(b.org.entityId, action, "display", tv, await reportDay(b, await day(n)).at(time));
    await said("displays.paired", 6, "09:00"); await said("displays.unpaired", 5, "12:00");
    await rows(`update public.displays set paired_at = null, last_heartbeat_at = null where id = $1`, [tv]);
    await rows(`delete from public.display_outages where display_id = $1`, [tv]);
    const used = async () => { const r: number[] = []; for (const n of [7, 6, 5, 4, 3, 2, 1]) if ((await offline(b, await day(n))).length) r.push(n); return r; };
    expect(await used()).toEqual([6, 5]);
    // Paired again later, and then removed: still the same days, and the new ones.
    await said("displays.paired", 2, "09:00");
    await rows(`update public.displays set paired_at = $2, last_heartbeat_at = now(), deleted_at = now() where id = $1`, [tv, await reportDay(b, await day(2)).at("09:00")]);
    await rows(`delete from public.display_outages where display_id = $1`, [tv]);
    expect(await used()).toEqual([6, 5, 2, 1]);
  });

  it("and so does one that is paired again, or that never answered at first", async () => {
    const b = await openBranch("tvrepair");
    const d = reportDay(b, await back(b, 1));
    const tv = await dead(b, await d.at("09:00"));
    await rows(`update public.displays set paired_at = now(), last_heartbeat_at = null where id = $1`, [tv]);
    expect(await offline(b, d.day)).toEqual([900]);
    const b2 = await openBranch("tvfirst");
    const d2 = reportDay(b2, await back(b2, 1));
    const slow = await dead(b2, await d2.at("22:00"));
    await rows(`update public.displays set last_heartbeat_at = null, paired_at = $2 where id = $1`, [slow, await d2.at("22:00")]);
    await rows(`delete from public.display_outages where display_id = $1`, [slow]);
    await rows(`update public.displays set last_heartbeat_at = now() where id = $1`, [slow]);
    expect(await offline(b2, d2.day)).toEqual([120]);
  });
});

it("another target time puts the days in line where it decides what counts", async () => {
  const b = await openBranch("newtarget");
  const d = reportDay(b, await back(b, 20));
  const s = await d.shift(b.c2, b.arjun, "09:00", "13:00");
  const v = await d.visit("walk_in", b.arjun, "09:00", { out: "10:00" });
  const e = await d.entry(v, s, "09:00", "served", { closed: "09:55" });
  await d.called(e, v, b.c2, "09:05"); await d.served(e, v, b.c2, "09:05", "09:55");
  const count = async () => { for (let i = 0; i < 3; i++) await rows(`select private.job_report_facts()`); return forProvider(await d.report("service"), b.arjun); };
  expect(await count()).toMatchObject({ n: 0, excluded: 1 });
  await call(b.org.adminId, "save_provider", [cid(), b.arjun, { name: "Arjun", target_minutes: 15, location_ids: [b.org.locationId] }]);
  expect(await d.report("service")).toMatchObject({ updating: 1 });
  expect(await count()).toMatchObject({ n: 1, excluded: 0 });
});
