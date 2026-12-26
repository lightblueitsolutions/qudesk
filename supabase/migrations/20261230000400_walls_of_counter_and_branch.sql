-- D-0285: walls inside the database, for reading as well as writing.
-- 1. "The counter I am at" and "the waiting area I run" are checked in every function that takes one.
-- 2. A counter of another organisation or branch is never taken as one's own.
-- 3. The whole mobile number and the name leave the database only with the right to see them.
-- 4. Visitors of other branches are found by the exact mobile number and are never listed.
-- 5. Tables that no screen reads directly give nothing directly; the others stop at the branch.

-- ---------------------------------------------------------------- 1. at a counter, in charge of a waiting area
-- "Given" is said per branch: areas given in one branch say nothing about another (05 #10).
create function private.given_hall(p_hall uuid)
returns boolean
language sql
stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.user_halls uh where uh.user_id = (select auth.uid()) and uh.hall_id = p_hall)
    or not exists (select 1 from public.user_halls uh join public.halls h on h.id = uh.hall_id and h.deleted_at is null
      where uh.user_id = (select auth.uid()) and h.location_id = (select x.location_id from public.halls x where x.id = p_hall))
$$;
revoke execute on function private.given_hall(uuid) from public, anon;

-- Has somebody been put at this counter who can still work there? Who left, or moved to another branch, no longer holds it.
create function private.counter_taken(p_counter uuid)
returns boolean
language sql
stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.user_counters uc join public.counters c on c.id = uc.counter_id
    join public.users u on u.id = uc.user_id and u.status in ('active', 'invited') join public.roles r on r.id = u.role_id
    where uc.counter_id = p_counter and (r.tier = 1 or r.location_scope = 'all'
      or exists (select 1 from public.user_locations ul where ul.user_id = u.id and ul.location_id = c.location_id)))
$$;
revoke execute on function private.counter_taken(uuid) from public, anon;

-- A right that counts at this branch: held, and its module not switched off there.
create function private.allowed_at(p_key text, p_location uuid)
returns boolean
language plpgsql
stable security definer
set search_path = ''
as $$
begin
  return private.has_permission(p_key)
    and (private.is_super_admin() or not private.module_excluded((select auth.uid()), p_location, private.permission_module(p_key)));
end;
$$;
revoke execute on function private.allowed_at(text, uuid) from public, anon;

-- The caller's branches where this module is on for them.
create function private.my_locations_with(p_module text)
returns uuid[]
language sql
stable security definer
set search_path = ''
as $$
  select case when private.is_super_admin() then private.my_location_ids()
    else array(select l from unnest(private.my_location_ids()) l where not private.module_excluded((select auth.uid()), l, p_module)) end
$$;
revoke execute on function private.my_locations_with(text) from public, anon;

create function private.phone_for_viewer(p text, p_location uuid)
returns text
language sql
stable security definer
set search_path = ''
as $$ select case when private.allowed_at('contacts.phone_full', p_location) then p else private.mask_phone(p) end $$;
revoke execute on function private.phone_for_viewer(text, uuid) from public, anon;

create function private.runs_hall(p_hall uuid)
returns boolean
language plpgsql
stable security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.halls h where h.id = p_hall and h.entity_id = (select private.current_entity_id())
      and private.allowed_at('calls.manage', h.location_id)) then return false; end if;
  if private.is_super_admin() or private.given_hall(p_hall) then return true; end if;
  -- Whoever works a front desk runs the waiting areas of that desk (D-0139).
  return exists (select 1 from public.counter_halls ch join public.counters c on c.id = ch.counter_id
    where ch.hall_id = p_hall and c.type = 'front_desk' and private.at_counter(c.id));
end;
$$;
revoke execute on function private.runs_hall(uuid) from public, anon;

create function private.desk_work()
returns boolean
language sql
stable security definer
set search_path = ''
as $$ select coalesce(private.my_permissions() && array['visits.create', 'visits.walk_in', 'calls.manage'], false) $$;
revoke execute on function private.desk_work() from public, anon;

-- A counter where a multi-stage job starts or has a stage.
create function private.job_counter(p_counter uuid)
returns boolean
language sql
stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.pipelines p join public.pipeline_versions pv on pv.pipeline_id = p.id and pv.version = p.current_version
      join public.pipeline_stages s on s.pipeline_version_id = pv.id where s.counter_id = p_counter and p.deleted_at is null)
    or exists (select 1 from public.pipeline_entry_counters e join public.pipelines p on p.id = e.pipeline_id and p.deleted_at is null where e.counter_id = p_counter)
$$;
revoke execute on function private.job_counter(uuid) from public, anon;

-- The one rule for "may work at this counter": whoever runs the counters, whoever was put there, the
-- provider of today's shift, and everyone in the branch when nobody was put there. A service counter is
-- for who works there: the operator of its waiting area, and, unless its provider signs in (05 #27),
-- those who call at a counter and run no waiting area, and those who move jobs on at a stage that stands there.
create function private.at_counter(p_counter uuid)
returns boolean
language plpgsql
stable security definer
set search_path = ''
as $$
declare v_me uuid := (select auth.uid()); c public.counters; v_shift public.shifts;
begin
  select * into c from public.counters where id = p_counter and entity_id = (select private.current_entity_id()) and deleted_at is null;
  if c.id is null then return false; end if;
  if private.is_super_admin() or private.has_permission('counters.manage')
     or exists (select 1 from public.user_counters uc where uc.counter_id = c.id and uc.user_id = v_me) then return true; end if;
  if c.type = 'service' and exists (select 1 from public.shifts s join public.providers pv on pv.id = s.provider_id
      where s.counter_id = c.id and s.business_date = private.business_date(c.location_id) and s.status = 'active' and pv.user_id = v_me) then
    return true;
  end if;
  if private.counter_taken(c.id) then return false; end if;
  -- A free front desk is for those who do its work: everybody expected today is on it.
  if c.type = 'front_desk' then return private.desk_work(); end if;
  if c.type <> 'service' then return true; end if;
  -- The shift now; before or after it, the first of the day.
  v_shift := private.counter_shift(c.id);
  if v_shift.id is null then
    select x.* into v_shift from public.shifts x where x.counter_id = c.id and x.business_date = private.business_date(c.location_id) and x.status = 'active'
      order by x.starts_at limit 1;
  end if;
  if private.runs_hall(coalesce(v_shift.hall_id, c.default_hall_id,
      (select h.id from public.halls h where h.location_id = c.location_id and h.is_default and h.deleted_at is null limit 1))) then return true; end if;
  if not (private.allowed_at('calls.create', c.location_id) and not private.has_permission('calls.manage'))
     and not ((private.allowed_at('orders.advance', c.location_id) or private.allowed_at('orders.create', c.location_id)) and private.job_counter(c.id)) then return false; end if;
  return v_shift.id is null
    or not exists (select 1 from public.providers pv join public.users u on u.id = pv.user_id where pv.id = v_shift.provider_id and u.status = 'active');
end;
$$;
revoke execute on function private.at_counter(uuid) from public, anon;

create function private.require_at_counter(p_counter uuid, p_location uuid)
returns void
language plpgsql
stable security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.counters where id = p_counter and location_id = p_location and deleted_at is null) then
    perform private.fail('invalid_counter');
  end if;
  if not private.at_counter(p_counter) then perform private.fail('not_your_counter'); end if;
end;
$$;
revoke execute on function private.require_at_counter(uuid, uuid) from public, anon;

create function private.require_hall(p_hall uuid)
returns void
language plpgsql
stable security definer
set search_path = ''
as $$
begin
  if not private.runs_hall(p_hall) then perform private.fail('not_your_hall'); end if;
end;
$$;
revoke execute on function private.require_hall(uuid) from public, anon;

-- The queue of a shift: whoever runs its waiting area, or works at its counter.
create function private.require_queue_of(p_shift uuid)
returns void
language plpgsql
stable security definer
set search_path = ''
as $$
declare s public.shifts;
begin
  select * into s from public.shifts where id = p_shift;
  if not (private.runs_hall(s.hall_id) or private.at_counter(s.counter_id)) then perform private.fail('not_your_hall'); end if;
end;
$$;
revoke execute on function private.require_queue_of(uuid) from public, anon;

-- A multi-stage job is worked on at the counters of its stages. No counter given: any of them where the caller is.
create function private.require_pipeline_counter(p_pipeline uuid, p_location uuid, p_counter uuid)
returns void
language plpgsql
stable security definer
set search_path = ''
as $$
begin
  if p_counter is not null then perform private.require_at_counter(p_counter, p_location); end if;
  if p_counter is null and private.has_permission('counters.manage') then return; end if;
  if not exists (
    select 1 from public.pipelines p
    join public.pipeline_versions pv on pv.pipeline_id = p.id and pv.version = p.current_version
    join public.pipeline_stages s on s.pipeline_version_id = pv.id
    join public.counters c on c.location_id = p.location_id and c.deleted_at is null and (c.id = s.counter_id or (s.counter_id is null and c.type = 'pipeline'))
    where p.id = p_pipeline and (p_counter is null or c.id = p_counter) and private.at_counter(c.id)) then
    perform private.fail('not_your_counter');
  end if;
end;
$$;
revoke execute on function private.require_pipeline_counter(uuid, uuid, uuid) from public, anon;

-- One right out of several. The modules of all that are held are remembered; the branch check then
-- asks for one of them to be on there.
create function private.require_any_permission(p_keys text[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v uuid := private.require_entity(); v_held text[];
begin
  select array_agg(k) into v_held from unnest(p_keys) k where private.has_permission(k);
  if v_held is null then perform private.fail('forbidden', p_keys[1]); end if;
  perform set_config('qd.checked_module', (select coalesce(string_agg(distinct private.permission_module(k), ','), '') from unnest(v_held) k), true);
  return v;
end;
$$;
revoke execute on function private.require_any_permission(text[]) from public, anon;

create or replace function private.require_location(p_location uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v uuid := private.require_entity();
  v_modules text[] := string_to_array(nullif(current_setting('qd.checked_module', true), ''), ',');
begin
  if p_location is null or not (p_location = any (private.my_location_ids())) then
    perform private.fail('location_forbidden');
  end if;
  if v_modules is not null and not exists (select 1 from unnest(v_modules) m where not private.module_excluded((select auth.uid()), p_location, m)) then
    perform private.fail('module_excluded', v_modules[1]);
  end if;
  return v;
end;
$$;

create or replace function private.require_locations(p_locations uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare l uuid;
begin
  foreach l in array coalesce(p_locations, '{}') loop perform private.require_location(l); end loop;
end;
$$;

CREATE OR REPLACE FUNCTION private.require_caller(p_counter uuid)
 RETURNS shifts
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare c public.counters; s public.shifts; v_uid uuid := (select auth.uid()); v_provider_user uuid; v_ok boolean := false;
begin
  select * into c from public.counters where id = p_counter and entity_id = private.require_entity() and deleted_at is null;
  if c.id is null or c.type <> 'service' then perform private.fail('invalid_counter'); end if;
  perform set_config('qd.checked_module', 'calling', true);
  perform private.require_location(c.location_id);
  s := private.counter_shift(p_counter);
  if s.id is null then perform private.fail('no_shift_now'); end if;
  select user_id into v_provider_user from public.providers where id = s.provider_id;
  -- An operator calls in their own waiting areas, or at a counter they were put at.
  if c.call_by in ('operator', 'both') and private.has_permission('calls.manage')
     and (private.runs_hall(s.hall_id) or exists (select 1 from public.user_counters uc where uc.user_id = v_uid and uc.counter_id = p_counter)) then v_ok := true; end if;
  if not v_ok and c.call_by in ('provider', 'both') and private.has_permission('calls.create')
     and (v_provider_user = v_uid or exists (select 1 from public.user_counters uc where uc.user_id = v_uid and uc.counter_id = p_counter)) then
    v_ok := true;
  end if;
  if not v_ok then perform private.fail('forbidden', 'calls.create'); end if;
  return s;
end;
$$;

CREATE OR REPLACE FUNCTION public.my_counters(p_location_id uuid)
 RETURNS TABLE(id uuid, name text, number integer, type text, assigned boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_entity(); v_all boolean;
begin
  perform private.require_location(p_location_id);
  v_all := private.is_super_admin() or private.has_permission('counters.manage');
  return query
  select c.id, c.name, c.number, c.type,
    exists (select 1 from public.user_counters uc where uc.counter_id = c.id and uc.user_id = (select auth.uid()))
  from public.counters c
  where c.location_id = p_location_id and c.entity_id = v_entity and c.deleted_at is null
    and (v_all or private.at_counter(c.id))
  order by c.number;
end;
$$;

-- ---------------------------------------------------------------- 2. the screens of one counter or waiting area

CREATE OR REPLACE FUNCTION public.counter_view(p_counter_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_entity uuid := private.require_any_permission(array['calls.create', 'calls.manage', 'visits.view']); c public.counters; s public.shifts; cur public.queue_entries; v_names boolean;
  r jsonb; v_date date; v_target int; v_hall_seats int; v_occ int; v_hall_waiting int; v_mine int; v_today_median numeric; v_served int;
begin
  select * into c from public.counters where id = p_counter_id and entity_id = v_entity and deleted_at is null;
  if c.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(c.location_id);
  v_names := private.allowed_at('contacts.view', c.location_id);
  v_date := private.business_date(c.location_id);
  s := private.counter_shift(p_counter_id);
  if not (private.at_counter(c.id) or private.runs_hall(coalesce(s.hall_id, c.default_hall_id))) then perform private.fail('not_your_counter'); end if;
  cur := private.counter_current(p_counter_id);
  r := private.queue_rules(v_entity, c.location_id);
  if s.id is not null then
    select target_minutes into v_target from public.providers where id = s.provider_id;
    select seats into v_hall_seats from public.halls where id = s.hall_id;
    v_occ := private.hall_occupied(s.hall_id);
    select count(*) into v_hall_waiting from public.queue_entries q join public.shifts x on x.id = q.shift_id
      where x.hall_id = s.hall_id and q.closed_at is null and q.state in ('waiting', 'moved_back');
    v_mine := private.waiting_ahead(s.queue_id);
    select percentile_cont(0.5) within group (order by (e.data ->> 'service_seconds')::numeric / 60), count(*)
      into v_today_median, v_served
    from public.events e where e.kind = 'queue.served' and e.counter_id = p_counter_id and (e.data ->> 'business_date')::date = v_date
      and not coalesce((e.data ->> 'low_confidence')::boolean, false)
      and not exists (select 1 from public.events x where x.reverses_event_id = e.id);
  end if;
  return jsonb_build_object(
    'counter', jsonb_build_object('id', c.id, 'name', c.name, 'number', c.number, 'call_by', c.call_by, 'location_id', c.location_id),
    'rules', r,
    'shift', case when s.id is null then null else jsonb_build_object('id', s.id, 'provider_id', s.provider_id,
      'provider_name', (select name from public.providers where id = s.provider_id), 'starts_at', s.starts_at, 'ends_at', s.ends_at,
      'overrun_minutes', s.overrun_minutes, 'hall_id', s.hall_id, 'hall_name', (select name from public.halls where id = s.hall_id), 'queue_id', s.queue_id) end,
    'current', case when cur.id is null then null else private.queue_row(cur, v_names) end,
    'waiting', coalesce((select jsonb_agg(private.queue_row(q, v_names) order by q.sort_key) from public.queue_entries q
      where q.queue_id = s.queue_id and q.closed_at is null and q.state in ('waiting', 'moved_back')), '[]'::jsonb),
    'missed', coalesce((select jsonb_agg(private.queue_row(q, v_names) order by q.sort_key) from public.queue_entries q
      where q.queue_id = s.queue_id and q.closed_at is null and q.state = 'missed'), '[]'::jsonb),
    'served', coalesce((select jsonb_agg(y.x order by y.ts desc) from (
      select private.queue_row(q, v_names) || jsonb_build_object('served_at', e.occurred_at,
        'service_seconds', (e.data ->> 'service_seconds')::int, 'called_at', e.data -> 'before' ->> 'last_called_at',
        'low_confidence', coalesce((e.data ->> 'low_confidence')::boolean, false),
        'went_to', (select coalesce(jsonb_agg(distinct oc.name), '[]'::jsonb) from public.events t join public.counters oc on oc.id = t.counter_id
                    where t.visit_id = q.visit_id and t.seq > e.seq and (t.kind = 'touch.tapped' or t.kind = 'order.created')
                      and not exists (select 1 from public.events z where z.reverses_event_id = t.id)),
        'waited_seconds', extract(epoch from (e.data -> 'before' ->> 'last_called_at')::timestamptz - q.entered_at)::int) as x, e.occurred_at as ts
      from public.events e join public.queue_entries q on q.id = e.queue_entry_id
      where e.kind = 'queue.served' and e.counter_id = p_counter_id and (e.data ->> 'business_date')::date = v_date
        and not exists (select 1 from public.events z where z.reverses_event_id = e.id)
      order by e.occurred_at desc limit 50) y), '[]'::jsonb),
    'stats', jsonb_build_object('median_today', v_today_median, 'median_30',
      case when s.id is not null then (select percentile_cont(0.5) within group (order by (e.data ->> 'service_seconds')::numeric / 60)
        from public.events e where e.kind = 'queue.served' and (e.data ->> 'provider_id')::uuid = s.provider_id and e.occurred_at >= now() - interval '30 days'
          and not coalesce((e.data ->> 'low_confidence')::boolean, false)
          and not exists (select 1 from public.events x where x.reverses_event_id = e.id)) end,
      'median_used', case when s.id is not null then private.provider_median(s.provider_id, c.location_id) end,
      'target', v_target, 'served_today', coalesce(v_served, 0)),
    'hall', case when s.id is null then null else jsonb_build_object('seats', v_hall_seats, 'occupied', v_occ, 'waiting', v_hall_waiting, 'mine', v_mine) end,
    'last_pressure_at', (select max(e.occurred_at) from public.events e where e.counter_id = p_counter_id and e.kind = 'prompt.shown' and e.data ->> 'prompt' = 'pressure'),
    'can_out_of_order', private.has_permission('calls.out_of_order') or private.has_permission('calls.manage')
      or coalesce(private.setting_value(v_entity, 'calls.provider_out_of_order', c.location_id, 'user', (select auth.uid())), 'false'::jsonb) = 'true'::jsonb,
    'show_occupancy', private.has_permission('calls.manage') or coalesce(private.setting_value(v_entity, 'provider.show_hall_occupancy', c.location_id), 'false'::jsonb) = 'true'::jsonb,
    'can_message', coalesce(private.setting_value(v_entity, 'provider.can_message_operators', c.location_id), 'true'::jsonb) = 'true'::jsonb,
    'others', case when s.id is not null and coalesce(private.setting_value(v_entity, 'provider.show_other_waiting', c.location_id, 'provider', s.provider_id), 'false'::jsonb) = 'true'::jsonb
      then coalesce((select jsonb_agg(jsonb_build_object('provider_name', pv.name, 'waiting', private.waiting_ahead(o.queue_id)))
        from public.shifts o join public.providers pv on pv.id = o.provider_id
        where o.hall_id = s.hall_id and o.id <> s.id and private.shift_open_now(o)), '[]'::jsonb) end);
end;
$$;

CREATE OR REPLACE FUNCTION public.touchpoint_view(p_counter_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_any_permission(array['touches.create', 'visits.view']); c public.counters; v_date date;
begin
  select * into c from public.counters where id = p_counter_id and entity_id = v_entity and deleted_at is null and type = 'touchpoint';
  if c.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(c.location_id);
  perform private.require_at_counter(c.id, c.location_id);
  v_date := private.business_date(c.location_id);
  return jsonb_build_object(
    'counter', jsonb_build_object('id', c.id, 'name', c.name, 'location_id', c.location_id),
    'can_reprint', coalesce(private.setting_value(v_entity, 'counters.reprint_allowed', c.location_id, 'counter', c.id), 'false'::jsonb) = 'true'::jsonb,
    'can_book', coalesce(private.setting_value(v_entity, 'touchpoint.can_book', c.location_id, 'counter', c.id), 'true'::jsonb) = 'true'::jsonb,
    'taps', coalesce((select jsonb_agg(jsonb_build_object('event_id', e.id, 'at', e.occurred_at, 'visit_id', v.id,
        'token', case v.token_series when 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
        'person_name', case when private.allowed_at('contacts.view', c.location_id) then pr.name end,
        'credited_provider_name', (select name from public.providers where id = (e.data ->> 'credited_provider_id')::uuid)) order by e.seq desc)
      from public.events e join public.visits v on v.id = e.visit_id left join public.persons pr on pr.id = v.person_id
      where e.counter_id = c.id and e.kind = 'touch.tapped' and (e.data ->> 'business_date')::date = v_date
        and not exists (select 1 from public.events r where r.reverses_event_id = e.id)), '[]'::jsonb));
end;
$$;

CREATE OR REPLACE FUNCTION public.pipeline_view(p_counter_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_any_permission(array['orders.create', 'orders.advance', 'orders.otc_token', 'visits.view']); c public.counters; v_names boolean; v_date date;
begin
  select * into c from public.counters where id = p_counter_id and entity_id = v_entity and deleted_at is null;
  if c.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(c.location_id);
  v_names := private.allowed_at('contacts.view', c.location_id);
  perform private.require_at_counter(c.id, c.location_id);
  v_date := private.business_date(c.location_id);
  return jsonb_build_object(
    'counter', jsonb_build_object('id', c.id, 'name', c.name, 'type', c.type, 'location_id', c.location_id),
    'sees_trail', coalesce(private.setting_value(v_entity, 'pipeline.entry_sees_trail', c.location_id, 'counter', c.id), 'true'::jsonb) = 'true'::jsonb,
    'sees_last_visits', coalesce(private.setting_value(v_entity, 'pipeline.entry_sees_last_visits', c.location_id, 'counter', c.id), 'true'::jsonb) = 'true'::jsonb,
    'entry_for', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'capacity', p.capacity,
        'open', (select count(*) from public.pipeline_orders o where o.pipeline_id = p.id and o.status = 'open' and o.ready_at is null)) order by p.name)
      from public.pipelines p join public.pipeline_entry_counters pe on pe.pipeline_id = p.id
      where pe.counter_id = c.id and p.deleted_at is null), '[]'::jsonb),
    'boards', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'capacity', p.capacity,
        'ready_minutes', coalesce((private.setting_value(v_entity, 'pipeline.ready_on_tv_minutes', c.location_id, 'pipeline', p.id) #>> '{}')::int, 3),
        'stages', (select jsonb_agg(jsonb_build_object('position', s.position, 'name', s.name, 'is_done', s.is_done) order by s.position)
                   from public.pipeline_stages s join public.pipeline_versions pv on pv.id = s.pipeline_version_id
                   where pv.pipeline_id = p.id and pv.version = p.current_version),
        'orders', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'visit_id', o.visit_id, 'stage_position', o.stage_position,
            'stage_name', (select name from public.pipeline_stages where pipeline_version_id = o.pipeline_version_id and position = o.stage_position),
            'last_position', (select max(position) from public.pipeline_stages where pipeline_version_id = o.pipeline_version_id),
            'next_name', (select name from public.pipeline_stages where pipeline_version_id = o.pipeline_version_id and position = o.stage_position + 1),
            'opened_at', o.opened_at, 'stage_entered_at', o.stage_entered_at, 'started_at', o.started_at, 'ready_at', o.ready_at,
            'token', case v.token_series when 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
            'person_name', case when v_names then pr.name end, 'phone', case when v_names then private.phone_for_viewer(ct.phone_e164, c.location_id) end)
            order by o.opened_at)
          from public.pipeline_orders o join public.visits v on v.id = o.visit_id
          left join public.persons pr on pr.id = v.person_id left join public.contacts ct on ct.id = pr.contact_id
          where o.pipeline_id = p.id and o.status = 'open' and (o.ready_at is null or v.business_date = v_date)), '[]'::jsonb)) order by p.name)
      from public.pipelines p
      where p.location_id = c.location_id and p.deleted_at is null
        and exists (select 1 from public.pipeline_stages s join public.pipeline_versions pv on pv.id = s.pipeline_version_id
                    where pv.pipeline_id = p.id and pv.version = p.current_version and (s.counter_id = c.id or (c.type = 'pipeline' and s.counter_id is null)))), '[]'::jsonb));
