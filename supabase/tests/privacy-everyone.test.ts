/**
 * Privacy reaches everybody (07 §5, D-0340 to D-0343): a visitor without a mobile, a suspended
 * organisation, the technical copies of answers, a merge, and consent that a person ticked.
 * "Gone" is checked by looking for the name and the number in every table of the database.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asCommit, cid, closeDb, errorOf, makeOrg, makeUser, type Org } from "./helpers";
import { call, openBranch, rows as q } from "./open-branch";

let org: Org;
let desk: string;
let manager: string;
let counter: string;
let shift: string;
let today: string;
let n = 0;

const mobile = () => `+9198222${String(++n).padStart(5, "0")}`;
const someone = () => `Fixture Q${++n}x`;

/** Every table that holds this text anywhere in a row. */
async function traces(text: string): Promise<string[]> {
  const tables = await q<{ t: string }>(`select format('%I.%I', n.nspname, c.relname) t from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p') and n.nspname in ('public', 'private')`);
  const found: string[] = [];
  for (const { t } of tables) {
    if ((await q(`select 1 from ${t} x where position($1 in x::text) > 0 limit 1`, [text])).length) found.push(t);
  }
  return found;
}

interface Token { visit_id: string; token_number: number; person_name: string }
const walkIn = (p: Record<string, unknown>) => call<Token>(desk, "walk_in", [cid(), { shift_id: shift, source_counter_id: counter, override_reason: "Test", ...p }]);
const finish = (visit: string) => call(desk, "checkout", [cid(), visit, counter]);
const personOf = async (visit: string) => (await q<{ person_id: string }>(`select person_id from public.visits where id = $1`, [visit]))[0]!.person_id;
/** Moves everything about one visitor into the past, as if they had come then. */
async function longAgo(visit: string, age: string) {
  const person = await personOf(visit);
  await q(`update public.visits set checked_in_at = now() - $2::interval, checked_out_at = now() - $2::interval, created_at = now() - $2::interval,
    business_date = (now() - $2::interval)::date where id = $1`, [visit, age]);
  await q(`update public.persons set created_at = now() - $2::interval where id = $1`, [person, age]);
  await q(`update private.action_receipts set created_at = now() - $2::interval where result ->> 'visit_id' = $1`, [visit, age]);
  return person;
}
const suspend = (o: Org, on: boolean) => q(`select private.emergency_suspend($1, $2, 'Test of the storage period')`, [o.orgNumber, on]);

beforeAll(async () => {
  const b = await openBranch("everyone");
  ({ org, desk, manager, front: counter, today } = b);
  shift = await b.shift(b.c1, b.leena, -60, 240);
});
afterAll(closeDb);

