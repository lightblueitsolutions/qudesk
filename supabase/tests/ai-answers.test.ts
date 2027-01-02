/**
 * What an AI app gets back (v8.1 §22.3, D-0422): every tool and every report, run for the person with the most rights in
 * a branch full of visitors whose name and number are easy to recognise. Neither may appear anywhere, also not in the
 * AI Activity. The tools run as they do on the server, against the real database functions.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createT, GENERIC_LABELS } from "../../lib/labels/format";
import { REPORTS } from "../../lib/reports/catalogue";
import { businessDate } from "../../lib/time/clock";
import { asClaims, asCommit, as, cid, closeDb, db, SERVER_SECRET } from "./helpers";
import { openBranch, one, rows, type OpenBranch, type Token } from "./open-branch";
import { reportDay } from "./report-day";

vi.mock("server-only", () => ({}));

const NAME = "Zebulon Quixworth";
const NUMBER = "9812345678";
/** The name, any part of it, and the number however it is written. */
const FOUND = /zebulon|quixworth|98123[\s-]*45678|12345[\s-]*678/i;

let b: OpenBranch;
let claims: Record<string, unknown>;
let tools: typeof import("../../lib/mcp/tools");
let reference: string;
let token: Token;

/** The database client of an AI app's request: each call is one statement with its token and QuDesk's proof. */
const client = (who: () => Record<string, unknown>) => ({
  rpc: async (fn: string, args: Record<string, unknown> = {}) => {
    const keys = Object.keys(args);
    try {
      const r = await asClaims(who(), (c) => c.query(`select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) r`,
        keys.map((k) => (args[k] !== null && typeof args[k] === "object" && !Array.isArray(args[k]) ? JSON.stringify(args[k]) : args[k]))), { commit: true });
      return { data: r.rows[0].r, error: null };
    } catch (e) {
      return { data: null, error: { message: (e as Error).message } };
    }
  },
}) as unknown as SupabaseClient;

const context = (over: Partial<import("../../lib/mcp/tools").ToolContext["locations"][number]> = {}) => ({
  db: client(() => claims), t: createT(GENERIC_LABELS), currentLocationId: b.org.locationId,
  locations: [{ id: b.org.locationId, code: "01", name: "Main", time_zone: b.zone, day_start_hour: 0, ...over }],
});
const run = async (name: string, args: Record<string, unknown> = {}) => {
  const out = await tools.runTool(context(), name, args);
  return { ...out, text: JSON.stringify(out) };
};

beforeAll(async () => {
  tools = await import("../../lib/mcp/tools");
  b = await openBranch("aians");
  const sl = await b.shift(b.c1, b.leena, -120, 240);
  const d = reportDay(b, b.today);
  // Someone waiting, someone being served, a cancelled booking with the name and number typed into the reason.
  token = await b.walkIn(sl, NAME);
  const second = await b.walkIn(sl, NAME);
  await asCommit(b.manager, (c) => c.query(`select public.call_next($1, $2)`, [cid(), b.c1])).catch(() => undefined);
  const booking = await d.booking(sl);
  const gone = await d.booking(sl);
  await asCommit(b.org.adminId, (c) => c.query(`select public.cancel_booking($1, $2, $3)`, [cid(), gone, `${NAME} rang from 98123 45678`]));
  reference = (await one<{ reference: string }>(`select reference from public.bookings where id = $1`, [booking])).reference;
  // A finished day in the past for the reports.
  const y = reportDay(b, (await one<{ d: string }>(`select ($1::date - 1)::text d`, [b.today])).d);
  const ys = await y.shift(b.c1, b.leena, "08:00", "12:00");
  for (let i = 0; i < 6; i++) {
    const bk = await y.booking(ys, { outcome: "checked_in" });
    const v = await y.visit("booking", b.leena, `08:${10 + i}`, { booking: bk, out: `09:${10 + i}` });
    const e = await y.entry(v, ys, `08:${10 + i}`, "served", { closed: `08:${40 + i}`, called: `08:${30 + i}` });
    await y.called(e, v, b.c1, `08:${30 + i}`);
    await y.served(e, v, b.c1, `08:${30 + i}`, `08:${40 + i}`);
  }
  for (const outcome of ["no_show", "cancelled"]) await y.booking(ys, { outcome });
  const left = await y.visit("walk_in", b.leena, "08:20", { out: "09:00", outcome: "incomplete" });
  await y.entry(left, ys, "08:20", "left", { closed: "09:00" });
  // Every visitor of this organisation is called the same and has a number that ends the same.
  await rows(`update public.persons set name = $2 where entity_id = $1`, [b.org.entityId, NAME]);
  await rows(`update public.contacts c set phone_e164 = '+' || (90 + x.n) || $2 from (select id, row_number() over (order by id) n from public.contacts where entity_id = $1) x where x.id = c.id`,
    [b.org.entityId, NUMBER]);
  expect(second.visit_id).toBeTruthy();

  await asCommit(b.org.adminId, (c) => c.query(`select public.set_my_ai_access($1, true)`, [cid()]));
  const app = (await rows<{ id: string }>(`insert into auth.oauth_clients (client_name) values ('Claude') returning id`))[0]!.id;
  const opened = await as(null, async (c) => (await c.query(`select public.ai_connection_open($1, $2, $3, true) r`, [SERVER_SECRET, b.org.adminId, app])).rows[0].r, { commit: true });
  expect(opened).toMatchObject({ ok: true });
  const session = randomUUID();
  await rows(`insert into auth.sessions (id, user_id, oauth_client_id) values ($1, $2, $3)`, [session, b.org.adminId, app]);
  claims = { sub: b.org.adminId, session_id: session, client_id: app };
});
afterAll(closeDb);