end;
$$;

CREATE OR REPLACE FUNCTION public.hall_desk_view(p_hall_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_permission('calls.manage'); h public.halls; v_names boolean; v_date date;
begin
  select * into h from public.halls where id = p_hall_id and entity_id = v_entity and deleted_at is null;
  if h.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(h.location_id);
  v_names := private.allowed_at('contacts.view', h.location_id);
  perform private.require_hall(h.id);
  v_date := private.business_date(h.location_id);
  return jsonb_build_object(
    'hall', jsonb_build_object('id', h.id, 'name', h.name, 'seats', h.seats, 'occupied', private.hall_occupied(h.id), 'location_id', h.location_id),
    'rules', private.queue_rules(v_entity, h.location_id),
    'wait_gap_minutes', coalesce((private.setting_value(v_entity, 'prompts.wait_gap_minutes', h.location_id) #>> '{}')::int, 30),
    'overrun_enabled', coalesce(private.setting_value(v_entity, 'prompts.overrun_enabled', h.location_id), 'true'::jsonb) = 'true'::jsonb,
    'columns', coalesce((select jsonb_agg(jsonb_build_object(
        'shift_id', s.id, 'provider_id', s.provider_id, 'provider_name', pv.name, 'counter_id', c.id, 'counter_name', c.name, 'call_by', c.call_by,
        'starts_at', s.starts_at, 'ends_at', s.ends_at, 'overrun_minutes', s.overrun_minutes,
        'median_minutes', private.provider_median(s.provider_id, s.location_id),
        'current', (select private.queue_row(q, v_names) from public.queue_entries q where q.called_by_counter_id = c.id and q.closed_at is null
                    and q.state in ('called', 'in_service') order by q.last_called_at desc limit 1),
        'waiting', coalesce((select jsonb_agg(private.queue_row(q, v_names) order by q.sort_key) from public.queue_entries q
                    where q.queue_id = s.queue_id and q.closed_at is null and q.state in ('waiting', 'moved_back')), '[]'::jsonb),
        'missed', coalesce((select jsonb_agg(private.queue_row(q, v_names) order by q.sort_key) from public.queue_entries q
                    where q.queue_id = s.queue_id and q.closed_at is null and q.state = 'missed'), '[]'::jsonb)) order by c.name)
      from public.shifts s join public.providers pv on pv.id = s.provider_id join public.counters c on c.id = s.counter_id
      where s.hall_id = h.id and private.shift_open_now(s) and now() >= s.starts_at - interval '30 minutes'), '[]'::jsonb),
    -- Served today and not in any queue now: candidates for "Returning".
    'returning_soon', coalesce((select jsonb_agg(jsonb_build_object('visit_id', v.id,
        'token', case v.token_series when 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
        'person_name', case when v_names then pr.name end, 'provider_id', last.provider_id) order by last.closed_at desc)
      from public.visits v
      join lateral (select q.provider_id, q.closed_at from public.queue_entries q join public.shifts s2 on s2.id = q.shift_id
                    where q.visit_id = v.id and q.state = 'served' and s2.hall_id = h.id order by q.closed_at desc limit 1) last on true
      left join public.persons pr on pr.id = v.person_id
      where v.location_id = h.location_id and v.business_date = v_date and v.status = 'open'
        and not exists (select 1 from public.queue_entries q where q.visit_id = v.id and q.closed_at is null)), '[]'::jsonb),
    'return_from', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'type', c.type) order by c.type, c.name)
      from public.counters c where c.location_id = h.location_id and c.type in ('touchpoint', 'pipeline') and c.deleted_at is null), '[]'::jsonb),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'body', m.body, 'created_at', m.created_at,
        'provider_name', (select name from public.providers where id = m.provider_id)) order by m.created_at desc)
      from public.provider_messages m where m.hall_id = h.id and m.created_at >= now() - interval '18 hours'), '[]'::jsonb),
    'last_prompt_at', (select jsonb_object_agg(p.k, p.last_at) from (select e.data ->> 'prompt' k, max(e.occurred_at) as last_at from public.events e
      where e.location_id = h.location_id and e.kind = 'prompt.shown' and e.data ->> 'prompt' in ('wait_gap', 'overrun')
        and e.data ->> 'hall_id' = h.id::text and e.occurred_at >= now() - interval '1 hour'
      group by 1) p));
end;
$$;

CREATE OR REPLACE FUNCTION public.front_desk_view(p_location_id uuid, p_counter_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_permission('visits.view'); v_date date; v_names boolean; v_full boolean;
begin
  if not private.desk_work() then perform private.fail('forbidden'); end if;
  perform private.require_location(p_location_id);
  v_names := private.allowed_at('contacts.view', p_location_id);
  v_full := private.allowed_at('contacts.phone_full', p_location_id);
  if p_counter_id is not null then perform private.require_at_counter(p_counter_id, p_location_id); end if;
  v_date := private.business_date(p_location_id);
  return jsonb_build_object(
    'business_date', v_date,
    'auto_print', coalesce(private.setting_value(v_entity, 'counters.auto_print', p_location_id, 'counter', p_counter_id), 'true'::jsonb),
    'booked', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'reference', b.reference, 'person_name', case when v_names then pr.name end,
        'phone', case when v_full then c.phone_e164 else private.mask_phone(c.phone_e164) end, 'provider_name', pv.name, 'provider_id', b.provider_id, 'shift_id', b.shift_id,
        'bracket_start', b.bracket_start, 'source_kind', b.source_kind, 'no_mobile', b.no_mobile,
        'provider_on_shift', private.shift_open_now(s)) order by b.bracket_start, b.reference)
      from public.bookings b join public.persons pr on pr.id = b.person_id left join public.contacts c on c.id = pr.contact_id
      join public.providers pv on pv.id = b.provider_id join public.shifts s on s.id = b.shift_id
      where b.entity_id = v_entity and b.location_id = p_location_id and b.business_date = v_date and b.status = 'booked'), '[]'::jsonb),
    'visits', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'token_series', v.token_series, 'token_number', v.token_number,
        'token', case v.token_series when 'main' then coalesce(pv.display_prefix || '-', '') || v.token_number else v.token_series || '-' || v.token_number end,
        'person_name', case when v_names then pr.name end, 'provider_name', pv.name, 'kind', v.kind, 'status', v.status, 'outcome', v.outcome,
        'checked_in_at', v.checked_in_at, 'checked_out_at', v.checked_out_at, 'state', q.state, 'last_called_at', q.last_called_at,
        'ahead', case when q.state in ('waiting', 'moved_back') then private.waiting_ahead(q.queue_id, q.sort_key) end,
        'source_counter_id', v.source_counter_id, 'cap_override', v.cap_override, 'booking_source', b.source_kind, 'label', q.label)
        order by v.checked_in_at desc)
      from public.visits v
      left join lateral (select * from public.queue_entries qe where qe.visit_id = v.id order by qe.created_at desc limit 1) q on true
      left join public.providers pv on pv.id = q.provider_id
      left join public.persons pr on pr.id = v.person_id
      left join public.bookings b on b.id = v.booking_id
      where v.entity_id = v_entity and v.location_id = p_location_id and v.business_date = v_date and v.status <> 'undone'), '[]'::jsonb),
    'providers', coalesce((select jsonb_agg(jsonb_build_object('shift_id', s.id, 'provider_name', pv.name, 'counter_name', c.name, 'hall_id', s.hall_id,
        'starts_at', s.starts_at, 'ends_at', s.ends_at, 'on_now', private.shift_open_now(s) and now() >= s.starts_at - interval '30 minutes',
        'waiting', private.waiting_ahead(s.queue_id), 'median_minutes', private.provider_median(s.provider_id, s.location_id),
        'prebook_cap', s.prebook_cap, 'prebook_block', s.prebook_block, 'booked', private.shift_booked_count(s.id),
        'walkin_cap', s.walkin_cap, 'walkin_block', s.walkin_block,
        'walkins', (select count(*) from public.visits v join public.queue_entries q on q.visit_id = v.id where q.shift_id = s.id and v.kind = 'walk_in' and v.status <> 'undone'),
        'online_cap', s.online_cap, 'online', private.shift_booked_count(s.id, 'link')) order by s.starts_at, pv.name)
      from public.shifts s join public.providers pv on pv.id = s.provider_id join public.counters c on c.id = s.counter_id
      where s.entity_id = v_entity and s.location_id = p_location_id and s.business_date = v_date and s.status = 'active'), '[]'::jsonb),
    'halls', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name, 'seats', h.seats,
        'occupied', (select coalesce(sum(v.headcount), 0) from public.visits v where v.hall_id = h.id and v.business_date = v_date and v.status = 'open')))
      from public.halls h where h.location_id = p_location_id and h.deleted_at is null), '[]'::jsonb),
    'desk', case when p_counter_id is not null then jsonb_build_object(
        'check_ins', (select count(*) from public.events e where e.counter_id = p_counter_id and e.kind = 'visit.checked_in' and (e.data ->> 'business_date')::date = v_date
                       and not exists (select 1 from public.events r where r.reverses_event_id = e.id)),
        'walk_ins', (select count(*) from public.events e where e.counter_id = p_counter_id and e.kind = 'visit.walk_in' and (e.data ->> 'business_date')::date = v_date
                       and not exists (select 1 from public.events r where r.reverses_event_id = e.id)),
        'bookings', (select count(*) from public.bookings b where b.source_counter_id = p_counter_id and b.created_at >= now() - interval '24 hours'
                       and private.business_date(b.location_id, b.created_at) = v_date),
        'no_mobile', (select count(*) from public.events e where e.counter_id = p_counter_id and e.kind = 'no_mobile.used' and e.occurred_at >= now() - interval '24 hours'
                       and private.business_date(p_location_id, e.occurred_at) = v_date),
        'overrides', (select count(*) from public.events e where e.counter_id = p_counter_id and e.kind = 'cap.override' and e.occurred_at >= now() - interval '24 hours'
                       and private.business_date(p_location_id, e.occurred_at) = v_date)) end);
end;
$$;

-- ---------------------------------------------------------------- 3. the actions of one counter or waiting area

CREATE OR REPLACE FUNCTION public.tap(p_client_event_id uuid, p_counter_id uuid, p_visit_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_permission('touches.create'); v_prior jsonb; v public.visits; v_id uuid; v_provider uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'tap');
  if v_prior is not null then return v_prior; end if;
  v := private.open_visit_for(v_entity, p_visit_id);
  if not exists (select 1 from public.counters where id = p_counter_id and location_id = v.location_id and type = 'touchpoint' and deleted_at is null) then
    perform private.fail('invalid_counter');
  end if;
  perform private.require_at_counter(p_counter_id, v.location_id);
  if v.business_date <> private.business_date(v.location_id) then perform private.fail('not_today'); end if;
  v_provider := private.last_served_provider(v.id);
  v_id := private.write_event(v_entity, v.location_id, 'touch.tapped', p_client_event_id,
    jsonb_build_object('group', p_client_event_id, 'credited_provider_id', v_provider, 'business_date', v.business_date), null, v.id, p_counter_id);
  update public.visits set last_activity_at = now() where id = v.id;
  perform private.broadcast_location(v.location_id, 'touch.tapped', jsonb_build_object('visit_id', v.id));
  perform private.broadcast('counter:' || p_counter_id, 'touch.tapped', jsonb_build_object('visit_id', v.id));
  return private.receipt_put(v_entity, p_client_event_id, 'tap', jsonb_build_object('event_id', v_id, 'visit_id', v.id,
    'credited_provider_name', (select name from public.providers where id = v_provider)));
end;
$$;

CREATE OR REPLACE FUNCTION public.create_order(p_client_event_id uuid, p_pipeline_id uuid, p_visit_id uuid, p_counter_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_permission('orders.create'); v_prior jsonb; v public.visits; v_order uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'create_order');
  if v_prior is not null then return v_prior; end if;
  v := private.open_visit_for(v_entity, p_visit_id);
  if v.business_date <> private.business_date(v.location_id) then perform private.fail('not_today'); end if;
  if p_counter_id is not null then perform private.require_at_counter(p_counter_id, v.location_id); end if;
  v_order := private.start_order(v_entity, p_client_event_id, p_pipeline_id, v, p_counter_id);
  perform private.audit(v_entity, 'orders.created', 'pipeline_order', v_order::text, jsonb_build_object('pipeline_id', p_pipeline_id), v.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'create_order', private.order_result(v_order));
end;
$$;