describe("a visitor without a mobile", () => {
  it("loses the name everywhere once the storage period has passed", async () => {
    const [old, fresh] = [someone(), someone()];
    const a = await walkIn({ no_mobile: true, name: old });
    await finish(a.visit_id);
    await longAgo(a.visit_id, "4 years");
    const b = await walkIn({ no_mobile: true, name: fresh });
    await finish(b.visit_id);
    expect(await traces(old)).toContain("public.persons");
    await q(`select private.job_retention()`);
    expect(await traces(old)).toEqual([]);
    expect(await traces(fresh)).toContain("public.persons");
    // The visit stays for the reports.
    expect((await q(`select status from public.visits where id = $1`, [a.visit_id]))[0]).toEqual({ status: "closed" });
  });

  it("is found for a request by the number of the token and the day, and removed everywhere", async () => {
    const name = someone();
    const v = await walkIn({ no_mobile: true, name });
    const ask = { kind: "removal", location_id: org.locationId, date: today, token: String(v.token_number) };
    const r = await call<{ id: string; found: boolean }>(org.adminId, "data_request_open_for", [cid(), ask]);
    expect(r.found).toBe(true);
    expect(await errorOf(call(org.adminId, "data_request_remove", [cid(), r.id]))).toBe("open_visit");
    await finish(v.visit_id);
    expect((await traces(name)).sort()).toEqual(["private.action_receipts", "public.persons"]);
    await call(org.adminId, "data_request_remove", [cid(), r.id]);
    expect(await traces(name)).toEqual([]);
    const list = await call<{ rows: Record<string, unknown>[] }>(org.adminId, "data_requests_list", [0]);
    expect(list.rows.find((x) => x.id === r.id)).toMatchObject({ mobile: null, token: String(v.token_number), date: today, result: "removed", removed: true });
  });

  it("is found by the booking reference, gets a file, and can have the name corrected", async () => {
    const name = someone();
    const b = await call<{ booking_id: string; reference: string; business_date: string }>(desk, "book", [cid(), {
      no_mobile: true, name, shift_id: shift, bracket_start: (await q<{ s: string }>(`select (starts_at + interval '180 minutes')::text s from public.shifts where id = $1`, [shift]))[0]!.s }]);
    const r = await call<{ id: string; found: boolean; person_id: string }>(org.adminId, "data_request_open_for", [cid(), { kind: "access", reference: b.reference.toLowerCase(), date: today }]);
    expect(r.found).toBe(true);
    const file = await call<Record<string, unknown[]>>(org.adminId, "data_request_access", [r.id]);
    expect(file).toMatchObject({ mobile: null, names: [{ name }] });
    expect(file.bookings).toHaveLength(1);
    const fix = await call<{ id: string }>(org.adminId, "data_request_open_for", [cid(), { kind: "correction", reference: b.reference, date: today }]);
    const list = await call<{ rows: { id: string; person_id: string }[] }>(org.adminId, "data_requests_list", [0]);
    const person = list.rows.find((x) => x.id === fix.id)!.person_id;
    expect(person).toBeTruthy();
    // The new name and "done" are one step: a second try with another spelling cannot keep the first.
    const right = someone();
    expect(await errorOf(call(org.adminId, "data_request_correct", [cid(), fix.id, " "]))).toBe("invalid_name");
    await call(org.adminId, "data_request_correct", [cid(), fix.id, right]);
    expect(await traces(name)).toEqual([]);
    expect(await traces(right)).toEqual(["public.persons"]);
    expect(await errorOf(call(org.adminId, "data_request_correct", [cid(), fix.id, "Other"]))).toBe("invalid_value");
    expect(await errorOf(call(manager, "data_request_correct", [cid(), fix.id, "Other"]))).toBe("forbidden");
    expect(await errorOf(call(org.adminId, "data_request_correct", [cid(), r.id, "Other"]))).toBe("invalid_value");
  });

  it("the same reference in two years asks for the day and never guesses", async () => {
    const [then, now] = [someone(), someone()];
    const book = (name: string) => q<{ s: string }>(`select (starts_at + interval '210 minutes')::text s from public.shifts where id = $1`, [shift]).then(([x]) =>
      call<{ booking_id: string; reference: string }>(desk, "book", [cid(), { no_mobile: true, name, shift_id: shift, bracket_start: x!.s }]));
    const [a, b] = [await book(then), await book(now)];
    await q(`update public.bookings set reference = $2, ref_year = ref_year - 1, business_date = business_date - 365 where id = $1`, [a.booking_id, b.reference]);
    const ask = (p: Record<string, unknown>) => call<{ id: string }>(org.adminId, "data_request_open_for", [cid(), { kind: "correction", reference: b.reference, ...p }]);
    expect(await errorOf(ask({}))).toBe("date_needed");
    const [day] = await q<{ d: string; p: string }>(`select business_date::text d, person_id p from public.bookings where id = $1`, [a.booking_id]);
    const r = await ask({ date: day!.d });
    const row = (await call<{ rows: Record<string, unknown>[] }>(org.adminId, "data_requests_list", [0])).rows.find((x) => x.id === r.id);
    // Whoever removes or corrects sees which visit it is.
    expect(row).toMatchObject({ person_id: day!.p, reference: b.reference, date: day!.d });
    expect(row!.location_name).toBeTruthy();
    expect(await errorOf(q(`select private.emergency_remove_identity($1, $2, 'Asked in writing')`, [org.orgNumber, { reference: b.reference }]))).toBe("date_needed");
  });

  it("a request shows its day and place also when only the reference was given", async () => {
    const [x] = await q<{ s: string }>(`select (starts_at + interval '240 minutes')::text s from public.shifts where id = $1`, [shift]);
    const b = await call<{ reference: string }>(desk, "book", [cid(), { no_mobile: true, name: someone(), shift_id: shift, bracket_start: x!.s }]);
    const r = await call<{ id: string }>(org.adminId, "data_request_open_for", [cid(), { kind: "access", reference: b.reference }]);
    const row = (await call<{ rows: Record<string, unknown>[] }>(org.adminId, "data_requests_list", [0])).rows.find((y) => y.id === r.id);
    expect(row).toMatchObject({ date: today, location_name: expect.any(String) });
  });

  it("a token of a branch that is not the caller's is refused", async () => {
    const save = (await q<{ id: string }>(`insert into public.locations (entity_id, name, location_code) select entity_id, 'Second', 'S2' from public.locations where id = $1 returning id`, [org.locationId]))[0]!.id;
    const role = (await q<{ id: string }>(`select id from public.roles where entity_id = $1 and template_key = 'branch_manager'`, [org.entityId]))[0]!.id;
    await q(`insert into public.role_permissions (entity_id, role_id, permission_key) values ($2, $1, 'privacy.manage') on conflict do nothing`, [role, org.entityId]);
    const officer = await makeUser(org, "branch_manager", [save]);
    try {
      const ask = (location_id: string) => call<{ found: boolean }>(officer, "data_request_open_for", [cid(), { kind: "access", location_id, date: today, token: "1" }]);
      expect(await errorOf(ask(org.locationId))).toBe("location_forbidden");
      expect((await ask(save)).found).toBe(false);
    } finally { await q(`delete from public.role_permissions where role_id = $1 and permission_key = 'privacy.manage'`, [role]); }
  });

  it("a wrong token or reference is logged as no record; another organisation and a missing right are refused", async () => {
    const ask = (user: string, p: Record<string, unknown>) => call<{ found: boolean }>(user, "data_request_open_for", [cid(), { kind: "removal", ...p }]);
    expect((await ask(org.adminId, { location_id: org.locationId, date: today, token: "9999" })).found).toBe(false);
    expect((await ask(org.adminId, { reference: "BK-0000-999", date: today })).found).toBe(false);
    expect(await errorOf(ask(manager, { reference: "BK-0000-999", date: today }))).toBe("forbidden");
    expect(await errorOf(ask(org.adminId, { location_id: org.locationId, date: today }))).toBe("invalid_value");
    const other = await makeOrg("everyoneelse");
    expect(await errorOf(ask(other.adminId, { location_id: org.locationId, date: today, token: "1" }))).toBe("location_forbidden");
  });

  it("a token of somebody with a mobile leads to that mobile", async () => {
    const [name, phone] = [someone(), mobile()];
    const v = await walkIn({ phone, name });
    await finish(v.visit_id);
    const r = await call<{ id: string }>(org.adminId, "data_request_open_for", [cid(), { kind: "removal", location_id: org.locationId, date: today, token: `${v.token_number}` }]);
    await call(org.adminId, "data_request_remove", [cid(), r.id]);
    expect(await traces(name)).toEqual([]);
    expect(await traces(phone.slice(3))).toEqual([]);
  });
});

