/** v8.1 §22 AI connector: the role tick, the person's own switch, the gate, ending connections, audit (D-0212..D-0216, D-0420..D-0423). */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asClaims, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, roleId, SERVER_SECRET, signedIn, type Org, withAiProof } from "./helpers";

let a: Org;
let b: Org;
let staff: string; // front desk role in A

beforeAll(async () => {
  a = await makeOrg("aia");
  b = await makeOrg("aib");
  staff = await makeUser(a, "front_desk");
});
afterAll(closeDb);

const q = async (sql: string, params: unknown[] = []) => (await (await db()).query(sql, params)).rows;

async function newApp(name: string): Promise<string> {
  return (await q(`insert into auth.oauth_clients (client_name) values ($1) returning id`, [name]))[0].id;
}
const open = (user: string, client: string, commit = true) =>
  as(null, async (c) => (await c.query(`select public.ai_connection_open($1, $2, $3, $4) as r`, [SERVER_SECRET, user, client, commit])).rows[0].r as
    { ok: boolean; reason?: string; id?: string }, { commit: true });

/** What the AI app holds after the OAuth exchange: a Supabase session for that app. */
async function aiToken(user: string, client: string) {
  const session = randomUUID();
  await q(`insert into auth.sessions (id, user_id, oauth_client_id) values ($1, $2, $3)`, [session, user, client]);
  await q(`insert into auth.oauth_consents (user_id, client_id) values ($1, $2)`, [user, client]);
  return { sub: user, session_id: session, client_id: client };
}
const asAi = <T>(claims: Record<string, unknown>, fn: (c: Client) => Promise<T>) => asClaims(claims, fn);
const entityOf = (claims: Record<string, unknown>) => asAi(claims, async (c) => (await c.query(`select private.current_entity_id() e`)).rows[0].e as string | null);
/** The user's own switch: Off by default, each user turns it on for themselves. */
const turnOn = (user: string, on = true) => asCommit(user, (c) => c.query(`select public.set_my_ai_access($1, $2)`, [cid(), on]));
const tickRole = (org: Org, role: string, on: boolean) =>
  asCommit(org.adminId, (c) => c.query(`select public.set_role_ai_assistant($1, $2, $3)`, [cid(), role, on]));

