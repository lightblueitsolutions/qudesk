/** Booking by shift (D-0380) and the limits of the public link (D-0381): plan M8. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { as, cid, closeDb, errorOf, longCode, SERVER_SECRET, signedIn } from "./helpers";
import { call, one, openBranch, rows, type OpenBranch } from "./open-branch";

let b: OpenBranch;
let slug: string;
let link: string;
let tomorrow: string;
let phoneN = 1;
const phone = () => `+9198240${String(phoneN++).padStart(5, "0")}`;
const ip = () => `10.8.${phoneN % 250}.${phoneN++ % 250}`;

const server = async <T = Record<string, unknown>>(fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 2}`).join(", ");
  const r = await as(null, (c) => c.query(`select public.${fn}($1${args.length ? ", " : ""}${ph}) r`, [SERVER_SECRET, ...args]), { role: "anon", commit: true });
  return r.rows[0].r as T;
};
/** Two calls on connections of their own: the second starts while the first has answered but not yet finished. */
type Call = { user?: string; fn: string; args: unknown[] };
async function overlapping(first: Call, second: Call): Promise<[string, string, Record<string, unknown>[]]> {
  const got: Record<string, unknown>[] = [];
  const start = async (x: Call) => {
    const c = new Client({ connectionString: process.env.QD_TEST_DATABASE_URL });
    await c.connect();
    await c.query("begin");
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(x.user ? await signedIn(x.user) : { role: "anon" })]);
    await c.query(`set local role ${x.user ? "authenticated" : "anon"}`);
    const args = x.user ? x.args : [SERVER_SECRET, ...x.args];
    const asked = c.query(`select public.${x.fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) r`, args);
    const said = errorOf(asked.then((r) => { got.push(r.rows[0].r); return r; }));
    return { said, end: async () => { await c.query((await said) === "no error" ? "commit" : "rollback"); await c.end(); } };
  };
  const a = await start(first);
  await a.said;
  const z = await start(second);
  expect(await Promise.race([z.said, new Promise((done) => setTimeout(() => done("waits"), 150))])).toBe("waits");
  await a.end();
  const said = await z.said;
  await z.end();
  return [await a.said, said, got];
}
const linkCall = (shift: string, p: Record<string, unknown>, code = link): Call =>
  ({ fn: "link_confirm", args: [slug, code, { client_event_id: cid(), shift_id: shift, name: "Arjun", ...p }, ip()] });
const confirm = (shift: string, p: Record<string, unknown>, at = ip(), code = link) =>
  server<Record<string, unknown>>("link_confirm", [slug, code, { client_event_id: cid(), shift_id: shift, name: "Arjun", ...p }, at]);
const desk = (shift: string, p: Record<string, unknown> = {}) =>
  call<Record<string, string>>(b.desk, "book", [cid(), { shift_id: shift, phone: phone(), name: "Leena", source_counter_id: b.front, ...p }]);
let hour = 0;
/** A shift tomorrow, at a time of its own, so that the two providers never overlap. */
const later = (over: Record<string, unknown> = {}) => {
  const start = String(6 + (hour++ % 16)).padStart(2, "0");
  return b.make("save_shift", [b.org.locationId, null, { date: over.date ?? tomorrow, start: `${start}:00`, end: `${start}:45`, counter_id: b.c1, provider_id: b.leena, ...over }]);
};

beforeAll(async () => {
  b = await openBranch("byshift");
  tomorrow = (await one<{ d: string }>(`select (private.business_date($1) + 1)::text d`, [b.org.locationId])).d;
  slug = (await one<{ slug: string }>(`select slug from public.entities where id = $1`, [b.org.entityId])).slug;
  const made = longCode();
  await call(b.org.adminId, "save_booking_link", [cid(), b.org.locationId, null, { label: "Website", active: true, code_hash: made.hash }]);
  link = made.code;
});
afterAll(closeDb);

