import { Client } from "pg";
import { seedDemo } from "../../scripts/seed-demo";
import { E2E } from "./env";

/** Seeds the local stack: the server RPC secret's hash and both demo organisations. */
export default async function globalSetup() {
  const c = new Client({ connectionString: E2E.dbUrl });
  await c.connect();
  try {
    await c.query(
      `insert into private.server_secrets (name, hash) values ('server_rpc', encode(extensions.digest($1, 'sha256'), 'hex'))
       on conflict (name) do update set hash = excluded.hash`, [E2E.serverRpcSecret]);
    await seedDemo(c, { adminEmail: "demo-owner@example.invalid", adminPassword: E2E.password, staffPassword: E2E.password, historyDays: 8, log: console.log });
    // The demo's shifts run 09:00 to 13:00 IST, Monday to Saturday. The specs need a shift
    // running now at whatever hour CI runs (D-0104): each demo service counter gets one for
    // the current business day, from an hour ago (or the day's start) to four hours ahead
    // (or just before the day ends).
    const win = `
      with loc as (
        select l.id, l.entity_id, private.business_date(l.id) d, private.location_tz(l.id) tz, l.day_start_hour h
        from public.locations l join public.entities e on e.id = l.entity_id where e.slug = 'demo'),
      win as (
        select loc.*, greatest(now() - interval '1 hour', (d::timestamp + make_interval(hours => h)) at time zone tz) s,
               least(now() + interval '4 hours', ((d + 1)::timestamp + make_interval(hours => h)) at time zone tz - interval '5 minutes') e
        from loc)`;
    await c.query(`${win}
      update public.shifts sh set status = 'cancelled' from win
      where sh.location_id = win.id and sh.status = 'active' and tstzrange(sh.starts_at, sh.ends_at) && tstzrange(win.s, win.e)`);
    await c.query(`${win}
      insert into public.shifts (entity_id, location_id, provider_id, counter_id, queue_id, hall_id, business_date, starts_at, ends_at, prebook_cap, walkin_cap, online_cap)
      select distinct on (sh.counter_id) win.entity_id, win.id, sh.provider_id, sh.counter_id, sh.queue_id, sh.hall_id, win.d, win.s, win.e, 10, 10, 4
      from win join public.shifts sh on sh.location_id = win.id and sh.provider_id is not null
      order by sh.counter_id, sh.business_date desc`);
  } finally {
    await c.end();
  }
}
