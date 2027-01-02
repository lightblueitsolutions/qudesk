/**
 * Central dashboard (D-0230): one call returns every location the caller can see, each on
 * its own business day, on the same facts as Today; nothing of another organisation.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, type Org } from "./helpers";

let org: Org;
let other: Org;
let second: string;
let manager: string;
let single: string;
let desk: string;

type Loc = Record<string, unknown> & { location_id: string; daily: unknown[]; workspaces: unknown[] };
const central = async (user: string, period: string) =>
  (await asCommit(user, (c) => c.query(`select public.central_dashboard($1) r`, [period]))).rows[0].r as { period: string; days: number; locations: Loc[] };

beforeAll(async () => {
  org = await makeOrg("central");
  other = await makeOrg("centralother");
  const r = await as(org.adminId, (c) => c.query(
    `select public.create_location($1, '{"name":"Second","location_code":"02","time_zone":"Asia/Dubai","phone":"+971500000001","email":"second@example.invalid"}'::jsonb) as r`,
    [cid()]), { commit: true });
  second = r.rows[0].r.id as string;
  manager = await makeUser(org, "branch_manager", [org.locationId, second]);
  single = await makeUser(org, "branch_manager");
  desk = await makeUser(org, "front_desk", [org.locationId, second]);
});
afterAll(closeDb);

describe("central_dashboard", () => {
  it("returns every location the user can see and none of another organisation", async () => {
    const d = await central(org.adminId, "7d");
    expect(d.days).toBe(7);
    const ids = d.locations.map((l) => l.location_id).sort();
    expect(ids).toEqual([org.locationId, second].sort());
    expect(ids).not.toContain(other.locationId);
    for (const l of d.locations) {
      expect(l.daily).toHaveLength(7);
      expect(l).toMatchObject({ visits: 0, walked_out: 0, flags: 0, waiting_now: 0 });
    }
  });

  it("counts each location's period back from its own business day", async () => {
    const d = await central(org.adminId, "today");
    for (const l of d.locations) {
      const c = await (await db()).query(`select private.business_date($1)::text d`, [l.location_id]);
      const day = String(c.rows[0].d);
      expect(l.to).toBe(day);
      expect(l.from).toBe(day);
    }
  });

  it("agrees with Today for the same location", async () => {
    const d = await central(manager, "today");
    const t = (await asCommit(manager, (c) => c.query(`select public.today_summary($1) r`, [org.locationId]))).rows[0].r;
    const l = d.locations.find((x) => x.location_id === org.locationId)!;
    expect(l.visits).toBe(t.visits);
    expect(l.wait_median_min).toBe(t.median_wait_min);
    expect(l.walked_out).toBe(t.walked_out);
  });

  it("refuses without report rights, on an unknown period, and lets a one-location manager see only theirs", async () => {
    expect(await errorOf(central(desk, "today"))).toBe("forbidden");
    expect(await errorOf(central(org.adminId, "3m"))).toBe("invalid_range");
    const d = await central(single, "4w");
    expect(d.locations.map((l) => l.location_id)).toEqual([org.locationId]);
  });
});

it("a company with 60 branches reaches all of them, 50 in one answer", async () => {
  const big = await makeOrg("centralsixty");
  await (await db()).query(`insert into public.locations (entity_id, location_code, name, time_zone) select $1, 'B' || n, 'Branch ' || n, 'Asia/Kolkata' from generate_series(1, 59) n`, [big.entityId]);
  const page = async (offset: number) => (await asCommit(big.adminId, (c) => c.query(`select public.central_dashboard('today', $1) r`, [offset]))).rows[0].r as { locations: Loc[]; total: number; next: number | null };
  const [first, rest] = [await page(0), await page(50)];
  expect([first.locations.length, first.next, first.total]).toEqual([50, 50, 60]);
  expect([rest.locations.length, rest.next, rest.total]).toEqual([10, null, 60]);
  expect(new Set([...first.locations, ...rest.locations].map((l) => l.location_id)).size).toBe(60);
}, 60_000);
