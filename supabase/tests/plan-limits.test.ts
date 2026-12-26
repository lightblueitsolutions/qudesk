/** What a plan includes, and what happens at the edge of it (v8.1 §24, plan default 14, D-0372). */
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, planId, roleId, type Org } from "./helpers";

const q = async (text: string, args: unknown[] = []) => (await (await db()).query(text, args)).rows;
let org: Org;

/** The organisation on its own plan: 11 counters, 10 users and 1 display for each location. */
beforeEach(async () => {
  org = await makeOrg("limits");
  const [p] = await q(`insert into public.plans (name, price_per_location_month, included_users, included_counters, included_displays) values ($1, 100, 10, 11, 1) returning id`, [`Limits ${randomUUID()}`]);
  await q(`update public.subscriptions set plan_id = $2 where entity_id = $1`, [org.entityId, p.id]);
});
afterAll(closeDb);

const counter = (name = `C ${randomUUID().slice(0, 8)}`) => asCommit(org.adminId, async (c) =>
  (await c.query(`select public.save_counter($1, $2, null, $3) r`, [cid(), org.locationId, { name, type: "service" }])).rows[0].r.id as string);
const counters = async (n: number) => { for (let i = 0; i < n; i++) await counter(); };
const room = async (kind: string, who = org.adminId) => (await asCommit(who, async (c) => (await c.query(`select public.my_plan_room() r`)).rows[0].r as { kind: string }[])).find((x) => x.kind === kind);
/** Moves the clock of the days over the plan. */
const since = (days: number, ended: number | null = null) => q(`update private.plan_overruns set over_since = now() - make_interval(days => $2), ended_at = now() - make_interval(days => $3::int) where entity_id = $1`, [org.entityId, days, ended]);
const close = (id: string) => q(`update public.counters set deleted_at = now() where id = $1`, [id]);