describe("a booking names a shift, not a time", () => {
  it("the desk and the public link both book without a time, and get the hours of the shift back", async () => {
    const shift = await later();
    for (const r of [await desk(shift), await confirm(shift, { phone: phone() })]) {
      const s = await one<{ starts_at: Date; ends_at: Date; bracket_start: Date }>(
        `select s.starts_at, s.ends_at, b.bracket_start from public.bookings b join public.shifts s on s.id = b.shift_id where b.reference = $1 and b.entity_id = $2`, [r.reference, b.org.entityId]);
      expect(new Date(String(r.starts_at))).toEqual(s.starts_at);
      expect(new Date(String(r.ends_at))).toEqual(s.ends_at);
      expect(s.bracket_start).toEqual(s.starts_at);
    }
  });

  it("a shift that has begun is booked until the gap before its end; after that it is too late, for the desk and the link", async () => {
    const open = await b.shift(b.c1, b.leena, -100, 45);
    const closing = await b.shift(b.c2, b.arjun, -100, 25);
    const r = await desk(open);
    const { ahead, step } = await one<{ ahead: number; step: number }>(
      `select extract(epoch from b.bracket_start - now())::int ahead, (extract(epoch from b.bracket_start - s.starts_at)::int % 1800) step
       from public.bookings b join public.shifts s on s.id = b.shift_id where b.id = $1`, [r.booking_id]);
    expect(step).toBe(0);
    expect(ahead).toBeGreaterThan(-60);
    expect(await errorOf(desk(closing))).toBe("same_day_too_soon");
    expect(await errorOf(confirm(closing, { phone: phone() }))).toBe("same_day_too_soon");
    const day = await as(b.desk, (c) => c.query(`select public.booking_day($1, $2) r`, [b.org.locationId, b.today]));
    const seen = Object.fromEntries((day.rows[0].r as { shift_id: string; too_late: boolean }[]).map((s) => [s.shift_id, s.too_late]));
    expect(seen).toMatchObject({ [open]: false, [closing]: true });
    const shown = await server<{ shifts: { shift_id: string; too_late: boolean }[] }>("link_day", [slug, link, b.today, ip()]);
    expect(Object.fromEntries(shown.shifts.map((s) => [s.shift_id, s.too_late]))).toMatchObject({ [open]: false, [closing]: true });
  });

  it("a booking is moved to another shift without a time", async () => {
    const from = await later();
    const to = await later();
    const r = await desk(from);
    const moved = await call<{ booking_id: string }>(b.desk, "move_booking", [cid(), r.booking_id, { shift_id: to }]);
    expect((await one<{ shift_id: string }>(`select shift_id from public.bookings where id = $1`, [moved.booking_id])).shift_id).toBe(to);
  });

  it("every list that shows a booking gives the hours of its shift", async () => {
    const shift = await b.shift(b.c1, b.leena, 60, 240);
    const r = await desk(shift);
    const s = await one<{ starts_at: Date; ends_at: Date }>(`select starts_at, ends_at from public.shifts where id = $1`, [shift]);
    const read = async (sql: string, args: unknown[]) => (await as(b.manager, (c) => c.query(sql, args))).rows[0].r;
    const lists = [
      (await read(`select public.bookings_for_day($1, $2) r`, [b.org.locationId, b.today])).bookings,
      (await read(`select public.front_desk_view($1, null) r`, [b.org.locationId])).booked,
      (await read(`select public.front_desk_lists($1) r`, [b.org.locationId])).all_bookings,
      await read(`select public.search_bookings($1, $2) r`, [b.org.locationId, r.reference]),
    ] as { reference: string; starts_at: string; ends_at: string }[][];
    for (const list of lists) {
      const row = list.find((x) => x.reference === r.reference)!;
      expect([new Date(row.starts_at), new Date(row.ends_at)]).toEqual([s.starts_at, s.ends_at]);
    }
  });
});

