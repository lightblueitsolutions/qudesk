/** Every link of a table that grows with use has an index (D-0167, D-0479): without one, removing a parent row reads the whole table. */
import { afterAll, describe, expect, it } from "vitest";
import { closeDb } from "./helpers";
import { rows } from "./open-branch";

afterAll(closeDb);

/** Lists somebody sets up by hand: tens or hundreds of rows for a whole organisation. Everything else counts as growing, a new table too. */
const SET_UP = [
  "booking_links", "closed_dates", "counter_halls", "counters", "display_counters", "displays", "halls", "holidays", "labels", "letterheads", "locations", "message_templates",
  "messaging_connections", "pipeline_entry_counters", "pipeline_stages", "pipeline_versions", "pipelines", "private.ai_connections", "private.qr_codes", "private.super_admin_handovers",
  "provider_locations", "providers", "qr_links", "queue_counters", "queues", "reasons", "role_permissions", "roles", "setting_definitions", "settings", "shift_patterns", "shift_times",
  "subscriptions", "tags", "user_counters", "user_halls", "user_location_module_exclusions", "user_locations", "users", "voice_clips",
];

describe("tables that grow", () => {
  it("have an index that starts with each of their links", async () => {
    const missing = await rows<{ t: string; col: string }>(`
      select f.conrelid::regclass::text t, a.attname col
      from pg_constraint f join pg_class k on k.oid = f.conrelid join pg_namespace n on n.oid = k.relnamespace and n.nspname in ('public', 'private')
      join pg_attribute a on a.attrelid = f.conrelid and a.attnum = f.conkey[1]
      where f.contype = 'f' and not (f.conrelid::regclass::text = any ($1))
        and not exists (select 1 from pg_index i where i.indrelid = f.conrelid and i.indkey[0] = f.conkey[1]
          and (i.indpred is null or pg_get_expr(i.indpred, i.indrelid) in ('(' || a.attname || ' IS NOT NULL)')))
      order by 1, 2`, [SET_UP]);
    expect(missing.map((m) => `${m.t}(${m.col})`)).toEqual([]);
  });

  it("and the list of set-up tables names only tables that exist", async () => {
    const there = (await rows<{ t: string }>(`select c.oid::regclass::text t from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'private') and c.relkind = 'r'`)).map((x) => x.t);
    expect(SET_UP.filter((t) => !there.includes(t))).toEqual([]);
  });
});
