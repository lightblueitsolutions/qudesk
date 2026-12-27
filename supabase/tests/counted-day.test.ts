/**
 * A made-up day of 60 visits, counted by hand (milestone 5). Every number below was worked out on paper from the list of
 * visits in `beforeAll`; the 16 reports, their downloads, Today, Live view and the central dashboard must all say the same.
 *
 *  Group  Visits  What happened                                                     Provider
 *  A      20      booked at the desk, one every 10 minutes from 06:50, served        Leena
 *  B       5      booked on the link, 08:05 to 10:05, waited 10, served 20 minutes   Leena
 *  C       5      walk-ins: 3 walked out, 1 missed, 1 transferred to Arjun           Leena
 *  D       5      walk-ins, waited 20, served 10 minutes, not checked out yet        Leena
 *  E      15      walk-ins, one every 10 minutes from 08:00, waited 6, served 5      Arjun
 *  F       3      direct tokens, served 4 minutes                                    Arjun
 *  G       2      walk-ins, nobody pressed at the end of the service                 Arjun
 *  H       2      walk-ins, still waiting                                            Arjun
 *  I       3      came only for a job                                                nobody
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { columnsFor, REPORTS, rowsFor, toCsv } from "../../lib/reports/catalogue";
import { closeDb, longCode } from "./helpers";
import { call, openBranch, rows, type OpenBranch } from "./open-branch";
import { forProvider, reportDay, type ReportDay, type Row } from "./report-day";

let b: OpenBranch;
let d: ReportDay;
let link: string;
let tv: string;
let kit: string;
let docs: string;
const clock = (from: string, minutes: number) => {
  const [h, m] = from.split(":").map(Number);
  const t = h! * 60 + m! + minutes;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};

beforeAll(async () => {
  b = await openBranch("counted");
  d = reportDay(b, b.today);
  [kit, docs] = [b.pipeline, b.stop];
  link = await b.make("save_booking_link", [b.org.locationId, null, { label: "Website", active: true, code_hash: longCode().hash }]);
  const sl = await d.shift(b.c1, b.leena, "07:00", "11:00");
  const sa = await d.shift(b.c2, b.arjun, "08:00", "11:00");
  const version = (await rows<{ id: string }>(`select id from public.pipeline_versions where pipeline_id = $1 order by created_at desc limit 1`, [kit]))[0]!.id;

  /** One served visitor: arrives, waits, is served, and leaves `after` minutes later (null: is still in the building). */
  const serve = async (kind: string, shift: string, counter: string, provider: string, from: string, wait: number, minutes: number, after: number | null,
    o: { booking?: string; seconds?: number; low?: boolean } = {}) => {
    const [called, end] = [clock(from, wait), clock(from, wait + minutes)];
    const v = await d.visit(kind, provider, from, { booking: o.booking, out: after === null ? undefined : clock(end, after) });
    const e = await d.entry(v, shift, from, "served", { closed: end, label: kind === "direct" ? "direct" : undefined });
    if (kind !== "direct") await d.called(e, v, counter, called);
    if (o.seconds) await d.event("queue.served", end, { counter, visit: v, entry: e, data: { provider_id: provider, service_seconds: o.seconds, low_confidence: false } });
    else await d.served(e, v, counter, called, end, { low: o.low });
    return { v, end, called };
  };
  const order = async (v: string, opened: string, start: number | null, ready: number | null, collected: number | null) =>
    rows(`insert into public.pipeline_orders (entity_id, location_id, pipeline_id, pipeline_version_id, visit_id, entry_counter_id, stage_position, status, opened_at, stage_entered_at, started_at, ready_at, collected_at)
      values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, $10, $11, $12)`,
    [b.org.entityId, b.org.locationId, kit, version, v, b.jobs, start === null ? 1 : ready === null ? 2 : 3, collected === null ? "open" : "collected", await d.at(opened),
      start === null ? null : await d.at(clock(opened, start)), ready === null ? null : await d.at(clock(opened, ready)), collected === null ? null : await d.at(clock(opened, collected))]);

  // A. Every second one waits 15 minutes instead of 5. The 19th was served in 20 seconds (a slip), the 20th in an hour (forgotten).
  for (let i = 0; i < 20; i++) {
    const booking = await d.booking(sl, { outcome: "checked_in" });
    const { v, end } = await serve("booking", sl, b.c1, b.leena, clock("06:50", 10 * i), i % 2 ? 15 : 5, i === 18 ? 0 : i === 19 ? 60 : 10, 5, { booking, seconds: i === 18 ? 20 : undefined });
    if (i < 10) await d.event("touch.tapped", end, { counter: docs, visit: v });
    if (i < 5) await order(v, end, 5, 15, null);
  }
  // B.
  for (let i = 0; i < 5; i++) {
    const booking = await d.booking(sl, { outcome: "checked_in", link, made: await d.at("06:00") });
    await serve("booking", sl, b.c1, b.leena, clock("08:05", 30 * i), 10, 20, 5, { booking });
  }
  // C.
  for (const [from, stayed] of [["08:20", 30], ["09:20", 40], ["09:50", 50]] as const) {
    const v = await d.visit("walk_in", b.leena, from, { out: clock(from, stayed), outcome: "incomplete" });
    await d.entry(v, sl, from, "left", { closed: clock(from, stayed) });
  }
  const missed = await d.visit("walk_in", b.leena, "09:10", { out: "10:30", outcome: "incomplete" });
  await d.called(await d.entry(missed, sl, "09:10", "missed"), missed, b.c1, "09:30");
  const moved = await d.visit("walk_in", b.leena, "09:00", { out: "09:35" });
  const first = await d.entry(moved, sl, "09:00", "transferred_out", { closed: "09:15" });
  await d.event("queue.transferred_out", "09:15", { visit: moved, entry: first, data: { to_shift_id: sa, group: "move" } });
  await d.event("guard.override", "09:15", { visit: moved, data: { group: "move" } });
  const second = await d.entry(moved, sa, "09:15", "served", { closed: "09:35", label: "transferred" });
  await d.called(second, moved, b.c2, "09:25");
  await d.served(second, moved, b.c2, "09:25", "09:35");
  // D.
  for (let i = 0; i < 5; i++) await serve("walk_in", sl, b.c1, b.leena, clock("10:10", 5 * i), 20, 10, null);
  // E. The first five stop at Document check before they are called; the first two go there again afterwards.
  for (let i = 0; i < 15; i++) {
    const from = clock("08:00", 10 * i);
    const { v, end } = await serve("walk_in", sa, b.c2, b.arjun, from, 6, 5, 5);
    if (i < 5) await d.event("touch.tapped", clock(from, 2), { counter: docs, visit: v });
    if (i < 2) await d.event("touch.tapped", end, { counter: docs, visit: v });
  }
  // F, G, H.
  for (const from of ["08:12", "09:12", "10:12"]) await serve("direct", sa, b.c2, b.arjun, from, 0, 4, 0);
  for (const from of ["08:30", "09:30"]) await serve("walk_in", sa, b.c2, b.arjun, from, 10, 30, 0, { low: true });
  for (const from of ["10:50", "10:55"]) await d.entry(await d.visit("walk_in", b.arjun, from), sa, from, "waiting");
  // I. Two were prepared in 12 and 18 minutes, one of them collected 10 minutes later; the third has not begun.
  await order(await d.visit("otc", null, "08:45", { out: "09:07", how: "pickup" }), "08:45", 4, 12, 22);
  await order(await d.visit("otc", null, "09:45", { out: "10:03" }), "09:45", 6, 18, null);
  await order(await d.visit("otc", null, "10:45"), "10:45", null, null, null);
  // Bookings that brought nobody: 3 no-shows, 1 who would not see somebody else, 1 cancelled.
  for (const outcome of ["no_show", "no_show", "no_show", "showed_declined"]) await d.booking(sl, { outcome });
  await d.booking(sa, { outcome: "cancelled" });

  // Discipline: the desk skipped the mobile number twice, the manager took one call back.
  for (const at of ["08:00", "09:00"]) await d.event("no_mobile.used", at, { actor: b.desk });
  const wrong = await d.event("queue.called", "10:00", { counter: b.c1, visit: moved });
  await d.event("event.undone", "10:00", { reverses: wrong, visit: moved });
  // Two suggestions to move visitors, one taken; one screen off for 25 minutes; 7 scans of the printed code.
  const hall = (await rows<{ id: string }>(`select id from public.halls where location_id = $1 and is_default`, [b.org.locationId]))[0]!.id;
  for (const [at, answer] of [["09:14", "shown"], ["09:15", "started"], ["10:14", "shown"], ["10:15", "dismissed"]] as const)
    for (const kind of ["prompt.shown", "prompt.answered"]) await d.event(kind, at, { data: { prompt: "wait_gap", hall_id: hall, answer: kind === "prompt.shown" ? undefined : answer } });
  tv = (await rows<{ id: string }>(`insert into public.displays (entity_id, location_id, name, paired_at, last_heartbeat_at) values ($1, $2, 'Hall screen', $3, now()) returning id`,
    [b.org.entityId, b.org.locationId, await d.at("06:00")]))[0]!.id;
  await rows(`insert into public.display_outages (entity_id, location_id, display_id, started_at, ended_at) values ($1, $2, $3, $4, $5)`, [b.org.entityId, b.org.locationId, tv, await d.at("09:00"), await d.at("09:25")]);
  await rows(`insert into public.qr_scans (entity_id, location_id, business_date, scans) values ($1, $2, $3, 7)`, [b.org.entityId, b.org.locationId, b.today]);
  // Whom the forecast expected for Leena: 8, 8, 10 and 4.
  for (const [hour, booked, walkIns] of [["07:00", 8, 0], ["08:00", 6, 2], ["09:00", 6, 4], ["10:00", 2, 2]] as const)
    await rows(`insert into public.arrival_forecasts (entity_id, location_id, shift_id, provider_id, business_date, hour_start, booked, walk_ins) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [b.org.entityId, b.org.locationId, sl, b.leena, b.today, await d.at(hour), booked, walkIns]);
});
afterAll(closeDb);

/** The numbers worked out by hand. */
const DAY = {
  visits: 60, served: 51, waits: 48, waiting: 2,
  // Everybody who was called once, without the one who was called and did not come (04 §5.1): ten waits of 5 minutes, fifteen of 6, eight of 10, ten of 15, five of 20.
  wait: { median: 6, mean: 9.8, p90: 16.5 },
  byHour: { 6: 1, 7: 6, 8: 18, 9: 21, 10: 14 } as Record<number, number>,
  capture: 23.5, walkedOut: 3, longest: 50, flags: 4, prompts: 2,
  // The waiting area is fullest at 09:15: three of A and B, the missed one, the one who moves to Arjun, and one of E.
  peak: 6,
};

describe("the 16 reports", () => {
  const both = async (id: string, extra: Row = {}) => { const r = await d.report(id, extra); return [forProvider(r, b.leena), forProvider(r, b.arjun), r] as const; };

  it("1. onward visits", async () => {
    const [l, a, r] = await both("onward");
    expect(l).toMatchObject({ served: 30, any: 10, any_pct: 33.3, targets: { [docs]: { n: 10, pct: 33.3 }, [kit]: { n: 5, pct: 16.7 } } });
    expect(a).toMatchObject({ served: 21, any: 2, any_pct: 9.5, targets: { [docs]: { n: 2, pct: 9.5 } } });
    expect(r.before_service).toEqual({ [docs]: 3, [kit]: 3 });
    expect(forProvider(await d.report("onward", { combination: [docs, kit] }), b.leena)).toMatchObject({ combination: 5, combination_pct: 16.7 });
  });
  it("2. data discipline", async () => {
    const r = await d.report("discipline");
    expect(r.rows).toHaveLength(2);
    expect(r.rows.find((x) => x.user_id === b.desk)).toMatchObject({ no_mobile: 2, total: 2 });
    expect(r.rows.find((x) => x.user_id === b.manager)).toMatchObject({ guard_override: 1, undo: 1, total: 2 });
  });
  it("3. booking mix", async () => {
    const [l, a, r] = await both("mix");
    expect(l).toMatchObject({ prebook: 20, link: 5, walk_in: 10, direct: 0, otc: 0, total: 35 });
    expect(a).toMatchObject({ prebook: 0, link: 0, walk_in: 19, direct: 3, otc: 0, total: 22 });
    expect(r.rows.find((x) => x.provider_id === null)).toMatchObject({ otc: 3, total: 3 });
  });
  it("4. lead time", async () => {
    const r = await d.report("lead_time");
    expect(r.rows.map((x) => [x.bucket, x.n, x.pct])).toEqual([[1, 5, 16.7], [4, 25, 83.3]]);
    expect(r.summary).toEqual([expect.objectContaining({ n: 30, median_hours: 24, mean_hours: 20.2 })]);
  });
  it("5. arrival against the shift", async () => {
    const [l, a] = await both("arrival");
    expect(l).toMatchObject({ arrived: 25, before: 1, during: 24, after: 0, during_pct: 96, median_from_start_min: 95, mean_from_start_min: 93 });
    expect(a).toBeUndefined();
  });
  it("6. service time", async () => {
    const [l, a] = await both("service");
    expect(l).toMatchObject({ n: 28, median_min: 10, mean_min: 11.8, target_min: 13, excluded: 2 });
    expect(a).toMatchObject({ n: 19, median_min: 5, mean_min: 5.1, target_min: 10, excluded: 2 });
    const split = await d.report("service", { split: "hour" });
    expect(split.rows.reduce((n, x) => n + Number(x.n) + Number(x.excluded), 0)).toBe(51);
  });
  it("7. wait time", async () => {
    const [l, a] = await both("wait");
    expect(l).toMatchObject({ n: 30, median_min: 12.5, mean_min: 11.7, p90_min: 20 });
    expect(a).toMatchObject({ n: 18, median_min: 6, mean_min: 6.7, p90_min: 10 });
  });
  it("8. turnaround", async () => {
    expect((await d.report("turnaround")).rows).toEqual([expect.objectContaining({ n: 48, median_min: 20, mean_min: 23.4, p90_min: 35 })]);
  });
  it("9. pipeline stages", async () => {
    expect((await d.report("pipeline")).rows).toEqual([expect.objectContaining({ pipeline_id: kit, n: 8, ready: 7, to_start_median_min: 5, to_start_mean_min: 5, start_to_ready_median_min: 10,
      start_to_ready_mean_min: 10, total_median_min: 15, total_mean_min: 15, fastest_min: 12, slowest_min: 18, ready_to_collected_median_min: 10, busiest_hour: 7 })]);
  });
  it("10. lost visits", async () => {
    const r = await d.report("lost");
    expect(r.rows).toEqual([expect.objectContaining({ provider_id: b.leena, no_show: 3, declined: 1, missed: 1, walked_out: DAY.walkedOut, total: 8 })]);
  });
  it("11. bookings by source, with the scans of the printed code", async () => {
    const r = await d.report("source");
    expect(r.rows.find((x) => x.kind === "counter")).toMatchObject({ user_id: b.desk, bookings: 25, showed: 20, show_pct: 80 });
    expect(r.rows.find((x) => x.kind === "link")).toMatchObject({ source: "Website", bookings: 5, showed: 5, show_pct: 100 });
    expect(r.scans).toEqual([expect.objectContaining({ location_id: b.org.locationId, scans: 7 })]);
  });
  it("12. heat map", async () => {
    const r = await d.report("heatmap");
    expect(Object.fromEntries(r.rows.map((x) => [x.hour, x.n]))).toEqual(DAY.byHour);
  });
  it("13. transfers", async () => {
    const [l, a, r] = await both("transfers");
    expect(l).toMatchObject({ out: 1, in: 0, guard_overridden: 1 });
    expect(a).toMatchObject({ out: 0, in: 1, guard_overridden: 0 });
    expect(r.prompts).toEqual([{ prompt: "wait_gap", offered: DAY.prompts, taken: 1 }]);
    expect(r.by_user).toEqual([expect.objectContaining({ user_id: b.manager, transfers: 1, guard_overridden: 1 })]);
  });
  it("14. display uptime", async () => {
    expect((await d.report("uptime")).rows).toEqual([expect.objectContaining({ display_id: tv, offline_min: 25 })]);
  });
  it("15. expected against actual arrivals", async () => {
    // Leena's hours from 06:00: expected 0, 8, 8, 10, 4; came 1, 6, 9, 12, 7. Off by 1, 2, 1, 2, 3.
    expect((await d.report("forecast")).rows).toEqual([expect.objectContaining({ provider_id: b.leena, hours: 5, expected: 30, actual: 35, error_per_hour: 1.8 })]);
  });
  it("16. walked out", async () => {
    const r = await d.report("walked_out");
    expect(r.total).toBe(DAY.walkedOut);
    expect(r.rows.map((x) => [x.hour, x.n, x.median_wait_min])).toEqual([[8, 1, 30], [9, 2, 45]]);
  });

  it("every download holds the numbers of the screen", async () => {
    const parse = (s: string) => s.trim().split("\r\n").map((l) => [...l.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].slice(0, -1).map((m) => m[1]!.replace(/^"|"$/g, "")));
    for (const def of REPORTS) {
      const data = (await d.report(def.id)) as never;
      const [cols, body] = [columnsFor(def, data, { grouped: false, split: "none" }), rowsFor(def, data)];
      const lines = parse(toCsv(cols.map((c) => c.label), cols, body));
      expect(lines, def.id).toHaveLength(body.length + 1);
      expect(body.length, def.id).toBeGreaterThan(0);
      body.forEach((row, i) => cols.forEach((c, k) => {
        if (typeof row[c.key] === "number") expect(Number(lines[i + 1]![k]!.replace(/^'/, "").replace(/:00$/, "")) || lines[i + 1]![k], `${def.id} ${c.key}`).toBe(c.kind === "weekday" ? lines[i + 1]![k] : row[c.key] || "0");
      }));
    }
  });
});

describe("the other screens show the same numbers", () => {
  it("Today", async () => {
    const t = await call<Row & { providers: Row[]; hours: { actual: number; others: number; expected: number | null }[]; prompts: unknown[]; flags: { n: number }[]; halls: { now: number; peak: number }[] }>(b.org.adminId, "today_summary", [b.org.locationId]);
    expect(t).toMatchObject({ visits: DAY.visits, served: DAY.served, waiting: DAY.waiting, median_wait_min: DAY.wait.median, mean_wait_min: DAY.wait.mean, p90_wait_min: DAY.wait.p90,
      capture_pct: DAY.capture, walked_out: DAY.walkedOut, walked_out_longest_min: DAY.longest, most_waiting: { provider: "Arjun", n: 2 } });
    expect(t.providers.find((p) => p.provider_id === b.leena)).toMatchObject({ served: 30, median_min: 10, mean_min: 11.8, waiting: 0 });
    expect(t.providers.find((p) => p.provider_id === b.arjun)).toMatchObject({ served: 21, median_min: 5, mean_min: 5.1, waiting: 2 });
    // Leena's day was forecast: her visitors stand against the expected, as in report 15; the other 25 beside them.
    expect(t.hours.map((h) => [h.actual, h.others, h.expected])).toEqual([[1, 0, 0], [6, 0, 8], [9, 9, 8], [12, 9, 10], [7, 7, 4]]);
    expect([t.prompts.length, t.flags.reduce((n, f) => n + f.n, 0), t.halls[0]!.now]).toEqual([DAY.prompts, DAY.flags, DAY.waiting]);
    expect(t.halls[0]!.peak).toBe(DAY.peak);
  });
  it("Live view", async () => {
    expect(await call(b.manager, "live_view", [b.org.locationId])).toMatchObject({ checkins: DAY.visits, waiting: DAY.waiting, in_service: 0, pipeline_open: 7, prompts: DAY.prompts, tvs: 1, tvs_online: 1 });
  });
  it("the central dashboard", async () => {
    const c = await call<{ locations: (Row & { workspaces: Row[] })[] }>(b.org.adminId, "central_dashboard", ["today"]);
    expect(c.locations[0]).toMatchObject({ visits: DAY.visits, served: DAY.served, onward: 12, waits: DAY.waits, wait_median_min: DAY.wait.median, wait_mean_min: DAY.wait.mean, wait_p90_min: DAY.wait.p90,
      service_median_min: 10, service_mean_min: 9.1, capture_pct: DAY.capture, walked_out: DAY.walkedOut, flags: DAY.flags, prompts: DAY.prompts, waiting_now: DAY.waiting, forecast_hours: 5, forecast_error: 1.8 });
  });
});

describe("the event log, counted again from its raw lines", () => {
  /** A second count that shares nothing with the report code: plain loops over the lines of the log and the visits. */
  type Line = { seq: string; kind: string; t: Date; visit_id: string | null; queue_entry_id: string | null; id: string; reverses_event_id: string | null; data: Row };
  let log: Line[];
  let visits: { id: string; outcome: string | null; status: string; checked_in_at: Date; checked_out_at: Date | null; first_provider_id: string | null }[];
  const served = () => log.filter((l) => l.kind === "queue.served");
  beforeAll(async () => {
    const all = await rows<Line>(`select id, seq, kind, occurred_at t, visit_id, queue_entry_id, reverses_event_id, data from public.events where location_id = $1 order by seq`, [b.org.locationId]);
    const undone = new Set(all.map((l) => l.reverses_event_id).filter(Boolean));
    log = all.filter((l) => !undone.has(l.id));
    visits = await rows(`select id, outcome, status, checked_in_at, checked_out_at, first_provider_id from public.visits where location_id = $1`, [b.org.locationId]);
  });

  it("report 1: every served visit once, with the stops and jobs that came after the first service", async () => {
    const jobs = await rows<{ visit_id: string; opened_at: Date }>(`select visit_id, opened_at from public.pipeline_orders where location_id = $1`, [b.org.locationId]);
    const count = new Map<string, { served: number; any: number }>();
    const seen = new Set<string>();
    for (const l of served()) {
      const key = `${l.visit_id} ${l.data.provider_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const c = count.get(l.data.provider_id as string) ?? { served: 0, any: 0 };
      c.served++;
      if (log.some((x) => x.kind === "touch.tapped" && x.visit_id === l.visit_id && x.t >= l.t) || jobs.some((j) => j.visit_id === l.visit_id && j.opened_at >= l.t)) c.any++;
      count.set(l.data.provider_id as string, c);
    }
    const r = await d.report("onward");
    expect(r.rows.map((x) => [x.provider_id, x.served, x.any])).toEqual([[b.arjun, 21, 2], [b.leena, 30, 10]].filter(([p]) => r.rows.some((x) => x.provider_id === p)));
    for (const x of r.rows) expect({ served: x.served, any: x.any }).toEqual(count.get(x.provider_id as string));
  });
  it("report 6: every service of 30 seconds to 45 minutes that somebody ended", async () => {
    const r = await d.report("service");
    for (const who of [b.leena, b.arjun]) {
      const all = served().filter((l) => l.data.provider_id === who);
      const usual = who === b.leena ? 13 : 10;
      const good = all.map((l) => Number(l.data.service_seconds)).filter((s, i) => !all[i]!.data.low_confidence && s >= 30 && s <= usual * 60 * 3).sort((x, y) => x - y);
      const mid = (good[Math.floor((good.length - 1) / 2)]! + good[Math.ceil((good.length - 1) / 2)]!) / 2;
      expect(forProvider(r, who)).toMatchObject({ n: good.length, excluded: all.length - good.length, median_min: mid / 60, mean_min: Math.round(good.reduce((x, y) => x + y, 0) / good.length / 6) / 10 });
    }
  });
  it("reports 10 and 16: who went away without being seen", async () => {
    const seen = new Set(served().map((l) => l.visit_id));
    const called = new Set(log.filter((l) => l.kind === "queue.called").map((l) => l.visit_id));
    const gone = visits.filter((v) => v.outcome === "incomplete" && !seen.has(v.id));
    const [walked, missedOnes] = [gone.filter((v) => !called.has(v.id)), gone.filter((v) => called.has(v.id))];
    expect((await d.report("lost")).rows[0]).toMatchObject({ walked_out: walked.length, missed: missedOnes.length });
    const out = await d.report("walked_out");
    expect(out.total).toBe(walked.length);
    const zone = new Intl.DateTimeFormat("en-GB", { timeZone: b.zone, hour: "2-digit", hourCycle: "h23" });
    for (const x of out.rows) expect(walked.filter((v) => Number(zone.format(v.checked_in_at)) === x.hour)).toHaveLength(x.n as number);
  });
});

describe("the night count", () => {
  it("stores exactly what the live count said", async () => {
    const q = `select fact, provider_id, tag, flag, hour, weekday, seconds, extra from`;
    const fresh = await rows(`${q} private.facts_for_day($1, $2) order by 1, 2, 3, 4, 5, 7, extra::text`, [b.org.locationId, d.day]);
    await rows(`select private.build_report_day($1, $2)`, [b.org.locationId, d.day]);
    const stored = await rows(`${q} public.report_facts where location_id = $1 and business_date = $2 and rule = private.facts_rule() order by 1, 2, 3, 4, 5, 7, extra::text`, [b.org.locationId, d.day]);
    expect(fresh.length).toBeGreaterThan(300);
    expect(stored).toEqual(fresh);
  });
});