CREATE OR REPLACE FUNCTION public.issue_otc_token(p_client_event_id uuid, p_pipeline_id uuid, p_counter_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_entity uuid := private.require_permission('orders.otc_token'); v_prior jsonb; v_loc uuid; v_date date; v_person uuid; v_n int;
  v_visit uuid; v public.visits; v_order uuid; v_no_mobile boolean := coalesce((p ->> 'no_mobile')::boolean, false); v_contact uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'issue_otc_token');
  if v_prior is not null then return v_prior; end if;
  select location_id into v_loc from public.pipelines where id = p_pipeline_id and entity_id = v_entity and deleted_at is null;
  if v_loc is null then perform private.fail('not_found'); end if;
  perform private.require_location(v_loc);
  if p_counter_id is not null then perform private.require_at_counter(p_counter_id, v_loc); end if;
  if v_no_mobile and not private.has_permission('bookings.no_mobile') then perform private.fail('forbidden', 'bookings.no_mobile'); end if;
  v_date := private.business_date(v_loc);
  v_person := private.resolve_person(v_entity, p);
  v_n := private.issue_token(v_entity, v_loc, v_date, 'P');
  insert into public.visits (entity_id, location_id, business_date, person_id, kind, token_series, token_number, source_counter_id, no_mobile, created_by)
  values (v_entity, v_loc, v_date, v_person, 'otc', 'P', v_n, p_counter_id, v_no_mobile, (select auth.uid()))
  returning * into v;
  v_visit := v.id;
  perform private.write_event(v_entity, v_loc, 'visit.otc', p_client_event_id,
    jsonb_build_object('token_series', 'P', 'token_number', v_n, 'headcount', 1, 'business_date', v_date, 'group', p_client_event_id, 'pipeline_id', p_pipeline_id),
    null, v_visit, p_counter_id);
  if v_no_mobile then
    perform private.write_event(v_entity, v_loc, 'no_mobile.used', private.sub_event_id(p_client_event_id, 'no_mobile'), jsonb_build_object('group', p_client_event_id), null, v_visit, p_counter_id);
  end if;
  select contact_id into v_contact from public.persons where id = v_person;
  if v_contact is not null and coalesce((p ->> 'consent')::boolean, false) then
    insert into public.consents (entity_id, contact_id, location_id, given, channel, source, recorded_by)
    values (v_entity, v_contact, v_loc, true, 'messages', 'desk', (select auth.uid()));
  end if;
  v_order := private.start_order(v_entity, p_client_event_id, p_pipeline_id, v, p_counter_id);
  perform private.audit(v_entity, 'visits.otc', 'visit', v_visit::text, jsonb_build_object('no_mobile', v_no_mobile), v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'issue_otc_token', private.token_view(v_visit) || jsonb_build_object('order_id', v_order));
end;
$$;

CREATE OR REPLACE FUNCTION public.advance_order(p_client_event_id uuid, p_order_id uuid, p_counter_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_entity uuid := private.require_permission('orders.advance'); v_prior jsonb; o public.pipeline_orders; v_before jsonb; v_last int;
  v_next int; v_kind text; v_name text;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'advance_order');
  if v_prior is not null then return v_prior; end if;
  select * into o from public.pipeline_orders where id = p_order_id and entity_id = v_entity for update;
  if o.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(o.location_id);
  perform private.require_pipeline_counter(o.pipeline_id, o.location_id, p_counter_id);
  if o.status <> 'open' or o.ready_at is not null then perform private.fail('order_done'); end if;
  select max(position) into v_last from public.pipeline_stages where pipeline_version_id = o.pipeline_version_id;
  v_next := o.stage_position + 1;
  select name into v_name from public.pipeline_stages where pipeline_version_id = o.pipeline_version_id and position = v_next;
  v_before := private.order_snap(o.id);
  update public.pipeline_orders set stage_position = v_next, stage_entered_at = now(),
    started_at = case when o.stage_position = 1 then now() else started_at end,
    ready_at = case when v_next = v_last then now() else ready_at end
  where id = o.id;
  v_kind := case when v_next = v_last then 'order.ready' else 'order.stage_advanced' end;
  perform private.order_event(v_entity, o.location_id, v_kind, p_client_event_id, p_client_event_id, o.id, p_counter_id, v_before,
    jsonb_build_object('stage', v_next, 'stage_name', v_name, 'stage_seconds', extract(epoch from now() - o.stage_entered_at)::int));
  perform private.broadcast_location(o.location_id, v_kind, jsonb_build_object('order_id', o.id));
  perform private.broadcast('pipeline:' || o.pipeline_id, v_kind, jsonb_build_object('order_id', o.id));
  return private.receipt_put(v_entity, p_client_event_id, 'advance_order', private.order_result(o.id) || jsonb_build_object('ready', v_next = v_last));
end;
$$;

CREATE OR REPLACE FUNCTION public.collect_order(p_client_event_id uuid, p_order_id uuid, p_counter_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_permission('orders.advance'); v_prior jsonb; o public.pipeline_orders; v_before jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'collect_order');
  if v_prior is not null then return v_prior; end if;
  select * into o from public.pipeline_orders where id = p_order_id and entity_id = v_entity for update;
  if o.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(o.location_id);
  perform private.require_pipeline_counter(o.pipeline_id, o.location_id, p_counter_id);
  if o.status <> 'open' or o.ready_at is null then perform private.fail('order_not_ready'); end if;
  v_before := private.order_snap(o.id);
  update public.pipeline_orders set status = 'collected', collected_at = now(), closed_at = now() where id = o.id;
  perform private.order_event(v_entity, o.location_id, 'order.collected', p_client_event_id, p_client_event_id, o.id, p_counter_id, v_before);
  perform private.broadcast('pipeline:' || o.pipeline_id, 'order.collected', jsonb_build_object('order_id', o.id));
  return private.receipt_put(v_entity, p_client_event_id, 'collect_order', private.order_result(o.id));
end;
$$;

