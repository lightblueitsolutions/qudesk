-- v6 §13.3 cure C3 (rule A2): the scalar helpers that row-level security policies call are
-- SECURITY DEFINER with a fixed search_path, so as LANGUAGE sql Postgres cannot inline them
-- and plans them again on every call. The same queries, unchanged, now run as plpgsql, which
-- caches the plan. `limit 1` is added where one row is expected (the user id is the key).
-- CREATE OR REPLACE keeps each function's owner and grants. Equivalence with the old SQL
-- for every user, permission key and location is tested in policy-helpers.test.ts.

create or replace function private.current_entity_id()
returns uuid language plpgsql stable security definer set search_path = '' as $$
begin
  return (
    select u.entity_id
    from public.users u
    join public.entities e on e.id = u.entity_id
    where u.id = (select auth.uid())
      and u.status in ('active', 'invited')
      and e.status = 'active'
    limit 1);
end;
$$;

create or replace function private.is_super_admin()
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  return coalesce((
    select r.tier = 1
    from public.users u join public.roles r on r.id = u.role_id
    where u.id = (select auth.uid()) and u.status in ('active', 'invited')
    limit 1), false);
end;
$$;

create or replace function private.is_product_admin()
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (
    select 1 from public.platform_admins pa
    where pa.user_id = (select auth.uid()) and pa.active);
end;
$$;

create or replace function private.has_all_locations()
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  return coalesce((
    select r.tier = 1 or r.location_scope = 'all'
    from public.users u join public.roles r on r.id = u.role_id and r.deleted_at is null
    where u.id = (select auth.uid()) and u.status in ('active', 'invited')
    limit 1), false);
end;
$$;

create or replace function private.my_location_ids()
returns uuid[] language plpgsql stable security definer set search_path = '' as $$
begin
  return coalesce(
    case when (select private.has_all_locations()) then
      (select array_agg(l.id) from public.locations l
        where l.entity_id = (select private.current_entity_id()) and l.deleted_at is null)
    else
      (select array_agg(ul.location_id) from public.user_locations ul
        join public.locations l on l.id = ul.location_id and l.deleted_at is null
        where ul.user_id = (select auth.uid()) and ul.entity_id = (select private.current_entity_id()))
    end,
    '{}'::uuid[]);
end;
$$;

create or replace function private.my_permissions()
returns text[] language plpgsql stable security definer set search_path = '' as $$
begin
  -- reports.all stands for every report key, including reports added later (D-0151).
  -- A user with no module exclusions (the usual case) skips the per-location check.
  return case when (select private.is_super_admin()) then
      (select array_agg(key) from public.permission_catalogue)
    else (
      select case when 'reports.all' = any (s.k)
          then array(select x from unnest(s.k) x union select c.key from public.permission_catalogue c where c.key like 'reports.%.%')
          else s.k end
      from (
        select coalesce(array_agg(rp.permission_key), '{}'::text[]) as k
        from public.users u
        join public.role_permissions rp on rp.role_id = u.role_id
        join public.roles r on r.id = u.role_id and r.deleted_at is null
        where u.id = (select auth.uid()) and u.entity_id = (select private.current_entity_id())
          and (not exists (select 1 from public.user_location_module_exclusions x where x.user_id = u.id)
               or private.permission_module(rp.permission_key) is null
               or exists (select 1 from unnest(private.my_location_ids()) l
                          where not private.module_excluded(u.id, l, private.permission_module(rp.permission_key))))
      ) s)
    end;
end;
$$;

create or replace function private.has_permission(p_key text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  return p_key = any (private.my_permissions());
end;
$$;

create or replace function private.my_realtime_topics()
returns text[] language plpgsql stable security definer set search_path = '' as $$
begin
  return (
    with locs as (select unnest(coalesce(private.my_location_ids(), '{}'::uuid[])) id)
    select coalesce(array_agg(t), '{}') from (
      select 'entity:' || private.current_entity_id() t where private.current_entity_id() is not null
      union all select 'location:' || id || ':frontdesk' from locs
      union all select 'queue:' || q.id from public.queues q where q.location_id in (select id from locs)
      union all select 'hall:' || h.id from public.halls h where h.location_id in (select id from locs)
      union all select 'counter:' || c.id from public.counters c where c.location_id in (select id from locs)
      union all select 'pipeline:' || p.id from public.pipelines p where p.location_id in (select id from locs)
    ) x);
end;
$$;
