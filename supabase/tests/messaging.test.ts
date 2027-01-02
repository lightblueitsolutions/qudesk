/** Messaging and public booking links (08 phase 8 checks). */
import { Client } from "pg";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, closeDb, db, errorOf, longCode, makeOrg, makeUser, SERVER_SECRET, type Org } from "./helpers";

let org: Org;
let bare: Org;
let desk: string;
let manager: string;
let deskCounter: string;
let c1: string;
let leena: string;
let shiftToday: string;
let shiftTomorrow: string;
let queueToday: string;
let slug: string;
let linkCode: string;
let tomorrowStart: string;

const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args));
  return r.rows[0].r as T;
};
/** Calls a server-only function the way the app's server does: as anon, with the secret. */
const server = async <T = Record<string, unknown>>(fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 2}`).join(", ");
  const r = await as(null, (c) => c.query(`select public.${fn}($1${args.length ? ", " : ""}${ph}) r`, [SERVER_SECRET, ...args]), { role: "anon", commit: true });
  return r.rows[0].r as T;
};

function noonZone(): { zone: string; offset: number } {
  const offset = Math.max(-11, Math.min(12, 12 - new Date().getUTCHours()));
  return { zone: offset === 0 ? "Etc/GMT" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`, offset };
}
const local = (offset: number, deltaMin: number) => {
  const d = new Date(Date.now() + offset * 3600_000 + deltaMin * 60_000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};

let phoneN = 100;
const phone = () => `+9198100${String(phoneN++).padStart(5, "0")}`;

async function connect(o: Org, channel = "sms") {
  await call(o.adminId, "save_messaging_connection", [cid(), channel, "test", "x".repeat(40), "••••abcd", "QUDESK"]);
  await server("messaging_test_result", [o.entityId, channel, true, null]);
}

beforeAll(async () => {
  org = await makeOrg("messaging");
  bare = await makeOrg("msgbare");
  const { zone, offset } = noonZone();
  const c = await db();
  await c.query(`update public.locations set time_zone = $2, day_start_hour = 0, token_start = 1 where id = $1`, [org.locationId, zone]);
  const today = (await c.query(`select private.business_date($1)::text d`, [org.locationId])).rows[0].d as string;
  const tomorrow = (await c.query(`select (private.business_date($1) + 1)::text d`, [org.locationId])).rows[0].d as string;
  desk = await makeUser(org, "front_desk");
  manager = await makeUser(org, "branch_manager");
  deskCounter = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Reception", type: "front_desk" }])).id;
  c1 = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk 1", type: "service" }])).id;
  leena = (await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: "Leena", target_minutes: 10, location_ids: [org.locationId] }])).id;
  shiftToday = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null,
    { date: today, start: local(offset, -60), end: local(offset, 240), counter_id: c1, provider_id: leena, walkin_cap: "200", walkin_block: "soft" }])).id;
  shiftTomorrow = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null,
    { date: tomorrow, start: "09:00", end: "13:00", counter_id: c1, provider_id: leena, prebook_cap: "40", online_cap: "20" }])).id;
  queueToday = (await c.query(`select queue_id from public.shifts where id = $1`, [shiftToday])).rows[0].queue_id;
  tomorrowStart = (await c.query(`select starts_at from public.shifts where id = $1`, [shiftTomorrow])).rows[0].starts_at.toISOString();
  slug = (await c.query(`select slug from public.entities where id = $1`, [org.entityId])).rows[0].slug;
  // A short code of before D-0383: only those can be guessed at, so only those have the limit on wrong tries. Long ones: long-links, booking-by-shift.
  linkCode = "Ab3dE";
  const link = await call<{ id: string }>(org.adminId, "save_booking_link", [cid(), org.locationId, null, { label: "Website", active: true, code_hash: longCode().hash }]);
  await c.query(`update public.booking_links set code = $2, code_hash = null where id = $1`, [link.id, linkCode]);
});
afterAll(closeDb);

