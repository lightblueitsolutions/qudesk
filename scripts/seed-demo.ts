/**
 * Seeds the demo organisation (docs/spec/09 §1) and the second synthetic organisation
 * ("Demo Branch Bank") into a database. Run by the database tests and the end-to-end test
 * setup against local test databases. The "Seed demo" workflow was removed (D-0245).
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
 * Env: DATABASE_URL (required). Run by hand, it sets no passwords and no admin email
 * (D-0245); tests pass their own random test password through SeedOptions.
 */
import { randomUUID } from "node:crypto";
import { Client } from "pg";

type Row = Record<string, unknown>;

export interface SeedOptions { adminEmail?: string; adminPassword?: string; staffPassword?: string; historyDays?: number; bookingDays?: number; live?: boolean; dayStartHour?: number; log?: (m: string) => void }
export interface SeedResult { demo: { entityId: string; locationId: string; adminId: string } | null; bank: { entityId: string; locationId: string; adminId: string } | null }

const LEENA_MIN = [9, 10, 12, 13, 13, 13, 14, 16, 18]; // median 13
const ARJUN_MIN = [6, 7, 8, 9, 10, 10, 10, 11, 12, 13, 14]; // median 10
// Synthetic Indian names from across the country (D-0132). A visitor's name is a first name
// and a surname picked by a fixed rule, so re-runs give the same people.
const FIRST = ["Aarav", "Aditi", "Akash", "Ananya", "Anjali", "Arun", "Ayesha", "Bhavna", "Chetan", "Deepika", "Dev", "Divya", "Farhan", "Gaurav",
  "Geeta", "Harish", "Ishaan", "Jaya", "Kabir", "Kavya", "Kiran", "Lakshmi", "Mahesh", "Manpreet", "Meenakshi", "Mohan", "Nandini", "Naveen",
  "Neha", "Nikhil", "Pooja", "Pradeep", "Priya", "Rajesh", "Ramesh", "Riya", "Rohan", "Sachin", "Sana", "Sanjay", "Shalini", "Shreya",
  "Siddharth", "Simran", "Sneha", "Sunil", "Swati", "Tanvi", "Usha", "Varun", "Vidya", "Vikram", "Vinod", "Yash", "Zoya", "Abdul", "Anitha",
  "Biju", "Chitra", "Deepa", "Fathima", "Gopal", "Hari", "Joseph", "Latha", "Manu", "Nisha", "Prakash", "Reshma", "Sajan", "Tessa", "Unni"];
const SURNAME = ["Sharma", "Verma", "Gupta", "Patel", "Shah", "Reddy", "Rao", "Naidu", "Iyer", "Iyengar", "Menon", "Nair", "Pillai", "Kurian",
  "Thomas", "George", "Joseph", "Mathew", "Das", "Bose", "Banerjee", "Chatterjee", "Mukherjee", "Ghosh", "Sen", "Singh", "Kaur", "Gill",
  "Sandhu", "Khan", "Ansari", "Qureshi", "Shaikh", "Siddiqui", "Joshi", "Kulkarni", "Deshpande", "Patil", "Pawar", "Jadhav", "Hegde",
  "Shetty", "Kamath", "Gowda", "Yadav", "Mishra", "Tiwari", "Pandey", "Chauhan", "Rathore", "Mehta", "Desai", "Bhat", "Krishnan"];
/** A fixed full name for a number. */
export const fullName = (n: number) => `${FIRST[n % FIRST.length]} ${SURNAME[Math.floor(n / FIRST.length + n * 7) % SURNAME.length]}`;

/** Staff full names (the provider records keep the first names the spec gives). */
const STAFF_NAMES: Record<string, string> = {
  "demo-reception": "Divya Menon", "demo-arjun": "Arjun Nair", "demo-leena": "Leena Thomas", "demo-docs": "Suresh Kumar",
  "demo-setup": "Anil Joseph", "demo-issue": "Sneha Pillai", "demo-prep": "Mohammed Rafi", "demo-manager": "Lakshmi Narayanan",
  "demo-analyst": "Karthik Rao", "demo-desk": "Priya Varghese",
};

/** More advisors for the demo centre, each at a desk of their own (D-0132). */
const EXTRA_PROVIDERS = [
  { name: "Rahul", fullName: "Rahul Verma", username: "demo-rahul", desk: "Desk 3", target: 12, start: "10:00", end: "14:00",
    minutes: [8, 9, 10, 11, 12, 12, 12, 13, 14, 15, 17] },
  { name: "Meera", fullName: "Meera Iyer", username: "demo-meera", desk: "Desk 4", target: 8, start: "13:00", end: "17:00",
    minutes: [5, 6, 6, 7, 7, 8, 8, 8, 9, 9, 10, 11, 12] },
  { name: "Imran", fullName: "Imran Shaikh", username: "demo-imran", desk: "Desk 5", target: 15, start: "14:00", end: "18:00",
    minutes: [10, 12, 13, 14, 15, 15, 16, 18, 20] },
];

