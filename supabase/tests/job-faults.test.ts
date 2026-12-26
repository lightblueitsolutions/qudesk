/**
 * One bad record never stops a scheduled job for everyone else (D-0258): it is skipped, written
 * down and raised as an alarm, and the rest of the work is done.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asCommit, cid, closeDb, db, makeOrg, makeUser, type Org } from "./helpers";

let a: Org;
let b: Org;
const sql = async (q: string, args: unknown[] = []) => (await (await db()).query(q, args)).rows;

/** A visit left open since yesterday, made by the walk-in function of its own organisation. */
async function leftOpen(org: Org): Promise<string> {
  const admin = <T>(fn: string, args: unknown[]) => asCommit(org.adminId, async (c) =>
    (await c.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as r`, args)).rows[0].r as T);
  const desk = (await admin<{ id: string }>("save_counter", [cid(), org.locationId, null, { name: `Desk ${cid().slice(0, 4)}`, type: "service" }])).id;
  const prov = (await admin<{ id: string }>("save_provider", [cid(), null, { name: "Arjun", location_ids: [org.locationId] }])).id;
  const [shift] = await sql(
    `insert into public.shifts (entity_id, location_id, provider_id, counter_id, queue_id, hall_id, business_date, starts_at, ends_at)
     select $1, $2, $3, $4, qc.queue_id, (select h.id from public.halls h where h.location_id = $2 limit 1), private.business_date($2), now() - interval '1 hour', now() + interval '1 hour'
     from public.queue_counters qc where qc.counter_id = $4 returning id`,
    [org.entityId, org.locationId, prov, desk]);
  const w = await admin<{ visit_id: string }>("walk_in", [cid(), { shift_id: shift.id, name: "Meera Iyer", no_mobile: true }]);
  await sql(`update public.visits set business_date = business_date - 1, checked_in_at = now() - interval '30 hours', last_activity_at = now() - interval '26 hours' where id = $1`, [w.visit_id]);
  return w.visit_id;
}
const status = async (id: string) => (await sql(`select status from public.visits where id = $1`, [id]))[0].status as string;
const alarms = () => sql(`select * from private.alarms where kind = 'job_item' and cleared_at is null order by id`);
const forget = () => sql(`delete from private.alarms`);
/** The alarm was last raised 16 minutes ago, so its record is due for another try. */
const wait = (key: string) => sql(`update private.alarms set last_at = now() - interval '16 minutes' where key = $1`, [key]);

/** Makes one row of a table refuse every change, the way a damaged record would. */
async function damage(table: string, id: string | string[], how = "raise exception ''damaged record of +919811199999''") {
  await sql(`create or replace function private.test_damage() returns trigger language plpgsql as 'begin ${how}; return new; end'`);
  await sql(`create trigger test_damage before update on public.${table} for each row when (old.id = any ('{${[id].flat().join()}}'::uuid[])) execute function private.test_damage()`);
}
const repair = (table: string) => sql(`drop trigger if exists test_damage on public.${table}`);

beforeAll(async () => {
  a = await makeOrg("faulta");
  b = await makeOrg("faultb");
  // Another file may have raised an alarm on purpose: these tests count their own, whatever ran before.
  await forget();
});
afterAll(async () => {
  await repair("visits");
  await repair("contacts");
  for (const x of ["bookings", "displays", "users"]) await repair(x);
  await sql(`drop function if exists private.test_damage()`);
  await closeDb();
});

describe("the nightly close", () => {
  it("skips one faulty visit, closes every other one and raises one alarm", async () => {
    const bad = await leftOpen(a);
    const good = await leftOpen(a);
    const other = await leftOpen(b);
    const key = `day_end:${bad}`;
    await damage("visits", bad);
    await sql(`select private.job_minute()`);
    expect([await status(bad), await status(good), await status(other)]).toEqual(["open", "closed", "closed"]);

    const open = await alarms();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ key, times: 1, emailed_at: null });
    expect(open[0].detail).toMatchObject({ job: "day_end", item: bad, organisation: a.orgNumber });
    // Written down without the text of the record itself: only the kind of error.
    const [log] = await sql(`select error from private.job_failures where job = 'day_end' order by id desc limit 1`);
    expect(log.error).toBe(`${bad} P0001`);
    expect(JSON.stringify([open, log])).not.toMatch(/98111|damaged/);

    // The next minute does not try it again, and writes nothing more.
    await sql(`select private.job_minute()`);
    expect((await alarms())[0].times).toBe(1);

    // A quarter of an hour later it is tried again; once it is well, it closes and the alarm ends.
    await wait(key);
    await sql(`select private.job_minute()`);
    expect((await alarms())[0].times).toBe(2);
    await repair("visits");
    await wait(key);
    await sql(`select private.job_minute()`);
    expect(await status(bad)).toBe("closed");
    expect(await alarms()).toHaveLength(0);
  });

  it("visits that hang cost one run each, and everyone else is closed in the next minute", async () => {
    const bad = [await leftOpen(a), await leftOpen(a)];
    const other = await leftOpen(b);
    await damage("visits", bad, "perform pg_sleep(3)");
    try {
      await sql(`set statement_timeout = '700ms'`);
      const minutes: number[] = [];
      for (let i = 0; i < 3; i++) {
        const t = Date.now();
        await sql(`select private.job_minute()`);
        minutes.push(Date.now() - t);
      }
      // One time limit for each run: a second slow record never gets a run without a limit.
      expect(Math.max(...minutes)).toBeLessThan(2500);
      expect([await status(bad[0]!), await status(bad[1]!), await status(other)]).toEqual(["open", "open", "closed"]);
      expect((await alarms()).map((x) => x.key).sort()).toEqual(bad.map((x) => `day_end:${x}`).sort());
      expect((await alarms())[0].detail).toMatchObject({ wait: true });
    } finally {
      await sql(`set statement_timeout = 0`);
      await repair("visits");
      await forget();
    }
    await sql(`select private.job_minute()`);
    expect([await status(bad[0]!), await status(bad[1]!)]).toEqual(["closed", "closed"]);
  });

  it("a nightly job that ran out of time goes on a few minutes later without the slow record", async () => {
    const old = [await makeUser(a, "front_desk"), await makeUser(a, "front_desk"), await makeUser(b, "front_desk"), await makeUser(b, "front_desk")];
    await sql(`update public.users set status = 'deactivated', deactivated_at = now() - interval '13 months' where id = any($1)`, [old]);
    const freed = async () => (await sql(`select id from public.users where id = any($1) and username like 'freed-%'`, [old])).map((x) => x.id as string);
    await damage("users", old.slice(0, 3), "perform pg_sleep(3)");
    try {
      await sql(`set statement_timeout = '700ms'`);
      await sql(`select private.job_free_usernames()`);
      for (let i = 0; i < 4; i++) await sql(`select private.job_again()`);
      expect(await freed()).toEqual([old[3]]);
      expect(await sql(`select job from private.jobs_unfinished`)).toEqual([]);
      expect(await alarms()).toHaveLength(3);
    } finally {
      await sql(`set statement_timeout = 0`);
      await repair("users");
      await forget();
    }
    await sql(`select private.job_free_usernames()`);
    expect(await freed()).toHaveLength(4);
  });

  it("one location with an impossible setting does not stop the others", async () => {
    const mine = await leftOpen(a);
    const other = await leftOpen(b);
    const [{ time_zone: zone }] = await sql(`select time_zone from public.locations where id = $1`, [a.locationId]) as [{ time_zone: string | null }];
    await sql(`update public.locations set time_zone = 'Nowhere/Never' where id = $1`, [a.locationId]);
    try {
      await sql(`select private.job_minute()`);
      expect([await status(mine), await status(other)]).toEqual(["open", "closed"]);
      expect((await alarms()).map((x) => x.key)).toContain(`day_end:${a.locationId}`);
    } finally {
      await sql(`update public.locations set time_zone = $2 where id = $1`, [a.locationId, zone]);
      await forget();
    }
    await sql(`select private.job_minute()`);
    expect(await status(mine)).toBe("closed");
  });

  it("skips one faulty booking and still marks the others as no-shows", async () => {
    const booking = async (org: Org) => {
      const visit = await leftOpen(org);
      const [s] = await sql(`select s.* from public.shifts s where s.location_id = $1 order by s.created_at desc limit 1`, [org.locationId]);
      const [p] = await sql(`select person_id from public.visits where id = $1`, [visit]);
      const [r] = await sql(
        `insert into public.bookings (entity_id, location_id, reference, ref_year, person_id, shift_id, provider_id, business_date, bracket_start, source_kind, no_mobile)
         values ($1, $2, $3, 2026, $4, $5, $6, current_date - 2, now() - interval '2 days', 'counter', true) returning id`,
        [org.entityId, org.locationId, `T${cid().slice(0, 6)}`, p.person_id, s.id, s.provider_id]);
      return r.id as string;
    };
    const bad = await booking(a);
    const good = await booking(b);
    await damage("bookings", bad);
    try {
      await sql(`select private.job_minute()`);
      const rows = await sql(`select id, status from public.bookings where id = any($1)`, [[bad, good]]);
      expect(Object.fromEntries(rows.map((r) => [r.id, r.status]))).toEqual({ [bad]: "booked", [good]: "closed" });
      expect((await alarms()).map((x) => x.key)).toEqual([`day_end:${bad}`]);
    } finally {
      await repair("bookings");
      await forget();
    }
  });
});

describe("the nightly cleaning", () => {
  it("writes down a contact it could not clear and clears the others", async () => {
    const old = async (org: Org, phone: string) => (await sql(
      `insert into public.contacts (entity_id, phone_e164, created_at) values ($1, $2, now() - interval '4 years') returning id`, [org.entityId, phone]))[0].id as string;
    const bad = await old(a, "+919811100901");
    const good = await old(a, "+919811100902");
    const other = await old(b, "+919811100903");
    await damage("contacts", bad);
    try {
      await sql(`select private.job_retention()`);
      const left = await sql(`select id from public.contacts where id = any($1) and phone_e164 is not null`, [[bad, good, other]]);
      expect(left.map((x) => x.id)).toEqual([bad]);
      expect((await alarms()).map((x) => x.key)).toEqual([`retention:${bad}`]);
    } finally {
      await repair("contacts");
      await forget();
    }
  });

  it("keeps the scheduler's log to 14 days", async () => {
    await sql(`create schema cron`);
    try {
      await sql(`create table cron.job_run_details (runid bigint, start_time timestamptz, end_time timestamptz)`);
      await sql(`insert into cron.job_run_details values (1, now() - interval '15 days', now() - interval '15 days'), (2, now() - interval '13 days', now() - interval '13 days')`);
      await sql(`insert into private.job_failures (job, error, failed_at) values ('old', 'x', now() - interval '91 days')`);
      await sql(`select private.job_clean_logs()`);
      expect((await sql(`select runid::int r from cron.job_run_details`)).map((x) => x.r)).toEqual([2]);
      expect(await sql(`select 1 from private.job_failures where job = 'old'`)).toHaveLength(0);
    } finally {
      await sql(`drop schema cron cascade`);
    }
  });
});

describe("every other job", () => {
  const oneBad = async (job: string, key: string) => {
    await sql(`select private.job_${job}()`);
    expect((await alarms()).map((x) => x.key)).toEqual([`${job}:${key}`]);
  };

  it("the automatic checkout skips one visit", async () => {
    const bad = await leftOpen(a);
    const good = await leftOpen(b);
    for (const v of [bad, good]) {
      await sql(`update public.queue_entries set closed_at = now(), state = 'served' where visit_id = $1`, [v]);
      await sql(`select private.write_event(v.entity_id, v.location_id, 'touch.tapped', gen_random_uuid(), '{}', null, v.id) from public.visits v where v.id = $1`, [v]);
      await sql(`alter table public.events disable trigger user`);
      await sql(`update public.events set occurred_at = now() - interval '9 hours' where visit_id = $1`, [v]);
      await sql(`alter table public.events enable trigger user`);
    }
    await damage("visits", bad);
    try {
      await oneBad("idle_checkout", bad);
      expect([await status(bad), await status(good)]).toEqual(["open", "closed"]);
    } finally {
      await repair("visits");
      await forget();
      await sql(`select private.job_idle_checkout()`);
    }
  });

  it("the TV check skips one TV", async () => {
    const tv = async (org: Org) => (await sql(
      `insert into public.displays (entity_id, location_id, name, secret_hash, paired_at) values ($1, $2, 'TV', $3, now() - interval '1 hour') returning id`, [org.entityId, org.locationId, cid()]))[0].id as string;
    const bad = await tv(a);
    const good = await tv(b);
    await damage("displays", bad);
    try {
      await oneBad("display_health", bad);
      expect((await sql(`select offline_alerted_at is not null as told from public.displays where id = any($1) order by id = $2`, [[bad, good], good])).map((x) => x.told)).toEqual([false, true]);
    } finally {
      await repair("displays");
      await forget();
      await sql(`update public.displays set deleted_at = now() where id = any($1)`, [[bad, good]]);
    }
  });

  it("the clean-up of old usernames skips one user", async () => {
    const old = [await makeUser(a, "front_desk"), await makeUser(b, "front_desk")];
    await sql(`update public.users set status = 'deactivated', deactivated_at = now() - interval '13 months' where id = any($1)`, [old]);
    await damage("users", old[0]!);
    try {
      await oneBad("free_usernames", old[0]!);
      expect((await sql(`select username from public.users where id = $1`, [old[1]]))[0].username).toMatch(/^freed-/);
    } finally {
      await repair("users");
      await forget();
    }
  });

  it.each(["report_facts", "generate_shifts"])("%s skips one location", async (job) => {
    const zones = await sql(`select id, time_zone from public.locations where id = $1`, [a.locationId]);
    for (const o of [a, b]) await sql(
      `insert into public.shift_patterns (entity_id, location_id, provider_id, counter_id, hall_id, weekday, start_time, end_time, valid_from)
       select entity_id, location_id, provider_id, counter_id, hall_id, 1, '09:00', '10:00', current_date from public.shifts where location_id = $1 limit 1`, [o.locationId]);
    await sql(`update public.locations set time_zone = 'Nowhere/Never' where id = $1`, [a.locationId]);
    const count = async () => Number((await sql(job === "report_facts" ? `select count(*) n from private.report_days where location_id = $1` : `select count(*) n from public.shifts where location_id = $1`, [b.locationId]))[0].n);
    const before = await count();
    try {
      await sql(`select private.job_${job}()`);
      expect((await alarms()).map((x) => x.key)).toEqual([`${job}:${a.locationId}`]);
      expect(await count()).toBeGreaterThan(before);
    } finally {
      await sql(`update public.locations set time_zone = $2 where id = $1`, [a.locationId, zones[0].time_zone]);
      const made = await sql(`select id from public.shift_patterns where location_id = any($1)`, [[a.locationId, b.locationId]]);
      await sql(`delete from public.shifts where pattern_id = any($1)`, [made.map((x) => x.id)]);
      await sql(`delete from public.shift_patterns where id = any($1)`, [made.map((x) => x.id)]);
      await forget();
    }
  });

  it("a faulty shift pattern is reported, and the other patterns still make their shifts", async () => {
    const add = (caps: string, start: string) => sql(
      `insert into public.shift_patterns (entity_id, location_id, provider_id, counter_id, hall_id, weekday, start_time, end_time, valid_from, caps)
       select entity_id, location_id, provider_id, counter_id, hall_id, 2, $2::time, $2::time + interval '1 hour', current_date, $3::jsonb from public.shifts where location_id = $1 limit 1 returning id`,
      [a.locationId, start, caps]);
    const [bad] = await add('{"walkin_cap": "many"}', "05:00");
    const [good] = await add("{}", "07:00");
    try {
      await sql(`select private.job_generate_shifts()`);
      expect((await alarms()).map((x) => x.key)).toEqual([`generate_shifts:${bad.id}`]);
      expect(Number((await sql(`select count(*) n from public.shifts where pattern_id = $1`, [good.id]))[0].n)).toBeGreaterThan(8);
    } finally {
      await sql(`delete from public.shifts where pattern_id = any($1)`, [[bad.id, good.id]]);
      await sql(`delete from public.shift_patterns where id = any($1)`, [[bad.id, good.id]]);
      await forget();
    }
  });

  it("the forecast record skips one shift", async () => {
    await sql(`update public.shifts set starts_at = now() + interval '30 minutes', ends_at = now() + interval '90 minutes'
      where id in (select distinct on (location_id) id from public.shifts where location_id = any($1) and status = 'active' order by location_id, created_at)`, [[a.locationId, b.locationId]]);
    const soon = await sql(`select id, location_id from public.shifts where location_id = any($1) and starts_at between now() and now() + interval '60 minutes'`, [[a.locationId, b.locationId]]);
    const bad = soon.find((x) => x.location_id === a.locationId)!.id;
    const good = soon.find((x) => x.location_id === b.locationId)!.id;
    await sql(`create or replace function private.test_damage() returns trigger language plpgsql as 'begin raise exception ''damaged''; end'`);
    await sql(`create trigger test_damage before insert on public.bracket_forecasts for each row when (new.shift_id = '${bad}') execute function private.test_damage()`);
    try {
      await oneBad("forecast_snapshot", bad);
      expect(await sql(`select 1 from public.bracket_forecasts where shift_id = $1`, [good])).not.toEqual([]);
    } finally {
      await repair("bracket_forecasts");
      await forget();
    }
  });
});