describe("a visitor with a mobile", () => {
  it("leaves no number in the answers kept, the code counters and the unsent codes", async () => {
    const [name, phone] = [someone(), mobile()];
    const v = await walkIn({ phone, name });
    await finish(v.visit_id);
    await q(`insert into private.rate_limits (bucket, window_start, hits) values ($1, now(), 1)`, [`link_code:${org.entityId}:${phone}`]);
    await q(`insert into public.outbox (entity_id, location_id, kind, channel, status, payload) values ($1, $2, 'link_code', 'sms', 'dropped', $3)`,
      [org.entityId, org.locationId, { phone, code: "123456" }]);
    const r = await call<{ id: string }>(org.adminId, "data_request_open", [cid(), phone, "removal"]);
    await call(org.adminId, "data_request_remove", [cid(), r.id]);
    expect(await traces(name)).toEqual([]);
    expect(await traces(phone.slice(1))).toEqual([]);
  });
});

describe("messages typed to the waiting area", () => {
  const say = (body: string, age = "0 minutes") => q(`insert into public.provider_messages (entity_id, location_id, hall_id, sender_user_id, body, created_at)
    select $1, location_id, id, $2, $3, now() - $4::interval from public.halls where location_id = $5 and is_default`, [org.entityId, desk, body, age, org.locationId]);
  const said = async (body: string) => (await q(`select 1 from public.provider_messages where body = $1`, [body])).length;

  it("lose the ones that name a visitor who is removed, and go after 90 days", async () => {
    const name = `Zelda Q${++n}x`;
    const v = await walkIn({ no_mobile: true, name });
    await say("Please send zelda, in now");
    await say("Desk 2 is ready");
    await say("Zelda asked last month", "30 days");
    await say("Old one", "91 days");
    await finish(v.visit_id);
    const r = await call<{ id: string }>(org.adminId, "data_request_open_for", [cid(), { kind: "removal", location_id: org.locationId, date: today, token: String(v.token_number) }]);
    await call(org.adminId, "data_request_remove", [cid(), r.id]);
    expect([await said("Please send zelda, in now"), await said("Desk 2 is ready"), await said("Zelda asked last month")]).toEqual([0, 1, 1]);
    await q(`insert into public.outbox (entity_id, location_id, kind, channel, status, created_at) values ($1, $2, 'link_code', 'sms', 'sent', now() - interval '91 days')`, [org.entityId, org.locationId]);
    const done = (await q<{ r: { outbox_purged: number } }>(`select private.job_retention() r`))[0]!.r;
    expect(done.outbox_purged).toBeGreaterThan(0);
    expect(await said("Old one")).toBe(0);
    // Nobody else changes or removes one.
    expect(await errorOf(q(`update public.provider_messages set body = 'x' where body = 'Desk 2 is ready'`))).toMatch(/append-only/);
    expect(await errorOf(q(`delete from public.provider_messages where body = 'Desk 2 is ready'`))).toMatch(/append-only/);
  });
});

