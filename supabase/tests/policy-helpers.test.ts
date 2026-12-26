/**
 * v6 §13.3 A7 / cure C3: the policy helpers were rewritten from LANGUAGE sql to plpgsql
 * (migration 20261212000400). This proves the new functions give exactly the answers of
 * the old SQL, for every user in the database (every role, both organisations, a user in
 * two locations, a user with a module exclusion), every permission key and no user at all.
 * The old definitions are copied below as session-temporary functions, with the rule of
 * D-0280 added: a person who is invited or must change their password belongs to no
 * organisation yet, nor does one whose second step is still due (D-0287). Other test files leave such people behind, so this compares them too.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, db, makeOrg, makeUser, signedIn, type Org } from "./helpers";

const OLD = `
create function pg_temp.current_entity_id() returns uuid language sql stable as $f$
  select u.entity_id from public.users u join public.entities e on e.id = u.entity_id
  where u.id = (select auth.uid()) and u.status = 'active' and not u.force_password_reset and e.status = 'active'
    and not private.second_step_due(u.id, nullif((select auth.jwt()) ->> 'session_id', '')::uuid) $f$;
create function pg_temp.is_super_admin() returns boolean language sql stable as $f$
  select coalesce((select r.tier = 1 from public.users u join public.roles r on r.id = u.role_id
    where u.id = (select auth.uid()) and u.entity_id = (select pg_temp.current_entity_id())), false) $f$;
-- Since D-0363 a Product Admin signs in only at the console, so here nobody is one.
create function pg_temp.is_product_admin() returns boolean language sql stable as $f$ select false $f$;
create function pg_temp.has_all_locations() returns boolean language sql stable as $f$
  select coalesce((select r.tier = 1 or r.location_scope = 'all'
    from public.users u join public.roles r on r.id = u.role_id and r.deleted_at is null
    where u.id = (select auth.uid()) and u.entity_id = (select pg_temp.current_entity_id())), false) $f$;
create function pg_temp.my_location_ids() returns uuid[] language sql stable as $f$
  select coalesce(case when (select pg_temp.has_all_locations()) then
      (select array_agg(l.id) from public.locations l where l.entity_id = (select pg_temp.current_entity_id()) and l.deleted_at is null)
    else
      (select array_agg(ul.location_id) from public.user_locations ul join public.locations l on l.id = ul.location_id and l.deleted_at is null
        where ul.user_id = (select auth.uid()) and ul.entity_id = (select pg_temp.current_entity_id()))
    end, '{}'::uuid[]) $f$;
create function pg_temp.my_permissions() returns text[] language sql stable as $f$
  select case when (select pg_temp.is_super_admin()) then (select array_agg(key) from public.permission_catalogue)
    else (select case when 'reports.all' = any (s.k)
          then array(select x from unnest(s.k) x union select c.key from public.permission_catalogue c where c.key like 'reports.%.%')
          else s.k end
      from (select coalesce(array_agg(rp.permission_key), '{}'::text[]) as k
        from public.users u join public.role_permissions rp on rp.role_id = u.role_id
        join public.roles r on r.id = u.role_id and r.deleted_at is null
        where u.id = (select auth.uid()) and u.entity_id = (select pg_temp.current_entity_id())
          and (not exists (select 1 from public.user_location_module_exclusions x where x.user_id = u.id)
               or private.permission_module(rp.permission_key) is null
               or exists (select 1 from unnest(pg_temp.my_location_ids()) l
                          where not private.module_excluded(u.id, l, private.permission_module(rp.permission_key))))) s)
    end $f$;
create function pg_temp.my_realtime_topics() returns text[] language sql stable as $f$
  with locs as (select unnest(coalesce(pg_temp.my_location_ids(), '{}'::uuid[])) id)
  select coalesce(array_agg(t), '{}') from (
    select 'entity:' || pg_temp.current_entity_id() t where pg_temp.current_entity_id() is not null
    union all select 'location:' || id || ':frontdesk' from locs
    union all select 'queue:' || q.id from public.queues q where q.location_id in (select id from locs)
    union all select 'hall:' || h.id from public.halls h where h.location_id in (select id from locs)
    union all select 'counter:' || c.id from public.counters c where c.location_id in (select id from locs)
    union all select 'pipeline:' || p.id from public.pipelines p where p.location_id in (select id from locs)
  ) x $f$;
`;

const COMPARE = `
  select
    pg_temp.current_entity_id() is not distinct from private.current_entity_id() as entity,
    pg_temp.is_super_admin() = private.is_super_admin() as super_admin,
    pg_temp.is_product_admin() = private.is_product_admin() as product_admin,
    pg_temp.has_all_locations() = private.has_all_locations() as all_locations,
    (select array_agg(x order by x) from unnest(pg_temp.my_location_ids()) x) is not distinct from
      (select array_agg(x order by x) from unnest(private.my_location_ids()) x) as locations,
    (select array_agg(x order by x) from unnest(pg_temp.my_permissions()) x) is not distinct from
      (select array_agg(x order by x) from unnest(private.my_permissions()) x) as permissions,
    (select bool_and((c.key = any (coalesce((select pg_temp.my_permissions()), '{}'))) = private.has_permission(c.key)) from public.permission_catalogue c) as has_permission,
    (select array_agg(x order by x) from unnest(pg_temp.my_realtime_topics()) x) is not distinct from
      (select array_agg(x order by x) from unnest(private.my_realtime_topics()) x) as topics`;

let a: Org;

beforeAll(async () => {
  a = await makeOrg("helpers-a");
  await makeOrg("helpers-b");
  const c = await db();
  const second = (await c.query(`insert into public.locations (entity_id, location_code, name) values ($1, '02', 'Second') returning id`, [a.entityId])).rows[0].id as string;
  for (const t of ["branch_manager", "front_desk", "front_desk_queue", "provider", "touchpoint", "pipeline_entry", "pipeline_stage", "viewer"]) await makeUser(a, t);
  await makeUser(a, "provider", [a.locationId, second]);
  await makeUser(a, "front_desk", [second]);
  const excluded = await makeUser(a, "viewer", [a.locationId, second]);
  await c.query(`insert into public.user_location_module_exclusions (entity_id, user_id, location_id, module_key) values ($1, $2, $3, 'monitoring')`, [a.entityId, excluded, second]);
  await c.query(OLD);
});
afterAll(closeDb);

describe("policy helpers in plpgsql", () => {
  it("are plpgsql now", async () => {
    const r = await (await db()).query(`select p.proname, l.lanname from pg_proc p join pg_language l on l.oid = p.prolang join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'private' and p.proname = any($1)`, [["current_entity_id", "is_super_admin", "is_product_admin", "has_all_locations", "my_location_ids", "my_permissions", "has_permission", "my_realtime_topics"]]);
    expect(r.rows).toHaveLength(8);
    expect(r.rows.every((x) => x.lanname === "plpgsql")).toBe(true);
  });

  it("answer exactly as the old SQL for every user, every key and no user", async () => {
    const c = await db();
    const users = (await c.query(`select id from public.users union all select user_id from public.platform_admins`)).rows.map((r) => r.id as string);
    expect(users.length).toBeGreaterThan(12);
    const bad: string[] = [];
    for (const sub of [...users, null]) {
      await c.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify(sub ? await signedIn(sub) : { role: "anon" })]);
      const row = (await c.query(COMPARE)).rows[0] as Record<string, boolean>;
      for (const [k, ok] of Object.entries(row)) if (!ok) bad.push(`${sub ?? "anon"}:${k}`);
    }
    await c.query(`select set_config('request.jwt.claims', '', false)`);
    expect(bad).toEqual([]);
    // Every person all other test files left behind is compared for every permission, so the time
    // grows with the suite; a slow machine passed the usual 30 seconds. Nothing is left out for it.
  }, 120_000);
});