describe("defaults (§22.9, D-0420)", () => {
  it("there is no organisation switch any more", async () => {
    // The old column stays, unread, so that going back loses nothing: On or Off, it changes nothing.
    await turnOn(a.adminId);
    for (const on of [false, true]) {
      await q(`update public.entities set ai_assistant_on = $2 where id = $1`, [a.entityId, on]);
      expect((await q(`select private.ai_refusal($1) r`, [a.adminId]))[0].r).toBeNull();
    }
    await q(`update public.entities set ai_assistant_on = false where id = $1`, [a.entityId]);
    await turnOn(a.adminId, false);
    expect((await q(`select count(*)::int n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
                     where s.nspname = 'public' and p.proname in ('set_ai_assistant_access', 'ai_assistant_settings')`))[0].n).toBe(0);
  });
  it("the two AI Assistant permissions are gone, so Role Master has one AI item", async () => {
    expect((await q(`select count(*)::int n from public.permission_catalogue where key like 'ai_assistant.%'`))[0].n).toBe(0);
    expect((await q(`select count(*)::int n from public.role_permissions where permission_key like 'ai_assistant.%'`))[0].n).toBe(0);
  });
  it("a database that still has the two old lines keeps them through a release, and they give nobody anything", async () => {
    const old = ["ai_assistant.view", "ai_assistant.manage"];
    const removals = readFileSync("supabase/seed/catalogues.sql", "utf8").split("\n")
      .filter((line) => /^delete from public\.(role_permissions|permission_catalogue) /.test(line));
    expect(removals).toHaveLength(2);
    const manager = await roleId(a.entityId, "branch_manager");
    const user = await makeUser(a, "branch_manager");
    const session = await signedIn(user);
    const c = await db();
    await c.query("begin");
    try {
      await c.query(`insert into public.permission_catalogue (key, module, description) select k, 'ai_assistant', 'old' from unnest($1::text[]) k`, [old]);
      await c.query(`insert into public.role_permissions (entity_id, role_id, permission_key) select $1, $2, k from unnest($3::text[]) k`, [a.entityId, manager, old]);
      expect((await c.query(`select private.ai_refusal($1) r`, [user])).rows[0].r).toBe("role_off");
      await c.query("savepoint as_manager");
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(session)]);
      await c.query("set local role authenticated");
      expect(await errorOf(c.query(`select public.ai_connections_list()`))).toBe("forbidden");
      await c.query("rollback to savepoint as_manager");
      for (const line of removals) await c.query(line);
      expect((await c.query(`select count(*)::int n from public.permission_catalogue where key = any($1)`, [old])).rows[0].n).toBe(2);
      expect((await c.query(`select count(*)::int n from public.role_permissions where permission_key = any($1)`, [old])).rows[0].n).toBe(0);
    } finally {
      await c.query("rollback");
    }
  });
  it("only the Super Admin role has the tick by default, also for a new or copied role", async () => {
    const roles = await q(`select tier, ai_assistant from public.roles where entity_id = $1`, [a.entityId]);
    expect(roles.filter((r) => r.tier === 1).every((r) => r.ai_assistant)).toBe(true);
    expect(roles.filter((r) => r.tier !== 1).every((r) => !r.ai_assistant)).toBe(true);
    const r = await q(`insert into public.roles (entity_id, name, tier, ai_assistant) values ($1, 'Copy of something', 2, true) returning ai_assistant`, [a.entityId]);
    expect(r[0].ai_assistant).toBe(false);
  });
  it("a user's own switch starts Off", async () => {
    const u = await makeUser(a, "front_desk");
    expect((await q(`select ai_switched_on from public.users where id = $1`, [u]))[0].ai_switched_on).toBe(false);
    const state = await as(u, async (c) => (await c.query(`select public.my_ai_state() r`)).rows[0].r);
    expect(state).toMatchObject({ user_on: false, refusal: "role_off" });
    expect(state).not.toHaveProperty("tenant_on");
  });
  it("a Super Admin starts with AI off too: the role has the tick, the own switch is Off, and connecting is refused", async () => {
    const app = await newApp("Claude");
    expect((await q(`select ai_switched_on from public.users where id = $1`, [b.adminId]))[0].ai_switched_on).toBe(false);
    expect(await open(b.adminId, app)).toMatchObject({ ok: false, reason: "user_off" });
  });
  it("the Super Admin role always has it and cannot be unticked", async () => {
    const sa = (await q(`select id from public.roles where entity_id = $1 and tier = 1`, [a.entityId]))[0].id;
    expect(await errorOf(tickRole(a, sa, false))).toBe("super_admin_role_locked");
  });
});

describe("connecting (§22.2)", () => {
  it("refuses in plain reasons, and records each refusal", async () => {
    const app = await newApp("Claude");
    const user = await makeUser(a, "front_desk");
    expect(await open(user, app)).toMatchObject({ ok: false, reason: "role_off" });
    await tickRole(a, await roleId(a.entityId, "front_desk"), true);
    expect(await open(user, app)).toMatchObject({ ok: false, reason: "user_off" });
    await turnOn(user);
    expect(await open(user, app)).toMatchObject({ ok: true });
    const refused = await q(`select diff from public.audit_logs where entity_id = $1 and action = 'ai.refused' and actor_user_id = $2`, [a.entityId, user]);
    expect(refused.map((r) => r.diff.reason)).toEqual(expect.arrayContaining(["role_off", "user_off"]));
    await tickRole(a, await roleId(a.entityId, "front_desk"), false);
  });
  it("only the server may open a connection", async () => {
    expect(await errorOf(as(null, (c) => c.query(`select public.ai_connection_open('wrong', $1, $2)`, [staff, randomUUID()])))).toBe("forbidden");
  });
});