describe("the toggle guard", () => {
  it("refuses automatic-message switches without a connection, even when called directly", async () => {
    expect(await errorOf(call(bare.adminId, "set_setting", [cid(), "location", bare.locationId, "messages.places_away_enabled", true])))
      .toBe("needs_connection");
    expect(await errorOf(call(bare.adminId, "set_setting", [cid(), "organisation", null, "booking_links.require_code", true])))
      .toBe("needs_connection");
    expect(await errorOf(call(bare.adminId, "set_setting", [cid(), "organisation", null, "messages.channels", { token_issued: "sms" }])))
      .toBe("needs_connection");
    const r = await (await db()).query(`select count(*)::int n from public.settings where entity_id = $1 and key like 'messages.%'`, [bare.entityId]);
    expect(r.rows[0].n).toBe(0);
    // wa.me only and "off" are always allowed.
    await call(bare.adminId, "set_setting", [cid(), "organisation", null, "messages.channels", JSON.stringify(["wa_me"])]);
    await call(bare.adminId, "set_setting", [cid(), "organisation", null, "messages.channels", { token_issued: "off" }]);
  });

  it("a pending (untested) connection does not count; a passing test does", async () => {
    await call(bare.adminId, "save_messaging_connection", [cid(), "sms", "test", "y".repeat(40), "••••wxyz", null]);
    expect(await errorOf(call(bare.adminId, "set_setting", [cid(), "location", bare.locationId, "messages.places_away_enabled", true])))
      .toBe("needs_connection");
    await server("messaging_test_result", [bare.entityId, "sms", true, null]);
    await call(bare.adminId, "set_setting", [cid(), "location", bare.locationId, "messages.places_away_enabled", true]);
    // A channel without its own connection is still refused.
    expect(await errorOf(call(bare.adminId, "set_setting", [cid(), "organisation", null, "messages.channels", { token_issued: "whatsapp" }])))
      .toBe("needs_connection");
  });

  it("keys never reach the browser", async () => {
    const e = await errorOf(as(bare.adminId, (c) => c.query(`select encrypted_keys from public.messaging_connections`)));
    expect(e).toMatch(/permission denied/);
    expect(await errorOf(as(bare.adminId, (c) => c.query(`select public.messaging_keys('wrong', $1, 'sms')`, [bare.entityId])))).toMatch(/permission denied|forbidden/);
  });
});

