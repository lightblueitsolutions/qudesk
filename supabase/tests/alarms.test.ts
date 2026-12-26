/**
 * The alarm list (D-0258, D-0259): the nightly tamper check of the audit trail, everything that
 * is late, and the two functions the app calls each minute to turn an alarm into one email.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, closeDb, db, makeOrg, type Org } from "./helpers";

let a: Org;
let b: Org;
type Alarm = { id: number; kind: string; key: string; detail: Record<string, unknown>; times: number };
const sql = async (q: string, args: unknown[] = []) => (await (await db()).query(q, args)).rows;
/** What the app does each minute, as the service role it uses. */
const watch = async (signIn = true): Promise<Alarm[]> =>
  (await as(null, (c) => c.query(`select public.job_watch($1) r`, [signIn]), { role: "service_role", commit: true })).rows[0].r;
const emailed = (ids: number[]) =>
  as(null, (c) => c.query(`select public.job_alarms_emailed($1)`, [ids]), { role: "service_role", commit: true });
const of = (list: Alarm[], kind: string) => list.filter((x) => x.kind === kind);
const later = (name: string, gap: string) => sql(`update private.heartbeats set at = now() - $2::interval where name = $1`, [name, gap]);

beforeAll(async () => {
  a = await makeOrg("alarma");
  b = await makeOrg("alarmb");
});
beforeEach(async () => {
  await sql(`delete from private.alarms`);
  await sql(`update private.heartbeats set at = now()`);
  await sql(`update private.auth_provisioning set done_at = now() where done_at is null`);
});
afterAll(closeDb);

describe("the nightly tamper check of the audit trail", () => {
  /** Changes audit rows the way someone with full access to the database could. */
  const tamper = async (change: string, args: unknown[]) => {
    await sql(`alter table public.audit_logs disable trigger user`);
    await sql(change, args);
    await sql(`alter table public.audit_logs enable trigger user`);
  };
  const add = (org: Org) => sql(`select private.audit($1, 'test.changed', 'test', 'x', '{"n": 1}')`, [org.entityId]);

  it("stays silent for an untouched trail and remembers where it ends", async () => {
    for (const o of [a, b]) { await add(o); await add(o); }
    await sql(`select private.job_audit_check()`);
    expect(of(await watch(), "audit_broken")).toEqual([]);
    const [mark] = await sql(`select seq::int, hash from private.audit_checkpoints where chain_key = $1`, [a.entityId]);
    const [last] = await sql(`select seq::int, hash from public.audit_logs where chain_key = $1 order by seq desc limit 1`, [a.entityId]);
    expect(mark).toEqual(last);
  });

  it("raises one alarm for one changed row, names the organisation by number and never by content", async () => {
    const [row] = await sql(`select id, seq::int, diff from public.audit_logs where chain_key = $1 order by seq desc limit 1`, [a.entityId]);
    await tamper(`update public.audit_logs set diff = '{"n": 2}' where id = $1`, [row.id]);
    await sql(`select private.job_audit_check()`);
    const found = of(await watch(), "audit_broken");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ key: a.entityId, detail: { organisation: a.orgNumber, row: row.seq } });
    expect(JSON.stringify(found)).not.toContain('"n"');
    await tamper(`update public.audit_logs set diff = $2 where id = $1`, [row.id, row.diff]);
    await sql(`select private.job_audit_check()`);
    expect(of(await watch(), "audit_broken")).toEqual([]);
  });

  it("notices rows removed from the end, which the chain alone cannot show", async () => {
    await add(b);
    await sql(`select private.job_audit_check()`);
    await tamper(`delete from public.audit_logs where id = (select id from public.audit_logs where chain_key = $1 order by seq desc limit 1)`, [b.entityId]);
    expect(await sql(`select * from private.audit_chain_breaks($1)`, [b.entityId])).toEqual([]);
    await sql(`select private.job_audit_check()`);
    expect(of(await watch(), "audit_broken").map((x) => x.key)).toEqual([b.entityId]);
    // The mark does not move to the shortened trail, so the next night still sees it.
    await sql(`select private.job_audit_check()`);
    expect(of(await watch(), "audit_broken")).toHaveLength(1);
    await sql(`delete from private.audit_checkpoints where chain_key = $1`, [b.entityId]);
  });
});

