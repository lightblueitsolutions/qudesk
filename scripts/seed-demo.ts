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

export interface SeedOptions { adminEmail?: string; adminPassword?: string; staffPassword?: string; historyDays?: number; log?: (m: string) => void }
export interface SeedResult { demo: { entityId: string; locationId: string; adminId: string } | null; bank: { entityId: string; locationId: string; adminId: string } | null }

const LEENA_MIN = [9, 10, 12, 13, 13, 13, 14, 16, 18]; // median 13
const ARJUN_MIN = [6, 7, 8, 9, 10, 10, 10, 11, 12, 13, 14]; // median 10
const NAMES = ["Asha", "Biju", "Chitra", "Deepa", "Eldho", "Fathima", "Gopal", "Hari", "Indu", "Jose", "Kavya", "Latha", "Manu", "Nisha", "Omana",
  "Prakash", "Reshma", "Sajan", "Tessa", "Unni", "Vinod", "Yamuna"];

export async function seedDemo(c: Client, opts: SeedOptions = {}): Promise<SeedResult> {
  const log = opts.log ?? (() => {});
  const plan = await ensurePlan(c);
  const demo = await seedOrg(c, plan, "demo", log, (ctx) => demoSetup(c, ctx, opts, log));
  const bank = await seedOrg(c, plan, "demo-bank", log, (ctx) => bankSetup(c, ctx));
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

async function seedOrg(c: Client, plan: string, slug: string, log: (m: string) => void, setup: (ctx: Ctx) => Promise<void>): Promise<Ctx | null> {
  if ((await c.query(`select 1 from public.entities where slug = $1`, [slug])).rowCount) {
    log(`${slug}: already exists, skipped`);
    return null;
  }
  const payload = slug === "demo" ? demoOrgPayload(plan) : bankOrgPayload(plan);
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

function demoOrgPayload(plan: string) {
  return {
    name: "QuDesk Demo", slug: "demo", plan_id: plan, location_word: "Centre", location_word_plural: "Centres",
    location_id_format: "numeric", location_id_width: 2, country: "IN", country_code: "+91", time_zone: "Asia/Kolkata",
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

async function demoSetup(c: Client, ctx: Ctx, opts: SeedOptions, log: (m: string) => void) {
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
  const desk = await counter("Reception", "front_desk", [reception]);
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
  for (let weekday = 1; weekday <= 6; weekday++) {
    await call(c, A, "save_shift_pattern", [randomUUID(), L, null, { weekday, start: "09:00", end: "13:00", counter_id: d2, provider_id: leena, hall_id: hall,
      prebook_cap: "12", prebook_block: "soft", walkin_cap: "8", walkin_block: "hard", online_cap: "4", overrun_minutes: 15 }]);
    await call(c, A, "save_shift_pattern", [randomUUID(), L, null, { weekday, start: "09:00", end: "13:00", counter_id: d1, provider_id: arjun, hall_id: hall,
      prebook_cap: "10", prebook_block: "soft", walkin_cap: "10", walkin_block: "soft", online_cap: "4", overrun_minutes: 15 }]);
  }

  const days = await history(c, ctx, { desk, reception, hall, providers: [
    { provider: arjun, counter: d1, user: uArjun, minutes: ARJUN_MIN, mondayLate: 0 },
    { provider: leena, counter: d2, user: uLeena, minutes: LEENA_MIN, mondayLate: 15 },
  ] }, opts.historyDays ?? 30);
  log(`demo: ${days} days of history`);

}

async function bankSetup(c: Client, ctx: Ctx) {
  const A = ctx.adminId;
  const L = ctx.locationId;
  const counter = async (name: string, type: string) => id(await call(c, A, "save_counter", [randomUUID(), L, null, { name, type }]));
  await counter("Enquiry", "front_desk");
  for (let i = 1; i <= 3; i++) await counter(`Window ${i}`, "service");
  await counter("KYC desk", "touchpoint");
  const cards = await counter("Card desk", "pipeline");
  // "Ready for collection" is the pipeline's built-in last stage, as in the demo centre.
  await call(c, A, "save_pipeline", [randomUUID(), L, null, {
    name: "Card issue", entry_counter_ids: [cards], stages: [{ name: "Requested", counter_id: cards }, { name: "Printing", counter_id: cards }],
  }]);
}

interface HistoryPlan {
  desk: string; reception: string; hall: string;
  providers: { provider: string; counter: string; user: string; minutes: number[]; mondayLate: number }[];
}

/**
 * Closed past days, Monday to Saturday. Each provider serves one visitor per entry of
 * `minutes` back to back from the shift start (plus the Monday late start), so the
 * per-day and 30-day service medians are exactly the middle value. Every third visit is
 * a booking, the rest walk-ins (4 weeks of walk-in history for the forecasts).
 */
async function history(c: Client, ctx: Ctx, plan: HistoryPlan, nDays: number): Promise<number> {
  const today = (await c.query(`select private.business_date($1)::text d`, [ctx.locationId])).rows[0].d as string;
  let phone = 0;
  let made = 0;
  for (let back = nDays; back >= 1; back--) {
    const day = (await c.query(`select ($1::date - $2::int)::text d, extract(isodow from ($1::date - $2::int))::int w`, [today, back])).rows[0];
    if (day.w === 7) continue;
    const at = (minutesFromNine: number) => `${day.d}T${hhmm(9 * 60 + minutesFromNine)}+05:30`;
    await c.query("begin");
    try {
      let token = 0;
      for (const p of plan.providers) {
        const queue = (await c.query(`select queue_id from public.queue_counters where counter_id = $1`, [p.counter])).rows[0].queue_id;
        const shift = (await c.query(
          `insert into public.shifts (entity_id, location_id, provider_id, counter_id, queue_id, hall_id, business_date, starts_at, ends_at,
             prebook_cap, walkin_cap, online_cap)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 10, 10, 4)
           on conflict do nothing returning id`,
          [ctx.entityId, ctx.locationId, p.provider, p.counter, queue, plan.hall, day.d, at(0), at(240)])).rows[0]?.id;
        if (!shift) continue;
        let clock = day.w === 1 ? p.mondayLate : 0;
        for (let i = 0; i < p.minutes.length; i++) {
          token++;
          const checkIn = at(Math.max(0, clock - 8 + (i % 3)));
          const calledAt = at(clock);
          clock += p.minutes[i]!;
          const servedAt = at(clock);
          const ct = await c.query(`insert into public.contacts (entity_id, phone_e164) values ($1, $2) returning id`,
            [ctx.entityId, `+9190000${String(++phone).padStart(5, "0")}`]);
          const person = (await c.query(`insert into public.persons (entity_id, contact_id, name) values ($1, $2, $3) returning id`,
            [ctx.entityId, ct.rows[0].id, NAMES[(phone + i) % NAMES.length]])).rows[0].id;
          const kind = i % 3 === 0 ? "booking" : "walk_in";
          let booking: string | null = null;
          if (kind === "booking") {
            booking = (await c.query(
              `insert into public.bookings (entity_id, location_id, person_id, shift_id, provider_id, business_date, bracket_start, reference, ref_year,
                 source_kind, source_counter_id, source_user_id, status, outcome, created_at)
               values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'counter', $10, $11, 'closed', 'checked_in', $12::timestamptz - interval '1 day') returning id`,
              [ctx.entityId, ctx.locationId, person, shift, p.provider, day.d, at(Math.floor((clock - p.minutes[i]!) / 30) * 30),
                `DS-H${day.d.replace(/-/g, "")}-${token}`, Number(day.d.slice(0, 4)), plan.desk, plan.reception, checkIn])).rows[0].id;
          }
          const visit = (await c.query(
            `insert into public.visits (entity_id, location_id, business_date, person_id, booking_id, kind, token_series, token_number, hall_id, first_provider_id,
               source_counter_id, status, outcome, checked_in_at, checked_out_at, checkout_kind, last_activity_at, created_by, created_at)
             values ($1, $2, $3, $4, $5, $6, 'main', $7, $8, $9, $10, 'closed', 'complete', $11, $12, 'idle', $12, $13, $11) returning id`,
            [ctx.entityId, ctx.locationId, day.d, person, booking, kind, token, plan.hall, p.provider, plan.desk, checkIn, servedAt, plan.reception])).rows[0].id;
          const entry = (await c.query(
            `insert into public.queue_entries (entity_id, location_id, queue_id, visit_id, shift_id, provider_id, sort_key, state, entered_at, origin_checkin_at, closed_at)
             values ($1, $2, $3, $4, $5, $6, extract(epoch from $7::timestamptz), 'served', $7, $7, $8) returning id`,
            [ctx.entityId, ctx.locationId, queue, visit, shift, p.provider, checkIn, servedAt])).rows[0].id;
          const ev = (kind2: string, when: string, actor: string, counter: string | null, data: Row) => c.query(
            `insert into public.events (entity_id, location_id, occurred_at, client_event_id, kind, actor_user_id, counter_id, visit_id, queue_entry_id, data)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [ctx.entityId, ctx.locationId, when, randomUUID(), kind2, actor, counter, visit, entry, { business_date: day.d, ...data }]);
          await ev(kind === "booking" ? "visit.checked_in" : "visit.walk_in", checkIn, plan.reception, plan.desk, { provider_id: p.provider, token: token });
          await ev("queue.called", calledAt, p.user, p.counter, { provider_id: p.provider });
          await ev("queue.served", servedAt, p.user, p.counter, { provider_id: p.provider, service_seconds: p.minutes[i]! * 60, low_confidence: false });
        }
      }
      await c.query(`select private.build_report_day($1, $2::date)`, [ctx.locationId, day.d]);
      await c.query("commit");
      made++;
    } catch (e) {
      await c.query("rollback");
      throw e;
    }
  }
  return made;
}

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
         values (gen_random_uuid(), $1, $1::text, 'email', jsonb_build_object('sub', $1::text, 'email', $2::text, 'email_verified', true), null, now(), now())
         on conflict do nothing`,
        [u.id, u.email]);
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
