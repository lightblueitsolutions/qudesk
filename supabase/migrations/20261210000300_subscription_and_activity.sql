-- Settings layout, Subscription page and activity views from LBIT General Instructions v4.1
-- §8 and §10.3 (owner-approved audit items 12 and 13; decision-log D-0146).
--
-- 1. my_subscription: the organisation's plan and usage for Settings, Subscription. Read
--    only; QuDesk takes no payments, so there are no invoices or payment methods.
-- 2. Sign-in history: each completed sign-in is kept with its time, address and browser,
--    so every user can see their own on their profile. Fifty per user are kept.
-- 3. audit_search gains `about_user` and `location_id` filters (v4.1 §10.3 filters: date, user,
--    location, module, action). `about_user` is everything a user did and everything done to
--    their account, for the Activity tab in Settings, Users.

-- ---------------------------------------------------------------- 1. subscription
create or replace function public.my_subscription()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('settings.view');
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
$$;
revoke all on function public.my_subscription() from public, anon;
grant execute on function public.my_subscription() to authenticated;

-- ---------------------------------------------------------------- 2. sign-in history
create table private.sign_ins (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.users (id),
  method text not null check (method in ('password', 'code')),
  ip text,
  user_agent text,
  created_at timestamptz not null default now()
);
alter table private.sign_ins enable row level security;
create index sign_ins_user_idx on private.sign_ins (user_id, created_at desc);

create or replace function public.auth_record_sign_in(p_secret text, p_user_id uuid, p_method text, p_ip text, p_user_agent text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_server_secret(p_secret);
  if p_user_id is null or p_method not in ('password', 'code') then return; end if;
  if not exists (select 1 from public.users u where u.id = p_user_id) then return; end if;
  insert into private.sign_ins (user_id, method, ip, user_agent) values (p_user_id, p_method, left(p_ip, 64), left(p_user_agent, 300));
  delete from private.sign_ins s where s.user_id = p_user_id
    and s.id < (select x.id from private.sign_ins x where x.user_id = p_user_id order by x.id desc offset 49 limit 1);
end;
$$;
revoke all on function public.auth_record_sign_in(text, uuid, text, text, text) from public, authenticated;
grant execute on function public.auth_record_sign_in(text, uuid, text, text, text) to anon;

-- The signed-in user's own recent sign-ins (v4.1 §10.3 "own activity").
create or replace function public.my_sign_ins()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('at', s.created_at, 'method', s.method, 'ip', s.ip, 'user_agent', s.user_agent)
    order by s.created_at desc), '[]'::jsonb)
  from (select * from private.sign_ins where user_id = (select auth.uid()) order by created_at desc limit 20) s
$$;
revoke all on function public.my_sign_ins() from public, anon;
grant execute on function public.my_sign_ins() to authenticated;

-- ---------------------------------------------------------------- 3. per-user audit trail
create or replace function public.audit_search(p_filters jsonb, p_page int default 1)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('audit.view');
  v_super boolean := private.is_super_admin();
  v_locs uuid[] := private.my_location_ids();
  v_from timestamptz := nullif(p_filters ->> 'from', '')::timestamptz;
  v_to timestamptz := nullif(p_filters ->> 'to', '')::timestamptz;
  v_action text := nullif(p_filters ->> 'action', '');
  v_rtype text := nullif(p_filters ->> 'resource_type', '');
  v_rid text := nullif(p_filters ->> 'resource_id', '');
  v_actor uuid := nullif(p_filters ->> 'actor_user_id', '')::uuid;
  v_about uuid := nullif(p_filters ->> 'about_user', '')::uuid;
  v_loc uuid := nullif(p_filters ->> 'location_id', '')::uuid;
  v_page int := greatest(coalesce(p_page, 1), 1);
  v_rows jsonb;
  v_more boolean;
begin
  with hits as (
    select a.id, a.created_at, a.actor_user_id, a.actor_display_name, a.actor_kind, a.action, a.resource_type,
           a.resource_id, a.location_id, a.diff, a.ip_address
    from public.audit_logs a
    where a.entity_id = v_entity
      and (a.location_id is null or v_super or a.location_id = any (v_locs))
      and (v_from is null or a.created_at >= v_from)
      and (v_to is null or a.created_at < v_to)
      and (v_action is null or a.action = v_action)
      and (v_rtype is null or a.resource_type = v_rtype)
      and (v_rid is null or a.resource_id = v_rid)
      and (v_actor is null or a.actor_user_id = v_actor)
      and (v_about is null or a.actor_user_id = v_about or (a.resource_type = 'user' and a.resource_id = v_about::text))
      and (v_loc is null or a.location_id = v_loc)
    order by a.created_at desc, a.id desc
    limit 101 offset (v_page - 1) * 100
  )
  select coalesce(jsonb_agg(to_jsonb(h) order by h.created_at desc, h.id desc) filter (where rn <= 100), '[]'), count(*) > 100
  into v_rows, v_more
  from (select h.*, row_number() over (order by h.created_at desc, h.id desc) rn from hits h) h;

  perform private.audit(v_entity, 'audit.searched', 'audit_log', null, jsonb_build_object('filters', p_filters, 'page', v_page));
  return jsonb_build_object('rows', v_rows, 'has_more', v_more, 'page', v_page);
end;
$$;


-- ---------------------------------------------------------------- 4. start pages
-- The Subscription section may be a user's start page, like every other settings section.
-- Same function as 20261207000100 otherwise.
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