describe("automatic messages", () => {
  beforeAll(async () => {
    await connect(org);
    await call(org.adminId, "set_setting", [cid(), "organisation", null, "messages.channels",
      { booking_confirmation: "sms", token_issued: "sms", places_away: "sms", ready_for_pickup: "sms", link_code: "sms" }]);
    await call(org.adminId, "set_setting", [cid(), "location", org.locationId, "messages.places_away_enabled", true]);
  });

  it("a visitor 3 places away receives exactly one message", async () => {
    const tokens: { visit_id: string }[] = [];
    for (let i = 0; i < 6; i++) {
      tokens.push(await call(desk, "walk_in", [cid(), { phone: phone(), name: `Visitor ${i}`, shift_id: shiftToday, source_counter_id: deskCounter, consent_agreed: true, override_reason: "Test" }]));
    }
    // Each call moves the line up one place; call five times.
    for (let i = 0; i < 5; i++) await call(manager, "call_next", [cid(), c1]);
    const c = await db();
    const rows = await c.query(`select visit_id, payload from public.outbox where kind = 'places_away' and entity_id = $1`, [org.entityId]);
    const byVisit = new Map<string, number>();
    for (const r of rows.rows) byVisit.set(r.visit_id, (byVisit.get(r.visit_id) ?? 0) + 1);
    // Visitors 3, 4 and 5 (0-based) were each third in line after a call; nobody got two.
    expect([...byVisit.values()].every((n) => n === 1)).toBe(true);
    expect(byVisit.get(tokens[3]!.visit_id)).toBe(1);
    expect(byVisit.has(tokens[0]!.visit_id)).toBe(false);
    expect(rows.rows.every((r) => r.payload.position === 3)).toBe(true);
    // A recall of the same visitor does not send it again.
    await call(manager, "recall", [cid(), c1]).catch(() => null);
    const again = await c.query(`select count(*)::int n from public.outbox where kind = 'places_away' and visit_id = $1`, [tokens[3]!.visit_id]);
    expect(again.rows[0].n).toBe(1);
    // Token messages went out once per visit, with consent.
    const tk = await c.query(`select count(*)::int n from public.outbox where kind = 'token_issued' and visit_id = any($1)`, [tokens.map((t) => t.visit_id)]);
    expect(tk.rows[0].n).toBe(6);
    // Drain the queue for the next tests.
    for (let i = 0; i < 10; i++) {
      const w = await c.query(`select count(*)::int n from public.queue_entries where queue_id = $1 and closed_at is null and state in ('waiting','moved_back')`, [queueToday]);
      if (!w.rows[0].n) break;
      await call(manager, "call_next", [cid(), c1]);
    }
  });

  it("a token message goes out for an offline check-in of the last minutes, not for one of an hour ago", async () => {
    const device = randomUUID();
    const kept = await call<{ business_date: string; numbers: number[] }>(desk, "reserve_tokens", [org.locationId, device]);
    const send = async (i: number, minutes: number) => {
      const r = await call<{ visit_id: string }>(desk, "offline_check_in", [cid(), org.locationId, { device_key: device, business_date: kept.business_date, token_number: kept.numbers[i],
        occurred_at: new Date(Date.now() - minutes * 60_000).toISOString(), shift_id: shiftToday, phone: phone(), name: "Offline", consent_agreed: true, source_counter_id: deskCounter }]);
      return (await (await db()).query(`select count(*)::int n from public.outbox where kind = 'token_issued' and visit_id = $1`, [r.visit_id])).rows[0].n;
    };
    expect([await send(0, 3), await send(1, 60)]).toEqual([1, 0]);
  });

  it("no consent, no automatic message", async () => {
    const t = await call<{ visit_id: string }>(desk, "walk_in", [cid(), { phone: phone(), name: "No consent", shift_id: shiftToday, source_counter_id: deskCounter, override_reason: "Test" }]);
    const r = await (await db()).query(`select count(*)::int n from public.outbox where visit_id = $1`, [t.visit_id]);
    expect(r.rows[0].n).toBe(0);
  });

  it("a consent nobody ticked sends nothing: the word of an older page, and a row it wrote before", async () => {
    const to = phone();
    const walkIn = (extra: Record<string, unknown>) => call<{ visit_id: string }>(desk, "walk_in",
      [cid(), { phone: to, name: "Older page", shift_id: shiftToday, source_counter_id: deskCounter, override_reason: "Test", ...extra }]);
    const c = await db();
    const sent = async (visit: string) => (await c.query(`select count(*)::int n from public.outbox where visit_id = $1`, [visit])).rows[0].n;
    expect(await sent((await walkIn({ consent: true })).visit_id)).toBe(0);
    await c.query(`insert into public.consents (entity_id, contact_id, given, source) select entity_id, id, true, 'desk' from public.contacts where phone_e164 = $1`, [to]);
    expect(await sent((await walkIn({})).visit_id)).toBe(0);
    expect(await sent((await walkIn({ consent_agreed: true })).visit_id)).toBe(1);
  });

  it("the sender takes due rows with the number and values, retries, and never puts names in the log", async () => {
    const taken = await server<{ id: string; to: string; kind: string; values: Record<string, unknown> }[]>("outbox_take", [100]);
    expect(taken.length).toBeGreaterThan(0);
    expect(taken.every((t) => /^\+\d+$/.test(t.to))).toBe(true);
    const first = taken[0]!;
    await server("outbox_done", [first.id, false, null, "timeout"]);
    const c = await db();
    const r = await c.query(`select status, attempts, send_after > now() later from public.outbox where id = $1`, [first.id]);
    expect(r.rows[0]).toMatchObject({ status: "pending", attempts: 1, later: true });
    for (const t of taken.slice(1)) await server("outbox_done", [t.id, true, "pm-1", null]);
    const log = await call<Record<string, unknown>[]>(org.adminId, "outbox_log", [50]);
    const text = JSON.stringify(log);
    expect(text).not.toMatch(/Visitor|\+9198/);
  });

  it("a message that is no longer true is dropped, and the log says why: a cancelled booking, a visitor already called", async () => {
    const c = await db();
    const booked = await call<{ booking_id: string }>(desk, "book", [cid(), { phone: phone(), name: "Cancels", shift_id: shiftTomorrow, consent_agreed: true }]);
    const walked = await call<{ visit_id: string }>(desk, "walk_in", [cid(), { phone: phone(), name: "Called", shift_id: shiftToday, source_counter_id: deskCounter, consent_agreed: true, override_reason: "Test" }]);
    await c.query(`insert into public.outbox (entity_id, location_id, kind, channel, contact_id, visit_id, payload)
      select v.entity_id, v.location_id, 'places_away', 'sms', p.contact_id, v.id, jsonb_build_object('position', 3, 'queue_entry_id', (select e.id from public.queue_entries e where e.visit_id = v.id))
      from public.visits v join public.persons p on p.id = v.person_id where v.id = $1`, [walked.visit_id]);
    for (let i = 0; i < 10; i++) {
      if (!(await c.query(`select 1 from public.queue_entries where visit_id = $1 and state = 'waiting'`, [walked.visit_id])).rowCount) break;
      await call(manager, "call_next", [cid(), c1]);
    }
    await call(desk, "cancel_booking", [cid(), booked.booking_id, "Visitor called"]);
    await c.query(`update public.outbox set send_after = now() where booking_id = $1`, [booked.booking_id]);
    await server("outbox_take", [100]);
    const said = async (where: string, id: string) => (await c.query(`select status, error from public.outbox where ${where} = $1 and kind in ('booking_confirmation', 'places_away')`, [id])).rows;
    expect(await said("booking_id", booked.booking_id)).toEqual([{ status: "dropped", error: "no_longer_true" }]);
    expect(await said("visit_id", walked.visit_id)).toEqual([{ status: "dropped", error: "no_longer_true" }]);
  });

  it("a token message is not sent any more once the visit has ended", async () => {
    const c = await db();
    const walked = await call<{ visit_id: string }>(desk, "walk_in", [cid(), { phone: phone(), name: "Gone", shift_id: shiftToday, source_counter_id: deskCounter, consent_agreed: true, override_reason: "Test" }]);
    await c.query(`update public.visits set status = 'closed' where id = $1`, [walked.visit_id]);
    await server("outbox_take", [100]);
    expect((await c.query(`select status, error from public.outbox where visit_id = $1 and kind = 'token_issued'`, [walked.visit_id])).rows).toEqual([{ status: "dropped", error: "no_longer_true" }]);
  });

  it("booking confirmations wait out quiet hours", async () => {
    const c = await db();
    // Move the location into a zone where it is 23:00 now.
    const h = new Date().getUTCHours();
    const offset = ((23 - h + 36) % 24) - 12;
    const zone = offset === 0 ? "Etc/GMT" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
    await c.query(`begin`);
    await c.query(`update public.locations set time_zone = $2 where id = $1`, [org.locationId, zone]);
    const r = await c.query(`select private.quiet_until($1) > now() q`, [org.locationId]);
    await c.query(`rollback`);
    expect(r.rows[0].q).toBe(true);
  });
});