CREATE OR REPLACE FUNCTION public.print_slip(p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_permission('orders.advance'); o public.pipeline_orders; v public.visits;
begin
  select * into o from public.pipeline_orders where id = p_order_id and entity_id = v_entity;
  if o.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(o.location_id);
  perform private.require_pipeline_counter(o.pipeline_id, o.location_id, null);
  select * into v from public.visits where id = o.visit_id;
  return jsonb_build_object(
    'token', case v.token_series when 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
    'person_name', case when private.allowed_at('contacts.view', o.location_id) then (select name from public.persons where id = v.person_id) end,
    'pipeline_name', (select name from public.pipelines where id = o.pipeline_id),
    'opened_at', o.opened_at, 'started_at', o.started_at, 'ready_at', o.ready_at,
    'stage_seconds', case when o.ready_at is not null and o.started_at is not null then extract(epoch from o.ready_at - o.started_at)::int end,
    'shows_durations', coalesce(private.setting_value(v_entity, 'print.slip_shows_stage_durations', o.location_id, 'pipeline', o.pipeline_id), 'true'::jsonb) = 'true'::jsonb,
    'instructions', private.setting_value(v_entity, 'print.slip_instructions', o.location_id, 'pipeline', o.pipeline_id) #>> '{}',
    'organisation_name', (select name from public.entities where id = o.entity_id),
    'location_name', (select name from public.locations where id = o.location_id),
    'location_phone', (select phone from public.locations where id = o.location_id),
    'time_zone', private.location_tz(o.location_id),
    'head', private.print_head(o.location_id),
    'fields', private.setting_value(v_entity, 'print.token_template', o.location_id),
    'qr_code', private.print_qr_code(v_entity, o.location_id));
end;
$$;

CREATE OR REPLACE FUNCTION public.checkout(p_client_event_id uuid, p_visit_id uuid, p_counter_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_permission('visits.checkout'); v_prior jsonb; v public.visits; v_id uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'checkout');
  if v_prior is not null then return v_prior; end if;
  v := private.open_visit_for(v_entity, p_visit_id);
  if p_counter_id is not null then perform private.require_at_counter(p_counter_id, v.location_id); end if;
  v_id := private.close_visit(v_entity, p_client_event_id, v, now(), 'manual', p_counter_id);
  perform private.audit(v_entity, 'visits.checked_out', 'visit', v.id::text, jsonb_build_object('kind', 'manual'), v.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'checkout',
    jsonb_build_object('event_id', v_id, 'outcome', (select outcome from public.visits where id = v.id)));
end;
$$;

CREATE OR REPLACE FUNCTION public.answer_prompt(p_client_event_id uuid, p_location_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_entity uuid := private.require_any_permission(array['calls.manage', 'calls.create']); v_prior jsonb;
  v_counter uuid := nullif(p ->> 'counter_id', '')::uuid; v_hall uuid := nullif(p ->> 'hall_id', '')::uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'answer_prompt');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  if coalesce(p ->> 'prompt', '') not in ('wait_gap', 'overrun', 'pressure') then perform private.fail('invalid_value'); end if;
  if coalesce(p ->> 'answer', '') not in ('shown', 'started', 'dismissed') then perform private.fail('invalid_value'); end if;
  if v_counter is not null then
    if not exists (select 1 from public.counters where id = v_counter and location_id = p_location_id) then perform private.fail('invalid_counter'); end if;
    if not (private.at_counter(v_counter) or private.runs_hall((private.counter_shift(v_counter)).hall_id)) then perform private.fail('not_your_counter'); end if;
  end if;
  if v_hall is not null then
    if not exists (select 1 from public.halls where id = v_hall and location_id = p_location_id) then perform private.fail('not_found'); end if;
    perform private.require_hall(v_hall);
  end if;
  perform private.write_event(v_entity, p_location_id, 'prompt.shown', private.sub_event_id(p_client_event_id, 'prompt_shown'),
    jsonb_build_object('prompt', p ->> 'prompt', 'offered', p -> 'offered', 'hall_id', v_hall), null, null, v_counter);
  perform private.write_event(v_entity, p_location_id, 'prompt.answered', private.sub_event_id(p_client_event_id, 'prompt_answered'),
    jsonb_build_object('prompt', p ->> 'prompt', 'answer', p ->> 'answer', 'hall_id', v_hall), null, null, v_counter);
  return private.receipt_put(v_entity, p_client_event_id, 'answer_prompt', jsonb_build_object('ok', true));
end;
$$;

CREATE OR REPLACE FUNCTION public.transfer(p_client_event_id uuid, p_entry_id uuid, p_to_shift_id uuid, p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_entity uuid := private.require_permission('transfers.create'); v_prior jsonb; q public.queue_entries; s public.shifts; v_before jsonb;
  v_new uuid; v_guard jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'transfer');
  if v_prior is not null then return v_prior; end if;
  select * into q from public.queue_entries where id = p_entry_id and entity_id = v_entity for update;
  if q.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(q.location_id);
  perform private.require_queue_of(q.shift_id);
  if q.closed_at is not null or q.state not in ('waiting', 'moved_back', 'missed') then perform private.fail('not_waiting'); end if;
  select * into s from public.shifts where id = p_to_shift_id and location_id = q.location_id;
  if s.id is null or not private.shift_open_now(s) then perform private.fail('provider_not_on_shift'); end if;
  if s.queue_id = q.queue_id then perform private.fail('same_queue'); end if;
  v_guard := private.last_visit_guard(v_entity, q.id, s.provider_id);
  if (v_guard ->> 'fires')::boolean and not coalesce((p ->> 'guard_override')::boolean, false) then perform private.fail('guard_not_confirmed'); end if;

  v_before := private.qe_snap(q.id);
  update public.queue_entries set state = 'transferred_out', closed_at = now() where id = q.id;
  perform private.qe_event(v_entity, q.location_id, 'queue.transferred_out', private.sub_event_id(p_client_event_id, 'out'), p_client_event_id, q.id, null, v_before,
    jsonb_build_object('to_shift_id', s.id));
  insert into public.queue_entries (entity_id, location_id, queue_id, visit_id, shift_id, provider_id, sort_key, state, label, origin_checkin_at)
  values (v_entity, q.location_id, s.queue_id, q.visit_id, s.id, s.provider_id, extract(epoch from q.origin_checkin_at)::numeric, 'waiting', 'transferred', q.origin_checkin_at)
  returning id into v_new;
  perform private.qe_event(v_entity, q.location_id, 'queue.transferred_in', private.sub_event_id(p_client_event_id, 'in'), p_client_event_id, v_new, null, null,
    jsonb_build_object('from_entry_id', q.id));
  if (v_guard ->> 'fires')::boolean then
    perform private.write_event(v_entity, q.location_id, 'guard.override', private.sub_event_id(p_client_event_id, 'guard'),
      jsonb_build_object('group', p_client_event_id, 'rules', v_guard -> 'rules'), null, q.visit_id, null, null, v_new);
  end if;
  perform private.log_prompt(v_entity, q.location_id, p_client_event_id, p -> 'prompt', q.visit_id);
  perform private.after_call(q.location_id, s.counter_id, s.queue_id, s.hall_id, 'queue.transferred_in');
  perform private.broadcast('queue:' || q.queue_id, 'queue.transferred_out', jsonb_build_object('queue_entry_id', q.id));
  perform private.audit(v_entity, 'queue.transferred', 'queue_entry', v_new::text, jsonb_build_object('from', q.id, 'guard_override', (v_guard ->> 'fires')::boolean), q.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'transfer', jsonb_build_object('queue_entry_id', v_new, 'event_id', private.group_event(v_entity, p_client_event_id)));
end;
$$;

CREATE OR REPLACE FUNCTION public.transfer_guard(p_entry_id uuid, p_to_shift_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_permission('transfers.create'); v_loc uuid; v_to uuid; v_from uuid;
begin
  select location_id, shift_id into v_loc, v_from from public.queue_entries where id = p_entry_id and entity_id = v_entity;
  if v_loc is null then perform private.fail('not_found'); end if;
  perform private.require_location(v_loc);
  perform private.require_queue_of(v_from);
  select provider_id into v_to from public.shifts where id = p_to_shift_id and location_id = v_loc;
  if v_to is null then perform private.fail('invalid_shift'); end if;
  return private.last_visit_guard(v_entity, p_entry_id, v_to);
end;
$$;

CREATE OR REPLACE FUNCTION public.overrun_check(p_shift_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_entity uuid := private.require_any_permission(array['visits.create', 'visits.walk_in', 'bookings.create', 'calls.manage', 'calls.create']); s public.shifts; v_median numeric; v_finish timestamptz; v_limit timestamptz;
  v_alts jsonb; v_next jsonb;
begin
  select * into s from public.shifts where id = p_shift_id and entity_id = v_entity;
  if s.id is null then perform private.fail('invalid_shift'); end if;
  perform private.require_location(s.location_id);
  if coalesce(private.setting_value(v_entity, 'prompts.overrun_enabled', s.location_id), 'true'::jsonb) = 'false'::jsonb then
    return jsonb_build_object('over', false);
  end if;
  v_median := private.provider_median(s.provider_id, s.location_id);
  v_finish := greatest(now(), s.starts_at) + make_interval(secs => ((private.waiting_ahead(s.queue_id) + 1) * v_median * 60)::int);
  v_limit := s.ends_at + make_interval(mins => coalesce(s.overrun_minutes, 15));
  if v_finish <= v_limit then return jsonb_build_object('over', false, 'finish_at', v_finish, 'limit_at', v_limit); end if;
  select coalesce(jsonb_agg(x order by x ->> 'finish_at'), '[]'::jsonb) into v_alts from (
    select jsonb_build_object('shift_id', o.id, 'provider_name', pv.name, 'counter_name', c.name, 'finish_at', f.finish_at) x
    from public.shifts o
    join public.providers pv on pv.id = o.provider_id
    join public.counters c on c.id = o.counter_id
    cross join lateral (select greatest(now(), o.starts_at) + make_interval(secs => ((private.waiting_ahead(o.queue_id) + 1)
      * private.provider_median(o.provider_id, o.location_id) * 60)::int) as finish_at) f
    where o.location_id = s.location_id and o.hall_id = s.hall_id and o.id <> s.id and private.shift_open_now(o)
      and o.starts_at <= now() + interval '30 minutes'
      and f.finish_at <= o.ends_at + make_interval(mins => coalesce(o.overrun_minutes, 15))) y(x);
  select jsonb_build_object('shift_id', n.id, 'business_date', n.business_date, 'starts_at', n.starts_at) into v_next
  from public.shifts n where n.provider_id = s.provider_id and n.location_id = s.location_id and n.status = 'active' and n.starts_at > s.ends_at
  order by n.starts_at limit 1;
  return jsonb_build_object('over', true, 'finish_at', v_finish, 'limit_at', v_limit,
    'over_minutes', ceil(extract(epoch from v_finish - v_limit) / 60)::int, 'provider_name', (select name from public.providers where id = s.provider_id),
    'alternatives', v_alts, 'next_shift', v_next);
end;
$$;

CREATE OR REPLACE FUNCTION public.mark_returning(p_client_event_id uuid, p_visit_id uuid, p_from_counter_id uuid, p_to_shift_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_entity uuid := private.require_permission('returning.create'); v_prior jsonb; v public.visits; s public.shifts; v_last public.queue_entries;
  v_entry uuid; r jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'mark_returning');
  if v_prior is not null then return v_prior; end if;
  select * into v from public.visits where id = p_visit_id and entity_id = v_entity for update;
  if v.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(v.location_id);
  if v.status <> 'open' then perform private.fail('visit_closed'); end if;
  if exists (select 1 from public.queue_entries where visit_id = v.id and closed_at is null) then perform private.fail('already_in_queue'); end if;
  select * into v_last from public.queue_entries where visit_id = v.id and state = 'served' order by closed_at desc limit 1;
  if v_last.id is null then perform private.fail('not_served_yet'); end if;
  if not exists (select 1 from public.counters where id = p_from_counter_id and location_id = v.location_id and type in ('touchpoint', 'pipeline') and deleted_at is null) then
    perform private.fail('invalid_counter');
  end if;
  if p_to_shift_id is not null then
    select * into s from public.shifts where id = p_to_shift_id and location_id = v.location_id;
  else
    select * into s from public.shifts where provider_id = v_last.provider_id and location_id = v.location_id and status = 'active'
      and business_date = v.business_date order by (now() between starts_at and ends_at) desc, starts_at desc limit 1;
  end if;
  if s.id is null or not private.shift_open_now(s) then perform private.fail('provider_not_on_shift'); end if;
  -- Sent back by the counter the person is at, or taken in by whoever runs the queue.
  if not private.at_counter(p_from_counter_id) then perform private.require_queue_of(s.id); end if;
  perform 1 from public.queues where id = s.queue_id for update;
  r := private.queue_rules(v_entity, v.location_id);
  insert into public.queue_entries (entity_id, location_id, queue_id, visit_id, shift_id, provider_id, sort_key, state, label, origin_checkin_at)
  values (v_entity, v.location_id, s.queue_id, v.id, s.id, s.provider_id, private.key_after_waiting(s.queue_id, (r ->> 'returning_places')::int), 'waiting', 'returning', v.checked_in_at)
  returning id into v_entry;
  perform private.qe_event(v_entity, v.location_id, 'queue.returning', p_client_event_id, p_client_event_id, v_entry, p_from_counter_id, null,
    jsonb_build_object('from_counter_id', p_from_counter_id));
  perform private.after_call(v.location_id, s.counter_id, s.queue_id, s.hall_id, 'queue.returning');
  return private.receipt_put(v_entity, p_client_event_id, 'mark_returning', jsonb_build_object('queue_entry_id', v_entry, 'event_id', private.group_event(v_entity, p_client_event_id)));
end;
$$;

-- The desk an arrival or booking is written down under is one the person is at; otherwise none is written.

CREATE OR REPLACE FUNCTION public.check_in(p_client_event_id uuid, p_booking_id uuid, p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_entity uuid := private.require_permission('visits.create');
  v_prior jsonb; b public.bookings; s public.shifts; v_switch uuid := nullif(p ->> 'switch_shift_id', '')::uuid;
  v_visit uuid; v_counter uuid := nullif(p ->> 'source_counter_id', '')::uuid; v_no_mobile boolean;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'check_in');
  if v_prior is not null then return v_prior; end if;
  select * into b from public.bookings where id = p_booking_id and entity_id = v_entity for update;
  if b.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(b.location_id);
  if b.status <> 'booked' then perform private.fail('booking_closed'); end if;
  if b.business_date <> private.business_date(b.location_id) then perform private.fail('not_today'); end if;
  if v_counter is not null and not exists (select 1 from public.counters where id = v_counter and location_id = b.location_id and deleted_at is null and private.at_counter(id)) then
    v_counter := null;
  end if;

  select * into s from public.shifts where id = coalesce(v_switch, b.shift_id);
  if v_switch is null then
    if not private.shift_open_now(s) then perform private.fail('provider_not_on_shift'); end if;
  else
    if s.id is null or s.location_id <> b.location_id or not private.shift_open_now(s) or now() < s.starts_at - interval '2 hours' then
      perform private.fail('invalid_shift');
    end if;
  end if;

  select no_mobile into v_no_mobile from public.bookings where id = b.id;
  v_visit := private.open_visit(v_entity, p_client_event_id, 'booking', 'main', b.person_id, b.id, s,
    least(greatest(coalesce((p ->> 'headcount')::int, 1), 1), 50), v_counter, false, v_no_mobile);
  update public.bookings set status = 'closed', outcome = case when v_switch is null or s.provider_id = b.provider_id then 'checked_in' else 'switched_provider' end
  where id = b.id;
  perform private.log_prompt(v_entity, b.location_id, p_client_event_id, p -> 'prompt', v_visit, b.id);
  perform private.audit(v_entity, 'visits.checked_in', 'visit', v_visit::text, jsonb_build_object('booking_id', b.id, 'switched', v_switch is not null), b.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'check_in', private.token_view(v_visit));
end;
$$;

CREATE OR REPLACE FUNCTION public.offline_check_in(p_client_event_id uuid, p_location_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_entity uuid := private.require_permission('visits.walk_in');
  v_prior jsonb;
  v_date date;
  v_given date := nullif(p ->> 'business_date', '')::date;
  v_at timestamptz := nullif(p ->> 'occurred_at', '')::timestamptz;
  v_day_start timestamptz;
  r public.token_reservations;
  s public.shifts;
  v_person uuid;
  v_contact uuid;
  v_visit uuid;
  v_entry uuid;
  v_counter uuid := nullif(p ->> 'source_counter_id', '')::uuid;
  v_no_mobile boolean := coalesce((p ->> 'no_mobile')::boolean, false);
  v_headcount int := least(greatest(coalesce((p ->> 'headcount')::int, 1), 1), 50);
  v_reasons text[] := '{}';
  v_walkins int;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'offline_check_in');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  v_date := private.business_date(p_location_id);
  -- A replay from an earlier business day is refused; the desk checks the person in again.
  if v_given is null or v_given <> v_date then perform private.fail('offline_day_over'); end if;
  select * into r from public.token_reservations
  where location_id = p_location_id and business_date = v_date and series = 'main'
    and token_number = (p ->> 'token_number')::int and device_key = nullif(p ->> 'device_key', '')::uuid
  for update;
  if r.id is null then perform private.fail('reservation_unknown'); end if;
  if r.visit_id is not null then perform private.fail('reservation_used'); end if;
  select * into s from public.shifts where id = nullif(p ->> 'shift_id', '')::uuid and location_id = p_location_id
    and business_date = v_date for update;
  if s.id is null then perform private.fail('invalid_shift'); end if;
  if v_no_mobile and not private.has_permission('bookings.no_mobile') then perform private.fail('forbidden', 'bookings.no_mobile'); end if;
  if v_counter is not null and not exists (select 1 from public.counters where id = v_counter and location_id = p_location_id and type = 'front_desk' and deleted_at is null and private.at_counter(id)) then
    v_counter := null;
  end if;
  -- The real arrival time, kept inside today and not in the future.
  v_day_start := (v_date::timestamp + make_interval(hours => (select day_start_hour from public.locations where id = p_location_id)))
    at time zone private.location_tz(p_location_id);
  v_at := least(now(), greatest(coalesce(v_at, now()), v_day_start));

  v_person := private.resolve_person(v_entity, p);
  select contact_id into v_contact from public.persons where id = v_person;
  if v_contact is not null and exists (
      select 1 from public.visits v join public.persons pp on pp.id = v.person_id
      where pp.contact_id = v_contact and v.location_id = p_location_id and v.status <> 'undone'
        and v.checked_in_at between v_at - interval '2 hours' and v_at + interval '2 hours') then
    v_reasons := array_append(v_reasons, 'possible_duplicate');
  end if;
  select count(*)::int into v_walkins from public.visits v join public.queue_entries q on q.visit_id = v.id
  where q.shift_id = s.id and v.kind = 'walk_in' and v.status <> 'undone';
  if s.walkin_cap is not null and s.walkin_block = 'hard' and v_walkins >= s.walkin_cap then
    v_reasons := array_append(v_reasons, 'past_hard_cap');
  end if;

  insert into public.visits (entity_id, location_id, business_date, person_id, kind, token_series, token_number, headcount,
    hall_id, first_provider_id, source_counter_id, no_mobile, created_by, checked_in_at, last_activity_at)
  values (v_entity, p_location_id, v_date, v_person, 'walk_in', 'main', r.token_number, v_headcount,
    s.hall_id, s.provider_id, v_counter, v_no_mobile, (select auth.uid()), v_at, v_at)
  returning id into v_visit;
  insert into public.queue_entries (entity_id, location_id, queue_id, visit_id, shift_id, provider_id, sort_key, state, entered_at, origin_checkin_at)
  values (v_entity, p_location_id, s.queue_id, v_visit, s.id, s.provider_id, extract(epoch from v_at)::numeric, 'waiting', v_at, v_at)
  returning id into v_entry;
  update public.token_reservations set visit_id = v_visit where id = r.id;
  insert into public.offline_replays (entity_id, location_id, visit_id, occurred_at, reasons)
  values (v_entity, p_location_id, v_visit, v_at, v_reasons);
  perform private.write_event(v_entity, p_location_id, 'visit.walk_in', p_client_event_id,
    jsonb_build_object('token_series', 'main', 'token_number', r.token_number, 'shift_id', s.id, 'queue_id', s.queue_id, 'provider_id', s.provider_id,
      'hall_id', s.hall_id, 'headcount', v_headcount, 'business_date', v_date, 'sort_key', extract(epoch from v_at)::numeric, 'offline', true,
      'review', v_reasons),
    null, v_visit, v_counter, null, v_entry, null, null, v_at, p ->> 'device_key');
  if v_no_mobile then
    perform private.write_event(v_entity, p_location_id, 'no_mobile.used', private.sub_event_id(p_client_event_id, 'no_mobile'), '{}', null, v_visit, v_counter);
  end if;
  if v_contact is not null and coalesce((p ->> 'consent')::boolean, false) then
    insert into public.consents (entity_id, contact_id, location_id, given, channel, source, recorded_by)
    values (v_entity, v_contact, p_location_id, true, 'messages', 'desk', (select auth.uid()));
  end if;
  perform private.broadcast_location(p_location_id, 'visit.walk_in', jsonb_build_object('visit_id', v_visit), s.queue_id);
  perform private.audit(v_entity, 'visits.offline_check_in', 'visit', v_visit::text,
    jsonb_build_object('token_number', r.token_number, 'review', v_reasons), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'offline_check_in',
    jsonb_build_object('visit_id', v_visit, 'token_number', r.token_number, 'review', to_jsonb(v_reasons)));
end;
$$;

CREATE OR REPLACE FUNCTION public.walk_in(p_client_event_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_entity uuid := private.require_permission('visits.walk_in');
  v_prior jsonb; s public.shifts; v_person uuid; v_visit uuid; v_n int; v_override boolean := false;
  v_reason text := nullif(btrim(coalesce(p ->> 'override_reason', '')), '');
  v_counter uuid := nullif(p ->> 'source_counter_id', '')::uuid;
  v_no_mobile boolean := coalesce((p ->> 'no_mobile')::boolean, false);
  v_contact uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'walk_in');
  if v_prior is not null then return v_prior; end if;
  select * into s from public.shifts where id = nullif(p ->> 'shift_id', '')::uuid and entity_id = v_entity for update;
  if s.id is null then perform private.fail('invalid_shift'); end if;
  perform private.require_location(s.location_id);
  if not private.shift_open_now(s) then perform private.fail('provider_not_on_shift'); end if;
  if v_no_mobile and not private.has_permission('bookings.no_mobile') then perform private.fail('forbidden', 'bookings.no_mobile'); end if;
  -- Only the front desk issues walk-in tokens (#33, fixed).
  if not exists (select 1 from public.counters where id = v_counter and location_id = s.location_id and deleted_at is null) then v_counter := null; end if;
  if exists (select 1 from public.counters where id = v_counter and type <> 'front_desk') then
    perform private.fail('counter_cannot_walk_in');
  end if;
  if v_counter is not null and not private.at_counter(v_counter) then v_counter := null; end if;

  select count(*)::int into v_n from public.visits v join public.queue_entries q on q.visit_id = v.id
  where q.shift_id = s.id and v.kind = 'walk_in' and v.status <> 'undone';
  if s.walkin_cap is not null and v_n >= s.walkin_cap then
    if s.walkin_block = 'hard' then perform private.fail('cap_reached'); end if;
    if v_reason is null or char_length(v_reason) < 3 then perform private.fail('cap_reason_required'); end if;
    if not private.has_permission('caps.override') then perform private.fail('forbidden', 'caps.override'); end if;
    v_override := true;
  end if;

  v_person := private.resolve_person(v_entity, p);
  v_visit := private.open_visit(v_entity, p_client_event_id, 'walk_in', 'main', v_person, null, s,
    least(greatest(coalesce((p ->> 'headcount')::int, 1), 1), 50), v_counter, v_override, v_no_mobile);
  if v_override then
    perform private.write_event(v_entity, s.location_id, 'cap.override', private.sub_event_id(p_client_event_id, 'cap'),
      jsonb_build_object('shift_id', s.id, 'cap', 'walkin', 'cap_value', s.walkin_cap, 'issued', v_n), null, v_visit, v_counter, v_reason);
  end if;
  if v_no_mobile then
    perform private.write_event(v_entity, s.location_id, 'no_mobile.used', private.sub_event_id(p_client_event_id, 'no_mobile'), '{}', null, v_visit, v_counter);
  end if;
  select contact_id into v_contact from public.persons where id = v_person;
  if v_contact is not null and coalesce((p ->> 'consent')::boolean, false) then
    insert into public.consents (entity_id, contact_id, location_id, given, channel, source, recorded_by)
    values (v_entity, v_contact, s.location_id, true, 'messages', 'desk', (select auth.uid()));
  end if;
  perform private.log_prompt(v_entity, s.location_id, p_client_event_id, p -> 'prompt', v_visit);
  perform private.audit(v_entity, 'visits.walk_in', 'visit', v_visit::text, jsonb_build_object('no_mobile', v_no_mobile, 'cap_override', v_override), s.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'walk_in', private.token_view(v_visit));
end;
$$;

CREATE OR REPLACE FUNCTION private.insert_booking(p_entity uuid, p_client_event_id uuid, p_person uuid, p_shift uuid, p jsonb, p_source text, p_link uuid DEFAULT NULL::uuid, p_moved_from uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  s public.shifts;
  v_bracket timestamptz;
  v_offset_min numeric;
  v_today date;
  v_buffer int;
  v_booked int;
  v_reason text := nullif(btrim(coalesce(p ->> 'override_reason', '')), '');
  v_counter uuid := nullif(p ->> 'source_counter_id', '')::uuid;
  v_no_mobile boolean := coalesce((p ->> 'no_mobile')::boolean, false);
  v_id uuid;
  v_ref text;
  v_cap_override boolean := false;
begin
  select * into s from public.shifts where id = p_shift and entity_id = p_entity and status = 'active' for update;
  if s.id is null then perform private.fail('invalid_shift'); end if;
  if p_source = 'counter' or p_moved_from is not null then perform private.require_location(s.location_id); end if;
  begin v_bracket := (p ->> 'bracket_start')::timestamptz; exception when others then perform private.fail('invalid_bracket'); end;
  if v_bracket is null or v_bracket < s.starts_at or v_bracket >= s.ends_at then perform private.fail('invalid_bracket'); end if;
  v_offset_min := extract(epoch from v_bracket - s.starts_at) / 60;
  if v_offset_min <> floor(v_offset_min) or v_offset_min::int % 30 <> 0 then perform private.fail('invalid_bracket'); end if;

  v_today := private.business_date(s.location_id);
  if s.business_date < v_today then perform private.fail('date_in_past'); end if;
  if s.business_date = v_today then
    v_buffer := coalesce((private.setting_value(p_entity, 'booking.same_day_buffer_minutes', s.location_id) #>> '{}')::int, 30);
    if v_bracket < now() + make_interval(mins => v_buffer) then perform private.fail('same_day_too_soon', v_buffer::text); end if;
  end if;

  -- A desk that is gone, or stands elsewhere, stops no booking: it is written down without one.
  if not exists (select 1 from public.counters c where c.id = v_counter and c.location_id = s.location_id and c.deleted_at is null) then v_counter := null; end if;
  if v_counter is not null then
    if exists (select 1 from public.counters c where c.id = v_counter and c.type = 'touchpoint')
       and private.setting_value(p_entity, 'touchpoint.can_book', s.location_id, 'counter', v_counter) = 'false'::jsonb then
      perform private.fail('counter_cannot_book');
    end if;
    -- A moved booking keeps the desk that made it.
    if p_source = 'counter' and p_moved_from is null and not private.at_counter(v_counter) then v_counter := null; end if;
  end if;

  -- Caps (03 §2): the pre-book cap decides; online bookings also meet the online cap.
  v_booked := private.shift_booked_count(s.id);
  if s.prebook_cap is not null and v_booked >= s.prebook_cap then
    if s.prebook_block = 'hard' then perform private.fail('cap_reached'); end if;
    if p_source = 'link' then perform private.fail('cap_reached'); end if;
    if v_reason is null or char_length(v_reason) < 3 then perform private.fail('cap_reason_required'); end if;
    if not private.has_permission('caps.override') then perform private.fail('forbidden', 'caps.override'); end if;
    v_cap_override := true;
  end if;
  if p_source = 'link' and s.online_cap is not null and private.shift_booked_count(s.id, 'link') >= s.online_cap then
    perform private.fail('cap_reached');
  end if;

  v_ref := private.next_booking_reference(p_entity, s.business_date);
  insert into public.bookings (entity_id, location_id, person_id, shift_id, provider_id, business_date, bracket_start, reference, ref_year,
    source_kind, source_counter_id, source_user_id, booking_link_id, no_mobile, moved_from_booking_id)
  values (p_entity, s.location_id, p_person, s.id, s.provider_id, s.business_date, v_bracket, v_ref, extract(year from s.business_date)::int,
    p_source, v_counter, case when p_source = 'counter' then (select auth.uid()) end, p_link, v_no_mobile, p_moved_from)
  returning id into v_id;

  perform private.write_event(p_entity, s.location_id, 'booking.created', p_client_event_id,
    jsonb_build_object('shift_id', s.id, 'provider_id', s.provider_id, 'bracket_start', v_bracket, 'business_date', s.business_date,
      'source_kind', p_source, 'booking_link_id', p_link, 'no_mobile', v_no_mobile, 'moved_from', p_moved_from),
    v_id, null, v_counter);
  if v_cap_override then
    perform private.write_event(p_entity, s.location_id, 'cap.override', private.sub_event_id(p_client_event_id, 'cap'),
      jsonb_build_object('shift_id', s.id, 'cap', 'prebook', 'cap_value', s.prebook_cap, 'booked', v_booked), v_id, null, v_counter, v_reason);
  end if;
  if v_no_mobile then
    perform private.write_event(p_entity, s.location_id, 'no_mobile.used', private.sub_event_id(p_client_event_id, 'no_mobile'), '{}', v_id, null, v_counter);
  end if;
  return v_id;
end;
$$;

CREATE OR REPLACE FUNCTION public.log_refusal(p_client_event_id uuid, p_location_id uuid, p_code text, p_counter_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_entity(); v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'log_refusal');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  if p_code not in ('same_day_too_soon') then perform private.fail('invalid_value'); end if;
  if not private.has_permission('bookings.create') then perform private.fail('forbidden', 'bookings.create'); end if;
  perform private.write_event(v_entity, p_location_id, 'booking.refused', p_client_event_id,
    jsonb_build_object('code', p_code, 'business_date', private.business_date(p_location_id)), null, null,
    (select c.id from public.counters c where c.id = p_counter_id and c.location_id = p_location_id and private.at_counter(c.id)));
  return private.receipt_put(v_entity, p_client_event_id, 'log_refusal', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- 4. the whole number and the name

CREATE OR REPLACE FUNCTION private.token_view(p_visit uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v public.visits; q public.queue_entries; v_ahead int; v_median numeric; v_result jsonb;
begin
  select * into v from public.visits where id = p_visit;
  if v.id is null then return null; end if;
  select * into q from public.queue_entries where visit_id = v.id order by created_at desc limit 1;
  v_ahead := case when q.id is not null and q.state in ('waiting', 'moved_back') then private.waiting_ahead(q.queue_id, q.sort_key) else 0 end;
  v_median := case when q.provider_id is not null then private.provider_median(q.provider_id, v.location_id) end;
  select jsonb_build_object(
    'visit_id', v.id, 'token_series', v.token_series, 'token_number', v.token_number,
    'token', case v.token_series when 'main' then coalesce(pv.display_prefix || '-', '') || v.token_number else v.token_series || '-' || v.token_number end,
    'kind', v.kind, 'status', v.status, 'headcount', v.headcount, 'checked_in_at', v.checked_in_at, 'business_date', v.business_date,
    'provider_name', pv.name, 'counter_name', c.name, 'counter_number', c.number, 'hall_name', h.name,
    'person_name', case when private.allowed_at('contacts.view', v.location_id) then pr.name end,
    'booking_reference', b.reference, 'ahead', v_ahead, 'median_minutes', v_median,
    'estimate', case when v_median is not null then private.estimate_range(v_ahead, v_median) end,
    'queue_entry_id', q.id, 'state', q.state, 'location_name', l.name,
    'event_id', (select a.id from public.events a where a.visit_id = v.id and a.kind in ('visit.checked_in', 'visit.walk_in', 'visit.direct', 'visit.otc') limit 1), 'organisation_name', e.name, 'location_id', v.location_id,
    'wa_phone', case when ct.phone_e164 is not null and private.has_permission('visits.create') and private.allowed_at('contacts.phone_full', v.location_id) then regexp_replace(ct.phone_e164, '[^0-9]', '', 'g') end,
    'template', private.setting_value(v.entity_id, 'messages.token_template', v.location_id))
  into v_result
  from public.locations l join public.entities e on e.id = l.entity_id
  left join public.providers pv on pv.id = q.provider_id
  left join public.shifts s on s.id = q.shift_id
  left join public.counters c on c.id = s.counter_id
  left join public.halls h on h.id = v.hall_id
  left join public.persons pr on pr.id = v.person_id
  left join public.contacts ct on ct.id = pr.contact_id
  left join public.bookings b on b.id = v.booking_id
  where l.id = v.location_id;
  return v_result;
end;
$$;

CREATE OR REPLACE FUNCTION public.call_list(p_location_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_permission('bookings.view'); v_names boolean; v_full boolean;
begin
  perform private.require_location(p_location_id);
  v_names := private.allowed_at('contacts.view', p_location_id);
  v_full := private.allowed_at('contacts.phone_full', p_location_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', cl.id, 'booking_id', b.id, 'reference', b.reference, 'business_date', b.business_date,
      'bracket_start', b.bracket_start, 'provider_name', pv.name, 'person_name', case when v_names then pr.name end,
      'phone', case when v_full then c.phone_e164 else private.mask_phone(c.phone_e164) end, 'wa_phone', case when v_full and c.phone_e164 is not null then regexp_replace(c.phone_e164, '[^0-9]', '', 'g') end,
      'reached_at', cl.reached_at) order by cl.reached_at nulls first, b.business_date, b.bracket_start)
    from public.shift_call_list cl
    join public.bookings b on b.id = cl.booking_id
    join public.persons pr on pr.id = b.person_id
    left join public.contacts c on c.id = pr.contact_id
    join public.providers pv on pv.id = b.provider_id
    where cl.location_id = p_location_id and cl.entity_id = v_entity and b.business_date >= private.business_date(p_location_id) - 1), '[]'::jsonb);
end;
$$;

CREATE OR REPLACE FUNCTION public.search_bookings(p_location_id uuid, p_q text, p_from date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_permission('bookings.view'); v_q text := btrim(coalesce(p_q, '')); v_phone text;
begin
  perform private.require_location(p_location_id);
  if char_length(v_q) < 2 then return '[]'::jsonb; end if;
  v_phone := case when v_q ~ '^\+?[0-9 ]{7,16}$' then '+' || regexp_replace(v_q, '[^0-9]', '', 'g') end;
  return coalesce((
    select jsonb_agg(row order by (row ->> 'business_date'), (row ->> 'bracket_start'))
    from (
      select jsonb_build_object('id', b.id, 'reference', b.reference, 'business_date', b.business_date, 'bracket_start', b.bracket_start,
        'provider_name', pv.name, 'person_name', case when private.allowed_at('contacts.view', p_location_id) then pr.name end, 'phone', private.phone_for_viewer(c.phone_e164, p_location_id), 'no_mobile', b.no_mobile,
        'status', b.status, 'outcome', b.outcome, 'shift_id', b.shift_id) as row
      from public.bookings b
      join public.persons pr on pr.id = b.person_id
      left join public.contacts c on c.id = pr.contact_id
      join public.providers pv on pv.id = b.provider_id
      where b.entity_id = v_entity and b.location_id = p_location_id
        and b.business_date >= coalesce(p_from, private.business_date(p_location_id))
        and (upper(b.reference) = upper(v_q)
             or (v_phone is not null and (c.phone_e164 = v_phone or c.phone_e164 like '%' || right(v_phone, 10)))
             or (private.allowed_at('contacts.view', p_location_id) and lower(pr.name) like '%' || lower(v_q) || '%'))
      limit 50) x), '[]'::jsonb);
end;
$$;

CREATE OR REPLACE FUNCTION public.desk_contact_lookup(p_location_id uuid, p_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_any_permission(array['bookings.create', 'visits.create', 'visits.walk_in']); v_phone text := private.clean_phone(p_phone); v_contact uuid;
begin
  perform private.require_location(p_location_id);
  select id into v_contact from public.contacts where entity_id = v_entity and phone_e164 = v_phone and identity_removed_at is null;
  return jsonb_build_object('contact_id', v_contact, 'phone', private.phone_for_viewer(v_phone, p_location_id),
    'persons', coalesce((
      select jsonb_agg(jsonb_build_object('id', pr.id, 'name', pr.name, 'last_date', lb.business_date, 'last_provider', pv.name) order by lb.business_date desc nulls last, pr.created_at)
      from public.persons pr
      left join lateral (select b.business_date, b.provider_id from public.bookings b where b.person_id = pr.id
        and coalesce(b.outcome, '') not in ('cancelled', 'moved') order by b.business_date desc limit 1) lb on true
      left join public.providers pv on pv.id = lb.provider_id
      where pr.contact_id = v_contact and pr.identity_removed_at is null and private.allowed_at('contacts.view', p_location_id)), '[]'::jsonb));
end;
$$;

CREATE OR REPLACE FUNCTION public.data_request_access(p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_entity uuid := private.require_entity();
  r public.data_requests;
  v_persons uuid[];
  v_out jsonb;
begin
  if not private.has_permission('privacy.manage') then perform private.fail('forbidden', 'privacy.manage'); end if;
  select * into r from public.data_requests where id = p_request_id and entity_id = v_entity;
  if not found or not private.request_here(r) then perform private.fail('not_found'); end if;
  if r.contact_id is null then perform private.fail('not_found'); end if;
  v_persons := array(select id from public.persons where contact_id = r.contact_id);
  select jsonb_build_object(
    'organisation', (select name from public.entities where id = v_entity),
    'generated_at', now(),
    'mobile', private.phone_for_viewer(c.phone_e164),
    'identity_removed_at', c.identity_removed_at,
    'names', coalesce((select jsonb_agg(jsonb_build_object('name', p.name, 'added', p.created_at) order by p.created_at)
        from public.persons p where p.id = any (v_persons)), '[]'::jsonb),
    'bookings', coalesce((select jsonb_agg(jsonb_build_object('reference', b.reference, 'date', b.business_date, 'time', b.bracket_start,
        'location', l.name, 'provider', pv.name, 'status', b.status, 'outcome', b.outcome, 'made', b.created_at) order by b.created_at)
        from public.bookings b join public.locations l on l.id = b.location_id join public.providers pv on pv.id = b.provider_id
        where b.person_id = any (v_persons)), '[]'::jsonb),
    'visits', coalesce((select jsonb_agg(jsonb_build_object('date', v.business_date, 'location', l.name,
        'token', case when v.token_series = 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
        'checked_in', v.checked_in_at, 'checked_out', v.checked_out_at) order by v.checked_in_at)
        from public.visits v join public.locations l on l.id = v.location_id where v.person_id = any (v_persons)), '[]'::jsonb),
    'consents', coalesce((select jsonb_agg(jsonb_build_object('given', k.given, 'channel', k.channel, 'source', k.source, 'at', k.created_at)
        order by k.created_at) from public.consents k where k.contact_id = r.contact_id), '[]'::jsonb),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('kind', o.kind, 'channel', o.channel, 'status', o.status, 'sent_at', o.sent_at)
        order by o.created_at) from public.outbox o where o.contact_id = r.contact_id), '[]'::jsonb))
  into v_out
  from public.contacts c where c.id = r.contact_id;
  -- Audited as an export, by id only.
  perform private.audit(v_entity, 'privacy.access_exported', 'data_request', r.id::text, jsonb_build_object('contact_id', r.contact_id));
  if r.status = 'open' and r.kind = 'access' then
    update public.data_requests set status = 'done', result = 'file_given', done_by = (select auth.uid()), done_at = now() where id = r.id;
  end if;
  return v_out;
end;
$$;

-- ---------------------------------------------------------------- 5. visitors of other branches
-- The numbers a typed text can mean: with the country code, or without it.
create function private.exact_numbers(p_q text)
returns text[]
language sql
stable security definer
set search_path = ''
as $$
  select case when char_length(d) between 7 and 15 and btrim(coalesce(p_q, '')) ~ '^\+?[0-9][0-9 ().-]*$' then
    array(select '+' || d union select cc || ltrim(d, '0') from (
      select e.default_country_code cc from public.entities e where e.id = (select private.current_entity_id())
      union select l.country_code from public.locations l where l.id = any ((select private.my_location_ids())::uuid[])) x where cc is not null) else '{}' end
  from (select regexp_replace(coalesce(p_q, ''), '[^0-9]', '', 'g') d) x
$$;
revoke execute on function private.exact_numbers(text) from public, anon;

-- Known here: has a booking or a visit at one of the caller's branches where the register is on for them.
create function private.known_here(p_contact uuid, p_person uuid default null)
returns boolean
language plpgsql
stable security definer
set search_path = ''
as $$
declare v_mine uuid[] := private.my_locations_with('register');
begin
  if private.has_all_locations() and v_mine @> private.my_location_ids() then return true; end if;
  return exists (select 1 from public.persons p where (p.id = p_person or p.contact_id = p_contact)
    and (exists (select 1 from public.bookings b where b.person_id = p.id and b.location_id = any (v_mine))
      or exists (select 1 from public.visits v where v.person_id = p.id and v.location_id = any (v_mine))));
end;
$$;
revoke execute on function private.known_here(uuid, uuid) from public, anon;

CREATE OR REPLACE FUNCTION public.register_search(p_q text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_permission('contacts.view'); v_q text := btrim(coalesce(p_q, '')); v_digits text;
  v_exact text[] := private.exact_numbers(p_q); v_full boolean := private.has_permission('contacts.phone_full');
  v_mine uuid[] := private.my_locations_with('register'); v_all boolean := private.has_all_locations() and v_mine @> private.my_location_ids();
begin
  v_digits := regexp_replace(v_q, '[^0-9]', '', 'g');
  return coalesce((
    with here as materialized (
      select p.contact_id from public.persons p where not v_all and p.entity_id = v_entity and p.contact_id is not null and p.id in (
        select b.person_id from public.bookings b where b.entity_id = v_entity and b.location_id = any (v_mine)
        union select v.person_id from public.visits v where v.entity_id = v_entity and v.location_id = any (v_mine)))
    select jsonb_agg(x.row order by x.last_date desc nulls last)
    from (
      select c.id, max(b.business_date) last_date, jsonb_build_object(
        'contact_id', c.id, 'phone', case when v_full then c.phone_e164 else private.mask_phone(c.phone_e164) end,
        'names', (select jsonb_agg(p2.name order by p2.created_at) from public.persons p2 where p2.contact_id = c.id and p2.identity_removed_at is null),
        'household', (select count(*) from public.persons p2 where p2.contact_id = c.id and p2.identity_removed_at is null),
        'bookings', count(b.id) filter (where coalesce(b.outcome, '') not in ('cancelled', 'moved')),
        'last_date', max(b.business_date),
        'last_provider', (select pv.name from public.bookings b2 join public.persons p3 on p3.id = b2.person_id join public.providers pv on pv.id = b2.provider_id
                          where p3.contact_id = c.id and coalesce(b2.outcome, '') not in ('cancelled', 'moved') order by b2.business_date desc limit 1),
        'last_location', (select l.name from public.bookings b2 join public.persons p3 on p3.id = b2.person_id join public.locations l on l.id = b2.location_id
                          where p3.contact_id = c.id and coalesce(b2.outcome, '') not in ('cancelled', 'moved') order by b2.business_date desc limit 1)) as row
      from public.contacts c
      left join public.persons pr on pr.contact_id = c.id and pr.identity_removed_at is null
      left join public.bookings b on b.person_id = pr.id
      where c.entity_id = v_entity and c.identity_removed_at is null
        -- Another branch's visitor is found by the whole number only.
        and (c.phone_e164 = any (v_exact)
          or ((v_all or c.id in (select contact_id from here))
            and (v_q = ''
              or (v_full and char_length(v_digits) >= 4 and c.phone_e164 like '%' || v_digits || '%')
              -- Without the right to the whole number, the four digits already shown are all there is to search by.
              or (char_length(v_digits) = 4 and right(c.phone_e164, 4) = v_digits)
              or exists (select 1 from public.persons p4 where p4.contact_id = c.id and p4.identity_removed_at is null and lower(p4.name) like '%' || lower(v_q) || '%'))))
      group by c.id
      order by max(b.business_date) desc nulls last
      limit 100) x), '[]'::jsonb);
end;
$$;

CREATE OR REPLACE FUNCTION public.find_visits(p_location_id uuid, p_q text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_entity uuid := private.require_permission('visits.view'); v_q text := btrim(coalesce(p_q, '')); m text[];
  v_digits text := regexp_replace(coalesce(p_q, ''), '[^0-9]', '', 'g'); v_names boolean;
  v_date date;
begin
  perform private.require_location(p_location_id);
  v_names := private.allowed_at('contacts.view', p_location_id);
  if char_length(v_q) < 1 then return '[]'::jsonb; end if;
  v_date := private.business_date(p_location_id);
  m := regexp_match(upper(v_q), '^(?:([A-Z])-?)?([0-9]{1,5})$');
  return coalesce((select jsonb_agg(x order by x ->> 'checked_in_at' desc) from (
    select jsonb_build_object('visit_id', v.id, 'token', case v.token_series when 'main' then coalesce(pv.display_prefix || '-', '') || v.token_number else v.token_series || '-' || v.token_number end,
      'token_number', v.token_number, 'token_series', v.token_series, 'status', v.status, 'checked_in_at', v.checked_in_at,
      'person_name', case when v_names then pr.name end, 'phone', case when v_names then private.phone_for_viewer(c.phone_e164, p_location_id) end,
      'provider_name', pv.name) x
    from public.visits v
    left join public.persons pr on pr.id = v.person_id left join public.contacts c on c.id = pr.contact_id
    left join public.providers pv on pv.id = v.first_provider_id
    where v.entity_id = v_entity and v.location_id = p_location_id and v.business_date = v_date and v.status = 'open'
      and ((m is not null and v.token_number = m[2]::int and v.token_series = case when m[1] in ('D', 'P') then m[1] else 'main' end)
        or (v_names and (c.phone_e164 = any (private.exact_numbers(p_q))
            or (char_length(v_digits) >= case when private.allowed_at('contacts.phone_full', p_location_id) then 4 else 99 end and c.phone_e164 like '%' || v_digits)
            or (char_length(v_digits) = 4 and right(c.phone_e164, 4) = v_digits)))
        or (v_names and m is null and char_length(v_q) >= 2 and pr.name ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%'))
    limit 20) y), '[]'::jsonb);
end;
$$;

drop function public.register_contact(uuid);
CREATE OR REPLACE FUNCTION public.register_contact(p_contact_id uuid, p_phone text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_permission('contacts.view'); v_phone text; v_here boolean;
begin
  select phone_e164 into v_phone from public.contacts where id = p_contact_id and entity_id = v_entity and identity_removed_at is null;
  if not found then perform private.fail('not_found'); end if;
  v_here := private.known_here(p_contact_id);
  -- The card of another branch's visitor opens with the number that found it.
  if not v_here and not v_phone = any (private.exact_numbers(p_phone)) then perform private.fail('not_found'); end if;
  return jsonb_build_object(
    'contact_id', p_contact_id, 'phone', private.phone_for_viewer(v_phone), 'can_change', v_here,
    'persons', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.created_at)
      from public.persons p where p.contact_id = p_contact_id and p.identity_removed_at is null), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object('reference', b.reference, 'business_date', b.business_date, 'person_name', p.name,
        'location_name', l.name, 'provider_name', pv.name, 'status', b.status, 'outcome', b.outcome) order by b.business_date desc, b.bracket_start desc)
      from public.bookings b join public.persons p on p.id = b.person_id join public.locations l on l.id = b.location_id
      join public.providers pv on pv.id = b.provider_id
      where p.contact_id = p_contact_id), '[]'::jsonb),
    'consents', case when private.has_permission('contacts.manage') then coalesce((select jsonb_agg(jsonb_build_object('given', cs.given,
        'source', cs.source, 'created_at', cs.created_at) order by cs.created_at desc)
      from public.consents cs where cs.contact_id = p_contact_id), '[]'::jsonb) end);
end;
$$;
revoke execute on function public.register_contact(uuid, text) from public, anon;
grant execute on function public.register_contact(uuid, text) to authenticated;

CREATE OR REPLACE FUNCTION public.rename_person(p_client_event_id uuid, p_person_id uuid, p_name text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_permission('contacts.manage'); v_prior jsonb; v_name text := btrim(coalesce(p_name, ''));
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'rename_person');
  if v_prior is not null then return v_prior; end if;
  if char_length(v_name) not between 1 and 80 then perform private.fail('invalid_name'); end if;
  if not private.known_here((select contact_id from public.persons where id = p_person_id and entity_id = v_entity), p_person_id) then perform private.fail('not_found'); end if;
  update public.persons set name = v_name where id = p_person_id and entity_id = v_entity and identity_removed_at is null;
  if not found then perform private.fail('not_found'); end if;
  perform private.write_event(v_entity, null, 'person.renamed', p_client_event_id, jsonb_build_object('person_id', p_person_id));
  perform private.audit(v_entity, 'contacts.person_renamed', 'person', p_person_id::text, '{}');
  return private.receipt_put(v_entity, p_client_event_id, 'rename_person', jsonb_build_object('ok', true));
end;
$$;

CREATE OR REPLACE FUNCTION public.merge_persons(p_client_event_id uuid, p_keep_id uuid, p_drop_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_permission('contacts.manage'); v_prior jsonb; v_keep public.persons; v_drop public.persons; v_n int;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'merge_persons');
  if v_prior is not null then return v_prior; end if;
  select * into v_keep from public.persons where id = p_keep_id and entity_id = v_entity and identity_removed_at is null for update;
  select * into v_drop from public.persons where id = p_drop_id and entity_id = v_entity and identity_removed_at is null for update;
  if v_keep.id is null or v_drop.id is null or v_keep.id = v_drop.id then perform private.fail('not_found'); end if;
  if not private.known_here(v_keep.contact_id, v_keep.id) then perform private.fail('not_found'); end if;
  if v_keep.contact_id is distinct from v_drop.contact_id then perform private.fail('merge_other_mobile'); end if;
  update public.bookings set person_id = v_keep.id where person_id = v_drop.id;
  get diagnostics v_n = row_count;
  update public.persons set name = null, identity_removed_at = now() where id = v_drop.id;
  perform private.write_event(v_entity, null, 'person.merged', p_client_event_id,
    jsonb_build_object('kept_person_id', v_keep.id, 'merged_person_id', v_drop.id, 'bookings_moved', v_n));
  perform private.audit(v_entity, 'contacts.persons_merged', 'person', v_keep.id::text, jsonb_build_object('merged', v_drop.id, 'bookings_moved', v_n));
  return private.receipt_put(v_entity, p_client_event_id, 'merge_persons', jsonb_build_object('ok', true, 'bookings_moved', v_n));
end;
$$;

CREATE OR REPLACE FUNCTION private.resolve_person(p_entity uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_person uuid := nullif(p ->> 'person_id', '')::uuid;
  v_phone text := private.clean_phone(p ->> 'phone');
  v_name text := nullif(btrim(coalesce(p ->> 'name', '')), '');
  v_contact uuid;
begin
  if v_person is not null then
    if not exists (select 1 from public.persons where id = v_person and entity_id = p_entity and identity_removed_at is null) then
      perform private.fail('invalid_person');
    end if;
    -- Another branch's visitor is taken by the number that found them, never by an id alone.
    select contact_id into v_contact from public.persons where id = v_person;
    if not private.known_here(v_contact, v_person) and not exists (select 1 from public.contacts where id = v_contact and phone_e164 = v_phone) then
      perform private.fail('invalid_person');
    end if;
    return v_person;
  end if;
  if v_name is not null and char_length(v_name) > 80 then perform private.fail('invalid_name'); end if;
  if coalesce((p ->> 'no_mobile')::boolean, false) then
    insert into public.persons (entity_id, contact_id, name, is_anonymous) values (p_entity, null, v_name, true) returning id into v_person;
    return v_person;
  end if;
  if v_phone is null then perform private.fail('invalid_phone'); end if;
  if v_name is null then perform private.fail('invalid_name'); end if;
  insert into public.contacts (entity_id, phone_e164) values (p_entity, v_phone)
  on conflict (entity_id, phone_e164) where phone_e164 is not null do update set updated_at = now()
  returning id into v_contact;
  insert into public.persons (entity_id, contact_id, name) values (p_entity, v_contact, v_name) returning id into v_person;
  return v_person;
end;
$$;

CREATE OR REPLACE FUNCTION public.outbox_log(p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_permission('messaging.manage');
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'channel', o.channel, 'status', o.status, 'attempts', o.attempts,
      'created_at', o.created_at, 'sent_at', o.sent_at, 'error', o.error, 'location_name', l.name) order by o.created_at desc)
    from (select * from public.outbox where entity_id = v_entity
        and (location_id is null or location_id = any (private.my_location_ids())) order by created_at desc limit least(greatest(p_limit, 1), 500)) o
    left join public.locations l on l.id = o.location_id), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------- 6. doors beside the walls
-- The menu names the same counters and waiting areas as the rules above.

CREATE OR REPLACE FUNCTION public.my_halls(p_location_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_entity();
begin
  perform private.require_location(p_location_id);
  return coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name, 'is_default', h.is_default) order by h.is_default desc, h.name)
    from public.halls h where h.location_id = p_location_id and h.entity_id = v_entity and h.deleted_at is null
      and private.allowed_at('calls.manage', h.location_id) and (private.is_super_admin() or private.given_hall(h.id))), '[]'::jsonb);
end;
$$;

CREATE OR REPLACE FUNCTION public.my_workspaces(p_location_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_entity(); v_date date; v_all boolean;
begin
  perform private.require_location(p_location_id);
  v_date := private.business_date(p_location_id);
  v_all := private.is_super_admin() or private.has_permission('counters.manage');
  return coalesce((select jsonb_agg(w) from (
    select jsonb_build_object('kind', 'counter', 'id', c.id, 'name', c.name, 'type', c.type,
      'provider_name', (select pv.name from public.providers pv where pv.id = (private.counter_shift(c.id)).provider_id),
      'count', case c.type
        when 'front_desk' then (select count(*) from public.bookings b where b.location_id = c.location_id and b.business_date = v_date and b.status = 'booked')
        when 'service' then (select count(*) from public.queue_entries q where q.queue_id = (private.counter_shift(c.id)).queue_id
                               and q.closed_at is null and q.state in ('waiting', 'moved_back'))
        when 'pipeline' then (select count(*) from public.pipeline_orders o join public.pipelines p on p.id = o.pipeline_id
                               where p.location_id = c.location_id and o.status = 'open' and o.ready_at is null
                                 and exists (select 1 from public.pipeline_stages s join public.pipeline_versions pv on pv.id = s.pipeline_version_id
                                             where pv.pipeline_id = p.id and pv.version = p.current_version and (s.counter_id = c.id or s.counter_id is null)))
        else 0 end) w
    from public.counters c
    where c.location_id = p_location_id and c.entity_id = v_entity and c.deleted_at is null
      and (v_all
        or private.at_counter(c.id))
    union all
    select jsonb_build_object('kind', 'hall', 'id', h.id, 'name', h.name, 'type', 'hall', 'provider_name', null,
      'count', (select count(*) from public.queue_entries q join public.shifts s on s.id = q.shift_id
                where s.hall_id = h.id and q.closed_at is null and q.state in ('waiting', 'moved_back')))
    from public.halls h
    where h.location_id = p_location_id and h.entity_id = v_entity and h.deleted_at is null
      and private.allowed_at('calls.manage', h.location_id) and (private.is_super_admin() or private.given_hall(h.id))
  ) x), '[]'::jsonb);
end;
$$;

CREATE OR REPLACE FUNCTION private.queue_row(q queue_entries, p_names boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
  select jsonb_build_object('id', q.id, 'visit_id', q.visit_id, 'token_number', v.token_number, 'token_series', v.token_series,
    'token', case v.token_series when 'main' then coalesce(pv.display_prefix || '-', '') || v.token_number else v.token_series || '-' || v.token_number end,
    'person_name', case when p_names then pr.name end, 'phone', case when p_names then private.phone_for_viewer(c.phone_e164, q.location_id) end,
    'label', q.label, 'state', private.effective_state(q.state, q.last_called_at), 'recall_count', q.recall_count, 'moveback_cycles', q.moveback_cycles,
    'entered_at', q.entered_at, 'origin_checkin_at', q.origin_checkin_at, 'last_called_at', q.last_called_at, 'headcount', v.headcount,
    'tags', coalesce((select jsonb_agg(jsonb_build_object('name', t.name, 'colour', t.colour)) from public.visit_tags vt join public.tags t on t.id = vt.tag_id where vt.visit_id = v.id), '[]'::jsonb))
  from public.visits v left join public.persons pr on pr.id = v.person_id left join public.contacts c on c.id = pr.contact_id
  left join public.providers pv on pv.id = q.provider_id
  where v.id = q.visit_id
$$;

CREATE OR REPLACE FUNCTION public.bookings_for_day(p_location_id uuid, p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_permission('bookings.view'); v_names boolean; v_full boolean;
begin
  perform private.require_location(p_location_id);
  v_names := private.allowed_at('contacts.view', p_location_id);
  v_full := private.allowed_at('contacts.phone_full', p_location_id);
  return jsonb_build_object(
    'bookings', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.id, 'reference', b.reference, 'shift_id', b.shift_id, 'provider_id', b.provider_id,
        'provider_name', pv.name, 'bracket_start', b.bracket_start, 'person_name', case when v_names then pr.name end,
        'phone', case when v_full then c.phone_e164 else private.mask_phone(c.phone_e164) end, 'no_mobile', b.no_mobile, 'source_kind', b.source_kind,
        'booked_by', u.full_name, 'created_at', b.created_at, 'status', b.status, 'outcome', b.outcome) order by b.bracket_start, b.created_at)
      from public.bookings b
      join public.persons pr on pr.id = b.person_id
      left join public.contacts c on c.id = pr.contact_id
      join public.providers pv on pv.id = b.provider_id
      left join public.users u on u.id = b.source_user_id
      where b.entity_id = v_entity and b.location_id = p_location_id and b.business_date = p_date
        and (b.status = 'booked' or b.outcome = 'checked_in')), '[]'::jsonb),
    'cancelled_shifts', coalesce((
      select jsonb_agg(jsonb_build_object('shift_id', s.id, 'provider_name', pv.name,
        'to_call', (select count(*) from public.shift_call_list cl where cl.shift_id = s.id and cl.reached_at is null)))
      from public.shifts s join public.providers pv on pv.id = s.provider_id
      where s.entity_id = v_entity and s.location_id = p_location_id and s.business_date = p_date and s.status = 'cancelled'
        and exists (select 1 from public.shift_call_list cl where cl.shift_id = s.id)), '[]'::jsonb));
end;
$$;

CREATE OR REPLACE FUNCTION public.front_desk_lists(p_location_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_permission('visits.view'); v_date date; v_names boolean;
begin
  if not private.desk_work() then perform private.fail('forbidden'); end if;
  perform private.require_location(p_location_id);
  v_names := private.allowed_at('contacts.view', p_location_id);
  v_date := private.business_date(p_location_id);
  return jsonb_build_object(
    -- "Last seen at {counter}" (03 §15): open visits whose latest tap or order is at each counter.
    'last_seen', coalesce((select jsonb_agg(jsonb_build_object('counter_id', c.id, 'counter_name', c.name, 'type', c.type,
        'visits', coalesce((select jsonb_agg(jsonb_build_object('visit_id', v.id,
            'token', case v.token_series when 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
            'person_name', case when v_names then pr.name end, 'at', ls.seen_at) order by ls.seen_at desc)
          from public.visits v
          join lateral (select e.counter_id, e.occurred_at as seen_at from public.events e
                        where e.visit_id = v.id and (e.kind = 'touch.tapped' or e.kind like 'order.%')
                          and not exists (select 1 from public.events r where r.reverses_event_id = e.id)
                        order by e.seq desc limit 1) ls on ls.counter_id = c.id
          left join public.persons pr on pr.id = v.person_id
          where v.location_id = p_location_id and v.business_date = v_date and v.status = 'open'), '[]'::jsonb)) order by c.type, c.name)
      from public.counters c where c.location_id = p_location_id and c.type in ('touchpoint', 'pipeline') and c.deleted_at is null), '[]'::jsonb),
    'missed', coalesce((select jsonb_agg(jsonb_build_object('visit_id', v.id, 'queue_entry_id', q.id,
        'token', case v.token_series when 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
        'person_name', case when v_names then pr.name end, 'provider_name', pv.name, 'cycles', q.moveback_cycles))
      from public.queue_entries q join public.visits v on v.id = q.visit_id left join public.persons pr on pr.id = v.person_id
      left join public.providers pv on pv.id = q.provider_id
      where q.location_id = p_location_id and q.closed_at is null and q.state = 'missed'), '[]'::jsonb),
    'all_bookings', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'reference', b.reference, 'person_name', case when v_names then pr.name end,
        'provider_name', pv.name, 'bracket_start', b.bracket_start, 'status', b.status, 'outcome', b.outcome) order by b.bracket_start)
      from public.bookings b left join public.persons pr on pr.id = b.person_id
      left join public.shifts s on s.id = b.shift_id left join public.providers pv on pv.id = s.provider_id
      where b.location_id = p_location_id and b.business_date = v_date), '[]'::jsonb),
    'tags', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'colour', t.colour) order by t.name)
      from public.tags t where t.entity_id = v_entity and t.deleted_at is null), '[]'::jsonb),
    'live', jsonb_build_object(
      'mean_minutes', (select avg((e.data ->> 'service_seconds')::numeric / 60) from public.events e
        where e.location_id = p_location_id and e.kind = 'queue.served' and (e.data ->> 'business_date')::date = v_date
          and not coalesce((e.data ->> 'low_confidence')::boolean, false) and not exists (select 1 from public.events r where r.reverses_event_id = e.id)),
      'median_minutes', (select percentile_cont(0.5) within group (order by (e.data ->> 'service_seconds')::numeric / 60) from public.events e
        where e.location_id = p_location_id and e.kind = 'queue.served' and (e.data ->> 'business_date')::date = v_date
          and not coalesce((e.data ->> 'low_confidence')::boolean, false) and not exists (select 1 from public.events r where r.reverses_event_id = e.id)),
      'providers', coalesce((select jsonb_agg(jsonb_build_object('provider_name', pv.name, 'median_minutes', m.med) order by pv.name)
        from (select (e.data ->> 'provider_id')::uuid pid, percentile_cont(0.5) within group (order by (e.data ->> 'service_seconds')::numeric / 60) med
              from public.events e where e.location_id = p_location_id and e.kind = 'queue.served' and (e.data ->> 'business_date')::date = v_date
                and not coalesce((e.data ->> 'low_confidence')::boolean, false) and not exists (select 1 from public.events r where r.reverses_event_id = e.id)
              group by 1) m join public.providers pv on pv.id = m.pid), '[]'::jsonb)));
