import { randomUUID } from "node:crypto";
import { Client } from "pg";

export { SERVER_SECRET } from "./global-setup";

let client: Client | null = null;

/** One connection as the superuser (the migration owner) for setup and inspection. */
export async function db(): Promise<Client> {
  if (!client) {
    client = new Client({ connectionString: process.env.QD_TEST_DATABASE_URL ?? "postgres://postgres@localhost:54329/qudesk_test" });
    await client.connect();
  }
  return client;
}

export async function closeDb() {
  await client?.end();
  client = null;
}

/**
 * Runs fn inside a transaction as a Supabase role with the given JWT subject, then rolls
 * back unless commit is true. Mirrors what PostgREST does per request.
 */
export async function as<T>(
  sub: string | null,
  fn: (c: Client) => Promise<T>,
  opts: { role?: "authenticated" | "anon" | "service_role"; commit?: boolean } = {},
): Promise<T> {
  const c = await db();
  await c.query("begin");
  try {
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(sub ? { sub, role: opts.role ?? "authenticated" } : { role: "anon" })]);
    await c.query(`set local role ${opts.role ?? (sub ? "authenticated" : "anon")}`);
    const out = await fn(c);
    await c.query(opts.commit ? "commit" : "rollback");
    return out;
  } catch (e) {
    await c.query("rollback");
    throw e;
  }
}

/** Calls fn as the user and commits. */
export const asCommit = <T>(sub: string, fn: (c: Client) => Promise<T>) => as(sub, fn, { commit: true });

export const cid = () => randomUUID();

/** Error code from a QD:<code> exception, or the raw message. */
export async function errorOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const m = (e as Error).message;
    return m.startsWith("QD:") ? m.slice(3) : m;
  }
  return "no error";
}

export interface Org { entityId: string; adminId: string; locationId: string; orgNumber: string }

let productAdmin: string | null = null;

export async function ensureProductAdmin(): Promise<string> {
  if (productAdmin) return productAdmin;
  const c = await db();
  const id = randomUUID();
  await c.query(
    `insert into public.platform_admins (user_id, username, full_name, email) values ($1, $2, 'Platform Tester', $3)`,
    [id, `pa_${id.slice(0, 8)}`, `pa-${id.slice(0, 8)}@example.test`],
  );
  productAdmin = id;
  return id;
}

export async function planId(): Promise<string> {
  const c = await db();
  const r = await c.query(`select id from public.plans where name = 'Test plan'`);
  if (r.rows[0]) return r.rows[0].id;
  const ins = await c.query(
    `insert into public.plans (name, price_per_location_month, included_users, included_counters, included_displays)
     values ('Test plan', 0, 50, 50, 10) returning id`,
  );
  return ins.rows[0].id;
}

/** Onboards a synthetic organisation through the real platform function. */
export async function makeOrg(tag: string, extra: Record<string, unknown> = {}): Promise<Org> {
  const pa = await ensureProductAdmin();
  const plan = await planId();
  const short = randomUUID().slice(0, 6);
  const res = await asCommit(pa, (c) =>
    c.query(`select public.platform_create_organisation($1, $2) as r`, [cid(), {
      name: `Test Org ${tag}`, slug: `test-${tag}-${short}`.toLowerCase(), plan_id: plan,
      location: { name: "Main", location_code: "01" },
      admin: { username: `adm_${tag}_${short}`.toLowerCase(), full_name: "Test Admin", email: `adm-${tag}-${short}@example.test` },
      ...extra,
    }]),
  );
  const r = res.rows[0].r;
  // The provisioning job would create the auth user; tests mark the user active directly.
  await (await db()).query(`update public.users set status = 'active' where id = $1`, [r.user_id]);
  return { entityId: r.entity_id, adminId: r.user_id, locationId: r.location_id, orgNumber: r.org_number };
}

export async function roleId(entityId: string, templateKey: string): Promise<string> {
  const r = await (await db()).query(`select id from public.roles where entity_id = $1 and template_key = $2`, [entityId, templateKey]);
  return r.rows[0].id;
}

/** Creates an active user with a template role, through create_user as the org's admin. */
export async function makeUser(org: Org, templateKey: string, locationIds: string[] = [org.locationId]): Promise<string> {
  const short = randomUUID().slice(0, 8);
  const role = await roleId(org.entityId, templateKey);
  const res = await asCommit(org.adminId, (c) =>
    c.query(`select public.create_user($1, $2) as r`, [cid(), {
      username: `u_${short}`, full_name: "Test User", email: `u-${short}@example.test`, role_id: role, location_ids: locationIds,
    }]),
  );
  const id = res.rows[0].r.id as string;
  await (await db()).query(`update public.users set status = 'active' where id = $1`, [id]);
  return id;
}

/**
 * A fixed-offset zone where the local time is now within 30 minutes of noon, with the
 * business day starting at midnight. Tests that build a shift "today" from 04:00 to 23:30
 * use it so they do not depend on the hour the suite runs (D-0104).
 */
export async function useNoonZone(locationId: string): Promise<{ zone: string; before: { time_zone: string | null; day_start_hour: number } }> {
  const offset = Math.max(-11, Math.min(12, 12 - new Date().getUTCHours()));
  const zone = offset === 0 ? "Etc/GMT" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
  const c = await db();
  const before = (await c.query(`select time_zone, day_start_hour from public.locations where id = $1`, [locationId])).rows[0];
  await c.query(`update public.locations set time_zone = $2, day_start_hour = 0 where id = $1`, [locationId, zone]);
  return { zone, before };
}

/** Runs fn with exactly these JWT claims (session_id, client_id, ...) as `authenticated`, then rolls back. */
export async function asClaims<T>(claims: Record<string, unknown>, fn: (c: Client) => Promise<T>): Promise<T> {
  const c = await db();
  await c.query("begin");
  try {
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: "authenticated", ...claims })]);
    await c.query("set local role authenticated");
    return await fn(c);
  } finally {
    await c.query("rollback");
  }
}
