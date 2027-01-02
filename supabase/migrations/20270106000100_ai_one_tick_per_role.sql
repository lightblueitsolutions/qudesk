-- AI connection (standard v8.1 §22; D-0420 to D-0423).
--
-- One tick per role decides who may connect an AI app, and each person switches it on for themselves. The switch for
-- the whole organisation is gone, and so are the two AI permissions: everybody's connections and AI Activity are for
-- the Super Admin. Everything starts Off. Until the owner opens it to all, only the demo organisation may connect.
--
-- This file deletes nothing. The seed that runs after it leaves the lines of the two AI permissions in the catalogue
-- (D-0424) and takes them off a role that holds one. `entities.ai_assistant_on` and `users.ai_access_on` stay, and nothing reads them any more.

-- ---------------------------------------------------------------- 1. Off for everyone at the start
alter table public.users add column ai_switched_on boolean not null default false;
comment on column public.users.ai_switched_on is 'The person''s own switch, My AI access. Off until they switch it on (D-0420).';
comment on column public.users.ai_access_on is 'Not read any more since D-0420; ai_switched_on took its place.';
comment on column public.entities.ai_assistant_on is 'Not read any more since D-0420; the tick of each role decides.';

-- Whoever is connected at this moment stays connected. A tick that had no effect until now does not start to have one.
update public.users u set ai_switched_on = true
  where u.ai_access_on and exists (select 1 from private.ai_connections c where c.user_id = u.id and c.ended_at is null);
update public.roles r set ai_assistant = false from public.entities e
  where e.id = r.entity_id and r.tier <> 1 and r.ai_assistant and not e.ai_assistant_on;

-- ---------------------------------------------------------------- 2. the organisation's switch goes
drop function public.set_ai_assistant_access(uuid, boolean);
drop function public.ai_assistant_settings();
drop trigger entities_ai_changed on public.entities;
-- A deleted organisation still loses its connections at once.
create or replace function private.ai_entities_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'deleted' and old.status <> 'deleted' then
    perform private.ai_end_where(new.id, null, null, 'tenant_off', (select auth.uid()));
  end if;
  return new;
end;
$$;
create trigger entities_ai_changed after update of status on public.entities
  for each row execute function private.ai_entities_changed();

-- ---------------------------------------------------------------- 3. who may use it
-- The plan decides, whatever the state of the subscription; without a plan there is no AI.
create or replace function private.plan_allows_ai(p_entity uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select p.ai_assistant from private.current_subscription(p_entity) s join public.plans p on p.id = s.plan_id), false)
$$;

-- First only the demo organisation. private.app_config 'ai_open_to' = 'all' opens it to every organisation (D-0421).
create function private.ai_open_for(p_entity uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.app_config a
                 where (a.key = 'ai_open_to' and a.value = 'all') or (a.key = 'demo_organisation' and a.value = p_entity::text))
$$;