describe("the nightly storage period", () => {
  it("takes 200 visitors at a time and goes on by itself, and is quick beside a large history", async () => {
    await q(`insert into public.persons (entity_id, name, is_anonymous, created_at) select $1, 'Crowd ' || g, true, now() - interval '5 years' from generate_series(1, 230) g`, [org.entityId]);
    await q(`insert into private.action_receipts (entity_id, client_event_id, action, result) select $1, gen_random_uuid(), 'walk_in', jsonb_build_object('visit_id', gen_random_uuid(), 'person_name', 'Other') from generate_series(1, 40000)`, [org.entityId]);
    await q(`insert into public.outbox (entity_id, location_id, kind, channel, status, payload) select $1, $2, 'link_code', 'sms', 'sent', jsonb_build_object('phone', '+9170000' || g) from generate_series(1, 40000) g`, [org.entityId, org.locationId]);
    await q(`analyze private.action_receipts`); await q(`analyze public.outbox`);
    const left = async () => (await q<{ n: number }>(`select count(*)::int n from public.persons where name like 'Crowd %'`))[0]!.n;
    const began = Date.now();
    expect((await q<{ r: { removed: number } }>(`select private.job_retention() r`))[0]!.r.removed).toBe(200);
    // Without the indexes each visitor reads the whole history: about a minute here.
    expect(Date.now() - began).toBeLessThan(5_000);
    expect(await left()).toBe(30);
    expect((await q(`select 1 from private.jobs_unfinished where job = 'retention'`)).length).toBe(1);
    await q(`select private.job_again()`);
    expect(await left()).toBe(0);
    expect((await q(`select 1 from private.jobs_unfinished where job = 'retention'`)).length).toBe(0);
    await q(`delete from private.action_receipts where result ->> 'person_name' = 'Other'`);
    await q(`delete from public.outbox where payload ->> 'phone' like '+9170000%'`);
  });
});