end;
$$;

CREATE OR REPLACE FUNCTION public.booking_day(p_location_id uuid, p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_any_permission(array['bookings.create', 'bookings.view']);
begin
  perform private.require_location(p_location_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'shift_id', s.id, 'provider_id', s.provider_id, 'provider_name', pv.name, 'counter_id', s.counter_id,
      'starts_at', s.starts_at, 'ends_at', s.ends_at, 'prebook_cap', s.prebook_cap, 'prebook_block', s.prebook_block,
      'walkin_cap', s.walkin_cap, 'online_cap', s.online_cap, 'booked', private.shift_booked_count(s.id)) order by pv.name, s.starts_at)
    from public.shifts s join public.providers pv on pv.id = s.provider_id
    where s.location_id = p_location_id and s.business_date = p_date and s.status = 'active' and s.entity_id = v_entity), '[]'::jsonb);
end;
$$;

CREATE OR REPLACE FUNCTION public.shift_dates(p_location_id uuid, p_from date, p_count integer DEFAULT 6)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_any_permission(array['bookings.create', 'bookings.view']);
begin
  perform private.require_location(p_location_id);
  return coalesce((select jsonb_agg(d order by d) from (
    select distinct s.business_date d from public.shifts s
    where s.entity_id = v_entity and s.location_id = p_location_id and s.status = 'active' and s.business_date > p_from
    order by 1 limit least(greatest(p_count, 1), 31)) x), '[]'::jsonb);