describe("booking links", () => {
  const ip = () => `10.0.0.${phoneN++ % 250}`;
  const confirm = (p: Record<string, unknown>, at = ip()) =>
    server<Record<string, unknown>>("link_confirm", [slug, linkCode, { client_event_id: cid(), shift_id: shiftTomorrow, bracket_start: tomorrowStart, ...p }, at]);

  it("the page opens for an active link and reads closed otherwise", async () => {
    const meta = await server<{ ok: boolean; dates: string[]; require_code: boolean }>("link_meta", [slug, linkCode, ip()]);
    expect(meta.ok).toBe(true);
    expect(meta.dates.length).toBeGreaterThan(0);
    expect((await server<{ ok: boolean; reason: string }>("link_meta", [slug, "nope1", ip()])).reason).toBe("closed");
    expect(await errorOf(as(null, (c) => c.query(`select public.link_meta('wrong', $1, $2, '1.1.1.1')`, [slug, linkCode]), { role: "anon" })))
      .toBe("forbidden");
  });

  it("600 page loads a minute for one address, then rate limited (D-0381)", async () => {
    const addr = "192.0.2.77";
    // All in one statement, so they fall in the same minute even when the clock turns.
    const { rows } = await as(null, (c) => c.query<{ said: string }>(
      `select coalesce(public.link_meta($1, $2, $3, $4) ->> 'reason', 'ok') as said from generate_series(1, 601)`, [SERVER_SECRET, slug, linkCode, addr]), { role: "anon", commit: true });
    expect(rows.map((r) => r.said)).toEqual([...Array(600).fill("ok"), "rate_limited"]);
  });

  it("a booking from the page waits its turn before it holds the mobile, so it never stands in the way of an arrival (D-0304)", async () => {
    const m = phone();
    const { rows } = await (await db()).query(`insert into public.contacts (entity_id, phone_e164) values ($1, $2) returning id`, [org.entityId, m]);
    const arrival = new Client({ connectionString: process.env.QD_TEST_DATABASE_URL });
    await arrival.connect();
    try {
      await arrival.query("begin");
      await arrival.query(`select private.lock_branch($1)`, [org.locationId]);
      const booking = confirm({ phone: m, name: "Arjun" });
      expect(await Promise.race([booking, new Promise((done) => setTimeout(() => done("still waits"), 300))])).toBe("still waits");
      await arrival.query(`select 1 from public.contacts where id = $1 for update nowait`, [rows[0].id]);
      await arrival.query("commit");
      expect((await booking).ok).toBe(true);
    } finally { await arrival.end(); }
  });

  it("a third link booking for the same mobile the same day is refused", async () => {
    const m = phone();
    const a = await confirm({ phone: m, name: "Arjun", consent: true });
    expect(a.ok).toBe(true);
    expect(String(a.reference)).toMatch(/\d/);
    await confirm({ phone: m, name: "Leena" });
    expect(await errorOf(confirm({ phone: m, name: "Third" }))).toBe("link_daily_limit");
    const r = await (await db()).query(
      `select b.source_kind, b.booking_link_id is not null linked from public.bookings b join public.persons p on p.id = b.person_id
       join public.contacts c on c.id = p.contact_id where c.phone_e164 = $1`, [m]);
    expect(r.rows).toHaveLength(2);
    expect(r.rows.every((x) => x.source_kind === "link" && x.linked)).toBe(true);
  });

  it("600 confirmations an hour for one address: a ceiling against a flood, far above a shared mobile network (D-0381)", async () => {
    const addr = "192.0.2.88";
    const hour = (n: number) => db().then((c) => c.query(
      `insert into private.rate_limits (bucket, window_start, hits) values ($1, to_timestamp(floor(extract(epoch from now()) / 3600) * 3600), $2)
       on conflict (bucket, window_start) do update set hits = excluded.hits`, [`link_confirm:${addr}`, n]));
    await hour(599);
    expect(await errorOf(confirm({ phone: phone(), name: "Rate 600" }, addr))).toBe("no error");
    expect(await errorOf(confirm({ phone: phone(), name: "Rate 601" }, addr))).toBe("rate_limited");
  });

  it("without a code, typing a registered mobile shows no names", async () => {
    const m = phone();
    await confirm({ phone: m, name: "Registered Name" });
    const outputs = [
      await server("link_meta", [slug, linkCode, ip()]),
      await server("link_day", [slug, linkCode, tomorrowStart.slice(0, 10), ip()]),
      await server("link_request_code", [slug, linkCode, m, ip()]),
      await server("link_verify_code", [slug, linkCode, m, "000000", ip()]),
    ];
    expect(JSON.stringify(outputs)).not.toContain("Registered Name");
    // Picking an existing person needs a verified code.
    const pid = (await (await db()).query(`select p.id from public.persons p join public.contacts c on c.id = p.contact_id where c.phone_e164 = $1`, [m])).rows[0].id;
    expect(await errorOf(confirm({ phone: m, person_id: pid }))).toBe("code_required");
  });

  it("with the code on, a verified code shows the names and lets Confirm through once", async () => {
    await call(org.adminId, "set_setting", [cid(), "organisation", null, "booking_links.require_code", true]);
    try {
      const m = phone();
      expect(await errorOf(confirm({ phone: m, name: "Coded Name" }))).toBe("code_required");
      const sent = await server<{ ok: boolean; outbox_id: string }>("link_request_code", [slug, linkCode, m, ip()]);
      expect(sent.ok).toBe(true);
      const c = await db();
      const code = (await c.query(`select payload ->> 'code' code from public.outbox where id = $1`, [sent.outbox_id])).rows[0].code as string;
      expect((await server<{ reason: string }>("link_verify_code", [slug, linkCode, m, code === "000000" ? "111111" : "000000", ip()])).reason).toBe("wrong");
      const v = await server<{ ok: boolean; token: string; persons: unknown[] }>("link_verify_code", [slug, linkCode, m, code, ip()]);
      expect(v.ok).toBe(true);
      expect(v.persons).toEqual([]);
      const b = await confirm({ phone: m, name: "Coded Name", token: v.token });
      expect(b.ok).toBe(true);
      // The token is single use.
      expect(await errorOf(confirm({ phone: m, name: "Coded Name", token: v.token }))).toBe("code_required");
      // The code leaves the outbox once sent.
      await c.query(`update public.outbox set status = 'sending', attempts = 1 where id = $1`, [sent.outbox_id]);
      await server("outbox_done", [sent.outbox_id, true, "pm-2", null]);
      const after = await c.query(`select payload from public.outbox where id = $1`, [sent.outbox_id]);
      expect(after.rows[0].payload.code).toBeUndefined();
      expect(after.rows[0].payload.phone).toBeUndefined();
    } finally {
      await call(org.adminId, "set_setting", [cid(), "organisation", null, "booking_links.require_code", false]);
    }
  });

  it("10 refused confirmations in an hour close the link for that number at that address, 600 for that address, and a refusal leaves nothing behind (D-0289, D-0381)", async () => {
    await call(org.adminId, "set_setting", [cid(), "organisation", null, "booking_links.require_code", true]);
    try {
      const addr = "192.0.2.99";
      const m = phone();
      const said = new Set<string>();
      for (let i = 0; i < 10; i++) said.add(await errorOf(confirm({ phone: m, name: "Guess", token: `guess-${i}` }, addr)));
      expect([...said]).toEqual(["code_required"]);
      expect(await errorOf(confirm({ phone: m, name: "Guess", token: "guess-11" }, addr))).toBe("rate_limited");
      expect(await errorOf(confirm({ phone: phone(), name: "Guess", token: "guess-12" }, addr))).toBe("code_required");
      const c = await db();
      expect((await c.query(`select hits from private.rate_limits where bucket = $1`, [`link_refused:${addr}`])).rows).toEqual([{ hits: 11 }]);
      await c.query(`update private.rate_limits set hits = 600 where bucket = $1`, [`link_refused:${addr}`]);
      expect(await errorOf(confirm({ phone: phone(), name: "Guess", token: "guess-13" }, addr))).toBe("rate_limited");
      expect((await c.query(`select count(*)::int n from public.contacts where phone_e164 = $1`, [m])).rows[0].n).toBe(0);
    } finally {
      await call(org.adminId, "set_setting", [cid(), "organisation", null, "booking_links.require_code", false]);
    }
  });

  it("three wrong codes lock the code", async () => {
    await call(org.adminId, "set_setting", [cid(), "organisation", null, "booking_links.require_code", true]);
    try {
      const m = phone();
      await server("link_request_code", [slug, linkCode, m, ip()]);
      const reasons: string[] = [];
      for (let i = 0; i < 4; i++) reasons.push((await server<{ reason: string }>("link_verify_code", [slug, linkCode, m, "12345a", ip()])).reason);
      expect(reasons).toEqual(["wrong", "wrong", "too_many", "too_many"]);
    } finally {
      await call(org.adminId, "set_setting", [cid(), "organisation", null, "booking_links.require_code", false]);
    }
  });

  it("an inactive link refuses bookings", async () => {
    const id = (await (await db()).query(`select id from public.booking_links where code = $1`, [linkCode])).rows[0].id;
    await call(org.adminId, "save_booking_link", [cid(), org.locationId, id, { label: "Website", active: false }]);
    try {
      expect(await errorOf(confirm({ phone: phone(), name: "Closed" }))).toBe("link_closed");
    } finally {
      await call(org.adminId, "save_booking_link", [cid(), org.locationId, id, { label: "Website", active: true }]);
    }
  });
});

