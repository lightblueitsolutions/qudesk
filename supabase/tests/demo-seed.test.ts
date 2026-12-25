/**
 * Phase 10: the demo organisation (09 §1) and the second synthetic organisation are made
 * by scripts/seed-demo.ts through the real functions, and the history gives the medians
 * the spec fixes (Arjun 10 min, Leena 13 min).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedDemo, type SeedResult } from "../../scripts/seed-demo";
import { demoDayStartHour, OPEN_SHIFT } from "../../tests/e2e/open-day";
import { asCommit, closeDb, db } from "./helpers";

let seeded: SeedResult;

beforeAll(async () => {
  const c = await db();
  // A previous run in the same test database leaves the slugs taken; start clean of them.
  if ((await c.query(`select 1 from public.entities where slug in ('demo', 'demo-bank')`)).rowCount) {
    throw new Error("demo slugs already present in the test database");
  }
  seeded = await seedDemo(c, { historyDays: 14 });
}, 120_000);
afterAll(closeDb);

const q = async (sql: string, args: unknown[] = []) => (await (await db()).query(sql, args)).rows;

describe("demo organisation", () => {
  it("is set up as 09 §1 describes", async () => {
    const e = seeded.demo!.entityId;
    const [org] = await q(`select name, location_word, org_number from public.entities where id = $1`, [e]);
    expect(org.name).toBe("QuDesk Demo");
    expect(org.location_word).toBe("Centre");
    const counters = await q(`select name, type from public.counters where entity_id = $1 order by number`, [e]);
    expect(counters.map((r) => `${r.type}:${r.name}`)).toEqual([
      "front_desk:Reception", "service:Desk 1", "service:Desk 2", "touchpoint:Document check", "touchpoint:Device setup", "pipeline:Issue desk", "pipeline:Preparation",
      "service:Desk 3", "service:Desk 4", "service:Desk 5",
    ]);
    const labels = await q(`select key, singular from public.labels where entity_id = $1 order by key`, [e]);
    expect(Object.fromEntries(labels.map((r) => [r.key, r.singular]))).toMatchObject({ provider: "Advisor", person: "Customer", hall: "Lounge", ready: "Ready for collection" });
    expect((await q(`select seats from public.halls where entity_id = $1 and is_default`, [e]))[0].seats).toBe(40);
    expect((await q(`select count(*)::int n from public.users where entity_id = $1`, [e]))[0].n).toBe(14); // 13 + demo-desk, one user per template role (D-0207)
    expect((await q(`select count(*)::int n from public.displays where entity_id = $1`, [e]))[0].n).toBe(3);
    expect((await q(`select count(*)::int n from public.tags where entity_id = $1`, [e]))[0].n).toBe(3);
    expect((await q(`select username from public.users where id = $1`, [seeded.demo!.adminId]))[0].username).toBe("demo");
    // No seed product admin is left behind.
    expect((await q(`select count(*)::int n from public.platform_admins where username like 'seed_%'`))[0].n).toBe(0);
  });

  it("future shifts come from the weekly patterns", async () => {
    const r = await q(`select count(*)::int n from public.shifts where entity_id = $1 and business_date >= private.business_date($2)`,
      [seeded.demo!.entityId, seeded.demo!.locationId]);
    expect(r[0].n).toBeGreaterThan(100);
  });

  it("history gives Arjun a 10-minute and Leena a 13-minute service median", async () => {
    const [mgr] = await q(`select u.id from public.users u where u.entity_id = $1 and u.username = 'demo-manager'`, [seeded.demo!.entityId]);
    const today = (await q(`select private.business_date($1)::text d`, [seeded.demo!.locationId]))[0].d as string;
    const from = (await q(`select ($1::date - 14)::text d`, [today]))[0].d;
    const to = (await q(`select ($1::date - 1)::text d`, [today]))[0].d;
    const r = await asCommit(mgr.id, (c) => c.query(`select public.report_run('service', $1) r`, [{ location_ids: [seeded.demo!.locationId], from, to }]));
    const rows = r.rows[0].r.rows as { provider: string; median_min: number }[];
    const by = Object.fromEntries(rows.map((x) => [x.provider, x]));
    expect(Number(by.Arjun!.median_min)).toBe(10);
    expect(Number(by.Leena!.median_min)).toBe(13);
  });

  it("fills out the centre with Indian names, onward visits and upcoming bookings (D-0132)", async () => {
    const e = seeded.demo!.entityId;
    const [names] = await q(`select count(*)::int n, count(*) filter (where position(' ' in name) > 0)::int full_names from public.persons where entity_id = $1`, [e]);
    expect(names.n).toBeGreaterThan(300);
    expect(names.full_names).toBe(names.n);
    expect((await q(`select full_name from public.users where entity_id = $1 and username = 'demo-reception'`, [e]))[0].full_name).toBe("Divya Menon");
    const providers = await q(`select name from public.providers where entity_id = $1 order by name`, [e]);
    expect(providers.map((r) => r.name)).toEqual(["Arjun", "Imran", "Leena", "Meera", "Rahul"]);
    const kinds = await q(`select kind, count(*)::int n from public.events where entity_id = $1 group by kind`, [e]);
    const n = Object.fromEntries(kinds.map((r) => [r.kind, r.n]));
    expect(n["touch.tapped"]).toBeGreaterThan(50);
    expect(n["order.created"]).toBeGreaterThan(20);
    expect(n["order.ready"]).toBe(n["order.created"]);
    const [orders] = await q(`select count(*) filter (where status = 'collected')::int collected, count(*)::int n from public.pipeline_orders where entity_id = $1`, [e]);
    expect(orders.collected).toBeGreaterThan(orders.n / 2);
    expect((await q(`select count(*)::int n from public.bookings where entity_id = $1 and outcome = 'no_show'`, [e]))[0].n).toBeGreaterThan(5);
    const upcoming = await q(`select count(*)::int n from public.bookings where entity_id = $1 and status = 'booked' and business_date > private.business_date($2)`,
      [e, seeded.demo!.locationId]);
    expect(upcoming[0].n).toBeGreaterThan(20);
    // Every synthetic mobile is in a made-up range.
    expect((await q(`select count(*)::int n from public.contacts where entity_id = $1 and phone_e164 !~ '^\\+91(90|7000)'`, [e]))[0].n).toBe(0);
    // Onward visits reach the facts the reports read.
    expect((await q(`select count(*)::int n from public.report_facts where entity_id = $1 and fact = 'onward' and flag`, [e]))[0].n).toBeGreaterThan(50);
  });

  it("re-running adds nothing to days already made", async () => {
    const e = seeded.demo!.entityId;
    const count = async () => (await q(`select count(*)::int n from public.events where entity_id = $1 and kind <> 'booking.created'`, [e]))[0].n;
    const before = await count();
    await seedDemo(await db(), { historyDays: 14, bookingDays: 0 });
    expect(await count()).toBe(before);
  });

  it("the history is in the event log", async () => {
    const r = await q(`select count(*)::int n from public.events where entity_id = $1 and kind = 'queue.served'`, [seeded.demo!.entityId]);
    expect(r[0].n).toBeGreaterThan(100);
  });
});

describe("second synthetic organisation", () => {
  it("uses its own words with no code change", async () => {
    const e = seeded.bank!.entityId;
    const [org] = await q(`select location_word from public.entities where id = $1`, [e]);
    expect(org.location_word).toBe("Branch");
    const labels = await q(`select key, singular from public.labels where entity_id = $1`, [e]);
    expect(Object.fromEntries(labels.map((r) => [r.key, r.singular]))).toMatchObject({ provider: "Teller", token: "Ticket", counter: "Window" });
    const counters = await q(`select count(*)::int n from public.counters where entity_id = $1`, [e]);
    expect(counters[0].n).toBe(6);
    expect((await q(`select count(*)::int n from public.users where entity_id = $1`, [e]))[0].n).toBe(2);
  });

  it("re-running skips both organisations", async () => {
    const again = await seedDemo(await db(), { historyDays: 1 });
    expect(again.demo).toBeNull();
    expect(again.bank).toBeNull();
  });
});

describe("the browser tests' open shift", () => {
  it("is open, and today stays today, for the next 45 minutes at every moment of a day", async () => {
    const c = await db();
    const bad: string[] = [];
    await c.query("begin");
    try {
      for (let m = 0; m < 24 * 60; m += 5) {
        const now = new Date(Date.UTC(2026, 11, 25, 0, m));
        const later = new Date(now.getTime() + 45 * 60_000);
        await c.query(`update public.locations set day_start_hour = $2 where id = $1`, [seeded.demo!.locationId, demoDayStartHour(now)]);
        const w = (await c.query(`${OPEN_SHIFT} select count(*)::int n, bool_and(win.s <= $1 and win.e >= $2::timestamptz and win.d = private.business_date(win.id, $2)) ok from win`, [now, later])).rows[0];
        if (w.n !== 1 || !w.ok) bad.push(now.toISOString());
      }
    } finally { await c.query("rollback"); }
    expect(bad).toEqual([]);
  });
});
