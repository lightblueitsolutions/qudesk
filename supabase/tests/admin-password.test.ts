/** Passwords set by an admin (D-0135). */
import bcrypt from "bcryptjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, asCommit, cid, closeDb, db, errorOf, makeOrg, makeUser, roleId, SERVER_SECRET, type Org } from "./helpers";

let org: Org;
let hash: string;
beforeAll(async () => {
  org = await makeOrg("adminpw");
  hash = (await bcrypt.hash("Desk2026abc", 4)).replace(/^\$2b\$/, "$2a$");
});
afterAll(closeDb);

const newUser = async (pwHash: string | null, force: boolean) => {
  const short = cid().slice(0, 8);
  const role = await roleId(org.entityId, "front_desk");
  const r = await asCommit(org.adminId, (c) => c.query(`select public.create_user($1, $2, $3, $4, $5) r`, [cid(), {
    username: `pw_${short}`, full_name: "Test Person", email: `pw-${short}@example.test`,
    role_id: role, location_ids: [org.locationId],
  }, pwHash, force, SERVER_SECRET]));
  return r.rows[0].r.id as string;
};

describe("password on create", () => {
  it("holds only the hash for the provisioning job and signs in straight away when not forced", async () => {
    const id = await newUser(hash, false);
    const c = await db();
    const u = await c.query(`select status, force_password_reset from public.users where id = $1`, [id]);
    expect(u.rows[0]).toEqual({ status: "active", force_password_reset: false });
    const p = await c.query(`select password_hash from private.auth_provisioning where user_id = $1`, [id]);
    expect(p.rows[0].password_hash).toBe(hash);
    const cols = await c.query(`select password_hash from public.job_provisioning_pending(1) limit 0`);
    expect(cols.fields.map((f) => f.name)).toEqual(["password_hash"]);
    await c.query(`select public.job_provisioning_done($1, null)`, [id]);
    const after = await c.query(`select password_hash, done_at from private.auth_provisioning where user_id = $1`, [id]);
    expect(after.rows[0].password_hash).toBeNull();
    expect(after.rows[0].done_at).not.toBeNull();
  });

  it("keeps the first-sign-in change when forced, and always without a password", async () => {
    const c = await db();
    for (const [h, force] of [[hash, true], [null, false]] as const) {
      const id = await newUser(h, force);
      const u = await c.query(`select status, force_password_reset from public.users where id = $1`, [id]);
      expect(u.rows[0]).toEqual({ status: "invited", force_password_reset: true });
    }
  });

  it("refuses anything that is not a bcrypt hash, so a plain password is never stored", async () => {
    const short = cid().slice(0, 8);
    const err = await errorOf(as(org.adminId, async (c) => c.query(`select public.create_user($1, $2, 'Desk2026abc', false, $3)`, [cid(), {
      username: `pw_${short}`, full_name: "Test Person", email: `pw-${short}@example.test`,
      role_id: await roleId(org.entityId, "front_desk"), location_ids: [org.locationId],
    }, SERVER_SECRET])));
    expect(err).toBe("invalid_password");
  });

  it("audits that a password was set, with no hash in the row", async () => {
    const id = await newUser(hash, false);
    const r = await (await db()).query(`select diff from public.audit_logs where resource_id = $1 and action = 'users.password_set_by_admin'`, [id]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].diff).toEqual({ force_reset: false });
    const all = await (await db()).query(`select count(*)::int n from public.audit_logs where diff::text like '%$2a$%'`);
    expect(all.rows[0].n).toBe(0);
  });
});

