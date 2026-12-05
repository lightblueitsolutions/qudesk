-- Users and roles, granular (owner request; D-0109, D-0110).
--
-- 1. A role says where it applies: `assigned` (the user's own locations, as before) or `all`
--    (every location of the organisation, including ones added later). my_location_ids()
--    follows it, so every policy and function that scopes by location follows it too.
--    Only someone who already sees every location can create, edit or hand out such a role.
-- 2. A user's landing page must be a page their role allows (private.landing_page_allowed).
--    The rules mirror lib/nav/landing.ts; a unit test keeps the two lists in step.
--    Changing a user's role or locations clears a landing page the new role no longer allows.
-- 3. update_user no longer refuses a save that leaves the landing page unchanged
--    (the form sent the field even when the editor could not see it).

alter table public.roles add column location_scope text not null default 'assigned'
  check (location_scope in ('assigned', 'all'));

-- ---------------------------------------------------------------- location scope
create or replace function private.has_all_locations()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select r.tier = 1 or r.location_scope = 'all'
    from public.users u join public.roles r on r.id = u.role_id and r.deleted_at is null
    where u.id = (select auth.uid()) and u.status in ('active', 'invited')
  ), false)
$$;

create or replace function private.my_location_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    case when (select private.has_all_locations()) then
      (select array_agg(l.id) from public.locations l
        where l.entity_id = (select private.current_entity_id()) and l.deleted_at is null)
    else
      (select array_agg(ul.location_id) from public.user_locations ul
        join public.locations l on l.id = ul.location_id and l.deleted_at is null
        where ul.user_id = (select auth.uid()) and ul.entity_id = (select private.current_entity_id()))
    end,
    '{}'::uuid[])
$$;

