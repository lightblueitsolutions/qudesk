/**
 * Reports (08 phase 9 checks). A worked day (09 §2, the parts that carry report figures)
 * is written as events and projections with fixed times, then every report is checked
 * against the hand calculation in the comments.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asCommit, cid, closeDb, db, errorOf, longCode, makeOrg, makeUser, type Org, useNoonZone } from "./helpers";

let org: Org;
let other: Org;
let D: string; // the worked day (a date a week ahead; the facts do not care)
let desk: string;
let operator: string;
let manager: string;
let viewer: string;
let arjun: string;
let leena: string;
let deskCounter: string;
let c1: string;
let c2: string;
let docCheck: string;
let issueDesk: string;
let pipe: string;
let shiftA: string;
let shiftL: string;
let link: string;

const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args));
  return r.rows[0].r as T;
};
const at = (hhmm: string, day = D) => `${day}T${hhmm}:00+05:30`;
type Row = Record<string, unknown>;
const run = (user: string, report: string, extra: Row = {}) =>
  call<{ rows: Row[] } & Row>(user, "report_run", [report, { location_ids: [org.locationId], from: D, to: D, ...extra }]);
const byProvider = (rows: Row[], id: string) => rows.find((r) => r.provider_id === id)!;

let tokenN = 0;
let refN = 0;
async function person(name: string) {
  const c = await db();
  const ct = await c.query(`insert into public.contacts (entity_id, phone_e164) values ($1, $2) returning id`, [org.entityId, `+9198000${String(++refN).padStart(5, "0")}`]);
  return (await c.query(`insert into public.persons (entity_id, contact_id, name) values ($1, $2, $3) returning id`, [org.entityId, ct.rows[0].id, name])).rows[0].id as string;
}
async function booking(shift: string, provider: string, bracket: string, created: string, opts: { link?: boolean; outcome?: string } = {}) {
  const c = await db();
  const r = await c.query(
    `insert into public.bookings (entity_id, location_id, person_id, shift_id, provider_id, business_date, bracket_start, reference, ref_year,
       source_kind, source_counter_id, source_user_id, booking_link_id, status, outcome, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, 2026, $9, $10, $11, $12, $13, $14, $15) returning id`,
    [org.entityId, org.locationId, await person("Fixture"), shift, provider, D, bracket, `FX-${++refN}`, opts.link ? "link" : "counter",
      opts.link ? null : deskCounter, opts.link ? null : desk, opts.link ? link : null, opts.outcome ? "closed" : "booked", opts.outcome ?? null, created]);
  return r.rows[0].id as string;
}
async function visit(kind: string, provider: string, checkedIn: string, opts: { booking?: string; out?: string; series?: string } = {}) {
  const c = await db();
  const r = await c.query(
    `insert into public.visits (entity_id, location_id, business_date, booking_id, kind, token_series, token_number, first_provider_id, source_counter_id,
       status, outcome, checked_in_at, checked_out_at, checkout_kind, created_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) returning id`,
    [org.entityId, org.locationId, D, opts.booking ?? null, kind, opts.series ?? "main", ++tokenN, provider, deskCounter,
      opts.out ? "closed" : "open", opts.out ? "complete" : null, checkedIn, opts.out ?? null, opts.out ? "manual" : null, desk]);
  return r.rows[0].id as string;
}
async function entry(v: string, shift: string, provider: string, entered: string, state: string, opts: { label?: string; closed?: string } = {}) {
  const c = await db();
  const q = (await c.query(`select queue_id from public.shifts where id = $1`, [shift])).rows[0].queue_id;
  const r = await c.query(
    `insert into public.queue_entries (entity_id, location_id, queue_id, visit_id, shift_id, provider_id, sort_key, state, label, entered_at, origin_checkin_at, closed_at)
     values ($1, $2, $3, $4, $5, $6, extract(epoch from $7::timestamptz), $8, $9, $7, $7, $10) returning id`,
    [org.entityId, org.locationId, q, v, shift, provider, entered, state, opts.label ?? null, opts.closed ?? null]);
  return r.rows[0].id as string;
}
async function ev(kind: string, when: string, f: { actor?: string; counter?: string; visit?: string; entry?: string; order?: string; data?: Row; reverses?: string } = {}) {
  const c = await db();
  const r = await c.query(
    `insert into public.events (entity_id, location_id, occurred_at, client_event_id, kind, actor_user_id, counter_id, visit_id, queue_entry_id, pipeline_order_id, reverses_event_id, data)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning id`,
    [org.entityId, org.locationId, when, randomUUID(), kind, f.actor ?? null, f.counter ?? null, f.visit ?? null, f.entry ?? null, f.order ?? null,
      f.reverses ?? null, { business_date: D, ...(f.data ?? {}) }]);
  return r.rows[0].id as string;
}
const served = (e: string, v: string, counter: string, provider: string, when: string, secs: number, actor: string) =>
  ev("queue.served", when, { actor, counter, visit: v, entry: e, data: { provider_id: provider, service_seconds: secs, low_confidence: false } });
const called = (e: string, v: string, counter: string, when: string, actor: string) => ev("queue.called", when, { actor, counter, visit: v, entry: e });

beforeAll(async () => {
  org = await makeOrg("reports");
  other = await makeOrg("reportsother");
  const c = await db();
  await c.query(`update public.locations set time_zone = 'Asia/Kolkata', day_start_hour = 4 where id = $1`, [org.locationId]);
  D = (await c.query(`select (private.business_date($1) + 7)::text d`, [org.locationId])).rows[0].d;
  desk = await makeUser(org, "front_desk");
  operator = await makeUser(org, "front_desk");
  manager = await makeUser(org, "branch_manager");
  viewer = await makeUser(org, "viewer");
  deskCounter = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Reception", type: "front_desk" }])).id;
  c1 = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk 1", type: "service" }])).id;
  c2 = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk 2", type: "service" }])).id;
  docCheck = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Document check", type: "touchpoint" }])).id;
  issueDesk = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Issue desk", type: "pipeline" }])).id;
  const prep = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Preparation", type: "pipeline" }])).id;
  pipe = (await call<{ id: string }>(org.adminId, "save_pipeline", [cid(), org.locationId, null, {
    name: "Kit issue", stages: [{ name: "Yet to start", counter_id: prep }, { name: "Preparing", counter_id: prep }], entry_counter_ids: [issueDesk],
  }])).id;
  arjun = (await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: "Arjun", target_minutes: 10, location_ids: [org.locationId] }])).id;
  leena = (await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: "Leena", target_minutes: 13, location_ids: [org.locationId] }])).id;
  shiftA = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null,
    { date: D, start: "09:00", end: "13:00", counter_id: c1, provider_id: arjun, prebook_cap: "10", walkin_cap: "10" }])).id;
  shiftL = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null,
    { date: D, start: "09:00", end: "13:00", counter_id: c2, provider_id: leena, prebook_cap: "12", walkin_cap: "8", online_cap: "4" }])).id;
  link = (await call<{ id: string }>(org.adminId, "save_booking_link", [cid(), org.locationId, null, { label: "Website", active: true, code_hash: longCode().hash }])).id;
  const prev = (await c.query(`select ($1::date - 1)::text d, ($1::date - 3)::text d3`, [D])).rows[0];

  // Rahul: booked 9:00 the evening before (lead 15 h), checks in 09:02, headcount 2.
  const bRahul = await booking(shiftL, leena, at("09:00"), at("18:00", prev.d));
  const t1 = await visit("booking", leena, at("09:02"), { booking: bRahul, out: at("11:02") });
  // Anu: booked 08:40 on the Website link for 9:30 (lead 50 min), checks in 09:12 (18 min early).
  const bAnu = await booking(shiftL, leena, at("09:30"), at("08:40"), { link: true });
  const t3 = await visit("booking", leena, at("09:12"), { booking: bAnu });
  // A no-show for Leena at 11:00, booked 3 days ahead (73 h).
  await booking(shiftL, leena, at("11:00"), at("10:00", prev.d3), { outcome: "no_show" });
  // Meera walks in for Arjun 09:05.
  const t2 = await visit("walk_in", arjun, at("09:05"));
  // A direct token at Desk 1 09:40.
  const d1 = await visit("direct", arjun, at("09:40"), { series: "D" });

  const e1 = await entry(t1, shiftL, leena, at("09:02"), "served", { closed: at("09:28") });
  const e2 = await entry(t2, shiftA, arjun, at("09:05"), "served", { closed: at("09:30") });
  const e3 = await entry(t3, shiftL, leena, at("09:12"), "served", { closed: at("09:41") });
  const ed = await entry(d1, shiftA, arjun, at("09:40"), "served", { label: "direct", closed: at("10:00") });
  const e1b = await entry(t1, shiftL, leena, at("09:52"), "served", { label: "returning", closed: at("10:09") });
  await called(e1, t1, c2, at("09:15"), leena);
  await called(e2, t2, c1, at("09:16"), arjun);
  await served(e1, t1, c2, leena, at("09:28"), 13 * 60, leena);
  await called(e3, t3, c2, at("09:28"), leena);
  await served(e2, t2, c1, arjun, at("09:30"), 14 * 60, arjun);
  await ev("touch.tapped", at("09:33"), { actor: desk, counter: docCheck, visit: t1, data: { credited_provider_id: leena } });
  await served(e3, t3, c2, leena, at("09:41"), 13 * 60, leena);
  await served(ed, d1, c1, arjun, at("10:00"), 20 * 60, arjun);
  await called(e1b, t1, c2, at("10:02"), leena);
  await served(e1b, t1, c2, leena, at("10:09"), 7 * 60, leena);
  // A wrong call that was undone does not count.
  const wrong = await called(e1b, t1, c1, at("10:03"), arjun);
  await ev("event.undone", at("10:03"), { actor: arjun, reverses: wrong });

  // Kit issue for Token 1: opened 10:45, started 10:49, ready 10:56, collected 11:02.
  await c.query(
    `insert into public.pipeline_orders (entity_id, location_id, pipeline_id, pipeline_version_id, visit_id, entry_counter_id, stage_position, status,
       opened_at, stage_entered_at, started_at, ready_at, collected_at)
     values ($1, $2, $3, (select id from public.pipeline_versions where pipeline_id = $3 order by created_at desc limit 1), $4, $5, 2, 'collected',
       $6, $7, $7, $8, $9)`,
    [org.entityId, org.locationId, pipe, t1, issueDesk, at("10:45"), at("10:49"), at("10:56"), at("11:02")]);

  // Token 7 (Leena) missed; Token 8 (Leena) walked out after 120 minutes.
  const t7 = await visit("walk_in", leena, at("10:10"));
  await entry(t7, shiftL, leena, at("10:10"), "missed");
  const t8 = await visit("walk_in", leena, at("10:20"));
  await entry(t8, shiftL, leena, at("10:20"), "left", { closed: at("12:20") });
  // Token 9 (Leena) transferred to Arjun by the operator, guard overridden.
  const t9 = await visit("walk_in", leena, at("10:25"));
  const e9 = await entry(t9, shiftL, leena, at("10:25"), "transferred_out", { closed: at("10:32") });
  const group = randomUUID();
  await ev("queue.transferred_out", at("10:32"), { actor: operator, visit: t9, entry: e9, data: { to_shift_id: shiftA, group } });
  await ev("guard.override", at("10:32"), { actor: operator, visit: t9, data: { group } });
  // The hall desk writes a line when it shows a prompt and another when somebody answers.
  for (const [when, answer] of [["10:19", "shown"], ["10:20", "dismissed"], ["10:31", "shown"], ["10:32", "started"]] as const)
    await ev("prompt.answered", at(when), { actor: operator, data: { prompt: "wait_gap", answer } });
  // Discipline: the receptionist used no-mobile once.
  await ev("no_mobile.used", at("09:50"), { actor: desk, visit: t2 });
});
afterAll(closeDb);

describe("reports over the worked day", () => {
  it("service time: median first, then mean (Leena 13, 13, 7; Arjun 14, 20)", async () => {
    const r = await run(manager, "service");
    expect(byProvider(r.rows, leena)).toMatchObject({ n: 3, median_min: 13, mean_min: 11, target_min: 13 });
    expect(byProvider(r.rows, arjun)).toMatchObject({ n: 2, median_min: 17, mean_min: 17 });
  });

  it("wait: arrival to first call; direct tokens have none; an undone call does not count", async () => {
    const r = await run(manager, "wait");
    // Leena 13 (09:02→09:15), 16 (09:12→09:28), 10 (returning 09:52→10:02); Arjun 11.
    expect(byProvider(r.rows, leena)).toMatchObject({ n: 3, median_min: 13, mean_min: 13 });
    expect(byProvider(r.rows, arjun)).toMatchObject({ n: 1, median_min: 11 });
  });

  it("onward visits: credited to the last provider who served before", async () => {
    const r = await run(manager, "onward");
    const l = byProvider(r.rows, leena) as { served: number; any: number; any_pct: number; targets: Record<string, { n: number; pct: number }> };
    expect(l).toMatchObject({ served: 2, any: 1, any_pct: 50 });
    expect(l.targets[docCheck]).toEqual({ n: 1, pct: 50 });
    expect(l.targets[pipe]).toEqual({ n: 1, pct: 50 });
    const combo = await run(manager, "onward", { combination: [docCheck, pipe] });
    expect(byProvider(combo.rows, leena)).toMatchObject({ combination: 1, combination_pct: 50 });
  });

  it("turnaround, arrival against the shift, lead time, pipeline stages", async () => {
    expect((await run(manager, "turnaround")).rows[0]).toMatchObject({ n: 1, median_min: 120 });
    // The shift is 09:00 to 13:00. Rahul came at 09:02 and Anu at 09:12: both during it, 7 minutes after its start on average.
    expect(byProvider((await run(manager, "arrival")).rows, leena)).toMatchObject({ arrived: 2, before: 0, during: 2, after: 0, during_pct: 100, median_from_start_min: 7, mean_from_start_min: 7 });
    const lead = await run(manager, "lead_time");
    expect(lead.rows.map((x) => [x.bucket, x.n])).toEqual([[1, 1], [3, 1], [5, 1]]);
    expect((await run(manager, "pipeline")).rows[0]).toMatchObject({
      n: 1, to_start_median_min: 4, start_to_ready_median_min: 7, total_median_min: 11, ready_to_collected_median_min: 6,
    });
  });

  it("booking mix, lost visits, walked out, source, heat map", async () => {
    const mix = await run(manager, "mix");
    expect(byProvider(mix.rows, leena)).toMatchObject({ prebook: 1, link: 1, walk_in: 3, total: 5 });
    expect(byProvider(mix.rows, arjun)).toMatchObject({ walk_in: 1, direct: 1, total: 2 });
    expect(byProvider((await run(manager, "lost")).rows, leena)).toMatchObject({ no_show: 1, missed: 1, walked_out: 1 });
    const wo = await run(manager, "walked_out");
    expect(wo.total).toBe(1);
    expect(wo.rows[0]).toMatchObject({ n: 1, median_wait_min: 120, hour: 10 });
    const src = await run(manager, "source");
    expect(src.rows.find((x) => x.kind === "link")).toMatchObject({ source: "Website", bookings: 1, showed: 1 });
    const heat = await run(manager, "heatmap");
    expect(heat.rows.reduce((a, x) => a + Number(x.n), 0)).toBe(7);
  });

  it("data discipline and transfers", async () => {
    const d = await run(manager, "discipline");
    expect(d.rows.find((x) => x.user_id === desk)).toMatchObject({ no_mobile: 1, total: 1, role: expect.any(String) });
    expect(d.rows.find((x) => x.user_id === arjun)).toMatchObject({ undo: 1 });
    expect(d.rows.find((x) => x.user_id === operator)).toMatchObject({ guard_override: 1 });
    const t = await run(manager, "transfers");
    expect(byProvider(t.rows, leena)).toMatchObject({ out: 1, in: 0, guard_overridden: 1 });
    expect(byProvider(t.rows, arjun)).toMatchObject({ out: 0, in: 1 });
    expect(t.prompts).toEqual([{ prompt: "wait_gap", offered: 2, taken: 1 }]);
  });

  it("a refused same-day booking is logged once per attempt and shows in data discipline", async () => {
    const attempt = cid();
    await call(desk, "log_refusal", [attempt, org.locationId, "same_day_too_soon", deskCounter]);
    await call(desk, "log_refusal", [attempt, org.locationId, "same_day_too_soon", deskCounter]);
    expect(await errorOf(call(desk, "log_refusal", [cid(), org.locationId, "anything_else", null]))).toBe("invalid_value");
    expect(await errorOf(call(desk, "log_refusal", [cid(), other.locationId, "same_day_too_soon", null]))).toBe("location_forbidden");
    const today = (await (await db()).query(`select private.business_date($1)::text d`, [org.locationId])).rows[0].d as string;
    const d = await run(manager, "discipline", { from: today, to: today });
    expect(d.rows.find((x) => x.user_id === desk)).toMatchObject({ buffer_refused: 1 });
  });

  it("named periods count back from the business day", async () => {
    const today = (await (await db()).query(`select private.business_date($1)::text d`, [org.locationId])).rows[0].d as string;
    const r = await call<{ from: string; to: string }>(manager, "report_run", ["service", { location_ids: [org.locationId], period: "4w" }]);
    expect(r.to).toBe(today);
    expect((Date.parse(r.to) - Date.parse(r.from)) / 86_400_000).toBe(27);
    expect(await errorOf(call(manager, "report_run", ["service", { location_ids: [org.locationId], period: "year" }]))).toBe("invalid_range");
  });

  it("filters: provider, hour and weekday", async () => {
    const r = await run(manager, "service", { provider_id: leena, hours: [9] });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ n: 2, median_min: 13 });
    const wd = (await (await db()).query(`select extract(isodow from $1::date)::int d`, [D])).rows[0].d as number;
    expect((await run(manager, "service", { weekdays: [wd === 7 ? 1 : wd + 1] })).rows).toHaveLength(0);
  });

  it("stored days give the same figures as live ones", async () => {
    const live = await run(manager, "service");
    await (await db()).query(`select private.build_report_day($1, $2)`, [org.locationId, D]);
    // A stored day is read only once it is in the past; until then it is derived live.
    const stored = (await (await db()).query(`select count(*)::int n from public.report_facts where location_id = $1 and business_date = $2`, [org.locationId, D])).rows[0].n;
    expect(stored).toBeGreaterThan(10);
    expect(await run(manager, "service")).toEqual(live);
    const facts = (await (await db()).query(`select extra::text e from public.report_facts where location_id = $1`, [org.locationId])).rows.map((r) => r.e).join(" ");
    expect(facts).not.toMatch(/\+91|Fixture/);
  });
});

describe("displays, forecasts and every option", () => {
  it("uptime counts outages; the forecast is compared with who checked in, hour by hour", async () => {
    const c = await db();
    const P = (await c.query(`select (private.business_date($1) - 2)::text d`, [org.locationId])).rows[0].d as string;
    const disp = (await c.query(
      `insert into public.displays (entity_id, location_id, name, paired_at, last_heartbeat_at) values ($1, $2, 'Hall TV', $3, now()) returning id`,
      [org.entityId, org.locationId, at("08:00", P)])).rows[0].id;
    await c.query(`insert into public.display_outages (entity_id, location_id, display_id, started_at, ended_at) values ($1, $2, $3, $4, $5)`,
      [org.entityId, org.locationId, disp, at("10:00", P), at("10:30", P)]);
    for (const [hour, booked, walkIns] of [["10:00", 3, 1.5], ["11:00", 2, 0]])
      await c.query(
        `insert into public.arrival_forecasts (entity_id, location_id, shift_id, provider_id, business_date, hour_start, booked, walk_ins) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [org.entityId, org.locationId, shiftL, leena, P, at(String(hour), P), booked, walkIns]);
    const u = await run(manager, "uptime", { from: P, to: P });
    expect(u.rows).toEqual([expect.objectContaining({ display_id: disp, offline_min: 30 })]);
    const f = await run(manager, "forecast", { from: P, to: P });
    expect(f.rows).toEqual([expect.objectContaining({ provider_id: leena, hours: 2, expected: 6.5, actual: 0, error_per_hour: 3.3 })]);
    expect(f.since).toBe(P);
  });

  it("every report runs with every split, grouped by location, over a range", async () => {
    const c = await db();
    const P = (await c.query(`select (private.business_date($1) - 2)::text d`, [org.locationId])).rows[0].d as string;
    const reports = ["onward", "discipline", "mix", "lead_time", "arrival", "service", "wait", "turnaround", "pipeline", "lost", "source", "heatmap",
      "transfers", "uptime", "forecast", "walked_out"];
    for (const report of reports)
      for (const split of ["none", "day", "weekday", "hour"]) {
        const r = await run(manager, report, { from: P, to: D, split, group_by_location: true });
        expect(Array.isArray(r.rows), `${report} ${split}`).toBe(true);
      }
    expect(await errorOf(run(manager, "nonsense"))).toBe("invalid_value");
  });
});

describe("access and exports", () => {
  it("reports need reports.view and the caller's own locations", async () => {
    expect(await errorOf(call(desk, "report_run", ["service", { location_ids: [org.locationId], from: D, to: D }]))).toBe("forbidden");
    expect(await errorOf(call(viewer, "report_run", ["service", { location_ids: [other.locationId], from: D, to: D }]))).toBe("location_forbidden");
    expect(await errorOf(call(manager, "report_run", ["service", { location_ids: [org.locationId], from: "2025-01-01", to: D }]))).toBe("invalid_range");
    const v = await call<{ rows: Row[] }>(viewer, "report_run", ["service", { location_ids: [org.locationId], from: D, to: D }]);
    expect(v.rows.length).toBe(2);
    // The facts table cannot be read directly.
    const direct = await asCommit(manager, (c) => c.query(`select count(*)::int n from public.report_facts`));
    expect(direct.rows[0].n).toBe(0);
  });

  it("every export is audited, without names or numbers", async () => {
    await call(manager, "report_export_logged", [cid(), "service", { location_ids: [org.locationId], from: D, to: D }, 2]);
    const a = await (await db()).query(`select action, diff::text d from public.audit_logs where entity_id = $1 and action = 'reports.exported'`, [org.entityId]);
    expect(a.rows).toHaveLength(1);
    expect(a.rows[0].d).toContain('"rows": 2');
    expect(await errorOf(call(viewer, "report_export_logged", [cid(), "service", { location_ids: [org.locationId], from: D, to: D }, 2]))).toBe("forbidden");
  });

  it("Today summary and live view", async () => {
    const c = await db();
    // "Today" must have a shift running now, whatever hour the suite runs (D-0104).
    const { before } = await useNoonZone(org.locationId);
    try {
      const today = (await c.query(`select private.business_date($1)::text d`, [org.locationId])).rows[0].d as string;
      const shiftT = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null,
        { date: today, start: "04:00", end: "23:30", counter_id: c1, provider_id: arjun, prebook_cap: "10", walkin_cap: "10" }])).id;
      const vt = (await c.query(
        `insert into public.visits (entity_id, location_id, business_date, kind, token_series, token_number, first_provider_id, source_counter_id, status, checked_in_at, created_by)
         values ($1, $2, $3, 'walk_in', 'main', 501, $4, $5, 'open', now() - interval '20 minutes', $6) returning id`,
        [org.entityId, org.locationId, today, arjun, deskCounter, desk])).rows[0].id;
      const q = (await c.query(`select queue_id from public.shifts where id = $1`, [shiftT])).rows[0].queue_id;
      await c.query(
        `insert into public.queue_entries (entity_id, location_id, queue_id, visit_id, shift_id, provider_id, sort_key, state, entered_at, origin_checkin_at)
         values ($1, $2, $3, $4, $5, $6, 1, 'waiting', now() - interval '20 minutes', now() - interval '20 minutes')`,
        [org.entityId, org.locationId, q, vt, shiftT, arjun]);
      await c.query(
        `insert into public.events (entity_id, location_id, occurred_at, client_event_id, kind, actor_user_id, counter_id, visit_id, data)
         values ($1, $2, now() - interval '20 minutes', gen_random_uuid(), 'visit.checked_in', $3, $4, $5, '{}'::jsonb)`,
        [org.entityId, org.locationId, desk, deskCounter, vt]);

      const t = await call<Row & { providers: Row[]; half_hours: Row[] }>(manager, "today_summary", [org.locationId]);
      expect(t).toMatchObject({ visits: 1, waiting: 1, most_waiting: { provider: "Arjun", n: 1 } });
      expect(t.providers).toEqual([expect.objectContaining({ provider_id: arjun, waiting: 1, target_min: 10 })]);
      expect((t.hours as unknown as { actual: number }[]).reduce((a, h) => a + h.actual, 0)).toBe(1);

      const l = await call<Row & { providers: Row[]; events: Row[] }>(manager, "live_view", [org.locationId]);
      expect(l).toMatchObject({ checkins: 1, waiting: 1, in_service: 0 });
      expect(l.providers[0]).toMatchObject({ provider: "Arjun", waiting: 1, tv: null });
      const checkin = l.events.find((e) => e.kind === "visit.checked_in")!;
      expect(checkin).toMatchObject({ token: "501", counter: "Reception" });
      const managerSees = checkin.by as string;
      expect(managerSees).not.toMatch(/^Staff /);
      // The viewer role sees no staff names.
      const lv = await call<{ events: Row[] }>(viewer, "live_view", [org.locationId]);
      expect(lv.events.find((e) => e.kind === "visit.checked_in")!.by).toMatch(/^Staff [0-9A-F]{4}$/);
      expect(JSON.stringify(lv)).not.toContain(managerSees);
      expect(await errorOf(call(desk, "live_view", [org.locationId]))).toBe("forbidden");
    } finally {
      await c.query(`update public.locations set time_zone = $2, day_start_hour = $3 where id = $1`, [org.locationId, before.time_zone, before.day_start_hour]);
    }
  });
});

describe("bracket fill in SQL", () => {
  it("matches the TypeScript derivation", async () => {
    const { computeBracketFill } = await import("../../lib/derivations/bracket-fill");
    const cases = [
      { starts_at: "2026-12-07T03:30:00Z", ends_at: "2026-12-07T07:30:00Z", median_minutes: 13, target_minutes: 13, late_start_minutes: 15, show_up_rate: 0.9,
        drift: { "-1": 0.1, "0": 0.8, "1": 0.1 }, walkins_history: null, walkin_cap: 8, served_today: 0, today_median_minutes: null,
        booked: [{ bracket_start: "2026-12-07T03:30:00Z", count: 3 }, { bracket_start: "2026-12-07T04:30:00Z", count: 6 }], is_today: false, now: null, waiting_now: 0 },
      { starts_at: "2026-12-07T03:30:00Z", ends_at: "2026-12-07T05:15:00Z", median_minutes: null, target_minutes: 10, late_start_minutes: 0, show_up_rate: 1,
        drift: null, walkins_history: [1, 2, 0, 4], walkin_cap: null, served_today: 6, today_median_minutes: 8,
        booked: [{ bracket_start: "2026-12-07T04:00:00Z", count: 4 }], is_today: true, now: "2026-12-07T04:10:00Z", waiting_now: 5 },
    ];
    for (const p of cases) {
      const sql = (await (await db()).query(`select capacity, percent, band from private.bracket_fill($1) order by idx`, [p])).rows;
      const ts = computeBracketFill({
        startsAt: p.starts_at, endsAt: p.ends_at, medianMinutes: p.median_minutes, targetMinutes: p.target_minutes, lateStartMinutes: p.late_start_minutes,
        showUpRate: p.show_up_rate, drift: p.drift, walkinsHistory: p.walkins_history, walkinCap: p.walkin_cap, servedToday: p.served_today,
        todayMedianMinutes: p.today_median_minutes, booked: p.booked.map((b) => ({ bracketStart: b.bracket_start, count: b.count })),
        isToday: p.is_today, now: p.now ?? undefined, waitingNow: p.waiting_now,
      });
      expect(sql).toEqual(ts.map((f) => ({ capacity: f.capacity, percent: f.percent, band: f.band })));
    }
  });
});
