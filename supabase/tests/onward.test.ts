/** Touchpoints, pipelines, checkout and front desk views (08 phase 6 checks). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, type Org } from "./helpers";

let org: Org;
let other: Org;
let desk: string;
let manager: string;
let tpUser: string;
let entryUser: string;
let stageUser: string;
let deskCounter: string;
let c1: string;
let tp: string;
let entry: string;
let stage: string;
let leena: string;
let shiftL: string;
let pipe3: string;
let pipe2: string;
let pipe5: string;
let today: string;
/** The day-end test moves this visit to yesterday by hand, so rebuild comparisons skip it. */
/** Visits a test put back to the day before; the rebuild of today leaves them out. */
const movedVisits: string[] = [];

const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args));
  return r.rows[0].r as T;
};
function noonZone(): { zone: string; offset: number } {
  const offset = Math.max(-11, Math.min(12, 12 - new Date().getUTCHours()));
  return { zone: offset === 0 ? "Etc/GMT" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`, offset };
}
const local = (offset: number, deltaMin: number) => {
  const d = new Date(Date.now() + offset * 3600_000 + deltaMin * 60_000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};
type Token = { visit_id: string; token: string; queue_entry_id: string };
let phoneN = 1000;
const walkIn = (name = "Visitor") =>
  call<Token>(desk, "walk_in", [cid(), { phone: `+91981200${phoneN++}`, name, shift_id: shiftL, source_counter_id: deskCounter, override_reason: "Test" }]);
const visit = async (id: string) =>
  (await (await db()).query(`select status, outcome, checked_out_at, checkout_kind, last_activity_at from public.visits where id = $1`, [id])).rows[0];
const order = async (id: string) =>
  (await (await db()).query(`select stage_position, status, opened_at, started_at, ready_at, collected_at from public.pipeline_orders where id = $1`, [id])).rows[0];
/** Calls and serves one token at Desk 1. */
async function serve(t: Token) {
  await call(manager, "call_token", [cid(), c1, t.queue_entry_id]);
  await call(manager, "call_next", [cid(), c1]);
  for (let i = 0; i < 20; i++) {
    const cur = await (await db()).query(`select 1 from public.queue_entries where called_by_counter_id = $1 and closed_at is null and state in ('called', 'in_service')`, [c1]);
    if (!cur.rowCount) break;
    await call(manager, "call_next", [cid(), c1]);
  }
}
const savePipe = async (name: string, stages: string[]) =>
  (await call<{ id: string }>(org.adminId, "save_pipeline", [cid(), org.locationId, null, {
    name, stages: stages.map((s) => ({ name: s, counter_id: stage })), entry_counter_ids: [entry, c1],
  }])).id;

beforeAll(async () => {
  org = await makeOrg("onward");
  other = await makeOrg("onwardother");
  const { zone, offset } = noonZone();
  await (await db()).query(`update public.locations set time_zone = $2, day_start_hour = 0, token_start = 1 where id = $1`, [org.locationId, zone]);
  today = (await (await db()).query(`select private.business_date($1)::text d`, [org.locationId])).rows[0].d;
  desk = await makeUser(org, "front_desk");
  manager = await makeUser(org, "branch_manager");
  tpUser = await makeUser(org, "touchpoint");
  entryUser = await makeUser(org, "pipeline_entry");
  stageUser = await makeUser(org, "pipeline_stage");
  const counter = async (name: string, type: string) => (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name, type }])).id;
  deskCounter = await counter("Reception", "front_desk");
  c1 = await counter("Desk 1", "service");
  tp = await counter("Document check", "touchpoint");
  entry = await counter("Issue desk", "pipeline");
  stage = await counter("Preparation", "pipeline");
  leena = (await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: "Leena", target_minutes: 13, location_ids: [org.locationId] }])).id;
  shiftL = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null,
    { date: today, start: local(offset, -60), end: local(offset, 240), counter_id: c1, provider_id: leena, walkin_cap: "200", walkin_block: "soft" }])).id;
  pipe3 = await savePipe("Kit issue", ["Yet to start", "Preparing", "Ready for collection"]);
  pipe2 = await savePipe("Two step", ["Queued", "Done"]);
  pipe5 = await savePipe("Five step", ["One", "Two", "Three", "Four", "Five"]);
});
afterAll(closeDb);

describe("touchpoints", () => {
  it("a tap is credited to the last provider who served that visit", async () => {
    const t = await walkIn("Tapper");
    await serve(t);
    const r = await call<{ credited_provider_name: string; event_id: string }>(tpUser, "tap", [cid(), tp, t.visit_id]);
    expect(r.credited_provider_name).toBe("Leena");
    const ev = await (await db()).query(`select data ->> 'credited_provider_id' p from public.events where id = $1`, [r.event_id]);
    expect(ev.rows[0].p).toBe(leena);
    await call(tpUser, "tap", [cid(), tp, t.visit_id]);
    const view = await call<{ taps: unknown[] }>(tpUser, "touchpoint_view", [tp]);
    expect(view.taps.length).toBe(2);
  });

  it("only a touchpoint counter taps, only staff with the permission, only at their organisation", async () => {
    const t = await walkIn();
    expect(await errorOf(call(tpUser, "tap", [cid(), c1, t.visit_id]))).toBe("invalid_counter");
    expect(await errorOf(call(desk, "tap", [cid(), tp, t.visit_id]))).toBe("forbidden");
    expect(await errorOf(call(other.adminId, "tap", [cid(), tp, t.visit_id]))).toMatch(/not_found|forbidden/);
  });

  it("finds today's visits by number, mobile or name", async () => {
    const t = await walkIn("Findable Person");
    const byNum = await call<{ visit_id: string }[]>(tpUser, "find_visits", [org.locationId, t.token]);
    expect(byNum.map((x) => x.visit_id)).toContain(t.visit_id);
    const byName = await call<{ visit_id: string }[]>(tpUser, "find_visits", [org.locationId, "findable"]);
    expect(byName.map((x) => x.visit_id)).toContain(t.visit_id);
  });
});

describe("pipelines", () => {
  it("a 3-stage order moves Start, Ready, Collected with its own stamps", async () => {
    const t = await walkIn();
    expect(await errorOf(call(entryUser, "create_order", [cid(), pipe3, t.visit_id, tp]))).toBe("not_entry_counter");
    const o = await call<{ order_id: string }>(entryUser, "create_order", [cid(), pipe3, t.visit_id, entry]);
    expect((await order(o.order_id)).stage_position).toBe(1);
    expect(await errorOf(call(stageUser, "collect_order", [cid(), o.order_id, stage]))).toBe("order_not_ready");
    await call(stageUser, "advance_order", [cid(), o.order_id, stage]);
    const started = await order(o.order_id);
    expect(started.stage_position).toBe(2);
    expect(started.started_at).not.toBeNull();
    const r = await call<{ ready: boolean }>(stageUser, "advance_order", [cid(), o.order_id, stage]);
    expect(r.ready).toBe(true);
    expect(await errorOf(call(stageUser, "advance_order", [cid(), o.order_id, stage]))).toBe("order_done");
    await call(stageUser, "collect_order", [cid(), o.order_id, stage]);
    expect((await order(o.order_id)).status).toBe("collected");
    const slip = await call<{ person_name: string | null }>(stageUser, "print_slip", [o.order_id]);
    expect(slip).toHaveProperty("token");
  });

  it("the entry counter sees the earlier visits of this visitor and who they saw, unless its setting is off", async () => {
    const t = await walkIn("Comes back");
    const last = (counter: string, user = entryUser) => call<{ date: string; provider_name: string | null }[]>(user, "last_visits", [counter, t.visit_id]);
    expect(await last(entry)).toEqual([]); // the visit of now is not an earlier one
    const pg = await db();
    // Four earlier days, one of them undone and one in another place the user may not see.
    const elsewhere = (await pg.query(`insert into public.locations (entity_id, location_code, name) values ($1, 'L77', 'Elsewhere') returning id`, [org.entityId])).rows[0].id as string;
    const before = (days: number, n: number, provider: string | null, status = "closed", at = org.locationId) => pg.query(`
      insert into public.visits (entity_id, location_id, business_date, person_id, kind, token_series, token_number, status, first_provider_id, checked_in_at)
      select entity_id, $5, business_date - $2::int, person_id, kind, token_series, $3, $4, $6, checked_in_at - make_interval(days => $2::int) from public.visits where id = $1`,
      [t.visit_id, days, n, status, at, provider]);
    await before(5, 901, leena);
    await before(9, 902, null);
    await before(12, 903, leena);
    await before(20, 904, leena);
    await before(2, 905, leena, "undone");
    await before(1, 906, leena, "closed", elsewhere);
    const day = async (n: number) => (await pg.query(`select ($1::date - $2::int)::text d`, [today, n])).rows[0].d as string;
    expect(await last(entry)).toEqual([
      { date: await day(5), provider_name: "Leena" }, { date: await day(9), provider_name: null }, { date: await day(12), provider_name: "Leena" }]);
    // The setting of this counter is kept by the server, not by the screen.
    await call(org.adminId, "set_setting", [cid(), "counter", entry, "pipeline.entry_sees_last_visits", "false"]);
    expect(await last(entry)).toEqual([]);
    await call(org.adminId, "reset_setting", [cid(), "counter", entry, "pipeline.entry_sees_last_visits"]);
    expect((await last(entry)).length).toBe(3);
    // Only at a counter one works at, and only for a visit of that place.
    expect(await errorOf(last(cid()))).toBe("not_found");
    expect(await errorOf(call(entryUser, "last_visits", [entry, cid()]))).toBe("not_found");
    expect(await errorOf(call(other.adminId, "last_visits", [entry, t.visit_id]))).toBe("not_found");
    await pg.query(`delete from public.visits where person_id = (select person_id from public.visits where id = $1) and token_number between 901 and 906`, [t.visit_id]);
    await pg.query(`delete from public.locations where id = $1`, [elsewhere]);
  });

  it("a second order on the same token keeps its own stage times", async () => {
    const t = await walkIn();
    const a = await call<{ order_id: string }>(entryUser, "create_order", [cid(), pipe3, t.visit_id, entry]);
    await call(stageUser, "advance_order", [cid(), a.order_id, stage]);
    await call(stageUser, "advance_order", [cid(), a.order_id, stage]);
    const b = await call<{ order_id: string }>(entryUser, "create_order", [cid(), pipe3, t.visit_id, entry]);
    const oa = await order(a.order_id);
    const ob = await order(b.order_id);
    expect(oa.ready_at).not.toBeNull();
    expect(ob.stage_position).toBe(1);
    expect(ob.started_at).toBeNull();
    expect(ob.opened_at.getTime()).toBeGreaterThanOrEqual(oa.ready_at.getTime());
  });

  it("2-stage and 5-stage pipelines both work end to end", async () => {
    for (const [pipe, n] of [[pipe2, 2], [pipe5, 5]] as const) {
      const t = await walkIn();
      const o = await call<{ order_id: string }>(entryUser, "create_order", [cid(), pipe, t.visit_id, entry]);
      for (let i = 1; i < n; i++) await call(stageUser, "advance_order", [cid(), o.order_id, stage]);
      const done = await order(o.order_id);
      expect(done.stage_position).toBe(n);
      expect(done.ready_at).not.toBeNull();
    }
    const view = await call<{ boards: { name: string; stages: unknown[] }[] }>(stageUser, "pipeline_view", [stage]);
    expect(view.boards.find((b) => b.name === "Five step")?.stages.length).toBe(5);
  });

  it("a P-series token goes straight into the pipeline", async () => {
    const r = await call<{ token: string; order_id: string; visit_id: string }>(entryUser, "issue_otc_token", [cid(), pipe3, entry, { phone: "+919812299001", name: "Only pickup" }]);
    expect(r.token).toMatch(/^P-001$/);
    expect((await order(r.order_id)).stage_position).toBe(1);
    expect(await errorOf(call(stageUser, "issue_otc_token", [cid(), pipe3, entry, { phone: "+919812299002", name: "X" }]))).toBe("forbidden");
  });

  it("undo of Start puts the order back at the first stage", async () => {
    const t = await walkIn();
    const o = await call<{ order_id: string }>(entryUser, "create_order", [cid(), pipe3, t.visit_id, entry]);
    const r = await call<{ event_id: string }>(stageUser, "advance_order", [cid(), o.order_id, stage]);
    await call(stageUser, "undo_event", [cid(), r.event_id]);
    const back = await order(o.order_id);
    expect(back.stage_position).toBe(1);
    expect(back.started_at).toBeNull();
  });
});

describe("checkout", () => {
  it("manual checkout: complete if served, incomplete otherwise; undo reopens", async () => {
    const served = await walkIn();
    await serve(served);
    const a = await call<{ outcome: string; event_id: string }>(desk, "checkout", [cid(), served.visit_id, deskCounter]);
    expect(a.outcome).toBe("complete");
    const left = await walkIn();
    const b = await call<{ outcome: string; event_id: string }>(desk, "checkout", [cid(), left.visit_id, deskCounter]);
    expect(b.outcome).toBe("incomplete");
    expect((await (await db()).query(`select state from public.queue_entries where id = $1`, [left.queue_entry_id])).rows[0].state).toBe("left");
    await call(desk, "undo_event", [cid(), b.event_id]);
    expect((await visit(left.visit_id)).status).toBe("open");
    expect((await (await db()).query(`select state, closed_at from public.queue_entries where id = $1`, [left.queue_entry_id])).rows[0]).toEqual({ state: "waiting", closed_at: null });
    expect(await errorOf(call(tpUser, "checkout", [cid(), left.visit_id, null]))).toBe("forbidden");
  });

  it("the idle timer closes after a tap at the tap's time, never a waiting or called visit", async () => {
    const c = await db();
    const tapped = await walkIn();
    await serve(tapped);
    await call(tpUser, "tap", [cid(), tp, tapped.visit_id]);
    const waiting = await walkIn();
    // Age both visits' events by 3 hours.
    await c.query(`alter table public.events disable trigger user`);
    await c.query(`update public.events set occurred_at = occurred_at - interval '3 hours' where visit_id = any($1)`, [[tapped.visit_id, waiting.visit_id]]);
    await c.query(`alter table public.events enable trigger user`);
    const tapAt = (await c.query(`select occurred_at from public.events where visit_id = $1 and kind = 'touch.tapped'`, [tapped.visit_id])).rows[0].occurred_at;
    await c.query(`select private.job_idle_checkout()`);
    const v = await visit(tapped.visit_id);
    expect(v).toMatchObject({ status: "closed", checkout_kind: "idle", outcome: "complete" });
    expect(v.checked_out_at.getTime()).toBe(tapAt.getTime());
    expect((await visit(waiting.visit_id)).status).toBe("open");
  });

  it("the day-end sweep records the last activity time, not 23:59", async () => {
    const c = await db();
    const t = await walkIn();
    movedVisits.push(t.visit_id);
    await c.query(`update public.visits set business_date = business_date - 1, checked_in_at = now() - interval '30 hours', last_activity_at = now() - interval '26 hours' where id = $1`, [t.visit_id]);
    const last = (await c.query(`select last_activity_at from public.visits where id = $1`, [t.visit_id])).rows[0].last_activity_at;
    await c.query(`select private.job_day_end()`);
    const v = await visit(t.visit_id);
    expect(v).toMatchObject({ status: "closed", checkout_kind: "day_end", outcome: "incomplete" });
    expect(v.checked_out_at.getTime()).toBe(last.getTime());
    expect((await c.query(`select state from public.queue_entries where id = $1`, [t.queue_entry_id])).rows[0].state).toBe("left");
    // One group: the token's close is its own event in the checkout's group.
    const ev = (await c.query(`select kind, data ->> 'group' g from public.events where visit_id = $1 and kind = 'visit.checked_out'`, [t.visit_id])).rows[0];
    expect((await c.query(`select count(*)::int n from public.events where data ->> 'group' = $1 and kind = 'queue.left'`, [ev.g])).rows[0].n).toBe(1);
  });

  it("the nightly checkout closes only visits of a day that is over, can be switched off, and a correction reopens (D-0141)", async () => {
    const c = await db();
    const fresh = await walkIn();
    const old = await walkIn();
    movedVisits.push(old.visit_id);
    await c.query(`update public.visits set checked_in_at = now() - interval '30 hours', business_date = business_date - 1 where id = $1`, [old.visit_id]);
    // Switched off for this location: nothing closes.
    await call(org.adminId, "set_setting", [cid(), "location", org.locationId, "checkout.day_end_enabled", false]);
    await c.query(`select private.job_day_end()`);
    expect((await visit(old.visit_id)).status).toBe("open");
    // Back on: the old visit closes, the one of today stays open.
    await call(org.adminId, "reset_setting", [cid(), "location", org.locationId, "checkout.day_end_enabled"]);
    await c.query(`select private.job_day_end()`);
    expect((await visit(old.visit_id))).toMatchObject({ status: "closed", checkout_kind: "day_end" });
    expect((await visit(fresh.visit_id)).status).toBe("open");
    // A manager's correction reverses the close and its token, and the sweep leaves it until the next night.
    const e = (await c.query(`select id from public.events where visit_id = $1 and kind = 'visit.checked_out'`, [old.visit_id])).rows[0].id;
    await call(manager, "correct_event", [cid(), e, "Still here"]);
    expect((await visit(old.visit_id)).status).toBe("open");
    expect((await c.query(`select state, closed_at from public.queue_entries where id = $1`, [old.queue_entry_id])).rows[0].closed_at).toBeNull();
    await c.query(`select private.job_day_end()`);
    expect((await visit(old.visit_id)).status).toBe("open");
    await call(desk, "checkout", [cid(), old.visit_id, null]);
    await call(desk, "checkout", [cid(), fresh.visit_id, null]);
  });

  it("the nightly checkout also runs at a location that inherits its organisation's time zone", async () => {
    const c = await db();
    const zone = (await c.query(`select time_zone from public.locations where id = $1`, [org.locationId])).rows[0].time_zone;
    const ent = (await c.query(`select entity_id, (select default_time_zone from public.entities e where e.id = l.entity_id) z from public.locations l where l.id = $1`, [org.locationId])).rows[0];
    await c.query(`update public.entities set default_time_zone = $2 where id = $1`, [ent.entity_id, zone]);
    await c.query(`update public.locations set time_zone = null where id = $1`, [org.locationId]);
    try {
      const old = await walkIn();
      movedVisits.push(old.visit_id);
      await c.query(`update public.visits set checked_in_at = now() - interval '30 hours', business_date = business_date - 1 where id = $1`, [old.visit_id]);
      await c.query(`select private.job_minute()`);
      expect((await visit(old.visit_id))).toMatchObject({ status: "closed", checkout_kind: "day_end" });
      expect((await c.query(`select closed_at from public.queue_entries where id = $1`, [old.queue_entry_id])).rows[0].closed_at).not.toBeNull();
    } finally {
      await c.query(`update public.locations set time_zone = $2 where id = $1`, [org.locationId, zone]);
      await c.query(`update public.entities set default_time_zone = $2 where id = $1`, [ent.entity_id, ent.z]);
    }
  });

  it("a location makes only the counter types it has on (#23)", async () => {
    await call(org.adminId, "set_setting", [cid(), "location", org.locationId, "counters.create_types", JSON.stringify(["service"])]);
    expect(await errorOf(call(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Extra stop", type: "touchpoint" }]))).toBe("counter_type_off");
    expect((await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk 9", type: "service" }])).id).toBeTruthy();
    await call(org.adminId, "reset_setting", [cid(), "location", org.locationId, "counters.create_types"]);
  });
});

describe("front desk views and tags", () => {
  it("tags set and undo; the trail lists the visit's day", async () => {
    const t = await walkIn();
    const tag = (await call<{ id: string }>(org.adminId, "save_tag", [cid(), null, { name: "Priority", colour: "red" }]).catch(async () => {
      const r = await (await db()).query(`insert into public.tags (entity_id, name, colour) values ($1, 'Priority', 'red') returning id`, [org.entityId]);
      return { id: r.rows[0].id as string };
    })).id;
    const r = await call<{ event_id: string }>(desk, "set_tag", [cid(), t.visit_id, tag, true]);
    expect((await (await db()).query(`select count(*)::int n from public.visit_tags where visit_id = $1`, [t.visit_id])).rows[0].n).toBe(1);
    expect((await call<{ tag_ids: string[] }>(desk, "visit_trail", [t.visit_id])).tag_ids).toEqual([tag]);
    await call(desk, "undo_event", [cid(), r.event_id]);
    expect((await (await db()).query(`select count(*)::int n from public.visit_tags where visit_id = $1`, [t.visit_id])).rows[0].n).toBe(0);
    await serve(t);
    await call(tpUser, "tap", [cid(), tp, t.visit_id]);
    const trail = await call<{ steps: { kind: string; counter_name: string | null }[] }>(desk, "visit_trail", [t.visit_id]);
    expect(trail.steps.map((s) => s.kind)).toEqual(expect.arrayContaining(["visit.walk_in", "queue.called", "queue.served", "touch.tapped"]));
    type Lists = { last_seen: { counter_name: string; visits: { visit_id: string }[] }[]; live: { median_minutes: number | null; mean_minutes: number | null } };
    // Every service of this test lasts a moment, and one under 30 seconds never counts (04 §5.1, D-0306).
    expect((await call<Lists>(desk, "front_desk_lists", [org.locationId])).live).toMatchObject({ median_minutes: null, mean_minutes: null });
    const five = await walkIn();
    await (await db()).query(`create or replace function qd_test.age_calls() returns trigger language plpgsql as $$ begin new.last_called_at := new.last_called_at - interval '5 minutes'; return new; end $$`);
    await (await db()).query(`create trigger age_calls before update on public.queue_entries for each row when (new.state = 'called' and old.state <> 'called') execute function qd_test.age_calls()`);
    try { await serve(five); } finally { await (await db()).query(`drop trigger age_calls on public.queue_entries`); }
    const lists = await call<Lists>(desk, "front_desk_lists", [org.locationId]);
    expect(Math.round(Number(lists.live.median_minutes))).toBe(5);
    expect(Math.round(Number(lists.live.mean_minutes))).toBe(5);
    expect(lists.last_seen.find((x) => x.counter_name === "Document check")?.visits.map((v) => v.visit_id)).toContain(t.visit_id);
  });

  it("rebuilding visits and orders from events equals the cache", async () => {
    const c = await db();
    const rv = await c.query(`select visit_id, status from private.project_visits($1, $2) where visit_id <> all ($3) order by 1`, [org.locationId, today, movedVisits]);
    const cv = await c.query(`select id visit_id, status from public.visits where location_id = $1 and business_date = $2 and id <> all ($3) order by 1`, [org.locationId, today, movedVisits]);
    expect(rv.rows).toEqual(cv.rows);
    const ro = await c.query(`select order_id, stage_position, status, started_at, ready_at, collected_at from private.project_pipeline_orders($1, $2) order by 1`, [org.locationId, today]);
    const co = await c.query(`select id order_id, stage_position, status, started_at, ready_at, collected_at from public.pipeline_orders where location_id = $1 order by 1`, [org.locationId]);
    expect(ro.rows.length).toBeGreaterThan(5);
    expect(ro.rows).toEqual(co.rows);
  });

  it("another organisation sees none of these orders", async () => {
    const r = await as(other.adminId, (c) => c.query(`select count(*)::int n from public.pipeline_orders`));
    expect(r.rows[0].n).toBe(0);
  });
});