/** Why an organisation cannot have it: 'not_open', 'plan', or nothing. */
create function private.ai_withheld(p_entity uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case when not private.ai_open_for(p_entity) then 'not_open' when not private.plan_allows_ai(p_entity) then 'plan' end
$$;
revoke all on function private.ai_open_for(uuid), private.ai_withheld(uuid) from public, anon, authenticated;

/** The same, for the lock on the tick in Role Master and the note on the AI Assistant screen. */
create function public.ai_offer()
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  return private.ai_withheld(private.require_entity());
end;
$$;
/** Why this person may not use an AI app, or nothing. */
create or replace function private.ai_refusal(p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when u.id is null or u.status not in ('active', 'invited') or e.status <> 'active' then 'inactive'
    when private.ai_withheld(e.id) is not null then private.ai_withheld(e.id)
    when not (r.tier = 1 or r.ai_assistant) then 'role_off'
    when not u.ai_switched_on then 'user_off'
  end
  from (select p_user as id) x
  left join public.users u on u.id = x.id
  left join public.entities e on e.id = u.entity_id
  left join public.roles r on r.id = u.role_id
$$;
create or replace function private.ai_users_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- A tick that is being taken from the new role at this moment is waited for.
  if new.role_id is distinct from old.role_id then perform 1 from public.roles r where r.id = new.role_id for share; end if;
  if new.status not in ('active', 'invited') and old.status in ('active', 'invited') then
    perform private.ai_end_where(new.entity_id, new.id, null, 'user_off', (select auth.uid()));
  elsif new.role_id is distinct from old.role_id
        and not coalesce((select r.ai_assistant and r.tier <> 1 from public.roles r where r.id = new.role_id), false) then
    perform private.ai_end_where(new.entity_id, new.id, null, 'role_off', (select auth.uid()));
  elsif old.ai_switched_on and not new.ai_switched_on then
    perform private.ai_end_where(new.entity_id, new.id, null, 'own_switch', (select auth.uid()));
  end if;
  return new;
end;
$$;
drop trigger users_ai_changed on public.users;
create trigger users_ai_changed after update of status, role_id, ai_switched_on on public.users
  for each row execute function private.ai_users_changed();

-- ---------------------------------------------------------------- 4. the tick in Role Master and the person's own switch
-- The Super Admin's role always has it. Another role cannot get it while the organisation cannot; taking it away always works.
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
  if coalesce(p_on, false) and not r.ai_assistant and private.ai_withheld(v_entity) is not null then
    perform private.fail(case private.ai_withheld(v_entity) when 'plan' then 'ai_not_in_plan' else 'ai_not_open' end);
  end if;
  if r.ai_assistant is distinct from coalesce(p_on, false) then
    update public.roles set ai_assistant = coalesce(p_on, false) where id = p_role_id;
    perform private.audit(v_entity, 'roles.ai_assistant_changed', 'role', p_role_id::text,
      jsonb_build_object('on', coalesce(p_on, false), 'before', r.ai_assistant));
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'set_role_ai_assistant', jsonb_build_object('ok', true));
end;
$$;
create or replace function public.set_my_ai_access(p_client_event_id uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_entity(); v_prior jsonb; v_before boolean;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_my_ai_access');
  if v_prior is not null then return v_prior; end if;
  if (select auth.jwt()) ->> 'client_id' is not null then perform private.fail('not_through_ai'); end if;
  select ai_switched_on into v_before from public.users where id = (select auth.uid());
  if v_before is distinct from coalesce(p_on, false) then
    update public.users set ai_switched_on = coalesce(p_on, false) where id = (select auth.uid());
    perform private.audit(v_entity, 'ai.my_access_changed', 'user', (select auth.uid())::text,
      jsonb_build_object('on', coalesce(p_on, false), 'before', v_before));
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'set_my_ai_access', jsonb_build_object('ok', true));
end;
$$;
create or replace function public.ai_connection_open(p_secret text, p_user uuid, p_client uuid, p_commit boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_entity uuid;
  v_role uuid;
  v_reason text;
  v_name text;
  v_id uuid;
begin
  perform private.check_server_secret(p_secret);
  select u.entity_id into v_entity from public.users u where u.id = p_user;
  -- The role and the person stand still until this connection is written. So whoever takes the tick, the role or the
  -- switch away at the same moment waits, and then ends this connection too. The role first, as save_role does.
  while p_commit loop
    select u.role_id into v_role from public.users u where u.id = p_user;
    exit when not found;
    perform 1 from public.roles r where r.id = v_role for share;
    perform 1 from public.users u where u.id = p_user and u.role_id = v_role for share;
    exit when found; -- else the person moved to another role meanwhile
  end loop;
  v_name := private.ai_client_name(p_client);
  v_reason := private.ai_refusal(p_user);
  if v_reason is null and v_name is null then v_reason := 'unknown_app'; end if;
  if v_reason is null and not private.rate_hit('ai_connect:' || p_user, 20, interval '10 minutes') then v_reason := 'rate_limited'; end if;
  if v_reason is not null then
    if v_entity is not null then
      perform private.audit(v_entity, 'ai.refused', 'ai_connection', null,
        jsonb_build_object('ai_app', coalesce(v_name, 'AI assistant'), 'reason', v_reason, 'step', 'connect'), null, 'user', p_user);
    end if;
    return jsonb_build_object('ok', false, 'reason', v_reason);
  end if;
  if not p_commit then return jsonb_build_object('ok', true, 'ai_app', v_name); end if;
  select c.id into v_id from private.ai_connections c where c.user_id = p_user and c.client_id = p_client and c.ended_at is null;
  if v_id is null then
    insert into private.ai_connections (entity_id, user_id, client_id, client_name)
      values (v_entity, p_user, p_client, v_name) returning id into v_id;
  else
    update private.ai_connections set connected_at = now(), client_name = v_name where id = v_id;
  end if;
  perform private.audit(v_entity, 'ai.connected', 'ai_connection', v_id::text,
    jsonb_build_object('ai_app', v_name, 'connection', v_id), null, 'user', p_user);
  return jsonb_build_object('ok', true, 'ai_app', v_name, 'id', v_id);
end;
$$;
create or replace function public.my_ai_state()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r record;
begin
  if v_uid is null or (select private.current_entity_id()) is null then perform private.fail('not_signed_in'); end if;
  select u.full_name, u.username, u.ai_switched_on, ro.name role_name, e.name entity_name
    into r
    from public.users u join public.roles ro on ro.id = u.role_id join public.entities e on e.id = u.entity_id where u.id = v_uid;
  return jsonb_build_object(
    'user_name', r.full_name, 'username', r.username, 'role_name', r.role_name, 'organisation', r.entity_name,
    'user_on', r.ai_switched_on,
    'refusal', private.ai_refusal(v_uid),
    'connections', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'ai_app', c.client_name, 'connected_at', c.connected_at, 'last_used_at', c.last_used_at,
        'actions_7d', (select count(*) from public.audit_logs a where a.entity_id = c.entity_id and a.action = 'ai.tool_called'
                         and a.resource_id = c.id::text and a.created_at > now() - interval '7 days'))
      order by c.connected_at) from private.ai_connections c where c.user_id = v_uid and c.ended_at is null), '[]'::jsonb));
