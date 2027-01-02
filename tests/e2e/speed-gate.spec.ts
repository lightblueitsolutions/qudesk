import { gzipSync } from "node:zlib";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { Client } from "pg";
import { E2E } from "./env";
import { SETTINGS_SCREENS } from "@/lib/settings/screens";
import { signIn, trustThisBrowser, withSecondLocation } from "./helpers";

/**
 * Speed gate (LBIT v6 §13.3 C12, D-0170). Fails the build when a main page goes over its
 * budget for database round trips per render, server render time (p95 of 10), or first-load
 * JavaScript, or when a call or a move takes more than 5 seconds to show on reception and
 * on the receiving counter (owner's hard rule, live updates first).
 *
 * Round trips are counted from pg_stat_statements: every PostgREST request sets the JWT
 * claims once, so one `set_config(request.jwt.claims)` call is one trip.
 */

const RENDER_P95_MS = 500;
const JS_BUDGET_KB = 200;
const LIVE_BUDGET_MS = 5_000;

/**
 * Round trips for one server render of each page, as measured on the C5 build. Trips in one
 * wave run in parallel; this counts them all, so any new read on a page shows up here.
 */
const TRIPS: Record<string, number> = {
  "/today": 4,
  "/all": 4,
  "/bookings": 11,
  "/live": 5,
  "/shifts": 12,
  "/register": 4,
  "/reports": 5,
  "/settings": 5,
  "front desk": 4,
  "service counter": 4,
};

let db: Client;
test.beforeAll(async () => {
  db = new Client({ connectionString: E2E.dbUrl });
  await db.connect();
});
test.afterAll(async () => { await db.end(); });

// The proxy's session check (v6.1 §5.5, D-0201) is one more trip on every full page load,
// before the render; it is counted apart so the budgets stay about the page itself.
const trips = async () =>
  Number((await db.query(`select coalesce(sum(calls), 0) n from extensions.pg_stat_statements where query like '%set_config%request.jwt.claims%'`)).rows[0].n)
  - Number((await db.query(`select coalesce(sum(calls), 0) n from extensions.pg_stat_statements where query like '%auth_session_check%' and query not like '%pg_stat_statements%'`)).rows[0].n);

async function counterId(name: string): Promise<string> {
  const r = await db.query(`select c.id from public.counters c join public.entities e on e.id = c.entity_id where e.slug = 'demo' and c.name = $1 limit 1`, [name]);
  return r.rows[0].id as string;
}

async function signedIn(browser: Browser, username: string, email: string): Promise<Page> {
  const device = await trustThisBrowser(email);
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await ctx.addCookies([{ name: "qd_device", value: device, url: E2E.appUrl }]);
  const page = await ctx.newPage();
  await signIn(page, username, email);
  return page;
}

test("main pages stay inside their round-trip, render-time and JavaScript budgets", async ({ browser }) => {
  test.setTimeout(240_000);
  // All tests share one browser. A page an earlier test left open re-reads itself every 20 seconds
  // (4 trips), and those would be counted as this page's: close whatever is still open.
  await Promise.all(browser.contexts().map((c) => c.close()));
  const page = await signedIn(browser, "demo", "demo-owner@example.invalid");
  const pages: [string, string][] = [
    ...["/today", "/all", "/bookings", "/live", "/shifts", "/register", "/reports", "/settings"].map((p) => [p, p] as [string, string]),
    ["front desk", `/w/${await counterId("Reception")}`],
    ["service counter", `/w/${await counterId("Desk 1")}`],
  ];
  const gz = new Map<string, number>();
  const over: string[] = [];
  // First-load JS: the module scripts in the HTML (noModule polyfills never load in a current browser).
  const firstLoad = async (html: string) => {
    const srcs = [...new Set([...html.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1]!)
      .filter((a) => !/nomodule/i.test(a)).map((a) => /src="([^"]*\/_next\/static\/[^"]+\.js)"/.exec(a)?.[1]).filter((s): s is string => !!s))];
    let kb = 0;
    for (const s of srcs) {
      if (!gz.has(s)) gz.set(s, gzipSync(await (await page.request.get(s)).body()).length);
      kb += gz.get(s)! / 1024;
    }
    return kb;
  };
  const measure = async (name: string, start: string) => {
    // /reports and /settings redirect to their first section: measure that page.
    await page.goto(start, { waitUntil: "domcontentloaded" });
    if (start === "/reports" || start === "/settings") await page.waitForURL(new RegExp(`^[^?]*${start}/[a-z_-]+`));
    const path = new URL(page.url()).pathname;
    if (start === "/all") expect(path).toBe("/all");
    await page.goto("about:blank"); // no live page open while trips are counted
    const get = () => page.request.get(path);
    await get(); // warm the server
    // Trips: one render, with nothing else running (no open live page).
    await new Promise((r) => setTimeout(r, 300));
    const t0 = await trips();
    const res = await get();
    const n = (await trips()) - t0;
    if (n > TRIPS[name]!) over.push(`${name}: ${n} round trips (budget ${TRIPS[name]})`);
    // Render time: p95 of 10.
    const times: number[] = [];
    for (let i = 0; i < 10; i++) { const s = Date.now(); await get(); times.push(Date.now() - s); }
    times.sort((a, b) => a - b);
    const p95 = times[Math.ceil(times.length * 0.95) - 1]!;
    if (p95 > RENDER_P95_MS) over.push(`${name}: render p95 ${p95} ms (budget ${RENDER_P95_MS})`);
    const kb = await firstLoad(await res.text());
    if (kb > JS_BUDGET_KB) over.push(`${name}: first-load JS ${Math.round(kb)} KB gzip (budget ${JS_BUDGET_KB})`);
    console.log(`${name}: ${n} trips, render p95 ${p95} ms, JS ${Math.round(kb)} KB`);
  };
  for (const [name, start] of pages) await (start === "/all" ? withSecondLocation(() => measure(name, start)) : measure(name, start));
  // Every settings screen sends only its own code (D-0474).
  for (const s of SETTINGS_SCREENS.filter((x) => x.id !== "shifts")) {
    const kb = await firstLoad(await (await page.request.get(`/settings/${s.id}`)).text());
    console.log(`/settings/${s.id}: JS ${Math.round(kb)} KB`);
    if (kb > JS_BUDGET_KB) over.push(`/settings/${s.id}: first-load JS ${Math.round(kb)} KB gzip (budget ${JS_BUDGET_KB})`);
  }
  expect(over).toEqual([]);
});

