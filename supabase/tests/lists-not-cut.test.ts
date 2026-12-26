/**
 * D-0328: a list that shows only a part says so. A search or list hands out one row more than its page shows, so that the
 * page knows there are others, and it is put in order before it is cut: what is left out is never the wanted row.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb } from "./helpers";
import { auditLines, call, one, openBranch, rows, type OpenBranch } from "./open-branch";
import { reportDay } from "./report-day";

let b: OpenBranch;
let firstVisit: string;

beforeAll(async () => {
  b = await openBranch("lists-not-cut");
  const { entityId, locationId } = b.org;
  // 130 visitors called Asha, a contact, a booking and an open visit each. The oldest visit holds number 7.
  await rows(`with c as (insert into public.contacts (entity_id, phone_e164) select $1, '+9196333' || lpad(g::text, 5, '0') from generate_series(1, 130) g returning id, phone_e164),
      p as (insert into public.persons (entity_id, contact_id, name) select $1, id, 'Asha ' || right(phone_e164, 3) from c returning id, name)
    insert into public.visits (entity_id, location_id, business_date, kind, token_series, token_number, first_provider_id, source_counter_id, status, checked_in_at, created_by, person_id)
    select $1, $2, $3::date, 'walk_in', 'main', case right(name, 3) when '001' then 7 else 1000 + right(name, 3)::int end, $4, $5, 'open', now() - make_interval(mins => 131 - right(name, 3)::int), $6, id from p`,
  [entityId, locationId, b.today, b.leena, b.front, b.desk]);
  firstVisit = (await one<{ id: string }>(`select id from public.visits where location_id = $1 and token_number = 7`, [locationId])).id;
  await rows(`update public.persons set name = 'Asha 7' where entity_id = $1 and name = 'Asha 130'`, [entityId]);
});
afterAll(closeDb);

describe("a list that is cut", () => {
  it("finding a visit gives 21 of many, the newest first", async () => {
    const got = await call<{ checked_in_at: string }[]>(b.desk, "find_visits", [b.org.locationId, "Asha"]);
    expect(got).toHaveLength(21);
    const { t } = await one<{ t: Date }>(`select max(checked_in_at) t from public.visits where location_id = $1`, [b.org.locationId]);
    expect(Date.parse(got[0]!.checked_in_at)).toBe(t.getTime());
    expect(got.map((x) => Date.parse(x.checked_in_at))).toEqual(got.map((x) => Date.parse(x.checked_in_at)).sort((x, y) => y - x));
  });

  it("finding a visit by its number gives that visit first", async () => {
    const got = await call<{ visit_id: string }[]>(b.desk, "find_visits", [b.org.locationId, "7"]);
    expect(got[0]!.visit_id).toBe(firstVisit);
  });

  it("the register gives 101 of many", async () => {
    expect(await call<unknown[]>(b.org.adminId, "register_search", ["Asha"])).toHaveLength(101);
  });

  it("the bookings search puts the reference itself first and gives 51 of many", async () => {
    const day = reportDay(b, b.today);
    const shift = await b.shift(b.c1, b.leena, -60, 300);
    for (let i = 0; i < 54; i++) await day.booking(shift);
    const last = await one<{ id: string; reference: string }>(`select id, reference from public.bookings where location_id = $1 order by created_at desc, id limit 1`, [b.org.locationId]);
    await rows(`update public.persons set name = 'Next to ' || $2 where id in (select person_id from public.bookings where location_id = $1)`, [b.org.locationId, last.reference]);
    await rows(`update public.bookings set bracket_start = bracket_start + interval '4 hours' where id = $1`, [last.id]);
    const got = await call<{ id: string }[]>(b.org.adminId, "search_bookings", [b.org.locationId, last.reference, null]);
    expect(got).toHaveLength(51);
    expect(got[0]!.id).toBe(last.id);
  });

  it("AI Activity: lines of one moment keep one order, so that reading on neither skips nor repeats one", async () => {
    await auditLines(b.org.entityId, "ai.disconnected", "ai_connection", "c", "2026-12-01T10:00:00Z", 60);
    const part = (at: number) => call<{ id: number }[]>(b.org.adminId, "ai_activity", [true, null, null, null, null, null, null, 20, at]).then((r) => r.map((x) => x.id));
    const all = [...await part(0), ...await part(20), ...await part(40)];
    expect(all).toEqual([...new Set(all)].sort((x, y) => y - x));
    expect(all).toHaveLength(60);
  });

  it("check-ins made offline: 101 of many, and none that waits for a look is left out for one already seen", async () => {
    await rows(`insert into public.offline_replays (entity_id, location_id, visit_id, occurred_at, reviewed_at)
      select entity_id, location_id, id, checked_in_at, case when id = $2 then null else now() end from public.visits where location_id = $1`, [b.org.locationId, firstVisit]);
    const got = await call<{ visit_id: string; reviewed: boolean }[]>(b.manager, "offline_review_list", [b.org.locationId]);
    expect(got).toHaveLength(101);
    // The page shows the first 100.
    expect(got.slice(0, 100).filter((x) => !x.reviewed).map((x) => x.visit_id)).toEqual([firstVisit]);
  });

  it("inactive records: 201 of many, the last one switched off first", async () => {
    await rows(`insert into public.tags (entity_id, name, colour, deleted_at) select $1, 'Old ' || g, 'blue', now() - make_interval(hours => 300 - g) from generate_series(1, 210) g`, [b.org.entityId]);
    const got = await call<{ name: string }[]>(b.org.adminId, "list_inactive_masters", ["tag", null]);
    expect(got).toHaveLength(201);
    expect(got[0]!.name).toBe("Old 210");
  });
});
