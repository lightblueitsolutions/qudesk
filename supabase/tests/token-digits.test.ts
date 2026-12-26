/** The digits of a token (D-0384) and the lines of the pickup slip (D-0385): plan M8. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cid, closeDb, errorOf, makeUser } from "./helpers";
import { call, one, openBranch, rows, type OpenBranch, type Token } from "./open-branch";

let b: OpenBranch;
let first: Token;
let order: string;
let otc: Token & { order_id: string };
const digits = (n: number | null) => n === null
  ? call(b.org.adminId, "reset_setting", [cid(), "organisation", null, "tokens.min_digits"])
  : call(b.org.adminId, "set_setting", [cid(), "organisation", null, "tokens.min_digits", String(n)]);

beforeAll(async () => {
  b = await openBranch("digits");
  first = await b.walkIn(await b.shift(b.c1, b.leena, -30, 120));
  otc = await call<Token & { order_id: string }>(b.org.adminId, "issue_otc_token", [cid(), b.pipeline, b.jobs, { phone: "+919823990001", name: "Kiran" }]);
  order = otc.order_id;
});
afterAll(closeDb);

describe("the digits of a token", () => {
  it("has three digits until the company says otherwise, in every series and with the provider's letter", async () => {
    expect([first.token, otc.token]).toEqual(["001", "P-001"]);
    await rows(`update public.providers set display_prefix = 'L' where id = $1`, [b.leena]);
    expect((await call<{ token: string }>(b.desk, "find_token", [b.org.locationId, "1"])).token).toBe("L-001");
    await rows(`update public.providers set display_prefix = null where id = $1`, [b.leena]);
  });

  it("the same text stands on the desk, the counter, the TV, the print and the slip", async () => {
    const all = async () => {
      const desk = await call(b.desk, "front_desk_view", [b.org.locationId, b.front]);
      const print = await call<{ token: string }>(b.desk, "print_token", [first.visit_id, false]);
      const slip = await call<{ token: string }>(b.org.adminId, "print_slip", [order]);
      const tv = await one<{ t: string }>(`select private.tv_token($1, $2, false) ->> 'token' t`, [first.visit_id, b.leena]);
      const live = JSON.stringify(await call(b.org.adminId, "live_view", [b.org.locationId]));
      return { print: print.token, slip: slip.token, tv: tv.t, desk: JSON.stringify(desk).includes(`"${print.token}"`), live: live.includes(`"${print.token}"`) };
    };
    expect(await all()).toEqual({ print: "001", slip: "P-001", tv: "001", desk: true, live: true });
    await digits(1);
    expect(await all()).toEqual({ print: "1", slip: "P-1", tv: "1", desk: true, live: true });
    await digits(2);
    expect(await all()).toEqual({ print: "01", slip: "P-01", tv: "01", desk: true, live: true });
    await digits(null);
  });

  it("a longer number is never cut, and 1, 2 and 3 are the only choices", async () => {
    expect(await rows(`select private.token_text($1, 'main', n) t from unnest(array[7, 42, 501, 1204]) n`, [b.org.entityId])).toEqual([{ t: "007" }, { t: "042" }, { t: "501" }, { t: "1204" }]);
    expect(await errorOf(digits(4))).toBe("invalid_setting");
    expect(await errorOf(digits(0))).toBe("invalid_setting");
    expect(await errorOf(call(b.org.adminId, "set_setting", [cid(), "location", b.org.locationId, "tokens.min_digits", "1"]))).toBe("setting_level_not_allowed");
  });

  it("staff find it by 1 and by 001", async () => {
    for (const q of ["1", "01", "001"]) {
      expect((await call<{ visit_id: string }>(b.desk, "find_token", [b.org.locationId, q])).visit_id).toBe(first.visit_id);
      expect((await call<{ visit_id: string }[]>(b.desk, "find_visits", [b.org.locationId, q]))[0]!.visit_id).toBe(first.visit_id);
    }
    expect((await call<{ visit_id: string }>(b.desk, "find_token", [b.org.locationId, "p-001"])).visit_id).toBe(otc.visit_id);
  });

  it("a desk that keeps numbers for an outage knows the digits too", async () => {
    const kept = await call<{ days: { token_digits: number }[] }>(b.desk, "reserve_tokens", [b.org.locationId, cid(), false]);
    expect(kept.days[0]!.token_digits).toBe(3);
  });
});

describe("the lines of the pickup slip", () => {
  const slip = () => call<{ person_name: string | null; slip_fields: unknown }>(b.org.adminId, "print_slip", [order]);
  const set = (v: Record<string, boolean>) => call(b.org.adminId, "set_setting", [cid(), "pipeline", b.pipeline, "print.slip_template", JSON.stringify(v)]);

  it("prints every line until a choice is made, and a name that is switched off never leaves the database", async () => {
    expect(await slip()).toMatchObject({ person_name: "Kiran", slip_fields: "all_fields_on" });
    await set({ name: false, received: true, ready: true, pipeline: true });
    expect(await slip()).toMatchObject({ person_name: null, slip_fields: { name: false } });
    await set({ name: true, received: false, ready: true, pipeline: true });
    expect(await slip()).toMatchObject({ person_name: "Kiran", slip_fields: { received: false } });
  });
});

describe("which touchpoint may book", () => {
  it("a switch of the stop holds for whoever works only there, also when the request names no counter", async () => {
    const clerk = await makeUser(b.org, "front_desk");
    await rows(`insert into public.user_counters (entity_id, user_id, counter_id) values ($1, $2, $3)`, [b.org.entityId, clerk, b.stop]);
    const soon = await b.shift(b.c2, b.arjun, 30, 400);
    const seen = await b.walkIn(soon);
    const booked = (n: number) => call(clerk, "book", [cid(), { phone: `+9198239990${n}`, name: "Asha", shift_id: soon }]);
    const set = (key: string, on: boolean) => call(b.org.adminId, "set_setting", [cid(), "counter", b.stop, key, String(on)]);
    expect(await errorOf(booked(10))).toBe("no error");
    expect(await errorOf(call(clerk, "print_token", [seen.visit_id, false]))).toBe("no error");
    expect(await errorOf(call(clerk, "print_token", [seen.visit_id, true]))).toBe("counter_cannot_reprint");
    await set("touchpoint.can_book", false);
    await set("counters.reprint_allowed", true);
    expect(await errorOf(booked(11))).toBe("counter_cannot_book");
    expect(await errorOf(call(clerk, "print_token", [seen.visit_id, true]))).toBe("no error");
    // Whoever also works at the front desk is not held by the stop.
    await rows(`insert into public.user_counters (entity_id, user_id, counter_id) values ($1, $2, $3)`, [b.org.entityId, clerk, b.front]);
    expect(await errorOf(booked(12))).toBe("no error");
    await set("touchpoint.can_book", true);
  });

  it("is refused by the database where it is switched off", async () => {
    const shift = await b.make("save_shift", [b.org.locationId, null, { date: (await one<{ d: string }>(`select ($1::date + 1)::text d`, [b.today])).d, start: "10:00", end: "12:00", counter_id: b.c1, provider_id: b.leena }]);
    const book = () => call(b.org.adminId, "book", [cid(), { shift_id: shift, phone: "+919823990002", name: "Meera", source_counter_id: b.stop }]);
    await call(b.org.adminId, "set_setting", [cid(), "counter", b.stop, "touchpoint.can_book", "false"]);
    expect(await errorOf(book())).not.toBe("no error");
    await call(b.org.adminId, "set_setting", [cid(), "counter", b.stop, "touchpoint.can_book", "true"]);
    expect(await errorOf(book())).toBe("no error");
  });
});
