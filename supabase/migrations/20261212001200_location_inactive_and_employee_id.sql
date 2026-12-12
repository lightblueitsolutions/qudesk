-- v6.1 §7.2, §8.5 and §12.2 (D-0194, D-0195).
--
-- 1. employee_id is unique within an organisation (§7.2). Checked case-insensitively; blank is
--    stored as null and never clashes. A partial unique index backs it, and a trigger turns a
--    clash into the readable error `employee_id_taken` instead of a raw constraint error.
--    Production had no duplicates when this was written (checked 2026-12-12).
-- 2. Location Master gets Mark inactive (§8.5 "List screens have Delete", §12.2 "Referenced
--    masters: Mark inactive with 'In use on N'"), under a new key locations.delete. No template
--    role is given it: only the Super Admin can, until a role is ticked for it.
--    Marking a {location} inactive sets deleted_at, like every other master (D-0147): it leaves
--    every picker, every user's scope and every live screen; its records stay. Its TVs are
--    unpaired and its booking links switched off, as their own remove actions do. It is refused
--    while the {location} has open visits or upcoming bookings, and for the last active one.
--    There is no Delete for good for a {location}: it always carries its setup and history.
--    Reactivate brings the {location} back; TVs and links removed with it stay removed.

-- ---------------------------------------------------------------- 1. employee_id unique
create unique index if not exists users_employee_id_uq
  on public.users (entity_id, lower(employee_id)) where employee_id is not null;

create or replace function private.users_employee_id_check()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.employee_id is not null
     and (tg_op = 'INSERT' or new.employee_id is distinct from old.employee_id)
     and exists (select 1 from public.users u
                 where u.entity_id = new.entity_id and lower(u.employee_id) = lower(new.employee_id) and u.id <> new.id) then
    perform private.fail('employee_id_taken');
  end if;
  return new;
end;
$$;
drop trigger if exists users_employee_id_check on public.users;
create trigger users_employee_id_check before insert or update of employee_id on public.users
  for each row execute function private.users_employee_id_check();

-- ---------------------------------------------------------------- 2. the key
insert into public.permission_catalogue (key, module, description) values
  ('locations.delete', 'locations', 'Mark {location_plural} inactive')
on conflict (key) do nothing;

create or replace function private.permission_module(p_key text)
 returns text
 language sql
 immutable
 set search_path to ''
as $function$
  select case
    when p_key in ('bookings.view', 'bookings.create', 'bookings.edit', 'bookings.cancel', 'bookings.no_mobile') then 'bookings'
    when p_key in ('visits.view', 'visits.create', 'visits.walk_in', 'visits.checkout', 'visits.reprint') then 'arrival'
    when p_key in ('calls.create', 'calls.manage', 'calls.out_of_order', 'transfers.create', 'returning.create', 'direct_tokens.create') then 'calling'
    when p_key in ('touches.create', 'orders.create', 'orders.advance', 'orders.otc_token') then 'stops'
    when p_key in ('contacts.view', 'contacts.phone_full', 'contacts.manage') then 'register'
    when p_key in ('locations.view', 'locations.manage', 'locations.delete', 'settings.location_regional.manage', 'halls.view', 'halls.manage', 'halls.delete', 'counters.view', 'counters.manage', 'counters.delete', 'queues.manage', 'providers.view', 'providers.manage', 'providers.delete', 'shifts.view', 'shifts.manage', 'pipelines.view', 'pipelines.manage', 'pipelines.delete', 'displays.view', 'displays.manage', 'displays.delete', 'booking_links.view', 'booking_links.manage', 'booking_links.delete', 'holidays.view', 'holidays.manage', 'holidays.delete', 'shift_patterns.view', 'shift_patterns.manage', 'shift_patterns.delete', 'messaging.view', 'messaging.manage', 'templates.view', 'templates.manage') then 'setup'
    when p_key in ('users.view', 'users.manage', 'users.delete', 'users.landing_page', 'users.no_admin_set_password', 'users.no_skip_forced_change', 'roles.view', 'roles.manage', 'roles.delete') then 'access'
    when p_key in ('organisation.view', 'organisation.manage', 'subscription.view', 'terminology.view', 'terminology.manage', 'general_rules.view', 'general_rules.manage', 'retention.view', 'retention.manage', 'queue_rules.view', 'queue_rules.manage', 'prompt_rules.view', 'prompt_rules.manage', 'checkout_rules.view', 'checkout_rules.manage', 'booking_rules.view', 'booking_rules.manage') then 'settings'
    when p_key in ('live.view', 'reports.view', 'reports.own_stats', 'reports.compare_locations') then 'monitoring'
    when p_key like 'reports.%' then 'monitoring'
    when p_key in ('audit.view', 'audit.export', 'privacy.manage') then 'oversight'
  end
$function$;

-- ---------------------------------------------------------------- 3. usage
-- The caller's organisation, after checking locations.delete and that the caller sees every
-- {location} (an inactive one is outside any narrower scope, so reactivating needs all).
create or replace function private.location_target(p_id uuid, p_active boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('locations.delete');
begin
  if not (select private.has_all_locations()) then perform private.fail('forbidden', 'locations.delete'); end if;
  if not exists (select 1 from public.locations where id = p_id and entity_id = v_entity and (deleted_at is null) = p_active) then
    perform private.fail('not_found');
  end if;
  return v_entity;
end;
$$;
revoke execute on function private.location_target(uuid, boolean) from public, anon;

create or replace function public.location_usage(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.location_target(p_id, true);
  return jsonb_build_object(
    'records', (select count(*) from public.visits where location_id = p_id)
             + (select count(*) from public.bookings where location_id = p_id),
    'open_visits', (select count(*) from public.visits where location_id = p_id and status = 'open'),
    'upcoming_bookings', (select count(*) from public.bookings where location_id = p_id and status = 'booked' and bracket_start > now()),
    'only_users', (select count(*) from public.user_locations ul join public.users u on u.id = ul.user_id
                   where ul.location_id = p_id and u.status in ('invited', 'active')
                     and not exists (select 1 from public.user_locations o join public.locations l on l.id = o.location_id and l.deleted_at is null
                                     where o.user_id = ul.user_id and o.location_id <> p_id)
                     and not exists (select 1 from public.roles r where r.id = u.role_id and (r.tier = 1 or r.location_scope = 'all'))));
end;
$$;
revoke all on function public.location_usage(uuid) from public, anon;
grant execute on function public.location_usage(uuid) to authenticated;

-- ---------------------------------------------------------------- 4. mark inactive
create or replace function public.mark_location_inactive(p_client_event_id uuid, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_entity();
  v_prior jsonb;
  v_displays int;
  v_links int;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'mark_location_inactive');
  if v_prior is not null then return v_prior; end if;
  perform private.location_target(p_id, true);
  -- Lock the row so two requests cannot both pass the checks below.
  perform 1 from public.locations where id = p_id for update;
  if not exists (select 1 from public.locations where entity_id = v_entity and deleted_at is null and id <> p_id) then
    perform private.fail('location_last');
  end if;
  if exists (select 1 from public.visits where location_id = p_id and status = 'open') then
    perform private.fail('location_open_visits');
  end if;
  if exists (select 1 from public.bookings where location_id = p_id and status = 'booked' and bracket_start > now()) then
    perform private.fail('location_upcoming_bookings');
  end if;
  update public.locations set deleted_at = now() where id = p_id;
  with gone as (
    update public.displays set deleted_at = now(), secret_hash = null where location_id = p_id and deleted_at is null returning id
  ), links as (delete from public.display_counters dc using gone where dc.display_id = gone.id)
  select count(*) into v_displays from gone;
  with off as (
    update public.booking_links set deleted_at = now(), active = false where location_id = p_id and deleted_at is null returning id
  ) select count(*) into v_links from off;
  perform private.audit(v_entity, 'locations.marked_inactive', 'location', p_id::text,
    jsonb_build_object('displays_removed', v_displays, 'booking_links_removed', v_links), p_id);
  return private.receipt_put(v_entity, p_client_event_id, 'mark_location_inactive', jsonb_build_object('ok', true));
end;
$$;
revoke all on function public.mark_location_inactive(uuid, uuid) from public, anon;
grant execute on function public.mark_location_inactive(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------- 5. reactivate
create or replace function public.reactivate_location(p_client_event_id uuid, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_entity();
  v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'reactivate_location');
  if v_prior is not null then return v_prior; end if;
  perform private.location_target(p_id, false);
  begin
    update public.locations set deleted_at = null where id = p_id;
  exception when unique_violation then
    perform private.fail('reactivate_conflict');
  end;
  perform private.audit(v_entity, 'locations.reactivated', 'location', p_id::text, '{}', p_id);
  return private.receipt_put(v_entity, p_client_event_id, 'reactivate_location', jsonb_build_object('ok', true));
end;
$$;
revoke all on function public.reactivate_location(uuid, uuid) from public, anon;
grant execute on function public.reactivate_location(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------- 6. the inactive list
create or replace function public.list_inactive_locations()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('locations.delete');
begin
  if not (select private.has_all_locations()) then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.location_code || ' · ' || l.name, 'inactive_at', l.deleted_at) order by l.deleted_at desc)
    from public.locations l where l.entity_id = v_entity and l.deleted_at is not null), '[]'::jsonb);
end;
$$;
revoke all on function public.list_inactive_locations() from public, anon;
grant execute on function public.list_inactive_locations() to authenticated;