describe("a suspended organisation", () => {
  it("the storage period runs on, also for a visit nobody closed", async () => {
    const [closed, left, phone] = [someone(), someone(), mobile()];
    const a = await walkIn({ phone, name: closed });
    await finish(a.visit_id);
    await longAgo(a.visit_id, "4 years");
    await q(`update public.contacts set created_at = now() - interval '4 years' where phone_e164 = $1`, [phone]);
    const b = await walkIn({ no_mobile: true, name: left });
    await longAgo(b.visit_id, "4 years");
    await suspend(org, true);
    try {
      await q(`select private.job_retention()`);
    } finally { await suspend(org, false); }
    expect(await traces(closed)).toEqual([]);
    expect(await traces(phone.slice(1))).toEqual([]);
    expect(await traces(left)).toEqual([]);
  });

  it("a removal is done by hand from the runbook, and only there", async () => {
    const [name, phone, second] = [someone(), mobile(), someone()];
    const a = await walkIn({ phone, name });
    await finish(a.visit_id);
    const b = await walkIn({ no_mobile: true, name: second });
    await finish(b.visit_id);
    const remove = (find: Record<string, unknown>, reason = "Asked in writing") =>
      q<{ r: string }>(`select private.emergency_remove_identity($1, $2, $3) r`, [org.orgNumber, find, reason]);
    await suspend(org, true);
    try {
      expect(await errorOf(remove({ phone }, " "))).toBe("reason_required");
      expect(await errorOf(remove({ phone: "+919822299999" }))).toBe("not_found");
      expect((await remove({ phone }))[0]!.r).toBe("removed");
      expect((await remove({ location_id: org.locationId, date: today, token: String(b.token_number) }))[0]!.r).toBe("removed");
    } finally { await suspend(org, false); }
    expect(await traces(name)).toEqual([]);
    expect(await traces(phone.slice(1))).toEqual([]);
    expect(await traces(second)).toEqual([]);
    const log = await q<{ d: string }>(`select diff::text d from public.audit_logs where chain_key = $1 and action = 'privacy.identity_removed' order by seq desc limit 2`, [org.entityId]);
    expect(log.every((x) => /"reason": "emergency"/.test(x.d))).toBe(true);
    const [why] = await q<{ d: string }>(`select diff::text d from public.audit_logs where chain_key = 'platform' and action = 'privacy.emergency_removed' and resource_id = $1 order by seq desc limit 1`, [org.entityId]);
    expect(why!.d).toContain("Asked in writing");
    expect(await errorOf(asCommit(org.adminId, (c) => c.query(`select private.emergency_remove_identity($1, '{}', 'x')`, [org.orgNumber])))).toMatch(/permission denied/);
  });
});

describe("the copies of answers", () => {
  const receipts = async (id: string) => (await q(`select 1 from private.action_receipts where client_event_id = $1`, [id])).length;
  const add = async (age: string) => {
    const id = cid();
    await q(`insert into private.action_receipts (entity_id, client_event_id, action, result, created_at) values ($1, $2, 'test', '{}', now() - $3::interval)`, [org.entityId, id, age]);
    return id;
  };

  it("go after 48 hours; those from before this rule wait for the owner", async () => {
    await q(`update private.app_config set value = (now() - interval '10 days')::text where key = 'receipts_kept_from'`);
    const [before, old, fresh] = [await add("11 days"), await add("49 hours"), await add("47 hours")];
    await q(`select private.job_link_codes_cleanup()`);
    expect([await receipts(before), await receipts(old), await receipts(fresh)]).toEqual([1, 0, 1]);
    // The owner's yes moves the mark, nothing else.
    await q(`update private.app_config set value = '2000-01-01' where key = 'receipts_kept_from'`);
    await q(`select private.job_link_codes_cleanup()`);
    expect(await receipts(before)).toBe(0);
  });

  it("the numbers of booking-page codes go after a day", async () => {
    const phone = mobile();
    await q(`insert into private.rate_limits (bucket, window_start, hits) values ($1, now() - interval '25 hours', 1)`, [`link_code:${org.entityId}:${phone}`]);
    await q(`insert into public.outbox (entity_id, location_id, kind, channel, status, payload, created_at) values ($1, $2, 'link_code', 'sms', 'dropped', $3, now() - interval '25 hours')`,
      [org.entityId, org.locationId, { phone, code: "123456" }]);
    await q(`select private.job_link_codes_cleanup()`);
    expect(await traces(phone.slice(1))).toEqual([]);
  });
});

