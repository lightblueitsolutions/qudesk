/** v6.1 §22 AI connector: switches, the gate, ending connections, audit (D-0212..D-0216). */
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asClaims, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, roleId, SERVER_SECRET, type Org, withAiProof } from "./helpers";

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
const setTenant = (org: Org, on: boolean) => asCommit(org.adminId, (c) => c.query(`select public.set_ai_assistant_access($1, $2)`, [cid(), on]));

describe("defaults (§22.9)", () => {
  it("a new organisation starts with AI assistant access Off", async () => {
    expect((await q(`select ai_assistant_on from public.entities where id = $1`, [a.entityId]))[0].ai_assistant_on).toBe(false);
  });
  it("only the Super Admin role may connect by default, also for a new role", async () => {
    const roles = await q(`select tier, ai_assistant from public.roles where entity_id = $1`, [a.entityId]);
    expect(roles.filter((r) => r.tier === 1).every((r) => r.ai_assistant)).toBe(true);
    expect(roles.filter((r) => r.tier !== 1).every((r) => !r.ai_assistant)).toBe(true);
    const r = await q(`insert into public.roles (entity_id, name, tier) values ($1, 'Copy of something', 2) returning ai_assistant`, [a.entityId]);
    expect(r[0].ai_assistant).toBe(false);
  });
});

describe("connecting (§22.2)", () => {
  it("refuses in plain reasons, and records each refusal", async () => {
    const app = await newApp("Claude");
    expect(await open(staff, app)).toMatchObject({ ok: false, reason: "tenant_off" });
    await setTenant(a, true);
    expect(await open(staff, app)).toMatchObject({ ok: false, reason: "role_off" });
    const refused = await q(`select diff from public.audit_logs where entity_id = $1 and action = 'ai.refused' and actor_user_id = $2`, [a.entityId, staff]);
    expect(refused.map((r) => r.diff.reason)).toEqual(expect.arrayContaining(["tenant_off", "role_off"]));
  });
  it("only the server may open a connection", async () => {
    expect(await errorOf(as(null, (c) => c.query(`select public.ai_connection_open('wrong', $1, $2)`, [staff, randomUUID()])))).toBe("forbidden");
  });
});

