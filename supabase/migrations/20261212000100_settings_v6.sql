-- v6 §8 Settings Standard (D-0155..D-0162). Settings are regrouped into Master and Rule
-- screens, each with its own <thing>.view / .manage / .delete keys. No setting is added or
-- removed. This migration:
--   1. adds the new permission keys to the catalogue,
--   2. gives every existing role the new keys for every screen it could open or change
--      before (key for key, so nobody loses access),
--   3. moves saved landing pages off retired Settings paths,
--   4. points every database check at the new keys.
-- The generated catalogue seed then drops the retired keys (settings.view, settings.manage,
-- labels.manage, users.create, users.edit, users.deactivate) and their grants.

-- 1. New keys ----------------------------------------------------------------------------
insert into public.permission_catalogue (key, module, description) values
  ('organisation.view', 'organisation', 'See the {organisation} profile'),
  ('organisation.manage', 'organisation', 'Edit the {organisation} profile'),
  ('subscription.view', 'subscription', 'See the subscription and usage'),
  ('users.manage', 'users', 'Add and edit {user_plural}, their {location_plural} and {counter_plural}'),
  ('users.delete', 'users', 'Suspend or mark {user_plural} inactive'),
  ('roles.delete', 'roles', 'Mark roles inactive'),
  ('terminology.view', 'terminology', 'See the words'),
  ('terminology.manage', 'terminology', 'Change words'),
  ('templates.view', 'templates', 'See message templates and the delivery log'),
  ('booking_links.view', 'booking_links', 'See {booking} links'),
  ('booking_links.delete', 'booking_links', 'Remove {booking} links'),
  ('holidays.view', 'holidays', 'See holidays'),
  ('holidays.manage', 'holidays', 'Add holidays'),
  ('holidays.delete', 'holidays', 'Remove holidays'),
  ('tags.view', 'tags', 'See the {tag} list'),
  ('tags.delete', 'tags', 'Mark {tag_plural} inactive'),
  ('halls.view', 'halls', 'See {hall_plural}'),
  ('halls.delete', 'halls', 'Mark {hall_plural} inactive'),
  ('counters.view', 'counters', 'See {counter_plural}'),
  ('counters.delete', 'counters', 'Mark {counter_plural} inactive'),
  ('providers.view', 'providers', 'See {provider_plural}'),
  ('providers.delete', 'providers', 'Mark {provider_plural} inactive'),
  ('pipelines.view', 'pipelines', 'See {counter_type.pipeline_plural}'),
  ('pipelines.delete', 'pipelines', 'Mark {counter_type.pipeline_plural} inactive'),
  ('displays.view', 'displays', 'See {counter_type.display_plural}'),
  ('displays.delete', 'displays', 'Remove {counter_type.display_plural}'),
  ('shift_patterns.view', 'shift_patterns', 'See {shift} patterns'),
  ('shift_patterns.manage', 'shift_patterns', 'Create and edit {shift} patterns'),
  ('shift_patterns.delete', 'shift_patterns', 'Remove {shift} patterns'),
  ('general_rules.view', 'general_rules', 'See General Rules'),
  ('general_rules.manage', 'general_rules', 'Change General Rules'),
  ('retention.view', 'retention', 'See Data Retention'),
  ('retention.manage', 'retention', 'Change Data Retention'),
  ('queue_rules.view', 'queue_rules', 'See Queue Rules'),
  ('queue_rules.manage', 'queue_rules', 'Change Queue Rules'),
  ('prompt_rules.view', 'prompt_rules', 'See Prompts and Warnings'),
  ('prompt_rules.manage', 'prompt_rules', 'Change Prompts and Warnings'),
  ('checkout_rules.view', 'checkout_rules', 'See Checkout Rules'),
  ('checkout_rules.manage', 'checkout_rules', 'Change Checkout Rules'),
  ('booking_rules.view', 'booking_rules', 'See Booking Rules'),
  ('booking_rules.manage', 'booking_rules', 'Change Booking Rules'),
  ('messaging.view', 'messaging', 'See Messaging')
on conflict (key) do update set module = excluded.module, description = excluded.description;

-- 2. Convert existing grants ---------------------------------------------------------------
create temporary table v6_key_map (old_key text, new_key text);
insert into v6_key_map (old_key, new_key) values
  -- Organisation-wide settings screens
  ('settings.view', 'organisation.view'), ('settings.view', 'subscription.view'),
  ('settings.view', 'general_rules.view'), ('settings.view', 'retention.view'),
  ('settings.view', 'queue_rules.view'), ('settings.view', 'prompt_rules.view'),
  ('settings.view', 'checkout_rules.view'), ('settings.view', 'booking_rules.view'),
  ('settings.manage', 'organisation.view'), ('settings.manage', 'organisation.manage'),
  ('settings.manage', 'subscription.view'),
  ('settings.manage', 'general_rules.view'), ('settings.manage', 'general_rules.manage'),
  ('settings.manage', 'retention.view'),
  ('settings.manage', 'queue_rules.view'), ('settings.manage', 'queue_rules.manage'),
  ('settings.manage', 'prompt_rules.view'), ('settings.manage', 'prompt_rules.manage'),
  ('settings.manage', 'checkout_rules.view'), ('settings.manage', 'checkout_rules.manage'),
  ('settings.manage', 'booking_rules.view'), ('settings.manage', 'booking_rules.manage'),
  ('settings.location_regional.manage', 'general_rules.view'),
  ('settings.location_regional.manage', 'general_rules.manage'),
  ('privacy.manage', 'retention.view'), ('privacy.manage', 'retention.manage'),
  -- Words
  ('labels.manage', 'terminology.view'), ('labels.manage', 'terminology.manage'),
  -- Users and roles
  ('users.create', 'users.manage'), ('users.edit', 'users.manage'),
  ('users.deactivate', 'users.delete'), ('users.deactivate', 'users.view'),
  ('users.create', 'users.view'), ('users.edit', 'users.view'),
  ('roles.manage', 'roles.view'), ('roles.manage', 'roles.delete'),
  -- Masters: whoever could change one keeps view, change and mark inactive
  ('halls.manage', 'halls.view'), ('halls.manage', 'halls.delete'),
  ('halls.manage', 'queue_rules.view'), ('halls.manage', 'queue_rules.manage'),
  ('counters.manage', 'counters.view'), ('counters.manage', 'counters.delete'),
  ('counters.manage', 'queue_rules.view'), ('counters.manage', 'queue_rules.manage'),
  ('queues.manage', 'counters.view'),
  ('providers.manage', 'providers.view'), ('providers.manage', 'providers.delete'),
  ('pipelines.manage', 'pipelines.view'), ('pipelines.manage', 'pipelines.delete'),
  ('displays.manage', 'displays.view'), ('displays.manage', 'displays.delete'),
  ('booking_links.manage', 'booking_links.view'), ('booking_links.manage', 'booking_links.delete'),
  ('tags.manage', 'tags.view'), ('tags.manage', 'tags.delete'),
  ('templates.manage', 'templates.view'),
  ('messaging.manage', 'messaging.view'),
  -- Shifts: closed dates and patterns become their own screens
  ('shifts.view', 'holidays.view'), ('shifts.view', 'shift_patterns.view'),
  ('shifts.manage', 'holidays.view'), ('shifts.manage', 'holidays.manage'), ('shifts.manage', 'holidays.delete'),
  ('shifts.manage', 'shift_patterns.view'), ('shifts.manage', 'shift_patterns.manage'), ('shifts.manage', 'shift_patterns.delete'),
  ('shifts.manage', 'booking_rules.view'), ('shifts.manage', 'booking_rules.manage');

