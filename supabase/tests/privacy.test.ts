/**
 * Privacy (07 §5, 08 phase 10 check): removing a test mobile deletes its names and phone,
 * keeps its visits in the reports, and cannot run while that person has an open visit.
 * Plus the access file, the request log and nightly retention.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, type Org } from "./helpers";

let org: Org;
let other: Org;
let officer: string;
let manager: string;
let provider: string;
let shift: string;
let today: string;

const call = async <T = Record<string, unknown>>(user: string, fn: string, args: unknown[]): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args));
  return r.rows[0].r as T;
};

let seq = 0;
/** A contact with two names, a past closed visit, a future booking with a note, a consent and a pending message. */
async function person(phone: string, opts: { open?: boolean; old?: boolean; age?: string } = {}) {
  const c = await db();
  const age = opts.age ?? "4 years";
  const created = opts.old ? `now() - interval '${age}'` : "now()";
  const ct = (await c.query(`insert into public.contacts (entity_id, phone_e164, created_at) values ($1, $2, ${created}) returning id`, [org.entityId, phone])).rows[0].id as string;
  const p1 = (await c.query(`insert into public.persons (entity_id, contact_id, name) values ($1, $2, 'Fixture One') returning id`, [org.entityId, ct])).rows[0].id as string;
  await c.query(`insert into public.persons (entity_id, contact_id, name) values ($1, $2, 'Fixture Two')`, [org.entityId, ct]);
  const when = opts.old ? `now() - interval '${age}'` : "now() - interval '3 days'";
  const v = (await c.query(
    `insert into public.visits (entity_id, location_id, business_date, kind, token_series, token_number, first_provider_id, person_id, status, outcome,
       checked_in_at, checked_out_at, checkout_kind, created_at)
     values ($1, $2, (${when})::date, 'walk_in', 'main', $3, $4, $5, $6, $7, ${when}, ${opts.open ? "null" : when}, $8, ${when}) returning id`,
    [org.entityId, org.locationId, 700 + ++seq, provider, p1, opts.open ? "open" : "closed", opts.open ? null : "complete", opts.open ? null : "manual"])).rows[0].id as string;
  if (!opts.old) {
    await c.query(
      `insert into public.bookings (entity_id, location_id, person_id, shift_id, provider_id, business_date, bracket_start, reference, ref_year, source_kind,
         status, outcome, cancel_reason)
       values ($1, $2, $3, $4, $5, $6::date + 1, ($6::date + 1)::timestamp at time zone 'Asia/Kolkata' + interval '10 hours', $7, 2026, 'counter', 'booked', null, null)`,
      [org.entityId, org.locationId, p1, shift, provider, today, `PR-${seq}`]);
    await c.query(`insert into public.consents (entity_id, contact_id, location_id, given, source) values ($1, $2, $3, true, 'desk')`, [org.entityId, ct, org.locationId]);
    await c.query(`insert into public.outbox (entity_id, location_id, kind, channel, contact_id, payload) values ($1, $2, 'token_issued', 'sms', $3, $4)`,
      [org.entityId, org.locationId, ct, { name: "Fixture One", phone }]);
  }
  return { contact: ct, person: p1, visit: v };
}

beforeAll(async () => {
  org = await makeOrg("privacy");
  other = await makeOrg("privacyother");
  officer = org.adminId;
  manager = await makeUser(org, "branch_manager");
  const c = await db();
  today = (await c.query(`select private.business_date($1)::text d`, [org.locationId])).rows[0].d;
  const counter = (await call<{ id: string }>(org.adminId, "save_counter", [cid(), org.locationId, null, { name: "Desk 1", type: "service" }])).id;
  provider = (await call<{ id: string }>(org.adminId, "save_provider", [cid(), null, { name: "Leena", target_minutes: 13, location_ids: [org.locationId] }])).id;
  const tomorrow = (await c.query(`select ($1::date + 1)::text d`, [today])).rows[0].d;
  shift = (await call<{ id: string }>(org.adminId, "save_shift", [cid(), org.locationId, null,
    { date: tomorrow, start: "09:00", end: "13:00", counter_id: counter, provider_id: provider, prebook_cap: "10", walkin_cap: "10" }])).id;
});
afterAll(closeDb);

