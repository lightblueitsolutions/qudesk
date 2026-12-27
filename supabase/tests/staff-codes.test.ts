/** Codes by SMS or WhatsApp: for staff who sign in (#156, D-0444), and before a booking (#107). */
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, closeDb, db, makeOrg, makeUser, SERVER_SECRET, type Org } from "./helpers";

const HASH = `$2b$10$${"a".repeat(53)}`;
let org: Org;
let n = 0;

const q = async <T = Record<string, unknown>>(sql: string, args: unknown[] = []): Promise<T[]> => (await (await db()).query(sql, args)).rows as T[];
const call = async <T>(user: string, fn: string, args: unknown[] = []): Promise<T> => {
  const places = args.map((_, i) => `$${i + 1}`).join(", ");
  return (await asCommit(user, (c) => c.query(`select public.${fn}(${places}) r`, args))).rows[0].r as T;
};
const server = async <T>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const list = Object.keys(args).map((k, i) => `, ${k} := $${i + 2}`).join("");
  return (await as(null, (c) => c.query(`select public.${fn}(p_secret := $1${list}) r`, [SERVER_SECRET, ...Object.values(args)]), { role: "anon", commit: true })).rows[0].r as T;
};
async function connect(o: Org, channel = "sms") {
  await call(o.adminId, "save_messaging_connection", [cid(), channel, "test", "x".repeat(40), "••••abcd", null]);
  await server("messaging_test_result", { p_entity: o.entityId, p_channel: channel, p_ok: true, p_error: null });
}
const channels = (value: Record<string, string>, o = org) => call(o.adminId, "set_setting", [cid(), "organisation", null, "messages.channels", value]);

interface Asked { ok: boolean; reason?: string; request: string; user_id: string }
const ask = (name: string, purpose: string, by?: string) => server<Asked>("auth_otp_request", { p_identifier: name, p_purpose: purpose, p_ip: `198.51.100.${++n % 250}`, ...(by ? { p_by: by } : {}), ...(purpose === "mobile" ? { p_password_ok: true } : {}) });
/** What the app does when Supabase hands it a code to deliver. */
const deliver = (user: string, code: string) => server<string>("auth_code_deliver", { p_user_id: user, p_code: code });
const canTry = (a: Asked, code: string) => server<boolean>("auth_otp_can_try", { p_user_id: a.user_id, p_request: a.request, p_code: code });
const right = (a: Asked, code: string) => server<{ ok: boolean }>("auth_otp_result", { p_user_id: a.user_id, p_success: true, p_ip: "198.51.100.9", p_request: a.request, p_code: code });
const sent = (user: string) => q<{ channel: string; status: string; payload: { code?: string } }>(`select channel, status, payload from public.outbox where kind = 'staff_code' and user_id = $1 order by created_at`, [user]);

async function person(o = org): Promise<{ id: string; email: string; phone: string }> {
  const id = await makeUser(o, "front_desk");
  const phone = `+9197100${String(++n).padStart(5, "0")}`;
  const [u] = await q<{ email: string }>(`update public.users set phone = $2 where id = $1 returning email`, [id, phone]);
  return { id, email: u!.email, phone };
}
async function confirmed(o = org) {
  const p = await person(o);
  const a = await ask(p.email, "mobile", "mobile");
  expect(await deliver(p.id, "111111")).toBe("mobile");
  expect(await right(a, "111111")).toMatchObject({ ok: true });
  await q(`delete from public.outbox where user_id = $1`, [p.id]);
  await q(`delete from private.otp_requests where user_id = $1`, [p.id]);
  return p;
}

beforeAll(async () => {
  org = await makeOrg("codes");
  await connect(org);
  await channels({ staff_code: "sms" });
});
afterAll(closeDb);