describe("one limit for the desk and the link", () => {
  it("both book the same shift, and the limit counts both", async () => {
    const shift = await later({ prebook_cap: "2", prebook_block: "hard" });
    await desk(shift);
    expect((await confirm(shift, { phone: phone() })).ok).toBe(true);
    expect(await errorOf(desk(shift))).toBe("cap_reached");
    expect(await errorOf(confirm(shift, { phone: phone() }))).toBe("cap_reached");
  });

  it("the last place goes to one of them when both press at the same moment", async () => {
    const shift = await later({ prebook_cap: "1", prebook_block: "hard" });
    const book: Call = { user: b.desk, fn: "book", args: [cid(), { shift_id: shift, phone: phone(), name: "Leena" }] };
    const [first, second] = await overlapping(book, linkCall(shift, { phone: phone() }));
    expect([first, second]).toEqual(["no error", "cap_reached"]);
    expect((await one<{ n: number }>(`select private.shift_booked_count($1) n`, [shift])).n).toBe(1);
  });
});

describe("the limits of the public link follow the mobile number", () => {
  it("200 visitors behind one mobile network address each book once, and none is refused for sharing it", async () => {
    const shift = await later();
    const shared = "203.0.113.7";
    const said: string[] = [];
    // Twenty at a time, each on a connection of its own, so that they really meet.
    const visitors = Array.from({ length: 200 }, () => phone());
    await Promise.all(Array.from({ length: 20 }, async () => {
      const c = new Client({ connectionString: process.env.QD_TEST_DATABASE_URL });
      await c.connect();
      await c.query("set role anon");
      const ask = async (fn: string, args: unknown[]) =>
        (await c.query(`select public.${fn}($1, ${args.map((_, i) => `$${i + 2}`).join(", ")}) r`, [SERVER_SECRET, ...args])).rows[0].r as { ok?: boolean; reason?: string; refused?: string };
      try {
        for (let m = visitors.pop(); m; m = visitors.pop()) {
          const meta = await ask("link_meta", [slug, link, shared]);
          const day = await ask("link_day", [slug, link, tomorrow, shared]);
          const r = await ask("link_confirm", [slug, link, { client_event_id: cid(), shift_id: shift, name: "Arjun", phone: m }, shared]);
          said.push(meta.reason ?? day.reason ?? r.refused ?? (r.ok ? "no error" : "?"));
        }
      } finally { await c.end(); }
    }));
    expect(said).toEqual(Array(200).fill("no error"));
    expect((await one<{ n: number }>(`select private.shift_booked_count($1, 'link') n`, [shift])).n).toBe(200);
  }, 60_000);

  it("two quick requests make one booking", async () => {
    const shift = await later();
    const m = phone();
    expect((await overlapping(linkCall(shift, { phone: m }), linkCall(shift, { phone: m }))).slice(0, 2)).toEqual(["no error", "link_booked_already"]);
    // The same press sent twice answers twice with the same booking.
    const id = cid();
    const again = phone();
    const same = linkCall(shift, { phone: again, client_event_id: id });
    const [x, y] = (await overlapping(same, same))[2];
    expect(x!.reference).toBe(y!.reference);
    // A quarter of an hour later it is a new wish: the desk sees both and the daily limit still counts.
    await rows(`update public.bookings set created_at = created_at - interval '16 minutes' where reference = $1 and entity_id = $2`, [x!.reference, b.org.entityId]);
    expect(await errorOf(confirm(shift, { phone: again }))).toBe("no error");
  });

  it("two booking pages of two branches cannot pass the daily limit by asking at the same moment", async () => {
    const second = (await call<{ id: string }>(b.org.adminId, "create_location", [cid(), { name: "Second", location_code: "02", phone: "+914840000002", email: "second@example.invalid" }])).id;
    await rows(`update public.locations set time_zone = $2, day_start_hour = 0 where id = $1`, [second, b.zone]);
    const c = await call<{ id: string }>(b.org.adminId, "save_counter", [cid(), second, null, { name: "Desk 1", type: "service" }]);
    const maya = await b.make("save_provider", [null, { name: "Maya", location_ids: [second] }]);
    const there = await b.make("save_shift", [second, null, { date: tomorrow, start: "09:00", end: "13:00", counter_id: c.id, provider_id: maya }]);
    const { code, hash } = longCode();
    await call(b.org.adminId, "save_booking_link", [cid(), second, null, { label: "Second", active: true, code_hash: hash }]);
    const m = phone();
    expect((await confirm(await later(), { phone: m })).ok).toBe(true);
    expect((await overlapping(linkCall(await later(), { phone: m }), linkCall(there, { phone: m }, code))).slice(0, 2)).toEqual(["no error", "link_daily_limit"]);
  });

  it("10 refused tries in an hour close a number for the address they came from; 40 from many addresses close it for all", async () => {
    const shift = await later();
    const m = phone();
    const stranger = "10.8.251.9";
    for (let i = 0; i < 10; i++) expect(await errorOf(confirm(shift, { phone: m, name: "" }, stranger))).toBe("invalid_name");
    expect(await errorOf(confirm(shift, { phone: m }, stranger))).toBe("rate_limited");
    expect(await errorOf(confirm(shift, { phone: phone() }, stranger))).toBe("no error");
    // The person themselves, at home, is not held by what a stranger did.
    expect(await errorOf(confirm(shift, { phone: m }))).toBe("no error");
    const n = phone();
    for (let i = 0; i < 40; i++) expect(await errorOf(confirm(shift, { phone: n, name: "" }))).toBe("invalid_name");
    expect(await errorOf(confirm(shift, { phone: n }))).toBe("rate_limited");
  });

  it("a repeated Confirm of the second visit of a day says it is booked, not that the day is used up", async () => {
    const m = phone();
    expect(await errorOf(confirm(await later(), { phone: m }))).toBe("no error");
    const second = await later();
    expect(await errorOf(confirm(second, { phone: m }))).toBe("no error");
    expect(await errorOf(confirm(second, { phone: m }))).toBe("link_booked_already");
    expect(await errorOf(confirm(await later(), { phone: m }))).toBe("link_daily_limit");
  });
});

