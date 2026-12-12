-- LBIT v6.1 §5.2 and §6.1: two behaviour limits on roles that create users.
--   users.no_admin_set_password  "Cannot set a user's password directly" (invite link only)
--   users.no_skip_forced_change  "Cannot turn off 'Must change password at first sign-in'"
-- A limit removes ability: it applies to a non-Super Admin whose role holds the key. A Super
-- Admin is never limited. Full access in Role Master never ticks a limit. create_user and
-- set_user_password are copied unchanged from 20261212000100 except the two checks marked
-- "v6.1 §5.2"; permission_module gains the two keys in the access module.

create or replace function private.has_limit(p_key text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  return not (select private.is_super_admin()) and p_key = any (private.my_permissions());
end;
$$;
revoke execute on function private.has_limit(text) from public, anon;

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
    when p_key in ('locations.view', 'locations.manage', 'settings.location_regional.manage', 'halls.view', 'halls.manage', 'halls.delete', 'counters.view', 'counters.manage', 'counters.delete', 'queues.manage', 'providers.view', 'providers.manage', 'providers.delete', 'shifts.view', 'shifts.manage', 'pipelines.view', 'pipelines.manage', 'pipelines.delete', 'displays.view', 'displays.manage', 'displays.delete', 'booking_links.view', 'booking_links.manage', 'booking_links.delete', 'holidays.view', 'holidays.manage', 'holidays.delete', 'shift_patterns.view', 'shift_patterns.manage', 'shift_patterns.delete', 'messaging.view', 'messaging.manage', 'templates.view', 'templates.manage') then 'setup'
    when p_key in ('users.view', 'users.manage', 'users.delete', 'users.landing_page', 'users.no_admin_set_password', 'users.no_skip_forced_change', 'roles.view', 'roles.manage', 'roles.delete') then 'access'
    when p_key in ('organisation.view', 'organisation.manage', 'subscription.view', 'terminology.view', 'terminology.manage', 'general_rules.view', 'general_rules.manage', 'retention.view', 'retention.manage', 'queue_rules.view', 'queue_rules.manage', 'prompt_rules.view', 'prompt_rules.manage', 'checkout_rules.view', 'checkout_rules.manage', 'booking_rules.view', 'booking_rules.manage') then 'settings'
    when p_key in ('live.view', 'reports.view', 'reports.own_stats', 'reports.compare_locations') then 'monitoring'
    when p_key like 'reports.%' then 'monitoring'
    when p_key in ('audit.view', 'audit.export', 'privacy.manage') then 'oversight'
  end
$function$;

CREATE OR REPLACE FUNCTION public.create_user(p_client_event_id uuid, p jsonb, p_password_hash text DEFAULT NULL::text, p_force_reset boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := private.require_permission('users.manage');
  v_prior jsonb;
  v_id uuid := gen_random_uuid();
  v_username text := lower(btrim(coalesce(p ->> 'username', '')));
  v_email text := lower(btrim(coalesce(p ->> 'email', '')));
  v_role uuid := (p ->> 'role_id')::uuid;
  v_locations uuid[] := (select coalesce(array_agg(x::uuid), '{}') from jsonb_array_elements_text(coalesce(p -> 'location_ids', '[]')) x);
  v_landing text := nullif(p ->> 'landing_page', '');
  v_hash text := nullif(p_password_hash, '');
  -- Without a password the person sets one after a one-time code, so a change is always due.
  v_force boolean := v_hash is null or coalesce(p_force_reset, true);
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'create_user');
  if v_prior is not null then return v_prior; end if;
  perform private.check_assignment(v_entity, v_role, v_locations);
  -- v6.1 §5.2: behaviour limits on the person adding the user.
  if v_hash is not null and private.has_limit('users.no_admin_set_password') then perform private.fail('forbidden'); end if;
  if v_hash is not null and not v_force and private.has_limit('users.no_skip_forced_change') then perform private.fail('forbidden'); end if;
  if not private.username_ok(v_username) then perform private.fail('invalid_username'); end if;
  if exists (select 1 from public.users where lower(username) = v_username)
     or exists (select 1 from public.platform_admins where lower(username) = v_username) then perform private.fail('username_taken'); end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then perform private.fail('invalid_email'); end if;
  if exists (select 1 from public.users where lower(email) = v_email)
     or exists (select 1 from public.platform_admins where lower(email) = v_email) then perform private.fail('email_taken'); end if;
  if v_landing is not null then
    if not private.has_permission('users.landing_page') then perform private.fail('forbidden', 'users.landing_page'); end if;
    if not private.landing_page_allowed(v_entity, v_id, v_role, v_locations, v_landing) then perform private.fail('landing_page_not_allowed'); end if;
  end if;
  if char_length(btrim(coalesce(p ->> 'full_name', ''))) not between 1 and 120 then perform private.fail('invalid_name'); end if;

  insert into public.users (id, entity_id, username, full_name, email, phone, employee_id, role_id, status, landing_page, last_location_id, force_password_reset)
  values (v_id, v_entity, v_username, btrim(p ->> 'full_name'), v_email, private.clean_phone(p ->> 'phone'),
    nullif(btrim(p ->> 'employee_id'), ''), v_role, case when v_force then 'invited' else 'active' end, v_landing, v_locations[1], v_force);
  insert into public.user_locations (entity_id, user_id, location_id) select v_entity, v_id, l from unnest(v_locations) l;
  insert into private.auth_provisioning (user_id, email) values (v_id, v_email);
  perform private.audit(v_entity, 'users.created', 'user', v_id::text,
    jsonb_build_object('username', v_username, 'role_id', v_role, 'location_ids', to_jsonb(v_locations), 'landing_page', v_landing));
  if v_hash is not null then
    perform private.apply_password_hash(v_id, v_hash);
    perform private.audit(v_entity, 'users.password_set_by_admin', 'user', v_id::text, jsonb_build_object('force_reset', v_force));
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'create_user', jsonb_build_object('id', v_id));
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_user_password(p_client_event_id uuid, p_user_id uuid, p_password_hash text, p_force_reset boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('users.manage'); v_prior jsonb; u public.users; v_force boolean := coalesce(p_force_reset, true);
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_user_password');
  if v_prior is not null then return v_prior; end if;
  if p_user_id = (select auth.uid()) then perform private.fail('own_password'); end if;
  -- v6.1 §5.2: behaviour limits on the person setting the password.
  if private.has_limit('users.no_admin_set_password') then perform private.fail('forbidden'); end if;
  if not v_force and private.has_limit('users.no_skip_forced_change') then perform private.fail('forbidden'); end if;
  u := private.require_manageable_user(v_entity, p_user_id);
  perform private.apply_password_hash(p_user_id, p_password_hash);
  update public.users set force_password_reset = v_force,
    status = case when status = 'invited' and not v_force then 'active' else status end
    where id = p_user_id;
  perform private.audit(v_entity, 'users.password_set_by_admin', 'user', p_user_id::text, jsonb_build_object('force_reset', v_force));
  return private.receipt_put(v_entity, p_client_event_id, 'set_user_password', jsonb_build_object('ok', true));
end;
$function$;