end;
$$;
-- The menu shows AI Assistant to whoever may have it.
create or replace function public.app_shell_context(p_location_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_entity uuid := (select private.current_entity_id());
  u public.users;
  e public.entities;
  v_locs uuid[];
  v_loc uuid;
  v_labels jsonb;
begin
  if v_uid is null then return null; end if;
  if v_entity is null then
    if private.is_product_admin() then
      return (select jsonb_build_object('kind', 'product_admin',
        'user', jsonb_build_object('id', pa.user_id, 'full_name', pa.full_name, 'username', pa.username),
        'labels', (select jsonb_object_agg(l.key, jsonb_build_array(l.singular, l.plural)) from public.labels l where l.entity_id is null))
        from public.platform_admins pa where pa.user_id = v_uid);
    end if;
    if private.must_set_password() then return jsonb_build_object('kind', 'set_password'); end if;
    if private.must_pass_second_step() then return jsonb_build_object('kind', 'second_step'); end if;
    return jsonb_build_object('kind', 'none');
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
      -- The last day, where the organisation is.
      'two_factor_by', (((private.two_factor_state(u.id) ->> 'set_up_by')::timestamptz - interval '1 second') at time zone e.default_time_zone)::date,
      'role_name', (select r.name from public.roles r where r.id = u.role_id),
      'ai_assistant', coalesce(private.ai_withheld(e.id) is null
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

-- ---------------------------------------------------------------- 5. everybody's connections and activity: the Super Admin
create or replace function public.ai_connections_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_entity uuid := private.require_entity();
begin
  if (select auth.jwt()) ->> 'client_id' is not null then perform private.fail('not_through_ai'); end if;
  if not (select private.is_super_admin()) then perform private.fail('forbidden'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'user_id', c.user_id, 'user_name', u.full_name, 'role_name', r.name, 'ai_app', c.client_name,
      'connected_at', c.connected_at, 'last_used_at', c.last_used_at) order by u.full_name, c.connected_at)
    from private.ai_connections c join public.users u on u.id = c.user_id join public.roles r on r.id = u.role_id
    where c.entity_id = v_entity and c.ended_at is null), '[]'::jsonb);