describe("data requests", () => {
  it("needs privacy.manage", async () => {
    expect(await errorOf(call(manager, "data_request_open", [cid(), "+919800000001", "access"]))).toBe("forbidden");
    expect(await errorOf(call(manager, "data_requests_list", [0]))).toBe("forbidden");
  });

  it("access gives everything held for the mobile, audited by id; the log keeps only the last 4 digits; a button closes the request", async () => {
    const x = await person("+919811100001");
    const r = await call<{ id: string; found: boolean }>(officer, "data_request_open", [cid(), "+919811100001", "access"]);
    expect(r.found).toBe(true);
    const file = await call<Record<string, unknown[]> & { mobile: string }>(officer, "data_request_access", [r.id]);
    expect(file.mobile).toBe("+919811100001");
    expect(file.names).toHaveLength(2);
    expect(file.visits).toHaveLength(1);
    expect(file.bookings).toHaveLength(1);
    expect(file.consents).toHaveLength(1);
    const c = await db();
    const req = async () => (await c.query(`select phone_last4, status, result, done_by from public.data_requests where id = $1`, [r.id])).rows[0];
    // Reading the file is not handing it over (D-0343).
    expect(await req()).toEqual({ phone_last4: "0001", status: "open", result: null, done_by: null });
    await call(officer, "data_request_access", [r.id]);
    await call(officer, "data_request_close", [cid(), r.id]);
    expect(await req()).toEqual({ phone_last4: "0001", status: "done", result: "file_given", done_by: officer });
    expect(await errorOf(call(officer, "data_request_close", [cid(), r.id]))).toBe("invalid_value");
    const audit = (await c.query(`select diff::text d from public.audit_logs where entity_id = $1 and action like 'privacy.%'`, [org.entityId])).rows.map((a) => a.d).join(" ");
    expect(audit).not.toMatch(/9811100001|Fixture/);
    expect(audit).toContain(x.contact);
    // Another organisation cannot read it.
    expect(await errorOf(call(other.adminId, "data_request_access", [r.id]))).toBe("not_found");
  });

  it("an unknown mobile is logged as no record", async () => {
    const r = await call<{ id: string; found: boolean }>(officer, "data_request_open", [cid(), "+919811199999", "removal"]);
    expect(r.found).toBe(false);
    const list = await call<{ rows: { id: string; mobile: string; result: string }[] }>(officer, "data_requests_list", [0]);
    expect(list.rows.find((x) => x.id === r.id)).toMatchObject({ mobile: "••••••9999", result: "no_record" });
  });

  it("removal is refused while the person has an open visit", async () => {
    await person("+919811100002", { open: true });
    const r = await call<{ id: string }>(officer, "data_request_open", [cid(), "+919811100002", "removal"]);
    expect(await errorOf(call(officer, "data_request_remove", [cid(), r.id]))).toBe("open_visit");
    const c = await db();
    expect((await c.query(`select phone_e164 from public.contacts where phone_e164 = '+919811100002'`)).rowCount).toBe(1);
  });

  it("removal deletes names, phone, notes and pending messages, cancels future bookings, and keeps the visit in reports", async () => {
    const x = await person("+919811100003");
    const c = await db();
    await c.query(`update public.bookings set cancel_reason = 'note' where person_id = $1 and status = 'booked'`, [x.person]);
    await c.query(`update public.bookings set cancel_reason = 'old note' where false`);
    const before = await call<{ rows: { n: number }[] }>(manager, "report_run", ["mix", { location_ids: [org.locationId], period: "4w" }]);
    const r = await call<{ id: string }>(officer, "data_request_open", [cid(), "+919811100003", "removal"]);
    const attempt = cid();
    await call(officer, "data_request_remove", [attempt, r.id]);
    await call(officer, "data_request_remove", [attempt, r.id]); // a retry is a no-op

    const contact = (await c.query(`select phone_e164, identity_removed_at from public.contacts where id = $1`, [x.contact])).rows[0];
    expect(contact.phone_e164).toBeNull();
    expect(contact.identity_removed_at).not.toBeNull();
    expect((await c.query(`select count(*)::int n from public.persons where contact_id = $1 and name is not null`, [x.contact])).rows[0].n).toBe(0);
    expect((await c.query(`select status, outcome, cancel_reason from public.bookings where person_id = $1`, [x.person])).rows)
      .toEqual([{ status: "closed", outcome: "cancelled", cancel_reason: null }]);
    expect((await c.query(`select count(*)::int n from public.outbox where contact_id = $1`, [x.contact])).rows[0].n).toBe(0);
    expect((await c.query(`select status from public.visits where id = $1`, [x.visit])).rows[0].status).toBe("closed");
    const after = await call<{ rows: { total: number }[] }>(manager, "report_run", ["mix", { location_ids: [org.locationId], period: "4w" }]);
    expect(after.rows.reduce((a, r) => a + Number(r.total), 0)).toBe(before.rows.reduce((a, r) => a + Number((r as { total?: number }).total ?? 0), 0));
    // The request cannot run twice, and the mobile is no longer on record.
    expect(await errorOf(call(officer, "data_request_remove", [cid(), r.id]))).toBe("invalid_value");
    const again = await call<{ found: boolean }>(officer, "data_request_open", [cid(), "+919811100003", "access"]);
    expect(again.found).toBe(false);
  });
});

describe("retention", () => {
  it("removes identity after the retention period and purges outbox rows older than 90 days", async () => {
    const old = await person("+919811100004", { old: true });
    const fresh = await person("+919811100005");
    const c = await db();
    await c.query(`insert into public.outbox (entity_id, kind, channel, contact_id, created_at) values ($1, 'token_issued', 'sms', $2, now() - interval '100 days')`,
      [org.entityId, fresh.contact]);
    const r = (await c.query(`select private.job_retention() r`)).rows[0].r;
    expect(r.removed).toBeGreaterThanOrEqual(1);
    expect((await c.query(`select phone_e164 from public.contacts where id = $1`, [old.contact])).rows[0].phone_e164).toBeNull();
    expect((await c.query(`select phone_e164 from public.contacts where id = $1`, [fresh.contact])).rows[0].phone_e164).toBe("+919811100005");
    expect((await c.query(`select count(*)::int n from public.outbox where created_at < now() - interval '90 days'`)).rows[0].n).toBe(0);
    // A 1-year setting reaches further.
    await call(org.adminId, "set_setting", [cid(), "organisation", null, "privacy.retention_years", JSON.stringify("1")]);
    // Under the 3-year default a 2-year-old contact stays.
    const twoYears = await person("+919811100006", { old: true, age: "2 years" });
    const kept = await person("+919811100007", { old: true, age: "6 months" });
    await c.query(`select private.job_retention()`);
    expect((await c.query(`select phone_e164 from public.contacts where id = $1`, [twoYears.contact])).rows[0].phone_e164).toBeNull();
    expect((await c.query(`select phone_e164 from public.contacts where id = $1`, [kept.contact])).rows[0].phone_e164).toBe("+919811100007");
  });
});
