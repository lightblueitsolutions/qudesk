/** The Product ID, Organisation ID and User ID never change and are never given twice (standard §24.2; D-0360 to D-0362). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, db, errorOf, makeOrg, type Org } from "./helpers";
import { sql } from "./console-helpers";

let org: Org;
beforeAll(async () => {
  org = await makeOrg("numbers");
  for (let i = 0; i < 3; i++) await sql(`select private.audit($1::uuid, 'test.happened', 'entity', '')`, [org.entityId]);
});
afterAll(closeDb);

/** Inside a transaction that is always taken back. */
async function tryOut(fn: () => Promise<void>) {
  const c = await db();
  await c.query("begin");
  try { await fn(); } finally { await c.query("rollback"); }
}

describe("Product ID", () => {
  it("is one row of 15 characters that nothing changes, not even the owner of the database", async () => {
    const rows = await sql(`select product_id from private.product_identity`);
    expect(rows).toHaveLength(1);
    expect(rows[0].product_id).toMatch(/^(?=.*[A-Z])(?=.*[a-z])(?=.*[2-9])[A-HJ-NP-Za-km-z2-9]{15}$/);
    for (const q of [`update private.product_identity set created_at = now()`, `delete from private.product_identity`, `truncate private.product_identity`])
      expect(await errorOf(sql(q))).toMatch(/append-only/);
    expect(await errorOf(sql(`insert into private.product_identity (product_id) values (private.new_product_id())`))).toMatch(/duplicate key/);
  });

  it("looks chosen by nobody", async () => {
    const fancy = async (p: string) => (await sql(`select private.is_fancy_product_id($1) f`, [p]))[0].f;
    for (const p of ["AAAx7Kp2Rt9Wq5Z", "aAa47Kp2Rt9Wq5Z", "abcd7Kp2Rt9Wq5Z", "4321xKp2Rt9Wq5Z", "Rt9Wq5Zlove2K7x", "QuDesk7Kp2Rt9Wq"]) expect([p, await fancy(p)]).toEqual([p, true]);
    expect(await fancy("x7Kp2Rt9Wq5ZhM4")).toBe(false);
    for (const { p } of await sql(`select private.new_product_id() p from generate_series(1, 200)`)) {
      expect(p).toMatch(/^(?=.*[A-Z])(?=.*[a-z])(?=.*[0-9])[A-Za-z0-9]{15}$/);
      expect(await fancy(p)).toBe(false);
    }
  });
});

describe("Organisation ID", () => {
  it("cannot be changed by any update, and other changes still work", async () => {
    expect(await errorOf(sql(`update public.entities set org_number = '4829173650' where id = $1`, [org.entityId]))).toBe("org_number_fixed");
    await sql(`update public.entities set name = 'Another name' where id = $1`, [org.entityId]);
    expect((await sql(`select org_number from public.entities where id = $1`, [org.entityId]))[0].org_number).toBe(org.orgNumber);
  });

  it("of a removed organisation is never given again", async () => {
    await tryOut(async () => {
      const n = "4829173652";
      await sql(`insert into public.entities (org_number, slug, name) values ($1, 'gone-soon', 'Gone soon')`, [n]);
      await sql(`delete from public.entities where org_number = $1`, [n]);
      expect(await sql(`select org_number from private.retired_org_numbers`)).toEqual([{ org_number: n }]);
      await sql("savepoint a");
      expect(await errorOf(sql(`insert into public.entities (org_number, slug, name) values ($1, 'again', 'Again')`, [n]))).toBe("org_number_fixed");
      await sql("rollback to savepoint a");
      expect(await errorOf(sql(`delete from private.retired_org_numbers`))).toMatch(/append-only/);
    });
  });

  it("is random and does not look chosen, mirrored numbers included", async () => {
    const fancy = async (n: string) => (await sql(`select private.is_fancy_number($1) f`, [n]))[0].f;
    expect(await fancy("4711881174")).toBe(true);
    expect(await fancy("4711881175")).toBe(false);
    const made = (await sql(`select private.new_org_number() n from generate_series(1, 300)`)).map((r) => r.n as string);
    expect(new Set(made).size).toBe(300);
    for (const n of made) { expect(n).toMatch(/^[1-9][0-9]{9}$/); expect(await fancy(n)).toBe(false); }
  });
});

describe("User ID", () => {
  it("cannot be changed, and a retired one stays retired", async () => {
    expect(await errorOf(sql(`update public.users set user_number = '48291736' where id = $1`, [org.adminId]))).toBe("user_number_fixed");
    await tryOut(async () => {
      await sql(`insert into private.retired_user_numbers (user_number) values ('48291736')`);
      expect(await errorOf(sql(`delete from private.retired_user_numbers`))).toMatch(/append-only/);
    });
  });
});

describe("the activity log of an organisation", () => {
  it("shows a changed name, address or browser, and a seal taken off", async () => {
    const breaks = () => sql(`select seq::int, reason from private.audit_chain_breaks($1)`, [org.entityId]);
    expect(await breaks()).toEqual([]);
    for (const change of ["actor_display_name = 'Somebody else'", "ip_address = '1.2.3.4'", "user_agent = 'Another'", "shown_hash = null"]) {
      await tryOut(async () => {
        await sql("alter table public.audit_logs disable trigger audit_logs_append_only");
        await sql(`update public.audit_logs set ${change} where chain_key = $1 and seq = 2`, [org.entityId]);
        expect([change, await breaks()]).toEqual([change, [{ seq: 2, reason: "hash" }]]);
      });
    }
  });

  it("leaves rows from before the second seal as they are", async () => {
    await tryOut(async () => {
      await sql("alter table public.audit_logs disable trigger audit_logs_append_only");
      await sql(`update public.audit_logs set shown_hash = null where chain_key = $1`, [org.entityId]);
      expect(await sql(`select * from private.audit_chain_breaks($1)`, [org.entityId])).toEqual([]);
    });
  });
});
