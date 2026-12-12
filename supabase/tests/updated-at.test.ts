/** v6.1 §12.1 (D-0207): every changing table keeps updated_at current. */
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, db } from "./helpers";

afterAll(closeDb);

describe("updated_at", () => {
  it("has the set_updated_at trigger on every table with the column, except the append-only logs", async () => {
    const r = await (await db()).query(`
      select c.table_schema || '.' || c.table_name t
      from information_schema.columns c
      join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name and tb.table_type = 'BASE TABLE'
      where c.column_name = 'updated_at' and c.table_schema in ('public', 'private')
        and (c.table_schema, c.table_name) not in (('public', 'events'), ('public', 'audit_logs'))
        and not exists (
          select 1 from pg_trigger tg join pg_class k on k.oid = tg.tgrelid join pg_namespace n on n.oid = k.relnamespace
          where n.nspname = c.table_schema and k.relname = c.table_name and not tg.tgisinternal
            and tg.tgfoid = 'private.set_updated_at'::regproc)
      order by 1`);
    expect(r.rows.map((x) => x.t)).toEqual([]);
  });

  it("moves updated_at when a row changes", async () => {
    const c = await db();
    const before = (await c.query(`select key, updated_at from public.setting_definitions order by key limit 1`)).rows[0];
    await c.query(`select pg_sleep(0.02)`);
    const after = (await c.query(`update public.setting_definitions set key = key where key = $1 returning updated_at`, [before.key])).rows[0];
    expect(new Date(after.updated_at).getTime()).toBeGreaterThan(new Date(before.updated_at).getTime());
  });
});
