-- LBIT v4.1 item 10 (D-0151): per-report permissions and the role grid's "New" badges.
--
-- Every report gets its own view and export key, and reports.all gives every report,
-- including ones added later. reports.view now means Today only. Roles keep exactly the access
-- they had: reports.view brings every report's view key, reports.export every export key.
-- permission_catalogue.added_at and roles.permissions_saved_at let the editor badge keys
-- added after a role was last saved.

-- ---------------------------------------------------------------- "New" badges
alter table public.permission_catalogue add column added_at timestamptz not null default now();
update public.permission_catalogue set added_at = '2026-12-01 00:00+00';
alter table public.roles add column permissions_saved_at timestamptz not null default now();
update public.roles set permissions_saved_at = '2026-12-01 00:00+00';

-- ---------------------------------------------------------------- report keys
insert into public.permission_catalogue (key, module, description)
values ('reports.all', 'reports', 'Full access to all reports, including new ones')
on conflict (key) do nothing;
insert into public.permission_catalogue (key, module, description)
select 'reports.' || id || '.' || verb, 'reports', case verb when 'view' then 'See the report: ' else 'Export the report: ' end || id
from unnest(array['onward', 'discipline', 'mix', 'lead_time', 'arrival', 'service', 'wait', 'turnaround', 'pipeline', 'lost', 'source', 'heatmap', 'transfers', 'uptime', 'forecast', 'walked_out']) id, unnest(array['view', 'export']) verb
on conflict (key) do nothing;

-- Same access as before: Today and every report stay together, as do exports.
insert into public.role_permissions (entity_id, role_id, permission_key)
select rp.entity_id, rp.role_id, 'reports.' || id || '.view'
from public.role_permissions rp, unnest(array['onward', 'discipline', 'mix', 'lead_time', 'arrival', 'service', 'wait', 'turnaround', 'pipeline', 'lost', 'source', 'heatmap', 'transfers', 'uptime', 'forecast', 'walked_out']) id
where rp.permission_key = 'reports.view'
on conflict do nothing;
insert into public.role_permissions (entity_id, role_id, permission_key)
select rp.entity_id, rp.role_id, 'reports.' || id || '.' || verb
from public.role_permissions rp, unnest(array['onward', 'discipline', 'mix', 'lead_time', 'arrival', 'service', 'wait', 'turnaround', 'pipeline', 'lost', 'source', 'heatmap', 'transfers', 'uptime', 'forecast', 'walked_out']) id, unnest(array['view', 'export']) verb
where rp.permission_key = 'reports.export'
on conflict do nothing;
delete from public.role_permissions where permission_key = 'reports.export';
update public.role_templates set permissions = array_remove(permissions, 'reports.export');
delete from public.permission_catalogue where key = 'reports.export';