describe("short codes expire and have a wrong-attempt limit (D-0196)", () => {
  it("10 wrong link codes in 15 minutes block the IP, even for the right code; other IPs are fine", async () => {
    const addr = "198.51.100.9";
    for (let i = 0; i < 10; i++) expect((await server<{ reason: string }>("link_meta", [slug, `zz${i}x9`, addr])).reason).toBe("closed");
    expect((await server<{ reason: string }>("link_meta", [slug, linkCode, addr])).reason).toBe("rate_limited");
    expect((await server<{ reason?: string }>("link_day", [slug, linkCode, new Date().toISOString().slice(0, 10), addr])).reason).toBe("closed");
    expect((await server<{ ok: boolean }>("link_meta", [slug, linkCode, "198.51.100.10"])).ok).toBe(true);
  });

  it("a wrong link code tried through the confirmation counts as well (D-0289)", async () => {
    const addr = "198.51.100.19";
    const go = (code: string) => errorOf(server("link_confirm", [slug, code, { client_event_id: cid(), phone: phone(), name: "Guess" }, addr]));
    for (let i = 0; i < 10; i++) expect(await go(`yy${i}x9`)).toBe("link_closed");
    expect((await server<{ reason: string }>("link_meta", [slug, linkCode, addr])).reason).toBe("rate_limited");
  });

  it("every link has an expiry; an expired link reads closed", async () => {
    const c = await db();
    const row = (await c.query(`select id, expires_at > now() + interval '360 days' far from public.booking_links where code = $1`, [linkCode])).rows[0];
    expect(row.far).toBe(true);
    await c.query(`update public.booking_links set expires_at = now() - interval '1 second' where id = $1`, [row.id]);
    expect((await server<{ reason: string }>("link_meta", [slug, linkCode, "198.51.100.11"])).reason).toBe("closed");
    await c.query(`update public.booking_links set expires_at = now() + interval '1 year' where id = $1`, [row.id]);
  });

  it("the expiry date is tomorrow at the earliest and two years ahead at the latest", async () => {
    const c = await db();
    const id = (await c.query(`select id from public.booking_links where code = $1`, [linkCode])).rows[0].id;
    const day = (n: number) => { const d = new Date(Date.now() + n * 86_400_000); return d.toISOString().slice(0, 10); };
    const save = (on: string) => as(org.adminId, (x) => x.query(`select public.save_booking_link($1, $2, $3, $4) r`, [cid(), org.locationId, id, { label: "Website", active: true, expires_on: on }]), { commit: true });
    expect(await errorOf(save(day(-3)))).toBe("invalid_expiry");
    expect(await errorOf(save(day(800)))).toBe("invalid_expiry");
    await save(day(100));
    const r = await c.query(`select expires_at between now() + interval '99 days' and now() + interval '102 days' ok from public.booking_links where id = $1`, [id]);
    expect(r.rows[0].ok).toBe(true);
  });
});