describe("a staff member gets the sign-in code on the mobile", () => {
  it("only after confirming the number, and then the code signs them in", async () => {
    const p = await person();
    expect(await call(p.id, "my_code_mobile")).toMatchObject({ available: true, confirmed: false });
    const early = await ask(p.email, "sign_in", "mobile");
    expect(await deliver(p.id, "222222"), "not confirmed: the email address gets it").toBe("email");
    expect(early.ok).toBe(true);
    await q(`update private.otp_requests set created_at = created_at - interval '61 seconds' where user_id = $1`, [p.id]);

    const a = await ask(p.email, "mobile", "mobile");
    expect(await deliver(p.id, "333333")).toBe("mobile");
    expect((await sent(p.id))[0]).toMatchObject({ channel: "sms", payload: { code: "333333" } });
    expect(await right(a, "333333")).toMatchObject({ ok: true });
    expect(await call(p.id, "my_code_mobile")).toMatchObject({ available: true, confirmed: true });

    const s = await ask(p.phone, "sign_in", "mobile");
    expect(await deliver(p.id, "444444")).toBe("mobile");
    expect(await canTry(s, "444444")).toBe(true);
    // The app writes this down, so that the sign-in never passes for one by email.
    expect(await right(s, "444444")).toEqual({ ok: true, by_mobile: true });
  });

  it("goes out first, to the number of the account, and nothing of it stays", async () => {
    const p = await confirmed();
    await ask(p.email, "sign_in", "mobile");
    await deliver(p.id, "555555");
    const taken = (await server<{ id: string; attempt: number; to: string; values: { code: string } }[]>("outbox_take", { p_limit: 100 })).find((m) => m.to === p.phone)!;
    expect(taken.values.code).toBe("555555");
    await server("outbox_done", { p_id: taken.id, p_ok: true, p_provider_message_id: "x", p_error: null, p_attempt: taken.attempt });
    expect(await sent(p.id)).toEqual([{ channel: "sms", status: "sent", payload: {} }]);
  });

  it("a changed number has to be confirmed again", async () => {
    const p = await confirmed();
    await q(`update public.users set phone = '+919799999001' where id = $1`, [p.id]);
    expect(await call(p.id, "my_code_mobile")).toMatchObject({ confirmed: false });
    await ask(p.email, "sign_in", "mobile");
    expect(await deliver(p.id, "666666")).toBe("email");
  });
});

