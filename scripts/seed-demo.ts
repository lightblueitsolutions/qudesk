/**
 * Seeds the demo organisation (docs/spec/09 §1) and the second synthetic organisation
 * ("Demo Branch Bank") into a database. Run by the "Seed demo" workflow, and by the
 * database tests against the local test database.
 *
 * Every record is made through the same database functions the screens call, signed in
 * as the organisation's super admin, so permissions, audit rows and events are real.
 * Only two things are written directly as the database owner, both decision-log D-0096:
 *  - organisation creation runs as a seed product admin that exists only inside one
 *    transaction (inserted, used, deleted before commit), so no lasting tier-0 account;
 *  - 30 days of history (visits, queue entries, calls and serves) with fixed times,
 *    so the medians come out exactly (Arjun 10 min, Leena 13 min, Leena late 15 min on
 *    Mondays) and the event log stays the source of every figure.
 * All names are made up. Phones are synthetic. Re-running skips an organisation whose
 * slug already exists.
 *
 * Env: DATABASE_URL (required). Optional, never in git:
 *  DEMO_ADMIN_EMAIL     where the "demo" super admin's sign-in codes go
 *  DEMO_ADMIN_PASSWORD  the "demo" super admin's password
 *  DEMO_STAFF_PASSWORD  one password for the other demo staff (for end-to-end tests)
 */
import { randomUUID } from "node:crypto";
import { Client } from "pg";

type Row = Record<string, unknown>;

export interface SeedOptions {
  adminEmail?: string; adminPassword?: string; staffPassword?: string; historyDays?: number; log?: (m: string) => void;
  /** The demo centre's time zone (default Asia/Kolkata). End-to-end tests pass one where it is late morning now (D-0106). */
  timeZone?: string;
  /** Shift patterns on all seven days, not Monday to Saturday (end-to-end tests, so a Sunday run has advisors on shift). */
  allWeek?: boolean;
}
export interface SeedResult { demo: { entityId: string; locationId: string; adminId: string } | null; bank: { entityId: string; locationId: string; adminId: string } | null }

const LEENA_MIN = [9, 10, 12, 13, 13, 13, 14, 16, 18]; // median 13
const ARJUN_MIN = [6, 7, 8, 9, 10, 10, 10, 11, 12, 13, 14]; // median 10
const NAMES = ["Asha", "Biju", "Chitra", "Deepa", "Eldho", "Fathima", "Gopal", "Hari", "Indu", "Jose", "Kavya", "Latha", "Manu", "Nisha", "Omana",
  "Prakash", "Reshma", "Sajan", "Tessa", "Unni", "Vinod", "Yamuna"];

export async function seedDemo(c: Client, opts: SeedOptions = {}): Promise<SeedResult> {
  const log = opts.log ?? (() => {});
  const plan = await ensurePlan(c);
  const demo = await seedOrg(c, plan, "demo", log, (ctx) => demoSetup(c, ctx, opts.allWeek ?? false), opts.timeZone);
  const bank = await seedOrg(c, plan, "demo-bank", log, (ctx) => bankSetup(c, ctx));
  // History resumes on every run: a day whose shifts exist is skipped.
  const d = await c.query(`select e.id entity, l.id location from public.entities e join public.locations l on l.entity_id = e.id where e.slug = 'demo'`);
  if (d.rows[0]) {
    const days = await history(c, { entityId: d.rows[0].entity, locationId: d.rows[0].location, adminId: "" }, opts.historyDays ?? 30);
    log(`demo: ${days} days of history added`);
  }
  // Accounts are applied on every run, so passwords added later as secrets take effect.
  for (const [slug, adminOf] of [["demo", true], ["demo-bank", false]] as const) {
    const r = await c.query(
      `select e.id, u.id admin from public.entities e left join public.users u on u.entity_id = e.id and u.username = $1 where e.slug = $1`, [slug]);
    if (r.rows[0]) await accounts(c, r.rows[0].id, adminOf ? r.rows[0].admin : null, adminOf ? opts : { staffPassword: opts.staffPassword });
  }
  return { demo, bank };
}

interface Ctx { entityId: string; locationId: string; adminId: string }

