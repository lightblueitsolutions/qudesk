-- AI assistant (MCP): one tick per role, no organisation switch (owner, 13 Dec 2026, D-0248).
--
-- Before: three switches had to be On for a user to connect an AI app: the organisation's
-- "AI assistant access" (Rule Settings, AI Assistant), the role's AI assistant setting
-- (Role Master) and the user's own "My AI access" (On by default). Role Master also listed
-- two AI Assistant permissions (ai_assistant.view, ai_assistant.manage) in its grid.
--
-- After:
--   * No organisation switch. `entities.ai_assistant_on`, its setter and its trigger go, and
--     no check reads it any more. To stop AI for everyone, untick the roles in Role Master.
--   * Role Master has one item per role, "AI assistant (MCP)": Off for every role (new and
--     copied too), always On for the Super Admin role. The plan add-on lock moves here: where
--     the plan does not include AI, the tick cannot be turned on (refusal 'ai_not_in_plan').
--   * The two AI Assistant permissions are removed. The organisation's AI Assistant screen
--     (Connections with Disconnect / Disconnect all, everyone's AI Activity) is for the Super
--     Admin.
--   * Each user's own switch is Off by default. The link to paste into an AI app shows only
--     after they switch it On.
--   * Unticking a role or switching a user Off still ends that user's live connections at once.
--
-- Existing data, decided from what is in the database when this runs (not assumed):
--   * a role keeps its tick only where its organisation's switch was On (its users could
--     really connect); in every other organisation the tick goes Off, so no one gains access;
--   * a user's own switch stays On only while they have a live AI connection (possible only
--     where all three switches were On); every other user's switch goes Off.
-- Safe to run once on production; each step also tolerates a second run.

-- ---------------------------------------------------------------- 1. existing data
do $$
declare
  v_has_col boolean := exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'entities' and column_name = 'ai_assistant_on');
  v_orgs_on integer := 0;
  v_roles_off integer := 0;
  v_users_off integer := 0;
  v_live integer;
begin
  select count(*) into v_live from private.ai_connections where ended_at is null;
  if v_has_col then
    execute 'select count(*) from public.entities where ai_assistant_on' into v_orgs_on;
    -- A role's tick counts only where the organisation switch was On; elsewhere it goes Off.
    execute $q$
      update public.roles r set ai_assistant = false
      from public.entities e
      where e.id = r.entity_id and r.tier <> 1 and r.ai_assistant and not e.ai_assistant_on
    $q$;
    get diagnostics v_roles_off = row_count;
  end if;
  update public.roles set ai_assistant = true where tier = 1 and not ai_assistant;
  update public.users u set ai_access_on = false
    where u.ai_access_on
      and not exists (select 1 from private.ai_connections c where c.user_id = u.id and c.ended_at is null);
  get diagnostics v_users_off = row_count;
  raise notice 'AI assistant: % organisation(s) had the switch On; % live connection(s) kept; % role tick(s) and % user switch(es) set Off',
    v_orgs_on, v_live, v_roles_off, v_users_off;
end;
$$;

alter table public.users alter column ai_access_on set default false;

-- ---------------------------------------------------------------- 2. the organisation switch goes
drop trigger if exists entities_ai_changed on public.entities;
drop function if exists private.ai_entities_changed();
drop function if exists public.set_ai_assistant_access(uuid, boolean);
drop function if exists public.ai_assistant_settings();

-- ---------------------------------------------------------------- 3. the two AI Assistant permissions go
-- (The catalogue seed, regenerated from lib/permissions/catalogue.ts, removes them too.)
delete from public.role_permissions where permission_key in ('ai_assistant.view', 'ai_assistant.manage');
delete from public.permission_catalogue where key in ('ai_assistant.view', 'ai_assistant.manage');