test("a call or a move shows on reception and on the receiving counter within 5 seconds", async ({ browser }) => {
  test.setTimeout(120_000);
  const reception = await counterId("Reception");
  const desk1 = await counterId("Desk 1");
  const desk2 = await counterId("Desk 2");
  const shifts = Object.fromEntries((await db.query(
    `select counter_id, id from public.shifts where counter_id = any($1) and status = 'active' and now() between starts_at and ends_at`, [[desk1, desk2]])).rows
    .map((r) => [r.counter_id as string, r.id as string]));
  // global-setup.ts opens one on every service counter, at any hour.
  expect([shifts[desk1], shifts[desk2]], "an open shift on Desk 1 and Desk 2").toEqual([expect.any(String), expect.any(String)]);

  const asDemo = async (sql: string, args: unknown[]) => {
    await db.query("begin");
    try {
      const u = (await db.query(`select id from public.users where username = 'demo' limit 1`)).rows[0].id;
      // A session of its own, recorded like a sign-in through QuDesk (D-0280).
      const session = (await db.query(`insert into auth.sessions (id, user_id) values (gen_random_uuid(), $1) returning id`, [u])).rows[0].id;
      await db.query(`insert into private.app_sessions (id, entity_id, user_id, sign_in_complete, second_step_at, second_step_by) select $1, entity_id, id, true, now(), 'app' from public.users where id = $2`, [session, u]);
      await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: u, role: "authenticated", session_id: session })]);
      await db.query("set local role authenticated");
      const r = await db.query(sql, args);
      await db.query("commit");
      return r.rows;
    } catch (e) { await db.query("rollback"); throw e; }
  };
  for (let i = 0; i < 3; i++) {
    await asDemo(`select public.walk_in(gen_random_uuid(), $1)`, [{ shift_id: shifts[desk1], name: `Live check ${i}`, no_mobile: true, source_counter_id: reception, override_reason: "Speed gate" }]);
  }

  // Watch only the screens' own text; the clock and "Updated" stamps are ignored.
  const norm = (t: string) => t.replace(/Updated[^\n]*/g, "").replace(/\b\d{1,2}:\d{2}(:\d{2})?\s*(AM|PM)?/gi, "").replace(/\b\d+\s*(min|mins|m|s|sec|h)\b/gi, "").replace(/\s+/g, " ");
  const recep = await signedIn(browser, "demo-reception", "demo-reception@example.invalid");
  await recep.goto(`/w/${reception}`, { waitUntil: "networkidle" });
  const leena = await signedIn(browser, "demo-leena", "demo-leena@example.invalid");
  await leena.goto(`/w/${desk2}`, { waitUntil: "networkidle" });
  await new Promise((r) => setTimeout(r, 2_000));
  const text = (p: Page) => p.locator("main").innerText().then(norm).catch(() => "");
  const seen = async (p: Page, before: string, t0: number) => {
    while (Date.now() - t0 < 15_000) { if ((await text(p)) !== before) return Date.now() - t0; await new Promise((r) => setTimeout(r, 50)); }
    return Infinity;
  };

  // A call at Desk 1 shows on reception.
  const before = await text(recep);
  let t0 = Date.now();
  await asDemo(`select public.call_next(gen_random_uuid(), $1) r`, [desk1]);
  const callMs = await seen(recep, before, t0);
  // Moving the next waiting token to Desk 2 shows on reception and on Desk 2.
  const next = (await db.query(
    `select q.id from public.queue_entries q join public.shifts s on s.queue_id = q.queue_id
     where s.id = $1 and q.closed_at is null and q.state in ('waiting', 'moved_back') order by q.sort_key limit 1`, [shifts[desk1]])).rows[0].id as string;
  const [rb, lb] = await Promise.all([text(recep), text(leena)]);
  t0 = Date.now();
  await asDemo(`select public.transfer(gen_random_uuid(), $1, $2, '{}'::jsonb)`, [next, shifts[desk2]]);
  const [moveRecep, moveDesk2] = await Promise.all([seen(recep, rb, t0), seen(leena, lb, t0)]);
  console.log(`live: call → reception ${callMs} ms; move → reception ${moveRecep} ms, Desk 2 ${moveDesk2} ms`);
  expect(callMs).toBeLessThanOrEqual(LIVE_BUDGET_MS);
  expect(moveRecep).toBeLessThanOrEqual(LIVE_BUDGET_MS);
  expect(moveDesk2).toBeLessThanOrEqual(LIVE_BUDGET_MS);
});