describe("no name and no number of a visitor reaches an AI app", () => {
  it("the same person does get them on the screen, so this test would see them", async () => {
    const r = await as(b.org.adminId, async (c) => (await c.query(`select public.bookings_for_day($1, $2) r`, [b.org.locationId, b.today])).rows[0].r);
    expect(JSON.stringify(r)).toMatch(/Zebulon/);
    expect(JSON.stringify(r)).toMatch(/9812345678/);
  });

  it("in any tool that looks", async () => {
    for (const [name, args] of [["my_access", {}], ["today_summary", {}], ["live_view", {}], ["list_bookings", {}], ["list_bookings", { date: b.today }],
      ["find_token", { query: String(token.token_number) }], ["find_token", { query: reference }]] as [string, Record<string, unknown>][]) {
      const out = await run(name, args);
      expect(`${name}: ${out.refused}`).toBe(`${name}: false`);
      expect(out.text).not.toMatch(FOUND);
    }
  });

  it("in any report, for one branch or all, for any period", async () => {
    const filled = new Set<string>();
    for (const r of REPORTS) {
      for (const args of [{ report: r.id }, { report: r.id, location: "all", period: "today" }, { report: r.id, from: b.today, to: b.today }]) {
        const out = await run("run_report", args);
        expect(`${r.id}: ${out.refused}`).toBe(`${r.id}: false`);
        expect(out.text).not.toMatch(FOUND);
        const data = out.result.structuredContent as { rows?: unknown[] };
        if (data.rows?.length) filled.add(r.id);
      }
    }
    // Not proven by empty reports. These five read nothing here; none of their functions reads a person, a contact or a typed reason.
    expect(REPORTS.map((r) => r.id).filter((id) => !filled.has(id)).sort()).toEqual(["discipline", "forecast", "pipeline", "transfers", "uptime"]);
  });

  it("when it checks somebody in or cancels, or asks with a name or a number", async () => {
    for (const query of [NAME.split(" ")[0]!, NUMBER, `91${NUMBER}`, NAME]) {
      const out = await run("find_token", { query });
      expect(out.text).not.toMatch(FOUND); // not even in the activity line
    }
    const done = await run("check_in", { reference });
    expect(done.refused).toBe(false);
    expect(done.text).toMatch(/token_number/);
    expect(done.text).not.toMatch(FOUND);
  });
});