-- Handing out or shaping an all-locations role needs all-locations access yourself.
create or replace function private.require_scope_grantable(p_scope text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_scope = 'all' and not private.has_all_locations() then perform private.fail('cannot_grant_more_than_own', 'location_scope'); end if;
end;
$$;

-- ---------------------------------------------------------------- landing page rules
-- The locations a user would work at with this role and these assigned locations.
create or replace function private.locations_for(p_entity uuid, p_role uuid, p_locations uuid[])
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select case when exists (select 1 from public.roles r where r.id = p_role and (r.tier = 1 or r.location_scope = 'all'))
    then coalesce((select array_agg(l.id) from public.locations l where l.entity_id = p_entity and l.deleted_at is null), '{}')
    else coalesce((select array_agg(l.id) from public.locations l
      where l.entity_id = p_entity and l.deleted_at is null and l.id = any (coalesce(p_locations, '{}'))), '{}') end
$$;

create or replace function private.landing_page_allowed(p_entity uuid, p_user uuid, p_role uuid, p_locations uuid[], p_path text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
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
    when '/displays/preview' then array['displays.manage'] end;
  if v_need is null then
    m := regexp_match(p_path, '^/reports/([a-z_]+)$');
    if m is not null then
      if not (m[1] = any (array['onward', 'discipline', 'mix', 'lead_time', 'arrival', 'service', 'wait', 'turnaround',
          'pipeline', 'lost', 'source', 'heatmap', 'transfers', 'uptime', 'forecast', 'walked_out'])) then return false; end if;
      v_need := array['reports.view'];
    end if;
  end if;
  if v_need is null then
    m := regexp_match(p_path, '^/settings/([a-z-]+)$');
    if m is not null then
      v_need := case m[1]
        when 'location' then array['settings.view', 'settings.manage', 'locations.manage', 'settings.location_regional.manage']
        when 'halls' then array['halls.manage']
        when 'counters' then array['counters.manage']
        when 'pipelines' then array['pipelines.manage']
        when 'users' then array['users.view']
        when 'roles' then array['roles.view', 'roles.manage']
        when 'providers' then array['providers.manage']
        when 'shifts' then array['shifts.view', 'shifts.manage']
        when 'displays' then array['displays.manage']
        when 'words' then array['labels.manage']
        when 'booking-links' then array['booking_links.manage']
        when 'messaging' then array['messaging.manage', 'templates.manage']
        when 'tags' then array['tags.manage']
        when 'privacy' then array['privacy.manage']
        when 'audit' then array['audit.view'] end;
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
$$;

-- ---------------------------------------------------------------- roles
drop function public.save_role(uuid, uuid, text, text, text[], text);

create or replace function public.save_role(p_client_event_id uuid, p_role_id uuid, p_name text, p_description text,
  p_permissions text[], p_template_key text default null, p_location_scope text default 'assigned')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('roles.manage');
  v_prior jsonb;
  v_perms text[] := private.validate_permission_keys(p_permissions);
  v_old text[];
  v_old_scope text;
  v_scope text := coalesce(p_location_scope, 'assigned');
  v_id uuid := p_role_id;
  v_tier int;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_role');
  if v_prior is not null then return v_prior; end if;
  if v_scope not in ('assigned', 'all') then perform private.fail('invalid_setting', 'location_scope'); end if;
  perform private.require_grantable(v_perms);
  perform private.require_scope_grantable(v_scope);
  if char_length(btrim(coalesce(p_name, ''))) not between 2 and 60 then perform private.fail('invalid_name'); end if;
  if p_template_key is not null and not exists (select 1 from public.role_templates t where t.key = p_template_key) then
    perform private.fail('invalid_role', 'template_key');
  end if;
  if v_id is null then
    insert into public.roles (entity_id, name, tier, template_key, description, location_scope)
    values (v_entity, btrim(p_name), 2, p_template_key, coalesce(btrim(p_description), ''), v_scope) returning id into v_id;
  else
    select tier, location_scope into v_tier, v_old_scope from public.roles where id = v_id and entity_id = v_entity and deleted_at is null for update;
    if v_tier is null then perform private.fail('not_found'); end if;
    if v_tier = 1 then perform private.fail('super_admin_role_locked'); end if;
    v_old := private.role_permission_keys(v_id);
    perform private.require_grantable(v_old); -- cannot edit a role that holds more than you
    perform private.require_scope_grantable(v_old_scope);
    update public.roles set name = btrim(p_name), description = coalesce(btrim(p_description), ''), location_scope = v_scope where id = v_id;
    delete from public.role_permissions where role_id = v_id;
  end if;
  insert into public.role_permissions (entity_id, role_id, permission_key) select v_entity, v_id, k from unnest(v_perms) k;
  -- Users whose landing page this role no longer allows fall back to the automatic page.
  if p_role_id is not null then
    update public.users u set landing_page = null
    where u.role_id = v_id and u.landing_page is not null
      and not private.landing_page_allowed(v_entity, u.id, v_id,
        (select coalesce(array_agg(ul.location_id), '{}') from public.user_locations ul where ul.user_id = u.id), u.landing_page);
  end if;
  perform private.audit(v_entity, case when p_role_id is null then 'roles.created' else 'roles.updated' end, 'role', v_id::text,
    jsonb_build_object('name', p_name, 'location_scope', v_scope, 'template_key', p_template_key,
      'added', (select coalesce(jsonb_agg(k), '[]') from unnest(v_perms) k where not (k = any (coalesce(v_old, '{}')))),
      'removed', (select coalesce(jsonb_agg(k), '[]') from unnest(coalesce(v_old, '{}')) k where not (k = any (v_perms)))));
  return private.receipt_put(v_entity, p_client_event_id, 'save_role', jsonb_build_object('id', v_id));
end;
$$;

create or replace function public.delete_role(p_client_event_id uuid, p_role_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('roles.manage'); v_prior jsonb; v_tier int; v_scope text;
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
$$;

-- ---------------------------------------------------------------- users
create or replace function private.check_assignment(p_entity uuid, p_role uuid, p_locations uuid[])
returns int
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_tier int; v_scope text;
begin
  select tier, location_scope into v_tier, v_scope from public.roles where id = p_role and entity_id = p_entity and deleted_at is null;
  if v_tier is null then perform private.fail('invalid_role'); end if;
  if v_tier = 1 and not private.is_super_admin() then perform private.fail('forbidden', 'super_admin'); end if;
  perform private.require_grantable(private.role_permission_keys(p_role));
  perform private.require_scope_grantable(v_scope);
  if exists (select 1 from unnest(coalesce(p_locations, '{}')) l where not (l = any (private.my_location_ids()))) then
    perform private.fail('location_forbidden');
  end if;
  if v_tier = 2 and v_scope = 'assigned' and coalesce(cardinality(p_locations), 0) = 0 then perform private.fail('location_required'); end if;
  return v_tier;
end;
$$;

-- The target must be in the caller's organisation; only a super admin edits a super admin;
-- only someone who sees every location edits a user who does.
create or replace function private.require_manageable_user(p_entity uuid, p_user uuid)
returns public.users
language plpgsql
stable
security definer
set search_path = ''
as $$
declare u public.users; v_tier int; v_scope text;
begin
  select * into u from public.users where id = p_user and entity_id = p_entity;
  if u.id is null then perform private.fail('not_found'); end if;
  select tier, location_scope into v_tier, v_scope from public.roles where id = u.role_id;
  if v_tier = 1 and not private.is_super_admin() then perform private.fail('forbidden', 'super_admin'); end if;
  perform private.require_scope_grantable(v_scope);
  if not private.is_super_admin() and exists (select 1 from public.user_locations ul
      where ul.user_id = p_user and not (ul.location_id = any (private.my_location_ids()))) then
    perform private.fail('location_forbidden');
  end if;
  return u;
end;
$$;

create or replace function public.create_user(p_client_event_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('users.create');
  v_prior jsonb;
  v_id uuid := gen_random_uuid();
  v_username text := lower(btrim(coalesce(p ->> 'username', '')));
  v_email text := lower(btrim(coalesce(p ->> 'email', '')));
  v_role uuid := (p ->> 'role_id')::uuid;
  v_locations uuid[] := (select coalesce(array_agg(x::uuid), '{}') from jsonb_array_elements_text(coalesce(p -> 'location_ids', '[]')) x);
  v_landing text := nullif(p ->> 'landing_page', '');
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'create_user');
  if v_prior is not null then return v_prior; end if;
  perform private.check_assignment(v_entity, v_role, v_locations);
  if v_username !~ '^[a-z0-9_-]{3,30}$' then perform private.fail('invalid_username'); end if;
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
    nullif(btrim(p ->> 'employee_id'), ''), v_role, 'invited', v_landing, v_locations[1], true);
  insert into public.user_locations (entity_id, user_id, location_id) select v_entity, v_id, l from unnest(v_locations) l;
  insert into private.auth_provisioning (user_id, email) values (v_id, v_email);
  perform private.audit(v_entity, 'users.created', 'user', v_id::text,
    jsonb_build_object('username', v_username, 'role_id', v_role, 'location_ids', to_jsonb(v_locations), 'landing_page', v_landing));
  return private.receipt_put(v_entity, p_client_event_id, 'create_user', jsonb_build_object('id', v_id));
end;
$$;

create or replace function public.update_user(p_client_event_id uuid, p_user_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('users.edit');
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
$$;

-- The landing page check for one user as they are now (used by the sign-in redirect).
create or replace function public.my_landing_page()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when private.landing_page_allowed(u.entity_id, u.id, u.role_id,
      (select coalesce(array_agg(ul.location_id), '{}') from public.user_locations ul where ul.user_id = u.id), u.landing_page)
    then u.landing_page end
  from public.users u
  where u.id = (select auth.uid()) and u.entity_id = (select private.current_entity_id())
$$;

grant execute on function
  public.save_role(uuid, uuid, text, text, text[], text, text), public.my_landing_page()
  to authenticated;
