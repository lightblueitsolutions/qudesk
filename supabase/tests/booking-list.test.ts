/** Bookings from a list (D-0387): plan M8, "100 rows with 5 faulty: the 5 are shown with reasons and nothing is saved until staff confirm". */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { as, cid, closeDb, errorOf, makeOrg, makeUser, signedIn } from "./helpers";
import { call, one, openBranch, rows, type OpenBranch } from "./open-branch";

type Row = { row: number; phone: string; name: string; date: string; provider: string; shift: string };
type Checked = { row: number; problems: string[]; shift_id: string | null };
let b: OpenBranch;
let day: string;
let n = 0;
const row = (over: Partial<Row> = {}): Row => ({ row: ++n + 1, phone: `+9198250${String(n).padStart(5, "0")}`, name: `Visitor ${n}`, date: day, provider: "Leena", shift: "", ...over });
const check = (list: Row[], user = b.desk) => call<Checked[]>(user, "check_booking_list", [b.org.locationId, JSON.stringify(list)]);
const book = (list: Row[], consent: boolean | null = true, id = cid(), user = b.desk) =>
  call<{ ok: boolean; list_id: string; booked: number; rows: Checked[] }>(user, "book_list", [id, b.org.locationId, JSON.stringify(list), consent, b.front]);
const count = async () => (await one<{ n: number }>(`select (select count(*) from public.bookings where entity_id = $1) + (select count(*) from public.contacts where entity_id = $1) + (select count(*) from public.persons where entity_id = $1) + (select count(*) from public.booking_lists where entity_id = $1) n`, [b.org.entityId])).n;
const shift = (over: Record<string, unknown> = {}) => b.make("save_shift", [b.org.locationId, null, { date: day, start: "09:00", end: "13:00", counter_id: b.c1, provider_id: b.leena, ...over }]);

beforeAll(async () => {
  b = await openBranch("fromlist");
  day = (await one<{ d: string }>(`select ($1::date + 2)::text d`, [b.today])).d;
  await shift();
  await shift({ counter_id: b.c2, provider_id: b.arjun, start: "09:00", end: "11:00" });
  await shift({ counter_id: b.c2, provider_id: b.arjun, start: "14:00", end: "16:00", prebook_cap: 2, prebook_block: "soft" });
});
afterAll(closeDb);

describe("100 rows, 5 of them faulty", () => {
  it("shows the five with their reasons, saves nothing, and books the 95 only when staff confirm", async () => {
    const list = Array.from({ length: 100 }, () => row());
    list[9]!.phone = "98250";
    list[19]!.name = "";
    list[29]!.date = "31-31-2026";
    list[39]!.provider = "Nobody";
    list[49] = { ...list[48]!, row: list[49]!.row };
    const before = await count();
    const seen = await check(list);
    expect(seen.filter((r) => r.problems.length).map((r) => [r.row, r.problems])).toEqual([
      [list[9]!.row, ["phone"]], [list[19]!.row, ["name_missing"]], [list[29]!.row, ["date"]], [list[39]!.row, ["provider"]], [list[49]!.row, ["repeated"]],
    ]);
    expect(await count()).toBe(before);
    // Sent with the faulty rows, nothing is saved either.
    expect(await book(list)).toMatchObject({ ok: false });
    expect(await count()).toBe(before);

    const good = list.filter((_, i) => !seen[i]!.problems.length);
    const id = cid();
    const r = await book(good, true, id);
    expect(r).toMatchObject({ ok: true, booked: 95 });
    expect(await book(good, true, id), "pressed twice").toEqual(r);
    expect((await one<{ n: number }>(`select count(*)::int n from public.bookings b join public.booking_list_rows w on w.booking_id = b.id where w.list_id = $1 and b.status = 'booked'`, [r.list_id])).n).toBe(95);
    expect((await one<{ n: number }>(`select count(distinct contact_id)::int n from public.consents where entity_id = $1 and given and source = 'desk' and confirmed_at is not null and recorded_by = $2`, [b.org.entityId, b.desk])).n).toBe(95);
    expect(await one(`select consent, confirmed_by from public.booking_lists where id = $1`, [r.list_id])).toEqual({ consent: true, confirmed_by: b.desk });
    // The same sheet once more: everybody is booked already.
    expect(new Set((await check(good)).map((x) => x.problems.join()))).toEqual(new Set(["booked"]));
    // The list keeps no name or number of its own.
    const kept = (await rows<{ t: string }>(`select to_jsonb(w)::text t from public.booking_list_rows w where list_id = $1 union all select to_jsonb(l)::text from public.booking_lists l where id = $1 union all select to_jsonb(a)::text from public.audit_logs a where resource_id = $2`, [r.list_id, r.list_id])).map((x) => x.t).join("");
    expect(kept).not.toMatch(/Visitor|98250/);
  });
});

