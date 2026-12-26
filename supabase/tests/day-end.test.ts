/** The nightly close, the business day and shifts past midnight (D-0309 to D-0311). */
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cid, closeDb, errorOf } from "./helpers";
import { call, one, openBranch, rows, type OpenBranch, type Token } from "./open-branch";

afterAll(closeDb);
/** As the scheduler does it, so that the check at its door is tested as well. */
const close = () => rows(`select private.job_minute()`);
/** The visitor came this many minutes ago, and nothing happened since. */
const cameAgo = (t: Token, minutes: number) =>
  rows(`update public.visits set checked_in_at = now() - make_interval(mins => $2), last_activity_at = now() - make_interval(mins => $2) where id = $1`, [t.visit_id, minutes]);
const endsIn = (shift: string, minutes: number) =>
  rows(`update public.shifts set ends_at = now() + make_interval(mins => $2), starts_at = least(starts_at, now() + make_interval(mins => $2 - 60)) where id = $1`, [shift, minutes]);
let n = 0;
async function booking(b: OpenBranch, shift: string): Promise<string> {
  const p = await one<{ id: string }>(`insert into public.persons (entity_id, name) values ($1, 'Booked') returning id`, [b.org.entityId]);
  return (await one<{ id: string }>(`insert into public.bookings (entity_id, location_id, person_id, shift_id, provider_id, business_date, bracket_start, reference, ref_year, source_kind)
    select s.entity_id, s.location_id, $2, s.id, s.provider_id, s.business_date, s.starts_at, $3, 2026, 'counter' from public.shifts s where id = $1 returning id`, [shift, p.id, `NIGHT-${++n}`])).id;
}
const outcome = async (id: string) => one<{ status: string; outcome: string | null }>(`select status, outcome from public.bookings where id = $1`, [id]);

describe("a branch with a shift until after midnight, at 3 at night", () => {
  let b: OpenBranch;
  let late: string;
  let early: string;
  const t: Record<string, Token> = {};
  beforeAll(async () => {
    b = await openBranch("night", { atNight: true });
    late = await b.shift(b.c1, b.leena, -400, 60);
    early = await b.shift(b.c2, b.arjun, -500, 5);
    for (const k of ["waiting", "serving"]) await cameAgo(t[k] = await b.walkIn(late), 300);
    for (const k of ["left", "called"]) await cameAgo(t[k] = await b.walkIn(early), 320);
    await rows(`update public.queue_entries set state = 'called', called_by_counter_id = $2, last_called_at = now() - interval '310 minutes' where id = $1`, [t.called!.queue_entry_id, b.c2]);
    await endsIn(early, -250);
  });

  it("nobody of the running shift is closed; everybody of the shift that ended before is", async () => {
    await close();
    expect((await b.visit(t.waiting!.visit_id)).status).toBe("open");
    expect((await b.visit(t.serving!.visit_id)).status).toBe("open");
    expect(await b.visit(t.left!.visit_id)).toMatchObject({ status: "closed", checkout_kind: "day_end", outcome: "incomplete" });
  });

  it("a visitor who was with a provider at the close was served, and is not lost", async () => {
    expect(await b.visit(t.called!.visit_id)).toMatchObject({ status: "closed", checkout_kind: "day_end", outcome: "complete" });
    expect(await b.facts("served_visit")).toBe(1);
    expect(await b.facts("lost")).toBe(1);
    const desk = await call<{ visits: { id: string; outcome: string | null }[] }>(b.desk, "front_desk_view", [b.org.locationId, null]);
    // The desk's Incomplete list: only who was never served.
    expect(desk.visits.filter((v) => v.outcome === "incomplete").map((v) => v.id)).toEqual([t.left!.visit_id]);
  });

  it("the counter still calls the next one after midnight, on the same business day", async () => {
    expect((await call<{ called: string }>(b.manager, "call_next", [cid(), b.c1, null])).called).toBe(t.waiting!.queue_entry_id);
    await call(b.manager, "undo_event", [cid(), (await one<{ id: string }>(`select id from public.events where kind = 'queue.called' and queue_entry_id = $1`, [t.waiting!.queue_entry_id])).id]);
  });

  it("they are closed 2 hours after their shift ended, not before", async () => {
    await endsIn(late, -119);
    await close();
    expect((await b.visit(t.waiting!.visit_id)).status).toBe("open");
    await endsIn(late, -121);
    await close();
    expect((await b.visit(t.waiting!.visit_id)).status).toBe("closed");
  });

  it("a longer overrun time is waited for as well", async () => {
    const x = await openBranch("nightoverrun", { atNight: true });
    const s = await x.shift(x.c2, x.arjun, -400, 60, 180);
    const v = await x.walkIn(s);
    await cameAgo(v, 300);
    await endsIn(s, -125);
    await close();
    expect((await x.visit(v.visit_id)).status).toBe("open");
    await endsIn(s, -181);
    await close();
    expect((await x.visit(v.visit_id)).status).toBe("closed");
  });
});