-- ---------------------------------------------------------------- 4. why a user may not use an AI assistant
-- 'tenant_off' is never returned any more (old audit rows keep it).
create or replace function private.ai_refusal(p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when u.id is null or u.status not in ('active', 'invited') or e.status <> 'active' then 'inactive'
    when not private.plan_allows_ai(e.id) then 'plan'
    when not (r.tier = 1 or r.ai_assistant) then 'role_off'
    when not u.ai_access_on then 'user_off'
  end
  from (select p_user as id) x
  left join public.users u on u.id = x.id
  left join public.entities e on e.id = u.entity_id
  left join public.roles r on r.id = u.role_id
$$;
revoke all on function private.ai_refusal(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- 5. the column itself
alter table public.entities drop column if exists ai_assistant_on;

-- ---------------------------------------------------------------- 6. the Role Master tick
-- Off for every new or copied role, On for the Super Admin role (unchanged trigger).
create or replace function private.roles_ai_default()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.ai_assistant := new.tier = 1;
  return new;
end;
$$;

-- The Super Admin role always has it; another role cannot be turned on when the plan lacks it.
create or replace function public.set_role_ai_assistant(p_client_event_id uuid, p_role_id uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_permission('roles.manage'); v_prior jsonb; r public.roles;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_role_ai_assistant');
  if v_prior is not null then return v_prior; end if;
  if (select auth.jwt()) ->> 'client_id' is not null then perform private.fail('not_through_ai'); end if;
  select * into r from public.roles where id = p_role_id and entity_id = v_entity and deleted_at is null;
  if r.id is null then perform private.fail('not_found'); end if;
  if r.tier = 1 then perform private.fail('super_admin_role_locked'); end if;
  perform private.require_grantable(private.role_permission_keys(p_role_id));
  perform private.require_scope_grantable(r.location_scope);
  if coalesce(p_on, false) and not r.ai_assistant and not private.plan_allows_ai(v_entity) then
    perform private.fail('ai_not_in_plan');
  end if;
  if r.ai_assistant is distinct from coalesce(p_on, false) then
    update public.roles set ai_assistant = coalesce(p_on, false) where id = p_role_id;
    perform private.audit(v_entity, 'roles.ai_assistant_changed', 'role', p_role_id::text,
      jsonb_build_object('on', coalesce(p_on, false), 'before', r.ai_assistant));
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'set_role_ai_assistant', jsonb_build_object('ok', true));
end;
$$;

-- What Role Master needs to show the tick: whether the plan includes AI.
create or replace function public.ai_plan_allows()
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  return private.plan_allows_ai(private.require_entity());
end;
$$;

-- ---------------------------------------------------------------- 7. the user's own page
create or replace function public.my_ai_state()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r record;
begin
  if v_uid is null or (select private.current_entity_id()) is null then perform private.fail('not_signed_in'); end if;
  select u.full_name, u.username, u.ai_access_on, ro.name role_name, (ro.tier = 1 or ro.ai_assistant) role_ok, e.name entity_name,
         private.plan_allows_ai(e.id) plan_ok
    into r
    from public.users u join public.roles ro on ro.id = u.role_id join public.entities e on e.id = u.entity_id where u.id = v_uid;
  return jsonb_build_object(
    'user_name', r.full_name, 'username', r.username, 'role_name', r.role_name, 'organisation', r.entity_name,
    'plan_ok', r.plan_ok, 'role_ok', r.role_ok, 'user_on', r.ai_access_on,
    'refusal', private.ai_refusal(v_uid),
    'connections', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'ai_app', c.client_name, 'connected_at', c.connected_at, 'last_used_at', c.last_used_at,
        'actions_7d', (select count(*) from public.audit_logs a where a.entity_id = c.entity_id and a.action = 'ai.tool_called'
                         and a.resource_id = c.id::text and a.created_at > now() - interval '7 days'))
      order by c.connected_at) from private.ai_connections c where c.user_id = v_uid and c.ended_at is null), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------- 8. the Super Admin's AI Assistant screen
-- Disconnect one connection (own, or anyone's for the Super Admin), all of the caller's own
-- (p_scope 'mine'), or every one in the organisation (p_scope 'all', Super Admin).
create or replace function public.ai_disconnect(p_client_event_id uuid, p_id uuid default null, p_scope text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_entity uuid := private.require_entity();
  v_uid uuid := (select auth.uid());
  v_prior jsonb;
  v_owner uuid;
  n integer := 0;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'ai_disconnect');
  if v_prior is not null then return v_prior; end if;
  if (select auth.jwt()) ->> 'client_id' is not null then perform private.fail('not_through_ai'); end if;
  if p_id is not null then
    select c.user_id into v_owner from private.ai_connections c where c.id = p_id and c.entity_id = v_entity and c.ended_at is null;
    if v_owner is null then perform private.fail('not_found'); end if;
    if v_owner <> v_uid and not private.is_super_admin() then perform private.fail('forbidden'); end if;
    n := private.ai_end(array[p_id], case when v_owner = v_uid then 'own' else 'admin' end, v_uid);
  elsif p_scope = 'mine' then
    n := private.ai_end_where(v_entity, v_uid, null, 'own_all', v_uid);
  elsif p_scope = 'all' then
    if not private.is_super_admin() then perform private.fail('forbidden'); end if;
    n := private.ai_end_where(v_entity, null, null, 'admin_all', v_uid);
  else
    perform private.fail('invalid_request');
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'ai_disconnect', jsonb_build_object('ok', true, 'ended', n));
end;
$$;