describe("each reason", () => {
  it("a provider with two shifts needs the start time; a day without one, or in the past, is refused", async () => {
    const got = await check([row({ provider: "arjun " }), row({ provider: "Arjun", shift: "14:00" }), row({ provider: "Arjun", shift: "15:00" }), row({ date: b.today }), row({ date: "2020-01-01" }), row({ shift: "late" }), row({ name: "x".repeat(81), phone: "" })]);
    expect(got.map((r) => r.problems)).toEqual([["shift_which"], [], ["shift_none"], ["shift_none"], ["date_past"], ["shift"], ["phone_missing", "name_long"]]);
  });

  it("the limit of a shift counts the rows of the list too", async () => {
    const list = Array.from({ length: 3 }, () => row({ provider: "Arjun", shift: "14:00" }));
    expect((await check(list)).map((r) => r.problems)).toEqual([[], [], ["shift_full"]]);
    await book(list.slice(0, 2));
    expect((await check(list.slice(2))).map((r) => r.problems)).toEqual([["shift_full"]]);
  });

  it("a row that went wrong after the check sends the whole list back", async () => {
    const list = [row(), row()];
    expect((await check(list)).every((r) => !r.problems.length)).toBe(true);
    await call(b.desk, "book", [cid(), { shift_id: (await check([list[1]!]))[0]!.shift_id, phone: list[1]!.phone, name: list[1]!.name, source_counter_id: b.front }]);
    const before = await count();
    expect((await book(list)).rows.map((r) => r.problems)).toEqual([[], ["booked"]]);
    expect(await count()).toBe(before);
  });
});