async function ensurePlan(c: Client): Promise<string> {
  const r = await c.query(`select id from public.plans where name = 'Demo plan'`);
  if (r.rows[0]) return r.rows[0].id;
  return (await c.query(
    `insert into public.plans (name, price_per_location_month, included_users, included_counters, included_displays, active)
     values ('Demo plan', 0, 50, 50, 10, false) returning id`)).rows[0].id;
}

async function seedOrg(c: Client, plan: string, slug: string, log: (m: string) => void, setup: (ctx: Ctx) => Promise<void>, timeZone?: string): Promise<Ctx | null> {
  if ((await c.query(`select 1 from public.entities where slug = $1`, [slug])).rowCount) {
    log(`${slug}: already exists, skipped`);
    return null;
  }
  const payload = slug === "demo" ? demoOrgPayload(plan, timeZone) : bankOrgPayload(plan);
  // Activate the plan for the length of the call; demo plans stay inactive so no tenant can pick them.
  const seedAdmin = randomUUID();
  await c.query("begin");
  let r: Row;
  try {
    await c.query(`update public.plans set active = true where id = $1`, [plan]);
    await c.query(`insert into public.platform_admins (user_id, username, full_name, email) values ($1, $2, 'Demo seed', $3)`,
      [seedAdmin, `seed_${seedAdmin.slice(0, 8)}`, `seed-${seedAdmin.slice(0, 8)}@example.invalid`]);
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: seedAdmin, role: "authenticated" })]);
    await c.query(`set local role authenticated`);
    r = (await c.query(`select public.platform_create_organisation($1, $2) r`, [randomUUID(), payload])).rows[0].r;
    await c.query(`reset role`);
    await c.query(`delete from public.platform_admins where user_id = $1`, [seedAdmin]);
    await c.query(`update public.plans set active = false where id = $1`, [plan]);
    await c.query("commit");
  } catch (e) {
    await c.query("rollback");
    throw e;
  }
  const ctx = { entityId: String(r.entity_id), locationId: String(r.location_id), adminId: String(r.user_id) };
  // As the provisioning job would after the account is made; the auth account comes later.
  await c.query(`update public.users set status = 'active' where id = $1`, [ctx.adminId]);
  await setup(ctx);
  log(`${slug}: created`);
  return ctx;
}

const label = (key: string, singular: string, plural: string) => ({ key, singular, plural });

function demoOrgPayload(plan: string, timeZone = "Asia/Kolkata") {
  return {
    name: "QuDesk Demo", slug: "demo", plan_id: plan, location_word: "Centre", location_word_plural: "Centres",
    location_id_format: "numeric", location_id_width: 2, country: "IN", country_code: "+91", time_zone: timeZone,
    location: { name: "Central Service Centre", location_code: "01" },
    admin: { username: "demo", full_name: "Owner", email: "demo-owner@example.invalid" },
    labels: [label("provider", "Advisor", "Advisors"), label("person", "Customer", "Customers"), label("hall", "Lounge", "Lounges"),
      label("location", "Centre", "Centres"), label("ready", "Ready for collection", "Ready for collection"), label("pickup_slip", "Collection slip", "Collection slips")],
  };
}

function bankOrgPayload(plan: string) {
  return {
    name: "Demo Branch Bank", slug: "demo-bank", plan_id: plan, location_word: "Branch", location_word_plural: "Branches",
    location_id_format: "letters", location_id_width: 3, country: "IN", country_code: "+91", time_zone: "Asia/Kolkata",
    location: { name: "Main Branch", location_code: "MBR" },
    admin: { username: "demo-bank", full_name: "Bank Admin", email: "demo-bank-admin@example.invalid" },
    labels: [label("provider", "Teller", "Tellers"), label("person", "Customer", "Customers"), label("token", "Ticket", "Tickets"),
      label("counter", "Window", "Windows"), label("location", "Branch", "Branches")],
  };
}

/** Calls a public function as the user, in its own transaction, and returns its result. */
async function call<T = Row>(c: Client, user: string, fn: string, args: unknown[]): Promise<T> {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  await c.query("begin");
  try {
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, role: "authenticated" })]);
    await c.query(`set local role authenticated`);
    const r = await c.query(`select public.${fn}(${ph}) r`, args);
    await c.query("commit");
    return r.rows[0].r as T;
  } catch (e) {
    await c.query("rollback");
    throw new Error(`${fn}: ${(e as Error).message}`);
  }
}
const id = (r: Row) => String(r.id);