it("a close that a manager reversed after midnight stays reversed until the next 11:59 pm", async () => {
  const b = await openBranch("reversed", { atNight: true });
  const s = await b.shift(b.c1, b.leena, -300, 5);
  const v = await b.walkIn(s);
  await cameAgo(v, 300);
  await endsIn(s, -130);
  await close();
  const e = await one<{ id: string }>(`select id from public.events where visit_id = $1 and kind = 'visit.checked_out'`, [v.visit_id]);
  await call(b.manager, "correct_event", [cid(), e.id, "Still here"]);
  await close();
  expect((await b.visit(v.visit_id)).status).toBe("open");
});

it("the hours of a shift changed while people wait: the new end counts", async () => {
  const b = await openBranch("changed", { atNight: true });
  const old = await b.shift(b.c1, b.leena, -300, 5);
  const v = await b.walkIn(old);
  await cameAgo(v, 300);
  await rows(`update public.shifts set status = 'cancelled', cancel_reason = 'edited', ends_at = now() - interval '150 minutes' where id = $1`, [old]);
  await b.shift(b.c1, b.leena, -300, 60);
  await close();
  expect((await b.visit(v.visit_id)).status).toBe("open");
});

it("a visitor left over from the shift before stands in the line of the shift that has the counter now", async () => {
  const b = await openBranch("leftover", { atNight: true });
  const before = await b.shift(b.c1, b.leena, -480, 5);
  const [first, second] = [await b.walkIn(before), await b.walkIn(before)];
  for (const v of [first, second]) await cameAgo(v, 300);
  await rows(`update public.shifts set ends_at = now() - interval '260 minutes' where id = $1`, [before]);
  await b.shift(b.c1, b.arjun, -255, 60);
  expect((await call<{ called: string }>(b.manager, "call_next", [cid(), b.c1, null])).called).toBe(first.queue_entry_id);
  await close();
  expect((await b.visit(first.visit_id)).status).toBe("open");
  expect((await b.visit(second.visit_id)).status).toBe("open");
});

it("a visitor who was served and still waits for a job is treated like one who waits for a job only", async () => {
  const b = await openBranch("servedjob", { atNight: true });
  const early = await b.shift(b.c1, b.leena, -480, 5);
  const v = await b.walkIn(early);
  await call(b.manager, "call_next", [cid(), b.c1, null]);
  await call(b.manager, "finish_visitor", [cid(), b.c1, null]);
  await call(b.org.adminId, "create_order", [cid(), b.pipeline, v.visit_id, b.jobs]);
  const open = await b.shift(b.c2, b.arjun, -480, 90);
  await cameAgo(v, 300);
  await endsIn(early, -260);
  await close();
  expect((await b.visit(v.visit_id)).status).toBe("open");
  await endsIn(open, -121);
  await close();
  expect(await b.visit(v.visit_id)).toMatchObject({ status: "closed", outcome: "complete" });
});

