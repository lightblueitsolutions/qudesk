/**
 * Per-report permissions and the role grid's "New" badges (LBIT v4.1 §6.1, §6.3; D-0151).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, type Org } from "./helpers";

let org: Org;
let P: { location_ids: string[]; from: string; to: string };
beforeAll(async () => {
  org = await makeOrg("reportperms");
  const d = (await (await db()).query(`select private.business_date($1)::text d`, [org.locationId])).rows[0].d as string;
  P = { location_ids: [org.locationId], from: d, to: d };
});
afterAll(closeDb);


/** A user on a new role holding exactly these keys. */
async function userWith(keys: string[]): Promise<{ user: string; role: string }> {
  const r = await as(org.adminId, (c) => c.query(`select public.save_role($1, null, $2, '', $3::text[], null) r`, [cid(), `Reports ${cid().slice(0, 8)}`, keys]), { commit: true });
  const role = r.rows[0].r.id as string;
  const user = await makeUser(org, "viewer");
  await (await db()).query(`update public.users set role_id = $1 where id = $2`, [role, user]);
  return { user, role };
}
const run = async (user: string, report: string) => errorOf(asCommit(user, (c) => c.query(`select public.report_run($1, $2) r`, [report, P])));
const exportIt = async (user: string, report: string) =>
  errorOf(asCommit(user, (c) => c.query(`select public.report_export_logged($1, $2, $3, 0) r`, [cid(), report, P])));

describe("per-report keys", () => {
  it("a report opens only with its own view key, and exports only with its own export key", async () => {
    const { user } = await userWith(["reports.wait.view", "reports.service.view", "reports.service.export"]);
    expect(await run(user, "wait")).toBe("no error");
    expect(await run(user, "service")).toBe("no error");
    expect(await run(user, "mix")).toBe("forbidden");
    expect(await exportIt(user, "service")).toBe("no error");
    expect(await exportIt(user, "wait")).toBe("forbidden");
  });

  it("an unknown report is refused as invalid, not as forbidden", async () => {
    const { user } = await userWith(["reports.all"]);
    expect(await run(user, "nonsense")).toBe("invalid_value");
  });

  it("reports.all gives every report, view and export, including ones in the catalogue later", async () => {
    const { user } = await userWith(["reports.all"]);
    for (const id of ["onward", "discipline", "walked_out"]) expect(await run(user, id)).toBe("no error");
    expect(await exportIt(user, "uptime")).toBe("no error");
    const c = await db();
    await c.query(`insert into public.permission_catalogue (key, module, description) values ('reports.zz_later.view', 'reports', 'Later') on conflict do nothing`);
    try {
      const p = await as(user, (x) => x.query(`select private.my_permissions() p`));
      expect(p.rows[0].p).toContain("reports.zz_later.view");
      expect(p.rows[0].p).toContain("reports.forecast.export");
    } finally {
      await c.query(`delete from public.permission_catalogue where key = 'reports.zz_later.view'`);
    }
  });

  it("without reports.all, a report added later is off", async () => {
    const { user } = await userWith(["reports.wait.view"]);
    const c = await db();
    await c.query(`insert into public.permission_catalogue (key, module, description) values ('reports.zz_later_two.view', 'reports', 'Later') on conflict do nothing`);
    try {
      const p = await as(user, (x) => x.query(`select private.my_permissions() p`));
      expect(p.rows[0].p).not.toContain("reports.zz_later_two.view");
    } finally {
      await c.query(`delete from public.permission_catalogue where key = 'reports.zz_later_two.view'`);
    }
  });

  it("the old reports.export key is gone and template roles name every report", async () => {
    const c = await db();
    expect((await c.query(`select count(*)::int n from public.permission_catalogue where key = 'reports.export'`)).rows[0].n).toBe(0);
    const t = (await c.query(`select permissions from public.role_templates where key = 'branch_manager'`)).rows[0].permissions as string[];
    expect(t).toContain("reports.onward.export");
    expect(t).not.toContain("reports.all");
  });

  it("a report is a landing page only for someone who can open it", async () => {
    const { user } = await userWith(["reports.wait.view"]);
    const set = (path: string) => errorOf(as(org.adminId, (c) => c.query(`select public.update_user($1, $2, $3)`, [cid(), user, { landing_page: path }])));
    expect(await set("/reports/wait")).toBe("no error");
    expect(await set("/reports/mix")).toBe("landing_page_not_allowed");
  });
});

describe("New badges", () => {
  it("saving a role stamps the time, so keys added before it are no longer new", async () => {
    const { role } = await userWith(["live.view"]);
    const c = await db();
    await c.query(`update public.roles set permissions_saved_at = '2020-01-01' where id = $1`, [role]);
    await as(org.adminId, (x) => x.query(`select public.save_role($1, $2, 'Renamed reports role', '', array['live.view'], null)`, [cid(), role]), { commit: true });
    const r = await c.query(`select permissions_saved_at > now() - interval '1 minute' fresh from public.roles where id = $1`, [role]);
    expect(r.rows[0].fresh).toBe(true);
    const keys = await as(org.adminId, (x) => x.query(`select count(*)::int n from public.permission_catalogue where added_at is not null`));
    expect(keys.rows[0].n).toBeGreaterThan(50);
  });
});