insert into public.role_permissions (entity_id, role_id, permission_key)
select distinct rp.entity_id, rp.role_id, m.new_key
from public.role_permissions rp
join v6_key_map m on m.old_key = rp.permission_key
on conflict (role_id, permission_key) do nothing;

drop table v6_key_map;

-- 3. Saved landing pages on retired Settings paths ---------------------------------------
update public.users set landing_page = case landing_page
    when '/settings/rules' then '/settings/queue-rules'
    when '/settings/privacy' then '/settings/audit'
    when '/settings/location' then '/settings/locations'
    when '/settings/staff' then '/settings/users'
    when '/settings/shifts' then '/shifts'
  end
where landing_page in ('/settings/rules', '/settings/privacy', '/settings/location', '/settings/staff', '/settings/shifts');

-- 4. Database checks -----------------------------------------------------------------------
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
    when p_key in ('users.view', 'users.manage', 'users.delete', 'users.landing_page', 'roles.view', 'roles.manage', 'roles.delete') then 'access'
    when p_key in ('organisation.view', 'organisation.manage', 'subscription.view', 'terminology.view', 'terminology.manage', 'general_rules.view', 'general_rules.manage', 'retention.view', 'retention.manage', 'queue_rules.view', 'queue_rules.manage', 'prompt_rules.view', 'prompt_rules.manage', 'checkout_rules.view', 'checkout_rules.manage', 'booking_rules.view', 'booking_rules.manage') then 'settings'
    when p_key in ('live.view', 'reports.view', 'reports.own_stats', 'reports.compare_locations') then 'monitoring'
    when p_key like 'reports.%' then 'monitoring'
    when p_key in ('audit.view', 'audit.export', 'privacy.manage') then 'oversight'
  end
$function$;

