/**
 * The alarm list (D-0258, D-0259): the nightly tamper check of the audit trail, everything that
 * is late, and the two functions the app calls each minute to turn an alarm into one email.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, closeDb, db, makeOrg, type Org } from "./helpers";

let a: Org;
let b: Org;
type Alarm = { id: number; ids: number[]; kind: string; key: string; count: number; detail: Record<string, unknown>; organisations: string[] | null };
const sql = async (q: string, args: unknown[] = []) => (await (await db()).query(q, args)).rows;
/** What the app does each minute, as the service role it uses. */
const watch = async (signIn = true): Promise<Alarm[]> =>
  (await as(null, (c) => c.query(`select public.job_watch($1) r`, [signIn]), { role: "service_role", commit: true })).rows[0].r;
const emailed = (ids: number[]) =>
  as(null, (c) => c.query(`select public.job_alarms_emailed($1)`, [ids]), { role: "service_role", commit: true });
/** Five minutes pass, so an alarm whose email did not go is handed out again. */
const again = () => sql(`update private.alarms set given_at = given_at - interval '6 minutes'`);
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

  it("raises one alarm for each changed row, once, and names the organisation by number and never by content", async () => {
    const [row] = await sql(`select id, seq::int, diff from public.audit_logs where chain_key = $1 order by seq desc limit 1`, [a.entityId]);
    const [before] = await sql(`select id, seq::int, diff from public.audit_logs where chain_key = $1 and seq = $2`, [a.entityId, row.seq - 1]);
    await tamper(`update public.audit_logs set diff = '{"n": 2}' where id = $1`, [row.id]);
    await sql(`select private.job_audit_check()`);
    const found = of(await watch(), "audit_broken");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ key: a.entityId, count: 1, organisations: [a.orgNumber], detail: { row: row.seq } });
    expect(JSON.stringify(found)).not.toContain('"n"');
    await emailed(found[0]!.ids);
    // The next night says nothing new about it; a second change is a second email.
    await sql(`select private.job_audit_check()`);
    expect(of(await watch(), "audit_broken")).toEqual([]);
    await tamper(`update public.audit_logs set diff = '{"n": 3}' where id = $1`, [before.id]);
    await sql(`select private.job_audit_check()`);
    expect(of(await watch(), "audit_broken")).toMatchObject([{ count: 1, detail: { row: before.seq } }]);
    // It never closes by itself. Closed by hand once explained, it does not come back.
    await sql(`update private.alarms set last_at = now() - interval '1 year', first_at = now() - interval '1 year'`);
    await watch();
    expect(await sql(`select 1 from private.alarms where cleared_at is null and kind = 'audit_broken'`)).toHaveLength(2);
    await sql(`select private.clear_alarm(kind, key) from private.alarms where kind = 'audit_broken'`);
    await sql(`update private.alarms set cleared_at = now() - interval '91 days'`);
    await sql(`select private.job_clean_logs()`);
    await sql(`select private.job_audit_check()`);
    expect(of(await watch(), "audit_broken")).toEqual([]);
    // Changed once more after that, it is new again.
    await tamper(`update public.audit_logs set diff = '{"n": 4}' where id = $1`, [before.id]);
    await sql(`select private.job_audit_check()`);
    expect(of(await watch(), "audit_broken")).toMatchObject([{ count: 1, detail: { row: before.seq } }]);
    for (const r of [row, before]) await tamper(`update public.audit_logs set diff = $2 where id = $1`, [r.id, r.diff]);
  });

  it("still hears of new changes after 20 known ones, and of more rows removed at a known gap", async () => {
    const c = await makeOrg("alarmc");
    for (let i = 0; i < 40; i++) await add(c);
    const rows = await sql(`select id, seq::int from public.audit_logs where chain_key = $1 order by seq`, [c.entityId]);
    const check = async () => {
      await sql(`select private.job_audit_check()`);
      const found = of(await watch(), "audit_broken").filter((x) => x.key === c.entityId);
      await emailed(found.flatMap((x) => x.ids));
      return found.map((x) => x.count);
    };
    await tamper(`update public.audit_logs set diff = '{"n": 9}' where chain_key = $1 and seq <= 20`, [c.entityId]);
    expect(await check()).toEqual([20]);
    await tamper(`delete from public.audit_logs where id = $1`, [rows[29]!.id]);
    expect(await check()).toEqual([1]);
    await tamper(`delete from public.audit_logs where id = $1`, [rows[28]!.id]);
    expect(await check()).toEqual([1]);
    expect(await check()).toEqual([]);
    await tamper(`delete from public.audit_logs where chain_key = $1`, [c.entityId]);
    await sql(`delete from private.audit_checkpoints where chain_key = $1`, [c.entityId]);
  });

  it("notices rows removed from the end, which the chain alone cannot show, each time", async () => {
    for (let i = 0; i < 3; i++) await add(b);
    await sql(`select private.job_audit_check()`);
    for (let i = 0; i < 2; i++) {
      await tamper(`delete from public.audit_logs where id = (select id from public.audit_logs where chain_key = $1 order by seq desc limit 1)`, [b.entityId]);
      expect(await sql(`select * from private.audit_chain_breaks($1)`, [b.entityId])).toEqual([]);
      await sql(`select private.job_audit_check()`);
      const found = of(await watch(), "audit_broken");
      expect(found).toMatchObject([{ key: b.entityId, count: 1, detail: { reason: "end" } }]);
      await emailed(found[0]!.ids);
    }
  });
});