describe("plan add-on (§22.4 lock on the role tick)", () => {
  it("a plan without AI locks the tick and the gate", async () => {
    const org = await makeOrg("aip");
    const plan = (await q(`insert into public.plans (name, price_per_location_month, included_users, included_counters, included_displays, ai_assistant)
                           values ($1, 0, 50, 50, 10, false) returning id`, [`No AI ${randomUUID().slice(0, 6)}`]))[0].id;
    await q(`update public.subscriptions set plan_id = $2 where entity_id = $1`, [org.entityId, plan]);
    const desk = await roleId(org.entityId, "front_desk");
    expect(await errorOf(tickRole(org, desk, true))).toBe("ai_not_in_plan");
    expect((await q(`select ai_assistant from public.roles where id = $1`, [desk]))[0].ai_assistant).toBe(false);
    expect(await as(org.adminId, async (c) => (await c.query(`select public.ai_offer() r`)).rows[0].r)).toBe("plan");
    await turnOn(org.adminId);
    expect(await open(org.adminId, await newApp("Claude"))).toMatchObject({ ok: false, reason: "plan" });
    expect(await as(org.adminId, async (c) => (await c.query(`select public.app_shell_context() s`)).rows[0].s.user.ai_assistant)).toBe(false);
    // The plan decides, also while the subscription is paused, and a tick that is already there can still go.
    await q(`update public.subscriptions set status = 'suspended' where entity_id = $1`, [org.entityId]);
    expect((await q(`select private.ai_refusal($1) r`, [org.adminId]))[0].r).toBe("plan");
    await q(`update public.roles set ai_assistant = true where id = $1`, [desk]);
    expect(await errorOf(tickRole(org, desk, false))).toBe("no error");
    expect((await q(`select ai_assistant from public.roles where id = $1`, [desk]))[0].ai_assistant).toBe(false);
  });
});

describe("first in the demo organisation (finish plan M10, D-0421)", () => {
  it("until it is opened to all, every other organisation is refused, whatever is ticked", async () => {
    const [demo, other] = [await makeOrg("aid"), await makeOrg("aie")];
    for (const o of [demo, other]) await turnOn(o.adminId);
    const app = await newApp("Claude");
    const kept = await newApp("ChatGPT");
    expect((await open(other.adminId, kept)).ok).toBe(true);
    const t = await aiToken(other.adminId, kept);
    expect(await entityOf(t)).toBe(other.entityId);
    const before = await q(`select key, value from private.app_config where key in ('ai_open_to', 'demo_organisation')`);
    try {
      await q(`delete from private.app_config where key in ('ai_open_to', 'demo_organisation')`);
      expect((await q(`select private.ai_refusal($1) r`, [demo.adminId]))[0].r).toBe("not_open"); // nothing set: shut
      await q(`insert into private.app_config (key, value) values ('demo_organisation', $1)`, [demo.entityId]);
      expect(await open(demo.adminId, app)).toMatchObject({ ok: true });
      expect(await open(other.adminId, app)).toMatchObject({ ok: false, reason: "not_open" });
      expect(await entityOf(t)).toBeNull();
      const desk = await roleId(other.entityId, "front_desk");
      expect(await errorOf(tickRole(other, desk, true))).toBe("ai_not_open");
      expect(await as(other.adminId, async (c) => (await c.query(`select public.ai_offer() r`)).rows[0].r)).toBe("not_open");
      const menu = (o: Org) => as(o.adminId, async (c) => (await c.query(`select public.app_shell_context() s`)).rows[0].s.user.ai_assistant);
      expect([await menu(demo), await menu(other)]).toEqual([true, false]);
    } finally {
      await q(`delete from private.app_config where key in ('ai_open_to', 'demo_organisation')`);
      for (const r of before) await q(`insert into private.app_config (key, value) values ($1, $2)`, [r.key, r.value]);
    }
  });
});