describe("after booking", () => {
  it("a message is offered only with consent, once per visitor, and marked when it was opened", async () => {
    const officer = await makeUser(b.org, "super_admin").catch(() => b.org.adminId);
    const yes = await book([row(), row()], true), no = await book([row()], false);
    type List = { consent: boolean; rows: { booking_id: string; wa_phone: string | null; sent_at: string | null; reference: string }[] };
    const read = (id: string) => call<List>(officer, "booking_list", [id]);
    expect((await read(no.list_id)).rows.map((r) => r.wa_phone)).toEqual([null]);
    const l = await read(yes.list_id);
    expect(l.rows.every((r) => r.wa_phone?.startsWith("+91"))).toBe(true);
    await call(b.desk, "mark_list_sent", [cid(), l.rows[0]!.booking_id, true]);
    expect((await read(yes.list_id)).rows.map((r) => r.sent_at !== null)).toEqual([true, false]);
    const recent = await call<{ id: string; bookings: number; sent: number }[]>(b.desk, "booking_lists_recent", [b.org.locationId]);
    expect(recent.find((x) => x.id === yes.list_id)).toMatchObject({ bookings: 2, sent: 1 });
    // Somebody who takes the consent back since then gets no message.
    await rows(`insert into public.consents (entity_id, contact_id, given, channel, source) select p.entity_id, p.contact_id, false, 'messages', 'link' from public.bookings k join public.persons p on p.id = k.person_id where k.id = $1`, [l.rows[1]!.booking_id]);
    expect((await read(yes.list_id)).rows[1]!.wa_phone).toBeNull();
    // And a later list, with one answer for everybody, does not undo that.
    const again = row({ provider: "Arjun", shift: "09:00", phone: (await one<{ p: string }>(`select c.phone_e164 p from public.bookings k join public.persons p on p.id = k.person_id join public.contacts c on c.id = p.contact_id where k.id = $1`, [l.rows[1]!.booking_id])).p });
    expect((await read((await book([again], true)).list_id)).rows[0]!.wa_phone).toBeNull();
  });

  it("needs an answer to the consent question, the right to book, and the caller's own company", async () => {
    expect(await errorOf(book([row()], null))).toBe("invalid_value");
    expect(await errorOf(check([]))).toBe("invalid_value");
    expect(await errorOf(check(Array.from({ length: 201 }, () => row())))).toBe("invalid_value");
    const other = await makeOrg("fromlist2");
    const mine = await book([row()]);
    expect(await errorOf(call(other.adminId, "booking_list", [mine.list_id]))).toBe("not_found");
    expect(await errorOf(call(other.adminId, "check_booking_list", [b.org.locationId, JSON.stringify([row()])]))).toBe("location_forbidden");
    const stranger = await as(other.adminId, (c) => c.query(`select count(*)::int n from public.booking_list_rows`));
    expect(stranger.rows[0].n).toBe(0);
    const caller = await makeUser(b.org, "provider");
    expect(await errorOf(check([row()], caller))).toBe("forbidden");
  });

  it("200 rows are booked in a few seconds", async () => {
    const list = Array.from({ length: 200 }, () => row());
    const t = Date.now();
    expect(await book(list)).toMatchObject({ ok: true, booked: 200 });
    expect(Date.now() - t).toBeLessThan(4000);
  });

  it("takes a day only as year, month, day: every other way of writing it means another day somewhere", async () => {
    for (const date of ["05/06/27", "05-06-2027", "tomorrow", "2027-02-30", "20270605"]) expect((await check([row({ date })]))[0]!.problems, date).toContain("date");
    for (const shift of ["9", "09:00:00", "25:00", "now"]) expect((await check([row({ shift })]))[0]!.problems, shift).toContain("shift");
  });

  it("two lists of two branches with the same days, the other way round, both go through", async () => {
    const second = (await call<{ id: string }>(b.org.adminId, "create_location", [cid(), { name: "Second", location_code: "02", phone: "+914840000002", email: "second@example.invalid" }])).id;
    await rows(`update public.locations set time_zone = $2, day_start_hour = 0 where id = $1`, [second, b.zone]);
    const desk1 = await call<{ id: string }>(b.org.adminId, "save_counter", [cid(), second, null, { name: "Desk 1", type: "service" }]);
    const maya = await b.make("save_provider", [null, { name: "Maya", location_ids: [second] }]);
    const next = (await one<{ d: string }>(`select ($1::date + 1)::text d`, [day])).d;
    await shift({ date: next });
    for (const date of [day, next]) await b.make("save_shift", [second, null, { date, start: "09:00", end: "13:00", counter_id: desk1.id, provider_id: maya }]);
    const list = (first: string, then: string, provider: string) => Array.from({ length: 60 }, (_, i) => row({ date: i < 30 ? first : then, provider }));
    const send = async (location: string, sheet: Row[]) => {
      const c = new Client({ connectionString: process.env.QD_TEST_DATABASE_URL });
      await c.connect();
      try {
        await c.query("begin");
        await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(await signedIn(b.org.adminId))]);
        await c.query("set local role authenticated");
        const r = await c.query(`select public.book_list($1, $2, $3, false) r`, [cid(), location, JSON.stringify(sheet)]);
        await c.query("commit");
        return r.rows[0].r as { ok: boolean };
      } finally { await c.end(); }
    };
    const said = await Promise.all([send(b.org.locationId, list(day, next, "Leena")), send(second, list(next, day, "Maya"))]);
    expect(said).toMatchObject([{ ok: true, booked: 60 }, { ok: true, booked: 60 }]);
  });
});
