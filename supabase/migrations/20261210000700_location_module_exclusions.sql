-- Modules per user AND per location, stored as exclusions (LBIT General Instructions v4.1 §6.4;
-- owner-approved audit item 11; decision-log D-0150).
--
-- The role is the ceiling. For each location a user works at, every module their role touches
-- is on unless it was unticked there; an untick is one row here. A later change to the role
-- flows to its users except where a module was excluded. A restriction never adds access.
--
-- Effective permission:
--   * at a location: role permission, minus modules excluded at that location;
--   * for organisation-wide checks: role permission whose module is on at one or more of the
--     user's locations.
-- Every write that checks a permission and then a location (require_permission, then
-- require_location / record_location) is refused when the permission's module is excluded at
-- that location. The shell's permission list is the current location's.
--
-- The per-user, organisation-wide user_modules table (D-0138) is migrated and removed: a
-- module that was off for a user becomes excluded at each of their locations.

create table public.user_location_module_exclusions (
  entity_id uuid not null references public.entities (id),
  user_id uuid not null references public.users (id),
  location_id uuid not null references public.locations (id),
  module_key text not null check (module_key = any (private.module_keys())),
  created_at timestamptz not null default now(),
  primary key (user_id, location_id, module_key)
);
create index user_location_module_exclusions_entity_idx on public.user_location_module_exclusions (entity_id, user_id);
alter table public.user_location_module_exclusions enable row level security;
create policy user_location_module_exclusions_read on public.user_location_module_exclusions for select to authenticated
  using (entity_id = (select private.current_entity_id())
         and (user_id = (select auth.uid()) or (select private.has_permission('users.view'))));
grant select on public.user_location_module_exclusions to authenticated;

insert into public.user_location_module_exclusions (entity_id, user_id, location_id, module_key)
select u.entity_id, u.id, l.id, m
from public.users u
join public.roles r on r.id = u.role_id and r.tier = 2
join public.locations l on l.entity_id = u.entity_id and l.deleted_at is null
cross join unnest(private.module_keys()) m
where (r.location_scope = 'all' or exists (select 1 from public.user_locations ul where ul.user_id = u.id and ul.location_id = l.id))
  and not exists (select 1 from public.user_modules um where um.user_id = u.id and um.module_key = m)
on conflict do nothing;

drop trigger users_modules_default on public.users;
drop function private.user_modules_default();
drop function public.set_user_modules(uuid, uuid, text[]);
drop table public.user_modules;