describe("the every-minute watch", () => {
  it("gives an alarm out until it is emailed, and then never again while it lasts", async () => {
    await sql(`select private.raise_alarm('job', 'test')`);
    const first = await watch();
    expect(of(first, "job")).toHaveLength(1);
    // Two runs at once: only one gets it. The other one's turn comes when no email went out.
    expect(of(await watch(), "job")).toEqual([]);
    await again();
    expect(of(await watch(), "job")).toHaveLength(1);
    await emailed(first.flatMap((x) => x.ids));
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

  it("says when the sign-in page did not answer for 5 minutes, once, and when a backup is missing that came before", async () => {
    expect(await watch(true)).toEqual([]);
    expect(await watch(false)).toEqual([]);
    await later("sign_in_page", "6 minutes");
    const found = await watch(false);
    expect(found.map((x) => [x.kind, x.key])).toEqual([["late", "sign_in_page"]]);
    await emailed(found.flatMap((x) => x.ids));
    expect(await watch(false)).toEqual([]);
    await watch(true);
    expect(await sql(`select 1 from private.alarms where cleared_at is null`)).toEqual([]);

    // Nothing waits for a backup that was never reported: our own one is switched off (D-0272).
    await sql(`delete from private.heartbeats where name = 'backup'`);
    expect(await watch()).toEqual([]);
    await sql(`select private.beat('backup', interval '36 hours')`);
    expect(await watch()).toEqual([]);
    await later("backup", "37 hours");
    expect((await watch()).map((x) => [x.kind, x.key])).toEqual([["late", "backup"]]);
  });

  it("a scheduler that stopped is one alarm, not one for each job", async () => {
    await sql(`insert into private.heartbeats (name, at, max_gap) values ('cron:qudesk-minute', now() - interval '1 day', '10 minutes'), ('cron:qudesk-retention', now() - interval '3 days', '26 hours')
      on conflict (name) do update set at = excluded.at, max_gap = excluded.max_gap`);
    try {
      expect((await watch()).map((x) => [x.kind, x.key])).toEqual([["late", "cron:qudesk-minute"]]);
    } finally {
      await sql(`delete from private.heartbeats where name like 'cron:%'`);
    }
  });

  it("uses one number for one alarm, however often it is raised", async () => {
    for (let i = 0; i < 50; i++) await sql(`select private.raise_alarm('job', 'same')`);
    await sql(`select private.raise_alarm('job', 'next')`);
    const rows = await sql(`select id::int, times from private.alarms order by id`);
    expect(rows[0].times).toBe(50);
    expect(rows[1].id).toBe(rows[0].id + 1);
  });

  it("one cause that hits many records is one email, and the rest come together 6 hours later", async () => {
    const fail = (from: number, to: number) => sql(`select private.job_item_failed('retention', 'c' || g, $1, '23514', 'x') from generate_series($2::int, $3::int) g`, [a.entityId, from, to]);
    await fail(1, 300);
    const first = await watch();
    expect(first).toMatchObject([{ kind: "job_item", key: "retention", count: 300, organisations: [a.orgNumber] }]);
    await emailed(first[0]!.ids);
    await fail(301, 400);
    await sql(`select private.job_item_failed('day_end', 'v1', $1, '23514', 'x')`, [b.entityId]);
    expect((await watch()).map((x) => [x.key, x.count])).toEqual([["day_end", 1]]);
    await sql(`update private.alarms set emailed_at = emailed_at - interval '7 hours'`);
    expect((await watch()).map((x) => [x.key, x.count])).toEqual([["retention", 100]]);
  });

  it("a clash of two changes is emailed only when it happens again", async () => {
    await sql(`select private.job_item_failed('day_end', 'v2', $1, '40P01', 'deadlock detected')`, [a.entityId]);
    expect(await watch()).toEqual([]);
    await sql(`select private.job_item_failed('day_end', 'v2', $1, '40P01', 'deadlock detected')`, [a.entityId]);
    expect(await watch()).toHaveLength(1);
  });

  it("says when messages wait more than 10 minutes, also behind one that stopped half way", async () => {
    const add = (status: string, age: string) => sql(
      `insert into public.outbox (entity_id, kind, channel, user_id, status, send_after) values ($1, 'tv_offline', 'sms', $2, $3, now() - $4::interval) returning id`, [a.entityId, a.adminId, status, age]);
    try {
      // It waited long, but was taken just now: nothing stopped half way.
      const [{ id: taken }] = await add("sending", "11 minutes") as [{ id: string }];
      expect(await watch()).toEqual([]);
      await sql(`alter table public.outbox disable trigger outbox_updated_at`);
      await sql(`update public.outbox set updated_at = now() - interval '11 minutes' where id = $1`, [taken]);
      const first = await watch();
      expect(first.map((x) => [x.kind, x.key])).toEqual([["messages_waiting", "sending"]]);
      await emailed(first[0]!.ids);
      const [{ id }] = await add("pending", "9 minutes") as [{ id: string }];
      expect(await watch()).toEqual([]);
      await sql(`update public.outbox set send_after = now() - interval '11 minutes' where id = $1`, [id]);
      expect((await watch()).map((x) => [x.kind, x.key])).toEqual([["messages_waiting", "pending"]]);
      // After a day a message is given up, and an old one no longer hides the next fault.
      await sql(`update public.outbox set send_after = now() - interval '25 hours', updated_at = now() - interval '25 hours' where entity_id = $1`, [a.entityId]);
      await watch();
      expect(await sql(`select 1 from private.alarms where cleared_at is null`)).toEqual([]);
    } finally {
      await sql(`alter table public.outbox enable trigger outbox_updated_at`);
      await sql(`delete from public.outbox where entity_id = $1`, [a.entityId]);
    }
  });

  it("says when a new staff member's sign-in is not ready after 10 minutes, for each person", async () => {
    const wait = (id: string) => sql(`insert into private.auth_provisioning (user_id, email, created_at) values ($1, 'fixture@example.test', now() - interval '11 minutes')
      on conflict (user_id) do update set done_at = null, attempts = 10, created_at = excluded.created_at`, [id]);
    await wait(a.adminId);
    const first = await watch();
    expect(first).toMatchObject([{ kind: "staff_waiting", count: 1 }]);
    await emailed(first[0]!.ids);
    // The sign-in service is down for an hour and more people wait: one more email, not one each.
    await wait(b.adminId);
    expect(await watch()).toEqual([]);
    await sql(`update private.alarms set emailed_at = emailed_at - interval '61 minutes'`);
    expect(await watch()).toMatchObject([{ kind: "staff_waiting", count: 1 }]);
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
      await emailed(first.flatMap((x) => x.ids));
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