it("a job in work keeps a visitor whose line is over, and so does a shift that was moved to another counter", async () => {
  const b = await openBranch("linejob", { atNight: true });
  const early = await b.shift(b.c1, b.leena, -480, 5);
  const moved = await b.shift(b.c1, b.arjun, 200, 260);
  const [missed, waits, plain, away] = [await b.walkIn(early), await b.walkIn(early), await b.walkIn(early), await b.walkIn(early)];
  for (const v of [missed, waits]) await call(b.org.adminId, "create_order", [cid(), b.pipeline, v.visit_id, b.jobs]);
  await rows(`update public.queue_entries set state = 'missed', closed_at = now() where id = $1`, [missed.queue_entry_id]);
  await rows(`update public.queue_entries set shift_id = $2 where id = $1`, [away.queue_entry_id, moved]);
  await rows(`update public.shifts set status = 'cancelled', cancel_reason = 'edited' where id = $1`, [moved]);
  await b.shift(b.c2, b.arjun, -480, 90);
  for (const v of [missed, waits, plain, away]) await cameAgo(v, 300);
  await endsIn(early, -260);
  await close();
  const status = async (v: Token) => (await b.visit(v.visit_id)).status;
  expect([await status(missed), await status(waits), await status(plain), await status(away)]).toEqual(["open", "open", "closed", "open"]);
});

it("a shift whose hours were changed on the same counter does not keep its visitors until the branch closes", async () => {
  const b = await openBranch("edited", { atNight: true });
  const old = await b.shift(b.c1, b.leena, -480, 5);
  const v = await b.walkIn(old);
  await cameAgo(v, 300);
  await rows(`update public.shifts set status = 'cancelled', cancel_reason = 'edited' where id = $1`, [old]);
  await endsIn(await b.shift(b.c1, b.leena, -480, 5), -260);
  await b.shift(b.c2, b.arjun, -480, 90);
  await close();
  expect((await b.visit(v.visit_id)).status).toBe("closed");
});

it("a visitor of a moved shift waits for it, also when others worked at the old counter that day", async () => {
  const b = await openBranch("movedline", { atNight: true });
  await endsIn(await b.shift(b.c1, b.leena, -480, 5), -300);
  const old = await b.shift(b.c1, b.arjun, -290, 5);
  const v = await b.walkIn(old);
  await cameAgo(v, 280);
  await rows(`update public.shifts set status = 'cancelled', cancel_reason = 'edited' where id = $1`, [old]);
  await b.shift(b.c2, b.arjun, -290, 60);
  await close();
  expect((await b.visit(v.visit_id)).status).toBe("open");
});

it("a visitor whose shift was cancelled with nothing in its place waits for the branch, also with an ended shift at that counter", async () => {
  const b = await openBranch("replaced", { atNight: true });
  await endsIn(await b.shift(b.c1, b.leena, -480, 5), -300);
  const old = await b.shift(b.c1, b.leena, -290, 5);
  const v = await b.walkIn(old);
  await cameAgo(v, 280);
  // Moved to another counter and another provider in one step.
  await rows(`update public.shifts set status = 'cancelled', cancel_reason = 'edited' where id = $1`, [old]);
  await b.shift(b.c2, b.arjun, -290, 60);
  await close();
  expect((await b.visit(v.visit_id)).status).toBe("open");
});

it("on the night the clocks go back the last moment is before the business day begins, not an hour into it", async () => {
  const b = await openBranch("clocksback");
  await rows(`update public.locations set time_zone = 'Europe/Paris', day_start_hour = 2 where id = $1`, [b.org.locationId]);
  for (const day of ["2024-10-26", "2024-10-25", "2024-03-30"]) {
    const s = await b.shift(b.c1, b.leena, -60, 60);
    await rows(`update public.shifts set business_date = $2::date, starts_at = ($2::date + time '20:00') at time zone 'Europe/Paris', ends_at = ($2::date + 1 + time '01:30') at time zone 'Europe/Paris' where id = $1`, [s, day]);
    const r = await one<{ same: boolean; next: boolean }>(`select private.business_date($1, d) = $2::date same, private.business_date($1, d + interval '1 minute') = $2::date + 1 as next
      from (select private.day_end_due($1, 'Europe/Paris', $2::date, array[$3::uuid]) d) x`, [b.org.locationId, day, s]);
    expect([day, r]).toEqual([day, { same: true, next: true }]);
  }
});