-- Every live connection in the organisation (Super Admin).
create or replace function public.ai_connections_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_entity uuid := private.require_entity();
begin
  if not private.is_super_admin() then perform private.fail('forbidden'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'user_id', c.user_id, 'user_name', u.full_name, 'role_name', r.name, 'ai_app', c.client_name,
      'connected_at', c.connected_at, 'last_used_at', c.last_used_at) order by u.full_name, c.connected_at)
    from private.ai_connections c join public.users u on u.id = c.user_id join public.roles r on r.id = u.role_id
    where c.entity_id = v_entity and c.ended_at is null), '[]'::jsonb);
end;
$$;

-- One user's own AI Activity (p_all false), or everyone's for the Super Admin (p_all true).
create or replace function public.ai_activity(p_all boolean default false, p_user uuid default null, p_role uuid default null,
  p_ai_app text default null, p_from timestamptz default null, p_to timestamptz default null, p_kind text default null,
  p_limit integer default 100, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_entity uuid := private.require_entity();
  v_uid uuid := (select auth.uid());
begin
  if (select auth.jwt()) ->> 'client_id' is not null then perform private.fail('not_through_ai'); end if;
  if p_all and not private.is_super_admin() then perform private.fail('forbidden'); end if;
  return coalesce((select jsonb_agg(x order by x ->> 'at' desc) from (
    select jsonb_build_object('id', a.id, 'at', a.created_at, 'user_id', a.actor_user_id, 'user_name', a.actor_display_name,
      'role_name', r.name, 'ai_app', a.diff ->> 'ai_app', 'kind', a.action, 'tool', a.diff ->> 'tool',
      'action', a.diff ->> 'action', 'changed', coalesce((a.diff ->> 'changed')::boolean, false),
      'result', coalesce(a.diff ->> 'result', case a.action when 'ai.refused' then 'refused' else 'done' end),
      'reason', a.diff ->> 'reason', 'record_type', a.diff ->> 'record_type', 'record_id', a.diff ->> 'record_id',
      'link', a.diff ->> 'link') x
    from public.audit_logs a
    left join public.users u on u.id = a.actor_user_id
    left join public.roles r on r.id = u.role_id
    where a.entity_id = v_entity and a.action in ('ai.tool_called', 'ai.connected', 'ai.disconnected', 'ai.refused')
      and (case when p_all then (p_user is null or a.actor_user_id = p_user or (a.diff ->> 'user')::text = p_user::text)
                else (a.actor_user_id = v_uid or a.diff ->> 'user' = v_uid::text) end)
      and (p_role is null or u.role_id = p_role)
      and (p_ai_app is null or a.diff ->> 'ai_app' = p_ai_app)
      and (p_from is null or a.created_at >= p_from) and (p_to is null or a.created_at <= p_to)
      and (p_kind is null or (p_kind = 'changed') = coalesce((a.diff ->> 'changed')::boolean, false))
    order by a.created_at desc
    limit least(greatest(coalesce(p_limit, 100), 1), 500) offset greatest(coalesce(p_offset, 0), 0)) t), '[]'::jsonb);
end;
$$;

-- The AI Activity export: the normal export permission, and the Super Admin's screen.
create or replace function public.ai_activity_exported(p_client_event_id uuid, p_rows integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_permission('audit.export'); v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'ai_activity_exported');
  if v_prior is not null then return v_prior; end if;
  if (select auth.jwt()) ->> 'client_id' is not null then perform private.fail('not_through_ai'); end if;
  if not private.is_super_admin() then perform private.fail('forbidden'); end if;
  perform private.audit(v_entity, 'ai.activity_exported', 'ai_activity', null, jsonb_build_object('rows', greatest(coalesce(p_rows, 0), 0)));
  return private.receipt_put(v_entity, p_client_event_id, 'ai_activity_exported', jsonb_build_object('ok', true));
end;
$$;

revoke all on function public.ai_plan_allows() from public, anon;
grant execute on function public.ai_plan_allows() to authenticated;

-- ---------------------------------------------------------------- 9. the shell: "AI Assistant" in the profile menu
-- Shown when the plan includes AI and the user's role has the tick (Super Admin always).
-- Same function as 20261212002200, only the 'ai_assistant' field changes.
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
      'role_name', (select r.name from public.roles r where r.id = u.role_id),
      'ai_assistant', coalesce(private.plan_allows_ai(e.id)
        and (select r.tier = 1 or r.ai_assistant from public.roles r where r.id = u.role_id), false)),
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

-- ---------------------------------------------------------------- 10. start page: the AI Assistant screen is the Super Admin's
-- Same function as 20261212002100 section 12; only the 'ai-assistant' line changes. 'super_admin.only'
-- is a key no role can hold (lib/settings/screens.ts SUPER_ADMIN_ONLY), so only the Super Admin passes.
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
        when 'ai-assistant' then array['super_admin.only']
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