async function roleOf(c: Client, entity: string, template: string): Promise<string> {
  return (await c.query(`select id from public.roles where entity_id = $1 and template_key = $2`, [entity, template])).rows[0].id;
}

async function staff(c: Client, ctx: Ctx, username: string, fullName: string, template: string): Promise<string> {
  const u = await call(c, ctx.adminId, "create_user", [randomUUID(), {
    username, full_name: fullName, email: `${username}@example.invalid`, role_id: await roleOf(c, ctx.entityId, template), location_ids: [ctx.locationId],
  }]);
  await c.query(`update public.users set status = 'active' where id = $1`, [id(u)]);
  return id(u);
}

async function demoSetup(c: Client, ctx: Ctx, allWeek: boolean) {
  const A = ctx.adminId;
  const L = ctx.locationId;
  const set = (level: string, scope: string | null, key: string, value: unknown) =>
    call(c, A, "set_setting", [randomUUID(), level, scope, key, JSON.stringify(value)]);

  await set("organisation", null, "languages.visitor", ["en", "ml"]);
  await set("organisation", null, "booking.reference_format", { prefix: "DS", date: "MMDD", sequenceDigits: 3 });
  await set("location", L, "print.qr_enabled", true);
  await set("location", L, "print.qr_destination", "https://example.com/feedback");

  const hall = (await c.query(`select id from public.halls where location_id = $1 and is_default`, [L])).rows[0].id as string;
  await call(c, A, "save_hall", [randomUUID(), L, hall, { seats: 40 }]);

  const reception = await staff(c, ctx, "demo-reception", "Receptionist", "front_desk_queue");
  const uArjun = await staff(c, ctx, "demo-arjun", "Arjun", "provider");
  const uLeena = await staff(c, ctx, "demo-leena", "Leena", "provider");
  const docOfficer = await staff(c, ctx, "demo-docs", "Document officer", "touchpoint");
  const setupTech = await staff(c, ctx, "demo-setup", "Setup technician", "touchpoint");
  const issueClerk = await staff(c, ctx, "demo-issue", "Issue clerk", "pipeline_entry");
  const prepClerk = await staff(c, ctx, "demo-prep", "Preparation clerk", "pipeline_stage");
  await staff(c, ctx, "demo-manager", "Centre manager", "branch_manager");
  await staff(c, ctx, "demo-analyst", "Analyst", "viewer");

  const counter = async (name: string, type: string, users: string[], extra: Row = {}) =>
    id(await call(c, A, "save_counter", [randomUUID(), L, null, { name, type, user_ids: users, ...extra }]));
  await counter("Reception", "front_desk", [reception]);
  const d1 = await counter("Desk 1", "service", [uArjun], { default_hall_id: hall, call_by: "both" });
  const d2 = await counter("Desk 2", "service", [uLeena], { default_hall_id: hall, call_by: "both" });
  const docCheck = await counter("Document check", "touchpoint", [docOfficer]);
  const devSetup = await counter("Device setup", "touchpoint", [setupTech]);
  const issue = await counter("Issue desk", "pipeline", [issueClerk]);
  const prep = await counter("Preparation", "pipeline", [prepClerk]);
  for (const t of [docCheck, devSetup]) {
    await set("counter", t, "touchpoint.can_book", true);
    await set("counter", t, "counters.reprint_allowed", false);
  }

  const kit = id(await call(c, A, "save_pipeline", [randomUUID(), L, null, {
    name: "Kit issue", capacity: 10, entry_counter_ids: [issue], stages: [{ name: "Yet to start", counter_id: prep }, { name: "Preparing", counter_id: prep }],
  }]));
  await set("pipeline", kit, "pipeline.ready_on_tv_minutes", 3);

  const arjun = id(await call(c, A, "save_provider", [randomUUID(), null, { name: "Arjun", target_minutes: 10, user_id: uArjun, location_ids: [L] }]));
  const leena = id(await call(c, A, "save_provider", [randomUUID(), null, { name: "Leena", target_minutes: 13, user_id: uLeena, location_ids: [L] }]));

  await call(c, A, "save_display", [randomUUID(), L, null, { name: "Lounge TV", layout: "columns_per_counter", privacy: "tokens_only", counter_ids: [d1, d2], voice_languages: ["en", "ml"] }]);
  await call(c, A, "save_display", [randomUUID(), L, null, { name: "Collection TV", layout: "pipeline_board", privacy: "tokens_only", counter_ids: [issue, prep] }]);

  await call(c, A, "save_booking_link", [randomUUID(), L, null, { label: "Website", active: true }]);
  for (const [name, colour] of [["Priority", "red"], ["Senior citizen", "amber"], ["Follow-up", "blue"]])
    await call(c, A, "save_tag", [randomUUID(), null, { name, colour }]);

  // 09 gives Monday shifts; the same figures run Monday to Saturday so the demo works any day (D-0096).
  for (let weekday = 1; weekday <= (allWeek ? 7 : 6); weekday++) {
    await call(c, A, "save_shift_pattern", [randomUUID(), L, null, { weekday, start: "09:00", end: "13:00", counter_id: d2, provider_id: leena, hall_id: hall,
      prebook_cap: "12", prebook_block: "soft", walkin_cap: "8", walkin_block: "hard", online_cap: "4", overrun_minutes: 15 }]);
    await call(c, A, "save_shift_pattern", [randomUUID(), L, null, { weekday, start: "09:00", end: "13:00", counter_id: d1, provider_id: arjun, hall_id: hall,
      prebook_cap: "10", prebook_block: "soft", walkin_cap: "10", walkin_block: "soft", online_cap: "4", overrun_minutes: 15 }]);
  }

}

