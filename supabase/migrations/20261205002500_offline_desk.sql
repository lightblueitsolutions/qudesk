-- Offline check-in at the front desk (06 §5, 08 phase 10). Each front desk device holds
-- 5 reserved token numbers for today, taken from the same counter as online tokens so
-- they never collide. While offline the desk issues them; when back online each check-in
-- is replayed once, with its real arrival time, into the right queue at the right place.
-- Possible duplicates and replays past a hard cap are checked in anyway and listed for a
-- manager as "Checked in offline". Replays from an earlier business day are refused.

create table public.token_reservations (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  business_date date not null,
  series text not null default 'main',
  token_number int not null,
  device_key uuid not null,
  reserved_by uuid,
  visit_id uuid references public.visits (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (location_id, business_date, series, token_number)
);
create index token_reservations_entity_idx on public.token_reservations (entity_id, location_id, business_date, device_key);
create trigger token_reservations_updated_at before update on public.token_reservations for each row execute function private.set_updated_at();
alter table public.token_reservations enable row level security;
create policy token_reservations_read on public.token_reservations for select to authenticated
  using (entity_id = (select private.current_entity_id()) and location_id = any ((select private.my_location_ids())::uuid[]));
grant select on public.token_reservations to authenticated;

create table public.offline_replays (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  visit_id uuid not null references public.visits (id),
  occurred_at timestamptz not null,
  reasons text[] not null default '{}',
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (visit_id)
);
create index offline_replays_entity_idx on public.offline_replays (entity_id, location_id, reviewed_at, created_at);
create trigger offline_replays_updated_at before update on public.offline_replays for each row execute function private.set_updated_at();
alter table public.offline_replays enable row level security;
create policy offline_replays_read on public.offline_replays for select to authenticated
  using (entity_id = (select private.current_entity_id()) and location_id = any ((select private.my_location_ids())::uuid[]));
grant select on public.offline_replays to authenticated;

-- Tops the device up to 5 unused numbers for today and returns them with today's open
-- shifts (what the offline form needs). Called whenever the desk is online.
create or replace function public.reserve_tokens(p_location_id uuid, p_device_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('visits.walk_in');
  v_date date;
  v_have int;
  v_n int;
begin
  perform private.require_location(p_location_id);
  if p_device_key is null then perform private.fail('invalid_value'); end if;
  v_date := private.business_date(p_location_id);
  select count(*) into v_have from public.token_reservations
  where location_id = p_location_id and business_date = v_date and device_key = p_device_key and visit_id is null;
  for i in 1 .. greatest(0, 5 - v_have) loop
    v_n := private.issue_token(v_entity, p_location_id, v_date, 'main');
    insert into public.token_reservations (entity_id, location_id, business_date, token_number, device_key, reserved_by)
    values (v_entity, p_location_id, v_date, v_n, p_device_key, (select auth.uid()));
  end loop;
  return jsonb_build_object(
    'business_date', v_date,
    'numbers', coalesce((select jsonb_agg(r.token_number order by r.token_number) from public.token_reservations r
      where r.location_id = p_location_id and r.business_date = v_date and r.device_key = p_device_key and r.visit_id is null), '[]'::jsonb),
    'shifts', coalesce((select jsonb_agg(jsonb_build_object('shift_id', s.id, 'provider_id', s.provider_id, 'provider', pv.name,
        'counter', (select name from public.counters where id = s.counter_id), 'starts_at', s.starts_at, 'ends_at', s.ends_at) order by pv.name, s.starts_at)
      from public.shifts s join public.providers pv on pv.id = s.provider_id
      where s.location_id = p_location_id and s.business_date = v_date and s.status = 'active' and s.ends_at > now()), '[]'::jsonb),
    'organisation', (select name from public.entities where id = v_entity),
    'location', (select name from public.locations where id = p_location_id));
end;
$$;

-- One replayed offline check-in. p: device_key, token_number, business_date, occurred_at,
-- shift_id, name, phone, no_mobile, headcount, source_counter_id.
create or replace function public.offline_check_in(p_client_event_id uuid, p_location_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
  if v_counter is not null and not exists (select 1 from public.counters where id = v_counter and location_id = p_location_id and type = 'front_desk' and deleted_at is null) then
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

-- "Checked in offline" for a manager: today's replays and any not yet reviewed.
create or replace function public.offline_review_list(p_location_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity();
begin
  perform private.require_location(p_location_id);
  if not (private.has_permission('visits.walk_in') or private.has_permission('live.view')) then perform private.fail('forbidden', 'live.view'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'visit_id', o.visit_id, 'occurred_at', o.occurred_at, 'reasons', o.reasons,
      'token', case when v.token_series = 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
      'provider', (select name from public.providers where id = v.first_provider_id), 'reviewed', o.reviewed_at is not null) order by o.occurred_at desc)
    from public.offline_replays o join public.visits v on v.id = o.visit_id
    where o.location_id = p_location_id and (o.reviewed_at is null or o.created_at > now() - interval '1 day')
    limit 100), '[]'::jsonb);
end;
$$;

create or replace function public.offline_review_done(p_client_event_id uuid, p_replay_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('caps.override'); v_prior jsonb; v_loc uuid;
begin
  -- A manager's review: it takes both the live view and cap overrides (not the desk alone).
  if not private.has_permission('live.view') then perform private.fail('forbidden', 'live.view'); end if;
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'offline_review_done');
  if v_prior is not null then return v_prior; end if;
  select location_id into v_loc from public.offline_replays where id = p_replay_id and entity_id = v_entity;
  if v_loc is null then perform private.fail('not_found'); end if;
  perform private.require_location(v_loc);
  update public.offline_replays set reviewed_by = (select auth.uid()), reviewed_at = now() where id = p_replay_id and reviewed_at is null;
  perform private.audit(v_entity, 'visits.offline_reviewed', 'offline_replay', p_replay_id::text, '{}'::jsonb, v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'offline_review_done', jsonb_build_object('ok', true));
end;
$$;

revoke all on function public.reserve_tokens(uuid, uuid), public.offline_check_in(uuid, uuid, jsonb), public.offline_review_list(uuid),
  public.offline_review_done(uuid, uuid) from public, anon;
grant execute on function public.reserve_tokens(uuid, uuid), public.offline_check_in(uuid, uuid, jsonb), public.offline_review_list(uuid),
  public.offline_review_done(uuid, uuid) to authenticated;