create or replace function private.landing_page_allowed(p_entity uuid, p_user uuid, p_role uuid, p_locations uuid[], p_path text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_perms text[] := private.role_permission_keys(p_role);
  v_super boolean := exists (select 1 from public.roles r where r.id = p_role and r.tier = 1);
  v_locs uuid[] := private.locations_for(p_entity, p_role, p_locations);
  v_need text[];
  v_id uuid;
  m text[];
begin
  if p_path is null then return true; end if;
  if p_path in ('/counter', '/notifications', '/profile') then return true; end if;
  if p_path = '/all' then return v_super or cardinality(v_locs) >= 2; end if;
  v_need := case p_path
    when '/today' then array['reports.view']
    when '/live' then array['live.view']
    when '/bookings' then array['bookings.view']
    when '/register' then array['contacts.view']
    when '/shifts' then array['shifts.view', 'shifts.manage']
    when '/displays/preview' then array['displays.view'] end;
  if v_need is null then
    m := regexp_match(p_path, '^/reports/([a-z_]+)$');
    if m is not null then
      if not (m[1] = any (array['onward', 'discipline', 'mix', 'lead_time', 'arrival', 'service', 'wait', 'turnaround',
          'pipeline', 'lost', 'source', 'heatmap', 'transfers', 'uptime', 'forecast', 'walked_out'])) then return false; end if;
      v_need := array['reports.' || m[1] || '.view', 'reports.all'];
    end if;
  end if;
  if v_need is null then
    m := regexp_match(p_path, '^/settings/([a-z-]+)$');
    if m is not null then
      v_need := case m[1]
        when 'organisation' then array['organisation.view']
        when 'subscription' then array['subscription.view']
        when 'locations' then array['locations.view']
        when 'users' then array['users.view']
        when 'roles' then array['roles.view']
        when 'words' then array['terminology.view']
        when 'templates' then array['templates.view']
        when 'booking-links' then array['booking_links.view']
        when 'holidays' then array['holidays.view']
        when 'tags' then array['tags.view']
        when 'halls' then array['halls.view']
        when 'counters' then array['counters.view']
        when 'providers' then array['providers.view']
        when 'pipelines' then array['pipelines.view']
        when 'displays' then array['displays.view']
        when 'shift-patterns' then array['shift_patterns.view']
        when 'general-rules' then array['general_rules.view']
        when 'data-retention' then array['retention.view']
        when 'queue-rules' then array['queue_rules.view']
        when 'prompts-and-warnings' then array['prompt_rules.view']
        when 'checkout-rules' then array['checkout_rules.view']
        when 'booking-rules' then array['booking_rules.view']
        when 'messaging' then array['messaging.view']
        when 'audit' then array['audit.view', 'privacy.manage']
        when 'staff' then array['users.view']
        when 'location' then array['locations.view']
        when 'rules' then array['queue_rules.view']
        when 'privacy' then array['audit.view', 'privacy.manage'] end;
      if v_need is null then return false; end if;
    end if;
  end if;
  if v_need is not null then return v_super or v_need && v_perms; end if;

  m := regexp_match(p_path, '^/w/hall/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$');
  if m is not null then
    v_id := m[1]::uuid;
    return exists (select 1 from public.halls h where h.id = v_id and h.entity_id = p_entity and h.deleted_at is null and h.location_id = any (v_locs))
      and (v_super or 'calls.manage' = any (v_perms));
  end if;
  m := regexp_match(p_path, '^/w/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$');
  if m is not null then
    v_id := m[1]::uuid;
    if not exists (select 1 from public.counters c where c.id = v_id and c.entity_id = p_entity and c.deleted_at is null and c.location_id = any (v_locs)) then
      return false;
    end if;
    return v_super or 'counters.manage' = any (v_perms)
      or not exists (select 1 from public.user_counters uc where uc.counter_id = v_id)
      or exists (select 1 from public.user_counters uc where uc.counter_id = v_id and uc.user_id = p_user);
  end if;
  return false;
end;
$function$;

-- private.find_account
CREATE OR REPLACE FUNCTION private.find_account(p_identifier text)
 RETURNS TABLE(user_id uuid, email text, kind text, status text, mfa_required boolean, force_password_reset boolean, entity_status text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select u.id, u.email, 'user', u.status,
    (r.tier = 1 or r.template_key = 'branch_manager'
      or exists (select 1 from public.role_permissions rp where rp.role_id = r.id
                 and rp.permission_key in ('users.manage', 'roles.manage', 'organisation.manage'))),
    u.force_password_reset, e.status
  from public.users u
  join public.roles r on r.id = u.role_id
  join public.entities e on e.id = u.entity_id
  where lower(u.username) = lower(btrim(p_identifier)) or lower(u.email) = lower(btrim(p_identifier))
  union all
  select pa.user_id, pa.email, 'product_admin', case when pa.active then 'active' else 'deactivated' end, true, false, 'active'
  from public.platform_admins pa
  where lower(pa.username) = lower(btrim(p_identifier)) or lower(pa.email) = lower(btrim(p_identifier))
  limit 1
$function$;

-- private.master_target
CREATE OR REPLACE FUNCTION private.master_target(p_kind text, p_id uuid, p_active boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_perm text := case p_kind when 'hall' then 'halls.delete' when 'counter' then 'counters.delete'
    when 'provider' then 'providers.delete' when 'tag' then 'tags.delete' when 'pipeline' then 'pipelines.delete'
    when 'role' then 'roles.delete' end;
  v_table text := case p_kind when 'hall' then 'halls' when 'counter' then 'counters' when 'provider' then 'providers'
    when 'tag' then 'tags' when 'pipeline' then 'pipelines' when 'role' then 'roles' end;
  v_entity uuid;
  v_loc uuid;
  v_found boolean;
begin
  if v_perm is null then perform private.fail('not_found'); end if;
  v_entity := private.require_permission(v_perm);
  if p_kind in ('hall', 'counter', 'pipeline') then
    execute format('select true, location_id from public.%I where id = $1 and entity_id = $2 and (deleted_at is null) = $3', v_table)
      into v_found, v_loc using p_id, v_entity, p_active;
    if v_found is null then perform private.fail('not_found'); end if;
    perform private.require_location(v_loc);
  else
    execute format('select true from public.%I where id = $1 and entity_id = $2 and (deleted_at is null) = $3', v_table)
      into v_found using p_id, v_entity, p_active;
    if v_found is null then perform private.fail('not_found'); end if;
  end if;
  if p_kind = 'provider' then
    perform private.require_locations(array(select location_id from public.provider_locations where provider_id = p_id));
  elsif p_kind = 'role' then
    if exists (select 1 from public.roles where id = p_id and tier = 1) then perform private.fail('super_admin_role_locked'); end if;
    perform private.require_grantable(private.role_permission_keys(p_id));
    perform private.require_scope_grantable((select location_scope from public.roles where id = p_id));
  end if;
  return v_loc;
end;
$function$;

-- public.list_inactive_masters
CREATE OR REPLACE FUNCTION public.list_inactive_masters(p_kind text, p_location_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_perm text := case p_kind when 'hall' then 'halls.view' when 'counter' then 'counters.view'
    when 'provider' then 'providers.view' when 'tag' then 'tags.view' when 'pipeline' then 'pipelines.view'
    when 'role' then 'roles.view' end;
  v_entity uuid;
begin
  if v_perm is null then perform private.fail('not_found'); end if;
  v_entity := private.require_permission(v_perm);
  if p_kind in ('hall', 'counter', 'pipeline') then
    if p_location_id is null then perform private.fail('not_found'); end if;
    perform private.require_location(p_location_id);
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'inactive_at', r.deleted_at) order by r.deleted_at desc)
    from (
      select id, name, deleted_at from public.halls where p_kind = 'hall' and entity_id = v_entity and location_id = p_location_id and deleted_at is not null
      union all select id, name, deleted_at from public.counters where p_kind = 'counter' and entity_id = v_entity and location_id = p_location_id and deleted_at is not null
      union all select id, name, deleted_at from public.pipelines where p_kind = 'pipeline' and entity_id = v_entity and location_id = p_location_id and deleted_at is not null
      union all select id, name, deleted_at from public.providers where p_kind = 'provider' and entity_id = v_entity and deleted_at is not null
      union all select id, name, deleted_at from public.tags where p_kind = 'tag' and entity_id = v_entity and deleted_at is not null
      union all select id, name, deleted_at from public.roles where p_kind = 'role' and entity_id = v_entity and deleted_at is not null
      limit 200
    ) r), '[]'::jsonb);
end;
$function$;

