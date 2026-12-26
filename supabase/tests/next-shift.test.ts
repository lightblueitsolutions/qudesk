/** "The provider would finish late": one tap into the next shift (03 §5.3, D-0388), and fair counting of TV codes (D-0389). */
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, cid, closeDb, errorOf, makeUser, SERVER_SECRET } from "./helpers";
import { call, one, openBranch, rows, type OpenBranch } from "./open-branch";

type Check = { over: boolean; alternatives: unknown[]; next_shift: { shift_id: string; can_book: boolean; can_move: boolean } | null };
type View = { booking_id: string; reference: string; starts_at: string; ends_at: string; provider_name: string; template: unknown };
let b: OpenBranch;
let late: string;
let next: string;
const check = async (user: string, shift: string) => (await as(user, (c) => c.query(`select public.overrun_check($1) r`, [shift]))).rows[0].r as Check;

beforeAll(async () => {
  b = await openBranch("nextshift");
  late = await b.shift(b.c1, b.leena, -120, 35);
  // Back to back: the next shift begins the minute this one ends.
  next = await b.shift(b.c1, b.leena, 35, 200);
  await rows(`update public.shifts n set starts_at = s.ends_at from public.shifts s where n.id = $1 and s.id = $2`, [next, late]);
  for (let i = 0; i < 5; i++) await b.walkIn(late, `Waiting ${i}`);
});
afterAll(closeDb);

describe("the provider would finish late", () => {
  it("names the next shift, also when it begins the minute this one ends, and says what the desk may do", async () => {
    const r = await check(b.desk, late);
    expect(r.over).toBe(true);
    expect(r.alternatives).toEqual([]);
    expect(r.next_shift).toMatchObject({ shift_id: next, can_book: true, can_move: true });
  });

  it("books a walk-in into it, with the offer and the answer written down, and no token", async () => {
    const id = cid();
    const p = { phone: "+919823009001", name: "Late One", shift_id: next, source_counter_id: b.front, prompt: { prompt: "overrun", offered: [next], answer: "next_shift" } };
    const r = await call<View>(b.desk, "book", [id, p]);
    expect(r).toMatchObject({ provider_name: "Leena" });
    expect(r.ends_at).toBeTruthy();
    expect(await rows(`select kind, data ->> 'answer' answer from public.events where booking_id = $1 and kind like 'prompt.%' order by kind`, [r.booking_id]))
      .toEqual([{ kind: "prompt.answered", answer: "next_shift" }, { kind: "prompt.shown", answer: null }]);
    expect((await one<{ n: number }>(`select count(*)::int n from public.visits where booking_id = $1`, [r.booking_id])).n).toBe(0);
    // The same press again is the same booking.
    expect((await call<View>(b.desk, "book", [id, p])).booking_id).toBe(r.booking_id);
  });

  it("moves somebody who had a booking, and answers with all the desk needs to tell them", async () => {
    const person = (await call<View & { person_id: string }>(b.desk, "book", [cid(), { phone: "+919823009002", name: "Booked Two", shift_id: next }]));
    const old = (await one<{ id: string }>(
      `insert into public.bookings (entity_id, location_id, person_id, shift_id, provider_id, business_date, bracket_start, reference, ref_year, source_kind)
       select s.entity_id, s.location_id, $2, s.id, s.provider_id, s.business_date, s.starts_at, 'T-late-1', 2026, 'counter' from public.shifts s where s.id = $1 returning id`,
      [late, person.person_id])).id;
    const r = await call<View>(b.desk, "move_booking", [cid(), old, { shift_id: next, prompt: { prompt: "overrun", offered: [next], answer: "next_shift" } }]);
    expect(r).toMatchObject({ provider_name: "Leena" });
    expect(r.template).toBeTruthy();
    expect(await one(`select status, outcome, moved_to_booking_id from public.bookings where id = $1`, [old]))
      .toEqual({ status: "closed", outcome: "moved", moved_to_booking_id: r.booking_id });
    expect((await rows(`select 1 from public.events where booking_id = $1 and kind = 'prompt.answered'`, [r.booking_id])).length).toBe(1);
  });

  it("moves somebody who booked on the link too, also where the places for the link are used up", async () => {
    await rows(`update public.shifts set online_cap = 0 where id = $1`, [next]);
    const person = (await call<View & { person_id: string }>(b.desk, "book", [cid(), { phone: "+919823009003", name: "Linked Three", shift_id: next }]));
    const old = (await one<{ id: string }>(
      `insert into public.bookings (entity_id, location_id, person_id, shift_id, provider_id, business_date, bracket_start, reference, ref_year, source_kind)
       select s.entity_id, s.location_id, $2, s.id, s.provider_id, s.business_date, s.starts_at, 'T-late-2', 2026, 'link' from public.shifts s where s.id = $1 returning id`,
      [late, person.person_id])).id;
    expect((await check(b.desk, late)).next_shift?.shift_id).toBe(next);
    const r = await call<View>(b.desk, "move_booking", [cid(), old, { shift_id: next }]);
    expect(await one(`select source_kind from public.bookings where id = $1`, [r.booking_id])).toEqual({ source_kind: "link" });
  });

  it("passes over a full shift, and offers nothing when none is left", async () => {
    await rows(`update public.shifts set prebook_cap = 1 where id = $1`, [next]);
    expect((await check(b.desk, late)).next_shift).toBeNull();
    const tomorrow = await b.shift(b.c1, b.leena, 1440, 1600);
    await rows(`update public.shifts set business_date = business_date + 1 where id = $1`, [tomorrow]);
    expect((await check(b.desk, late)).next_shift?.shift_id).toBe(tomorrow);
    await rows(`update public.shifts set status = 'cancelled' where id = $1`, [tomorrow]);
    expect((await check(b.desk, late)).next_shift).toBeNull();
  });
});

describe("the code of a TV", () => {
  const hash = () => createHash("sha256").update(randomBytes(32)).digest("hex");
  const start = async (ip: string) =>
    (await as(null, (c) => c.query(`select public.display_pair_start($1, $2, $3) r`, [SERVER_SECRET, hash(), ip]), { commit: true })).rows[0].r.code as string;
  const tv = async (name: string) => (await call<{ id: string }>(b.org.adminId, "save_display", [cid(), b.org.locationId, null, { name, counter_ids: [b.c1] }])).id;

  it("thirty TVs of one branch may each ask for a code", async () => {
    for (let i = 0; i < 30; i++) expect(await start("10.9.9.1")).toMatch(/^\d{6}$/);
  });

  it("twelve right codes in a row are never too many; ten wrong ones are, for that person only", async () => {
    const admin = await makeUser(b.org, "branch_manager");
    const d = await tv("Hall TV");
    for (let i = 0; i < 12; i++) expect(await call(admin, "display_pair_confirm", [cid(), d, await start("10.9.9.2")])).toEqual({ ok: true });
    for (let i = 0; i < 10; i++) expect(await call(admin, "display_pair_confirm", [cid(), d, "000000x"])).toMatchObject({ refused: "invalid_pairing_code" });
    const good = await start("10.9.9.2");
    expect(await errorOf(call(admin, "display_pair_confirm", [cid(), d, good]))).toBe("rate_limited");
    expect(await call(b.org.adminId, "display_pair_confirm", [cid(), d, good])).toEqual({ ok: true });
  });
});
