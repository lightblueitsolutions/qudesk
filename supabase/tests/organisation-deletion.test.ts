/**
 * "Refresh the demo" and the deletion of an organisation (v8.1 §2.6, §24; D-0373, D-0374), on the
 * full demo organisation, because it has a row in almost every table. It is deleted at the end,
 * so that the demo tests find their names free.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { seedDemo } from "../../scripts/seed-demo";
import { removeOrganisations } from "../../lib/jobs/deletion";
import { closeDb, db, errorOf, makeOrg, type Org } from "./helpers";
import { Browser, codeNow, enter, nextCode, setUp, type Person } from "./console-browser";
import { sql } from "./console-helpers";

vi.mock("server-only", () => ({}));

let me: Person;
let b: Browser;
let demo: { id: string; number: string; location: string };
let other: Org;
const code = () => { nextCode(); return codeNow(me.secret); };
/** A form of a page that offers none. */
const post = (path: string, values: Record<string, string>) => b.send("POST", path, { cid: randomUUID(), ...values });
const count = async (table: string, entity = demo.id) => (await sql(`select count(*)::int n from ${table} where entity_id = $1`, [entity]))[0].n as number;
const send = async (what: string, values: Record<string, string>) => { await b.open(`/o/${demo.number}`); return b.submit(`/o/${demo.number}/${what}`, values); };

/** Every table with rows of organisations, and how many rows this one has. */
async function rows(entity: string): Promise<Record<string, number>> {
  const tables = await sql(`select format('%I.%I', n.nspname, c.relname) t from pg_class c join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attname = 'entity_id' and not a.attisdropped where n.nspname in ('public', 'private') and c.relkind = 'r' order by 1`);
  const out: Record<string, number> = {};
  for (const { t } of tables) { const n = await count(t, entity); if (n) out[t] = n; }
  return out;
}

beforeAll(async () => {
  await seedDemo(await db(), { historyDays: 14, live: true });
  const [d] = await sql(`select e.id, e.org_number number, l.id as location from public.entities e join public.locations l on l.entity_id = e.id where e.slug = 'demo'`);
  demo = d as typeof demo;
  other = await makeOrg("stays");
  me = await setUp("deletion");
  b = await enter(me);
}, 120_000);
beforeEach(async () => { await sql(`delete from private.console_locks`); await sql(`update private.console_sessions set confirmed_at = now()`); });
afterAll(closeDb);

describe("refresh the demo", () => {
  /** The last days as if nobody had refreshed: their visits move to a time long ago. */
  const emptyDays = async (days: number) => {
    await sql(`create temp table old_shifts as select id from public.shifts where entity_id = $1 and business_date > private.business_date($2) - $3::int and business_date <= private.business_date($2)`, [demo.id, demo.location, days]);
    await sql(`update public.queue_entries set shift_id = null where shift_id in (select id from old_shifts)`);
    await sql(`drop table old_shifts`);
  };

  it("is offered for the demo organisation alone", async () => {
    expect((await b.open(`/o/${demo.number}`)).html).toContain("Refresh the demo");
    expect((await b.open(`/o/${other.orgNumber}`)).html).not.toContain("Refresh the demo");
    const r = await post(`/o/${other.orgNumber}/demo`, {});
    expect(r.text).toContain("Only the demo");
    expect(await count("public.visits", other.entityId)).toBe(0);
  });

  it("fills the week up to today with whole days, and adds nothing a second time", async () => {
    await emptyDays(7);
    // People who typed their own name and number into the demo; there are more of them than made-up ones.
    await sql(`with c as (insert into public.contacts (entity_id, phone_e164) select $1, '+9198' || lpad(i::text, 8, '0') from generate_series(1, 6000) i returning id)
      insert into public.persons (entity_id, contact_id, name) select $1, id, 'Typed it themselves' from c`, [demo.id]);
    const before = await count("public.visits");
    const elsewhere = await rows(other.entityId);
    const r = await send("demo", {});
    expect(r.text).toContain("The demo has a full week up to today");
    const made = await count("public.visits");
    expect(made).toBeGreaterThan(before + 100);
    const days = await sql(`select v.business_date::text d, count(*)::int n, count(*) filter (where v.status = 'open')::int open from public.visits v join public.queue_entries q on q.visit_id = v.id
      where v.entity_id = $1 and q.shift_id is not null and v.business_date between private.business_date($2) - 7 and private.business_date($2) - 1 group by 1 order by 1`, [demo.id, demo.location]);
    expect(days.length).toBeGreaterThanOrEqual(6);
    for (const x of days) { expect(x.n).toBeGreaterThan(20); expect(x.open).toBe(0); }
    // Only made-up people stand in a line or have booked, and nobody is inside from a shift that is over.
    expect((await sql(`select count(*)::int n from public.persons p where p.entity_id = $1 and p.name = 'Typed it themselves'
      and (exists (select 1 from public.visits v where v.person_id = p.id) or exists (select 1 from public.bookings x where x.person_id = p.id))`, [demo.id]))[0].n).toBe(0);
    expect((await sql(`select count(*)::int n from public.visits v join public.queue_entries q on q.visit_id = v.id join public.shifts s on s.id = q.shift_id
      where v.entity_id = $1 and v.status = 'open' and s.ends_at < now() and v.created_at > now() - interval '7 days' and v.business_date = private.business_date($2)`, [demo.id, demo.location]))[0].n).toBe(0);
    // The reports know the new days, and no time lies in the future.
    expect((await sql(`select count(distinct business_date)::int n from public.report_facts where entity_id = $1 and business_date >= private.business_date($2) - 7`, [demo.id, demo.location]))[0].n).toBeGreaterThanOrEqual(6);
    expect((await sql(`select count(*)::int n from public.events where entity_id = $1 and occurred_at > now()`, [demo.id]))[0].n).toBe(0);
    expect((await sql(`select count(*)::int n from public.outbox where entity_id = $1`, [demo.id]))[0].n).toBe(0);
    // Visitors go on to other counters and jobs, and some never came.
    const kinds = Object.fromEntries((await sql(`select e.kind, count(*)::int n from public.events e where e.entity_id = $1 and e.created_at > now() - interval '1 minute' and (e.data ->> 'business_date')::date >= private.business_date($2) - 7 group by 1`, [demo.id, demo.location])).map((x) => [x.kind, x.n]));
    for (const k of ["touch.tapped", "order.created", "order.ready", "order.collected"]) expect(kinds[k]).toBeGreaterThan(0);
    await send("demo", {});
    expect(await count("public.visits")).toBe(made);
    expect(await rows(other.entityId)).toEqual(elsewhere);
    expect((await b.open("/activity")).text).toMatch(/Refreshed the demo/);
  }, 60_000);
});