describe("a number becomes a way in only with the password, and goes when the password goes", () => {
  it("asks for the current password before it sends the code that confirms a number", async () => {
    const p = await person();
    expect(await server("auth_otp_request", { p_identifier: p.email, p_purpose: "mobile", p_ip: "198.51.100.9", p_by: "mobile" })).toEqual({ ok: false, reason: "password_first" });
  });
  it("a new password, from whomever, a new number or a two-factor reset takes the number off", async () => {
    const off = async (how: (p: { id: string }) => Promise<unknown>) => {
      const p = await confirmed();
      await how(p);
      expect(await q(`select 1 from private.code_mobiles where user_id = $1`, [p.id])).toEqual([]);
      await ask(p.email, "sign_in", "mobile");
      expect(await deliver(p.id, "121212")).toBe("email");
    };
    await off((p) => call(org.adminId, "set_user_password", [cid(), p.id, HASH, true, SERVER_SECRET]));
    await off((p) => call(p.id, "password_save", [SERVER_SECRET, HASH, true]));
    await off((p) => call(org.adminId, "reset_user_two_factor", [cid(), p.id, true]));
    await off((p) => q(`update public.users set phone = null where id = $1`, [p.id]));
  });
  it("and the code sent there just before signs nobody in any more", async () => {
    const dead = async (how: (p: { id: string }) => Promise<unknown>) => {
      const p = await confirmed();
      const a = await ask(p.email, "sign_in", "mobile");
      expect(await deliver(p.id, "171717")).toBe("mobile");
      await how(p);
      expect(await right(a, "171717")).toMatchObject({ ok: false });
      expect(await server("auth_otp_result", { p_user_id: p.id, p_success: true, p_ip: "198.51.100.9", p_request: a.request }), "nor without saying which code it was").toMatchObject({ ok: false });
    };
    await dead((p) => call(org.adminId, "set_user_password", [cid(), p.id, HASH, false, SERVER_SECRET]));
    await dead((p) => call(p.id, "password_save", [SERVER_SECRET, HASH, true]));
    await dead((p) => call(org.adminId, "reset_user_two_factor", [cid(), p.id, true]));
    await dead((p) => q(`update public.users set phone = '+919799999003' where id = $1`, [p.id]));
    // Nor does one that was to confirm the number.
    const p = await person();
    const a = await ask(p.email, "mobile", "mobile");
    await deliver(p.id, "181818");
    await call(org.adminId, "set_user_password", [cid(), p.id, HASH, false, SERVER_SECRET]);
    expect(await right(a, "181818")).toMatchObject({ ok: false });
  });
  it("a stranger who types the name takes no code from somebody at the second step", async () => {
    const p = await confirmed();
    await q(`update private.mobile_codes set sent_at = sent_at - interval '61 seconds' where user_id = $1`, [p.id]);
    const second = await ask(p.email, "second_factor");
    await q(`update private.otp_requests set created_at = created_at - interval '9 minutes' where request = $1`, [second.request]);
    const stranger = await ask(p.email, "sign_in", "mobile");
    expect(stranger.ok).toBe(true);
    expect(await deliver(p.id, "191919"), "the newest code comes by email, so the person who waits there can use it").toBe("email");
    expect(await canTry(second, "191919")).toBe(true);
    expect(await right(second, "191919")).toEqual({ ok: true });
  });
  it("the right code that came by email instead is no wrong try", async () => {
    const p = await person();
    const a = await ask(p.email, "mobile", "mobile");
    expect(await right(a, "202020")).toEqual({ ok: false });
    expect(await server("auth_otp_result", { p_user_id: p.id, p_success: true, p_ip: "198.51.100.9", p_request: a.request }), "nor is one nobody named a yes").toEqual({ ok: false });
    expect(await q(`select wrong_tries from private.otp_requests where request = $1`, [a.request])).toEqual([{ wrong_tries: 0 }]);
  });
  it("a confirmation that is judged while the password changes does not outlive it", async () => {
    const p = await person();
    const a = await ask(p.email, "mobile", "mobile");
    await deliver(p.id, "212121");
    const slow = new Client({ connectionString: process.env.QD_TEST_DATABASE_URL });
    await slow.connect();
    try {
      await slow.query("begin");
      expect((await slow.query(`select public.auth_otp_result($1, $2, true, '198.51.100.9', $3, '212121') r`, [SERVER_SECRET, p.id, a.request])).rows[0].r).toEqual({ ok: true });
      const change = call(p.id, "password_save", [SERVER_SECRET, HASH, true]);
      await new Promise((r) => setTimeout(r, 300));
      await slow.query("commit");
      await change;
    } finally { await slow.end(); }
    expect(await q(`select 1 from private.code_mobiles where user_id = $1`, [p.id])).toEqual([]);
  });
  it("asking again and again within a minute never takes back the code that already came to the mobile", async () => {
    const p = await person();
    await ask(p.email, "mobile", "mobile");
    await deliver(p.id, "232323");
    // Twenty seconds later once more: the sign-in service makes no second code, and the one on the phone still counts.
    await q(`update private.otp_requests set created_at = created_at - interval '20 seconds' where user_id = $1`, [p.id]);
    await q(`update private.mobile_codes set sent_at = sent_at - interval '20 seconds' where user_id = $1`, [p.id]);
    expect(await ask(p.email, "mobile", "mobile")).toMatchObject({ ok: true });
    await q(`update private.otp_requests set created_at = created_at - interval '20 seconds' where user_id = $1`, [p.id]);
    await q(`update private.mobile_codes set sent_at = sent_at - interval '20 seconds' where user_id = $1`, [p.id]);
    const third = await ask(p.email, "mobile", "mobile");
    expect(third).toMatchObject({ ok: true });
    expect(await right(third, "232323")).toEqual({ ok: true });
  });
  it("nobody waits for an emailed code any more once the second step was passed another way", async () => {
    const p = await confirmed();
    await q(`delete from private.mobile_codes where user_id = $1`, [p.id]);
    const second = await ask(p.email, "second_factor");
    const [s] = await q<{ id: string }>(`insert into private.app_sessions (id, user_id, method) values (gen_random_uuid(), $1, 'password') returning id`, [p.id]);
    expect(await server("auth_second_step_done", { p_session: s!.id, p_user: p.id, p_by: "backup" })).toBe(true);
    expect(await canTry(second, "242424"), "the emailed code is done with too").toBe(false);
    await ask(p.email, "sign_in", "mobile");
    expect(await deliver(p.id, "252525")).toBe("mobile");
  });
  it("says to wait when the last code fell back to email, not that one went to the mobile", async () => {
    const p = await person();
    await ask(p.email, "sign_in", "mobile");
    expect(await deliver(p.id, "222223")).toBe("email");
    expect(await ask(p.email, "mobile", "mobile")).toEqual({ ok: false, reason: "wait" });
  });
  it("tells the person by a notice of its own", async () => {
    const p = await confirmed();
    expect(await q(`select kind from public.notifications where user_id = $1`, [p.id])).toEqual([{ kind: "security.code_mobile" }]);
  });
  it("confirms the number the code went to, and no other", async () => {
    const p = await person();
    const a = await ask(p.email, "mobile", "mobile");
    expect(await deliver(p.id, "131313")).toBe("mobile");
    await q(`update public.users set phone = '+919799999002' where id = $1`, [p.id]);
    expect(await right(a, "131313")).toMatchObject({ ok: false });
    expect(await call(p.id, "my_code_mobile")).toMatchObject({ confirmed: false });
    // And the message that still waited does not follow the change.
    expect((await server<{ to: string }[]>("outbox_take", { p_limit: 100 })).map((m) => m.to)).not.toContain("+919799999002");
    expect((await q(`select status, error from public.outbox where user_id = $1`, [p.id]))[0]).toEqual({ status: "dropped", error: "no_longer_true" });
  });
  it("a wrong code there is counted, and the right one still works after it", async () => {
    const p = await person();
    const a = await ask(p.email, "mobile", "mobile");
    await deliver(p.id, "141414");
    expect(await canTry(a, "000000")).toBe(true);
    expect(await server("auth_otp_result", { p_user_id: p.id, p_success: false, p_ip: "198.51.100.9", p_request: a.request, p_code: "000000" })).toEqual({ ok: false, tries_left: 2 });
    expect(await canTry(a, "141414")).toBe(true);
    expect(await right(a, "141414")).toMatchObject({ ok: true });
  });
  it("a code asked for in another way within a minute says to wait, not that one is on its way", async () => {
    const p = await confirmed();
    await ask(p.email, "sign_in", "mobile");
    await deliver(p.id, "151515");
    expect(await ask(p.email, "second_factor")).toEqual({ ok: false, reason: "wait" });
    await q(`update private.mobile_codes set sent_at = now() - interval '61 seconds' where user_id = $1`, [p.id]);
    expect(await ask(p.email, "second_factor")).toMatchObject({ ok: true });
    expect(await ask(p.email, "mobile", "mobile")).toEqual({ ok: false, reason: "wait" });
  });
  it("goes in English whatever visitors read, so that it is the text the company had approved", async () => {
    await call(org.adminId, "set_setting", [cid(), "organisation", null, "languages.visitor", JSON.stringify(["ml", "en"])]);
    const p = await confirmed();
    await ask(p.email, "sign_in", "mobile");
    await deliver(p.id, "161616");
    expect(await q(`select language from public.outbox where user_id = $1`, [p.id])).toEqual([{ language: "en" }]);
    await call(org.adminId, "set_setting", [cid(), "organisation", null, "languages.visitor", JSON.stringify(["en"])]);
  });
});