describe("one-time codes cost money", () => {
  it("one company sends at most 400 per branch in 24 hours, 8 to one number and 250 to one address; the next company still sends", async () => {
    await call(b.org.adminId, "save_messaging_connection", [cid(), "sms", "test", "x".repeat(40), "••••abcd", "QUDESK"]);
    await server("messaging_test_result", [b.org.entityId, "sms", true, null]);
    await call(b.org.adminId, "set_setting", [cid(), "organisation", null, "booking_links.require_code", true]);
    const ask = (m = phone(), at = ip()) => server<{ ok: boolean; reason?: string }>("link_request_code", [slug, link, m, at]);
    const old = async (n: number, m: string | null, ago: string) => rows(
      `insert into private.link_codes (entity_id, link_id, phone, code_hash, expires_at, created_at)
       select $1, (select id from public.booking_links where code_hash = private.long_code_hash($2)), coalesce($4, '+91980000' || lpad(g::text, 4, '0')), 'x', now(), now() - $5::interval from generate_series(1, $3::int) g`, [b.org.entityId, link, n, m, ago]);
    const m = phone();
    await old(8, m, "3 hours");
    expect(await ask(m)).toMatchObject({ ok: false, reason: "rate_limited" });
    const branches = (await one<{ n: number }>(`select count(*)::int n from public.locations where entity_id = $1 and deleted_at is null`, [b.org.entityId])).n;
    await old(400 * branches - 9, null, "20 hours");
    expect(await ask()).toMatchObject({ ok: true });
    expect(await ask()).toMatchObject({ ok: false, reason: "daily_limit" });
    await rows(`update private.link_codes set created_at = created_at - interval '5 hours' where entity_id = $1 and created_at < now() - interval '19 hours'`, [b.org.entityId]);
    expect(await ask()).toMatchObject({ ok: true });
    // One address that has had its share of the day; everybody else still gets a code.
    await rows(`insert into private.rate_limits (bucket, window_start, hits) values ($1, to_timestamp(floor(extract(epoch from now()) / 86400) * 86400), 250)`, [`link_codes_day:${b.org.entityId}:10.8.251.77`]);
    expect(await ask(phone(), "10.8.251.77")).toMatchObject({ ok: false, reason: "rate_limited" });
    expect(await ask()).toMatchObject({ ok: true });
  });
});