it("a shift still in its overrun time at 11:59 pm still runs; one past it does not", async () => {
  const b = await openBranch("overrunning", { atNight: true });
  const s = await b.shift(b.c1, b.leena, -500, 60);
  const v = await b.walkIn(s);
  await cameAgo(v, 330);
  const endsAt = (clock: string, overrun: number) =>
    rows(`update public.shifts set ends_at = ($2::date + $3::time) at time zone $4, overrun_minutes = $5 where id = $1`, [s, b.today, clock, b.zone, overrun]);
  const due = async () => (await one<{ t: string }>(`select to_char(private.day_end_due($1, $2, $3, array[$4::uuid]) at time zone $2, 'HH24:MI') t`, [b.org.locationId, b.zone, b.today, s])).t;
  await endsAt("23:50", 15);
  expect(await due()).toBe("01:50");
  await endsAt("23:50", 180);
  expect(await due()).toBe("02:50");
  await endsAt("23:40", 15);
  expect(await due()).toBe("23:59");
  await close();
  expect((await b.visit(v.visit_id)).status).toBe("closed");
});

it("nobody is carried into the next business day, where no screen would show them", async () => {
  const b = await openBranch("daychange", { atNight: true });
  const s = await b.shift(b.c1, b.leena, -400, 5, 60);
  const v = await b.walkIn(s);
  await cameAgo(v, 300);
  await endsIn(s, -20);
  await close();
  expect((await b.visit(v.visit_id)).status).toBe("open");
  await rows(`update public.locations set day_start_hour = 3 where id = $1`, [b.org.locationId]);
  await close();
  expect((await b.visit(v.visit_id)).status).toBe("closed");
});

it("a visitor without a provider stays while a shift of the branch goes on past midnight", async () => {
  const b = await openBranch("pickup", { atNight: true });
  const s = await b.shift(b.c1, b.leena, -300, 60);
  const v = await call<{ visit_id: string }>(b.org.adminId, "issue_otc_token", [cid(), b.pipeline, b.jobs, { name: "Pickup", phone: "+919823999999" }]);
  await cameAgo(v as Token, 300);
  await close();
  expect((await b.visit(v.visit_id)).status).toBe("open");
  await endsIn(s, -121);
  await close();
  expect((await b.visit(v.visit_id)).status).toBe("closed");
});

it("somebody who came after 11:59 pm while no shift runs has 2 hours", async () => {
  // Nothing else is open: the job must find this visit by itself.
  await rows(`update public.visits set status = 'closed', outcome = 'incomplete', checked_out_at = now() where status = 'open'`);
  await rows(`update public.bookings set status = 'closed', outcome = 'no_show' where status = 'booked'`);
  const b = await openBranch("aftertime", { atNight: true });
  const v = (await call<Token>(b.org.adminId, "issue_otc_token", [cid(), b.pipeline, b.jobs, { name: "Pickup", phone: "+919823999998" }]));
  await cameAgo(v, 119);
  await close();
  expect((await b.visit(v.visit_id)).status).toBe("open");
  await cameAgo(v, 121);
  await close();
  expect((await b.visit(v.visit_id)).status).toBe("closed");
});

