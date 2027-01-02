/** Holidays for one or many branches (v8.1 §8.11, D-0460): one list, one helper, no shift on a holiday. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asCommit, as, cid, closeDb, db, errorOf, makeOrg, makeUser, roleId, type Org } from "./helpers";

let org: Org;
let locs: string[];
const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  return (await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args))).rows[0].r as T;
};
const save = (user: string, p: Record<string, unknown>, id: string | null = null) => call<{ id: string; removed: number }>(user, "save_holiday", [cid(), id, p]);
const one = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []) => (await (await db()).query(sql, args)).rows[0] as T;
const shiftsOn = async (loc: string, day: string) =>
  (await one<{ n: number }>(`select count(*)::int n from public.shifts where location_id = $1 and business_date = $2 and status = 'active'`, [loc, day])).n;
const plus = (n: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const weekday = (iso: string) => ((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
const people = async (loc: string) => {
  const counter = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), loc, null, { name: "Desk", type: "service" }])).id;
  const provider = (await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: `P ${loc.slice(0, 6)}`, location_ids: [loc] }])).id;
  return { counter, provider };
};
const pattern = (loc: string, w: { counter: string; provider: string }, day: string) =>
  call(org.adminId, "save_shift_pattern", [cid(), loc, null, { weekday: weekday(day), start: "09:00", end: "10:00", counter_id: w.counter, provider_id: w.provider, valid_from: plus(1) }]);

const work: Record<string, { counter: string; provider: string }> = {};
beforeAll(async () => {
  org = await makeOrg("holidays");
  locs = [org.locationId];
  for (const code of ["02", "03", "04"]) {
    locs.push((await call<{ id: string }>(org.adminId, "create_location", [cid(), { name: `Branch ${code}`, short_name: `B${code}`, location_code: code, phone: "+919800000001", email: "b@example.test" }])).id);
  }
  for (const l of locs) work[l] = await people(l);
});
afterAll(closeDb);

describe("holidays", () => {
  it("a holiday set for three branches: when shifts are made, none is made there on that day", async () => {
    const day = plus(10);
    const h = await save(org.adminId, { name: "Founders' day", starts_on: day, ends_on: day, location_ids: locs.slice(0, 3) });
    for (const l of locs) await pattern(l, work[l]!, day);
    expect(await Promise.all(locs.map((l) => shiftsOn(l, day)))).toEqual([0, 0, 0, 1]);
    // The nightly run makes none either, and nobody can add one by hand.
    await (await db()).query(`select private.job_generate_shifts()`);
    expect(await Promise.all(locs.map((l) => shiftsOn(l, day)))).toEqual([0, 0, 0, 1]);
    expect(await errorOf(call(org.adminId, "save_shift", [cid(), locs[0], null, { date: day, start: "15:00", end: "16:00", counter_id: work[locs[0]!]!.counter, provider_id: work[locs[0]!]!.provider }]))).toBe("date_closed");
    // Taken off the third branch, its shift comes back.
    await save(org.adminId, { name: "Founders' day", starts_on: day, ends_on: day, location_ids: locs.slice(0, 2) }, h.id);
    expect(await Promise.all(locs.map((l) => shiftsOn(l, day)))).toEqual([0, 0, 1, 1]);
    await call(org.adminId, "remove_holiday", [cid(), h.id]);
    expect(await Promise.all(locs.map((l) => shiftsOn(l, day)))).toEqual([1, 1, 1, 1]);
  });

  it("applies to every branch when none is chosen, for each day from start to end, and takes made shifts away", async () => {
    const day = plus(17);
    expect(await shiftsOn(locs[3]!, day)).toBe(1);
    const h = await save(org.adminId, { name: "Long weekend", starts_on: plus(16), ends_on: plus(18), all_locations: true });
    expect(h.removed).toBe(4);
    const rows = await as(org.adminId, (c) => c.query(`select public.closed_days($1, $2, $3) r`, [locs[3], plus(15), plus(20)]));
    expect(rows.rows[0].r).toEqual([16, 17, 18].map((n) => ({ date: plus(n), name: "Long weekend" })));
    // A branch opened later is closed too.
    const late = (await call<{ id: string }>(org.adminId, "create_location", [cid(), { name: "Late branch", short_name: "Late", phone: "+919800000001", email: "b@example.test" }])).id;
    expect((await one<{ n: string }>(`select private.holiday_on($1, $2) n`, [late, day])).n).toBe("Long weekend");
    await call(org.adminId, "remove_holiday", [cid(), h.id]);
  });

  it("a yearly holiday comes back every year, 29 February on the last day of the month", async () => {
    const h = await save(org.adminId, { name: "New year", starts_on: "2027-12-31", ends_on: "2028-01-01", repeats_yearly: true, all_locations: true });
    const on = async (d: string) => (await one<{ n: string | null }>(`select private.holiday_on($1, $2) n`, [locs[0], d])).n;
    expect(await on("2027-01-01")).toBeNull();
    for (const d of ["2027-12-31", "2028-01-01", "2031-12-31", "2032-01-01"]) expect(await on(d), d).toBe("New year");
    expect(await on("2031-12-30")).toBeNull();
    await save(org.adminId, { name: "Leap", starts_on: "2028-02-29", ends_on: "2028-02-29", repeats_yearly: true, all_locations: true });
    expect(await on("2029-02-28")).toBe("Leap");
    expect(await on("2032-02-29")).toBe("Leap");
    expect((await one<{ w: boolean }>(`select private.is_working_day($1, '2032-02-28') w`, [locs[0]])).w).toBe(true);
    await call(org.adminId, "remove_holiday", [cid(), h.id]);
  });

  it("a past holiday is read-only; a yearly one can only be stopped", async () => {
    const c = await db();
    const put = async (name: string, from: string, to: string, yearly: boolean) => (await c.query(
      `insert into public.holidays (entity_id, name, starts_on, ends_on, repeats_yearly) values ($1, $2, $3, $4, $5) returning id`, [org.entityId, name, from, to, yearly])).rows[0].id as string;
    const old = await put("Gone", plus(-5), plus(-4), false);
    expect(await errorOf(save(org.adminId, { name: "Gone", starts_on: plus(5), ends_on: plus(5), all_locations: true }, old))).toBe("holiday_past");
    expect(await errorOf(call(org.adminId, "remove_holiday", [cid(), old]))).toBe("holiday_past");
    const yearly = await put("Every year", plus(-400), plus(-400), true);
    await call(org.adminId, "remove_holiday", [cid(), yearly]);
    const next = plus(-400 + 366 * 2).slice(0, 4);
    expect((await one<{ n: string | null }>(`select private.holiday_on($1, ($2 || substr($3, 5))::date) n`, [locs[0], next, plus(-400)])).n).toBeNull();
    expect((await one<{ n: string | null }>(`select private.holiday_on($1, $2) n`, [locs[0], plus(-400)])).n).toBe("Every year");
  });

  const put = async (name: string, from: string, to: string, yearly = false, at: string[] | null = null) =>
    (await one<{ id: string }>(`insert into public.holidays (entity_id, name, starts_on, ends_on, repeats_yearly, location_ids) values ($1, $2, $3, $4, $5, $6) returning id`, [org.entityId, name, from, to, yearly, at])).id;
  const onDay = async (d: string, loc = locs[0]!) => (await one<{ n: string | null }>(`select private.holiday_on($1, $2) n`, [loc, d])).n;

  it("one that has begun keeps its past days: only the name, the last day and every year may change; taken off, it ends yesterday", async () => {
    const only = [locs[2]!];
    const h = await put("Stay closed", plus(-3), plus(3), false, only);
    const same = { name: "Stay closed", starts_on: plus(-3), ends_on: plus(3), location_ids: only };
    expect(await errorOf(save(org.adminId, { ...same, starts_on: plus(-2) }, h))).toBe("holiday_started");
    expect(await errorOf(save(org.adminId, { ...same, location_ids: [locs[2], locs[3]] }, h))).toBe("holiday_started");
    await save(org.adminId, { ...same, name: "Works", ends_on: plus(4) }, h);
    expect(await one(`select name, ends_on::text e from public.holidays where id = $1`, [h])).toEqual({ name: "Works", e: plus(4) });
    await call(org.adminId, "remove_holiday", [cid(), h]);
    expect([await onDay(plus(-3), only[0]), await onDay(plus(1), only[0])]).toEqual(["Works", null]);
    expect(await errorOf(call(org.adminId, "remove_holiday", [cid(), h]))).toBe("holiday_past");
  });

  it("a yearly one taken off while it runs is over, now and next year; a past one is stopped once", async () => {
    const h = await put("Yearly now", plus(-6), plus(2), true, [locs[2]!]);
    await call(org.adminId, "remove_holiday", [cid(), h]);
    expect([await onDay(plus(-5), locs[2]), await onDay(plus(1), locs[2]), await onDay(plus(362), locs[2])]).toEqual(["Yearly now", null, null]);
    const old = await put("Yearly old", plus(-200), plus(-200), true, [locs[2]!]);
    await call(org.adminId, "remove_holiday", [cid(), old]);
    expect(await errorOf(call(org.adminId, "remove_holiday", [cid(), old]))).toBe("holiday_past");
  });

  it("a yearly one over the end of February keeps its last day in every year", async () => {
    await put("Turn", "2028-02-27", "2028-03-01", true, [locs[3]!]);
    expect(await onDay("2029-03-01", locs[3])).toBe("Turn");
    expect(await onDay("2029-03-02", locs[3])).toBeNull();
  });

  it("nothing new starts in the past, and the same one is not saved twice", async () => {
    expect(await errorOf(save(org.adminId, { name: "Late", starts_on: plus(-2), ends_on: plus(2), all_locations: true }))).toBe("holiday_past");
    const p = { name: "Twice", starts_on: plus(35), ends_on: plus(35), location_ids: [locs[2]] };
    await save(org.adminId, p);
    expect(await errorOf(save(org.adminId, { ...p, name: "TWICE" }))).toBe("holiday_exists");
    expect(await errorOf(save(org.adminId, { ...p, location_ids: [locs[3]] }))).toBe("no error");
  });

  it("the day that counts is the branch's own, not one zone for all", async () => {
    const zone = async (loc: string, tz: string) => { await one(`update public.locations set time_zone = $2, day_start_hour = 0 where id = $1`, [loc, tz]); return (await one<{ d: string }>(`select private.business_date($1)::text d`, [loc])).d; };
    const was = await one<{ time_zone: string; day_start_hour: number }>(`select time_zone, day_start_hour from public.locations where id = $1`, [locs[2]]);
    const ahead = await zone(locs[2]!, "Pacific/Kiritimati"), behind = await zone(locs[3]!, "Pacific/Pago_Pago");
    expect(behind < ahead, "25 hours apart: always two different days").toBe(true);
    expect(await errorOf(save(org.adminId, { name: "Ahead", starts_on: behind, ends_on: behind, location_ids: [locs[2]] }))).toBe("holiday_past");
    expect(await errorOf(save(org.adminId, { name: "Behind", starts_on: behind, ends_on: behind, location_ids: [locs[3]] }))).toBe("no error");
    await one(`delete from public.holidays where entity_id = $1 and name = 'Behind'`, [org.entityId]);
    await one(`update public.locations set time_zone = $2, day_start_hour = $3 where id = any ($1)`, [[locs[2], locs[3]], was.time_zone, was.day_start_hour]);
  });

  it("a coming one cannot be moved into the past, nor made the same as another one", async () => {
    const at = { location_ids: [locs[3]] };
    const h = await save(org.adminId, { name: "Coming", starts_on: plus(41), ends_on: plus(41), ...at });
    await save(org.adminId, { name: "Other one", starts_on: plus(42), ends_on: plus(42), ...at });
    expect(await errorOf(save(org.adminId, { name: "Coming", starts_on: plus(-3), ends_on: plus(41), ...at }, h.id))).toBe("holiday_past");
    expect(await errorOf(save(org.adminId, { name: "Coming", starts_on: plus(-3), ends_on: plus(-3), repeats_yearly: true, ...at }, h.id))).toBe("holiday_past");
    expect(await errorOf(save(org.adminId, { name: "other ONE", starts_on: plus(42), ends_on: plus(42), ...at }, h.id))).toBe("holiday_exists");
    expect(await errorOf(save(org.adminId, { name: "Coming", starts_on: plus(41), ends_on: plus(41), ...at }, h.id)), "itself is not another one").toBe("no error");
  });

  it("a new yearly one does not start in the past either", async () => {
    expect(await errorOf(save(org.adminId, { name: "Long ago", starts_on: plus(-100), ends_on: plus(-100), repeats_yearly: true, location_ids: [locs[3]] }))).toBe("holiday_past");
  });

  it("a yearly one stopped while a later year's run goes on ends yesterday, and is stopped once", async () => {
    const c = await db();
    const h = (await c.query(`insert into public.holidays (entity_id, name, starts_on, ends_on, repeats_yearly, location_ids)
      values ($1, 'Third run', ($2::date - 2 - interval '2 years')::date, ($2::date + 3 - interval '2 years')::date, true, $3) returning id`, [org.entityId, plus(0), [locs[3]]])).rows[0].id as string;
    expect([await onDay(plus(-1), locs[3]), await onDay(plus(1), locs[3])]).toEqual(["Third run", "Third run"]);
    await call(org.adminId, "remove_holiday", [cid(), h]);
    expect([await onDay(plus(-1), locs[3]), await onDay(plus(0), locs[3]), await onDay(plus(1), locs[3]), await onDay(plus(366), locs[3])]).toEqual(["Third run", null, null, null]);
    expect(await errorOf(call(org.adminId, "remove_holiday", [cid(), h]))).toBe("holiday_past");
  });

  it("with branches in two zones, a day that is over at one of them stays closed there", async () => {
    const zone = async (loc: string, tz: string) => { await one(`update public.locations set time_zone = $2, day_start_hour = 0 where id = $1`, [loc, tz]); return (await one<{ d: string }>(`select private.business_date($1)::text d`, [loc])).d; };
    const was = await one<{ time_zone: string; day_start_hour: number }>(`select time_zone, day_start_hour from public.locations where id = $1`, [locs[2]]);
    await zone(locs[2]!, "Pacific/Kiritimati"); const behind = await zone(locs[3]!, "Pacific/Pago_Pago");
    const both = [locs[2]!, locs[3]!], add = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
    try {
      const h = await put("Two zones", behind, add(behind, 5), false, both);
      expect(await errorOf(save(org.adminId, { name: "Two zones", starts_on: add(behind, 1), ends_on: add(behind, 5), location_ids: both }, h))).toBe("holiday_started");
      const list = (await as(org.adminId, (c) => c.query(`select public.list_holidays() r`))).rows[0].r as { id: string; started: boolean }[];
      expect(list.find((x) => x.id === h)?.started).toBe(true);
      await call(org.adminId, "remove_holiday", [cid(), h]);
      const left = await one(`select starts_on::text s, ends_on::text < $2 ended, ends_on::text >= $3 kept from public.holidays where id = $1`, [h, add(behind, 3), behind]);
      expect(left, "what was over at the branch ahead is still there").toEqual({ s: behind, ended: true, kept: true });
    } finally {
      await one(`update public.locations set time_zone = $2, day_start_hour = $3 where id = any ($1)`, [both, was.time_zone, was.day_start_hour]);
    }
  });

  it("a holiday of today for branches in two zones comes off where the day still runs, and stays where it is over", async () => {
    const zone = async (loc: string, tz: string) => { await one(`update public.locations set time_zone = $2, day_start_hour = 0 where id = $1`, [loc, tz]); return (await one<{ d: string }>(`select private.business_date($1)::text d`, [loc])).d; };
    const was = await one<{ time_zone: string; day_start_hour: number }>(`select time_zone, day_start_hour from public.locations where id = $1`, [locs[2]]);
    await zone(locs[2]!, "Pacific/Kiritimati"); const behind = await zone(locs[3]!, "Pacific/Pago_Pago");
    const both = [locs[2]!, locs[3]!];
    try {
      const h = await save(org.adminId, { name: "Half over", starts_on: behind, ends_on: behind, location_ids: both });
      await call(org.adminId, "remove_holiday", [cid(), h.id]);
      expect(await one(`select location_ids from public.holidays where id = $1`, [h.id])).toEqual({ location_ids: [locs[2]] });
      expect(await errorOf(call(org.adminId, "remove_holiday", [cid(), h.id]))).toBe("holiday_past");
    } finally {
      await one(`update public.locations set time_zone = $2, day_start_hour = $3 where id = any ($1)`, [both, was.time_zone, was.day_start_hour]);
    }
  });

  it("taken off for branches in two zones, each branch keeps only the days that are over there", async () => {
    const zone = async (loc: string, tz: string) => { await one(`update public.locations set time_zone = $2, day_start_hour = 0 where id = $1`, [loc, tz]); return (await one<{ d: string }>(`select private.business_date($1)::text d`, [loc])).d; };
    const was = await one<{ time_zone: string; day_start_hour: number }>(`select time_zone, day_start_hour from public.locations where id = $1`, [locs[2]]);
    const ahead = await zone(locs[2]!, "Pacific/Kiritimati"), behind = await zone(locs[3]!, "Pacific/Pago_Pago");
    const both = [locs[2]!, locs[3]!], c = await db();
    const add = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
    const add2 = async (name: string, from: string, to: string, yearsAgo: number) => (await c.query(`insert into public.holidays (entity_id, name, starts_on, ends_on, repeats_yearly, location_ids)
      values ($1, $2, ($3::date - make_interval(years => $5))::date, ($4::date - make_interval(years => $5))::date, $5 > 0, $6) returning id`, [org.entityId, name, from, to, yearsAgo, both])).rows[0].id as string;
    /** Is this holiday on, on these days: first at the branch ahead, then at the one behind. */
    const on = async (name: string, ...days: string[]) => (await c.query(`select array(select exists (select 1 from private.holidays_at(l, d, d) h where h.name = $1) from unnest($3::uuid[]) l, unnest($2::date[]) d order by array_position($3, l), d) r`, [name, days, both])).rows[0].r as boolean[];
    try {
      // A yearly one of an earlier year: its day is over ahead and still runs behind.
      const yearly = await add2("Each year", behind, behind, 2);
      await call(org.adminId, "remove_holiday", [cid(), yearly]);
      expect(await on("Each year", behind, add(behind, 365), add(behind, 366))).toEqual([true, false, false, false, false, false]);
      expect(await errorOf(call(org.adminId, "remove_holiday", [cid(), yearly]))).toBe("holiday_past");
      // One that is not on today at either of them ends at both alike, and stays one line in the list.
      const quiet = await add2("Quiet", add(behind, -40), add(behind, -39), 2);
      await call(org.adminId, "remove_holiday", [cid(), quiet]);
      expect((await c.query(`select location_ids l from public.holidays where name = 'Quiet' and entity_id = $1`, [org.entityId])).rows).toEqual([{ l: both }]);
      // Several days that begin today behind: nothing of it is over there, one press takes all of it off.
      const long = await add2("Long", behind, add(behind, 5), 0);
      await call(org.adminId, "remove_holiday", [cid(), long]);
      expect(await on("Long", behind, ahead)).toEqual([true, false, false, false]);
      // Begun at both: both keep their own past days.
      const begun = await add2("Begun", add(behind, -2), add(behind, 5), 0);
      await call(org.adminId, "remove_holiday", [cid(), begun]);
      expect(await on("Begun", add(behind, -1), behind, ahead)).toEqual([true, true, false, true, false, false]);
      expect((await c.query(`select ends_on::text e from public.holidays where name = 'Begun' and entity_id = $1 order by 1`, [org.entityId])).rows.map((r) => r.e)).toEqual([add(behind, -1), add(ahead, -1)]);
    } finally {
      await one(`update public.locations set time_zone = $2, day_start_hour = $3 where id = any ($1)`, [both, was.time_zone, was.day_start_hour]);
      await c.query(`delete from public.holidays where name in ('Each year', 'Quiet', 'Long', 'Begun') and entity_id = $1`, [org.entityId]);
    }
  });

  it("the older website cannot close a day that is over", async () => {
    expect(await errorOf(call(org.adminId, "set_closed_date", [cid(), locs[3], plus(-20), true, "x"]))).toBe("holiday_past");
  });

  it("a branch that went inactive does not lock a holiday for the manager of the others", async () => {
    const gone = (await call<{ id: string }>(org.adminId, "create_location", [cid(), { name: "Gone branch", short_name: "Gone", phone: "+919800000001", email: "b@example.test" }])).id;
    const mgr = await makeUser(org, "branch_manager", [locs[2]!]);
    const h = await save(org.adminId, { name: "Shared", starts_on: plus(37), ends_on: plus(37), location_ids: [locs[2], gone] });
    await one(`update public.locations set deleted_at = now() where id = $1`, [gone]);
    const list = (await as(mgr, (c) => c.query(`select public.list_holidays() r`))).rows[0].r as { id: string; may_change: boolean; location_ids: string[] }[];
    expect(list.find((x) => x.id === h.id)).toMatchObject({ may_change: true, location_ids: [locs[2]] });
  });

  it("refuses an end before the start, a missing or long name and no branch at all", async () => {
    const bad = async (p: Record<string, unknown>) => errorOf(save(org.adminId, { name: "X", starts_on: plus(30), ends_on: plus(30), all_locations: true, ...p }));
    expect(await bad({ ends_on: plus(29) })).toBe("invalid_dates");
    expect(await bad({ name: "" })).toBe("invalid_name");
    expect(await bad({ name: "x".repeat(81) })).toBe("invalid_name");
    expect(await bad({ all_locations: false, location_ids: [] })).toBe("locations_required");
    expect(await bad({ starts_on: "never" })).toBe("invalid_date");
  });

  it("someone with some branches changes only holidays of those branches", async () => {
    const mgr = await makeUser(org, "branch_manager", [locs[0]!]);
    const day = plus(40);
    expect(await errorOf(save(mgr, { name: "Mine", starts_on: day, ends_on: day, location_ids: [locs[0]] }))).toBe("no error");
    expect(await errorOf(save(mgr, { name: "Not mine", starts_on: day, ends_on: day, location_ids: [locs[0], locs[1]] }))).toBe("location_forbidden");
    expect(await errorOf(save(mgr, { name: "All", starts_on: day, ends_on: day, all_locations: true }))).toBe("location_forbidden");
    const wide = await save(org.adminId, { name: "Wide", starts_on: plus(41), ends_on: plus(41), location_ids: [locs[0], locs[1]] });
    expect(await errorOf(save(mgr, { name: "Wide", starts_on: plus(41), ends_on: plus(41), location_ids: [locs[0]] }, wide.id))).toBe("location_forbidden");
    expect(await errorOf(call(mgr, "remove_holiday", [cid(), wide.id]))).toBe("location_forbidden");
    const far = await save(org.adminId, { name: "Far", starts_on: plus(42), ends_on: plus(42), location_ids: [locs[1]] });
    const seen = (await as(mgr, (c) => c.query(`select id from public.holidays`))).rows.map((r) => r.id);
    expect(seen).toContain(wide.id);
    expect(seen).not.toContain(far.id);
    await (await db()).query(`delete from public.role_permissions where role_id = $1 and permission_key = 'holidays.manage'`, [await roleId(org.entityId, "branch_manager")]);
    expect(await errorOf(save(mgr, { name: "Mine", starts_on: day, ends_on: day, location_ids: [locs[0]] }))).toBe("forbidden");
  });

  it("copies last year's holidays to the days still to come, once", async () => {
    const c = await db();
    const year = Number(plus(0).slice(0, 4)) + 1;
    await c.query(`insert into public.holidays (entity_id, name, starts_on, ends_on, location_ids) values ($1, 'Harvest', $2, $3, $4)`,
      [org.entityId, `${year - 1}-12-30`, `${year - 1}-12-31`, [locs[1]]]);
    expect((await call<{ copied: number }>(org.adminId, "copy_holidays", [cid(), year])).copied).toBeGreaterThan(0);
    const got = await one(`select starts_on::text s, ends_on::text e, location_ids l from public.holidays where entity_id = $1 and name = 'Harvest' and starts_on >= $2`, [org.entityId, `${year}-01-01`]);
    expect(got).toEqual({ s: `${year}-12-30`, e: `${year}-12-31`, l: [locs[1]] });
    expect((await call<{ copied: number }>(org.adminId, "copy_holidays", [cid(), year])).copied).toBe(0);
  });

  it("copies per branch: what one branch already has does not hold back another, and a name used often goes by its day", async () => {
    const o = await makeOrg("copyhol");
    const second = (await call<{ id: string }>(o.adminId, "create_location", [cid(), { name: "Two", short_name: "Two", phone: "+919800000001", email: "b@example.test" }])).id;
    const year = Number(plus(0).slice(0, 4)) + 1;
    const row = (name: string, day: string, at: string[] | null) => one(`insert into public.holidays (entity_id, name, starts_on, ends_on, location_ids) values ($1, $2, $3, $3, $4)`, [o.entityId, name, day, at]);
    await row("Feast", `${year - 1}-12-30`, null);
    await row("Feast", `${year}-12-12`, [o.locationId]);
    await row("Closed", `${year - 1}-12-29`, null);
    await row("Closed", `${year - 1}-12-31`, null);
    await row("Closed", `${year}-12-29`, null);
    expect(await call(o.adminId, "copy_holidays", [cid(), year])).toMatchObject({ copied: 2, skipped: 1 });
    const { rows } = await (await db()).query(`select name, starts_on::text d, location_ids l from public.holidays where entity_id = $1 and starts_on in ($2, $3) order by name`, [o.entityId, `${year}-12-30`, `${year}-12-31`]);
    expect(rows).toEqual([{ name: "Closed", d: `${year}-12-31`, l: null }, { name: "Feast", d: `${year}-12-30`, l: [second] }]);
  });

  it("an uploaded list is checked first and saved whole or not at all", async () => {
    const rows = [
      { name: "Sheet one", starts_on: plus(60), ends_on: "", repeats: "yes", applies_to: "All" },
      { name: "Sheet two", starts_on: plus(61), ends_on: plus(62), repeats: "", applies_to: "01; 02" },
    ];
    const check = await call<{ ok: boolean; saved: number; rows: { name: string; locations: string[] | null }[] }>(org.adminId, "import_holidays", [cid(), JSON.stringify(rows), true]);
    expect(check).toMatchObject({ ok: true, saved: 0 });
    expect(check.rows.map((r) => r.locations)).toEqual([null, ["01", "02"]]);
    expect((await one<{ n: number }>(`select count(*)::int n from public.holidays where name like 'Sheet%'`)).n).toBe(0);
    const bad = await call<{ ok: boolean; errors: unknown[] }>(org.adminId, "import_holidays", [cid(), JSON.stringify([...rows, { name: "", starts_on: "x", applies_to: "99" }]), false]);
    expect(bad).toEqual({ ok: false, errors: [{ row: 3, column: "name", problem: "invalid_name" }] });
    expect(await call(org.adminId, "import_holidays", [cid(), JSON.stringify(rows), false])).toMatchObject({ ok: true, saved: 2 });
    expect((await one<{ n: number }>(`select count(*)::int n from public.holidays where name like 'Sheet%'`)).n).toBe(2);
  });

  it("the older website still closes and opens one day of one branch", async () => {
    const day = plus(50);
    await call(org.adminId, "set_closed_date", [cid(), locs[2], day, true, "Stocktaking"]);
    expect((await one<{ n: string }>(`select private.holiday_on($1, $2) n`, [locs[2], day])).n).toBe("Stocktaking");
    expect((await one<{ n: string | null }>(`select private.holiday_on($1, $2) n`, [locs[1], day])).n).toBeNull();
    await call(org.adminId, "set_closed_date", [cid(), locs[2], day, false, ""]);
    expect((await one<{ n: string | null }>(`select private.holiday_on($1, $2) n`, [locs[2], day])).n).toBeNull();
    const wide = await save(org.adminId, { name: "Both", starts_on: day, ends_on: day, location_ids: [locs[1], locs[2]] });
    // It reads its own table: what is planned shows there too, and a shared day is not opened for one branch.
    expect((await one<{ n: number }>(`select count(*)::int n from public.closed_dates where date = $1 and location_id = any ($2)`, [day, locs])).n).toBe(2);
    expect(await errorOf(call(org.adminId, "set_closed_date", [cid(), locs[2], day, false, ""]))).toBe("holiday_shared");
    await call(org.adminId, "remove_holiday", [cid(), wide.id]);
    expect((await one<{ n: number }>(`select count(*)::int n from public.closed_dates where date = $1`, [day])).n).toBe(0);
  });
});