describe("the gate", () => {
  it("a token for an app the user never allowed on the connect page gets nothing", async () => {
    await setTenant(a, true);
    const app = await newApp("Unknown app");
    const t = await aiToken(a.adminId, app);
    expect(await entityOf(t)).toBeNull();
    expect(await errorOf(asAi(t, (c) => c.query(`select public.my_ai_state()`)))).toBe("not_signed_in");
  });

  it("an allowed connection sees its own organisation only (tenant walls)", async () => {
    await setTenant(a, true);
    const app = await newApp("Claude");
    expect((await open(a.adminId, app)).ok).toBe(true);
    const t = await aiToken(a.adminId, app);
    expect(await entityOf(t)).toBe(a.entityId);
    const seen = await asAi(t, async (c) => (await c.query(`select entity_id from public.locations`)).rows.map((r) => r.entity_id));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((e) => e === a.entityId)).toBe(true);
    expect(await asAi(t, async (c) => (await c.query(`select count(*)::int n from public.locations where entity_id = $1`, [b.entityId])).rows[0].n)).toBe(0);
  });

  it("switch Off, role No, user inactive, Disconnect: each stops the token at once", async () => {
    const role = await roleId(a.entityId, "front_desk");
    const user = await makeUser(a, "front_desk");
    await asCommit(a.adminId, (c) => c.query(`select public.set_role_ai_assistant($1, $2, true)`, [cid(), role]));

    const connect = async () => {
      await setTenant(a, true);
      const app = await newApp("ChatGPT");
      expect((await open(user, app)).ok).toBe(true);
      const t = await aiToken(user, app);
      expect(await entityOf(t)).toBe(a.entityId);
      return { app, t };
    };

    let c1 = await connect();
    await setTenant(a, false);
    expect(await entityOf(c1.t)).toBeNull();
    expect(await errorOf(asAi(c1.t, (c) => c.query(`select public.ai_tool_begin()`)))).toBe("ai_access_ended");
    expect((await q(`select count(*)::int n from auth.sessions where id = $1`, [c1.t.session_id]))[0].n).toBe(0);
    expect((await q(`select revoked_at from auth.oauth_consents where user_id = $1 and client_id = $2`, [user, c1.app]))[0].revoked_at).not.toBeNull();
    // Turning it back On does not bring connections back.
    await setTenant(a, true);
    expect(await entityOf(c1.t)).toBeNull();

    c1 = await connect();
    await asCommit(a.adminId, (c) => c.query(`select public.set_role_ai_assistant($1, $2, false)`, [cid(), role]));
    expect(await entityOf(c1.t)).toBeNull();
    await asCommit(a.adminId, (c) => c.query(`select public.set_role_ai_assistant($1, $2, true)`, [cid(), role]));

    c1 = await connect();
    await q(`update public.users set status = 'suspended' where id = $1`, [user]);
    expect(await entityOf(c1.t)).toBeNull();
    await q(`update public.users set status = 'active' where id = $1`, [user]);

    c1 = await connect();
    const id = (await q(`select id from private.ai_connections where user_id = $1 and client_id = $2 and ended_at is null`, [user, c1.app]))[0].id;
    await asCommit(user, (c) => c.query(`select public.ai_disconnect($1, $2)`, [cid(), id]));
    expect(await entityOf(c1.t)).toBeNull();
  });

  it("a change through the AI needs the role's permission, and is marked via AI assistant", async () => {
    await setTenant(a, true);
    const role = await roleId(a.entityId, "front_desk");
    await asCommit(a.adminId, (c) => c.query(`select public.set_role_ai_assistant($1, $2, true)`, [cid(), role]));
    const app = await newApp("Claude");
    expect((await open(staff, app)).ok).toBe(true);
    const t = await aiToken(staff, app);
    expect(await errorOf(asAi(t, (c) => c.query(`select public.save_tag($1, null, $2)`, [cid(), { name: "AI tag" }])))).toBe("forbidden");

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
    await setTenant(a, true);
    const app = await newApp("Claude");
    await open(a.adminId, app);
    const t = await aiToken(a.adminId, app);
    expect(await errorOf(asAi(t, (c) => c.query(`select public.set_ai_assistant_access($1, false)`, [cid()])))).toBe("not_through_ai");
  });
});

describe("two AI apps for one user (§22.6)", () => {
  it("show as two connections, disconnect one by one, and Disconnect all / My AI access end both", async () => {
    await setTenant(a, true);
    const user = await makeUser(a, "branch_manager");
    const bm = await roleId(a.entityId, "branch_manager");
    await asCommit(a.adminId, (c) => c.query(`select public.set_role_ai_assistant($1, $2, true)`, [cid(), bm]));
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
    await asCommit(user, (c) => c.query(`select public.set_my_ai_access($1, false)`, [cid()]));
    expect((await as(user, async (c) => (await c.query(`select public.my_ai_state() r`)).rows[0].r)).connections).toEqual([]);
    expect(await open(user, claude)).toMatchObject({ ok: false, reason: "user_off" });
  });
});

describe("AI Activity (§22.7)", () => {
  it("a user sees only their own; ai_assistant.view sees everyone's", async () => {
    await setTenant(a, true);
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
});

describe("profile menu entry (§22.6)", () => {
  it("the shell says AI Assistant only when the organisation and the role both allow it", async () => {
    const org = await makeOrg("aim");
    const desk = await makeUser(org, "front_desk");
    const flag = (u: string) => as(u, async (c) => (await c.query(`select public.app_shell_context() s`)).rows[0].s.user.ai_assistant as boolean);
    expect(await flag(org.adminId)).toBe(false);
    await setTenant(org, true);
    expect(await flag(org.adminId)).toBe(true);
    expect(await flag(desk)).toBe(false);
    const deskRole = await roleId(org.entityId, "front_desk");
    await asCommit(org.adminId, (c) => c.query(`select public.set_role_ai_assistant($1, $2, true)`, [cid(), deskRole]));
    expect(await flag(desk)).toBe(true);
  });
});
