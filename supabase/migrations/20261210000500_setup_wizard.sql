-- First-login setup wizard (LBIT General Instructions v4.1 §2.5; owner-approved audit item 15;
-- decision-log D-0148).
--
-- Until the organisation's setup is complete, its Super Admins open the setup page before any
-- module: organisation details, registered address, regional defaults, the location word,
-- the support desk, then the first location's contact details. Other users are not stopped.
-- Organisations that exist today start "not complete", so their Super Admin is asked once
-- for the details v4.1 added (support desk, address, location contact). The page keeps what
-- is already filled in.

alter table public.entities add column setup_completed_at timestamptz;

-- What is still missing, in the order the setup page asks for it.
create or replace function private.setup_missing(p_entity uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select array_remove(array[
    case when e.support_name is null or e.support_email is null or e.support_phone is null then 'support' end,
    case when e.address_line1 is null or e.city is null or e.address_country is null then 'address' end,
    case when not exists (select 1 from public.locations l where l.entity_id = e.id and l.deleted_at is null
      and l.phone is not null and l.email is not null) then 'location_contact' end
  ], null)
  from public.entities e where e.id = p_entity
$$;
revoke all on function private.setup_missing(uuid) from public, anon, authenticated;

create or replace function public.setup_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity();
begin
  if not private.is_super_admin() then perform private.fail('forbidden'); end if;
  return jsonb_build_object(
    'completed_at', (select setup_completed_at from public.entities where id = v_entity),
    'missing', to_jsonb(private.setup_missing(v_entity)));
end;
$$;
revoke all on function public.setup_status() from public, anon;
grant execute on function public.setup_status() to authenticated;

create or replace function public.complete_setup(p_client_event_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_entity();
  v_prior jsonb;
  v_missing text[];
begin
  if not private.is_super_admin() then perform private.fail('forbidden'); end if;
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'complete_setup');
  if v_prior is not null then return v_prior; end if;
  v_missing := private.setup_missing(v_entity);
  if cardinality(v_missing) > 0 then perform private.fail('setup_incomplete', array_to_string(v_missing, ',')); end if;
  update public.entities set setup_completed_at = coalesce(setup_completed_at, now()) where id = v_entity;
  perform private.audit(v_entity, 'organisations.setup_completed', 'entity', v_entity::text);
  return private.receipt_put(v_entity, p_client_event_id, 'complete_setup', jsonb_build_object('ok', true));
end;
$$;
revoke all on function public.complete_setup(uuid) from public, anon;
grant execute on function public.complete_setup(uuid) to authenticated;

-- The shell context carries whether setup is complete, so the layout can send a Super Admin
-- to the setup page without another round trip. Same function as 20261206000500 otherwise.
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
    'permissions', to_jsonb(private.my_permissions()),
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