end;
$$;

CREATE OR REPLACE FUNCTION public.live_view(p_location_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_permission('live.view'); v_today date; v_day_start timestamptz;
begin
  perform private.require_location(p_location_id);
  v_today := private.business_date(p_location_id);
  v_day_start := (v_today::timestamp + make_interval(hours => (select day_start_hour from public.locations where id = p_location_id)))
    at time zone private.location_tz(p_location_id);
  return (
    with open_q as (
      select q.*, private.effective_state(q.state, q.last_called_at) st from public.queue_entries q
      where q.location_id = p_location_id and q.closed_at is null
    ),
    tv as (
      select d.id, d.last_heartbeat_at, d.last_heartbeat_at > now() - interval '90 seconds' as online from public.displays d
      where d.location_id = p_location_id and d.deleted_at is null and d.paired_at is not null
    )
    select jsonb_build_object(
      'now', now(), 'date', v_today, 'time_zone', private.location_tz(p_location_id),
      'checkins', (select count(*) from public.visits v where v.location_id = p_location_id and v.business_date = v_today and v.status <> 'undone'),
      'waiting', (select count(*) from open_q where st in ('waiting', 'moved_back')),
      'in_service', (select count(*) from open_q where st in ('called', 'in_service')),
      'pipeline_open', (select count(*) from public.pipeline_orders o where o.location_id = p_location_id and o.status = 'open'),
      'pipeline_ready', (select count(*) from public.pipeline_orders o where o.location_id = p_location_id and o.status = 'open' and o.ready_at is not null),
      'tvs_online', (select count(*) from tv where online), 'tvs', (select count(*) from tv),
      'last_heartbeat', (select max(last_heartbeat_at) from tv),
      'prompts', (select count(*) from public.events e where e.location_id = p_location_id and e.kind = 'prompt.shown' and e.occurred_at >= v_day_start),
      'halls', coalesce((select jsonb_agg(jsonb_build_object('hall_id', h.id, 'hall', h.name, 'seats', h.seats, 'occupied', private.hall_occupied(h.id))
          order by h.name) from public.halls h where h.location_id = p_location_id and h.deleted_at is null), '[]'::jsonb),
      'providers', coalesce((select jsonb_agg(x.j order by x.name, x.starts_at) from (
          select pv.name, s.starts_at, jsonb_build_object('provider_id', pv.id, 'provider', pv.name, 'shift_id', s.id, 'counter', private.counter_name(s.counter_id),
            'starts_at', s.starts_at, 'ends_at', s.ends_at, 'waiting', w.n, 'median_min', round(m.med, 1),
            'projected_wait_min', round(w.n * coalesce(m.med, pv.target_minutes)),
            'projected_finish', greatest(now(), s.starts_at) + make_interval(secs => (w.n * coalesce(m.med, pv.target_minutes) * 60)::int),
            'over_minutes', greatest(0, round(extract(epoch from greatest(now(), s.starts_at)
                + make_interval(secs => (w.n * coalesce(m.med, pv.target_minutes) * 60)::int) - s.ends_at) / 60)),
            'tv', (select case when count(*) = 0 then null when bool_or(t.online) then 'online' else 'offline' end
                   from public.display_counters dc join tv t on t.id = dc.display_id where dc.counter_id = s.counter_id)) j
          from public.shifts s join public.providers pv on pv.id = s.provider_id
          cross join lateral (select count(*)::int n from open_q q where q.shift_id = s.id and q.st in ('waiting', 'moved_back')) w
          cross join lateral (select private.provider_median(pv.id, p_location_id) med) m
          where s.location_id = p_location_id and s.business_date = v_today and s.status = 'active') x), '[]'::jsonb),
      'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'at', e.occurred_at, 'kind', e.kind,
          'token', case when v.id is null then null when v.token_series = 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
          'counter', private.counter_name(e.counter_id), 'by', private.user_name(e.actor_user_id),
          'provider', private.provider_name(coalesce((e.data ->> 'provider_id')::uuid, null)), 'undone', e.reverses_event_id is not null)
          order by e.occurred_at desc, e.seq desc)
        from (select * from public.events e where e.location_id = p_location_id and e.occurred_at >= v_day_start and e.occurred_at <= now()
              order by e.occurred_at desc, e.seq desc limit 50) e
        left join public.visits v on v.id = e.visit_id), '[]'::jsonb)
  ));
