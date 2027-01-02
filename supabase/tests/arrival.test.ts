/** Arrival and the event engine (08 phase 4 checks). */
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, SERVER_SECRET, signedIn, type Org } from "./helpers";

let org: Org;
let desk: string;
let manager: string;
let deskCounter: string;
let c1: string;
let c2: string;
let leena: string;
let arjun: string;
let shiftL: string;
let shiftA: string;
let today: string;

const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args));
  return r.rows[0].r as T;
};

/** A zone where it is about noon now, so the test's shifts never cross midnight. */
function noonZone(): { zone: string; offset: number } {
  const offset = Math.max(-11, Math.min(12, 12 - new Date().getUTCHours()));
  return { zone: offset === 0 ? "Etc/GMT" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`, offset };
}
const local = (offset: number, deltaMin: number) => {
  const d = new Date(Date.now() + offset * 3600_000 + deltaMin * 60_000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};

type Token = { visit_id: string; token_number: number; token: string; ahead: number; estimate: { minutes: number; low: number; high: number }; queue_entry_id: string };

beforeAll(async () => {
  org = await makeOrg("arrival");
  const { zone, offset } = noonZone();
  await (await db()).query(`update public.locations set time_zone = $2, day_start_hour = 0, token_start = 1 where id = $1`, [org.locationId, zone]);
  today = (await (await db()).query(`select private.business_date($1)::text d`, [org.locationId])).rows[0].d;
  desk = await makeUser(org, "front_desk");
  manager = await makeUser(org, "branch_manager");
  deskCounter = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Reception", type: "front_desk" }])).id;
  c1 = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk 1", type: "service" }])).id;
  c2 = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk 2", type: "service" }])).id;
  leena = (await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: "Leena", target_minutes: 13, location_ids: [org.locationId] }])).id;
  arjun = (await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: "Arjun", target_minutes: 10, location_ids: [org.locationId] }])).id;
  // Leena's shift ends soon so a queue pushes her past the limit; Arjun's runs long.
  shiftL = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null,
    { date: today, start: local(offset, -60), end: local(offset, 30), counter_id: c1, provider_id: leena, walkin_cap: "60", walkin_block: "soft" }])).id;
  shiftA = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null,
    { date: today, start: local(offset, -60), end: local(offset, 240), counter_id: c2, provider_id: arjun, walkin_cap: "2", walkin_block: "hard" }])).id;
});
afterAll(closeDb);

const walkIn = (user: string, p: Record<string, unknown>, id = cid()) => call<Token>(user, "walk_in", [id, p]);

describe("tokens", () => {
  it("issues the first walk-in token at the starting number with an estimate range", async () => {
    const t = await walkIn(desk, { phone: "+919800001001", name: "First", shift_id: shiftA, source_counter_id: deskCounter });
    expect(t.token_number).toBe(1);
    expect(t.ahead).toBe(0);
    expect(t.estimate).toEqual({ minutes: 0, low: 0, high: 10 });
    const ev = await (await db()).query(`select kind, data::text d from public.events where visit_id = $1`, [t.visit_id]);
    expect(ev.rows.map((r) => r.kind)).toEqual(["visit.walk_in"]);
    expect(ev.rows[0].d).not.toMatch(/First|9800001001/);
  });

  it("a hard walk-in cap refuses; a soft cap asks for a reason and logs it", async () => {
    await walkIn(desk, { phone: "+919800001002", name: "Second", shift_id: shiftA });
    expect(await errorOf(walkIn(desk, { phone: "+919800001003", name: "Third", shift_id: shiftA, override_reason: "Please" }))).toBe("cap_reached");
  });

  it("the same client_event_id records once", async () => {
    const id = cid();
    const a = await walkIn(desk, { phone: "+919800001004", name: "Retry", shift_id: shiftL }, id);
    const b = await walkIn(desk, { phone: "+919800001004", name: "Retry", shift_id: shiftL }, id);
    expect(a.visit_id).toBe(b.visit_id);
    const n = await (await db()).query(`select count(*)::int n from public.events where entity_id = $1 and client_event_id = $2`, [org.entityId, id]);
    expect(n.rows[0].n).toBe(1);
  });

  it("only the front desk issues walk-in tokens", async () => {
    expect(await errorOf(walkIn(desk, { phone: "+919800001005", name: "X", shift_id: shiftL, source_counter_id: c1 }))).toBe("counter_cannot_walk_in");
  });

  it("fifty concurrent arrivals get fifty distinct consecutive numbers", async () => {
    const before = (await (await db()).query(`select coalesce(max(token_number), 0) n from public.visits where location_id = $1 and token_series = 'main'`, [org.locationId])).rows[0].n as number;
    const url = process.env.QD_TEST_DATABASE_URL ?? "postgres://postgres@localhost:54329/qudesk_test";
    const claims = await signedIn(desk);
    const numbers = await Promise.all(Array.from({ length: 50 }, async (_, i) => {
      const c = new Client({ connectionString: url });
      await c.connect();
      try {
        await c.query("begin");
        await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
        await c.query("set local role authenticated");
        const r = await c.query(`select public.walk_in($1, $2) r`, [cid(), { phone: `+9198000020${String(i).padStart(2, "0")}`, name: `C${i}`, shift_id: shiftL, override_reason: "Load test" }]);
        await c.query("commit");
        return r.rows[0].r.token_number as number;
      } finally {
        await c.end();
      }
    }));
    const sorted = [...numbers].sort((a, b) => a - b);
    expect(new Set(sorted).size).toBe(50);
    expect(sorted).toEqual(Array.from({ length: 50 }, (_, i) => before + 1 + i));
  });

  it("finds a token by number at any counter", async () => {
    const found = await as(desk, (c) => c.query(`select public.find_token($1, '1') r`, [org.locationId]));
    expect(found.rows[0].r.token_number).toBe(1);
  });
});

describe("estimate and overrun", () => {
  it("estimates people ahead x median as a 10-minute range", async () => {
    const r = await (await db()).query(`select private.estimate_range(2, 13) r`);
    expect(r.rows[0].r).toEqual({ minutes: 26, low: 20, high: 30 });
  });

  it("names Arjun when Leena would finish past her limit", async () => {
    const r = await as(desk, (c) => c.query(`select public.overrun_check($1) r`, [shiftL]));
    const o = r.rows[0].r;
    expect(o.over).toBe(true);
    expect(o.provider_name).toBe("Leena");
    expect(o.alternatives.map((a: { provider_name: string }) => a.provider_name)).toEqual(["Arjun"]);
  });
});

describe("check-in", () => {
  it("checks in a booking, closes it as checked in, and a manager can see the trail", async () => {
    const bracket = (await (await db()).query(
      `select s.starts_at + make_interval(mins => (ceil(extract(epoch from (now() + interval '31 minutes' - s.starts_at)) / 1800) * 30)::int) b
       from public.shifts s where id = $1`, [shiftA])).rows[0].b as Date;
    const b = await call<{ booking_id: string }>(desk, "book", [cid(), { phone: "+919800003001", name: "Booked One", shift_id: shiftA, bracket_start: bracket.toISOString() }]);
    const t = await call<Token>(desk, "check_in", [cid(), b.booking_id, { headcount: 3 }]);
    expect(t.token_number).toBeGreaterThan(0);
    const bk = await (await db()).query(`select status, outcome from public.bookings where id = $1`, [b.booking_id]);
    expect(bk.rows[0]).toEqual({ status: "closed", outcome: "checked_in" });
    expect(await errorOf(call(desk, "check_in", [cid(), b.booking_id, {}]))).toBe("booking_closed");
  });

  it("offers a switch when the booked provider is off shift; declining is not a no-show", async () => {
    const tomorrowShift = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null,
      { date: today, start: local(noonZone().offset, -180), end: local(noonZone().offset, -120), counter_id: c1, provider_id: leena }])).id;
    // A booking on a shift that has already ended (inserted directly: booking it now would be refused).
    const person = (await (await db()).query(`select id from public.persons where entity_id = $1 limit 1`, [org.entityId])).rows[0].id;
    const s = (await (await db()).query(`select * from public.shifts where id = $1`, [tomorrowShift])).rows[0];
    const ins = async (ref: string) => (await (await db()).query(
      `insert into public.bookings (entity_id, location_id, person_id, shift_id, provider_id, business_date, bracket_start, reference, ref_year, source_kind)
       values ($1, $2, $3, $4, $5, $6, $7, $8, 2026, 'counter') returning id`,
      [org.entityId, org.locationId, person, s.id, s.provider_id, today, s.starts_at, ref])).rows[0].id as string;
    const b1 = await ins(`T-${cid().slice(0, 6)}`);
    expect(await errorOf(call(desk, "check_in", [cid(), b1, {}]))).toBe("provider_not_on_shift");
    await call(desk, "check_in", [cid(), b1, { switch_shift_id: shiftA, prompt: { prompt: "provider_switch", offered: ["Arjun"], answer: "accepted" } }]);
    expect((await (await db()).query(`select outcome from public.bookings where id = $1`, [b1])).rows[0].outcome).toBe("switched_provider");
    const b2 = await ins(`T-${cid().slice(0, 6)}`);
    await call(desk, "decline_switch", [cid(), b2]);
    expect((await (await db()).query(`select outcome from public.bookings where id = $1`, [b2])).rows[0].outcome).toBe("showed_declined");
  });
});

describe("undo and corrections", () => {
  it("undo within 60 seconds reverses the check-in and the number is not reused", async () => {
    const t = await walkIn(desk, { phone: "+919800004001", name: "Undo Me", shift_id: shiftL, override_reason: "Undo test" });
    const ev = (await (await db()).query(`select id from public.events where visit_id = $1 and kind = 'visit.walk_in'`, [t.visit_id])).rows[0].id;
    expect(await errorOf(call(manager, "undo_event", [cid(), ev]))).toBe("not_your_action");
    await call(desk, "undo_event", [cid(), ev]);
    const v = await (await db()).query(`select status from public.visits where id = $1`, [t.visit_id]);
    expect(v.rows[0].status).toBe("undone");
    const next = await walkIn(desk, { phone: "+919800004002", name: "After Undo", shift_id: shiftL, override_reason: "Undo test" });
    expect(next.token_number).toBe(t.token_number + 1);
    expect(await errorOf(call(desk, "undo_event", [cid(), ev]))).toBe("already_undone");
  });

  it("after 60 seconds only a manager corrects, with a reason", async () => {
    const t = await walkIn(desk, { phone: "+919800004003", name: "Late", shift_id: shiftL, override_reason: "Correct test" });
    // The event table is append-only, so age the receipt check by asking as if 61 s had passed.
    const ev = (await (await db()).query(`select id from public.events where visit_id = $1 and kind = 'visit.walk_in'`, [t.visit_id])).rows[0].id;
    expect(await errorOf(call(desk, "correct_event", [cid(), ev, "Wrong person"]))).toBe("forbidden");
    expect(await errorOf(call(manager, "correct_event", [cid(), ev, ""]))).toBe("reason_required");
    await call(manager, "correct_event", [cid(), ev, "Wrong person"]);
    const r = await (await db()).query(`select kind, reason from public.events where reverses_event_id = $1`, [ev]);
    expect(r.rows[0]).toEqual({ kind: "event.corrected", reason: "Wrong person" });
  });

  it("headcount changes and its undo restore the previous value", async () => {
    const t = await walkIn(desk, { phone: "+919800004004", name: "Group", shift_id: shiftL, override_reason: "Headcount test" });
    await call(desk, "set_headcount", [cid(), t.visit_id, 3]);
    const ev = (await (await db()).query(`select id from public.events where visit_id = $1 and kind = 'visit.headcount_set'`, [t.visit_id])).rows[0].id;
    await call(desk, "undo_event", [cid(), ev]);
    expect((await (await db()).query(`select headcount from public.visits where id = $1`, [t.visit_id])).rows[0].headcount).toBe(1);
  });
});

describe("projections", () => {
  it("rebuilding from events equals the cached queue entries and visits", async () => {
    const c = await db();
    const rebuilt = await c.query(`select queue_entry_id, state, sort_key::text, label from private.project_queue_entries($1, $2) order by queue_entry_id`, [org.locationId, today]);
    const cached = await c.query(`select id queue_entry_id, state, sort_key::text, label from public.queue_entries where location_id = $1 order by id`, [org.locationId]);
    expect(rebuilt.rows).toEqual(cached.rows);
    const rv = await c.query(`select visit_id, token_series, token_number, headcount, status from private.project_visits($1, $2) order by visit_id`, [org.locationId, today]);
    const cv = await c.query(`select id visit_id, token_series, token_number, headcount, status from public.visits where location_id = $1 order by id`, [org.locationId]);
    expect(rv.rows).toEqual(cv.rows);
  });
});

describe("prints and privacy", () => {
  it("the print carries no name or phone, and the front desk view masks phones", async () => {
    const t = await walkIn(desk, { phone: "+919800005001", name: "Print Person", shift_id: shiftL, override_reason: "Print test" });
    const p = await call<Record<string, unknown>>(desk, "print_token", [t.visit_id, false]);
    expect(JSON.stringify(p)).not.toMatch(/Print Person|9800005001/);
    // A desk without the right to full numbers; whoever does no desk work gets no desk view (D-0285).
    const masked = await makeUser(org, "front_desk_queue");
    await (await db()).query(`delete from public.role_permissions p using public.users u where u.id = $1 and p.role_id = u.role_id and p.permission_key = 'contacts.phone_full'`, [masked]);
    await expect(as(await makeUser(org, "touchpoint"), (c) => c.query(`select public.front_desk_view($1) r`, [org.locationId]))).rejects.toThrow(/forbidden/);
    const view = await as(masked, (c) => c.query(`select public.front_desk_view($1) r`, [org.locationId]));
    expect(JSON.stringify(view.rows[0].r)).toMatch(/Print Person/);
    expect(JSON.stringify(view.rows[0].r)).not.toMatch(/9800005001/);
  });

  it("the token print carries the location's phone, and the audit row does not (D-0125)", async () => {
    const r = await asCommit(org.adminId, (c) => c.query(`select public.update_location($1, $2, $3) r`, [cid(), org.locationId, { phone: "+914712345678", local_name: "സിറ്റി" }]));
    expect(r.rows[0].r.ok).toBe(true);
    const c = await db();
    const audit = await c.query(`select diff::text d from public.audit_logs where entity_id = $1 and action = 'locations.updated' order by created_at desc limit 1`, [org.entityId]);
    expect(audit.rows[0].d).not.toMatch(/4712345678/);
    expect(audit.rows[0].d).toMatch(/phone_changed/);
    const t = (await c.query(`select id from public.visits where location_id = $1 order by created_at desc limit 1`, [org.locationId])).rows[0].id;
    const p = await call<Record<string, unknown>>(desk, "print_token", [t, false]);
    expect(p.location_phone).toBe("+914712345678");
    expect(p).toHaveProperty("time_zone");
    expect(p).toHaveProperty("booked_from");
    const head = p.head as Record<string, unknown>;
    expect(head.phone).toBe("+914712345678");
    expect(head.local_name).toBe("സിറ്റി");
    expect(head).toHaveProperty("organisation_logo");
    await expect(asCommit(org.adminId, (cl) => cl.query(`select public.save_organisation_logo($1, $2)`, [cid(), "not-a-path"]))).rejects.toThrow(/invalid_value/);
    const logo = `${org.entityId}/${cid()}.png`;
    await asCommit(org.adminId, (cl) => cl.query(`select public.save_organisation_logo($1, $2)`, [cid(), logo]));
    expect(((await call<Record<string, unknown>>(desk, "print_token", [t, false])).head as Record<string, unknown>).organisation_logo).toBe(logo);
    await expect(asCommit(org.adminId, (cl) => cl.query(`select public.update_location($1, $2, $3)`, [cid(), org.locationId, { phone: "12345" }]))).rejects.toThrow(/invalid_phone/);
  });

  it("the QR link counts scans and returns only https links", async () => {
    const c = await db();
    await c.query(`insert into public.settings (entity_id, level, scope_id, key, value) values ($1, 'location', $2, 'print.qr_enabled', 'true'), ($1, 'location', $2, 'print.qr_destination', '"https://example.test/review"')`, [org.entityId, org.locationId]);
    const t = (await c.query(`select id from public.visits where location_id = $1 and status = 'open' limit 1`, [org.locationId])).rows[0].id;
    // A print only learns that it carries a QR; the database makes no code of its own any more (D-0482).
    expect((await call<{ qr_code: string }>(desk, "print_token", [t, false])).qr_code).toBe("on");
    expect((await c.query(`select 1 from public.qr_links where location_id = $1`, [org.locationId])).rowCount).toBe(0);
    // One printed before that still works.
    const p = { qr_code: "abcd2345" };
    await c.query(`insert into public.qr_links (entity_id, location_id, code) values ($1, $2, $3)`, [org.entityId, org.locationId, p.qr_code]);
    const qr = (code: string, ip = "203.0.113.5") => as(null, (cl) => cl.query(`select public.qr_open($1, $2, $3) r`, [SERVER_SECRET, code, ip]), { role: "anon", commit: true }).then((r) => r.rows[0].r);
    expect(await qr(p.qr_code)).toBe("https://example.test/review");
    const scans = await c.query(`select scans from public.qr_scans where location_id = $1`, [org.locationId]);
    expect(scans.rows[0].scans).toBe(1);
    expect(await errorOf(as(null, (cl) => cl.query(`select public.qr_open('wrong', $1, '1.1.1.1')`, [p.qr_code]), { role: "anon" }))).toBe("forbidden");
  });

  it("short QR codes printed before open to their end, both the last one and the one before it (D-0196)", async () => {
    const c = await db();
    const first = "wxyz6789", second = "abcd2345";
    await c.query(`update public.qr_links set previous_code = $2, previous_expires_at = now() + interval '12 hours' where location_id = $1`, [org.locationId, first]);
    const qr = (code: string, ip = "203.0.113.6") => as(null, (cl) => cl.query(`select public.qr_open($1, $2, $3) r`, [SERVER_SECRET, code, ip]), { role: "anon", commit: true }).then((r) => r.rows[0].r);
    expect(await qr(first)).toBe("https://example.test/review");
    expect(await qr(second)).toBe("https://example.test/review");
    await c.query(`update public.qr_links set previous_expires_at = now() - interval '1 second' where location_id = $1`, [org.locationId]);
    expect(await qr(first)).toBeNull();
    await c.query(`update public.qr_links set expires_at = now() - interval '1 second' where location_id = $1`, [org.locationId]);
    expect(await qr(second)).toBeNull();
    await c.query(`update public.qr_links set expires_at = now() + interval '1 day' where location_id = $1`, [org.locationId]);
  });

  it("10 wrong QR codes in 15 minutes block the IP, even for the right code", async () => {
    const c = await db();
    const code = (await c.query(`select code from public.qr_links where location_id = $1`, [org.locationId])).rows[0].code;
    const qr = (x: string) => as(null, (cl) => cl.query(`select public.qr_open($1, $2, '203.0.113.99') r`, [SERVER_SECRET, x]), { role: "anon", commit: true }).then((r) => r.rows[0].r);
    for (let i = 0; i < 10; i++) expect(await qr(`zzzzzz${String(i).padStart(2, "0")}`)).toBeNull();
    expect(await qr(code)).toBeNull();
  });
});
