/**
 * Tenant isolation (08 phase 1 check 2): organisation A's users cannot read or write any
 * row of organisation B, for every table and every role.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, cid, closeDb, db, errorOf, makeOrg, makeUser, type Org } from "./helpers";

const TEMPLATES = ["branch_manager", "front_desk", "front_desk_queue", "provider", "touchpoint", "pipeline_entry", "pipeline_stage", "viewer"];

let a: Org;
let b: Org;
const usersA: Record<string, string> = {};
let tables: { name: string; hasEntity: boolean }[] = [];

beforeAll(async () => {
  a = await makeOrg("isoa");
  b = await makeOrg("isob");
  for (const t of TEMPLATES) usersA[t] = await makeUser(a, t);
  usersA.super_admin = a.adminId;
  // Give B some rows in every org-scoped table that phase 1 writes.
  await as(b.adminId, async (c) => {
    await c.query(`select public.set_label($1, null, 'provider', 'Advisor', 'Advisors')`, [cid()]);
    await c.query(`select public.set_setting($1, 'location', $2, 'queue.recall_limit', '3'::jsonb)`, [cid(), b.locationId]);
  }, { commit: true });
  await (await db()).query(`select private.notify($1, array[$2]::uuid[], 'test.sent', '{"text":"hello"}'::jsonb)`, [b.entityId, b.adminId]);
  const r = await (await db()).query(`
    select c.relname as name,
      exists (select 1 from information_schema.columns k where k.table_schema = 'public' and k.table_name = c.relname and k.column_name = 'entity_id') as "hasEntity"
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') order by 1`);
  tables = r.rows;
});
afterAll(closeDb);

describe("isolation", () => {
  it("has row level security on every public table", async () => {
    const r = await (await db()).query(`
      select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity`);
    expect(r.rows.map((x) => x.relname)).toEqual([]);
  });

  it("finds B's rows to exist (the test is meaningful)", async () => {
    const r = await (await db()).query(`select count(*)::int n from public.labels where entity_id = $1`, [b.entityId]);
    expect(r.rows[0].n).toBeGreaterThan(0);
  });

  for (const role of [...TEMPLATES, "super_admin"]) {
    it(`a ${role} in A reads no row of B in any table`, async () => {
      const leaks: string[] = [];
      await as(usersA[role]!, async (c) => {
        for (const t of tables.filter((x) => x.hasEntity)) {
          const r = await c.query(`select count(*)::int n from public.${t.name} where entity_id = $1`, [b.entityId]);
          if (r.rows[0].n > 0) leaks.push(t.name);
        }
        const e = await c.query(`select count(*)::int n from public.entities where id = $1`, [b.entityId]);
        if (e.rows[0].n > 0) leaks.push("entities");
      });
      expect(leaks).toEqual([]);
    });

    it(`a ${role} in A cannot insert, update or delete in any table`, async () => {
      const allowed: string[] = [];
      for (const t of tables) {
        for (const sql of [
          `update public.${t.name} set created_at = created_at`,
          `delete from public.${t.name}`,
          `insert into public.${t.name} default values`,
        ]) {
          const err = await errorOf(as(usersA[role]!, (c) => c.query(sql)));
          if (!/permission denied|violates|null value|append-only/.test(err)) allowed.push(`${sql} -> ${err}`);
        }
      }
      expect(allowed).toEqual([]);
    });
  }

  it("A's super admin cannot write B's labels or settings through functions", async () => {
    expect(await errorOf(as(a.adminId, (c) => c.query(`select public.set_setting($1, 'location', $2, 'queue.recall_limit', '2'::jsonb)`, [cid(), b.locationId])))).toBe("scope_forbidden");
    expect(await errorOf(as(a.adminId, (c) => c.query(`select public.set_label($1, $2, 'provider', 'X', 'Xs')`, [cid(), b.locationId])))).toBe("location_forbidden");
    expect(await errorOf(as(a.adminId, (c) => c.query(`select public.update_user($1, $2, '{"full_name":"Changed"}'::jsonb)`, [cid(), b.adminId])))).toBe("not_found");
  });

  it("anon reads nothing from tenant tables", async () => {
    const seen: string[] = [];
    for (const t of tables.filter((x) => x.hasEntity)) {
      const err = await errorOf(as(null, (c) => c.query(`select 1 from public.${t.name} limit 1`)));
      if (!/permission denied/.test(err)) seen.push(t.name);
    }
    expect(seen).toEqual([]);
  });

  it("a suspended organisation's users lose access at once", async () => {
    const c = await db();
    await c.query(`update public.entities set status = 'suspended' where id = $1`, [a.entityId]);
    try {
      const r = await as(a.adminId, (x) => x.query(`select count(*)::int n from public.locations`));
      expect(r.rows[0].n).toBe(0);
    } finally {
      await c.query(`update public.entities set status = 'active' where id = $1`, [a.entityId]);
    }
  });
});