async function bankSetup(c: Client, ctx: Ctx) {
  const A = ctx.adminId;
  const L = ctx.locationId;
  const counter = async (name: string, type: string, users: string[] = []) => id(await call(c, A, "save_counter", [randomUUID(), L, null, { name, type, user_ids: users }]));
  // One front desk user, for the relabelling end-to-end test.
  const enquiry = await staff(c, ctx, "demo-bank-desk", "Enquiry clerk", "front_desk_queue");
  await counter("Enquiry", "front_desk", [enquiry]);
  for (let i = 1; i <= 3; i++) await counter(`Window ${i}`, "service");
  await counter("KYC desk", "touchpoint");
  const cards = await counter("Card desk", "pipeline");
  // "Ready for collection" is the pipeline's built-in last stage, as in the demo centre.
  await call(c, A, "save_pipeline", [randomUUID(), L, null, {
    name: "Card issue", entry_counter_ids: [cards], stages: [{ name: "Requested", counter_id: cards }, { name: "Printing", counter_id: cards }],
  }]);
}

/** The demo centre's records the history needs, found by name. */
async function historyPlan(c: Client, ctx: Ctx) {
  const one = async (sql: string, args: unknown[]) => (await c.query(sql, args)).rows[0] as Row;
  const counter = (name: string) => one(`select id from public.counters where location_id = $1 and name = $2 and deleted_at is null`, [ctx.locationId, name]);
  const user = (username: string) => one(`select id from public.users where username = $1`, [username]);
  const provider = (name: string) => one(`select id from public.providers where entity_id = $1 and name = $2`, [ctx.entityId, name]);
  const queueOf = (counterId: unknown) => one(`select queue_id from public.queue_counters where counter_id = $1`, [counterId]);
  const d1 = (await counter("Desk 1")).id;
  const d2 = (await counter("Desk 2")).id;
  return {
    desk: (await counter("Reception")).id,
    reception: (await user("demo-reception")).id,
    hall: (await one(`select id from public.halls where location_id = $1 and is_default`, [ctx.locationId])).id,
    providers: [
      { provider: (await provider("Arjun")).id, counter: d1, queue: (await queueOf(d1)).queue_id, user: (await user("demo-arjun")).id, minutes: ARJUN_MIN, mondayLate: 0 },
      { provider: (await provider("Leena")).id, counter: d2, queue: (await queueOf(d2)).queue_id, user: (await user("demo-leena")).id, minutes: LEENA_MIN, mondayLate: 15 },
    ],
  };
}