describe("refused calls are recorded (§22.7)", () => {
  const refusals = (user: string) => q(`select diff from public.audit_logs where action = 'ai.refused' and actor_user_id = $1 and diff ->> 'step' = 'use' order by id`, [user]);
  const say = (t: Record<string, unknown>, direct = false) =>
    asClaims(t, (c) => c.query(`select public.ai_refused()`), { direct, commit: true });

  it("once per connection in ten minutes, with the reason, and only from QuDesk's AI address", async () => {
    const org = await makeOrg("air");
    const role = await roleId(org.entityId, "front_desk");
    const user = await makeUser(org, "front_desk");
    await tickRole(org, role, true);
    await turnOn(user);
    const app = await newApp("Claude");
    await open(user, app);
    const t = await aiToken(user, app);
    await tickRole(org, role, false);
    await say(t, true);
    expect(await refusals(user)).toEqual([]);
    await say(t);
    await say(t);
    const r = await refusals(user);
    expect(r).toHaveLength(1);
    expect(r[0].diff).toMatchObject({ ai_app: "Claude", reason: "role_off" });
    const seen = await as(user, async (c) => (await c.query(`select public.ai_activity(false) r`)).rows[0].r as { kind: string; reason: string }[]);
    expect(seen.some((x) => x.kind === "ai.refused" && x.reason === "role_off")).toBe(true);
    // A pass that never belonged to a connection leaves no line.
    const stranger = await makeUser(org, "front_desk");
    await say(await aiToken(stranger, app));
    expect(await refusals(stranger)).toEqual([]);
  });

  it("somebody who must set a new password first: the app has to connect again", async () => {
    const org = await makeOrg("aih");
    await turnOn(org.adminId);
    const app = await newApp("Claude");
    await open(org.adminId, app);
    const t = await aiToken(org.adminId, app);
    await q(`update public.users set force_password_reset = true where id = $1`, [org.adminId]);
    expect(await entityOf(t)).toBeNull();
    await say(t);
    expect((await refusals(org.adminId))[0].diff).toMatchObject({ reason: "sign_in_again" });
  });

  it("a connection that asks too often is recorded as that", async () => {
    const org = await makeOrg("aif");
    await turnOn(org.adminId);
    const app = await newApp("ChatGPT");
    await open(org.adminId, app);
    const t = await aiToken(org.adminId, app);
    await say(t);
    expect((await refusals(org.adminId))[0].diff).toMatchObject({ ai_app: "ChatGPT", reason: "too_many_calls" });
  });
});

describe("the change itself (D-0420)", () => {
  it("whoever is connected stays connected, nobody else is switched on, and a tick without effect does not start to have one", async () => {
    const file = readFileSync("supabase/migrations/20270106000100_ai_one_tick_per_role.sql", "utf8");
    const steps = file.slice(file.indexOf("update public.users u set ai_switched_on"), file.indexOf("-- ---------------------------------------------------------------- 2."));
    const on = await makeOrg("aij");
    const off = await makeOrg("aik");
    const c = await db();
    await c.query("begin");
    try {
      await c.query(`update public.entities set ai_assistant_on = (id = $1) where id in ($1, $2)`, [on.entityId, off.entityId]);
      await c.query(`update public.roles set ai_assistant = true where entity_id in ($1, $2)`, [on.entityId, off.entityId]);
      await c.query(`update public.users set ai_access_on = true where entity_id in ($1, $2)`, [on.entityId, off.entityId]);
      const app = await newApp("Claude");
      await c.query(`insert into private.ai_connections (entity_id, user_id, client_id, client_name) values ($1, $2, $3, 'Claude')`, [on.entityId, on.adminId, app]);
      await c.query(steps);
      expect((await c.query(`select id from public.users where entity_id in ($1, $2) and ai_switched_on`, [on.entityId, off.entityId])).rows).toEqual([{ id: on.adminId }]);
      const ticks = (await c.query(`select e.id, count(*) filter (where r.ai_assistant)::int n, count(*)::int m from public.roles r join public.entities e on e.id = r.entity_id
        where e.id in ($1, $2) and r.tier <> 1 group by 1`, [on.entityId, off.entityId])).rows as { id: string; n: number; m: number }[];
      const left = ticks.find((t) => t.id === on.entityId)!;
      expect(left.n).toBe(left.m);
      expect(ticks.find((t) => t.id === off.entityId)!.n).toBe(0);
      expect((await c.query(`select 1 from private.ai_connections where user_id = $1 and ended_at is null`, [on.adminId])).rows).toHaveLength(1);
    } finally {
      await c.query("rollback");
    }
  });
});