describe("consent is what a person ticked", () => {
  const rows = (phone: string) => q<{ given: boolean; confirmed_at: Date | null; recorded_by: string | null }>(
    `select s.given, s.confirmed_at, s.recorded_by from public.consents s join public.contacts c on c.id = s.contact_id where c.phone_e164 = $1`, [phone]);
  const counts = async (phone: string) => (await q<{ r: boolean }>(`select private.has_consent(entity_id, id) r from public.contacts where phone_e164 = $1`, [phone]))[0]!.r;

  it("an empty tick records nothing, also when an older page still says yes by itself", async () => {
    const [a, b] = [mobile(), mobile()];
    await walkIn({ phone: a, name: someone(), consent_agreed: false });
    await walkIn({ phone: b, name: someone(), consent: true });
    expect(await rows(a)).toEqual([]);
    expect(await rows(b)).toEqual([]);
    expect(await counts(a)).toBe(false);
  });

  it("a tick keeps who and when", async () => {
    const phone = mobile();
    await walkIn({ phone, name: someone(), consent_agreed: true });
    const [row] = await rows(phone);
    expect(row).toMatchObject({ given: true, recorded_by: desk });
    expect(Math.abs(row!.confirmed_at!.getTime() - Date.now())).toBeLessThan(60_000);
    expect(await counts(phone)).toBe(true);
  });

  it("a consent noted without a tick counts for nothing and is shown as not confirmed", async () => {
    const phone = mobile();
    await walkIn({ phone, name: someone() });
    const [ct] = await q<{ id: string }>(`select id from public.contacts where phone_e164 = $1`, [phone]);
    await q(`insert into public.consents (entity_id, contact_id, location_id, given, source) values ($1, $2, $3, true, 'desk')`, [org.entityId, ct!.id, org.locationId]);
    expect(await counts(phone)).toBe(false);
    const card = await call<{ consents: { confirmed: boolean }[] }>(org.adminId, "register_contact", [ct!.id]);
    expect(card.consents).toMatchObject([{ given: true, confirmed: false, by: null }]);
    // A real tick after it counts, and one before it is not lost to it.
    await walkIn({ phone, name: someone(), consent_agreed: true });
    await q(`insert into public.consents (entity_id, contact_id, location_id, given, source, created_at) values ($1, $2, $3, true, 'desk', now() + interval '1 second')`, [org.entityId, ct!.id, org.locationId]);
    expect(await counts(phone)).toBe(true);
    const again = await call<{ consents: { confirmed: boolean; by: string | null }[] }>(org.adminId, "register_contact", [ct!.id]);
    expect(again.consents.map((x) => [x.confirmed, x.by])).toEqual([[false, null], [true, "Test User"], [false, null]]);
    // The tick on the booking page is the visitor's own.
    await q(`insert into public.consents (entity_id, contact_id, given, source, created_at) values ($1, $2, true, 'link', now() + interval '2 seconds')`, [org.entityId, ct!.id]);
    expect((await call<{ consents: { confirmed: boolean }[] }>(org.adminId, "register_contact", [ct!.id])).consents[0]!.confirmed).toBe(true);
  });
});

describe("a merge of two names under one mobile", () => {
  it("keeps the name on the old visits too", async () => {
    const [phone, keepName, dropName] = [mobile(), someone(), someone()];
    const a = await walkIn({ phone, name: keepName });
    const b = await walkIn({ phone, name: dropName });
    const [keep, drop] = [await personOf(a.visit_id), await personOf(b.visit_id)];
    await call(org.adminId, "merge_persons", [cid(), keep, drop]);
    expect(await personOf(b.visit_id)).toBe(keep);
    expect((await call<Token>(desk, "token_view", [b.visit_id])).person_name).toBe(keepName);
    expect(await traces(dropName)).not.toContain("public.persons");
  });
});