describe("the room in a plan", () => {
  it("says nothing below the number, warns at it, and names the last day above it", async () => {
    await counters(10);
    expect(await room("counters")).toBeUndefined();
    await counter();
    expect(await room("counters")).toMatchObject({ used: 11, included: 11, most: 13, until: null });
    await counter();
    const [{ d }] = await q(`select ((now() + interval '14 days') at time zone 'Asia/Kolkata')::date::text d`);
    expect(await room("counters")).toMatchObject({ used: 12, until: d });
  });

  it("allows a tenth more for 14 days, then refuses new ones and stops nothing", async () => {
    await counters(13);
    expect(await errorOf(counter())).toBe("plan_limit_counters");
    const [one] = await q(`select id, name from public.counters where entity_id = $1 limit 1`, [org.entityId]);
    await close(one.id);
    await since(15);
    expect(await errorOf(counter())).toBe("plan_limit_counters");
    // Bringing one back is a new one too; changing one that works is not.
    expect(await errorOf(q(`update public.counters set deleted_at = null where id = $1`, [one.id]))).toBe("plan_limit_counters");
    const [two] = await q(`select id from public.counters where entity_id = $1 and deleted_at is null limit 1`, [org.entityId]);
    await asCommit(org.adminId, (c) => c.query(`select public.save_counter($1, $2, $3, $4)`, [cid(), org.locationId, two.id, { name: "Still works", type: "service" }]));
  });

  it("goes on with the same 14 days when it is over again soon, and starts anew after a month", async () => {
    await counters(12);
    await since(13);
    const [one] = await q(`select id from public.counters where entity_id = $1 limit 1`, [org.entityId]);
    await close(one.id);
    expect(await q(`select ended_at is not null e from private.plan_overruns where entity_id = $1`, [org.entityId])).toEqual([{ e: true }]);
    await counter();
    await since(15, 1);
    expect(await errorOf(counter())).toBe("plan_limit_counters");
    await since(60, 31);
    await counter();
    expect(await q(`select over_since > now() - interval '1 hour' fresh, ended_at from private.plan_overruns where entity_id = $1`, [org.entityId])).toEqual([{ fresh: true, ended_at: null }]);
  });

  it("counts for each location, and a bigger plan ends the overrun", async () => {
    await counters(12);
    await since(20);
    await q(`select private.insert_location($1, '{"name":"Second","location_code":"02"}')`, [org.entityId]);
    expect(await room("counters")).toBeUndefined();
    await counter();
    await q(`update public.subscriptions set plan_id = $2 where entity_id = $1`, [org.entityId, await planId()]);
    expect(await q(`select 1 from private.plan_overruns where entity_id = $1 and ended_at is null`, [org.entityId])).toEqual([]);
  });

  it("starts the days when a smaller plan leaves an organisation over", async () => {
    await q(`update public.subscriptions set plan_id = $2 where entity_id = $1`, [org.entityId, await planId()]);
    await counters(20);
    await q(`update public.subscriptions set plan_id = (select id from public.plans where included_counters = 11 and name like 'Limits%' order by created_at desc limit 1) where entity_id = $1`, [org.entityId]);
    expect((await q(`select kind from private.plan_overruns where entity_id = $1 and ended_at is null`, [org.entityId]))).toEqual([{ kind: "counters" }]);
    expect(await errorOf(counter())).toBe("plan_limit_counters");
  });

  it("holds for users and displays, and a rescued Super Admin always gets in", async () => {
    const users: string[] = [];
    for (let i = 0; i < 10; i++) users.push(await makeUser(org, "viewer"));
    const role = await roleId(org.entityId, "viewer");
    const add = () => asCommit(org.adminId, (c) => c.query(`select public.create_user($1, $2)`, [cid(), { username: `u_${randomUUID().slice(0, 8)}`, full_name: "One More", email: `m-${randomUUID().slice(0, 8)}@example.test`, role_id: role, location_ids: [org.locationId] }]));
    expect(await errorOf(add())).toBe("plan_limit_users");
    const display = () => asCommit(org.adminId, (c) => c.query(`select public.save_display($1, $2, null, $3)`, [cid(), org.locationId, { name: `TV ${randomUUID().slice(0, 6)}`, layout: "columns_per_counter", privacy: "tokens_only", counter_ids: [] }]));
    await display();
    await display();
    expect(await errorOf(display())).toBe("plan_limit_displays");
    await since(20);
    await q(`update public.users set status = 'deactivated', deactivated_at = now() where id = any ($1)`, [[org.adminId, users[0]]]);
    await makeUserDirect(role);
    expect(await errorOf(q(`update public.users set status = 'active' where id = $1`, [users[0]]))).toBe("plan_limit_users");
    const [u] = await q(`update public.users set email = replace(email, '@example.test', '@fixture-mail.in') where id = $1 returning username`, [users[0]]);
    await q(`select private.rescue_super_admin($1, $2, null)`, [org.orgNumber, u.username]);
    expect(await q(`select status from public.users where id = $1`, [users[0]])).toEqual([{ status: "active" }]);
  });

  it("does not let two people take the last place at once", async () => {
    await counters(12);
    const two = await Promise.all([0, 1].map(async () => { const c = new Client({ connectionString: process.env.QD_TEST_DATABASE_URL }); await c.connect(); return c; }));
    const add = (c: Client) => c.query(`insert into public.counters (entity_id, location_id, name, type, number) select $1, $2, 'R ' || pg_backend_pid(), 'service', 100 + pg_backend_pid() % 800`, [org.entityId, org.locationId]);
    const got = await Promise.all(two.map((c) => errorOf(add(c))));
    await Promise.all(two.map((c) => c.end()));
    expect(got.sort()).toEqual(["no error", "plan_limit_counters"]);
  });

  it("says it for users and displays too", async () => {
    for (let i = 0; i < 9; i++) await makeUser(org, "viewer");
    await q(`insert into public.displays (entity_id, location_id, name, layout) values ($1, $2, 'TV', 'columns_per_counter')`, [org.entityId, org.locationId]);
    expect(await room("users")).toMatchObject({ used: 10, included: 10 });
    expect(await room("displays")).toMatchObject({ used: 1, included: 1 });
  });

  it("leaves out what a closed location still has on record", async () => {
    await counters(10);
    const [{ id }] = await q(`select private.insert_location($1, '{"name":"Second","location_code":"02"}') id`, [org.entityId]);
    await q(`insert into public.counters (entity_id, location_id, name, type, number) select $1, $2, 'S ' || i, 'service', 200 + i from generate_series(1, 5) i`, [org.entityId, id]);
    await asCommit(org.adminId, (c) => c.query(`select public.mark_location_inactive($1, $2)`, [cid(), id]));
    expect(await room("counters")).toBeUndefined();
    await counter();
    const [{ u }] = await q(`select private.plan_use($1) u`, [org.entityId]).then((r) => r.filter((x) => String(x.u).startsWith("(counters")));
    expect(u).toBe("(counters,11,11,13)");
    expect((await asCommit(org.adminId, async (c) => (await c.query(`select public.my_subscription() s`)).rows[0].s)).usage.counters).toBe(11);
  });

  it("tells only those who can add that kind", async () => {
    await counters(12);
    const viewer = await makeUser(org, "viewer");
    expect(await room("counters", viewer)).toBeUndefined();
  });
});

const makeUserDirect = (role: string) => q(`insert into public.users (id, entity_id, username, full_name, email, role_id, status) values (gen_random_uuid(), $1, $2, 'Direct', $3, $4, 'invited')`,
  [org.entityId, `d_${randomUUID().slice(0, 8)}`, `d-${randomUUID().slice(0, 8)}@example.test`, role]);