describe("the tick goes while somebody presses Allow (§22.5)", () => {
  it("the connection that is just being made ends too, and does not come back with the tick", async () => {
    const org = await makeOrg("aig");
    const user = await makeUser(org, "front_desk");
    const role = await roleId(org.entityId, "front_desk");
    const other = await roleId(org.entityId, "branch_manager");
    await tickRole(org, role, true);
    const app = await newApp("Claude");
    const takeAway: [string, () => Promise<unknown>, () => Promise<unknown>][] = [
      ["the tick of the role", () => tickRole(org, role, false), () => tickRole(org, role, true)],
      ["the person's own switch", () => turnOn(user, false), () => turnOn(user)],
      ["another role without it", () => q(`update public.users set role_id = $2 where id = $1`, [user, other]),
        () => q(`update public.users set role_id = $2 where id = $1`, [user, role])],
      ["the person is suspended", () => q(`update public.users set status = 'suspended' where id = $1`, [user]), () => q(`update public.users set status = 'active' where id = $1`, [user])],
    ];
    const two = new Client({ connectionString: process.env.QD_TEST_DATABASE_URL });
    await two.connect();
    try {
      for (const [what, away, back] of takeAway) {
        await turnOn(user);
        await two.query("begin");
        expect((await two.query(`select public.ai_connection_open($1, $2, $3, true) r`, [SERVER_SECRET, user, app])).rows[0].r, what).toMatchObject({ ok: true });
        const going = away();
        await new Promise((r) => setTimeout(r, 300));
        await two.query("commit");
        await going;
        expect((await q(`select count(*)::int n from private.ai_connections where user_id = $1 and ended_at is null`, [user]))[0].n, what).toBe(0);
        await back();
        expect(await entityOf(await aiToken(user, app)), what).toBeNull();
      }
    } finally {
      await two.end();
    }
  });

  it("somebody who moves to a role that loses its tick at that moment is disconnected, whoever comes first", async () => {
    const org = await makeOrg("ail");
    const user = await makeUser(org, "front_desk");
    const [from, to] = [await roleId(org.entityId, "front_desk"), await roleId(org.entityId, "branch_manager")];
    const app = await newApp("Claude");
    const two = new Client({ connectionString: process.env.QD_TEST_DATABASE_URL });
    await two.connect();
    const move = (c: { query: Client["query"] }) => c.query(`update public.users set role_id = $2 where id = $1`, [user, to]);
    const untick = (c: { query: Client["query"] }) => c.query(`update public.roles set ai_assistant = false where id = $1`, [to]);
    try {
      for (const [first, second] of [[move, untick], [untick, move]] as const) {
        await q(`update public.users set role_id = $2 where id = $1`, [user, from]);
        await tickRole(org, from, true);
        await tickRole(org, to, true);
        await turnOn(user);
        expect(await open(user, app)).toMatchObject({ ok: true });
        await two.query("begin");
        await first(two);
        const other = second(await db());
        await new Promise((r) => setTimeout(r, 300));
        await two.query("commit");
        await other;
        expect((await q(`select count(*)::int n from private.ai_connections where user_id = $1 and ended_at is null`, [user]))[0].n, first === move ? "the move first" : "the tick first").toBe(0);
      }
    } finally {
      await two.end();
    }
  });

  it("a role that is being saved and a person who presses Allow don't block each other", async () => {
    const org = await makeOrg("ain");
    const user = await makeUser(org, "front_desk");
    const role = await roleId(org.entityId, "front_desk");
    await tickRole(org, role, true);
    await turnOn(user);
    const app = await newApp("Claude");
    const two = new Client({ connectionString: process.env.QD_TEST_DATABASE_URL });
    await two.connect();
    try {
      // What save_role does: the role first, then the start page of everybody on it.
      await two.query("begin");
      await two.query(`select 1 from public.roles where id = $1 for update`, [role]);
      const opening = open(user, app);
      opening.catch(() => undefined);
      await new Promise((r) => setTimeout(r, 300));
      await two.query(`update public.users set landing_page = null where id = $1`, [user]);
      await two.query("commit");
      expect(await opening).toMatchObject({ ok: true });
    } finally {
      await two.end();
    }
  });
});