/**
 * Closed past days, Monday to Saturday. Each provider serves one visitor per entry of
 * `minutes` back to back from the shift start (plus the Monday late start), so the
 * per-day and 30-day service medians are exactly the middle value. Every third visit is
 * a booking, the rest walk-ins (4 weeks of walk-in history for the forecasts). One
 * statement writes a provider's whole day, so the seed is quick over a remote pooler.
 */
async function history(c: Client, ctx: Ctx, nDays: number): Promise<number> {
  const plan = await historyPlan(c, ctx);
  const today = (await c.query(`select private.business_date($1)::text d`, [ctx.locationId])).rows[0].d as string;
  let made = 0;
  for (let back = nDays; back >= 1; back--) {
    const day = (await c.query(`select ($1::date - $2::int)::text d, extract(isodow from ($1::date - $2::int))::int w`, [today, back])).rows[0];
    if (day.w === 7) continue;
    const at = (m: number) => `${day.d}T${hhmm(9 * 60 + m)}+05:30`;
    await c.query("begin");
    try {
      let token = 0;
      let wrote = false;
      for (const [pi, p] of plan.providers.entries()) {
        const shift = (await c.query(
          `insert into public.shifts (entity_id, location_id, provider_id, counter_id, queue_id, hall_id, business_date, starts_at, ends_at,
             prebook_cap, walkin_cap, online_cap)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 10, 10, 4)
           on conflict do nothing returning id`,
          [ctx.entityId, ctx.locationId, p.provider, p.counter, p.queue, plan.hall, day.d, at(0), at(240)])).rows[0]?.id;
        if (!shift) continue;
        wrote = true;
        let clock = day.w === 1 ? p.mondayLate : 0;
        const rows = p.minutes.map((min, i) => {
          token++;
          const start = clock;
          clock += min;
          return {
            token, kind: i % 3 === 0 ? "booking" : "walk_in", name: NAMES[(token + back + pi) % NAMES.length],
            phone: `+9190${String(back).padStart(3, "0")}${String(token).padStart(5, "0")}`,
            checkin: at(Math.max(0, start - 8 + (i % 3))), called: at(start), served: at(clock), secs: min * 60,
            bracket: at(Math.floor(start / 30) * 30),
          };
        });
        await c.query(HISTORY_SQL, [ctx.entityId, ctx.locationId, day.d, shift, p.provider, p.counter, p.queue, plan.hall, plan.desk, plan.reception, p.user,
          JSON.stringify(rows), `DS-H${day.d.replace(/-/g, "")}-`]);
      }
      if (wrote) {
        await c.query(`select private.build_report_day($1, $2::date)`, [ctx.locationId, day.d]);
        made++;
      }
      await c.query("commit");
    } catch (e) {
      await c.query("rollback");
      throw e;
    }
  }
  return made;
}