-- public.delete_booking_link
CREATE OR REPLACE FUNCTION public.delete_booking_link(p_client_event_id uuid, p_link_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('booking_links.delete'); v_prior jsonb; v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_booking_link');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.record_location('booking_links', p_link_id);
  update public.booking_links set deleted_at = now(), active = false where id = p_link_id;
  perform private.audit(v_entity, 'booking_links.deleted', 'booking_link', p_link_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_booking_link', jsonb_build_object('ok', true));
end;
$function$;

-- public.delete_counter
CREATE OR REPLACE FUNCTION public.delete_counter(p_client_event_id uuid, p_counter_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('counters.delete'); v_prior jsonb; v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_counter');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.record_location('counters', p_counter_id);
  update public.counters set deleted_at = now() where id = p_counter_id;
  update public.queues q set deleted_at = now() from public.queue_counters qc where qc.queue_id = q.id and qc.counter_id = p_counter_id;
  delete from public.user_counters where counter_id = p_counter_id;
  delete from public.display_counters where counter_id = p_counter_id;
  delete from public.pipeline_entry_counters where counter_id = p_counter_id;
  perform private.audit(v_entity, 'counters.deleted', 'counter', p_counter_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_counter', jsonb_build_object('ok', true));
end;
$function$;

-- public.delete_display
CREATE OR REPLACE FUNCTION public.delete_display(p_client_event_id uuid, p_display_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('displays.delete'); v_prior jsonb; v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_display');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.record_location('displays', p_display_id);
  update public.displays set deleted_at = now(), secret_hash = null where id = p_display_id;
  delete from public.display_counters where display_id = p_display_id;
  perform private.audit(v_entity, 'displays.deleted', 'display', p_display_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_display', jsonb_build_object('ok', true));
end;
$function$;

-- public.delete_hall
CREATE OR REPLACE FUNCTION public.delete_hall(p_client_event_id uuid, p_hall_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('halls.delete'); v_prior jsonb; v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_hall');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.record_location('halls', p_hall_id);
  if exists (select 1 from public.halls where id = p_hall_id and is_default) then perform private.fail('hall_is_default'); end if;
  if exists (select 1 from public.counters where default_hall_id = p_hall_id and deleted_at is null) then perform private.fail('hall_in_use'); end if;
  update public.halls set deleted_at = now() where id = p_hall_id;
  delete from public.user_halls where hall_id = p_hall_id;
  perform private.audit(v_entity, 'halls.deleted', 'hall', p_hall_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_hall', jsonb_build_object('ok', true));
end;
$function$;

-- public.delete_pipeline
CREATE OR REPLACE FUNCTION public.delete_pipeline(p_client_event_id uuid, p_pipeline_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('pipelines.delete'); v_prior jsonb; v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_pipeline');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.record_location('pipelines', p_pipeline_id);
  update public.pipelines set deleted_at = now() where id = p_pipeline_id;
  delete from public.pipeline_entry_counters where pipeline_id = p_pipeline_id;
  perform private.audit(v_entity, 'pipelines.deleted', 'pipeline', p_pipeline_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_pipeline', jsonb_build_object('ok', true));
end;
$function$;

-- public.delete_provider
CREATE OR REPLACE FUNCTION public.delete_provider(p_client_event_id uuid, p_provider_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('providers.delete'); v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_provider');
  if v_prior is not null then return v_prior; end if;
  if not exists (select 1 from public.providers where id = p_provider_id and entity_id = v_entity and deleted_at is null) then perform private.fail('not_found'); end if;
  perform private.require_locations(array(select location_id from public.provider_locations where provider_id = p_provider_id));
  update public.providers set deleted_at = now(), user_id = null where id = p_provider_id;
  perform private.audit(v_entity, 'providers.deleted', 'provider', p_provider_id::text, '{}');
  return private.receipt_put(v_entity, p_client_event_id, 'delete_provider', jsonb_build_object('ok', true));
end;
$function$;

-- public.delete_tag
CREATE OR REPLACE FUNCTION public.delete_tag(p_client_event_id uuid, p_tag_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('tags.delete'); v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_tag');
  if v_prior is not null then return v_prior; end if;
  update public.tags set deleted_at = now() where id = p_tag_id and entity_id = v_entity and deleted_at is null;
  if not found then perform private.fail('not_found'); end if;
  perform private.audit(v_entity, 'tags.deleted', 'tag', p_tag_id::text, '{}');
  return private.receipt_put(v_entity, p_client_event_id, 'delete_tag', jsonb_build_object('ok', true));
end;
$function$;

-- public.delete_role
CREATE OR REPLACE FUNCTION public.delete_role(p_client_event_id uuid, p_role_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('roles.delete'); v_prior jsonb; v_tier int; v_scope text;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_role');
  if v_prior is not null then return v_prior; end if;
  select tier, location_scope into v_tier, v_scope from public.roles where id = p_role_id and entity_id = v_entity and deleted_at is null for update;
  if v_tier is null then perform private.fail('not_found'); end if;
  if v_tier = 1 then perform private.fail('super_admin_role_locked'); end if;
  perform private.require_grantable(private.role_permission_keys(p_role_id));
  perform private.require_scope_grantable(v_scope);
  if exists (select 1 from public.users where role_id = p_role_id and status <> 'deactivated') then perform private.fail('role_in_use'); end if;
  update public.roles set deleted_at = now() where id = p_role_id;
  perform private.audit(v_entity, 'roles.deleted', 'role', p_role_id::text);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_role', jsonb_build_object('ok', true));
end;
$function$;

-- public.display_unpair
CREATE OR REPLACE FUNCTION public.display_unpair(p_client_event_id uuid, p_display_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('displays.delete'); v_prior jsonb; v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'display_unpair');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.record_location('displays', p_display_id);
  update public.displays set secret_hash = null, paired_at = null where id = p_display_id;
  perform private.audit(v_entity, 'displays.unpaired', 'display', p_display_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'display_unpair', jsonb_build_object('ok', true));
end;
$function$;

-- public.save_shift_pattern
CREATE OR REPLACE FUNCTION public.save_shift_pattern(p_client_event_id uuid, p_location_id uuid, p_pattern_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := private.require_permission('shift_patterns.manage');
  v_prior jsonb;
  v_id uuid := p_pattern_id;
  v_today date;
  v_start time := private.parse_time(p ->> 'start', 'start');
  v_end time := private.parse_time(p ->> 'end', 'end');
  v_weekday int := (p ->> 'weekday')::int;
  v_from date;
  v_to date := nullif(p ->> 'valid_to', '')::date;
  v_caps jsonb;
  v_made int;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_shift_pattern');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  v_today := private.business_date(p_location_id);
  v_from := coalesce(nullif(p ->> 'valid_from', '')::date, v_today);
  if v_weekday is null or v_weekday not between 1 and 7 then perform private.fail('invalid_weekday'); end if;
  if v_end <= v_start then perform private.fail('end_before_start'); end if;
  if v_to is not null and v_to < v_from then perform private.fail('invalid_date'); end if;
  v_caps := jsonb_strip_nulls(jsonb_build_object(
    'prebook_cap', private.parse_cap(p ->> 'prebook_cap', 'prebook_cap'), 'prebook_block', private.parse_block(p ->> 'prebook_block', 'prebook_block'),
    'walkin_cap', private.parse_cap(p ->> 'walkin_cap', 'walkin_cap'), 'walkin_block', private.parse_block(p ->> 'walkin_block', 'walkin_block'),
    'online_cap', private.parse_cap(p ->> 'online_cap', 'online_cap'), 'online_block', private.parse_block(p ->> 'online_block', 'online_block')));
  -- Validate counter, provider and hall the same way a shift is validated.
  perform private.require_counters_at(p_location_id, array[(p ->> 'counter_id')::uuid], array['service']);
  if not exists (select 1 from public.provider_locations where provider_id = (p ->> 'provider_id')::uuid and location_id = p_location_id) then
    perform private.fail('invalid_provider');
  end if;
  if nullif(p ->> 'hall_id', '') is not null and not exists (select 1 from public.halls where id = (p ->> 'hall_id')::uuid and location_id = p_location_id and deleted_at is null) then
    perform private.fail('invalid_hall');
  end if;
  if v_id is null then
    insert into public.shift_patterns (entity_id, location_id, provider_id, counter_id, hall_id, weekday, start_time, end_time, caps, overrun_minutes, valid_from, valid_to)
    values (v_entity, p_location_id, (p ->> 'provider_id')::uuid, (p ->> 'counter_id')::uuid, nullif(p ->> 'hall_id', '')::uuid, v_weekday, v_start, v_end, v_caps,
      coalesce((p ->> 'overrun_minutes')::int, 15), v_from, v_to)
    returning id into v_id;
  else
    if private.record_location('shift_patterns', v_id) <> p_location_id then perform private.fail('not_found'); end if;
    update public.shift_patterns set provider_id = (p ->> 'provider_id')::uuid, counter_id = (p ->> 'counter_id')::uuid,
      hall_id = nullif(p ->> 'hall_id', '')::uuid, weekday = v_weekday, start_time = v_start, end_time = v_end, caps = v_caps,
      overrun_minutes = coalesce((p ->> 'overrun_minutes')::int, 15), valid_from = v_from, valid_to = v_to
    where id = v_id;
    perform private.clear_pattern_future(v_id, v_today);
  end if;
  v_made := private.generate_shifts(p_location_id, v_today, v_today + 83, v_id);
  perform private.audit(v_entity, case when p_pattern_id is null then 'shift_patterns.created' else 'shift_patterns.updated' end, 'shift_pattern', v_id::text,
    p || jsonb_build_object('generated', v_made), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'save_shift_pattern', jsonb_build_object('id', v_id, 'generated', v_made));
end;
$function$;

-- public.delete_shift_pattern
CREATE OR REPLACE FUNCTION public.delete_shift_pattern(p_client_event_id uuid, p_pattern_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('shift_patterns.delete'); v_prior jsonb; v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_shift_pattern');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.record_location('shift_patterns', p_pattern_id);
  update public.shift_patterns set deleted_at = now() where id = p_pattern_id;
  perform private.clear_pattern_future(p_pattern_id, private.business_date(v_loc));
  perform private.audit(v_entity, 'shift_patterns.deleted', 'shift_pattern', p_pattern_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_shift_pattern', jsonb_build_object('ok', true));
end;
$function$;

-- public.set_closed_date
CREATE OR REPLACE FUNCTION public.set_closed_date(p_client_event_id uuid, p_location_id uuid, p_date date, p_closed boolean, p_reason text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission(case when p_closed then 'holidays.manage' else 'holidays.delete' end); v_prior jsonb; v_removed int := 0;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_closed_date');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  if p_date is null then perform private.fail('invalid_date'); end if;
  if p_closed then
    insert into public.closed_dates (entity_id, location_id, date, reason) values (v_entity, p_location_id, p_date, left(btrim(coalesce(p_reason, '')), 120))
    on conflict (location_id, date) do update set reason = excluded.reason;
    -- Generated shifts on that day go; hand-made ones stay for the manager to decide.
    with d as (
      delete from public.shifts s where s.location_id = p_location_id and s.business_date = p_date and s.pattern_id is not null
        and not s.edited and not private.shift_in_use(s.id) returning 1)
    select count(*) into v_removed from d;
  else
    delete from public.closed_dates where location_id = p_location_id and date = p_date;
    perform private.generate_shifts(p_location_id, p_date, p_date);
  end if;
  perform private.audit(v_entity, case when p_closed then 'closed_dates.added' else 'closed_dates.removed' end, 'location', p_location_id::text,
    jsonb_build_object('date', p_date, 'reason', p_reason, 'generated_removed', v_removed), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'set_closed_date', jsonb_build_object('ok', true, 'removed', v_removed));
end;
$function$;

-- public.create_user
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

-- public.create_user_invite
CREATE OR REPLACE FUNCTION public.create_user_invite(p_user_id uuid, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := private.require_entity();
  u public.users;
  v_expires timestamptz := now() + interval '72 hours';
begin
  if not (private.has_permission('users.manage') or private.has_permission('users.manage')) then perform private.fail('forbidden'); end if;
  u := private.require_manageable_user(v_entity, p_user_id);
  if u.status <> 'invited' then perform private.fail('invite_not_needed'); end if;
  if p_token_hash !~ '^[0-9a-f]{64}$' then perform private.fail('invalid_setting'); end if;
  -- A new link cancels any earlier one.
  delete from private.user_invites where user_id = p_user_id and used_at is null;
  insert into private.user_invites (entity_id, user_id, token_hash, created_by, expires_at)
  values (v_entity, p_user_id, p_token_hash, (select auth.uid()), v_expires);
  perform private.audit(v_entity, 'users.invite_created', 'user', p_user_id::text, jsonb_build_object('expires_at', v_expires));
  return jsonb_build_object('expires_at', v_expires);
end;
$function$;

-- public.force_password_reset
CREATE OR REPLACE FUNCTION public.force_password_reset(p_client_event_id uuid, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('users.manage'); v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'force_password_reset');
  if v_prior is not null then return v_prior; end if;
  perform private.require_manageable_user(v_entity, p_user_id);
  update public.users set force_password_reset = true where id = p_user_id;
  perform private.audit(v_entity, 'users.password_reset_forced', 'user', p_user_id::text);
  return private.receipt_put(v_entity, p_client_event_id, 'force_password_reset', jsonb_build_object('ok', true));
end;
$function$;

-- public.rename_user
CREATE OR REPLACE FUNCTION public.rename_user(p_client_event_id uuid, p_user_id uuid, p_username text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := private.require_permission('users.manage');
  v_prior jsonb;
  u public.users;
  v text := lower(btrim(coalesce(p_username, '')));
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'rename_user');
  if v_prior is not null then return v_prior; end if;
  u := private.require_manageable_user(v_entity, p_user_id);
  if not private.username_ok(v) then perform private.fail('invalid_username'); end if;
  if v = lower(u.username) then
    return private.receipt_put(v_entity, p_client_event_id, 'rename_user', jsonb_build_object('ok', true));
  end if;
  if exists (select 1 from public.users where lower(username) = v and id <> p_user_id)
     or exists (select 1 from public.platform_admins where lower(username) = v) then perform private.fail('username_taken'); end if;
  update public.users set username = v where id = p_user_id;
  perform private.audit(v_entity, 'users.renamed', 'user', p_user_id::text,
    jsonb_build_object('before', u.username, 'after', v));
  return private.receipt_put(v_entity, p_client_event_id, 'rename_user', jsonb_build_object('ok', true));
end;
$function$;

-- public.set_user_assignments
CREATE OR REPLACE FUNCTION public.set_user_assignments(p_client_event_id uuid, p_user_id uuid, p_location_id uuid, p_counter_ids uuid[], p_hall_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('users.manage'); v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_user_assignments');
  if v_prior is not null then return v_prior; end if;
  perform private.require_manageable_user(v_entity, p_user_id);
  perform private.require_location(p_location_id);
  if not exists (select 1 from public.user_locations where user_id = p_user_id and location_id = p_location_id) then
    perform private.fail('user_not_at_location');
  end if;
  perform private.require_counters_at(p_location_id, p_counter_ids);
  if exists (select 1 from unnest(coalesce(p_hall_ids, '{}')) h
      where not exists (select 1 from public.halls where id = h and location_id = p_location_id and deleted_at is null)) then
    perform private.fail('invalid_hall');
  end if;
  delete from public.user_counters uc using public.counters c
    where uc.counter_id = c.id and c.location_id = p_location_id and uc.user_id = p_user_id and not (uc.counter_id = any (coalesce(p_counter_ids, '{}')));
  insert into public.user_counters (entity_id, user_id, counter_id) select v_entity, p_user_id, c from unnest(coalesce(p_counter_ids, '{}')) c on conflict do nothing;
  delete from public.user_halls uh using public.halls h
    where uh.hall_id = h.id and h.location_id = p_location_id and uh.user_id = p_user_id and not (uh.hall_id = any (coalesce(p_hall_ids, '{}')));
  insert into public.user_halls (entity_id, user_id, hall_id) select v_entity, p_user_id, h from unnest(coalesce(p_hall_ids, '{}')) h on conflict do nothing;
  perform private.audit(v_entity, 'users.assignments_set', 'user', p_user_id::text,
    jsonb_build_object('counter_ids', to_jsonb(coalesce(p_counter_ids, '{}')), 'hall_ids', to_jsonb(coalesce(p_hall_ids, '{}'))), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'set_user_assignments', jsonb_build_object('ok', true));
end;
$function$;

-- public.set_user_location_modules
CREATE OR REPLACE FUNCTION public.set_user_location_modules(p_client_event_id uuid, p_user_id uuid, p_location_id uuid, p_excluded text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('users.manage'); v_prior jsonb; v_off text[] := coalesce(p_excluded, '{}');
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
$function$;

-- public.set_user_password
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
  u := private.require_manageable_user(v_entity, p_user_id);
  perform private.apply_password_hash(p_user_id, p_password_hash);
  update public.users set force_password_reset = v_force,
    status = case when status = 'invited' and not v_force then 'active' else status end
    where id = p_user_id;
  perform private.audit(v_entity, 'users.password_set_by_admin', 'user', p_user_id::text, jsonb_build_object('force_reset', v_force));
  return private.receipt_put(v_entity, p_client_event_id, 'set_user_password', jsonb_build_object('ok', true));
end;
$function$;

-- public.update_user
CREATE OR REPLACE FUNCTION public.update_user(p_client_event_id uuid, p_user_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := private.require_permission('users.manage');
  v_prior jsonb;
  u public.users;
  v_role uuid := coalesce(nullif(p ->> 'role_id', '')::uuid, null);
  v_locations uuid[];
  v_email text := lower(btrim(coalesce(p ->> 'email', '')));
  v_old_tier int;
  v_new_tier int;
  v_landing text;
  v_landing_changed boolean;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'update_user');
  if v_prior is not null then return v_prior; end if;
  u := private.require_manageable_user(v_entity, p_user_id);
  if p ? 'location_ids' then
    v_locations := (select coalesce(array_agg(x::uuid), '{}') from jsonb_array_elements_text(p -> 'location_ids') x);
  else
    v_locations := (select coalesce(array_agg(location_id), '{}') from public.user_locations where user_id = p_user_id);
  end if;
  if v_role is not null or p ? 'location_ids' then
    v_new_tier := private.check_assignment(v_entity, coalesce(v_role, u.role_id), v_locations);
    select tier into v_old_tier from public.roles where id = u.role_id;
    if v_old_tier = 1 and v_new_tier = 2 and (select count(*) from public.users x join public.roles r on r.id = x.role_id
        where x.entity_id = v_entity and r.tier = 1 and x.status in ('active', 'invited')) <= 1 then
      perform private.fail('last_super_admin');
    end if;
  end if;
  if p ? 'email' and v_email <> u.email then
    if not private.is_super_admin() then perform private.fail('forbidden', 'super_admin'); end if;
    if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then perform private.fail('invalid_email'); end if;
    if exists (select 1 from public.users where lower(email) = v_email and id <> p_user_id) then perform private.fail('email_taken'); end if;
  end if;

  -- Landing page: only users.landing_page holders change it, and only to a page the
  -- (new) role allows. A role or location change that makes the old page impossible clears it.
  v_landing := case when p ? 'landing_page' then nullif(p ->> 'landing_page', '') else u.landing_page end;
  v_landing_changed := v_landing is distinct from u.landing_page;
  if v_landing_changed and not private.has_permission('users.landing_page') then perform private.fail('forbidden', 'users.landing_page'); end if;
  if not private.landing_page_allowed(v_entity, p_user_id, coalesce(v_role, u.role_id), v_locations, v_landing) then
    if v_landing_changed then perform private.fail('landing_page_not_allowed'); end if;
    v_landing := null;
    v_landing_changed := true;
  end if;

  update public.users set
    full_name = coalesce(nullif(btrim(p ->> 'full_name'), ''), full_name),
    email = case when p ? 'email' then v_email else email end,
    phone = case when p ? 'phone' then private.clean_phone(p ->> 'phone') else phone end,
    employee_id = case when p ? 'employee_id' then nullif(btrim(p ->> 'employee_id'), '') else employee_id end,
    role_id = coalesce(v_role, role_id),
    landing_page = v_landing
  where id = p_user_id;
  if p ? 'location_ids' then
    delete from public.user_locations where user_id = p_user_id and not (location_id = any (v_locations));
    insert into public.user_locations (entity_id, user_id, location_id)
    select v_entity, p_user_id, l from unnest(v_locations) l on conflict do nothing;
  end if;
  perform private.audit(v_entity, 'users.updated', 'user', p_user_id::text,
    jsonb_build_object('changed', (select jsonb_agg(k) from jsonb_object_keys(p) k),
      'role_id', v_role, 'location_ids', case when p ? 'location_ids' then to_jsonb(v_locations) end,
      'landing_page', case when v_landing_changed then to_jsonb(v_landing) end));
  return private.receipt_put(v_entity, p_client_event_id, 'update_user', jsonb_build_object('ok', true));
end;
$function$;

-- public.save_hall
CREATE OR REPLACE FUNCTION public.save_hall(p_client_event_id uuid, p_location_id uuid, p_hall_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := private.require_permission('halls.manage');
  v_prior jsonb;
  v_id uuid := p_hall_id;
  v_name text := nullif(btrim(coalesce(p ->> 'name', '')), '');
  v_seats int;
  v_ops uuid[];
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_hall');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  begin v_seats := coalesce((p ->> 'seats')::int, 30); exception when others then perform private.fail('invalid_seats'); end;
  if v_seats not between 1 and 2000 then perform private.fail('invalid_seats'); end if;
  if v_name is not null and char_length(v_name) > 60 then perform private.fail('invalid_name'); end if;
  if v_id is null then
    insert into public.halls (entity_id, location_id, name, seats) values (v_entity, p_location_id, v_name, v_seats) returning id into v_id;
    perform private.audit(v_entity, 'halls.created', 'hall', v_id::text, jsonb_build_object('name', v_name, 'seats', v_seats), p_location_id);
  else
    if private.record_location('halls', v_id) <> p_location_id then perform private.fail('not_found'); end if;
    update public.halls set name = v_name, seats = v_seats where id = v_id;
    perform private.audit(v_entity, 'halls.updated', 'hall', v_id::text, jsonb_build_object('name', v_name, 'seats', v_seats), p_location_id);
  end if;
  if p ? 'operator_ids' then
    if not private.has_permission('users.manage') then perform private.fail('forbidden', 'users.manage'); end if;
    select coalesce(array_agg(distinct x::uuid), '{}') into v_ops from jsonb_array_elements_text(p -> 'operator_ids') x;
    if exists (select 1 from unnest(v_ops) u where not exists (
        select 1 from public.user_locations ul where ul.user_id = u and ul.location_id = p_location_id and ul.entity_id = v_entity)) then
      perform private.fail('invalid_user');
    end if;
    delete from public.user_halls where hall_id = v_id and not (user_id = any (v_ops));
    insert into public.user_halls (entity_id, user_id, hall_id) select v_entity, u, v_id from unnest(v_ops) u on conflict do nothing;
    perform private.audit(v_entity, 'halls.operators_set', 'hall', v_id::text, jsonb_build_object('user_ids', to_jsonb(v_ops)), p_location_id);
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'save_hall', jsonb_build_object('id', v_id));
end;
$function$;

-- public.set_user_status
CREATE OR REPLACE FUNCTION public.set_user_status(p_client_event_id uuid, p_user_id uuid, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('users.delete'); v_prior jsonb; u public.users; v_tier int;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_user_status');
  if v_prior is not null then return v_prior; end if;
  if p_status not in ('active', 'suspended', 'deactivated') then perform private.fail('invalid_status'); end if;
  if p_user_id = (select auth.uid()) then perform private.fail('cannot_change_self'); end if;
  u := private.require_manageable_user(v_entity, p_user_id);
  select tier into v_tier from public.roles where id = u.role_id;
  if v_tier = 1 and p_status <> 'active' and (select count(*) from public.users x join public.roles r on r.id = x.role_id
      where x.entity_id = v_entity and r.tier = 1 and x.status in ('active', 'invited')) <= 1 then
    perform private.fail('last_super_admin');
  end if;
  update public.users set status = p_status, deactivated_at = case when p_status = 'deactivated' then now() end where id = p_user_id;
  perform private.audit(v_entity, 'users.status_changed', 'user', p_user_id::text, jsonb_build_object('before', u.status, 'after', p_status));
  return private.receipt_put(v_entity, p_client_event_id, 'set_user_status', jsonb_build_object('ok', true));
end;
$function$;

-- public.set_label
CREATE OR REPLACE FUNCTION public.set_label(p_client_event_id uuid, p_location_id uuid, p_key text, p_singular text, p_plural text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := private.require_permission('terminology.manage');
  v_prior jsonb;
  v_old record;
  v_single text := btrim(coalesce(p_singular, ''));
  v_plural text := btrim(coalesce(p_plural, ''));
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_label');
  if v_prior is not null then return v_prior; end if;
  if p_location_id is not null then perform private.require_location(p_location_id); end if;
  if not exists (select 1 from public.labels l where l.entity_id is null and l.key = p_key) then
    perform private.fail('unknown_label', p_key);
  end if;
  if char_length(v_single) not between 1 and 40 or char_length(v_plural) not between 1 and 40 then
    perform private.fail('invalid_label');
  end if;

  select l.singular, l.plural into v_old from public.labels l
    where l.entity_id = v_entity and l.location_id is not distinct from p_location_id and l.key = p_key and l.language = 'en';
  insert into public.labels (entity_id, location_id, key, singular, plural, updated_by)
  values (v_entity, p_location_id, p_key, v_single, v_plural, (select auth.uid()))
  on conflict (coalesce(entity_id, '00000000-0000-0000-0000-000000000000'::uuid),
               coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid), pack, key, language)
  do update set singular = excluded.singular, plural = excluded.plural, updated_by = excluded.updated_by;

  perform private.audit(v_entity, 'labels.updated', 'label', p_key,
    jsonb_build_object('location_id', p_location_id,
      'before', case when v_old is null then null else jsonb_build_object('singular', v_old.singular, 'plural', v_old.plural) end,
      'after', jsonb_build_object('singular', v_single, 'plural', v_plural)), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'set_label', jsonb_build_object('ok', true));
end;
$function$;

-- public.reset_label
CREATE OR REPLACE FUNCTION public.reset_label(p_client_event_id uuid, p_location_id uuid, p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('terminology.manage'); v_prior jsonb; v_n int;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'reset_label');
  if v_prior is not null then return v_prior; end if;
  if p_location_id is not null then perform private.require_location(p_location_id); end if;
  delete from public.labels l
    where l.entity_id = v_entity and l.location_id is not distinct from p_location_id and l.key = p_key;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    perform private.audit(v_entity, 'labels.reset', 'label', p_key, jsonb_build_object('location_id', p_location_id), p_location_id);
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'reset_label', jsonb_build_object('ok', true));
end;
$function$;

-- public.save_organisation_logo
CREATE OR REPLACE FUNCTION public.save_organisation_logo(p_client_event_id uuid, p_storage_path text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('organisation.manage'); v_prior jsonb; v_old text;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_organisation_logo');
  if v_prior is not null then return v_prior; end if;
  if p_storage_path is not null and (p_storage_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp)$'
      or split_part(p_storage_path, '/', 1) <> v_entity::text) then
    perform private.fail('invalid_value');
  end if;
  select logo_path into v_old from public.entities where id = v_entity for update;
  update public.entities set logo_path = p_storage_path where id = v_entity;
  perform private.audit(v_entity, case when p_storage_path is null then 'organisations.logo_removed' else 'organisations.logo_changed' end,
    'entity', v_entity::text, '{}'::jsonb);
  return private.receipt_put(v_entity, p_client_event_id, 'save_organisation_logo',
    jsonb_build_object('ok', true, 'replaced_path', case when v_old is distinct from p_storage_path then v_old end));
end;
$function$;

-- public.update_organisation
CREATE OR REPLACE FUNCTION public.update_organisation(p_client_event_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := private.require_permission('organisation.manage');
  v_prior jsonb;
  e public.entities;
  v_format text;
  v_width int;
  v_codes jsonb := '[]'::jsonb;
  r record;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'update_organisation');
  if v_prior is not null then return v_prior; end if;
  select * into e from public.entities where id = v_entity for update;
  if p ? 'default_time_zone' and not private.valid_time_zone(p ->> 'default_time_zone') then perform private.fail('invalid_time_zone'); end if;
  if p ? 'support_name' and char_length(btrim(coalesce(p ->> 'support_name', ''))) not between 2 and 120 then perform private.fail('support_required'); end if;
  if p ? 'support_email' and private.clean_email(p ->> 'support_email') is null then perform private.fail('support_required'); end if;
  if p ? 'support_phone' and private.clean_phone(p ->> 'support_phone') is null then perform private.fail('support_required'); end if;
  if p ? 'address_line1' and nullif(btrim(p ->> 'address_line1'), '') is null then perform private.fail('address_required'); end if;
  if p ? 'city' and nullif(btrim(p ->> 'city'), '') is null then perform private.fail('address_required'); end if;

  v_format := coalesce(nullif(p ->> 'location_id_format', ''), e.location_id_format);
  v_width := coalesce(nullif(p ->> 'location_id_width', '')::int, e.location_id_width);
  if v_format not in ('numeric', 'letters', 'alphanumeric') then perform private.fail('invalid_setting', 'location_id_format'); end if;
  if v_width not between 2 and 6 then perform private.fail('invalid_setting', 'location_id_width'); end if;

  if v_format <> e.location_id_format or v_width <> e.location_id_width then
    -- Existing IDs move to the new format: numbers are re-padded, anything else is kept as is.
    for r in
      select l.id, l.location_code as old_code,
        case when v_format = 'numeric' and l.location_code ~ '^[0-9]+$'
               and char_length((l.location_code::bigint)::text) <= v_width
             then lpad((l.location_code::bigint)::text, v_width, '0')
             else l.location_code end as new_code
      from public.locations l where l.entity_id = v_entity and l.deleted_at is null
    loop
      if not private.location_code_ok(v_format, v_width, r.new_code) then perform private.fail('location_codes_dont_fit'); end if;
      v_codes := v_codes || jsonb_build_object('id', r.id, 'from', r.old_code, 'to', r.new_code);
    end loop;
    if (select count(*) <> count(distinct c ->> 'to') from jsonb_array_elements(v_codes) c) then
      perform private.fail('location_code_taken');
    end if;
    for r in select c ->> 'id' as id, c ->> 'from' as old_code, c ->> 'to' as new_code from jsonb_array_elements(v_codes) c
      where c ->> 'from' <> c ->> 'to'
    loop
      update public.locations set location_code = r.new_code where id = r.id::uuid;
      perform private.audit(v_entity, 'locations.updated', 'location', r.id,
        jsonb_build_object('location_code', jsonb_build_object('from', r.old_code, 'to', r.new_code), 'reason', 'location_id_format'), r.id::uuid);
    end loop;
  end if;

  update public.entities set
    name = coalesce(nullif(btrim(p ->> 'name'), ''), name),
    location_word = coalesce(nullif(btrim(p ->> 'location_word'), ''), location_word),
    location_word_plural = coalesce(nullif(btrim(p ->> 'location_word_plural'), ''), location_word_plural),
    location_id_format = v_format,
    location_id_width = v_width,
    default_country = coalesce(nullif(p ->> 'default_country', ''), default_country),
    default_country_code = coalesce(nullif(p ->> 'default_country_code', ''), default_country_code),
    default_time_zone = coalesce(nullif(p ->> 'default_time_zone', ''), default_time_zone),
    default_time_format = coalesce(nullif(p ->> 'default_time_format', ''), default_time_format),
    default_date_format = coalesce(nullif(p ->> 'default_date_format', ''), default_date_format),
    theme_colour = case when p ? 'theme_colour' then nullif(p ->> 'theme_colour', '') else theme_colour end,
    default_region = case when p ? 'default_region' then nullif(btrim(p ->> 'default_region'), '') else default_region end,
    default_currency = coalesce(nullif(upper(btrim(p ->> 'default_currency')), ''), default_currency),
    support_name = case when p ? 'support_name' then btrim(p ->> 'support_name') else support_name end,
    support_email = case when p ? 'support_email' then private.clean_email(p ->> 'support_email') else support_email end,
    support_phone = case when p ? 'support_phone' then private.clean_phone(p ->> 'support_phone') else support_phone end,
    address_line1 = case when p ? 'address_line1' then nullif(btrim(p ->> 'address_line1'), '') else address_line1 end,
    address_line2 = case when p ? 'address_line2' then nullif(btrim(p ->> 'address_line2'), '') else address_line2 end,
    address_line3 = case when p ? 'address_line3' then nullif(btrim(p ->> 'address_line3'), '') else address_line3 end,
    city = case when p ? 'city' then nullif(btrim(p ->> 'city'), '') else city end,
    region = case when p ? 'region' then nullif(btrim(p ->> 'region'), '') else region end,
    postal_code = case when p ? 'postal_code' then nullif(btrim(p ->> 'postal_code'), '') else postal_code end,
    address_country = case when p ? 'address_country' then nullif(p ->> 'address_country', '') else address_country end
  where id = v_entity;
  perform private.audit(v_entity, 'organisations.updated', 'entity', v_entity::text,
    jsonb_build_object('changed', (select jsonb_agg(k) from jsonb_object_keys(p) k))
      || jsonb_build_object('values', p - array['support_name', 'support_email', 'support_phone']));
  return private.receipt_put(v_entity, p_client_event_id, 'update_organisation', jsonb_build_object('ok', true));
end;
$function$;

-- public.my_subscription
CREATE OR REPLACE FUNCTION public.my_subscription()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := private.require_permission('subscription.view');
  s record;
begin
  select sub.status, sub.started_at, sub.ends_at, p.name as plan, p.price_per_location_month as price, p.currency,
         p.included_users, p.included_counters, p.included_displays
  into s
  from public.subscriptions sub join public.plans p on p.id = sub.plan_id
  where sub.entity_id = v_entity
  order by (sub.status = 'active') desc, sub.started_at desc
  limit 1;
  return jsonb_build_object(
    'organisation_status', (select e.status from public.entities e where e.id = v_entity),
    'plan', case when s.plan is null then null else jsonb_build_object(
      'name', s.plan, 'status', s.status, 'started_at', s.started_at, 'ends_at', s.ends_at,
      'price_per_location_month', s.price, 'currency', s.currency,
      'included_users', s.included_users, 'included_counters', s.included_counters, 'included_displays', s.included_displays) end,
    'usage', jsonb_build_object(
      'locations', (select count(*) from public.locations l where l.entity_id = v_entity and l.deleted_at is null),
      'users', (select count(*) from public.users u where u.entity_id = v_entity and u.status in ('active', 'invited')),
      'counters', (select count(*) from public.counters c where c.entity_id = v_entity and c.deleted_at is null),
      'displays', (select count(*) from public.displays d where d.entity_id = v_entity and d.deleted_at is null)));
end;
$function$;