describe("the gate", () => {
  it("a token for an app the user never allowed on the connect page gets nothing", async () => {
    await turnOn(a.adminId);
    const app = await newApp("Unknown app");
    const t = await aiToken(a.adminId, app);
    expect(await entityOf(t)).toBeNull();
    expect(await errorOf(asAi(t, (c) => c.query(`select public.my_ai_state()`)))).toBe("not_signed_in");
  });

  it("an allowed connection sees its own organisation only (tenant walls)", async () => {
    await turnOn(a.adminId);
    const app = await newApp("Claude");
    expect((await open(a.adminId, app)).ok).toBe(true);
    const t = await aiToken(a.adminId, app);
    expect(await entityOf(t)).toBe(a.entityId);
    const seen = await asAi(t, async (c) => (await c.query(`select entity_id from public.locations`)).rows.map((r) => r.entity_id));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((e) => e === a.entityId)).toBe(true);
    expect(await asAi(t, async (c) => (await c.query(`select count(*)::int n from public.locations where entity_id = $1`, [b.entityId])).rows[0].n)).toBe(0);
  });

  it("role unticked, own switch Off, user inactive, Disconnect: each stops the token at once", async () => {
    const role = await roleId(a.entityId, "front_desk");
    const user = await makeUser(a, "front_desk");
    await tickRole(a, role, true);

    const connect = async () => {
      await turnOn(user);
      const app = await newApp("ChatGPT");
      expect((await open(user, app)).ok).toBe(true);
      const t = await aiToken(user, app);
      expect(await entityOf(t)).toBe(a.entityId);
      return { app, t };
    };

    let c1 = await connect();
    await tickRole(a, role, false);
    expect(await entityOf(c1.t)).toBeNull();
    expect(await errorOf(asAi(c1.t, (c) => c.query(`select public.ai_tool_begin()`)))).toBe("ai_access_ended");
    expect((await q(`select count(*)::int n from auth.sessions where id = $1`, [c1.t.session_id]))[0].n).toBe(0);
    expect((await q(`select revoked_at from auth.oauth_consents where user_id = $1 and client_id = $2`, [user, c1.app]))[0].revoked_at).not.toBeNull();
    expect((await q(`select ended_reason from private.ai_connections where user_id = $1 and client_id = $2`, [user, c1.app]))[0].ended_reason).toBe("role_off");
    // Ticking it again does not bring connections back.
    await tickRole(a, role, true);
    expect(await entityOf(c1.t)).toBeNull();

    c1 = await connect();
    await turnOn(user, false);
    expect(await entityOf(c1.t)).toBeNull();
    expect((await q(`select ended_reason from private.ai_connections where user_id = $1 and client_id = $2`, [user, c1.app]))[0].ended_reason).toBe("own_switch");

    c1 = await connect();
    await q(`update public.users set status = 'suspended' where id = $1`, [user]);
    expect(await entityOf(c1.t)).toBeNull();
    await q(`update public.users set status = 'active' where id = $1`, [user]);

    // Moved to a role without the tick, then back.
    c1 = await connect();
    await q(`update public.users set role_id = $2 where id = $1`, [user, await roleId(a.entityId, "branch_manager")]);
    expect(await entityOf(c1.t)).toBeNull();
    await q(`update public.users set role_id = $2 where id = $1`, [user, role]);
    expect(await entityOf(c1.t)).toBeNull();

    c1 = await connect();
    const id = (await q(`select id from private.ai_connections where user_id = $1 and client_id = $2 and ended_at is null`, [user, c1.app]))[0].id;
    await asCommit(user, (c) => c.query(`select public.ai_disconnect($1, $2)`, [cid(), id]));
    expect(await entityOf(c1.t)).toBeNull();
    await tickRole(a, role, false);
  });

  it("a change through the AI needs the role's permission, and is marked via AI assistant", async () => {
    const role = await roleId(a.entityId, "front_desk");
    await tickRole(a, role, true);
    await turnOn(staff);
    const app = await newApp("Claude");
    expect((await open(staff, app)).ok).toBe(true);
    const t = await aiToken(staff, app);
    expect(await errorOf(asAi(t, (c) => c.query(`select public.save_tag($1, null, $2)`, [cid(), { name: "AI tag" }])))).toBe("forbidden");

    await turnOn(a.adminId);
    const adminApp = await newApp("Claude");
    await open(a.adminId, adminApp);
    const ta = await aiToken(a.adminId, adminApp);
    const c = await db();
    await c.query("begin");
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: "authenticated", ...ta })]);
    await withAiProof(c, ta);
    await c.query("set local role authenticated");
    await c.query(`select public.save_tag($1, null, $2)`, [cid(), { name: `AI ${randomUUID().slice(0, 6)}` }]);
    await c.query("commit");
    const row = await q(`select diff from public.audit_logs where entity_id = $1 and action like 'tags.%' order by id desc limit 1`, [a.entityId]);
    expect(row[0].diff.via_ai).toBe("Claude");
  });

  it("AI settings cannot be changed through the AI itself", async () => {
    await turnOn(a.adminId);
    const app = await newApp("Claude");
    await open(a.adminId, app);
    const t = await aiToken(a.adminId, app);
    const role = await roleId(a.entityId, "front_desk");
    expect(await errorOf(asAi(t, (c) => c.query(`select public.set_role_ai_assistant($1, $2, true)`, [cid(), role])))).toBe("not_through_ai");
    expect(await errorOf(asAi(t, (c) => c.query(`select public.set_my_ai_access($1, false)`, [cid()])))).toBe("not_through_ai");
  });
});