end;
$$;

CREATE OR REPLACE FUNCTION public.today_summary(p_location_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_permission('reports.view'); v_today date; v_tz text; v_day_start timestamptz; v_capture_4w numeric;
begin
  perform private.require_location(p_location_id);
  v_today := private.business_date(p_location_id);
  v_tz := private.location_tz(p_location_id);
  v_day_start := (v_today::timestamp + make_interval(hours => (select day_start_hour from public.locations where id = p_location_id))) at time zone v_tz;
  select round(100.0 * count(*) filter (where fact = 'onward_any') / nullif(count(*) filter (where fact = 'served_visit'), 0), 1) into v_capture_4w
  from private.report_facts_range(v_entity, array[p_location_id], v_today - 28, v_today - 1, array['served_visit', 'onward_any']);
  return (
    with f as (select * from private.facts_for_day(p_location_id, v_today)),
    shifts as (
      select s.*, pv.name as provider, pv.target_minutes,
        (select count(*)::int from public.queue_entries q where q.shift_id = s.id and q.closed_at is null and q.state in ('waiting', 'moved_back')) as waiting,
        private.provider_median(pv.id, p_location_id) as med30
      from public.shifts s join public.providers pv on pv.id = s.provider_id
      where s.location_id = p_location_id and s.business_date = v_today and s.status = 'active'
    ),
    hh as (select generate_series(0, 47) as i)
    select jsonb_build_object(
      'date', v_today, 'now', now(), 'time_zone', v_tz,
      'visits', (select count(*) from f where fact = 'visit'),
      'visits_last_week', (select count(*) from public.visits v where v.location_id = p_location_id and v.business_date = v_today - 7
                             and v.status <> 'undone' and v.checked_in_at < now() - interval '7 days'),
      'served', (select count(*) from f where fact = 'served_visit'),
      'waiting', (select coalesce(sum(waiting), 0) from shifts),
      'most_waiting', (select jsonb_build_object('provider', provider, 'n', waiting) from shifts where waiting > 0 order by waiting desc limit 1),
      'median_wait_min', (select private.r_min(percentile_cont(0.5) within group (order by seconds)) from f where fact = 'wait'),
      'mean_wait_min', (select private.r_min(avg(seconds)) from f where fact = 'wait'),
      'p90_wait_min', (select private.r_min(percentile_cont(0.9) within group (order by seconds)) from f where fact = 'wait'),
      'capture_pct', (select round(100.0 * count(*) filter (where fact = 'onward_any') / nullif(count(*) filter (where fact = 'served_visit'), 0), 1) from f),
      'capture_pct_4w', v_capture_4w,
      'walked_out', (select count(*) from f where fact = 'lost' and tag = 'walked_out'),
      'walked_out_longest_min', (select private.r_min(max(seconds)) from f where fact = 'lost' and tag = 'walked_out'),
      'providers', coalesce((select jsonb_agg(jsonb_build_object('provider_id', s.provider_id, 'provider', s.provider, 'counter', private.counter_name(s.counter_id),
          'served', (select count(*) from f where fact = 'served_visit' and f.provider_id = s.provider_id),
          'waiting', s.waiting,
          'median_min', (select private.r_min(percentile_cont(0.5) within group (order by seconds)) from f where fact = 'service' and flag and f.provider_id = s.provider_id),
          'mean_min', (select private.r_min(avg(seconds)) from f where fact = 'service' and flag and f.provider_id = s.provider_id),
          'median_30d_min', round(s.med30, 1), 'target_min', s.target_minutes, 'ends_at', s.ends_at,
          'projected_finish', greatest(now(), s.starts_at) + make_interval(secs => (s.waiting * coalesce(s.med30, s.target_minutes) * 60)::int),
          'over_minutes', greatest(0, round(extract(epoch from greatest(now(), s.starts_at)
              + make_interval(secs => (s.waiting * coalesce(s.med30, s.target_minutes) * 60)::int) - s.ends_at) / 60)))
          order by s.provider, s.starts_at) from shifts s), '[]'::jsonb),
      'half_hours', coalesce((select jsonb_agg(jsonb_build_object('start', v_day_start + make_interval(mins => hh.i * 30),
          'actual', (select count(*) from public.visits v where v.location_id = p_location_id and v.business_date = v_today and v.status <> 'undone'
                       and v.checked_in_at >= v_day_start + make_interval(mins => hh.i * 30) and v.checked_in_at < v_day_start + make_interval(mins => hh.i * 30 + 30)),
          'forecast', (select round(sum(bf.predicted_percent * bf.capacity / 100.0)) from public.bracket_forecasts bf
                       where bf.location_id = p_location_id and bf.business_date = v_today and bf.bracket_start = v_day_start + make_interval(mins => hh.i * 30)))
          order by hh.i) from hh
        where exists (select 1 from shifts s where s.starts_at < v_day_start + make_interval(mins => hh.i * 30 + 30) and s.ends_at > v_day_start + make_interval(mins => hh.i * 30))),
        '[]'::jsonb),
      'halls', coalesce((select jsonb_agg(jsonb_build_object('hall_id', h.id, 'hall', h.name, 'seats', h.seats, 'now', private.hall_occupied(h.id),
          'peak', private.hall_peak(h.id, v_today)) order by h.name)
        from public.halls h where h.location_id = p_location_id and h.deleted_at is null), '[]'::jsonb),
      'flags', coalesce((select jsonb_agg(jsonb_build_object('user_id', x.user_id, 'user', private.user_name(x.user_id), 'counter', private.counter_name(x.counter_id),
          'n', x.n, 'kinds', x.kinds) order by x.n desc)
        from (select user_id, max(counter_id::text)::uuid counter_id, sum(c)::int n, jsonb_object_agg(tag, c) kinds from (
                select user_id, counter_id, tag, count(*) c from f where fact = 'discipline' group by 1, 2, 3) y
              group by user_id order by sum(c) desc limit 3) x), '[]'::jsonb),
      'prompts', coalesce((select jsonb_agg(jsonb_build_object('at', e.occurred_at, 'prompt', e.data ->> 'prompt') order by e.occurred_at desc)
        from public.events e where e.location_id = p_location_id and e.kind = 'prompt.shown' and e.occurred_at >= v_day_start), '[]'::jsonb),
      'onward', coalesce((select jsonb_agg(jsonb_build_object('provider_id', x.provider_id, 'provider', private.provider_name(x.provider_id), 'served', x.served,
          'any', x.any_n, 'any_pct', round(100.0 * x.any_n / nullif(x.served, 0), 1),
          'targets', coalesce((select jsonb_object_agg(o.ref_id, jsonb_build_object('n', o.n, 'pct', round(100.0 * o.n / nullif(x.served, 0), 1)))
            from (select ref_id, count(*) n from f where fact = 'onward' and f.provider_id = x.provider_id group by 1) o), '{}'::jsonb))
          order by private.provider_name(x.provider_id))
        from (select provider_id, count(*) filter (where fact = 'served_visit') served, count(*) filter (where fact = 'onward_any') any_n
              from f where fact in ('served_visit', 'onward_any') and provider_id is not null group by 1) x), '[]'::jsonb),
      'targets', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'kind', t.kind) order by t.kind desc, t.name) from (
          select c.id, c.name, 'touchpoint' kind from public.counters c where c.location_id = p_location_id and c.type = 'touchpoint' and c.deleted_at is null
          union all select p.id, p.name, 'pipeline' from public.pipelines p where p.location_id = p_location_id and p.deleted_at is null) t), '[]'::jsonb))
  );
end;
$$;

CREATE OR REPLACE FUNCTION public.offline_review_list(p_location_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_any_permission(array['live.view', 'visits.walk_in']);
begin
  perform private.require_location(p_location_id);
  return coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'visit_id', o.visit_id, 'occurred_at', o.occurred_at, 'reasons', o.reasons,
      'token', case when v.token_series = 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
      'provider', (select name from public.providers where id = v.first_provider_id), 'reviewed', o.reviewed_at is not null) order by o.occurred_at desc)
    from public.offline_replays o join public.visits v on v.id = o.visit_id
    where o.location_id = p_location_id and (o.reviewed_at is null or o.created_at > now() - interval '1 day')
    limit 100), '[]'::jsonb);
end;
$$;

-- A start page that leads to a counter or a waiting area is used only while the person works there.
CREATE OR REPLACE FUNCTION public.my_landing_page()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
  select case when private.landing_page_allowed(u.entity_id, u.id, u.role_id,
      (select coalesce(array_agg(ul.location_id), '{}') from public.user_locations ul where ul.user_id = u.id), u.landing_page)
      and not exists (select 1 from public.counters c where u.landing_page = '/w/' || c.id and not private.at_counter(c.id))
      and not exists (select 1 from public.halls h where u.landing_page = '/w/hall/' || h.id and not private.runs_hall(h.id))
    then u.landing_page end
  from public.users u
  where u.id = (select auth.uid()) and u.entity_id = (select private.current_entity_id())
$$;