-- ---------------------------------------------------------------- module of a key
create or replace function private.permission_module(p_key text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_key in ('bookings.view', 'bookings.create', 'bookings.edit', 'bookings.cancel', 'bookings.no_mobile') then 'bookings'
    when p_key in ('visits.view', 'visits.create', 'visits.walk_in', 'visits.checkout', 'visits.reprint') then 'arrival'
    when p_key in ('calls.create', 'calls.manage', 'calls.out_of_order', 'transfers.create', 'returning.create', 'direct_tokens.create') then 'calling'
    when p_key in ('touches.create', 'orders.create', 'orders.advance', 'orders.otc_token') then 'stops'
    when p_key in ('contacts.view', 'contacts.phone_full', 'contacts.manage') then 'register'
    when p_key in ('locations.view', 'locations.manage', 'settings.location_regional.manage', 'halls.manage', 'counters.manage',
      'queues.manage', 'providers.manage', 'shifts.view', 'shifts.manage', 'pipelines.manage', 'displays.manage',
      'booking_links.manage', 'messaging.manage', 'templates.manage') then 'setup'
    when p_key in ('users.view', 'users.create', 'users.edit', 'users.deactivate', 'users.landing_page', 'roles.view', 'roles.manage') then 'access'
    when p_key in ('settings.view', 'settings.manage', 'labels.manage') then 'settings'
    when p_key in ('live.view', 'reports.view', 'reports.own_stats', 'reports.compare_locations') then 'monitoring'
    when p_key like 'reports.%' then 'monitoring'
    when p_key in ('audit.view', 'audit.export', 'privacy.manage') then 'oversight'
  end
$$;

-- ---------------------------------------------------------------- effective permissions
create or replace function private.my_permissions()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  -- reports.all stands for every report key, including reports added later (D-0151).
  -- A user with no module exclusions (the usual case) skips the per-location check.
  select case when (select private.is_super_admin()) then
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
    end
$$;

-- ---------------------------------------------------------------- reports check the one report
alter function public.report_run(text, jsonb) set schema private;
alter function private.report_run(text, jsonb) rename to report_run_body;
revoke all on function private.report_run_body(text, jsonb) from public, anon, authenticated;

create or replace function public.report_run(p_report text, p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.permission_catalogue c where c.key = 'reports.' || left(coalesce(p_report, ''), 40) || '.view') then
    perform private.fail('invalid_value', 'report');
  end if;
  if not private.has_permission('reports.' || left(coalesce(p_report, ''), 40) || '.view') then
    perform private.fail('forbidden', 'reports.view');
  end if;
  return private.report_run_body(p_report, p);
end;
$$;
revoke all on function public.report_run(text, jsonb) from public, anon;
grant execute on function public.report_run(text, jsonb) to authenticated;

create or replace function private.report_params(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_mine uuid[] := private.my_location_ids();
  v_locs uuid[];
  v_from date;
  v_to date;
begin
  -- Any report, or Today (D-0151); public.report_run checks the one report.
  if not (private.has_permission('reports.view') or exists (select 1 from unnest(private.my_permissions()) k where k like 'reports.%.view')) then
    perform private.fail('forbidden', 'reports.view');
  end if;
  v_locs := array(select x::uuid from jsonb_array_elements_text(coalesce(p -> 'location_ids', '[]'::jsonb)) x where x::uuid = any (v_mine));
  if cardinality(v_locs) = 0 then perform private.fail('location_forbidden'); end if;
  if cardinality(v_locs) > 1 and not private.has_permission('reports.compare_locations') then perform private.fail('forbidden', 'reports.compare_locations'); end if;
  -- A named period counts back from the first location's business day (04 5.1 Periods).
  if p ? 'period' and p ->> 'period' <> 'custom' then
    v_to := private.business_date(v_locs[1]);
    v_from := case p ->> 'period' when 'today' then v_to when '7d' then v_to - 6 when '4w' then v_to - 27 when '3m' then v_to - 91
      else null end;
  else
    begin v_from := (p ->> 'from')::date; v_to := (p ->> 'to')::date; exception when others then perform private.fail('invalid_range'); end;
  end if;
  if v_from is null or v_to is null or v_to < v_from or v_to - v_from > 369 then perform private.fail('invalid_range'); end if;
  return p || jsonb_build_object('location_ids', to_jsonb(v_locs), 'from', v_from, 'to', v_to);
end;
$$;

create or replace function public.report_export_logged(p_client_event_id uuid, p_report text, p jsonb, p_rows int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('reports.' || left(coalesce(p_report, ''), 40) || '.export'); v_prior jsonb; q jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'report_export');
  if v_prior is not null then return v_prior; end if;
  q := private.report_params(p);
  perform private.audit(v_entity, 'reports.exported', 'report', left(p_report, 40),
    jsonb_build_object('from', q ->> 'from', 'to', q ->> 'to', 'location_ids', q -> 'location_ids', 'rows', p_rows,
      'filters', q - 'location_ids' - 'from' - 'to'), null);
  return private.receipt_put(v_entity, p_client_event_id, 'report_export', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- saving a role stamps the catalogue it saw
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
    update public.roles set name = btrim(p_name), description = coalesce(btrim(p_description), ''), location_scope = v_scope,
      permissions_saved_at = now() where id = v_id;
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

-- ---------------------------------------------------------------- landing pages follow the report keys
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
      v_need := array['reports.' || m[1] || '.view', 'reports.all'];
    end if;
  end if;
  if v_need is null then
    m := regexp_match(p_path, '^/settings/([a-z-]+)$');
    if m is not null then
      v_need := case m[1]
        when 'organisation' then array['settings.view', 'settings.manage']
        when 'locations' then array['settings.view', 'settings.manage', 'locations.manage', 'settings.location_regional.manage', 'templates.manage']
        when 'location' then array['settings.view', 'settings.manage', 'locations.manage', 'settings.location_regional.manage', 'templates.manage']
        when 'rules' then array['settings.view', 'settings.manage', 'locations.manage', 'settings.location_regional.manage']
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
        when 'subscription' then array['settings.view', 'settings.manage']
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
