/**
 * v6 §13.3 A5 / cure C9: audit_logs and entities each have one SELECT policy now (the old
 * pair joined with OR). Every user, the product admin and both organisations see exactly
 * the rows the two old conditions allowed.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, closeDb, db, ensureProductAdmin, makeOrg, makeUser } from "./helpers";

const OLD_AUDIT = `(
  (entity_id = (select private.current_entity_id()) and (select private.has_permission('audit.view'))
    and (location_id is null or (select private.is_super_admin()) or location_id = any ((select private.my_location_ids())::uuid[])))
  or (entity_id is null and (select private.is_product_admin())))`;
const OLD_ENTITIES = `(id = (select private.current_entity_id()) or (select private.is_product_admin()))`;

beforeAll(async () => {
  const a = await makeOrg("merge-a");
  await makeOrg("merge-b");
  for (const t of ["branch_manager", "provider", "viewer"]) await makeUser(a, t);
  await ensureProductAdmin();
});
afterAll(closeDb);

describe("one read policy per table", () => {
  it("audit_logs and entities have a single permissive SELECT policy", async () => {
    const r = await (await db()).query(`select tablename, count(*)::int n from pg_policies
      where schemaname = 'public' and tablename in ('audit_logs', 'entities') and cmd = 'SELECT' and permissive = 'PERMISSIVE' group by 1 order by 1`);
    expect(r.rows).toEqual([{ tablename: "audit_logs", n: 1 }, { tablename: "entities", n: 1 }]);
  });

  it("every user sees the same rows as under the two old policies", async () => {
    const c = await db();
    const users = (await c.query(`select id from public.users union select user_id from public.platform_admins`)).rows.map((r) => r.id as string);
    const expected = new Map<string, [string[], string[]]>();
    for (const sub of users) {
      await c.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub, role: "authenticated" })]);
      const au = (await c.query(`select id::text from public.audit_logs where ${OLD_AUDIT} order by 1`)).rows.map((r) => r.id);
      const en = (await c.query(`select id::text from public.entities where ${OLD_ENTITIES} order by 1`)).rows.map((r) => r.id);
      expected.set(sub, [au, en]);
    }
    await c.query(`select set_config('request.jwt.claims', '', false)`);
    let compared = 0;
    for (const sub of users) {
      const [au, en] = await as(sub, async (x) => [
        (await x.query(`select id::text from public.audit_logs order by 1`)).rows.map((r) => r.id),
        (await x.query(`select id::text from public.entities order by 1`)).rows.map((r) => r.id),
      ]);
      expect([sub, au, en]).toEqual([sub, ...expected.get(sub)!]);
      compared++;
    }
    expect(compared).toBeGreaterThan(5);
  });
});