describe("a code by SMS or WhatsApp is never the second step (standard §5.7)", () => {
  it("is refused there, also when it was asked for in another window", async () => {
    const p = await confirmed();
    const later = () => q(`update private.mobile_codes set sent_at = sent_at - interval '61 seconds' where user_id = $1`, [p.id]);
    await later();
    await ask(p.email, "sign_in", "mobile");
    expect(await deliver(p.id, "777777")).toBe("mobile");
    await later();
    const second = await ask(p.email, "second_factor");
    expect(await canTry(second, "777777")).toBe(false);
    expect(await right(second, "777777")).toMatchObject({ ok: false });
    // The emailed one still works.
    await later();
    const again = await ask(p.email, "second_factor");
    expect(await deliver(p.id, "777778")).toBe("email");
    expect(await canTry(again, "777778")).toBe(true);
    expect(await right(again, "777778")).toEqual({ ok: true });
  });
  it("a sign-in by it opens no new password without the old one, and no change of the second step", async () => {
    const p = await confirmed();
    const needs = async (method: string) => {
      const id = (await q<{ id: string }>(`insert into auth.sessions (id, user_id) values (gen_random_uuid(), $1) returning id`, [p.id]))[0]!.id;
      expect(await server("auth_session_complete", { p_session: id, p_user: p.id, p_user_agent: "x", p_ip: "198.51.100.9", p_place: null, p_method: method, p_second_step: "none" })).toBe(true);
      const c = await db();
      await c.query("begin");
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: p.id, role: "authenticated", session_id: id })]);
      const r = (await c.query(`select public.password_change_needs() needs, private.mailbox_only($1) mailbox`, [id])).rows[0];
      await c.query("rollback");
      return r;
    };
    expect(await needs("code")).toEqual({ needs: "nothing", mailbox: true });
    expect(await needs("mobile_code")).toEqual({ needs: "current", mailbox: true });
    // Also when an administrator asks for a new one: whoever holds the phone does not choose it.
    await q(`update public.users set force_password_reset = true where id = $1`, [p.id]);
    expect(await needs("code")).toMatchObject({ needs: "nothing" });
    expect(await needs("mobile_code")).toMatchObject({ needs: "current" });
  });
  it("a caller that does not say which code it was gets no yes either", async () => {
    const p = await confirmed();
    await q(`update private.mobile_codes set sent_at = sent_at - interval '61 seconds' where user_id = $1`, [p.id]);
    const second = await ask(p.email, "step_up");
    await q(`update private.otp_requests set created_at = created_at - interval '11 minutes' where request = $1`, [second.request]);
    await ask(p.email, "sign_in", "mobile");
    await deliver(p.id, "787878");
    expect(await server("auth_otp_result", { p_user_id: p.id, p_success: true, p_ip: "198.51.100.9", p_request: second.request })).toMatchObject({ ok: false });
  });
  it("an emailed code does not confirm a mobile number", async () => {
    const p = await person();
    const a = await ask(p.email, "mobile", "mobile");
    await channels({});
    expect(await deliver(p.id, "888888")).toBe("email");
    await channels({ staff_code: "sms" });
    expect(await right(a, "888888")).toMatchObject({ ok: false });
    expect(await call(p.id, "my_code_mobile")).toMatchObject({ confirmed: false });
  });
});