describe("the answers stay right", () => {
  it("dates and times arrive as they are", async () => {
    const day = (await run("list_bookings", { date: b.today })).result.structuredContent as { bookings: { starts_at: string; ends_at: string; bracket_start?: string }[] };
    expect(day.bookings.length).toBeGreaterThan(0);
    for (const x of day.bookings) {
      expect(Date.parse(x.starts_at)).toBeLessThan(Date.parse(x.ends_at));
      expect(x.bracket_start).toBeUndefined();
    }
    const report = (await run("run_report", { report: "service", period: "7d" })).result.structuredContent as { from: string; to: string };
    expect(report.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(report.to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("'today' in the list of bookings is the branch's business day (V9)", async () => {
    // The clock of the branch says 03:30, and its day starts at 5: still yesterday's business day.
    const ahead = ((3 - new Date().getUTCHours() + 36) % 24) - 12;
    const zone = ahead === 0 ? "Etc/GMT" : `Etc/GMT${ahead > 0 ? "-" : "+"}${Math.abs(ahead)}`;
    const calls: Record<string, unknown>[] = [];
    const ctx = { ...context({ time_zone: zone, day_start_hour: 5 }), db: { rpc: async (_: string, a: Record<string, unknown>) => { calls.push(a); return { data: { bookings: [] }, error: null }; } } as unknown as SupabaseClient };
    await tools.runTool(ctx, "list_bookings", {});
    const calendar = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date());
    expect(calls[0]!.p_date).toBe(businessDate(new Date(), zone, 5));
    expect(calls[0]!.p_date).not.toBe(calendar);
    const before = await one<{ time_zone: string; day_start_hour: number }>(`select time_zone, day_start_hour from public.locations where id = $1`, [b.org.locationId]);
    await rows(`update public.locations set time_zone = $2, day_start_hour = 5 where id = $1`, [b.org.locationId, zone]);
    expect(calls[0]!.p_date).toBe((await one<{ d: string }>(`select private.business_date($1)::text d`, [b.org.locationId])).d);
    await rows(`update public.locations set time_zone = $2, day_start_hour = $3 where id = $1`, [b.org.locationId, before.time_zone, before.day_start_hour]);
  });

  it("a booking reference arrives whole in every format a company can choose, and works for a lookup", async () => {
    const sl = await b.shift(b.c2, b.arjun, 200, 260);
    const id = await reportDay(b, b.today).booking(sl);
    const real = (await one<{ reference: string }>(`select reference from public.bookings where id = $1`, [id])).reference;
    for (const ref of ["BK-1226-001", "BK-1226-0002", "BK-261226-000003", "1226-0004", "261226-05", "000006", "9907", "Z-977", "LONGPREFIX-1226-1000"]) {
      await rows(`update public.bookings set reference = $2 where id = $1`, [id, ref]);
      const list = (await run("list_bookings", { date: b.today })).result.structuredContent as { bookings: { reference: string }[] };
      expect(list.bookings.map((x) => x.reference)).toContain(ref);
      expect((await run("find_token", { query: ref })).result.structuredContent).toMatchObject({ result: { reference: ref } });
    }
    await rows(`update public.bookings set reference = $2 where id = $1`, [id, real]);
  });

  it("a number that is a token and a booking gives both", async () => {
    const number = token.token;
    await rows(`update public.bookings set reference = $2 where reference = $1 and location_id = $3`, [reference, number, b.org.locationId]);
    expect((await run("find_token", { query: number })).result.structuredContent).toMatchObject({ result: { token: number }, booking: { reference: number } });
    await rows(`update public.bookings set reference = $1 where reference = $2 and location_id = $3`, [reference, number, b.org.locationId]);
    expect((await run("find_token", { query: number })).result.structuredContent).not.toHaveProperty("booking");
  });

  it("a lookup finds the booking of yesterday that the list showed", async () => {
    const yesterday = (await one<{ d: string }>(`select ($1::date - 1)::text d`, [b.today])).d;
    const list = (await run("list_bookings", { date: yesterday })).result.structuredContent as { bookings: { reference: string }[] };
    const ref = list.bookings[0]!.reference;
    expect((await run("find_token", { query: ref })).result.structuredContent).toMatchObject({ result: { reference: ref, business_date: yesterday } });
  });

  it("a fault inside a tool is told to QuDesk with the name of the function and nothing else", async () => {
    const broken = { ...context(), db: { rpc: async () => ({ data: null, error: { code: "57014", message: `canceling ${NAME}` } }) } as unknown as SupabaseClient };
    const out = await tools.runTool(broken, "live_view", {});
    expect(out.refused).toBe(true);
    expect(out.fault).toBe("live_view 57014");
    expect((await run("find_token", { query: "99999" })).fault).toBeUndefined();
  });

  it("a token or a reference that is not there is said to be not there", async () => {
    for (const query of ["99999", "NOPE-1"]) {
      const out = await run("find_token", { query });
      expect(out.refused).toBe(true);
      expect(out.result.isError).toBe(true);
      expect(out.result.content[0]!.text).toMatch(/^No /);
      expect(out.action).not.toContain(query);
    }
  });

  it("a cancellation says that it needs a reason before it asks to confirm", async () => {
    const sl = await b.shift(b.c2, b.arjun, -30, 120);
    const id = await reportDay(b, b.today).booking(sl);
    const ref = (await one<{ reference: string }>(`select reference from public.bookings where id = $1`, [id])).reference;
    const without = await run("cancel_booking", { reference: ref });
    expect(without.refused).toBe(true);
    expect(without.result.content[0]!.text).toMatch(/reason/i);
    const asked = await run("cancel_booking", { reference: ref, reason: "Asked for another day" });
    expect(asked.result.structuredContent).toMatchObject({ confirm_needed: true });
    expect((await one<{ status: string }>(`select status from public.bookings where id = $1`, [id])).status).toBe("booked");
    const done = await run("cancel_booking", { reference: ref, reason: "Asked for another day", confirm: true });
    expect(done.refused).toBe(false);
    expect((await one<{ outcome: string }>(`select outcome from public.bookings where id = $1`, [id])).outcome).toBe("cancelled");
    expect((await (await db()).query(`select diff ->> 'via_ai' v from public.audit_logs where resource_id = $1 and action = 'bookings.cancelled'`, [id])).rows[0].v).toBe("Claude");
  });
});