export async function seedDemo(c: Client, opts: SeedOptions = {}): Promise<SeedResult> {
  const log = opts.log ?? (() => {});
  const plan = await ensurePlan(c);
  const demo = await seedOrg(c, plan, "demo", log, (ctx) => demoSetup(c, ctx), opts.dayStartHour);
  const bank = await seedOrg(c, plan, "demo-bank", log, (ctx) => bankSetup(c, ctx));
  // The demo centre is topped up on every run: extra staff and advisors, Indian full names,
  // history (a provider-day with served visits is skipped), onward visits, upcoming bookings.
  const d = await c.query(
    `select e.id entity, l.id location, u.id admin from public.entities e join public.locations l on l.entity_id = e.id
     join public.users u on u.entity_id = e.id and u.username = 'demo' where e.slug = 'demo' order by l.created_at limit 1`);
  if (d.rows[0]) {
    const ctx = { entityId: String(d.rows[0].entity), locationId: String(d.rows[0].location), adminId: String(d.rows[0].admin) };
    await demoExtras(c, ctx, log);
    const days = await history(c, ctx, opts.historyDays ?? 45);
    log(`demo: ${days} days of history added or topped up`);
    if (opts.live) log(`demo: ${await liveToday(c, ctx, log)} visits written for today so far`);
    const booked = await upcomingBookings(c, ctx, opts.bookingDays ?? 7);
    log(`demo: ${booked} upcoming bookings added`);
  }
  await signOutAll(c);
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

async function seedOrg(c: Client, plan: string, slug: string, log: (m: string) => void, setup: (ctx: Ctx) => Promise<void>, dayStartHour?: number): Promise<Ctx | null> {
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
    await signInAs(c, seedAdmin);
    await c.query(`set local role authenticated`);
    r = (await c.query(`select public.platform_create_organisation($1, $2) r`, [randomUUID(), payload])).rows[0].r;
    await c.query(`reset role`);
    await signOutAll(c);
    await c.query(`delete from public.platform_admins where user_id = $1`, [seedAdmin]);
    await c.query(`update public.plans set active = false where id = $1`, [plan]);
    await c.query("commit");
  } catch (e) {
    await c.query("rollback");
    throw e;
  }
  const ctx = { entityId: String(r.entity_id), locationId: String(r.location_id), adminId: String(r.user_id) };
  // As the provisioning job would after the account is made; the auth account comes later.
  await c.query(`update public.users set status = 'active', force_password_reset = false where id = $1`, [ctx.adminId]);
  // The details the first-login setup asks for (v4.1 §2.5, D-0148), so the demo opens straight in. Synthetic.
  await c.query(
    `update public.entities set support_name = 'Demo help desk', support_email = 'help@example.invalid', support_phone = '+914840000100',
       address_line1 = '1 Demo Road', city = 'Kochi', region = 'IN-KL', postal_code = '682001', address_country = 'IN', setup_completed_at = now()
     where id = $1`, [ctx.entityId]);
  await c.query(`update public.locations set phone = coalesce(phone, '+914840000101'), email = coalesce(email, 'centre@example.invalid'), day_start_hour = coalesce($2, day_start_hour) where entity_id = $1`, [ctx.entityId, dayStartHour ?? null]);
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

/** The sessions this run opened, and the bare accounts it made for them (Supabase ties a session to an account). */
const opened = new WeakMap<Client, { sessions: Map<string, string>; accounts: string[] }>();

/** Acts as the user until the transaction ends, in a session recorded like a sign-in through QuDesk (D-0280). */
async function signInAs(c: Client, user: string): Promise<void> {
  const mine = opened.get(c) ?? { sessions: new Map<string, string>(), accounts: [] };
  opened.set(c, mine);
  let session = mine.sessions.get(user);
  if (!session) {
    session = randomUUID();
    const made = await c.query(`insert into auth.users (id, email) values ($1, $2) on conflict (id) do nothing returning id`, [user, `seed-${user}@example.invalid`]);
    if (made.rowCount) mine.accounts.push(user);
    await c.query(`insert into auth.sessions (id, user_id) values ($1, $2)`, [session, user]);
    await c.query(
      `insert into private.app_sessions (id, entity_id, user_id, sign_in_complete, second_step_at, second_step_by)
         values ($1, (select entity_id from public.users where id = $2), $2, true, now(), 'app')`,
      [session, user]);
    mine.sessions.set(user, session);
  }
  await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: user, role: "authenticated", session_id: session })]);
}

/** Takes back the seed's own sessions and bare accounts, so nobody is left signed in. */
async function signOutAll(c: Client): Promise<void> {
  const mine = opened.get(c);
  if (!mine) return;
  opened.delete(c);
  const sessions = [...mine.sessions.values()];
  await c.query(`delete from private.app_sessions where id = any ($1::uuid[])`, [sessions]);
  await c.query(`delete from auth.sessions where id = any ($1::uuid[])`, [sessions]);
  await c.query(`delete from auth.users where id = any ($1::uuid[])`, [mine.accounts]);
}

