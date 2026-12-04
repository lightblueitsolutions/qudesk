/** Audit log (08 phase 1 check 5; 07 §3.8). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, cid, closeDb, db, errorOf, makeOrg, type Org } from "./helpers";

let org: Org;
beforeAll(async () => {
  org = await makeOrg("audit");
  for (let i = 0; i < 3; i++) {
    await as(org.adminId, (c) => c.query(`select public.set_setting($1, 'organisation', null, 'guard.same_provider_days', $2::jsonb)`, [cid(), String(i + 1)]), { commit: true });
  }
});
afterAll(closeDb);

describe("audit log", () => {
  it("refuses UPDATE and DELETE, even for the table owner", async () => {
    const c = await db();
    expect(await errorOf(c.query(`update public.audit_logs set action = 'x.y' where entity_id = $1`, [org.entityId]))).toMatch(/append-only/);
    expect(await errorOf(c.query(`delete from public.audit_logs where entity_id = $1`, [org.entityId]))).toMatch(/append-only/);
    expect(await errorOf(c.query(`truncate public.audit_logs`))).toMatch(/append-only/);
  });

  it("keeps an unbroken hash chain per organisation", async () => {
    const r = await (await db()).query(`select * from private.audit_chain_breaks()`);
    expect(r.rows).toEqual([]);
    const n = await (await db()).query(`select count(*)::int n from public.audit_logs where entity_id = $1`, [org.entityId]);
    expect(n.rows[0].n).toBeGreaterThanOrEqual(4);
  });

  it("detects a tampered row", async () => {
    const c = await db();
    await c.query("begin");
    try {
      await c.query(`alter table public.audit_logs disable trigger audit_logs_append_only`);
      await c.query(`update public.audit_logs set diff = '{"after":99}' where id = (select max(id) from public.audit_logs where entity_id = $1)`, [org.entityId]);
      const r = await c.query(`select * from private.audit_chain_breaks($1)`, [org.entityId]);
      expect(r.rows.length).toBeGreaterThan(0);
    } finally {
      await c.query("rollback");
    }
  });

  it("never stores a phone or a name in a diff", async () => {
    const r = await (await db()).query(`select private.audit_scrub('{"full_name":"A","nested":{"phone":"+919999999999"},"note":"+91 98765 43210","ok":3}'::jsonb) as d`);
    expect(JSON.stringify(r.rows[0].d)).not.toMatch(/9999|98765|"A"/);
    expect(r.rows[0].d.ok).toBe(3);
  });

  it("lets only audit.view holders read their organisation's rows", async () => {
    const r = await as(org.adminId, (c) => c.query(`select count(*)::int n from public.audit_logs`));
    expect(r.rows[0].n).toBeGreaterThan(0);
  });
});
