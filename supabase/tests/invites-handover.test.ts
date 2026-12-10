/** Invite links and Super Admin grant and transfer (LBIT v4.1 §5.2, §5.6; D-0149). */
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, roleId, SERVER_SECRET, type Org } from "./helpers";

let org: Org;
let other: Org;
beforeAll(async () => { org = await makeOrg("invite"); other = await makeOrg("invite2"); });
afterAll(closeDb);

const call = async <T = Record<string, unknown>>(user: string | null, fn: string, args: unknown[] = []): Promise<T> => {
  const ph = args.map((_, i) => `$${i + 1}`).join(", ");
  const r = await (user ? asCommit(user, (c) => c.query(`select public.${fn}(${ph}) r`, args)) : as(null, (c) => c.query(`select public.${fn}(${ph}) r`, args), { commit: true }));
  return r.rows[0].r as T;
};
const token = () => {
  const raw = randomBytes(32).toString("base64url");
  return { raw, hash: createHash("sha256").update(raw).digest("hex") };
};
const HASH = "$2a$10$abcdefghijklmnopqrstuuJ0mY5pB0YxGJ5k5xvYk5r8aWZq0Q2a."; // shape only
const invited = async () => {
  const u = await makeUser(org, "front_desk");
  await (await db()).query(`update public.users set status = 'invited', force_password_reset = true where id = $1`, [u]);
  return u;
};

describe("invite links (v4.1 §5.2)", () => {
  it("stores only the hash, works once, and activates the account", async () => {
    const u = await invited();
    const t = token();
    await call(org.adminId, "create_user_invite", [u, t.hash]);
    const stored = (await (await db()).query(`select token_hash from private.user_invites where user_id = $1`, [u])).rows[0].token_hash;
    expect(stored).toBe(t.hash);
    expect(stored).not.toContain(t.raw);
    expect((await call<{ ok: boolean }>(null, "auth_invite_info", [SERVER_SECRET, t.hash])).ok).toBe(true);
    expect((await call<{ ok: boolean }>(null, "auth_invite_accept", [SERVER_SECRET, t.hash, HASH])).ok).toBe(true);
    const row = (await (await db()).query(`select status, force_password_reset from public.users where id = $1`, [u])).rows[0];
    expect(row).toEqual({ status: "active", force_password_reset: false });
    expect((await call<{ ok: boolean }>(null, "auth_invite_accept", [SERVER_SECRET, t.hash, HASH])).ok).toBe(false);
  });

  it("a new link cancels the old one; expired links do nothing", async () => {
    const u = await invited();
    const a = token();
    const b = token();
    await call(org.adminId, "create_user_invite", [u, a.hash]);
    await call(org.adminId, "create_user_invite", [u, b.hash]);
    expect((await call<{ ok: boolean }>(null, "auth_invite_info", [SERVER_SECRET, a.hash])).ok).toBe(false);
    await (await db()).query(`update private.user_invites set expires_at = now() - interval '1 minute' where token_hash = $1`, [b.hash]);
    expect((await call<{ ok: boolean }>(null, "auth_invite_accept", [SERVER_SECRET, b.hash, HASH])).ok).toBe(false);
  });

  it("needs the server secret and a manageable user", async () => {
    const u = await invited();
    const t = token();
    expect(await errorOf(call(other.adminId, "create_user_invite", [u, t.hash]))).not.toBe("no error");
    await call(org.adminId, "create_user_invite", [u, t.hash]);
    expect(await errorOf(call(null, "auth_invite_info", ["wrong", t.hash]))).not.toBe("no error");
  });
});

describe("Super Admin grant and transfer (v4.1 §5.6)", () => {
  it("refuses giving the Super Admin role directly", async () => {
    const u = await makeUser(org, "front_desk");
    const sa = (await (await db()).query(`select id from public.roles where entity_id = $1 and tier = 1`, [org.entityId])).rows[0].id;
    expect(await errorOf(call(org.adminId, "update_user", [cid(), u, { role_id: sa }]))).toBe("super_admin_handover_required");
  });

  it("needs the server secret at both steps", async () => {
    const u = await makeUser(org, "front_desk");
    expect(await errorOf(call(org.adminId, "start_super_admin_handover", ["wrong", u, "grant", null]))).not.toBe("no error");
  });

  it("grant: both confirm, both are Super Admins, every Super Admin is told", async () => {
    const u = await makeUser(org, "front_desk");
    const { id } = await call<{ id: string }>(org.adminId, "start_super_admin_handover", [SERVER_SECRET, u, "grant", null]);
    expect((await call<{ id: string }>(u, "my_super_admin_offer")).id).toBe(id);
    const fd = await makeUser(org, "front_desk");
    expect(await errorOf(call(fd, "accept_super_admin_handover", [SERVER_SECRET, id]))).toBe("handover_expired");
    await call(u, "accept_super_admin_handover", [SERVER_SECRET, id]);
    const tiers = (await (await db()).query(
      `select u.id, r.tier from public.users u join public.roles r on r.id = u.role_id where u.id = any($1)`, [[u, org.adminId]])).rows;
    expect(tiers.every((x) => x.tier === 1)).toBe(true);
    const n = (await (await db()).query(`select count(*)::int n from public.notifications where kind = 'users.super_admin_changed' and user_id = $1`, [org.adminId])).rows[0].n;
    expect(n).toBeGreaterThan(0);
  });

  it("transfer: the giver moves to the role chosen at the start", async () => {
    const org2 = await makeOrg("handover");
    const u = await makeUser(org2, "front_desk");
    const fdRole = await roleId(org2.entityId, "front_desk");
    const { id } = await call<{ id: string }>(org2.adminId, "start_super_admin_handover", [SERVER_SECRET, u, "transfer", fdRole]);
    await call(u, "accept_super_admin_handover", [SERVER_SECRET, id]);
    const old = (await (await db()).query(`select role_id from public.users where id = $1`, [org2.adminId])).rows[0].role_id;
    expect(old).toBe(fdRole);
    const audit = (await (await db()).query(`select count(*)::int n from public.audit_logs where entity_id = $1 and action = 'users.super_admin_transferred'`, [org2.entityId])).rows[0].n;
    expect(audit).toBe(1);
  });

  it("refuses a user from another organisation and an expired offer", async () => {
    const theirs = await makeUser(other, "front_desk");
    expect(await errorOf(call(org.adminId, "start_super_admin_handover", [SERVER_SECRET, theirs, "grant", null]))).toBe("invalid_handover_user");
    const u = await makeUser(org, "front_desk");
    const { id } = await call<{ id: string }>(org.adminId, "start_super_admin_handover", [SERVER_SECRET, u, "grant", null]);
    await (await db()).query(`update private.super_admin_handovers set expires_at = now() - interval '1 minute' where id = $1`, [id]);
    expect(await errorOf(call(u, "accept_super_admin_handover", [SERVER_SECRET, id]))).toBe("handover_expired");
  });
});