end;
$$;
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
    if v_owner <> v_uid and not (select private.is_super_admin()) then perform private.fail('forbidden'); end if;
    n := private.ai_end(array[p_id], case when v_owner = v_uid then 'own' else 'admin' end, v_uid);
  elsif p_scope = 'mine' then
    n := private.ai_end_where(v_entity, v_uid, null, 'own_all', v_uid);
  elsif p_scope = 'all' then
    if not (select private.is_super_admin()) then perform private.fail('forbidden'); end if;
    n := private.ai_end_where(v_entity, null, null, 'admin_all', v_uid);
  else
    perform private.fail('invalid_request');
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'ai_disconnect', jsonb_build_object('ok', true, 'ended', n));
end;
$$;
create or replace function public.ai_activity(p_all boolean default false, p_user uuid default null, p_role uuid default null, p_ai_app text default null, p_from timestamptz default null, p_to timestamptz default null, p_kind text default null, p_limit integer default 100, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_entity uuid := private.require_entity();
  v_uid uuid := (select auth.uid());
begin
  if (select auth.jwt()) ->> 'client_id' is not null then perform private.fail('not_through_ai'); end if;
  if p_all and not (select private.is_super_admin()) then perform private.fail('forbidden'); end if;
  return coalesce((select jsonb_agg(x order by x ->> 'at' desc, (x ->> 'id')::bigint desc) from (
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
    order by a.created_at desc, a.id desc
    limit least(greatest(coalesce(p_limit, 100), 1), 500) offset greatest(coalesce(p_offset, 0), 0)) t), '[]'::jsonb);
end;
$$;
create or replace function public.ai_activity_exported(p_client_event_id uuid, p_rows integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_permission('audit.export'); v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'ai_activity_exported');
  if v_prior is not null then return v_prior; end if;
  if (select auth.jwt()) ->> 'client_id' is not null then perform private.fail('not_through_ai'); end if;
  if not (select private.is_super_admin()) then perform private.fail('forbidden'); end if;
  perform private.audit(v_entity, 'ai.activity_exported', 'ai_activity', null, jsonb_build_object('rows', greatest(coalesce(p_rows, 0), 0)));
  return private.receipt_put(v_entity, p_client_event_id, 'ai_activity_exported', jsonb_build_object('ok', true));
end;
$$;
-- 'super_admin.only' is no permission, so no role holds it: the page opens for the Super Admin alone.
create or replace function private.landing_page_allowed(p_entity uuid, p_user uuid, p_role uuid, p_locations uuid[], p_path text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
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
  if p_path = '/all' then return cardinality(v_locs) >= 2; end if;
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
      or not private.counter_taken(v_id)
      or exists (select 1 from public.user_counters uc where uc.counter_id = v_id and uc.user_id = p_user);
  end if;
  return false;
end;
$$;
-- ---------------------------------------------------------------- 6. a refused call leaves a line (§22.7)
/**
 * An AI app came with a pass that no longer works, or asks too often. The server reports it with that pass; the reason
 * is found here, not taken from the caller. One line per connection in ten minutes, so an app that keeps trying cannot
 * fill the audit log.
 */
create function public.ai_refused()
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_client text := nullif((select auth.jwt()) ->> 'client_id', '');
  c private.ai_connections;
begin
  if v_uid is null or v_client is null or v_client !~ '^[0-9a-fA-F-]{36}$' or not private.ai_proof_ok() then return; end if;
  select * into c from private.ai_connections where user_id = v_uid and client_id = v_client::uuid
    order by (ended_at is null) desc, connected_at desc limit 1;
  if c.id is null or not private.rate_hit('ai_refused:' || c.id, 1, interval '10 minutes') then return; end if;
  perform private.audit(c.entity_id, 'ai.refused', 'ai_connection', c.id::text, jsonb_build_object('ai_app', c.client_name,
    'connection', c.id, 'step', 'use', 'reason', coalesce(private.ai_refusal(v_uid),
      case when c.ended_at is not null then 'ended' when (select private.current_entity_id()) is not null then 'too_many_calls' else 'sign_in_again' end)), null, 'user', v_uid);
end;
$$;

revoke all on function public.ai_offer(), public.ai_refused() from public, anon;
grant execute on function public.ai_offer(), public.ai_refused() to authenticated;