describe("nothing is offered or promised that cannot happen", () => {
  it("the way shows on the sign-in page only while a company uses it", async () => {
    expect(await server("auth_mobile_way")).toBe(true);
    await channels({ token_issued: "sms" });
    const others = (await q(`select 1 from public.settings where key = 'messages.channels' and value ? 'staff_code'`)).length;
    if (!others) expect(await server("auth_mobile_way")).toBe(false);
    const p = await person();
    expect(await call(p.id, "my_code_mobile")).toMatchObject({ available: false });
    expect(await ask(p.email, "mobile", "mobile")).toMatchObject({ ok: false, reason: "no_mobile" });
    await channels({ staff_code: "sms" });
  });
  it("the answer to a name is the same whether the mobile is confirmed, not confirmed, or nobody's", async () => {
    const [yes, no] = [await confirmed(), await person()];
    const keys = async (name: string) => { const a = await ask(name, "sign_in", "mobile"); return { ok: a.ok, reason: a.reason }; };
    expect(await keys(yes.email)).toEqual(await keys(no.email));
    expect(await keys("nobody@example.test")).toEqual({ ok: true, reason: undefined });
  });
  it("one organisation's codes stop at 200 a day, and then they go by email", async () => {
    const p = await confirmed();
    await q(`select private.rate_hit($1, 200, interval '24 hours') from generate_series(1, 200)`, [`staff_codes_day:${org.entityId}`]);
    await ask(p.email, "sign_in", "mobile");
    expect(await deliver(p.id, "999999")).toBe("email");
    await q(`delete from private.rate_limits where bucket = $1`, [`staff_codes_day:${org.entityId}`]);
  });
});

describe("the code before a booking (#107)", () => {
  const needs = async (o = org) => (await q<{ r: boolean }>(`select private.link_requires_code($1) r`, [o.entityId]))[0]!.r;
  const code = async (o = org) => (await q<{ id: string | null }>(`select private.enqueue_message($1, $2, 'link_code', null, null, null, null, null, '{"phone": "+919710099999", "code": "123456"}') id`, [o.entityId, o.locationId]))[0]!.id;
  it("goes by another connected channel when the chosen one stops working, so nobody is shut out", async () => {
    await connect(org, "whatsapp");
    await channels({ staff_code: "sms", link_code: "whatsapp" });
    await call(org.adminId, "set_setting", [cid(), "organisation", null, "booking_links.require_code", true]);
    await server("messaging_test_result", { p_entity: org.entityId, p_channel: "whatsapp", p_ok: false, p_error: "whatsapp_190" });
    expect(await needs()).toBe(true);
    expect(await q(`select channel from public.outbox where id = $1`, [await code()])).toEqual([{ channel: "sms" }]);
  });
  it("is not asked for when no channel is left", async () => {
    const o = await makeOrg("nocode");
    await connect(o);
    await call(o.adminId, "set_setting", [cid(), "organisation", null, "booking_links.require_code", true]);
    expect(await needs(o)).toBe(true);
    await server("messaging_test_result", { p_entity: o.entityId, p_channel: "sms", p_ok: false, p_error: "msg91_401" });
    expect(await needs(o)).toBe(false);
  });
});
