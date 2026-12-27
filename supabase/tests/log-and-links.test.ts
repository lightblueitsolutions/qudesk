/** The audit trail as a file, what can be corrected on the live log, and how many bookings each public link brought (D-0475 to D-0477). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cid, closeDb, db, errorOf, longCode, makeOrg, makeUser, type Org } from "./helpers";
import { call, one, openBranch, type OpenBranch } from "./open-branch";

let b: OpenBranch;
let other: Org;
let shift: string;
beforeAll(async () => {
  b = await openBranch("loglinks");
  other = await makeOrg("loglinksother");
  shift = await b.shift(b.c1, b.leena, -60, 180);
});
afterAll(closeDb);

describe("the audit trail as a file", () => {
  type File = { rows: { id: number; action: string; location_id: string | null; actor_display_name: string | null }[] };
  const file = (user: string, filters: Record<string, unknown> = {}) => call<File>(user, "audit_export", [JSON.stringify(filters)]);

  it("holds the same lines as the page, more than one page of them, and is itself in the trail", async () => {
    for (let i = 0; i < 6; i++) await call(b.org.adminId, "save_tag", [cid(), null, { name: `Audit ${i}`, colour: "grey" }]);
    const page = await call<File & { has_more: boolean }>(b.org.adminId, "audit_search", [JSON.stringify({ resource_type: "tag" }), 1]);
    const all = await file(b.org.adminId, { resource_type: "tag" });
    expect(all.rows.length).toBeGreaterThanOrEqual(6);
    expect(all.rows.map((r) => r.id)).toEqual(page.rows.map((r) => r.id));
    const log = await one<{ diff: { rows: number; filters: Record<string, string> } }>(
      `select diff from public.audit_logs where entity_id = $1 and action = 'audit.exported' order by id desc limit 1`, [b.org.entityId]);
    expect(log.diff).toMatchObject({ rows: all.rows.length, filters: { resource_type: "tag" } });
    // Over one page of a hundred.
    await (await db()).query(`select private.audit($1, 'settings.updated', 'filler', g::text, '{}'::jsonb) from generate_series(1, 130) g`, [b.org.entityId]);
    expect((await file(b.org.adminId, { resource_type: "filler" })).rows).toHaveLength(130);
  });

  it("needs its own right, shows only one's own places and never another organisation", async () => {
    expect(await errorOf(file(b.manager))).toBe("forbidden"); // the trail may be read by them, not taken away
    const role = (await call<{ id: string }>(b.org.adminId, "save_role", [cid(), null, "Auditor", null, ["audit.view", "audit.export"], null, "assigned"])).id;
    const auditor = await makeUser(b.org, "branch_manager");
    await (await db()).query(`update public.users set role_id = $2 where id = $1`, [auditor, role]);
    const far = await one<{ id: string }>(`insert into public.locations (entity_id, location_code, name) values ($1, 'L88', 'Far') returning id`, [b.org.entityId]);
    await (await db()).query(`select private.audit($1, 'settings.updated', 'place', 'far', '{}'::jsonb, $2)`, [b.org.entityId, far.id]);
    await (await db()).query(`select private.audit($1, 'settings.updated', 'place', 'near', '{}'::jsonb, $2)`, [b.org.entityId, b.org.locationId]);
    expect((await file(auditor, { resource_type: "place" })).rows).toHaveLength(1);
    expect((await file(b.org.adminId, { resource_type: "place" })).rows).toHaveLength(2);
    expect((await file(other.adminId, { resource_type: "place" })).rows).toHaveLength(0);
  });

  it("more than 10,000 lines is refused, never cut", async () => {
    await (await db()).query(`select private.audit($1, 'settings.updated', 'much', g::text, '{}'::jsonb) from generate_series(1, 10001) g`, [other.entityId]);
    expect(await errorOf(file(other.adminId, { resource_type: "much" }))).toBe("export_too_long");
  }, 60_000);
});

describe("what the live log offers to correct", () => {
  it("an action that stands, for someone who may correct; not twice, not a correction, not a prompt", async () => {
    type Live = { events: { id: string; kind: string; undone: boolean; correctable: boolean }[] };
    const live = (user: string) => call<Live>(user, "live_view", [b.org.locationId]);
    const t = await b.walkIn(shift);
    const event = (await one<{ id: string }>(`select id from public.events where visit_id = $1 and kind = 'visit.walk_in'`, [t.visit_id])).id;
    const line = async (user: string, id: string) => (await live(user)).events.find((e) => e.id === id);
    expect((await line(b.manager, event))!.correctable).toBe(true);
    const looksOnly = await makeUser(b.org, "viewer");
    expect((await line(looksOnly, event))!.correctable).toBe(false);
    await call(b.manager, "correct_event", [cid(), event, "Wrong person"]);
    const after = (await live(b.manager)).events;
    expect(after.find((e) => e.id === event)!.correctable).toBe(false);
    expect(after.filter((e) => e.undone).every((e) => !e.correctable)).toBe(true);
    // Whatever is offered is something the correction knows how to take back.
    expect(after.filter((e) => /^(prompt|provider|booking|event)\./.test(e.kind) && e.correctable)).toEqual([]);
  });
});

describe("bookings of a public link", () => {
  it("counts those made this month that were not cancelled or moved, for each link of the place", async () => {
    const pg = await db();
    const link = async (label: string) => (await call<{ id: string }>(b.org.adminId, "save_booking_link", [cid(), b.org.locationId, null, { label, active: true, code_hash: longCode().hash }])).id;
    const web = await link("Website"), shop = await link("Shop");
    const t = await b.walkIn(shift);
    const book = (id: string, made: string, outcome: string | null, n: number) => pg.query(`
      insert into public.bookings (entity_id, location_id, person_id, shift_id, provider_id, business_date, bracket_start, reference, ref_year, source_kind, booking_link_id, outcome, status, created_at)
      select s.entity_id, s.location_id, v.person_id, s.id, s.provider_id, s.business_date, s.starts_at, 'LL' || $3::int, 2026, 'link', $1, $4, case when $4::text is null then 'booked' else 'closed' end, $2::timestamptz
      from public.visits v join public.queue_entries q on q.visit_id = v.id join public.shifts s on s.id = q.shift_id where v.id = $5`, [id, made, n, outcome, t.visit_id]);
    const monthStart = (await one<{ t: string }>(`select (date_trunc('month', private.business_date($1)::timestamp) at time zone private.location_tz($1))::text t`, [b.org.locationId])).t;
    const at = (h: number) => new Date(Date.parse(monthStart) + h * 3600_000).toISOString();
    await book(web, at(0), null, 1);
    await book(web, at(0), "no_show", 2);
    await book(web, at(0), "cancelled", 3);
    await book(web, at(-1), null, 4);
    const counts = await call<Record<string, number>>(b.org.adminId, "booking_link_counts", [b.org.locationId]);
    // Moved twice since: still one booking, of the month in which it was first made.
    const moved = (from: number, to: number) => pg.query(`update public.bookings set moved_from_booking_id = (select id from public.bookings where reference = 'LL' || $1::int) where reference = 'LL' || $2::int`, [from, to]);
    await book(shop, at(0), "moved", 5);
    await book(shop, at(0), "moved", 6);
    await book(shop, at(0), null, 7);
    await moved(5, 6); await moved(6, 7);
    await book(shop, at(-1), "moved", 8);
    await book(shop, at(0), null, 9);
    await moved(8, 9);
    expect(counts[web]).toBe(2);
    expect(counts[shop] ?? 0).toBe(0);
    expect((await call<Record<string, number>>(b.org.adminId, "booking_link_counts", [b.org.locationId]))[shop]).toBe(1);
    expect(await errorOf(call(b.desk, "booking_link_counts", [b.org.locationId]))).toBe("forbidden");
    expect(await errorOf(call(other.adminId, "booking_link_counts", [b.org.locationId]))).toMatch(/forbidden|not_found/);
  });
});
