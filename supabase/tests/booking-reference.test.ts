/** A booking reference is never given twice in one year, whatever format the organisation picks and whenever it changes it (02 §6.2, D-0478). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cid, closeDb } from "./helpers";
import { call, one, openBranch, type OpenBranch } from "./open-branch";

let b: OpenBranch;
let n = 0;
beforeAll(async () => { b = await openBranch("bookref"); });
afterAll(closeDb);

const format = (f: Record<string, unknown>) =>
  call(b.org.adminId, "set_setting", [cid(), "organisation", null, "booking.reference_format", JSON.stringify(f)]);
/** A shift of ten hours on a given day, and one booking in it. */
const book = async (date: string) => {
  const at = n++;
  const s = await one<{ id: string }>(
    `insert into public.shifts (entity_id, location_id, provider_id, counter_id, queue_id, hall_id, business_date, starts_at, ends_at)
     select c.entity_id, c.location_id, $2, c.id, (select queue_id from public.queue_counters where counter_id = c.id),
       (select id from public.halls where location_id = c.location_id and is_default), $3::date,
       ($3::date + time '09:00' + make_interval(mins => $5)) at time zone $4, ($3::date + time '09:30' + make_interval(mins => $5)) at time zone $4
     from public.counters c where c.id = $1 returning id`, [b.c1, b.leena, date, b.zone, 30 * at]);
  return (await call<{ reference: string }>(b.desk, "book", [cid(), { shift_id: s.id, phone: `+91982410${String(at).padStart(4, "0")}`, name: "Leena", source_counter_id: b.front }])).reference;
};
/** Days from tomorrow on, all of one year: in the last days of December, from 1 January on. */
const day = async (k: number) => (await one<{ d: string }>(
  `select (case when date_part('year', $1::date + 4) = date_part('year', $1::date) then $1::date + $2::int else date_trunc('year', $1::date + 4)::date + $2::int end)::text d`, [b.today, k])).d;

describe("booking references", () => {
  it("without a date in them they count on through the year, so the second day books too", async () => {
    await format({ prefix: "BK", date: "none", sequenceDigits: 3 });
    const got = [await book(await day(1)), await book(await day(2)), await book(await day(2)), await book(await day(1))];
    expect(new Set(got).size).toBe(4);
    for (const r of got) expect(r).toMatch(/^BK-\d{3,}$/);
  });

  it("with a date in them they start again each day", async () => {
    await format({ prefix: "DD", date: "YYMMDD", sequenceDigits: 3 });
    const one1 = await book(await day(1)), two = await book(await day(2));
    expect(one1.slice(0, 9)).not.toBe(two.slice(0, 9));
  });

  it("a changed format never gives a reference that is taken: 2 January the one way is 1 February the other", async () => {
    const taken = async (date: string, f: string) => (await one<{ r: string }>(`select private.next_booking_reference($1, $2::date) r`, [b.org.entityId, date])).r + f;
    await format({ prefix: "ZZ", date: "MMDD", sequenceDigits: 3 });
    const year = Number(b.today.slice(0, 4)) + 1;
    const first = await taken(`${year}-01-02`, "");
    expect(first).toBe("ZZ-0102-001");
    await one(`insert into public.bookings (entity_id, location_id, person_id, shift_id, provider_id, business_date, bracket_start, reference, ref_year, source_kind)
      select entity_id, location_id, person_id, shift_id, provider_id, $2::date, bracket_start, $3, $4, 'counter' from public.bookings where entity_id = $1 limit 1`, [b.org.entityId, `${year}-01-02`, first, year]);
    await format({ prefix: "ZZ", date: "DDMM", sequenceDigits: 3 });
    expect(await taken(`${year}-02-01`, "")).toBe("ZZ-0102-002");
  });

  it("two at the same moment get two references", async () => {
    await format({ prefix: "BK", date: "none", sequenceDigits: 3 });
    const d = await day(3);
    const two = await Promise.all([book(d), book(d)]);
    expect(two[0]).not.toBe(two[1]);
  });
});
