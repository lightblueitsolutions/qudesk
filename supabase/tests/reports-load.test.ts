/**
 * Phase 9 check: a 3-month report on load-test data returns in under 5 seconds.
 * Synthetic facts for 3 locations x 92 closed days (about 500 facts a day each) are
 * stored as built days, then every report runs over the whole range, grouped by location.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asCommit, cid, closeDb, db, makeOrg, makeUser, type Org } from "./helpers";

let org: Org;
let manager: string;
let locs: string[];
let from: string;
let to: string;

const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args));
  return r.rows[0].r as T;
};

beforeAll(async () => {
  org = await makeOrg("reportsload");
  const c = await db();
  const extra = await c.query(
    `insert into public.locations (entity_id, location_code, name, time_zone)
     values ($1, 'LDB', 'Second', 'Asia/Kolkata'), ($1, 'LDC', 'Third', 'Asia/Kolkata') returning id`,
    [org.entityId]);
  locs = [org.locationId, ...extra.rows.map((r) => r.id as string)];
  manager = await makeUser(org, "branch_manager", locs);
  const providers: string[] = [];
  for (let i = 0; i < 6; i++)
    providers.push((await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: `P${i}`, target_minutes: 10, location_ids: locs }])).id);
  const r = await c.query(`select (private.business_date($1) - 92)::text f, (private.business_date($1) - 1)::text t`, [org.locationId]);
  from = r.rows[0].f;
  to = r.rows[0].t;
  // Facts in the shape facts_for_day writes, made in bulk.
  await c.query(
    `insert into public.report_facts (entity_id, location_id, business_date, rule, fact, provider_id, counter_id, user_id, ref_id, tag, flag, hour, weekday, seconds, extra)
     select $1, l, d::date, private.facts_rule(), k.fact, ($3::uuid[])[1 + (n % 6)], null, null, gen_random_uuid(),
       case k.fact when 'visit' then (array['booking', 'walk_in', 'direct'])[1 + n % 3] when 'lost' then (array['no_show', 'missed', 'walked_out'])[1 + n % 3]
         when 'onward' then (array['touchpoint', 'pipeline'])[1 + n % 2] when 'wait' then 'new' else null end,
       n % 4 <> 0, (9 + n % 9)::smallint, extract(isodow from d)::smallint, 60 + (n * 37) % 1800,
       case when k.fact = 'onward_any' then jsonb_build_object('targets', jsonb_build_array(gen_random_uuid())) else '{}'::jsonb end
     from unnest($2::uuid[]) l, generate_series($4::date, $5::date, interval '1 day') d,
       (values ('visit', 100), ('service', 110), ('wait', 100), ('served_visit', 95), ('onward', 30), ('onward_any', 25), ('lost', 8), ('booking', 60))
         k(fact, per_day), generate_series(1, k.per_day) n`,
    [org.entityId, locs, providers, from, to]);
  await c.query(
    `insert into private.report_days (location_id, business_date, rule)
     select l, d::date, private.facts_rule() from unnest($1::uuid[]) l, generate_series($2::date, $3::date, interval '1 day') d`,
    [locs, from, to]);
  await c.query(`analyze public.report_facts`);
});
afterAll(closeDb);

describe("load", () => {
  it("every report over 3 months of 3 locations returns in under 5 seconds", async () => {
    const n = (await (await db()).query(`select count(*)::int n from public.report_facts where entity_id = $1`, [org.entityId])).rows[0].n;
    expect(n).toBeGreaterThan(140000);
    const times: string[] = [];
    for (const report of ["onward", "discipline", "mix", "lead_time", "arrival", "service", "wait", "turnaround", "pipeline", "lost", "source",
      "heatmap", "transfers", "uptime", "forecast", "walked_out"]) {
      const t0 = performance.now();
      await call(manager, "report_run", [report, { location_ids: locs, from, to, group_by_location: true, split: "weekday" }]);
      const ms = performance.now() - t0;
      times.push(`${report} ${Math.round(ms)}`);
      expect(ms, `${report} took ${Math.round(ms)} ms`).toBeLessThan(5000);
    }
    console.log(`report ms: ${times.join(", ")}`);
  }, 180_000);

  it("without grouping, three locations add up to one row per provider or user", async () => {
    for (const [report, key] of [["mix", "provider_id"], ["discipline", "user_id"], ["service", "provider_id"]] as const) {
      const r = await call<{ rows: Record<string, unknown>[] }>(manager, "report_run", [report, { location_ids: locs, from, to }]);
      const keys = r.rows.map((x) => x[key]);
      expect(new Set(keys).size, report).toBe(keys.length);
    }
    const grouped = await call<{ rows: Record<string, unknown>[] }>(manager, "report_run", ["mix", { location_ids: locs, from, to, group_by_location: true }]);
    expect(new Set(grouped.rows.map((x) => x.location_id)).size).toBe(3);
  }, 60_000);
});
