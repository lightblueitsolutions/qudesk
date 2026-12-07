-- Settings revamp (D-0130): the {location} page became three sections, Organisation,
-- Locations and Day rules. A user's start page may name any of them; the old
-- /settings/location path still works (the app redirects it to Locations), so it stays allowed
-- with the Locations permissions. Same function as 20261205003000 otherwise.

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
