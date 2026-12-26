-- The front desk through a long outage (06 §5, D-0344 to D-0347). A device keeps enough numbers for the day, and the
-- next two days with shifts beside today. A check-in that comes late goes into the day it happened. A visitor who
-- booked is checked in on the booking. Where somebody has to look, the answer says so.

create index token_reservations_device_idx on public.token_reservations (location_id, business_date, device_key);

-- Numbers at the desk step over the ones a device holds.
create or replace function private.issue_token(p_entity uuid, p_location uuid, p_date date, p_series text)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_start int; v_n int;
begin
  select case when p_series = 'main' then token_start else 1 end into v_start from public.locations where id = p_location;
  loop
    insert into public.token_counters (entity_id, location_id, business_date, series, last_number)
    values (p_entity, p_location, p_date, p_series, v_start)
    on conflict (location_id, business_date, series) do update set last_number = public.token_counters.last_number + 1
    returning last_number into v_n;
    exit when p_series <> 'main' or not exists (select 1 from public.token_reservations r
      where r.location_id = p_location and r.business_date = p_date and r.series = 'main' and r.token_number = v_n);
  end loop;
  return v_n;
end;
$$;

-- Fills a device up for one day once it holds fewer than 20 numbers: as many as the busiest day of the last four
-- weeks, at least 20 and at most 200. They come from the top of the three-digit numbers, which the voice can say.
create or replace function private.keep_numbers(p_entity uuid, p_location uuid, p_date date, p_device uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_have int; v_want int; v_start int; v_last int; v_got int;
begin
  select count(*)::int into v_have from public.token_reservations
  where location_id = p_location and business_date = p_date and device_key = p_device and visit_id is null;
  if v_have >= 20 then return; end if;
  perform private.lock_branch(p_location);
  select count(*)::int into v_have from public.token_reservations
  where location_id = p_location and business_date = p_date and device_key = p_device and visit_id is null;
  select greatest(20, least(200, coalesce(max(d.n), 0))) into v_want from (
    select count(*)::int n from public.visits where entity_id = p_entity and location_id = p_location
      and business_date between private.business_date(p_location) - 28 and private.business_date(p_location) - 1 and status <> 'undone'
    group by business_date) d;
  select token_start into v_start from public.locations where id = p_location;
  select last_number into v_last from public.token_counters where location_id = p_location and business_date = p_date and series = 'main';
  insert into public.token_reservations (entity_id, location_id, business_date, token_number, device_key, reserved_by)
  select p_entity, p_location, p_date, g, p_device, (select auth.uid())
  from generate_series(case when v_start <= 999 then 999 else v_start + 998 end, coalesce(v_last, v_start - 1) + 1, -1) g
  where not exists (select 1 from public.token_reservations r where r.location_id = p_location and r.business_date = p_date and r.series = 'main' and r.token_number = g)
    and not exists (select 1 from public.visits v where v.location_id = p_location and v.business_date = p_date and v.token_series = 'main' and v.token_number = g)
  order by g desc limit greatest(0, v_want - v_have);
  get diagnostics v_got = row_count;
  -- No room left up there: the next numbers of the day, as at the desk.
  for i in 1 .. 20 - v_have - v_got loop
    insert into public.token_reservations (entity_id, location_id, business_date, token_number, device_key, reserved_by)
    values (p_entity, p_location, p_date, private.issue_token(p_entity, p_location, p_date, 'main'), p_device, (select auth.uid()));
  end loop;
end;
$$;

create or replace function public.reserve_tokens(p_location_id uuid, p_device_key uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_any_permission(array['visits.walk_in', 'visits.create']); v_today date; v_days date[]; d date; v_out jsonb := '[]'; v_bookings boolean;
begin
  perform private.require_location(p_location_id);
  if p_device_key is null then perform private.fail('invalid_value'); end if;
  v_today := private.business_date(p_location_id);
  v_bookings := private.allowed_at('visits.create', p_location_id);
  v_days := v_today || array(select distinct s.business_date from public.shifts s
    where s.entity_id = v_entity and s.location_id = p_location_id and s.status = 'active' and s.business_date > v_today and s.business_date <= v_today + 7
    order by 1 limit 2);
  foreach d in array v_days loop
    perform private.keep_numbers(v_entity, p_location_id, d, p_device_key);
    v_out := v_out || jsonb_build_object(
      'business_date', d, 'starts_at', private.day_start_at(p_location_id, d), 'ends_at', private.day_start_at(p_location_id, d + 1),
      'numbers', coalesce((select jsonb_agg(r.token_number order by r.token_number) from public.token_reservations r
        where r.location_id = p_location_id and r.business_date = d and r.device_key = p_device_key and r.visit_id is null), '[]'::jsonb),
      'shifts', coalesce((select jsonb_agg(jsonb_build_object('shift_id', s.id, 'provider_id', s.provider_id, 'provider', pv.name, 'prefix', pv.display_prefix,
          'counter', (select name from public.counters where id = s.counter_id), 'starts_at', s.starts_at, 'ends_at', s.ends_at) order by pv.name, s.starts_at)
        from public.shifts s join public.providers pv on pv.id = s.provider_id
        where s.location_id = p_location_id and s.business_date = d and s.status = 'active'
          and s.ends_at + make_interval(mins => coalesce(s.overrun_minutes, 15)) > now()), '[]'::jsonb),
      'bookings', case when v_bookings then coalesce((select jsonb_agg(x.j order by x.at) from (
          select b.bracket_start as at, jsonb_build_object('booking_id', b.id, 'reference', b.reference, 'name', p.name,
            'mobile', private.phone_for_viewer(c.phone_e164, p_location_id), 'shift_id', b.shift_id, 'at', b.bracket_start) j
          from public.bookings b join public.persons p on p.id = b.person_id left join public.contacts c on c.id = p.contact_id
          where b.location_id = p_location_id and b.business_date = d and b.status = 'booked' order by b.bracket_start limit 1000) x), '[]'::jsonb) else '[]'::jsonb end);
  end loop;
  return (v_out -> 0) - 'bookings' || jsonb_build_object('days', v_out, 'now', now(),
    'organisation', (select name from public.entities where id = v_entity), 'location', (select name from public.locations where id = p_location_id));
end;
$$;

create or replace function public.offline_check_in(p_client_event_id uuid, p_location_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_booking uuid := nullif(p ->> 'booking_id', '')::uuid;
  v_entity uuid := private.require_permission(case when nullif(p ->> 'booking_id', '') is null then 'visits.walk_in' else 'visits.create' end);
  v_prior jsonb; v_today date; v_date date;
  v_at timestamptz := nullif(p ->> 'occurred_at', '')::timestamptz;
  r public.token_reservations; s public.shifts; b public.bookings;
  v_person uuid; v_contact uuid; v_visit public.visits; v_entry uuid; v_no_show uuid;
  v_counter uuid := nullif(p ->> 'source_counter_id', '')::uuid;
  v_no_mobile boolean := coalesce((p ->> 'no_mobile')::boolean, false);
  v_headcount int := least(greatest(coalesce((p ->> 'headcount')::int, 1), 1), 50);
  v_reasons text[] := '{}'; v_walkins int; v_event text;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'offline_check_in');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select id from public.locations where id = p_location_id and entity_id = v_entity));
  perform private.require_location(p_location_id);
  v_today := private.business_date(p_location_id);
  begin v_date := nullif(p ->> 'business_date', '')::date; exception when others then null; end;
  if v_date is null then perform private.fail('invalid_date'); end if;
  if v_date > v_today then perform private.fail('offline_day_ahead'); end if;

  select * into r from public.token_reservations
  where location_id = p_location_id and business_date = v_date and series = 'main'
    and token_number = (p ->> 'token_number')::int and device_key = nullif(p ->> 'device_key', '')::uuid
  for update;
  if r.id is null then perform private.fail('reservation_unknown'); end if;
  if r.visit_id is not null then
    -- The same check-in again, after its answer was forgotten (48 hours).
    if exists (select 1 from public.events e where e.entity_id = v_entity and e.client_event_id = p_client_event_id and e.visit_id = r.visit_id) then
      return (select jsonb_build_object('visit_id', o.visit_id, 'token_number', r.token_number, 'review', to_jsonb(o.reasons), 'day_over', 'day_over' = any (o.reasons))
        from public.offline_replays o where o.visit_id = r.visit_id);
    end if;
    perform private.fail('reservation_used');
  end if;

  select * into s from public.shifts where id = nullif(p ->> 'shift_id', '')::uuid and location_id = p_location_id and business_date = v_date for update;
  if v_booking is not null then
    select * into b from public.bookings where id = v_booking and entity_id = v_entity and location_id = p_location_id for update;
    -- Moved to another time meanwhile: that one is meant.
    while b.outcome = 'moved' and b.moved_to_booking_id is not null loop
      select * into b from public.bookings where id = b.moved_to_booking_id for update;
    end loop;
    if b.id is null then perform private.fail('not_found'); end if;
    v_person := b.person_id;
    v_no_mobile := b.no_mobile;
    if b.location_id <> p_location_id or b.business_date <> v_date or not (b.status = 'booked' or b.outcome = 'no_show') then
      v_reasons := array_append(v_reasons, 'booking_closed');
      b := null;
    end if;
  end if;
  if s.id is null then perform private.fail('invalid_shift'); end if;
  if v_booking is null and v_no_mobile and not private.has_permission('bookings.no_mobile') then perform private.fail('forbidden', 'bookings.no_mobile'); end if;
  if v_counter is not null and not exists (select 1 from public.counters where id = v_counter and location_id = p_location_id and type = 'front_desk' and deleted_at is null and private.at_counter(id)) then
    v_counter := null;
  end if;
  -- The real arrival time, kept inside its business day and not in the future.
  v_at := least(now(), private.day_start_at(p_location_id, v_date + 1) - interval '1 second', greatest(coalesce(v_at, now()), private.day_start_at(p_location_id, v_date)));

  if v_person is null then v_person := private.resolve_person(v_entity, p); end if;
  select contact_id into v_contact from public.persons where id = v_person;
  if v_contact is not null and exists (
      select 1 from public.visits v join public.persons pp on pp.id = v.person_id
      where pp.contact_id = v_contact and v.location_id = p_location_id and v.status <> 'undone'
        and v.checked_in_at between v_at - interval '2 hours' and v_at + interval '2 hours') then
    v_reasons := array_append(v_reasons, 'possible_duplicate');
  end if;
  if b.id is null then
    select count(*)::int into v_walkins from public.visits v join public.queue_entries q on q.visit_id = v.id
    where q.shift_id = s.id and v.kind = 'walk_in' and v.status <> 'undone';
    if s.walkin_cap is not null and s.walkin_block = 'hard' and v_walkins >= s.walkin_cap then
      v_reasons := array_append(v_reasons, 'past_hard_cap');
    end if;
  end if;
  -- Nobody serves this shift any more: the desk moves the visitor. On a day that is over there is nothing to move.
  if v_date < v_today then v_reasons := array_append(v_reasons, 'day_over');
  elsif s.status <> 'active' then v_reasons := array_append(v_reasons, 'shift_cancelled');
  elsif not private.shift_open_now(s) then v_reasons := array_append(v_reasons, 'shift_over');
  end if;

  insert into public.visits (entity_id, location_id, business_date, person_id, booking_id, kind, token_series, token_number, headcount,
    hall_id, first_provider_id, source_counter_id, no_mobile, created_by, checked_in_at, last_activity_at)
  values (v_entity, p_location_id, v_date, v_person, b.id, case when b.id is null then 'walk_in' else 'booking' end, 'main', r.token_number, v_headcount,
    s.hall_id, s.provider_id, v_counter, v_no_mobile, (select auth.uid()), v_at, v_at)
  returning * into v_visit;
  insert into public.queue_entries (entity_id, location_id, queue_id, visit_id, shift_id, provider_id, sort_key, state, entered_at, origin_checkin_at)
  values (v_entity, p_location_id, s.queue_id, v_visit.id, s.id, s.provider_id, extract(epoch from v_at)::numeric, 'waiting', v_at, v_at)
  returning id into v_entry;
  update public.token_reservations set visit_id = v_visit.id where id = r.id;
  -- A manager looks at the ones with a question; one that only came late has none.
  insert into public.offline_replays (entity_id, location_id, visit_id, occurred_at, reasons, reviewed_at)
  values (v_entity, p_location_id, v_visit.id, v_at, v_reasons, case when v_reasons = array['day_over'] then now() end);
  if b.id is not null then
    if b.outcome = 'no_show' then
      select e.id into v_no_show from public.events e where e.booking_id = b.id and e.kind = 'booking.no_show'
        and not exists (select 1 from public.events x where x.reverses_event_id = e.id) order by e.seq desc limit 1;
      if v_no_show is not null then
        perform private.write_event(v_entity, p_location_id, 'event.corrected', private.sub_event_id(p_client_event_id, 'came'),
          jsonb_build_object('reversed_kind', 'booking.no_show'), b.id, v_visit.id, v_counter, null, null, null, v_no_show);
      end if;
    end if;
    update public.bookings set status = 'closed', outcome = case when s.provider_id = b.provider_id then 'checked_in' else 'switched_provider' end where id = b.id;
  end if;
  v_event := case when b.id is null then 'visit.walk_in' else 'visit.checked_in' end;
  perform private.write_event(v_entity, p_location_id, v_event, p_client_event_id,
    jsonb_build_object('token_series', 'main', 'token_number', r.token_number, 'shift_id', s.id, 'queue_id', s.queue_id, 'provider_id', s.provider_id,
      'hall_id', s.hall_id, 'headcount', v_headcount, 'business_date', v_date, 'sort_key', extract(epoch from v_at)::numeric, 'offline', true,
      'review', v_reasons, 'group', p_client_event_id, 'before', null, 'after', private.qe_snap(v_entry)),
    b.id, v_visit.id, v_counter, null, v_entry, null, null, v_at, p ->> 'device_key');
  if v_booking is null and v_no_mobile then
    perform private.write_event(v_entity, p_location_id, 'no_mobile.used', private.sub_event_id(p_client_event_id, 'no_mobile'), '{}', null, v_visit.id, v_counter);
  end if;
  if v_booking is null then perform private.note_consent(v_entity, v_person, p_location_id, p, v_at); end if;
  -- The day is over: closed as the nightly close would have done.
  if v_date < v_today then
    perform private.close_visit(v_entity, private.sub_event_id(p_client_event_id, 'day_end'), v_visit, v_at, 'day_end');
  end if;
  perform private.broadcast_location(p_location_id, v_event, jsonb_build_object('visit_id', v_visit.id), s.queue_id);
  perform private.audit(v_entity, 'visits.offline_check_in', 'visit', v_visit.id::text,
    jsonb_strip_nulls(jsonb_build_object('token_number', r.token_number, 'review', v_reasons, 'booking_id', b.id)), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'offline_check_in',
    jsonb_build_object('visit_id', v_visit.id, 'token_number', r.token_number, 'review', to_jsonb(v_reasons), 'day_over', v_date < v_today));
end;
$$;

-- "Here is your token" is of no use to somebody who took it from the printer an hour ago.
create or replace function private.outbox_on_visit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_contact uuid;
begin
  if new.person_id is null or new.no_mobile or new.checked_in_at < now() - interval '15 minutes' then return null; end if;
  select contact_id into v_contact from public.persons where id = new.person_id;
  if v_contact is not null then
    perform private.enqueue_message(new.entity_id, new.location_id, 'token_issued', v_contact, null, new.id, null, null);
  end if;
  return null;
end;
$$;

revoke all on function private.keep_numbers(uuid, uuid, date, uuid), private.issue_token(uuid, uuid, date, text), private.outbox_on_visit() from public, anon, authenticated;