// $1 entity, $2 location, $3 day, $4 shift, $5 provider, $6 counter, $7 queue, $8 hall, $9 desk, $10 reception, $11 provider user, $12 rows, $13 ref prefix
const HISTORY_SQL = `
with r as (
  select x.*, gen_random_uuid() contact, gen_random_uuid() person, gen_random_uuid() visit, gen_random_uuid() entry,
    case when x.kind = 'booking' then gen_random_uuid() end booking
  from jsonb_to_recordset($12::jsonb) x(token int, kind text, name text, phone text, checkin timestamptz, called timestamptz, served timestamptz, secs int, bracket timestamptz)
), c as (
  insert into public.contacts (id, entity_id, phone_e164) select contact, $1, phone from r
), p as (
  insert into public.persons (id, entity_id, contact_id, name) select person, $1, contact, name from r
), b as (
  insert into public.bookings (id, entity_id, location_id, person_id, shift_id, provider_id, business_date, bracket_start, reference, ref_year,
    source_kind, source_counter_id, source_user_id, status, outcome, created_at)
  select booking, $1, $2, person, $4, $5, $3::date, bracket, $13 || token, extract(year from $3::date)::int, 'counter', $9, $10, 'closed', 'checked_in',
    checkin - interval '1 day'
  from r where booking is not null
), v as (
  insert into public.visits (id, entity_id, location_id, business_date, person_id, booking_id, kind, token_series, token_number, hall_id, first_provider_id,
    source_counter_id, status, outcome, checked_in_at, checked_out_at, checkout_kind, last_activity_at, created_by, created_at)
  select visit, $1, $2, $3::date, person, booking, kind, 'main', token, $8, $5, $9, 'closed', 'complete', checkin, served, 'idle', served, $10, checkin
  from r
), q as (
  insert into public.queue_entries (id, entity_id, location_id, queue_id, visit_id, shift_id, provider_id, sort_key, state, entered_at, origin_checkin_at, closed_at)
  select entry, $1, $2, $7, visit, $4, $5, extract(epoch from checkin), 'served', checkin, checkin, served from r
)
insert into public.events (entity_id, location_id, occurred_at, client_event_id, kind, actor_user_id, counter_id, visit_id, queue_entry_id, data)
select $1, $2, e.at, gen_random_uuid(), e.kind, e.actor, e.counter, r.visit, r.entry, e.data
from r cross join lateral (values
  (r.checkin, case when r.kind = 'booking' then 'visit.checked_in' else 'visit.walk_in' end, $10::uuid, $9::uuid,
    jsonb_build_object('business_date', $3::text, 'provider_id', $5::uuid)),
  (r.called, 'queue.called', $11::uuid, $6::uuid, jsonb_build_object('business_date', $3::text, 'provider_id', $5::uuid)),
  (r.served, 'queue.served', $11::uuid, $6::uuid, jsonb_build_object('business_date', $3::text, 'provider_id', $5::uuid, 'service_seconds', r.secs, 'low_confidence', false))
) e(at, kind, actor, counter, data)`;

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00`;

/**
 * Sign-in accounts. With a password given, the auth account is made here with that
 * password and the provisioning queue row is dropped; without one, the provisioning job
 * makes a password-less account and the first sign-in is a 6-digit code.
 */
async function accounts(c: Client, entityId: string, adminId: string | null, opts: SeedOptions) {
  if (adminId && opts.adminEmail) {
    await c.query(`update public.users set email = lower($2) where id = $1`, [adminId, opts.adminEmail]);
    await c.query(`update private.auth_provisioning set email = lower($2) where user_id = $1`, [adminId, opts.adminEmail]);
  }
  const users = (await c.query(`select id, email from public.users where entity_id = $1`, [entityId])).rows as { id: string; email: string }[];
  for (const u of users) {
    const pw = u.id === adminId ? opts.adminPassword : opts.staffPassword;
    if (!pw) continue;
    await c.query("begin");
    try {
      await c.query(
        `insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
           created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
         values ('00000000-0000-0000-0000-000000000000', $1, 'authenticated', 'authenticated', $2, extensions.crypt($3, extensions.gen_salt('bf')), now(),
           '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '')
         on conflict (id) do update set encrypted_password = excluded.encrypted_password, email = excluded.email`,
        [u.id, u.email, pw]);
      await c.query(
        `insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
         values (gen_random_uuid(), $1::uuid, $3::text, 'email', jsonb_build_object('sub', $3::text, 'email', $2::text, 'email_verified', true), null, now(), now())
         on conflict do nothing`,
        [u.id, u.email, String(u.id)]);
      await c.query(`delete from private.auth_provisioning where user_id = $1`, [u.id]);
      await c.query(`update public.users set force_password_reset = false where id = $1`, [u.id]);
      await c.query("commit");
    } catch (e) {
      await c.query("rollback");
      throw e;
    }
  }
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    await seedDemo(c, {
      adminEmail: process.env.DEMO_ADMIN_EMAIL || undefined,
      adminPassword: process.env.DEMO_ADMIN_PASSWORD || undefined,
      staffPassword: process.env.DEMO_STAFF_PASSWORD || undefined,
      log: (m) => console.log(m),
    });
  } finally {
    await c.end();
  }
}

if (process.argv[1]?.endsWith("seed-demo.ts")) {
  main().catch((e) => {
    console.error((e as Error).message);
    process.exit(1);
  });
}