describe("two AI apps for one user (§22.6)", () => {
  it("show as two connections, disconnect one by one, and Disconnect all / the own switch end both", async () => {
    const user = await makeUser(a, "branch_manager");
    const bm = await roleId(a.entityId, "branch_manager");
    await tickRole(a, bm, true);
    await turnOn(user);
    const claude = await newApp("Claude");
    const chatgpt = await newApp("ChatGPT");
    await open(user, claude);
    await open(user, chatgpt);
    const state = await as(user, async (c) => (await c.query(`select public.my_ai_state() r`)).rows[0].r);
    expect(state.connections.map((x: { ai_app: string }) => x.ai_app).sort()).toEqual(["ChatGPT", "Claude"]);

    const one = state.connections.find((x: { ai_app: string }) => x.ai_app === "Claude").id;
    await asCommit(user, (c) => c.query(`select public.ai_disconnect($1, $2)`, [cid(), one]));
    const left = await as(user, async (c) => (await c.query(`select public.my_ai_state() r`)).rows[0].r);
    expect(left.connections.map((x: { ai_app: string }) => x.ai_app)).toEqual(["ChatGPT"]);

    await open(user, claude);
    await asCommit(user, (c) => c.query(`select public.ai_disconnect($1, null, 'mine')`, [cid()]));
    expect((await as(user, async (c) => (await c.query(`select public.my_ai_state() r`)).rows[0].r)).connections).toEqual([]);

    await open(user, claude);
    await open(user, chatgpt);
    await turnOn(user, false);
    expect((await as(user, async (c) => (await c.query(`select public.my_ai_state() r`)).rows[0].r)).connections).toEqual([]);
    expect(await open(user, claude)).toMatchObject({ ok: false, reason: "user_off" });
  });
});

