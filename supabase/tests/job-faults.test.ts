/**
 * One bad record never stops a scheduled job for everyone else (D-0258): it is skipped, written
 * down and raised as an alarm, and the rest of the work is done.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asCommit, cid, closeDb, db, makeOrg, type Org } from "./helpers";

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
  await sql(`update public.visits set checked_in_at = now() - interval '30 hours', last_activity_at = now() - interval '26 hours' where id = $1`, [w.visit_id]);
  return w.visit_id;
}
const status = async (id: string) => (await sql(`select status from public.visits where id = $1`, [id]))[0].status as string;
const alarms = () => sql(`select * from private.alarms where kind = 'job_item' and cleared_at is null order by id`);
const forget = () => sql(`delete from private.alarms`);
/** The alarm was last raised 16 minutes ago, so its record is due for another try. */
const wait = (key: string) => sql(`update private.alarms set last_at = now() - interval '16 minutes' where key = $1`, [key]);

/** Makes one row of a table refuse every change, the way a damaged record would. */
async function damage(table: string, id: string) {
  await sql(`create or replace function private.test_damage() returns trigger language plpgsql as
    'begin raise exception ''damaged record of +919811199999''; end'`);
  await sql(`create trigger test_damage before update on public.${table} for each row when (old.id = '${id}') execute function private.test_damage()`);
}
const repair = (table: string) => sql(`drop trigger if exists test_damage on public.${table}`);

beforeAll(async () => {
  a = await makeOrg("faulta");
  b = await makeOrg("faultb");
});
afterAll(async () => {
  await repair("visits");
  await repair("contacts");
  await repair("bookings");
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
    // Written down without the text of the record itself.
    const [log] = await sql(`select error from private.job_failures where job = 'day_end' order by id desc limit 1`);
    expect(log.error).toContain("damaged record");
    expect(JSON.stringify([open, log])).not.toMatch(/98111/);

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