/** Calls a public function as the user, in its own transaction, and returns its result. */
async function call<T = Row>(c: Client, user: string, fn: string, args: unknown[]): Promise<T> {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  await signInAs(c, user); // opened before the transaction, so a refused call does not take it back
  await c.query("begin");
  try {
    await signInAs(c, user);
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
  await c.query(`update public.users set status = 'active', force_password_reset = false where id = $1`, [id(u)]);
  return id(u);
}

async function demoSetup(c: Client, ctx: Ctx) {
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
  // One user for every template role, so the e2e menu check covers them all (v6.1 §18.1, D-0207).
  await staff(c, ctx, "demo-desk", "Desk clerk", "front_desk");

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
  for (let weekday = 1; weekday <= 6; weekday++) {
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

/**
 * Fills out the demo centre on any run (D-0132): Indian full names for staff and for
 * earlier visitors, three more advisors at Desks 3 to 5 with weekly shifts, a second
 * lounge TV for those desks, and the location's named shift times. Each part checks first,
 * so a re-run changes nothing.
 */
async function demoExtras(c: Client, ctx: Ctx, log: (m: string) => void) {
  const A = ctx.adminId;
  const L = ctx.locationId;
  for (const [username, name] of Object.entries(STAFF_NAMES)) {
    await c.query(`update public.users set full_name = $3 where entity_id = $1 and username = $2 and full_name is distinct from $3`, [ctx.entityId, username, name]);
  }
  // Visitors made by earlier runs carry a first name only; give each a surname.
  const renamed = await c.query(
    `update public.persons set name = name || ' ' || ($2::text[])[1 + abs(hashtext(id::text)) % array_length($2::text[], 1)]
     where entity_id = $1 and name is not null and position(' ' in name) = 0 and identity_removed_at is null`, [ctx.entityId, SURNAME]);
  if (renamed.rowCount) log(`demo: ${renamed.rowCount} visitors given surnames`);

  const hall = (await c.query(`select id from public.halls where location_id = $1 and is_default`, [L])).rows[0].id as string;
  const desks: string[] = [];
  for (const p of EXTRA_PROVIDERS) {
    const have = await c.query(`select id from public.providers where entity_id = $1 and name = $2`, [ctx.entityId, p.name]);
    if (have.rowCount) continue;
    const user = await staff(c, ctx, p.username, p.fullName, "provider");
    const counter = id(await call(c, A, "save_counter", [randomUUID(), L, null, { name: p.desk, type: "service", user_ids: [user], default_hall_id: hall, call_by: "both" }]));
    desks.push(counter);
    const provider = id(await call(c, A, "save_provider", [randomUUID(), null, { name: p.name, target_minutes: p.target, user_id: user, location_ids: [L] }]));
    for (let weekday = 1; weekday <= 6; weekday++) {
      await call(c, A, "save_shift_pattern", [randomUUID(), L, null, { weekday, start: p.start, end: p.end, counter_id: counter, provider_id: provider, hall_id: hall,
        prebook_cap: "10", prebook_block: "soft", walkin_cap: "12", walkin_block: "soft", online_cap: "4", overrun_minutes: 15 }]);
    }
    log(`demo: advisor ${p.name} added at ${p.desk}`);
  }
  if (desks.length && !(await c.query(`select 1 from public.displays where location_id = $1 and name = 'Lounge TV 2'`, [L])).rowCount) {
    const all = (await c.query(`select id from public.counters where location_id = $1 and name = any($2) and deleted_at is null order by number`,
      [L, EXTRA_PROVIDERS.map((p) => p.desk)])).rows.map(id);
    await call(c, A, "save_display", [randomUUID(), L, null, { name: "Lounge TV 2", layout: "columns_per_counter", privacy: "tokens_only", counter_ids: all, voice_languages: ["en", "ml"] }]);
  }
  if (!(await c.query(`select 1 from public.shift_times where location_id = $1 and deleted_at is null`, [L])).rowCount) {
    for (const [name, start, end] of [["Morning", "09:00", "13:00"], ["Late morning", "10:00", "14:00"], ["Afternoon", "13:00", "17:00"], ["Evening", "14:00", "18:00"]]) {
      await call(c, A, "save_shift_time", [randomUUID(), L, null, { name, start, end, prebook_cap: "10", prebook_block: "soft", walkin_cap: "10", walkin_block: "soft", online_cap: "4", online_block: "soft" }]);
    }
  }
}

/** The demo centre's records the history needs, found by name. */
async function historyPlan(c: Client, ctx: Ctx) {
  const one = async (sql: string, args: unknown[]) => (await c.query(sql, args)).rows[0] as Row;
  const counter = (name: string) => one(`select id from public.counters where location_id = $1 and name = $2 and deleted_at is null`, [ctx.locationId, name]);
  const user = (username: string) => one(`select id from public.users where username = $1`, [username]);
  const provider = (name: string) => one(`select id from public.providers where entity_id = $1 and name = $2`, [ctx.entityId, name]);
  const queueOf = (counterId: unknown) => one(`select queue_id from public.queue_counters where counter_id = $1`, [counterId]);
  const row = async (name: string, desk: string, username: string, minutes: number[], startMin: number, mondayLate: number) => {
    const ctr = (await counter(desk)).id;
    return { name, provider: (await provider(name)).id, counter: ctr, queue: (await queueOf(ctr)).queue_id, user: (await user(username)).id, minutes, startMin, mondayLate };
  };
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const kit = await one(
    `select p.id, v.id version from public.pipelines p join public.pipeline_versions v on v.pipeline_id = p.id and v.version = p.current_version
     where p.location_id = $1 and p.name = 'Kit issue' and p.deleted_at is null`, [ctx.locationId]);
  // One query at a time: the seed shares one connection.
  const extra = [];
  for (const p of EXTRA_PROVIDERS) extra.push(await row(p.name, p.desk, p.username, p.minutes, toMin(p.start), 0));
  return {
    desk: (await counter("Reception")).id,
    reception: (await user("demo-reception")).id,
    hall: (await one(`select id from public.halls where location_id = $1 and is_default`, [ctx.locationId])).id,
    providers: [
      await row("Arjun", "Desk 1", "demo-arjun", ARJUN_MIN, 9 * 60, 0),
      await row("Leena", "Desk 2", "demo-leena", LEENA_MIN, 9 * 60, 15),
      ...extra,
    ],
    onward: {
      doc: (await counter("Document check")).id, docUser: (await user("demo-docs")).id,
      setup: (await counter("Device setup")).id, setupUser: (await user("demo-setup")).id,
      issue: (await counter("Issue desk")).id, issueUser: (await user("demo-issue")).id,
      prep: (await counter("Preparation")).id, prepUser: (await user("demo-prep")).id,
      pipeline: kit.id, version: kit.version,
      tags: (await c.query(`select id from public.tags where entity_id = $1 order by name`, [ctx.entityId])).rows.map(id),
    },
  };
}

/**
 * Closed past days, Monday to Saturday. Each provider serves one visitor per entry of
 * `minutes` back to back from the shift start (plus the Monday late start), so the
 * per-day and 30-day service medians are exactly the middle value. Every third visit is
 * a booking, the rest walk-ins, and some bookings are no-shows. A provider-day that
 * already has served visits is skipped, so later runs top up new advisors and new days.
 * Then each day gets its onward visits (touchpoints and Kit issue orders) once.
 */
async function history(c: Client, ctx: Ctx, nDays: number): Promise<number> {
  const plan = await historyPlan(c, ctx);
  const today = (await c.query(`select private.business_date($1)::text d`, [ctx.locationId])).rows[0].d as string;
  let made = 0;
  for (let back = nDays; back >= 1; back--) {
    const day = (await c.query(
      `select ($1::date - $2::int)::text d, extract(isodow from ($1::date - $2::int))::int w, mod(abs(($1::date - $2::int) - date '2026-01-01'), 1000)::int n`,
      [today, back])).rows[0];
    if (day.w === 7) continue;
    await c.query("begin");
    try {
      let token = Number((await c.query(
        `select coalesce(max(token_number), 0) n from public.visits where location_id = $1 and business_date = $2 and token_series = 'main'`,
        [ctx.locationId, day.d])).rows[0].n);
      let wrote = false;
      for (const [pi, p] of plan.providers.entries()) {
        const at = (m: number) => `${day.d}T${hhmm(p.startMin + m)}+05:30`;
        const existing = (await c.query(
          `select s.id, exists (select 1 from public.queue_entries q where q.shift_id = s.id) used from public.shifts s
           where s.provider_id = $1 and s.business_date = $2 and s.status = 'active' order by s.starts_at limit 1`, [p.provider, day.d])).rows[0];
        if (existing?.used) continue;
        const shift = existing?.id ?? (await c.query(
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
            token, kind: i % 3 === 0 ? "booking" : "walk_in", name: fullName(token * 31 + back * 7 + pi * 13),
            phone: phoneFor(day.n, token),
            checkin: at(Math.max(0, start - 8 + (i % 3))), called: at(start), served: at(clock), secs: min * 60,
            bracket: `${day.d}T${hhmm(p.startMin + Math.floor(start / 30) * 30)}+05:30`,
          };
        });
        await c.query(HISTORY_SQL, [ctx.entityId, ctx.locationId, day.d, shift, p.provider, p.counter, p.queue, plan.hall, plan.desk, plan.reception, p.user,
          JSON.stringify(rows), `DS-H${day.d.replace(/-/g, "")}-`]);
        // No-shows: bookings nobody turned up for, closed by the day-end sweep.
        const noShows = (back + pi) % 4 === 0 ? 2 : (back + pi) % 2;
        if (noShows) {
          const ns = Array.from({ length: noShows }, (_, k) => ({
            ref: `DS-N${day.d.replace(/-/g, "")}-${pi}${k}`, name: fullName(back * 17 + pi * 5 + k * 3 + 11), phone: phoneFor(day.n, 990 - pi * 2 - k),
            bracket: `${day.d}T${hhmm(p.startMin + 30 * (1 + 2 * k))}+05:30`,
          }));
          await c.query(NO_SHOW_SQL, [ctx.entityId, ctx.locationId, day.d, shift, p.provider, plan.desk, plan.reception, JSON.stringify(ns)]);
        }
      }
      if (await onwardDay(c, ctx, plan, day.d)) wrote = true;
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

/**
 * Synthetic mobiles: +91 7000, a day number (3 digits) and a number in the day (3 digits).
 * Earlier runs used +91 90…, so neither range can meet the other.
 */
const phoneFor = (dayNo: number, n: number) => `+917000${String(dayNo).padStart(3, "0")}${String(n).padStart(3, "0")}`;

/**
 * Onward visits for one closed day, once: after their service about a third of visitors stop
 * at Document check, some at Device setup, and about a fifth are sent to Kit issue, which
 * goes Ready and is mostly collected. Checkout moves to after the last stop, and a few
 * visits carry a tag. Choices come from a hash of the visit id, so they are fixed.
 */
async function onwardDay(c: Client, ctx: Ctx, plan: Awaited<ReturnType<typeof historyPlan>>, day: string): Promise<boolean> {
  const o = plan.onward;
  const done = await c.query(
    `select 1 from public.events where entity_id = $1 and location_id = $2 and kind in ('touch.tapped', 'order.created') and data ->> 'business_date' = $3 limit 1`,
    [ctx.entityId, ctx.locationId, day]);
  if (done.rowCount) return false;
  const r = await c.query(ONWARD_SQL, [ctx.entityId, ctx.locationId, day, o.doc, o.setup, o.issue, o.prep, o.pipeline, o.version,
    o.docUser, o.setupUser, o.issueUser, o.prepUser]);
  if (!Number(r.rows[0]?.n)) return false;
  await c.query(
    `update public.visits v set checked_out_at = x.last + interval '2 minutes', last_activity_at = x.last + interval '2 minutes'
     from (select e.visit_id, max(e.occurred_at) last from public.events e
           where e.entity_id = $1 and e.location_id = $2 and e.data ->> 'business_date' = $3 and e.kind like any (array['touch.%', 'order.%']) group by e.visit_id) x
     where v.id = x.visit_id and v.checked_out_at < x.last`, [ctx.entityId, ctx.locationId, day]);
  if (o.tags.length) {
    await c.query(
      `insert into public.visit_tags (entity_id, visit_id, tag_id)
       select $1, v.id, ($4::uuid[])[1 + abs(hashtext(v.id::text || 'tag')) % array_length($4::uuid[], 1)]
       from public.visits v where v.location_id = $2 and v.business_date = $3::date and abs(hashtext(v.id::text || 'tagged')) % 100 < 9
       on conflict do nothing`, [ctx.entityId, ctx.locationId, day, o.tags]);
  }
  return true;
}

/**
 * Today, live (D-0134): when the demo is shown, the front desk and counters have people in
 * every state. Each advisor gets a shift open now (a pattern shift, or an extra one in a
 * gap of the day). The part of that shift already gone is written like history (served and
 * checked out, a few still in the centre, one walked out); the rest goes through the real
 * functions: walk-ins and check-ins waiting, the first one called, bookings due now not yet
 * checked in, and onward stops for visitors still in the centre. A shift that already has
 * visitors is left alone, so a re-run the same day adds nothing to it.
 */
async function liveToday(c: Client, ctx: Ctx, log: (m: string) => void): Promise<number> {
  const plan = await historyPlan(c, ctx);
  const o = plan.onward;
  const L = ctx.locationId;
  const day = (await c.query(
    `select private.business_date($1)::text d, mod(abs(private.business_date($1) - date '2026-01-01'), 1000)::int n,
       extract(isodow from private.business_date($1))::int w,
       ((private.business_date($1) + 1)::timestamp + make_interval(hours => l.day_start_hour)) at time zone private.location_tz($1) day_end
     from public.locations l where l.id = $1`, [L])).rows[0];
  const persons = (await c.query(
    `select id from public.persons where entity_id = $1 and identity_removed_at is null and position(' ' in name) > 0 order by md5(id::text || $2) limit 200`,
    [ctx.entityId, day.d])).rows.map(id);
  let pick = 0;
  const person = () => persons[pick++ % persons.length];
  let token = Number((await c.query(
    `select coalesce(max(token_number), 0) n from public.visits where location_id = $1 and business_date = $2 and token_series = 'main'`, [L, day.d])).rows[0].n);
  let made = 0;
  const now = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  for (const [pi, p] of plan.providers.entries()) {
    // A shift open now, or a new one in the gap around now (shifts of the provider or the desk never overlap).
    let shift = (await c.query(
      `select id, starts_at, exists (select 1 from public.queue_entries q where q.shift_id = s.id) used from public.shifts s
       where s.provider_id = $1 and s.business_date = $2 and s.status = 'active' and s.starts_at <= now() and s.ends_at > now() + interval '30 minutes'`,
      [p.provider, day.d])).rows[0];
    if (!shift) {
      const gap = (await c.query(
        `select coalesce(max(ends_at) filter (where ends_at <= now()), now() - interval '150 minutes') after,
                coalesce(min(starts_at) filter (where starts_at > now()), $3::timestamptz) before
         from public.shifts where business_date = $2 and status = 'active' and (provider_id = $1 or counter_id = $4)
           and not (starts_at <= now() and ends_at > now())`, [p.provider, day.d, day.day_end, p.counter])).rows[0];
      const start = Math.max(new Date(gap.after).getTime(), Math.floor((now - 150 * 60_000) / 1_800_000) * 1_800_000);
      const end = Math.min(new Date(gap.before).getTime() - 60_000, now + 180 * 60_000);
      // Another shift of this advisor or desk is open now, or the day is nearly over.
      if (start > now - 20 * 60_000 || end < now + 45 * 60_000) continue;
      const busy = (await c.query(`select 1 from public.shifts where status = 'active' and (provider_id = $1 or counter_id = $2)
        and tstzrange(starts_at, ends_at) && tstzrange($3, $4)`, [p.provider, p.counter, iso(start), iso(end)])).rowCount;
      if (busy) continue;
      shift = (await c.query(
        `insert into public.shifts (entity_id, location_id, provider_id, counter_id, queue_id, hall_id, business_date, starts_at, ends_at,
           prebook_cap, walkin_cap, online_cap)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 12, 14, 4) on conflict do nothing returning id, starts_at, false used`,
        [ctx.entityId, L, p.provider, p.counter, p.queue, plan.hall, day.d, iso(start), iso(end)])).rows[0];
      if (!shift) continue;
    }
    if (shift.used) continue;
    const startMs = new Date(shift.starts_at).getTime();
    const at = (m: number) => iso(startMs + m * 60_000);
    // The part of the shift already gone: served one after another until 20 minutes ago.
    token = Number((await c.query(
      `select greatest(coalesce((select max(token_number) from public.visits where location_id = $1 and business_date = $2 and token_series = 'main'), 0),
         coalesce((select last_number from public.token_counters where location_id = $1 and business_date = $2 and series = 'main'), 0)) n`, [L, day.d])).rows[0].n);
    const rows: Row[] = [];
    let clock = 0;
    for (let i = 0; i < 40; i++) {
      const min = p.minutes[(i * 5 + pi) % p.minutes.length]!;
      if (startMs + (clock + min) * 60_000 >= now - 20 * 60_000) break;
      const start = clock;
      clock += min;
      token++;
      rows.push({ token, kind: i % 3 === 0 ? "booking" : "walk_in", name: fullName(token * 29 + pi * 3 + day.n), phone: phoneFor(day.n, 500 + token),
        checkin: at(Math.max(0, start - 8 + (i % 3))), called: at(start), served: at(clock), secs: min * 60,
        bracket: at(Math.floor(start / 30) * 30), state: i === 2 && pi % 2 === 1 ? "left" : "done" });
    }
    // The last two served are still in the centre (they may go on to a counter or a job).
    for (const r of rows.filter((x) => x.state === "done").slice(-2)) r.state = "open";
    if (rows.length) {
      await c.query("begin");
      try {
        await c.query(HISTORY_SQL, [ctx.entityId, L, day.d, shift.id, p.provider, p.counter, p.queue, plan.hall, plan.desk, plan.reception, p.user,
          JSON.stringify(rows), `DS-L${day.d.replace(/-/g, "")}-`]);
        // The desk's next token follows the ones written here.
        await c.query(
          `insert into public.token_counters (entity_id, location_id, business_date, series, last_number) values ($1, $2, $3, 'main', $4)
           on conflict (location_id, business_date, series) do update set last_number = greatest(public.token_counters.last_number, excluded.last_number)`,
          [ctx.entityId, L, day.d, token]);
        await c.query("commit");
      } catch (e) {
        await c.query("rollback");
        throw e;
      }
      made += rows.length;
    }
    const tryCall = async (user: unknown, fn: string, args: unknown[]) => {
      try { return await call(c, String(user), fn, args); } catch (e) { log(`demo live: ${(e as Error).message}`); return null; }
    };
    // Onward stops for those still in the centre, through the real functions.
    const open = (await c.query(`select v.id from public.visits v join public.queue_entries q on q.visit_id = v.id
      where q.shift_id = $1 and v.status = 'open' and q.state = 'served' order by v.token_number`, [shift.id])).rows.map(id);
    if (open[0]) await tryCall(pi % 2 ? o.setupUser : o.docUser, "tap", [randomUUID(), pi % 2 ? o.setup : o.doc, open[0]]);
    if (open[1] && pi < 3) {
      const order = await tryCall(o.issueUser, "create_order", [randomUUID(), o.pipeline, open[1], o.issue]);
      if (order && pi === 0) await tryCall(o.prepUser, "advance_order", [randomUUID(), (order as Row).order_id, o.prep]);
    }
    // Now: bookings due now, some checked in, walk-ins, all waiting; the advisor calls the first.
    const bracket = new Date(Math.floor(now / 1_800_000) * 1_800_000);
    const due = Math.max(bracket.getTime(), startMs);
    const bookings: string[] = [];
    for (let k = 0; k < 3 + (pi % 2); k++) {
      const b = (await c.query(
        `insert into public.bookings (entity_id, location_id, person_id, shift_id, provider_id, business_date, bracket_start, reference, ref_year,
           source_kind, source_counter_id, source_user_id, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, extract(year from $6::date)::int, 'counter', $9, $10, now() - interval '3 days')
         on conflict do nothing returning id`,
        [ctx.entityId, L, person(), shift.id, p.provider, day.d, iso(due), `DS-L${day.d.replace(/-/g, "")}-B${pi}${k}`, plan.desk, plan.reception])).rows[0];
      if (b) bookings.push(id(b));
    }
    // Two of them arrive; the rest are still to come.
    for (const b of bookings.slice(0, 2)) await tryCall(plan.reception, "check_in", [randomUUID(), b, { source_counter_id: plan.desk }]);
    for (let k = 0; k < 2 + (pi % 3); k++) {
      await tryCall(plan.reception, "walk_in", [randomUUID(), { shift_id: shift.id, person_id: person(), source_counter_id: plan.desk }]);
    }
    if (pi !== 4) await tryCall(p.user, "call_next", [randomUUID(), p.counter]);
    await c.query(`select private.build_report_day($1, $2::date)`, [L, day.d]);
  }
  return made;
}

/**
 * Upcoming bookings at the desk, through the same booking function the screens call, for
 * returning visitors: today (only times the same-day buffer allows) and the next days, up to
 * a few per shift. Shifts already that full are left alone, so a re-run tops up.
 */
async function upcomingBookings(c: Client, ctx: Ctx, nDays: number): Promise<number> {
  const plan = await historyPlan(c, ctx);
  const persons = (await c.query(
    `select id from public.persons where entity_id = $1 and identity_removed_at is null and position(' ' in name) > 0 order by md5(id::text) limit 600`,
    [ctx.entityId])).rows.map(id);
  if (!persons.length) return 0;
  const shifts = (await c.query(
    `select s.id, s.starts_at, s.ends_at, s.business_date::text d, coalesce(s.prebook_cap, 10) cap,
       (select count(*) from public.bookings b where b.shift_id = s.id and b.status = 'booked')::int booked
     from public.shifts s where s.location_id = $1 and s.status = 'active'
       and s.business_date between private.business_date($1) and private.business_date($1) + ($2::int - 1)
     order by s.business_date, s.starts_at`, [ctx.locationId, nDays])).rows;
  let made = 0;
  let pick = 0;
  for (const [si, s] of shifts.entries()) {
    const want = Math.min(Number(s.cap) - 1, 4 + (si % 4));
    const slots = Math.floor((new Date(s.ends_at).getTime() - new Date(s.starts_at).getTime()) / 1_800_000);
    for (let i = Number(s.booked); i < want; i++) {
      const bracket = new Date(new Date(s.starts_at).getTime() + ((i * 3 + si) % slots) * 1_800_000);
      if (bracket.getTime() < Date.now() + 45 * 60_000) continue;
      try {
        await call(c, String(plan.reception), "book", [randomUUID(), {
          person_id: persons[pick++ % persons.length], shift_id: s.id, bracket_start: bracket.toISOString(), source_counter_id: plan.desk,
        }]);
        made++;
      } catch {
        // A cap or a same-day limit refuses it: the desk would book another time; the seed moves on.
      }
    }
  }
  return made;
}

// $1 entity, $2 location, $3 day, $4 shift, $5 provider, $6 desk, $7 reception, $8 rows
const NO_SHOW_SQL = `
with r as (
  select x.*, gen_random_uuid() contact, gen_random_uuid() person
  from jsonb_to_recordset($8::jsonb) x(ref text, name text, phone text, bracket timestamptz)
), c as (
  insert into public.contacts (id, entity_id, phone_e164) select contact, $1, phone from r
), p as (
  insert into public.persons (id, entity_id, contact_id, name) select person, $1, contact, name from r
)
insert into public.bookings (entity_id, location_id, person_id, shift_id, provider_id, business_date, bracket_start, reference, ref_year,
  source_kind, source_counter_id, source_user_id, status, outcome, created_at)
select $1, $2, person, $4, $5, $3::date, bracket, ref, extract(year from $3::date)::int, 'counter', $6, $7, 'closed', 'no_show', bracket - interval '2 days'
from r`;

// $1 entity, $2 location, $3 day, $4 Document check, $5 Device setup, $6 Issue desk, $7 Preparation, $8 pipeline, $9 version,
// $10..$13 the users at those counters. Returns how many onward events it wrote.
const ONWARD_SQL = `
with s as (
  select distinct on (e.visit_id) e.visit_id visit, e.occurred_at at, (e.data ->> 'provider_id')::uuid prov
  from public.events e
  where e.entity_id = $1 and e.location_id = $2 and e.kind = 'queue.served' and e.data ->> 'business_date' = $3
  order by e.visit_id, e.occurred_at desc
), h as (
  select s.*, abs(hashtext(visit::text || 'doc')) % 100 hd, abs(hashtext(visit::text || 'dev')) % 100 hv, abs(hashtext(visit::text || 'kit')) % 100 hk
  from s
), taps as (
  select gen_random_uuid() cid, visit, prov, $4::uuid counter, $10::uuid actor, at + make_interval(mins => 2 + hd % 5) tat from h where hd < 35
  union all
  select gen_random_uuid(), visit, prov, $5::uuid, $11::uuid, at + make_interval(mins => 9 + hv % 7) from h where hv < 18
), stages as (
  select position, name from public.pipeline_stages where pipeline_version_id = $9::uuid
), o as (
  select gen_random_uuid() id, gen_random_uuid() cid, visit, prov, hk,
    at + make_interval(mins => 4 + hk % 6) opened,
    at + make_interval(mins => 4 + hk % 6 + 14 + (hk * 7) % 26) ready,
    case when hk % 10 = 0 then null else at + make_interval(mins => 4 + hk % 6 + 14 + (hk * 7) % 26 + 2 + hk % 9) end collected
  from h where hk < 22
), oi as (
  insert into public.pipeline_orders (id, entity_id, location_id, pipeline_id, pipeline_version_id, visit_id, entry_counter_id, stage_position, status,
    opened_at, stage_entered_at, started_at, ready_at, collected_at, closed_at, created_at)
  select id, $1, $2, $8, $9, visit, $6, (select max(position) from stages), case when collected is null then 'closed' else 'collected' end,
    opened, ready, opened + (ready - opened) / greatest(1, (select max(position) - 1 from stages)), ready, collected,
    coalesce(collected, ready + interval '1 hour'), opened
  from o
), ev as (
  select t.tat at, t.cid, 'touch.tapped' kind, t.actor, t.counter, t.visit, null::uuid ord,
    jsonb_build_object('group', t.cid, 'credited_provider_id', t.prov) data
  from taps t
  union all
  select o.opened, o.cid, 'order.created', $12::uuid, $6::uuid, o.visit, o.id,
    jsonb_build_object('group', o.cid, 'pipeline_id', $8::uuid, 'stage', 1, 'stage_name', (select name from stages where position = 1))
  from o
  union all
  select o.opened + (o.ready - o.opened) * (st.position - 1) / greatest(1, (select max(position) - 1 from stages)), gen_random_uuid(),
    case when st.position = (select max(position) from stages) then 'order.ready' else 'order.stage_advanced' end, $13::uuid, $7::uuid, o.visit, o.id,
    jsonb_build_object('stage', st.position, 'stage_name', st.name,
      'stage_seconds', extract(epoch from (o.ready - o.opened) / greatest(1, (select max(position) - 1 from stages)))::int)
  from o join stages st on st.position > 1
  union all
  select o.collected, gen_random_uuid(), 'order.collected', $12::uuid, $6::uuid, o.visit, o.id, '{}'::jsonb from o where o.collected is not null
), w as (
  insert into public.events (entity_id, location_id, occurred_at, client_event_id, kind, actor_user_id, counter_id, visit_id, pipeline_order_id, data)
  select $1, $2, at, cid, kind, actor, counter, visit, ord, data || jsonb_build_object('business_date', $3::text) from ev
  returning 1
)
select count(*)::int n from w`;

// $1 entity, $2 location, $3 day, $4 shift, $5 provider, $6 counter, $7 queue, $8 hall, $9 desk, $10 reception, $11 provider user, $12 rows, $13 ref prefix
// Row state: done (default, served and checked out), open (served, still in the centre), left (walked out before a call).
const HISTORY_SQL = `
with r as (
  select x.*, gen_random_uuid() contact, gen_random_uuid() person, gen_random_uuid() visit, gen_random_uuid() entry,
    case when x.kind = 'booking' then gen_random_uuid() end booking
  from jsonb_to_recordset($12::jsonb) x(token int, kind text, name text, phone text, checkin timestamptz, called timestamptz, served timestamptz, secs int, bracket timestamptz, state text)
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
  select visit, $1, $2, $3::date, person, booking, kind, 'main', token, $8, $5, $9,
    case when state = 'open' then 'open' else 'closed' end, case state when 'open' then null when 'left' then 'incomplete' else 'complete' end,
    checkin, case when state = 'open' then null else served end, case when state = 'open' then null else 'idle' end, served, $10, checkin
  from r
), q as (
  insert into public.queue_entries (id, entity_id, location_id, queue_id, visit_id, shift_id, provider_id, sort_key, state, entered_at, origin_checkin_at, closed_at)
  select entry, $1, $2, $7, visit, $4, $5, extract(epoch from checkin), case when state = 'left' then 'left' else 'served' end, checkin, checkin, served from r
)
insert into public.events (entity_id, location_id, occurred_at, client_event_id, kind, actor_user_id, counter_id, visit_id, queue_entry_id, data)
select $1, $2, e.at, gen_random_uuid(), e.kind, e.actor, e.counter, r.visit, r.entry, e.data
from r cross join lateral (values
  (r.checkin, case when r.kind = 'booking' then 'visit.checked_in' else 'visit.walk_in' end, $10::uuid, $9::uuid,
    jsonb_build_object('business_date', $3::text, 'provider_id', $5::uuid)),
  (r.called, 'queue.called', $11::uuid, $6::uuid, jsonb_build_object('business_date', $3::text, 'provider_id', $5::uuid)),
  (r.served, 'queue.served', $11::uuid, $6::uuid, jsonb_build_object('business_date', $3::text, 'provider_id', $5::uuid, 'service_seconds', r.secs, 'low_confidence', false)),
  (r.served, 'queue.left', $10::uuid, $9::uuid, jsonb_build_object('business_date', $3::text, 'provider_id', $5::uuid))
) e(at, kind, actor, counter, data)
where case when r.state = 'left' then e.kind not in ('queue.called', 'queue.served') else e.kind <> 'queue.left' end`;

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
      await c.query(`delete from private.no_password_yet where user_id = $1`, [u.id]);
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
      live: true,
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