describe("a booked visitor who never came", () => {
  it("becomes a no-show at the nightly close, once, and never while the shift still runs", async () => {
    const b = await openBranch("noshow", { atNight: true });
    const early = await b.shift(b.c2, b.arjun, -400, -300);
    const late = await b.shift(b.c1, b.leena, -400, 60);
    const [gone, may] = [await booking(b, early), await booking(b, late)];
    await close();
    await close();
    expect(await outcome(gone)).toEqual({ status: "closed", outcome: "no_show" });
    expect(await outcome(may)).toEqual({ status: "booked", outcome: null });
    expect((await one<{ k: number }>(`select count(*)::int k from public.events where booking_id = $1 and kind = 'booking.no_show'`, [gone])).k).toBe(1);
    expect((await call<{ check_in?: unknown }>(b.desk, "check_in", [cid(), may, {}]))).toBeTruthy();
  });

  it("is left alone when somebody works on that booking in the same moment", async () => {
    const b = await openBranch("noshowheld", { atNight: true });
    const gone = await booking(b, await b.shift(b.c2, b.arjun, -400, -300));
    const other = new Client({ connectionString: process.env.QD_TEST_DATABASE_URL });
    await other.connect();
    try {
      await other.query("begin");
      await other.query(`select 1 from public.bookings where id = $1 for update`, [gone]);
      const t0 = Date.now();
      await close();
      expect(Date.now() - t0).toBeLessThan(2000);
      expect((await outcome(gone)).status).toBe("booked");
      await other.query("commit");
      await close();
      expect((await outcome(gone)).status).toBe("closed");
    } finally { await other.end(); }
  });
});

it("a branch that switched the nightly close off is not looked at every minute, except for bookings that are due", async () => {
  const b = await openBranch("switchedoff", { atNight: true });
  const s = await b.shift(b.c1, b.leena, -400, 5);
  const v = await b.walkIn(s);
  await cameAgo(v, 300);
  await endsIn(s, -200);
  const looked = async () => (await rows<{ id: string }>(`select id from private.day_end_places()`)).some((x) => x.id === b.org.locationId);
  expect(await looked()).toBe(true);
  await call(b.org.adminId, "set_setting", [cid(), "location", b.org.locationId, "checkout.day_end_enabled", false]);
  expect(await looked()).toBe(false);
  const gone = await booking(b, s);
  expect(await looked()).toBe(true);
  await close();
  expect((await b.visit(v.visit_id)).status).toBe("open");
  expect((await outcome(gone)).outcome).toBe("no_show");
  expect(await looked()).toBe(false);
});