CREATE OR REPLACE FUNCTION private.landing_page_allowed(p_entity uuid, p_user uuid, p_role uuid, p_locations uuid[], p_path text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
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
        when 'ai-assistant' then array['ai_assistant.view']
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

-- A setting of one person, provider or anything else of a branch stops at the branch; a person with more rights is out of reach (D-0284).
-- A rule of a branch, or of something in it, follows the module of its own right.
drop function private.setting_scope_ok(uuid, text, uuid);
create function private.setting_scope_ok(p_entity uuid, p_level text, p_scope uuid, p_module text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_table text := case p_level
    when 'location' then 'locations' when 'role' then 'roles' when 'user' then 'users'
    when 'shift' then 'shifts' when 'counter' then 'counters' when 'display' then 'displays'
    when 'pipeline' then 'pipelines' when 'hall' then 'halls' when 'provider' then 'providers'
    when 'booking_link' then 'booking_links' end;
  v_loc uuid;
  v_has_loc boolean;
  v_ok boolean;
begin
  if p_level = 'organisation' then return p_scope is null; end if;
  if v_table is null or p_scope is null or to_regclass('public.' || v_table) is null then return false; end if;
  if p_level = 'location' then
    return p_scope = any (private.my_locations_with(p_module));
  end if;
  execute format('select exists (select 1 from public.%I where id = $1 and entity_id = $2)', v_table)
    into v_ok using p_scope, p_entity;
  if not v_ok then return false; end if;
  if p_level = 'user' then return (private.has_all_locations() or p_scope = any (private.branch_people())) and not private.has_more_rights(p_scope); end if;
  if p_level = 'provider' then return private.has_all_locations() or p_scope = any (private.branch_providers()); end if;
  if p_level = 'role' then return private.has_all_locations(); end if;
  select exists (select 1 from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = v_table and c.column_name = 'location_id') into v_has_loc;
  if v_has_loc then
    execute format('select location_id from public.%I where id = $1', v_table) into v_loc using p_scope;
    return v_loc is null or v_loc = any (private.my_locations_with(p_module));
  end if;
  return true;
end;
$$;
revoke execute on function private.setting_scope_ok(uuid, text, uuid, text) from public, anon;

CREATE OR REPLACE FUNCTION public.set_setting(p_client_event_id uuid, p_level text, p_scope_id uuid, p_key text, p_value jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_entity uuid := private.require_entity();
  v_def public.setting_definitions;
  v_prior jsonb;
  v_old jsonb;
  v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_setting');
  if v_prior is not null then return v_prior; end if;
  select * into v_def from public.setting_definitions d where d.key = p_key;
  if v_def.key is null then perform private.fail('unknown_setting', p_key); end if;
  if v_def.fixed or not (p_level = any (v_def.levels)) then perform private.fail('setting_level_not_allowed', p_key); end if;
  if not private.has_permission(v_def.permission) then perform private.fail('forbidden', v_def.permission); end if;
  if not private.setting_scope_ok(v_entity, p_level, p_scope_id, private.permission_module(v_def.permission)) then perform private.fail('scope_forbidden'); end if;
  perform private.validate_setting_value(v_def.type, p_value);
  if v_def.needs_connection and p_value = 'true'::jsonb and not private.has_messaging_connection(v_entity) then
    perform private.fail('needs_connection', p_key);
  end if;
  perform private.connection_guard(v_entity, p_key, p_value);

  select s.value into v_old from public.settings s
    where s.entity_id = v_entity and s.level = p_level and s.scope_id is not distinct from p_scope_id and s.key = p_key;
  insert into public.settings (entity_id, level, scope_id, key, value, updated_by)
  values (v_entity, p_level, p_scope_id, p_key, coalesce(p_value, 'null'::jsonb), (select auth.uid()))
  on conflict (entity_id, level, coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid), key)
  do update set value = excluded.value, updated_by = excluded.updated_by;

  v_loc := case when p_level = 'location' then p_scope_id end;
  perform private.audit(v_entity, 'settings.updated', 'setting', p_key,
    jsonb_build_object('level', p_level, 'scope_id', p_scope_id, 'before', v_old, 'after', p_value), v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'set_setting', jsonb_build_object('ok', true));
end;
$$;

CREATE OR REPLACE FUNCTION public.reset_setting(p_client_event_id uuid, p_level text, p_scope_id uuid, p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_entity uuid := private.require_entity();
  v_def public.setting_definitions;
  v_prior jsonb;
  v_old jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'reset_setting');
  if v_prior is not null then return v_prior; end if;
  select * into v_def from public.setting_definitions d where d.key = p_key;
  if v_def.key is null then perform private.fail('unknown_setting', p_key); end if;
  if not private.has_permission(v_def.permission) then perform private.fail('forbidden', v_def.permission); end if;
  if not private.setting_scope_ok(v_entity, p_level, p_scope_id, private.permission_module(v_def.permission)) then perform private.fail('scope_forbidden'); end if;
  delete from public.settings s
    where s.entity_id = v_entity and s.level = p_level and s.scope_id is not distinct from p_scope_id and s.key = p_key
    returning s.value into v_old;
  if v_old is not null then
    perform private.audit(v_entity, 'settings.reset', 'setting', p_key,
      jsonb_build_object('level', p_level, 'scope_id', p_scope_id, 'before', v_old),
      case when p_level = 'location' then p_scope_id end);
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'reset_setting', jsonb_build_object('ok', true));
end;
$$;


CREATE OR REPLACE FUNCTION public.save_voice_clip(p_client_event_id uuid, p_language text, p_clip_key text, p_storage_path text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_permission('displays.manage'); v_prior jsonb; v_id uuid; v_old text;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_voice_clip');
  if v_prior is not null then return v_prior; end if;
  if p_language not in ('en', 'ml') then perform private.fail('invalid_value'); end if;
  if split_part(coalesce(p_storage_path, ''), '/', 1) <> v_entity::text then perform private.fail('not_found'); end if;
  if p_clip_key like 'counter/%' and not exists (select 1 from public.counters
      where id::text = substr(p_clip_key, 9) and entity_id = v_entity and deleted_at is null and location_id = any (private.my_location_ids())) then
    perform private.fail('not_found');
  end if;
  update public.voice_clips set deleted_at = now()
  where entity_id = v_entity and language = p_language and clip_key = p_clip_key and deleted_at is null
  returning storage_path into v_old;
  insert into public.voice_clips (entity_id, language, clip_key, storage_path, created_by)
  values (v_entity, p_language, p_clip_key, p_storage_path, (select auth.uid()))
  returning id into v_id;
  perform private.audit(v_entity, 'voice_clips.saved', 'voice_clip', v_id::text, jsonb_build_object('language', p_language, 'clip_key', p_clip_key), null);
  return private.receipt_put(v_entity, p_client_event_id, 'save_voice_clip', jsonb_build_object('id', v_id, 'replaced_path', v_old));
end;
$$;

CREATE OR REPLACE FUNCTION public.delete_voice_clip(p_client_event_id uuid, p_clip_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_permission('displays.manage'); v_prior jsonb; v_path text;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_voice_clip');
  if v_prior is not null then return v_prior; end if;
  update public.voice_clips set deleted_at = now() where id = p_clip_id and entity_id = v_entity and deleted_at is null
    and (clip_key not like 'counter/%' or exists (select 1 from public.counters c where 'counter/' || c.id = clip_key and c.location_id = any (private.my_location_ids())))
  returning storage_path into v_path;
  if v_path is null then perform private.fail('not_found'); end if;
  perform private.audit(v_entity, 'voice_clips.deleted', 'voice_clip', p_clip_id::text, '{}', null);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_voice_clip', jsonb_build_object('storage_path', v_path));
end;
$$;

-- A provider's login is a person of the caller's branches, or the one the provider already has.
CREATE OR REPLACE FUNCTION public.save_provider(p_client_event_id uuid, p_provider_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_entity uuid;
  v_prior jsonb;
  v_id uuid := p_provider_id;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_target int;
  v_prefix text := nullif(upper(btrim(coalesce(p ->> 'display_prefix', ''))), '');
  v_user uuid := nullif(p ->> 'user_id', '')::uuid;
  v_locs uuid[];
  v_old_locs uuid[];
  v_about text;
begin
  v_entity := private.require_permission('providers.manage');
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_provider');
  if v_prior is not null then return v_prior; end if;
  if char_length(v_name) not between 1 and 80 then perform private.fail('invalid_name'); end if;
  begin v_target := coalesce((p ->> 'target_minutes')::int, 10); exception when others then perform private.fail('invalid_target'); end;
  if v_target not between 1 and 240 then perform private.fail('invalid_target'); end if;
  if v_prefix is not null and v_prefix !~ '^[A-Z]$' then perform private.fail('invalid_prefix'); end if;
  if v_prefix in ('D', 'P') then perform private.fail('prefix_reserved'); end if;
  if v_user is not null and not exists (select 1 from public.users where id = v_user and entity_id = v_entity and status <> 'deactivated'
      and (private.has_all_locations() or id = any (private.branch_people()) or exists (select 1 from public.providers pr where pr.id = v_id and pr.user_id = v_user))) then
    perform private.fail('invalid_user');
  end if;
  select coalesce(array_agg(x::uuid), '{}') into v_locs from jsonb_array_elements_text(coalesce(p -> 'location_ids', '[]')) x;
  if cardinality(v_locs) = 0 then perform private.fail('location_required'); end if;
  perform private.require_locations(v_locs);

  perform private.require_assignable(array(select pr.user_id from public.providers pr where pr.id = v_id and pr.entity_id = v_entity and pr.user_id is not null), array_remove(array[v_user], null));

  if v_id is null then
    insert into public.providers (entity_id, name, target_minutes, display_prefix, user_id)
    values (v_entity, v_name, v_target, v_prefix, v_user) returning id into v_id;
  else
    if not exists (select 1 from public.providers where id = v_id and entity_id = v_entity and deleted_at is null) then perform private.fail('not_found'); end if;
    select coalesce(array_agg(location_id), '{}') into v_old_locs from public.provider_locations where provider_id = v_id;
    -- A branch the caller cannot see stays as it is.
    perform private.require_locations(array(select unnest(v_old_locs) except select unnest(v_locs)));
    update public.providers set name = v_name, target_minutes = v_target, display_prefix = v_prefix, user_id = v_user where id = v_id;
  end if;
  delete from public.provider_locations where provider_id = v_id and not (location_id = any (v_locs));
  insert into public.provider_locations (entity_id, provider_id, location_id) select v_entity, v_id, l from unnest(v_locs) l on conflict do nothing;
  perform private.audit(v_entity, case when p_provider_id is null then 'providers.created' else 'providers.updated' end, 'provider', v_id::text,
    jsonb_build_object('target_minutes', v_target, 'display_prefix', v_prefix, 'user_id', v_user, 'location_ids', to_jsonb(v_locs)));
  return private.receipt_put(v_entity, p_client_event_id, 'save_provider', jsonb_build_object('id', v_id));
exception when unique_violation then
  perform private.fail('provider_user_taken');
  return null;
when sqlstate 'P0001' then
  get stacked diagnostics v_about = pg_exception_detail;
  if private.person_refused(case when sqlerrm = 'QD:person_has_more_rights' then v_about::uuid end, 'save_provider', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$$;

CREATE OR REPLACE FUNCTION public.list_inactive_masters(p_kind text, p_location_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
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
      union all select id, name, deleted_at from public.providers where p_kind = 'provider' and entity_id = v_entity and deleted_at is not null and (private.has_all_locations() or id = any (private.branch_providers()))
      union all select id, name, deleted_at from public.tags where p_kind = 'tag' and entity_id = v_entity and deleted_at is not null
      union all select id, name, deleted_at from public.roles where p_kind = 'role' and entity_id = v_entity and deleted_at is not null
      limit 200
    ) r), '[]'::jsonb);
end;
$$;

-- A privacy request is about a visitor of the caller's branches, or one the caller took down.
create function private.request_here(r public.data_requests)
returns boolean
language sql
stable security definer
set search_path = ''
as $$ select r.created_by is not distinct from (select auth.uid()) or private.has_all_locations() or (r.contact_id is not null and private.known_here(r.contact_id)) $$;
revoke execute on function private.request_here(public.data_requests) from public, anon;

CREATE OR REPLACE FUNCTION public.data_requests_list(p_page integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_entity();
begin
  if not private.has_permission('privacy.manage') then perform private.fail('forbidden', 'privacy.manage'); end if;
  return jsonb_build_object(
    'rows', coalesce((select jsonb_agg(x.j order by x.created_at desc) from (
        select r.created_at, jsonb_build_object('id', r.id, 'mobile', '••••••' || r.phone_last4, 'kind', r.kind, 'status', r.status,
          'result', r.result, 'due_on', r.due_on, 'created_at', r.created_at, 'done_at', r.done_at,
          'overdue', r.status = 'open' and r.due_on < current_date,
          'removed', exists (select 1 from public.contacts c where c.id = r.contact_id and c.identity_removed_at is not null)) j
        from public.data_requests r where r.entity_id = v_entity and private.request_here(r)
        order by r.created_at desc limit 51 offset greatest(0, p_page) * 50) x), '[]'::jsonb),
    'open', (select count(*) from public.data_requests r where r.entity_id = v_entity and r.status = 'open' and private.request_here(r)));
end;
$$;

CREATE OR REPLACE FUNCTION public.data_request_close(p_client_event_id uuid, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_entity(); v_prior jsonb; r public.data_requests;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'data_request_close');
  if v_prior is not null then return v_prior; end if;
  if not private.has_permission('privacy.manage') then perform private.fail('forbidden', 'privacy.manage'); end if;
  select * into r from public.data_requests where id = p_request_id and entity_id = v_entity for update;
  if not found or not private.request_here(r) then perform private.fail('not_found'); end if;
  if r.status <> 'open' or r.kind <> 'correction' then perform private.fail('invalid_value'); end if;
  update public.data_requests set status = 'done', result = 'corrected', done_by = (select auth.uid()), done_at = now() where id = r.id;
  perform private.audit(v_entity, 'privacy.request_closed', 'data_request', r.id::text, '{}'::jsonb);
  return private.receipt_put(v_entity, p_client_event_id, 'data_request_close', jsonb_build_object('ok', true));
end;
$$;

CREATE OR REPLACE FUNCTION public.data_request_remove(p_client_event_id uuid, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_entity uuid := private.require_entity(); v_prior jsonb; r public.data_requests;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'data_request_remove');
  if v_prior is not null then return v_prior; end if;
  if not private.has_permission('privacy.manage') then perform private.fail('forbidden', 'privacy.manage'); end if;
  select * into r from public.data_requests where id = p_request_id and entity_id = v_entity for update;
  if not found or not private.request_here(r) then perform private.fail('not_found'); end if;
  if r.kind <> 'removal' or r.status <> 'open' or r.contact_id is null then perform private.fail('invalid_value'); end if;
  perform private.remove_identity(v_entity, r.contact_id, 'request');
  update public.data_requests set status = 'done', result = 'removed', done_by = (select auth.uid()), done_at = now() where id = r.id;
  return private.receipt_put(v_entity, p_client_event_id, 'data_request_remove', jsonb_build_object('ok', true));
end;
$$;

-- Reports leave out a branch where they are off for the person.
CREATE OR REPLACE FUNCTION private.report_params(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_mine uuid[] := private.my_locations_with('monitoring');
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

CREATE OR REPLACE FUNCTION public.central_dashboard(p_period text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_entity uuid := private.require_entity();
  v_mine uuid[] := private.my_locations_with('monitoring');
  v_days int := case p_period when 'today' then 1 when '7d' then 7 when '4w' then 28 end;
  v_locs jsonb := '[]';
  v_ws jsonb := '[]';
  l uuid;
  v_to date;
  v_from date;
  v_part jsonb;
begin
  if not private.has_permission('reports.view') then perform private.fail('forbidden', 'reports.view'); end if;
  if v_days is null then perform private.fail('invalid_range'); end if;
  if cardinality(v_mine) > 1 and not private.has_permission('reports.compare_locations') then
    perform private.fail('forbidden', 'reports.compare_locations');
  end if;

  foreach l in array v_mine[1:50] loop
    v_to := private.business_date(l);
    v_from := v_to - (v_days - 1);
    with f as materialized (
      select x.*, x.business_date >= v_from as cur
      from private.report_facts_range(v_entity, array[l], v_from - greatest(v_days, 7), v_to,
        array['visit', 'wait', 'service', 'served_visit', 'onward_any', 'lost', 'discipline', 'prompt', 'forecast']) x
    ),
    c as (select * from f where cur),
    -- The period before: the same weekday last week for today, else the same length just before.
    p as (select * from f where not cur and (v_days > 1 or business_date = v_to - 7) and business_date >= v_from - v_days * case when v_days = 1 then 7 else 1 end),
    fl as (select user_id, tag, count(*) n from c where fact = 'discipline' group by 1, 2),
    top as (
      select user_id, sum(n)::int n, (array_agg(tag order by n desc, tag))[1] kind from fl group by user_id order by sum(n) desc, user_id limit 1
    ),
    tv as (
      select d.last_heartbeat_at > now() - interval '90 seconds' as online from public.displays d
      where d.location_id = l and d.deleted_at is null and d.paired_at is not null
    )
    select jsonb_build_object(
      'location_id', l, 'from', v_from, 'to', v_to,
      'visits', (select count(*) from c where fact = 'visit'),
      'visits_prev', (select count(*) from p where fact = 'visit'),
      'served', (select count(*) from c where fact = 'served_visit'),
      'served_prev', (select count(*) from p where fact = 'served_visit'),
      'waits', (select count(*) from c where fact = 'wait'),
      'wait_median_min', (select private.r_min(percentile_cont(0.5) within group (order by seconds)) from c where fact = 'wait'),
      'wait_mean_min', (select private.r_min(avg(seconds)) from c where fact = 'wait'),
      'wait_p90_min', (select private.r_min(percentile_cont(0.9) within group (order by seconds)) from c where fact = 'wait'),
      'wait_median_prev_min', (select private.r_min(percentile_cont(0.5) within group (order by seconds)) from p where fact = 'wait'),
      'service_median_min', (select private.r_min(percentile_cont(0.5) within group (order by seconds)) from c where fact = 'service' and flag),
      'service_mean_min', (select private.r_min(avg(seconds)) from c where fact = 'service' and flag),
      'capture_pct', (select round(100.0 * count(*) filter (where fact = 'onward_any') / nullif(count(*) filter (where fact = 'served_visit'), 0), 1) from c),
      'capture_pct_prev', (select round(100.0 * count(*) filter (where fact = 'onward_any') / nullif(count(*) filter (where fact = 'served_visit'), 0), 1) from p),
      'walked_out', (select count(*) from c where fact = 'lost' and tag = 'walked_out'),
      'walked_out_prev', (select count(*) from p where fact = 'lost' and tag = 'walked_out'),
      'flags', (select coalesce(sum(n), 0) from fl),
      'flags_prev', (select count(*) from p where fact = 'discipline'),
      'flag_kinds', coalesce((select jsonb_object_agg(tag, n) from (select tag, sum(n)::int n from fl group by tag) k), '{}'),
      'top_flag', (select jsonb_build_object('user', private.user_name(top.user_id), 'n', top.n, 'kind', top.kind) from top),
      'prompts', (select count(*) from c where fact = 'prompt'),
      'overrun_prompts', (select count(*) from c where fact = 'prompt' and tag = 'overrun'),
      'forecast_error_pts', (select round(avg(abs(least((extra ->> 'predicted')::numeric, 300) - least((extra ->> 'actual')::numeric, 300))), 1)
                             from c where fact = 'forecast' and extra ->> 'actual' is not null),
      'waiting_now', (select count(*) from public.queue_entries q
                      where q.location_id = l and q.closed_at is null
                        and private.effective_state(q.state, q.last_called_at) in ('waiting', 'moved_back')),
      'tvs', (select count(*) from tv), 'tvs_online', (select count(*) from tv where online),
      'daily', coalesce((select jsonb_agg(jsonb_build_object('date', d.day, 'visits', d.visits, 'wait_median_min', d.med) order by d.day)
        from (select g.day::date as day,
                (select count(*) from c where fact = 'visit' and business_date = g.day::date) visits,
                (select private.r_min(percentile_cont(0.5) within group (order by seconds)) from c where fact = 'wait' and business_date = g.day::date) med
              from generate_series(v_from, v_to, interval '1 day') g(day)) d), '[]'),
      'workspaces', coalesce((select jsonb_agg(jsonb_build_object('counter_id', w.counter_id, 'name', cn.name, 'type', cn.type,
            'n', w.n, 'median_min', w.med, 'mean_min', w.mean) order by cn.name)
        from (select counter_id, count(*) n, private.r_min(percentile_cont(0.5) within group (order by seconds)) med, private.r_min(avg(seconds)) mean
              from c where fact = 'wait' and counter_id is not null group by counter_id) w
        join public.counters cn on cn.id = w.counter_id), '[]')
    ) into v_part;
    v_locs := v_locs || jsonb_build_array(v_part);
  end loop;

  return jsonb_build_object('period', p_period, 'days', v_days, 'now', now(), 'locations', v_locs);
end;
$$;

-- ---------------------------------------------------------------- 7. the tables themselves
-- Only functions read these; a person with a direct request gets nothing.
do $$
declare t text; p record;
begin
  foreach t in array array['events', 'persons', 'visits', 'visit_tags', 'queues', 'queue_counters', 'queue_entries', 'pipeline_orders', 'provider_messages', 'offline_replays',
      'qr_links', 'qr_scans', 'token_counters', 'token_reservations', 'shift_call_list', 'bracket_forecasts', 'display_outages', 'consents', 'outbox', 'data_requests'] loop
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t and cmd = 'SELECT' loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    execute format('create policy %I on public.%I for select to authenticated using (false)', t || '_no_direct_read', t);
  end loop;
end $$;

-- What belongs to a counter, waiting area, TV or multi-stage job stops where that one stops. The tables
-- in brackets are read under the caller's own policies, so they already hold only the caller's branches.
do $$
declare x text[];
begin
  foreach x slice 1 in array array[
    ['counter_halls', 'counter_id', 'counters'], ['user_counters', 'counter_id', 'counters'], ['user_halls', 'hall_id', 'halls'],
    ['display_counters', 'display_id', 'displays'], ['pipeline_versions', 'pipeline_id', 'pipelines'], ['pipeline_entry_counters', 'pipeline_id', 'pipelines'],
    ['pipeline_stages', 'pipeline_version_id', 'pipeline_versions']] loop
    execute format('drop policy %I on public.%I', x[1] || '_read', x[1]);
    execute format('create policy %I on public.%I for select to authenticated using (entity_id = (select private.current_entity_id()) and %I in (select r.id from public.%I r))',
      x[1] || '_read', x[1], x[2], x[3]);
  end loop;
end $$;

drop policy message_templates_read on public.message_templates;
create policy message_templates_read on public.message_templates for select to authenticated
  using (entity_id = (select private.current_entity_id()) and (location_id is null or location_id = any ((select private.my_location_ids())::uuid[])));

-- The people and providers of the caller's branches, with those who work in every branch or in none yet.
create function private.branch_people()
returns uuid[]
language sql
stable security definer
set search_path = ''
as $$
  select coalesce(array_agg(u.id), '{}') from public.users u left join public.roles r on r.id = u.role_id
  where u.entity_id = (select private.current_entity_id())
    and (r.tier = 1 or r.location_scope = 'all'
      or exists (select 1 from public.user_locations ul where ul.user_id = u.id and ul.location_id = any ((select private.my_location_ids())::uuid[]))
      or not exists (select 1 from public.user_locations ul where ul.user_id = u.id))
$$;
create function private.branch_providers()
returns uuid[]
language sql
stable security definer
set search_path = ''
as $$
  select coalesce(array_agg(p.id), '{}') from public.providers p
  where p.entity_id = (select private.current_entity_id())
    and (exists (select 1 from public.provider_locations pl where pl.provider_id = p.id and pl.location_id = any ((select private.my_location_ids())::uuid[]))
      or not exists (select 1 from public.provider_locations pl where pl.provider_id = p.id))
$$;
revoke execute on function private.branch_people() from public, anon;
revoke execute on function private.branch_providers() from public, anon;
-- Used by the policies below; each says something about the caller only.
grant execute on function private.has_all_locations() to authenticated;
grant execute on function private.branch_people() to authenticated;
grant execute on function private.branch_providers() to authenticated;

drop policy users_read on public.users;
create policy users_read on public.users for select to authenticated
  using (entity_id = (select private.current_entity_id()) and (id = (select auth.uid())
    or ((select private.has_permission('users.view')) and ((select private.has_all_locations()) or id = any ((select private.branch_people())::uuid[])))));
drop policy user_locations_read on public.user_locations;
create policy user_locations_read on public.user_locations for select to authenticated
  using (entity_id = (select private.current_entity_id()) and (user_id = (select auth.uid())
    or ((select private.has_permission('users.view')) and ((select private.has_all_locations()) or user_id = any ((select private.branch_people())::uuid[])))));
drop policy user_location_module_exclusions_read on public.user_location_module_exclusions;
create policy user_location_module_exclusions_read on public.user_location_module_exclusions for select to authenticated
  using (entity_id = (select private.current_entity_id()) and (user_id = (select auth.uid())
    or ((select private.has_permission('users.view')) and ((select private.has_all_locations()) or user_id = any ((select private.branch_people())::uuid[])))));
drop policy providers_read on public.providers;
create policy providers_read on public.providers for select to authenticated
  using (entity_id = (select private.current_entity_id()) and ((select private.has_all_locations()) or id = any ((select private.branch_providers())::uuid[])));
drop policy provider_locations_read on public.provider_locations;
create policy provider_locations_read on public.provider_locations for select to authenticated
  using (entity_id = (select private.current_entity_id()) and ((select private.has_all_locations()) or provider_id = any ((select private.branch_providers())::uuid[])));

-- Settings are read directly for the organisation, the caller's branches and the caller; the rest comes from functions.
drop policy settings_read on public.settings;
create policy settings_read on public.settings for select to authenticated
  using (entity_id = (select private.current_entity_id()) and (level = 'organisation'
    or (level = 'location' and ((select private.is_super_admin()) or scope_id = any ((select private.my_location_ids())::uuid[])))
    or (level = 'user' and scope_id = (select auth.uid()))));
drop policy voice_clips_read on public.voice_clips;
create policy voice_clips_read on public.voice_clips for select to authenticated
  using (entity_id = (select private.current_entity_id()) and (clip_key not like 'counter/%' or clip_key in (select 'counter/' || c.id from public.counters c)));