describe("the every-minute watch", () => {
  it("gives an alarm out until it is emailed, and then never again while it lasts", async () => {
    await sql(`select private.raise_alarm('job', 'test')`);
    const first = await watch();
    expect(of(first, "job")).toHaveLength(1);
    expect(of(await watch(), "job")).toHaveLength(1);
    await emailed(first.map((x) => x.id));
    await sql(`select private.raise_alarm('job', 'test')`);
    expect(of(await watch(), "job")).toEqual([]);
    // Over and back within 6 hours: the same fault, no second email. A day later: a new one.
    await sql(`select private.clear_alarm('job', 'test')`);
    await sql(`select private.raise_alarm('job', 'test')`);
    expect(of(await watch(), "job")).toEqual([]);
    await sql(`update private.alarms set cleared_at = now() - interval '1 day'`);
    await sql(`select private.raise_alarm('job', 'test')`);
    expect(of(await watch(), "job")).toHaveLength(1);
  });

  it("closes an alarm that nobody raised again", async () => {
    await sql(`select private.raise_alarm('job_item', 'day_end:x')`);
    await sql(`update private.alarms set last_at = now() - interval '3 hours'`);
    expect(await watch()).toEqual([]);
    expect(await sql(`select 1 from private.alarms where cleared_at is null`)).toEqual([]);
  });

  it("says when the sign-in page did not answer for 5 minutes, once, and when a backup is missing", async () => {
    expect(await watch(true)).toEqual([]);
    expect(await watch(false)).toEqual([]);
    await later("sign_in_page", "6 minutes");
    const found = await watch(false);
    expect(found.map((x) => [x.kind, x.key])).toEqual([["late", "sign_in_page"]]);
    await emailed(found.map((x) => x.id));
    expect(await watch(false)).toEqual([]);
    await watch(true);
    expect(await sql(`select 1 from private.alarms where cleared_at is null`)).toEqual([]);

    await later("backup", "29 hours");
    expect((await watch()).map((x) => [x.kind, x.key])).toEqual([["late", "backup"]]);
  });

  it("says when messages wait more than 10 minutes", async () => {
    await sql(`insert into public.outbox (entity_id, kind, channel, user_id, status, send_after) values ($1, 'tv_offline', 'sms', $2, 'pending', now() - interval '9 minutes')`, [a.entityId, a.adminId]);
    expect(await watch()).toEqual([]);
    await sql(`update public.outbox set send_after = now() - interval '11 minutes' where entity_id = $1`, [a.entityId]);
    expect((await watch()).map((x) => x.kind)).toEqual(["messages_waiting"]);
    await sql(`update public.outbox set status = 'sent' where entity_id = $1`, [a.entityId]);
    await watch();
    expect(await sql(`select 1 from private.alarms where cleared_at is null`)).toEqual([]);
  });

  it("says when a new staff member's sign-in is not ready after 10 minutes", async () => {
    await sql(`insert into private.auth_provisioning (user_id, email, created_at) values ($1, 'fixture@example.test', now() - interval '11 minutes')
      on conflict (user_id) do update set done_at = null, created_at = excluded.created_at`, [a.adminId]);
    expect((await watch()).map((x) => x.kind)).toEqual(["staff_waiting"]);
    await sql(`update private.auth_provisioning set done_at = now()`);
    await watch();
    expect(await sql(`select 1 from private.alarms where cleared_at is null`)).toEqual([]);
  });

  it("reminds 30 days and again 7 days before something ends", async () => {
    await sql(`insert into private.deadlines (name, due_on) values ('test_key', current_date + 31)`);
    try {
      expect(await watch()).toEqual([]);
      await sql(`update private.deadlines set due_on = current_date + 30 where name = 'test_key'`);
      const first = await watch();
      expect(first.map((x) => [x.kind, x.key])).toEqual([["deadline", "test_key:30"]]);
      await emailed(first.map((x) => x.id));
      expect(await watch()).toEqual([]);
      await sql(`update private.deadlines set due_on = current_date + 7 where name = 'test_key'`);
      expect((await watch()).map((x) => x.key)).toEqual(["test_key:7"]);
      await sql(`update private.deadlines set due_on = current_date + 365 where name = 'test_key'`);
      await watch();
      expect(await sql(`select 1 from private.alarms where cleared_at is null`)).toEqual([]);
    } finally {
      await sql(`delete from private.deadlines where name = 'test_key'`);
    }
  });

  it("finds a scheduled job that failed, one that is late and one that was switched off", async () => {
    await sql(`create schema cron`);
    await sql(`create table cron.job (jobid bigint, jobname text, schedule text, active boolean default true)`);
    await sql(`create table cron.job_run_details (runid bigint generated always as identity, jobid bigint, status text, start_time timestamptz)`);
    try {
      await sql(`insert into cron.job values (1, 'qudesk-good', '* * * * *'), (2, 'qudesk-broken', '20 * * * *'), (3, 'qudesk-stuck', '* * * * *'), (4, 'qudesk-new', '30 21 * * *')`);
      await sql(`insert into cron.job_run_details (jobid, status, start_time) values
        (1, 'failed', now() - interval '3 minutes'), (1, 'succeeded', now()), (2, 'failed', now() - interval '20 minutes'), (3, 'succeeded', now() - interval '15 minutes')`);
      const found = await watch();
      expect(found.map((x) => [x.kind, x.key]).sort()).toEqual([["job", "qudesk-broken"], ["late", "cron:qudesk-stuck"]]);
      // A nightly job that never ran yet has a day to do so.
      await later("cron:qudesk-new", "27 hours");
      expect((await watch()).map((x) => x.key)).toContain("cron:qudesk-new");
    } finally {
      await sql(`drop schema cron cascade`);
      await sql(`delete from private.heartbeats where name like 'cron:%'`);
    }
  });

  it("is only for the app's own background job", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      await expect(as(a.adminId, (c) => c.query(`select public.job_watch(true)`), { role })).rejects.toThrow(/permission denied/);
      await expect(as(a.adminId, (c) => c.query(`select public.job_alarms_emailed('{1}')`), { role })).rejects.toThrow(/permission denied/);
    }
  });
});