-- ---------------------------------------------------------------- effective permissions
create or replace function private.module_excluded(p_user uuid, p_location uuid, p_module text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_module is not null and exists (select 1 from public.user_location_module_exclusions x
    where x.user_id = p_user and x.location_id = p_location and x.module_key = p_module)
$$;

-- Organisation-wide: the module is on at one or more of the user's locations.
create or replace function private.my_permissions()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select case when (select private.is_super_admin()) then
      (select array_agg(key) from public.permission_catalogue)
    else
      coalesce((select array_agg(rp.permission_key)
        from public.users u
        join public.role_permissions rp on rp.role_id = u.role_id
        join public.roles r on r.id = u.role_id and r.deleted_at is null
        where u.id = (select auth.uid()) and u.entity_id = (select private.current_entity_id())
          and (private.permission_module(rp.permission_key) is null
               or exists (select 1 from unnest(private.my_location_ids()) l
                          where not private.module_excluded(u.id, l, private.permission_module(rp.permission_key))))), '{}'::text[])
    end
$$;

-- At one location.
create or replace function private.my_permissions_at(p_location uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_location is null then private.my_permissions()
    else array(select k from unnest(private.my_permissions()) k
      where not private.module_excluded((select auth.uid()), p_location, private.permission_module(k))) end
$$;

-- require_permission remembers the module it checked, for require_location below.
create or replace function private.require_permission(p_key text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v uuid := private.require_entity();
begin
  if not private.has_permission(p_key) then perform private.fail('forbidden', p_key); end if;
  perform set_config('qd.checked_module', coalesce(private.permission_module(p_key), ''), true);
  return v;
end;
$$;

create or replace function private.require_location(p_location uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v uuid := private.require_entity();
  v_module text := nullif(current_setting('qd.checked_module', true), '');
begin
  if p_location is null or not (p_location = any (private.my_location_ids())) then
    perform private.fail('location_forbidden');
  end if;
  if v_module is not null and private.module_excluded((select auth.uid()), p_location, v_module) then
    perform private.fail('module_excluded', v_module);
  end if;
  return v;
end;
$$;

create or replace function private.require_locations(p_locations uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_module text := nullif(current_setting('qd.checked_module', true), '');
begin
  if exists (select 1 from unnest(coalesce(p_locations, '{}')) l where not (l = any (private.my_location_ids()))) then
    perform private.fail('location_forbidden');
  end if;
  if v_module is not null and exists (select 1 from unnest(coalesce(p_locations, '{}')) l
      where private.module_excluded((select auth.uid()), l, v_module)) then
    perform private.fail('module_excluded', v_module);
  end if;
end;
$$;

-- ---------------------------------------------------------------- setting them
-- Replaces a user's exclusions at one location. Same reach as editing the user.
create or replace function public.set_user_location_modules(p_client_event_id uuid, p_user_id uuid, p_location_id uuid, p_excluded text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('users.edit'); v_prior jsonb; v_off text[] := coalesce(p_excluded, '{}');
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_user_location_modules');
  if v_prior is not null then return v_prior; end if;
  perform private.require_manageable_user(v_entity, p_user_id);
  if not exists (select 1 from public.locations where id = p_location_id and entity_id = v_entity and deleted_at is null)
     or not (p_location_id = any (private.my_location_ids())) then
    perform private.fail('location_forbidden');
  end if;
  if exists (select 1 from unnest(v_off) m where not (m = any (private.module_keys()))) then perform private.fail('invalid_setting'); end if;
  delete from public.user_location_module_exclusions where user_id = p_user_id and location_id = p_location_id and not (module_key = any (v_off));
  insert into public.user_location_module_exclusions (entity_id, user_id, location_id, module_key)
  select v_entity, p_user_id, p_location_id, m from unnest(v_off) m on conflict do nothing;
  perform private.audit(v_entity, 'users.modules_set', 'user', p_user_id::text,
    jsonb_build_object('location_id', p_location_id, 'excluded', to_jsonb(v_off)), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'set_user_location_modules', jsonb_build_object('ok', true));
end;
$$;
revoke execute on function public.set_user_location_modules(uuid, uuid, uuid, text[]) from public, anon;
grant execute on function public.set_user_location_modules(uuid, uuid, uuid, text[]) to authenticated;

revoke all on function private.module_excluded(uuid, uuid, text) from public, anon, authenticated;
revoke all on function private.my_permissions_at(uuid) from public, anon, authenticated;

-- The shell lists the permissions at the current location. Same function as 20261210000500 otherwise.
create or replace function public.app_shell_context(p_location_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_entity uuid := (select private.current_entity_id());
  u public.users;
  e public.entities;
  v_locs uuid[];
  v_loc uuid;
  v_labels jsonb;
  v_pa public.platform_admins;
begin
  if v_uid is null then return null; end if;
  if v_entity is null then
    select * into v_pa from public.platform_admins where user_id = v_uid and active;
    if v_pa.user_id is null then return jsonb_build_object('kind', 'none'); end if;
    return jsonb_build_object('kind', 'product_admin',
      'user', jsonb_build_object('id', v_pa.user_id, 'full_name', v_pa.full_name, 'username', v_pa.username),
      'labels', (select jsonb_object_agg(l.key, jsonb_build_array(l.singular, l.plural)) from public.labels l where l.entity_id is null));
  end if;

  select * into u from public.users where id = v_uid;
  select * into e from public.entities where id = v_entity;
  v_locs := private.my_location_ids();
  v_loc := case
    when p_location_id = any (v_locs) then p_location_id
    when u.last_location_id = any (v_locs) then u.last_location_id
    else (select l.id from public.locations l where l.id = any (v_locs) order by l.location_code limit 1) end;

  select jsonb_object_agg(x.key, jsonb_build_array(x.singular, x.plural)) into v_labels from (
    select distinct on (l.key) l.key, l.singular, l.plural from public.labels l
    where l.language = 'en' and (l.entity_id is null
      or (l.entity_id = v_entity and (l.location_id is null or l.location_id = v_loc)))
    order by l.key, (l.location_id is not null) desc, (l.entity_id is not null) desc) x;

  return jsonb_build_object(
    'kind', 'tenant',
    'user', jsonb_build_object('id', u.id, 'full_name', u.full_name, 'username', u.username, 'employee_id', u.employee_id,
      'avatar_path', u.avatar_path, 'theme', u.theme, 'landing_page', u.landing_page, 'status', u.status,
      'force_password_reset', u.force_password_reset,
      'role_name', (select r.name from public.roles r where r.id = u.role_id)),
    'entity', jsonb_build_object('id', e.id, 'org_number', e.org_number, 'slug', e.slug, 'name', e.name,
      'location_word', e.location_word, 'location_word_plural', e.location_word_plural, 'theme_colour', e.theme_colour,
      'logo_path', e.logo_path, 'default_country', e.default_country, 'default_country_code', e.default_country_code,
      'setup_completed', e.setup_completed_at is not null),
    'is_super_admin', private.is_super_admin(),
    'permissions', to_jsonb(case when private.is_super_admin() then private.my_permissions() else private.my_permissions_at(v_loc) end),
    'locations', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'code', l.location_code, 'name', l.name, 'short_name', l.short_name,
        'time_zone', coalesce(l.time_zone, e.default_time_zone), 'time_format', coalesce(l.time_format, e.default_time_format),
        'date_format', coalesce(l.date_format, e.default_date_format), 'country', coalesce(l.country, e.default_country),
        'country_code', coalesce(l.country_code, e.default_country_code), 'day_start_hour', l.day_start_hour)
      order by l.location_code) from public.locations l where l.id = any (v_locs)), '[]'),
    'location_id', v_loc,
    'labels', coalesce(v_labels, '{}'),
    'clock', jsonb_build_object(
      'show', private.setting_value(v_entity, 'clock.show', v_loc),
      'seconds', private.setting_value(v_entity, 'clock.seconds', v_loc),
      'date', private.setting_value(v_entity, 'clock.date', v_loc)),
    'unread_notifications', (select count(*) from public.notifications n where n.user_id = v_uid and n.read_at is null and n.expires_at > now()));
end;
$$;