describe("the Super Admin's AI Assistant screen (§22.7)", () => {
  it("a user sees only their own AI Activity; the Super Admin sees everyone's", async () => {
    await turnOn(a.adminId);
    const app = await newApp("Claude");
    await open(a.adminId, app);
    const t = await aiToken(a.adminId, app);
    expect(await asAi(t, async (c) => (await c.query(`select public.ai_tool_begin() r`)).rows[0].r.connection)).toBeTruthy();
    const c = await db();
    await c.query("begin");
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: "authenticated", ...t })]);
    await withAiProof(c, t);
    await c.query("set local role authenticated");
    await c.query(`select public.ai_tool_log('list_bookings', 'Viewed today''s bookings', false, 'done', 'booking', null, '/bookings')`);
    await c.query("commit");

    const mine = await as(staff, async (x) => (await x.query(`select public.ai_activity(false) r`)).rows[0].r as { user_id: string }[]);
    expect(mine.every((r) => r.user_id === staff)).toBe(true);
    expect(await errorOf(as(staff, (x) => x.query(`select public.ai_activity(true)`)))).toBe("forbidden");
    const all = await as(a.adminId, async (x) => (await x.query(`select public.ai_activity(true) r`)).rows[0].r as { action: string; tool: string }[]);
    expect(all.some((r) => r.tool === "list_bookings" && r.action === "Viewed today's bookings")).toBe(true);
  });

  it("Connections, Disconnect all and the download are for the Super Admin only, even for a role that manages roles", async () => {
    const org = await makeOrg("aic");
    const manager = await makeUser(org, "branch_manager");
    await q(`insert into public.role_permissions (entity_id, role_id, permission_key) values ($1, $2, 'roles.manage'), ($1, $2, 'audit.export') on conflict do nothing`,
      [org.entityId, await roleId(org.entityId, "branch_manager")]);
    expect(await errorOf(asCommit(manager, (x) => x.query(`select public.ai_activity_exported($1, 1)`, [cid()])))).toBe("forbidden");
    expect(await errorOf(as(manager, (x) => x.query(`select public.ai_connections_list()`)))).toBe("forbidden");
    expect(await errorOf(asCommit(manager, (x) => x.query(`select public.ai_disconnect($1, null, 'all')`, [cid()])))).toBe("forbidden");
    const list = await as(org.adminId, async (x) => (await x.query(`select public.ai_connections_list() r`)).rows[0].r as unknown[]);
    expect(Array.isArray(list)).toBe(true);
  });
});

describe("profile menu entry (§22.6)", () => {
  it("the shell says AI Assistant when the role has the tick; the Super Admin always", async () => {
    const org = await makeOrg("aim");
    const desk = await makeUser(org, "front_desk");
    const flag = (u: string) => as(u, async (c) => (await c.query(`select public.app_shell_context() s`)).rows[0].s.user.ai_assistant as boolean);
    expect(await flag(org.adminId)).toBe(true);
    expect(await flag(desk)).toBe(false);
    const deskRole = await roleId(org.entityId, "front_desk");
    await tickRole(org, deskRole, true);
    expect(await flag(desk)).toBe(true);
    await tickRole(org, deskRole, false);
    expect(await flag(desk)).toBe(false);
  });
});