describe("shifts past midnight", () => {
  let b: OpenBranch;
  const day = "2027-03-10";
  const times = async (id: string) => one<{ d: string; a: string; z: string }>(`select business_date::text d, to_char(starts_at at time zone $2, 'YYYY-MM-DD HH24:MI') a, to_char(ends_at at time zone $2, 'YYYY-MM-DD HH24:MI') z from public.shifts where id = $1`, [id, b.zone]);
  const save = async (start: string, end: string, date = day) =>
    (await call<{ id: string }>(b.org.adminId, "save_shift", [cid(), b.org.locationId, null, { date, start, end, counter_id: b.c1, provider_id: b.leena }])).id;
  beforeAll(async () => { b = await openBranch("overnight", { atNight: true }); });

  it("a shift may end on the next day, before the business day ends", async () => {
    expect(await times(await save("20:00", "01:00"))).toEqual({ d: day, a: `${day} 20:00`, z: "2027-03-11 01:00" });
    expect(await times(await save("01:00", "04:00"))).toEqual({ d: day, a: "2027-03-11 01:00", z: "2027-03-11 04:00" });
    expect(await times(await save("09:00", "13:00"))).toEqual({ d: day, a: `${day} 09:00`, z: `${day} 13:00` });
    expect(await errorOf(save("23:00", "02:00"))).toBe("overlaps_counter");
  });

  it("not past the start of the next business day, and a mistyped end is told as one", async () => {
    expect(await errorOf(save("20:00", "06:00", "2027-03-12"))).toBe("shift_past_day_start");
    expect(await errorOf(save("15:00", "14:00", "2027-03-12"))).toBe("end_before_start");
    expect(await errorOf(save("15:00", "15:00", "2027-03-12"))).toBe("end_before_start");
    const early = await openBranch("midnightday");
    const mk = (start: string, end: string) => call(early.org.adminId, "save_shift", [cid(), early.org.locationId, null, { date: day, start, end, counter_id: early.c1, provider_id: early.leena }]);
    expect(await errorOf(mk("20:00", "01:00"))).toBe("shift_past_day_start");
    expect(await mk("18:00", "00:00")).toBeTruthy();
  });

  it("a night of more than 16 hours is a mistyped end", async () => {
    for (const [start, end] of [["08:00", "01:00"], ["05:00", "03:00"], ["06:00", "05:00"]] as const) expect(await errorOf(save(start, end, "2027-03-14"))).toBe("end_before_start");
    expect(await save("09:00", "01:00", "2027-03-14")).toBeTruthy();
    const mid = await openBranch("wholeday");
    expect(await errorOf(call(mid.org.adminId, "save_shift", [cid(), mid.org.locationId, null, { date: day, start: "00:00", end: "00:00", counter_id: mid.c1, provider_id: mid.leena }]))).toBe("end_before_start");
  });

  it("hours that begin before the business day and end in it stay on their own date, as before", async () => {
    expect(await times(await save("03:00", "09:00", "2027-03-16"))).toEqual({ d: "2027-03-16", a: "2027-03-16 03:00", z: "2027-03-16 09:00" });
  });

  it("a long day until midnight is no mistake", async () => {
    expect(await times(await save("07:00", "00:00", "2027-03-20"))).toEqual({ d: "2027-03-20", a: "2027-03-20 07:00", z: "2027-03-21 00:00" });
  });

  it("a shift with bookings keeps its date", async () => {
    const id = await save("09:00", "12:00", "2027-03-18");
    await booking(b, id);
    const move = (date: string, end: string) => call(b.org.adminId, "save_shift", [cid(), b.org.locationId, id, { date, start: "09:00", end, counter_id: b.c1, provider_id: b.leena }]);
    expect(await errorOf(move("2027-03-19", "12:00"))).toBe("shift_has_bookings");
    expect(await move("2027-03-18", "13:00")).toBeTruthy();
  });

  it("weekly patterns, the named times and the sheet take them too", async () => {
    const p = { weekday: 5, start: "21:00", end: "02:00", counter_id: b.c2, provider_id: b.arjun, valid_from: "2027-01-01" };
    const made = await call<{ id: string }>(b.org.adminId, "save_shift_pattern", [cid(), b.org.locationId, null, { ...p, valid_from: b.today }]);
    const s = await one<{ id: string; business_date: string }>(`select id, business_date::text from public.shifts where pattern_id = $1 order by business_date limit 1`, [made.id]);
    const w = await times(s.id);
    expect([w.a.slice(11), w.z.slice(11), w.d === w.a.slice(0, 10), w.z.slice(0, 10) > w.d]).toEqual(["21:00", "02:00", true, true]);
    expect(await errorOf(call(b.org.adminId, "save_shift_pattern", [cid(), b.org.locationId, null, { ...p, end: "09:00" }]))).toBe("shift_past_day_start");
    const time = (start: string, end: string) => call(b.org.adminId, "save_shift_time", [cid(), b.org.locationId, null, { name: "Night", start, end }]);
    expect(await time("22:00", "03:00")).toBeTruthy();
    expect(await errorOf(time("22:00", "07:00"))).toBe("shift_past_day_start");
    const sheet = await call<{ ok: boolean; saved: number }>(b.org.adminId, "upload_shifts", [cid(), b.org.locationId, JSON.stringify([{ date: "2027-04-01", start: "20:00", end: "02:00", counter: "Desk 1", provider: "Leena" }])]);
    expect(sheet).toMatchObject({ ok: true, saved: 1 });
  });
});