describe("deleting an organisation", () => {
  const values = () => ({ delete_id: demo.number, delete_reason: "They asked for it" });
  const suspendedFor = (days: number) => sql(`update public.entities set status = 'suspended', suspended_at = now() - make_interval(days => $2) where id = $1`, [demo.id, days]);
  const backup = (hours: number) => sql(`select private.beat('backup')`).then(() => sql(`update private.heartbeats set at = now() - make_interval(hours => $1) where name = 'backup'`, [hours]));

  it("is listed after 90 days suspended, not before", async () => {
    await suspendedFor(89);
    expect((await b.open("/")).text).not.toContain("can be deleted");
    expect((await b.open(`/o/${demo.number}`)).html).not.toContain(`/o/${demo.number}/delete`);
    expect((await post(`/o/${demo.number}/delete`, values())).text).toContain("suspended for 90 days");
    await suspendedFor(91);
    expect((await b.open("/")).text).toMatch(/1 organisation can be deleted/);
    expect((await b.open("/?status=deletable")).text).toContain("QuDesk Demo");
    expect((await b.open("/?status=deletable")).text).not.toContain("Test Org stays");
  });

  it("asks for a backup, the ID, a reason and a fresh second step", async () => {
    await backup(40);
    expect((await send("delete", values())).text).toContain("no backup from the last 36 hours");
    await backup(3);
    expect((await send("delete", { ...values(), delete_id: other.orgNumber })).text).toContain("ID you typed is not");
    expect((await send("delete", { ...values(), delete_reason: "" })).text).toMatch(/reason/i);
    await sql(`update private.console_sessions set confirmed_at = now() - interval '6 minutes'`);
    expect((await send("delete", { ...values(), step_code: " " })).text).toContain("Type a new code");
    expect((await sql(`select status from public.entities where id = $1`, [demo.id]))[0].status).toBe("suspended");
    expect(await count("public.visits")).toBeGreaterThan(0);
  });

  it("removes everything but the name, the terms, the payments and the two logs", async () => {
    const people = (await sql(`select id from public.users where entity_id = $1`, [demo.id])).map((r) => r.id as string);
    const [bank] = await sql(`select id from public.entities where slug = 'demo-bank'`);
    const elsewhere = [await rows(other.entityId), await rows(bank!.id as string)];
    const kept = { events: await count("public.events"), logs: await count("public.audit_logs") };
    const numbers = (await sql(`select user_number from public.users where entity_id = $1`, [demo.id])).map((r) => r.user_number);
    await sql(`update private.console_sessions set confirmed_at = now() - interval '6 minutes'`);
    const done = await send("delete", { ...values(), step_code: code() });
    expect(done.text).toContain("is being deleted");

    const files = new Map([["brand", [`${demo.id}/logo.png`, `${other.entityId}/logo.png`]], ["voice", [`${demo.id}/a.mp3`]]]);
    const removed: string[] = [];
    const service = {
      rpc: async (fn: string, args: Record<string, unknown> = {}) => {
        const keys = Object.keys(args);
        const r = await sql(`select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) r`, Object.values(args));
        return { data: r[0]!.r, error: null };
      },
      auth: { admin: { deleteUser: async (id: string) => { removed.push(id); return { error: null }; } } },
      storage: { from: (bucket: string) => ({
        list: async (dir: string) => ({ data: files.get(bucket)!.filter((f) => f.startsWith(`${dir}/`)).map((f) => ({ name: f.split("/")[1] })), error: null }),
        remove: async (paths: string[]) => { files.set(bucket, files.get(bucket)!.filter((f) => !paths.includes(f))); return { data: [], error: null }; },
      }) },
    };
    for (let i = 0; i < 30 && !(await sql(`select 1 from private.organisation_deletions where entity_id = $1 and done_at is not null`, [demo.id])).length; i++) {
      await removeOrganisations(service as never);
    }
    const left = await rows(demo.id);
    expect(Object.keys(left).sort()).toEqual(["private.organisation_deletions", "private.platform_audit", "public.audit_logs", "public.events", "public.locations", "public.subscriptions"]);
    expect(left["public.events"]).toBe(kept.events);
    expect(left["public.audit_logs"]).toBeGreaterThanOrEqual(kept.logs);
    expect(removed.sort()).toEqual(people.sort());
    expect([...files.values()].flat()).toEqual([`${other.entityId}/logo.png`]);
    const [e] = await sql(`select name, slug, support_email, address_line1, logo_path, status from public.entities where id = $1`, [demo.id]);
    expect(e).toEqual({ name: "QuDesk Demo", slug: `removed-${demo.number}`, support_email: null, address_line1: null, logo_path: null, status: "deleted" });
    expect((await sql(`select name, phone, email, address_line1, head_user_id from public.locations where entity_id = $1`, [demo.id]))[0]).toEqual({ name: "Removed", phone: null, email: null, address_line1: null, head_user_id: null });
    for (const t of ["account_locks", "login_attempts", "sign_ins", "trusted_devices", "auth_provisioning", "user_totp", "backup_codes"]) expect(await sql(`select 1 from private.${t} where user_id = any ($1)`, [people])).toEqual([]);
    // No other organisation lost anything, and no number comes back.
    expect([await rows(other.entityId), await rows(bank!.id as string)]).toEqual(elsewhere);
    expect((await sql(`select count(*)::int n from private.retired_user_numbers where user_number = any ($1)`, [numbers]))[0].n).toBe(numbers.length);
    expect((await sql(`select private.job_audit_check()`)).length).toBe(1);
    expect(await sql(`select 1 from private.alarms where kind = 'audit_broken' and cleared_at is null and key like $1`, [`%${demo.id}%`])).toEqual([]);
  }, 120_000);

  it("leaves a page with terms and payments, off the list, that nothing can change", async () => {
    expect((await b.open("/")).text).not.toContain("QuDesk Demo");
    expect((await b.open("/?status=deleted")).text).toContain("QuDesk Demo");
    const page = await b.open(`/o/${demo.number}`);
    expect(page.text).toContain("Deleted on");
    expect(page.html).not.toContain(`action="/o/${demo.number}/`);
    expect((await post(`/o/${demo.number}/status`, { status: "active", status_reason: "bring back" })).text).toContain("deleted");
    expect(await errorOf(sql(`select private.emergency_suspend($1, false, 'bring back')`, [demo.number]))).toBe("organisation_deleted");
  });

  it("never lets a log or a consent of a living organisation go", async () => {
    const c = await db();
    for (const t of ["events", "audit_logs"]) await expect(c.query(`delete from public.${t} where entity_id = $1`, [demo.id])).rejects.toThrow("append-only");
    await sql(`with k as (insert into public.contacts (entity_id, phone_e164) values ($1, '+917000999001') returning id) insert into public.consents (entity_id, contact_id, given, channel, source) select $1, id, true, 'messages', 'desk' from k`, [other.entityId]);
    await expect(c.query(`delete from public.consents where entity_id = $1`, [other.entityId])).rejects.toThrow("append-only");
  });

  it("frees the names of the second made-up organisation", async () => {
    const [bank] = await sql(`select id, org_number from public.entities where slug = 'demo-bank'`);
    await sql(`update public.entities set status = 'suspended', suspended_at = now() - interval '100 days' where id = $1`, [bank!.id]);
    await b.open(`/o/${bank!.org_number}`);
    await b.submit(`/o/${bank!.org_number}/delete`, { delete_id: bank!.org_number as string, delete_reason: "End of the test" });
    for (let i = 0; i < 20; i++) await sql(`select public.job_deletion_step()`);
    expect(await count("public.users", bank!.id as string)).toBe(0);
  });
});