describe("password on an existing account", () => {
  it("writes the hash into Supabase Auth and ends their other sessions", async () => {
    const id = await makeUser(org, "front_desk");
    const c = await db();
    await c.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${id}@example.test`]);
    await c.query(`select public.job_provisioning_done($1, null)`, [id]);
    await c.query(`insert into auth.sessions (user_id) values ($1)`, [id]);
    await asCommit(org.adminId, (x) => x.query(`select public.set_user_password($1, $2, $3, false, $4)`, [cid(), id, hash, SERVER_SECRET]));
    expect((await c.query(`select encrypted_password from auth.users where id = $1`, [id])).rows[0].encrypted_password).toBe(hash);
    expect((await c.query(`select count(*)::int n from auth.sessions where user_id = $1`, [id])).rows[0].n).toBe(0);
    expect((await c.query(`select force_password_reset from public.users where id = $1`, [id])).rows[0].force_password_reset).toBe(false);
  });

  it("queues the hash when the account is not created yet", async () => {
    const id = await newUser(null, true);
    await asCommit(org.adminId, (x) => x.query(`select public.set_user_password($1, $2, $3, true, $4)`, [cid(), id, hash, SERVER_SECRET]));
    const p = await (await db()).query(`select password_hash, done_at from private.auth_provisioning where user_id = $1`, [id]);
    expect(p.rows[0]).toEqual({ password_hash: hash, done_at: null });
  });

  it("is refused for your own account, without users.edit, and on a super admin by a manager", async () => {
    const desk = await makeUser(org, "front_desk");
    const manager = await makeUser(org, "branch_manager");
    const set = (who: string, target: string) => errorOf(as(who, (c) => c.query(`select public.set_user_password($1, $2, $3, true, $4)`, [cid(), target, hash, SERVER_SECRET])));
    expect(await set(org.adminId, org.adminId)).toBe("own_password");
    expect(await set(desk, manager)).toBe("forbidden");
    expect(await set(manager, org.adminId)).toBe("person_has_more_rights");
  });

  it("is not callable by anon", async () => {
    const r = await (await db()).query(`select has_function_privilege('anon', 'public.set_user_password(uuid, uuid, text, boolean, text)', 'execute') a,
      has_function_privilege('authenticated', 'private.apply_password_hash(uuid, text, uuid)', 'execute') b`);
    expect(r.rows[0]).toEqual({ a: false, b: false });
  });
});

describe("changing a username (D-0137)", () => {
  it("renames, keeps names unique across the product, and audits old and new", async () => {
    const a = await makeUser(org, "front_desk");
    const b = await makeUser(org, "front_desk");
    const bName = (await (await db()).query(`select username from public.users where id = $1`, [b])).rows[0].username;
    const rename = (who: string, id: string, name: string) => errorOf(as(who, (c) => c.query(`select public.rename_user($1, $2, $3)`, [cid(), id, name]), { commit: true }));
    expect(await rename(org.adminId, a, bName.toUpperCase())).toBe("username_taken");
    expect(await rename(org.adminId, a, "No Spaces")).toBe("invalid_username");
    const fresh = `rn_${cid().slice(0, 8)}`;
    expect(await rename(org.adminId, a, fresh)).toBe("no error");
    const c = await db();
    expect((await c.query(`select username from public.users where id = $1`, [a])).rows[0].username).toBe(fresh);
    const log = await c.query(`select diff from public.audit_logs where resource_id = $1 and action = 'users.renamed'`, [a]);
    expect(log.rows[0].diff.after).toBe(fresh);
    expect(await rename(b, a, `rn_${cid().slice(0, 8)}`)).toBe("forbidden");
  });
});

describe("behaviour limits on user creators (v6.1 §5.2)", () => {
  const create = (actor: string, pwHash: string | null, force: boolean) => {
    const short = cid().slice(0, 8);
    return roleId(org.entityId, "front_desk").then((role) => asCommit(actor, (c) => c.query(`select public.create_user($1, $2, $3, $4, $5) r`, [cid(), {
      username: `lim_${short}`, full_name: "Limit Test", email: `lim-${short}@example.test`, role_id: role, location_ids: [org.locationId],
    }, pwHash, force, SERVER_SECRET])));
  };

  it("refuses a typed password or a skipped forced change when the role holds the limit; a Super Admin is never limited", async () => {
    const c = await db();
    const managerRole = await roleId(org.entityId, "branch_manager");
    const manager = await makeUser(org, "branch_manager");
    // Without limits the manager may do both.
    await create(manager, hash, false);
    await c.query(`insert into public.role_permissions (entity_id, role_id, permission_key) values ($1, $2, 'users.no_skip_forced_change')`, [org.entityId, managerRole]);
    expect(await errorOf(create(manager, hash, false))).toBe("forbidden");
    await create(manager, hash, true);
    await c.query(`insert into public.role_permissions (entity_id, role_id, permission_key) values ($1, $2, 'users.no_admin_set_password')`, [org.entityId, managerRole]);
    expect(await errorOf(create(manager, hash, true))).toBe("forbidden");
    await create(manager, null, true); // the invite link route stays open
    const target = await newUser(null, true);
    expect(await errorOf(asCommit(manager, (x) => x.query(`select public.set_user_password($1, $2, $3, true, $4)`, [cid(), target, hash, SERVER_SECRET])))).toBe("forbidden");
    // The Super Admin holds every key, limits included, and is never limited.
    await create(org.adminId, hash, false);
    await c.query(`delete from public.role_permissions where role_id = $1 and permission_key like 'users.no_%'`, [managerRole]);
  });
});
