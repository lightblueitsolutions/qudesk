/** Every count in a report follows one rule (D-0320 to D-0326): each test is one way a figure used to go wrong. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cid, closeDb, errorOf } from "./helpers";
import { call, one, openBranch, rows, type OpenBranch } from "./open-branch";
import { forProvider, reportDay, type ReportDay, type Row } from "./report-day";

afterAll(closeDb);
const before = async (b: OpenBranch, days: number) => (await one<{ d: string }>(`select ($1::date - $2::int)::text d`, [b.today, days])).d;

describe("filters and hours", () => {
  let b: OpenBranch; let d: ReportDay; let shift: string; let weekday: number;
  beforeAll(async () => {
    b = await openBranch("truefilters");
    await rows(`update public.locations set day_start_hour = 5 where id = $1`, [b.org.locationId]);
    d = reportDay(b, await before(b, 10));
    weekday = (await one<{ w: number }>(`select extract(isodow from $1::date)::int w`, [d.day])).w;
    shift = await d.shift(b.c1, b.leena, "09:00", "13:00");
    const night = await d.shift(b.c1, b.leena, "22:00", "26:00");
    for (const [s, from, to] of [[shift, "09:10", "09:30"], [shift, "11:10", "11:30"], [night, "24:30", "24:50"]] as const) {
      const v = await d.visit("walk_in", b.leena, from, { out: to });
      const e = await d.entry(v, s, from, "served", { closed: to });
      await d.called(e, v, b.c1, from);
      await d.served(e, v, b.c1, from, to);
      await d.event("touch.tapped", to, { counter: b.stop, visit: v });
    }
  });

  it("onward visits follow the weekday and hour filters, by the hour of check-in", async () => {
    expect(forProvider(await d.report("onward"), b.leena)).toMatchObject({ served: 3, any: 3 });
    expect(forProvider(await d.report("onward", { hours: [9] }), b.leena)).toMatchObject({ served: 1, any: 1, any_pct: 100 });
    expect((await d.report("onward", { weekdays: [weekday % 7 + 1] })).rows).toEqual([]);
  });

  it("an hour after midnight belongs to the weekday its business day began on", async () => {
    const heat = await d.report("heatmap");
    expect(heat.rows.map((r) => [r.weekday, r.hour])).toEqual([[weekday, 0], [weekday, 9], [weekday, 11]]);
    expect(forProvider(await d.report("service", { weekdays: [weekday] }), b.leena)).toMatchObject({ n: 3 });
  });

  it("refuses a filter the report cannot follow, instead of an empty answer", async () => {
    for (const [r, f] of [["discipline", { provider_id: b.leena }], ["pipeline", { provider_id: b.leena }], ["uptime", { provider_id: b.leena }], ["uptime", { hours: [9] }]] as [string, Row][])
      expect(await errorOf(d.report(r, f)), r).toBe("filter_not_supported");
  });
});

describe("counting once", () => {
  let b: OpenBranch; let d: ReportDay; let sl: string; let sa: string;
  beforeAll(async () => {
    b = await openBranch("trueonce");
    d = reportDay(b, await before(b, 9));
    sl = await d.shift(b.c1, b.leena, "09:00", "13:00");
    sa = await d.shift(b.c2, b.arjun, "09:00", "13:00");
  });

  it("one press of Undo or Correct is one, however many records it reverses", async () => {
    const v = await d.visit("walk_in", b.leena, "09:00");
    const e = await d.entry(v, sl, "09:00", "waiting");
    const both = [await d.called(e, v, b.c1, "09:05"), await d.event("call.out_of_order", "09:05", { counter: b.c1, visit: v, entry: e })];
    for (const x of both) await d.event("event.undone", "09:06", { reverses: x, visit: v, counter: b.c1 });
    const r = await d.report("discipline");
    expect(r.rows).toEqual([expect.objectContaining({ user_id: b.manager, undo: 1, out_of_order: 0, total: 1 })]);
  });

  it("a visit served by two people is one visit for the branch, and one for each of them", async () => {
    const v = await d.visit("walk_in", b.leena, "09:20", { out: "10:00" });
    const e1 = await d.entry(v, sl, "09:20", "served", { closed: "09:35" });
    await d.called(e1, v, b.c1, "09:25"); await d.served(e1, v, b.c1, "09:25", "09:35");
    const e2 = await d.entry(v, sa, "09:36", "served", { closed: "09:50" });
    await d.called(e2, v, b.c2, "09:40"); await d.served(e2, v, b.c2, "09:40", "09:50");
    const f = await d.facts("served_visit");
    expect([f.length, f.filter((x) => x.flag).length]).toEqual([2, 1]);
    const r = await d.report("onward");
    expect([forProvider(r, b.leena)!.served, forProvider(r, b.arjun)!.served]).toEqual([1, 1]);
  });

  it("a stop before and after the service counts once, for the provider", async () => {
    const v = await d.visit("walk_in", b.leena, "10:00", { out: "10:40" });
    const e = await d.entry(v, sl, "10:00", "served", { closed: "10:20" });
    await d.event("touch.tapped", "10:02", { counter: b.stop, visit: v });
    await d.called(e, v, b.c1, "10:05"); await d.served(e, v, b.c1, "10:05", "10:20");
    await d.event("touch.tapped", "10:30", { counter: b.stop, visit: v });
    const r = await d.report("onward");
    expect(forProvider(r, b.leena)).toMatchObject({ any: 1, targets: { [b.stop]: { n: 1 } } });
    expect(r.before_service).toEqual({});
  });

  it("services left out of the averages are shown on their own line, also when nothing else is left", async () => {
    const v = await d.visit("walk_in", b.arjun, "11:00", { out: "11:20" });
    for (const [x, y] of [["11:00", "11:00"], ["11:10", "11:20"]] as const) {
      const e = await d.entry(v, sa, x, "served", { closed: y });
      await d.served(e, v, b.c2, x, y, { low: true });
    }
    const all = await d.report("service");
    expect(forProvider(all, b.arjun)).toMatchObject({ n: 1, excluded: 2 });
    const byHour = await d.report("service", { split: "hour" });
    const arjun = byHour.rows.filter((r) => r.provider_id === b.arjun);
    expect(arjun.map((r) => [r.split, r.n, r.excluded, r.median_min])).toEqual([["9", 1, 0, 10], ["11", 0, 2, null]]);
  });

  it("the hours of a split come in the order of the clock", async () => {
    const r = await d.report("service", { split: "hour" });
    const hours = r.rows.filter((x) => x.provider_id === b.arjun).map((x) => Number(x.split));
    expect(hours).toEqual([...hours].sort((x, y) => x - y));
  });
});

describe("prompts", () => {
  it("counts each suggestion once, and as taken when somebody started on it", async () => {
    const b = await openBranch("trueprompts");
    const s = await b.shift(b.c1, b.leena, -120, 240);
    const hall = (await one<{ id: string }>(`select id from public.halls where location_id = $1 and is_default`, [b.org.locationId])).id;
    const say = (answer: string, prompt = "wait_gap") => call(b.manager, "answer_prompt", [cid(), b.org.locationId, { prompt, answer, hall_id: hall }]);
    await say("shown"); await say("started");
    await say("shown"); await say("dismissed");
    // A prompt that was shown and answered in one go, at the desk.
    await call(b.desk, "walk_in", [cid(), { phone: "+919823999001", name: "Asked", shift_id: s, source_counter_id: b.front, prompt: { prompt: "overrun", offered: [], answer: "moved" } }]);
    await call(b.desk, "walk_in", [cid(), { phone: "+919823999002", name: "Asked", shift_id: s, source_counter_id: b.front, prompt: { prompt: "overrun", offered: [], answer: "kept" } }]);
    const d = reportDay(b, b.today);
    const r = await d.report("transfers");
    expect(r.prompts).toEqual([{ prompt: "overrun", offered: 2, taken: 1 }, { prompt: "wait_gap", offered: 2, taken: 1 }]);
    const live = await call<{ prompts: number }>(b.manager, "live_view", [b.org.locationId]);
    const today = await call<{ prompts: unknown[] }>(b.org.adminId, "today_summary", [b.org.locationId]);
    const central = await call<{ locations: { prompts: number }[] }>(b.org.adminId, "central_dashboard", ["today"]);
    expect([live.prompts, today.prompts.length, central.locations[0]!.prompts]).toEqual([4, 4, 4]);
  });
});

describe("old and new days follow one rule", () => {
  it("a visit closed at the counter before the Finish rule counts as served, with a length that is a guess", async () => {
    const b = await openBranch("trueold");
    const d = reportDay(b, await before(b, 60));
    const s = await d.shift(b.c1, b.leena, "09:00", "13:00");
    const old = async (from: string, called: string, left: string, state = "called") => {
      const v = await d.visit("walk_in", b.leena, from, { out: left, outcome: "incomplete" });
      const e = await d.entry(v, s, from, "left", { closed: left, called });
      await d.called(e, v, b.c1, called);
      await d.event("queue.left", left, { visit: v, entry: e, data: { before: { state, last_called_at: await d.at(called), called_by_counter_id: b.c1 } } });
    };
    await old("09:00", "09:10", "09:25");
    await old("09:30", "09:40", "09:42"); // called for 2 minutes: left
    const w = await d.visit("walk_in", b.leena, "10:00", { out: "10:30", outcome: "incomplete" });
    const we = await d.entry(w, s, "10:00", "left", { closed: "10:30" });
    await d.event("queue.left", "10:30", { visit: w, entry: we, data: { before: { state: "waiting" } } });
    expect(forProvider(await d.report("lost"), b.leena)).toMatchObject({ walked_out: 2, total: 2 });
    expect(forProvider(await d.report("onward"), b.leena)).toMatchObject({ served: 1 });
    expect(forProvider(await d.report("service"), b.leena)).toMatchObject({ n: 0, excluded: 1 });
    expect((await d.report("turnaround")).rows).toEqual([expect.objectContaining({ n: 1, median_min: 25 })]);
  });
});

describe("displays", () => {
  it("a screen that was removed or paired again keeps its past days", async () => {
    const b = await openBranch("truetv");
    const d = reportDay(b, await before(b, 5));
    const tv = async (name: string, extra: string) => (await one<{ id: string }>(
      `insert into public.displays (entity_id, location_id, name, ${extra.split("|")[0]}) values ($1, $2, $3, ${extra.split("|")[1]}) returning id`, [b.org.entityId, b.org.locationId, name])).id;
    const gone = await tv("Removed", "paired_at, last_heartbeat_at, deleted_at|now() - interval '20 days', now() - interval '1 day', now() - interval '1 day'");
    const again = await tv("Paired again", "paired_at, last_heartbeat_at|now() - interval '1 hour', now()");
    await rows(`select private.audit($1, 'displays.paired', 'display', $2, '{}', $3)`, [b.org.entityId, again, b.org.locationId]);
    // The audit trail is never changed; the test moves the clock of the row it just wrote, and puts it back below.
    const written = await one<{ at: string }>(`select created_at::text at from public.audit_logs where resource_id = $1`, [again]);
    const moveTo = async (at: string) => {
      await rows(`alter table public.audit_logs disable trigger user`);
      await rows(`update public.audit_logs set created_at = $2::timestamptz where resource_id = $1`, [again, at]);
      await rows(`alter table public.audit_logs enable trigger user`);
    };
    await moveTo(new Date(Date.parse(written.at) - 20 * 24 * 3600_000).toISOString());
    await tv("New", "paired_at, last_heartbeat_at|now() - interval '1 day', now()");
    await rows(`insert into public.display_outages (entity_id, location_id, display_id, started_at, ended_at) values ($1, $2, $3, $4, $5)`,
      [b.org.entityId, b.org.locationId, gone, await d.at("10:00"), await d.at("10:45")]);
    const r = await d.report("uptime");
    await moveTo(written.at);
    expect(Object.fromEntries(r.rows.map((x) => [x.display, x.offline_min]))).toEqual({ Removed: 45, "Paired again": 0 });
    expect(await rows(`select * from private.audit_chain_breaks($1)`, [b.org.entityId])).toEqual([]);
  });
});

describe("periods and days", () => {
  it("each branch counts a named period back from its own business day", async () => {
    const b = await openBranch("trueperiod");
    const [east, west] = await Promise.all([["East", "Pacific/Kiritimati"], ["West", "Pacific/Pago_Pago"]].map(([name, zone]) => one<{ id: string; d: string }>(
      `with l as (insert into public.locations (entity_id, name, location_code, day_start_hour, time_zone) values ($1, $2, upper($2), 0, $3) returning id) select id, (now() at time zone $3)::date::text d from l`, [b.org.entityId, name, zone])));
    for (const l of [east!, west!])
      await rows(`insert into public.visits (entity_id, location_id, business_date, kind, token_series, token_number, first_provider_id, status, checked_in_at) values ($1, $2, $3, 'walk_in', 'main', 1, $4, 'open', now())`,
        [b.org.entityId, l.id, l.d, b.leena]);
    const r = await call<{ rows: Row[]; from: string; to: string }>(b.org.adminId, "report_run", ["mix", { location_ids: [west!.id, east!.id], period: "today" }]);
    expect(r.rows).toEqual([expect.objectContaining({ total: 2 })]);
    expect([r.from, r.to]).toEqual([west!.d, east!.d]);
  });

  it("a day with nothing but a refused booking is still counted", async () => {
    const b = await openBranch("truequiet");
    const d = reportDay(b, await before(b, 30));
    await d.event("booking.refused", "10:00", { data: { reason: "same_day_too_soon" } });
    expect((await d.report("discipline")).rows).toEqual([expect.objectContaining({ buffer_refused: 1 })]);
  });

  it("a transfer filtered by provider shows that provider only", async () => {
    const b = await openBranch("truetransfer");
    const d = reportDay(b, await before(b, 8));
    const [sl, sa] = [await d.shift(b.c1, b.leena, "09:00", "13:00"), await d.shift(b.c2, b.arjun, "09:00", "13:00")];
    const v = await d.visit("walk_in", b.leena, "09:00");
    const e = await d.entry(v, sl, "09:00", "transferred_out", { closed: "09:10" });
    await d.event("queue.transferred_out", "09:10", { visit: v, entry: e, data: { to_shift_id: sa, group: cid() } });
    const r = await d.report("transfers", { provider_id: b.arjun });
    expect(r.rows).toEqual([expect.objectContaining({ provider_id: b.arjun, in: 1, out: 0 })]);
    expect(r.prompts).toBeNull();
  });
});

it("the fullest moment of a waiting area leaves out a call that was undone", async () => {
  const b = await openBranch("truepeak");
  const s = await b.shift(b.c1, b.leena, -60, 240);
  await b.walkIn(s);
  const r = await call<{ event_id: string }>(b.manager, "call_next", [cid(), b.c1, null]);
  await call(b.manager, "undo_event", [cid(), r.event_id]);
  await b.walkIn(s);
  const hall = async () => (await call<{ halls: { now: number; peak: number }[] }>(b.org.adminId, "today_summary", [b.org.locationId])).halls[0]!;
  expect(await hall()).toMatchObject({ now: 2, peak: 2 });
});
