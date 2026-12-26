import { Client } from "pg";
import { seedDemo } from "../../scripts/seed-demo";
import { E2E } from "./env";
import { demoDayStartHour, OPEN_SHIFT } from "./open-day";

/** Seeds the local stack: the server RPC secret's hash and both demo organisations. */
export default async function globalSetup() {
  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  const now = new Date();
  try {
    await c.query(
      `insert into private.server_secrets (name, hash) values ('server_rpc', encode(extensions.digest($1, 'sha256'), 'hex'))
       on conflict (name) do update set hash = excluded.hash`, [E2E.serverRpcSecret]);
    await seedDemo(c, { adminEmail: "demo-owner@example.invalid", adminPassword: E2E.password, staffPassword: E2E.password, historyDays: 8, dayStartHour: demoDayStartHour(now), log: console.log });
    // The seed skips a demo that is already there, so a second local run sets the hour here.
    await c.query("update public.locations l set day_start_hour = $1 from public.entities e where e.id = l.entity_id and e.slug = 'demo'", [demoDayStartHour(now)]);
    // Each demo service counter gets a shift running now, for the current business day.
    await c.query(`${OPEN_SHIFT}
      update public.shifts sh set status = 'cancelled' from win
      where sh.location_id = win.id and sh.status = 'active' and tstzrange(sh.starts_at, sh.ends_at) && tstzrange(win.s, win.e)`, [now]);
    await c.query(`${OPEN_SHIFT}
      insert into public.shifts (entity_id, location_id, provider_id, counter_id, queue_id, hall_id, business_date, starts_at, ends_at, prebook_cap, walkin_cap, online_cap)
      select distinct on (sh.counter_id) win.entity_id, win.id, sh.provider_id, sh.counter_id, sh.queue_id, sh.hall_id, win.d, win.s, win.e, 10, 10, 4
      from win join public.shifts sh on sh.location_id = win.id and sh.provider_id is not null
      order by sh.counter_id, sh.business_date desc`, [now]);
  } finally {
    await c.end();
  }
}
