-- Booking by shift everywhere, the public link included (D-0380), and fair limits on the public link (D-0381).
-- Nobody chooses a 30-minute time any more. A booking still holds one inside, so that every report, forecast and older
-- website keeps working: when the caller sends none, the database chooses it.

-- Same-day bookings close this many minutes before the shift ends (05 #34).
create or replace function private.same_day_buffer(p_entity uuid, p_location uuid)
 returns integer language sql stable security definer set search_path to '' as $$
  select coalesce((private.setting_value(p_entity, 'booking.same_day_buffer_minutes', p_location) #>> '{}')::int, 30)
$$;

create or replace function private.shift_too_late(s public.shifts)
 returns boolean language sql stable security definer set search_path to '' as $$
  select s.business_date < private.business_date(s.location_id)
    or (s.business_date = private.business_date(s.location_id)
        and s.ends_at <= now() + make_interval(mins => private.same_day_buffer(s.entity_id, s.location_id)))
$$;
revoke all on function private.same_day_buffer(uuid, uuid), private.shift_too_late(public.shifts) from public, anon, authenticated;

-- One visitor at a time per mobile number on the public link, at whichever branch the link points to.
create or replace function private.lock_link_mobile(p_entity uuid, p_phone text)
 returns void language sql security definer set search_path to '' as $$
  select pg_advisory_xact_lock(hashtextextended('qd_link_mobile:' || p_entity::text || ':' || p_phone, 0));
$$;
revoke all on function private.lock_link_mobile(uuid, text) from public, anon, authenticated;

create or replace function private.insert_booking(p_entity uuid, p_client_event_id uuid, p_person uuid, p_shift uuid, p jsonb, p_source text, p_link uuid DEFAULT NULL::uuid, p_moved_from uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_chosen_here boolean := false;
begin
  select * into s from public.shifts where id = p_shift and entity_id = p_entity and status = 'active' for update;
  if s.id is null then perform private.fail('invalid_shift'); end if;
  if p_source = 'counter' or p_moved_from is not null then perform private.require_location(s.location_id); end if;
  v_today := private.business_date(s.location_id);
  begin v_bracket := nullif(p ->> 'bracket_start', '')::timestamptz; exception when others then perform private.fail('invalid_bracket'); end;
  -- Booked by shift (D-0380): the half hour is chosen here, the first one that a same-day booking can still reach.
  if v_bracket is null then
    if s.business_date < v_today then perform private.fail('date_in_past'); end if;
    v_buffer := private.same_day_buffer(p_entity, s.location_id);
    if private.shift_too_late(s) then perform private.fail('same_day_too_soon', v_buffer::text); end if;
    v_bracket := s.starts_at;
    if s.business_date = v_today then
      v_bracket := s.starts_at + interval '30 minutes' * greatest(0, floor(extract(epoch from now() + make_interval(mins => v_buffer) - s.starts_at) / 1800));
    end if;
    v_chosen_here := true;
  end if;
  if v_bracket < s.starts_at or v_bracket >= s.ends_at then perform private.fail('invalid_bracket'); end if;
  v_offset_min := extract(epoch from v_bracket - s.starts_at) / 60;
  if v_offset_min <> floor(v_offset_min) or v_offset_min::int % 30 <> 0 then perform private.fail('invalid_bracket'); end if;

  if s.business_date < v_today then perform private.fail('date_in_past'); end if;
  if s.business_date = v_today and not v_chosen_here then
    v_buffer := private.same_day_buffer(p_entity, s.location_id);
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

  -- Caps (03 §2): the pre-book cap decides; online bookings also meet the online cap. When staff move one, it is theirs to decide.
  v_booked := private.shift_booked_count(s.id);
  if s.prebook_cap is not null and v_booked >= s.prebook_cap then
    if s.prebook_block = 'hard' then perform private.fail('cap_reached'); end if;
    if p_source = 'link' and p_moved_from is null then perform private.fail('cap_reached'); end if;
    if v_reason is null or char_length(v_reason) < 3 then perform private.fail('cap_reason_required'); end if;
    if not private.has_permission('caps.override') then perform private.fail('forbidden', 'caps.override'); end if;
    v_cap_override := true;
  end if;
  if p_source = 'link' and p_moved_from is null and s.online_cap is not null and private.shift_booked_count(s.id, 'link') >= s.online_cap then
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
$function$;

-- Whether everything this person works at in the branch is an extra stop with this switched off: then it is off for
-- them, also when the request names no counter. Whoever sets counters up is not held by it.
create or replace function private.only_at_stops_without(p_location uuid, p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select not (private.is_super_admin() or private.has_permission('counters.manage')) and coalesce((
    select bool_and(c.type = 'touchpoint' and coalesce(private.setting_value(c.entity_id, p_key, c.location_id, 'counter', c.id),
      to_jsonb(p_key = 'touchpoint.can_book')) is distinct from 'true'::jsonb)
    from public.user_counters uc join public.counters c on c.id = uc.counter_id
    where uc.user_id = (select auth.uid()) and c.location_id = p_location and c.deleted_at is null), false)
$$;
revoke execute on function private.only_at_stops_without(uuid, text) from public, anon;

create or replace function public.book(p_client_event_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := private.require_permission('bookings.create');
  v_prior jsonb;
  v_person uuid;
  v_id uuid;
  v_loc uuid;
  v_no_mobile boolean := coalesce((p ->> 'no_mobile')::boolean, false);
  v_result jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'book');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.shifts where id = nullif(p ->> 'shift_id', '')::uuid and entity_id = v_entity));
  if v_no_mobile and not private.has_permission('bookings.no_mobile') then perform private.fail('forbidden', 'bookings.no_mobile'); end if;
  v_person := private.resolve_person(v_entity, p);
  v_id := private.insert_booking(v_entity, p_client_event_id, v_person, nullif(p ->> 'shift_id', '')::uuid, p, 'counter');
  select location_id into v_loc from public.bookings where id = v_id;
  if private.only_at_stops_without(v_loc, 'touchpoint.can_book') then perform private.fail('counter_cannot_book'); end if;
  perform private.note_consent(v_entity, v_person, v_loc, p);
  if jsonb_typeof(p -> 'quieter') = 'object' then
    perform private.write_event(v_entity, v_loc, 'prompt.shown', private.sub_event_id(p_client_event_id, 'quieter_shown'),
      jsonb_build_object('prompt', 'quieter_bracket', 'offered', p -> 'quieter' -> 'offered'), v_id);
    perform private.write_event(v_entity, v_loc, 'prompt.answered', private.sub_event_id(p_client_event_id, 'quieter_answered'),
      jsonb_build_object('prompt', 'quieter_bracket', 'taken', coalesce((p -> 'quieter' ->> 'taken')::boolean, false)), v_id);
  end if;
  perform private.audit(v_entity, 'bookings.created', 'booking', v_id::text, jsonb_build_object('no_mobile', v_no_mobile), v_loc);
  select jsonb_build_object('booking_id', b.id, 'reference', b.reference, 'person_id', b.person_id, 'business_date', b.business_date,
    'bracket_start', b.bracket_start, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'no_mobile', b.no_mobile, 'provider_name', pv.name, 'location_name', l.name, 'organisation_name', e.name,
    'template', private.setting_value(v_entity, 'messages.booking_reference_template', b.location_id))
  into v_result
  from public.bookings b join public.providers pv on pv.id = b.provider_id join public.locations l on l.id = b.location_id
  join public.entities e on e.id = b.entity_id join public.shifts s on s.id = b.shift_id
  where b.id = v_id;
  return private.receipt_put(v_entity, p_client_event_id, 'book', v_result);
end;
$function$;

create or replace function public.booking_day(p_location_id uuid, p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_any_permission(array['bookings.create', 'bookings.view']);
begin
  perform private.require_location(p_location_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'shift_id', s.id, 'provider_id', s.provider_id, 'provider_name', pv.name, 'counter_id', s.counter_id,
      'starts_at', s.starts_at, 'ends_at', s.ends_at, 'prebook_cap', s.prebook_cap, 'prebook_block', s.prebook_block,
      'walkin_cap', s.walkin_cap, 'online_cap', s.online_cap, 'booked', private.shift_booked_count(s.id), 'too_late', private.shift_too_late(s)) order by pv.name, s.starts_at)
    from public.shifts s join public.providers pv on pv.id = s.provider_id
    where s.location_id = p_location_id and s.business_date = p_date and s.status = 'active' and s.entity_id = v_entity), '[]'::jsonb);
end;
$function$;

create or replace function public.bookings_for_day(p_location_id uuid, p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('bookings.view'); v_names boolean; v_full boolean;
begin
  perform private.require_location(p_location_id);
  v_names := private.allowed_at('contacts.view', p_location_id);
  v_full := private.allowed_at('contacts.phone_full', p_location_id);
  return jsonb_build_object(
    'bookings', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.id, 'reference', b.reference, 'shift_id', b.shift_id, 'provider_id', b.provider_id,
        'provider_name', pv.name, 'bracket_start', b.bracket_start, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'person_name', case when v_names then pr.name end,
        'phone', case when v_full then c.phone_e164 else private.mask_phone(c.phone_e164) end, 'no_mobile', b.no_mobile, 'source_kind', b.source_kind,
        'booked_by', u.full_name, 'created_at', b.created_at, 'status', b.status, 'outcome', b.outcome) order by s.starts_at, pv.name, b.created_at)
      from public.bookings b
      join public.persons pr on pr.id = b.person_id
      left join public.contacts c on c.id = pr.contact_id
      join public.providers pv on pv.id = b.provider_id
      join public.shifts s on s.id = b.shift_id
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
$function$;

create or replace function public.front_desk_view(p_location_id uuid, p_counter_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
        'bracket_start', b.bracket_start, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'source_kind', b.source_kind, 'no_mobile', b.no_mobile,
        'provider_on_shift', private.shift_open_now(s)) order by s.starts_at, pv.name, b.reference)
      from public.bookings b join public.persons pr on pr.id = b.person_id left join public.contacts c on c.id = pr.contact_id
      join public.providers pv on pv.id = b.provider_id join public.shifts s on s.id = b.shift_id
      where b.entity_id = v_entity and b.location_id = p_location_id and b.business_date = v_date and b.status = 'booked'), '[]'::jsonb),
    'visits', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'token_series', v.token_series, 'token_number', v.token_number,
        'token', case v.token_series when 'main' then coalesce(pv.display_prefix || '-', '') || v.token_number else v.token_series || '-' || v.token_number end,
        'person_name', case when v_names then pr.name end, 'provider_name', pv.name, 'kind', v.kind, 'status', v.status, 'outcome', v.outcome,
        'checked_in_at', v.checked_in_at, 'checked_out_at', v.checked_out_at, 'state', q.state, 'last_called_at', q.last_called_at,
        'ahead', case when q.state in ('waiting', 'moved_back') then private.waiting_ahead(q.queue_id, q.sort_key, q.shift_id) end,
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
        'waiting', private.waiting_ahead(s.queue_id, null, s.id), 'median_minutes', tt.minutes, 'typical_source', tt.source,
        'prebook_cap', s.prebook_cap, 'prebook_block', s.prebook_block, 'booked', private.shift_booked_count(s.id),
        'walkin_cap', s.walkin_cap, 'walkin_block', s.walkin_block,
        'walkins', (select count(*) from public.visits v join public.queue_entries q on q.visit_id = v.id where q.shift_id = s.id and v.kind = 'walk_in' and v.status <> 'undone'),
        'online_cap', s.online_cap, 'online', private.shift_booked_count(s.id, 'link')) order by s.starts_at, pv.name)
      from public.shifts s join public.providers pv on pv.id = s.provider_id join public.counters c on c.id = s.counter_id
      cross join lateral private.typical_time(s.provider_id, s.location_id) tt
      where s.entity_id = v_entity and s.location_id = p_location_id and s.business_date = v_date and s.status = 'active'), '[]'::jsonb),
    'halls', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name, 'seats', h.seats,
        'occupied', private.hall_occupied(h.id)))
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
$function$;

create or replace function public.front_desk_lists(p_location_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('visits.view'); v_date date; v_names boolean;
begin
  if not private.desk_work() then perform private.fail('forbidden'); end if;
  perform private.require_location(p_location_id);
  v_names := private.allowed_at('contacts.view', p_location_id);
  v_date := private.business_date(p_location_id);
  return (with cs as materialized (select * from private.counted_services(p_location_id, v_date))
  select jsonb_build_object(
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
        'provider_name', pv.name, 'bracket_start', b.bracket_start, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'status', b.status, 'outcome', b.outcome)
          order by s.starts_at, pv.name, b.reference)
      from public.bookings b left join public.persons pr on pr.id = b.person_id
      left join public.shifts s on s.id = b.shift_id left join public.providers pv on pv.id = s.provider_id
      where b.location_id = p_location_id and b.business_date = v_date), '[]'::jsonb),
    'tags', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'colour', t.colour) order by t.name)
      from public.tags t where t.entity_id = v_entity and t.deleted_at is null), '[]'::jsonb),
    'live', jsonb_build_object(
      'mean_minutes', (select avg(cs.seconds / 60) from cs),
      'median_minutes', (select percentile_cont(0.5) within group (order by cs.seconds / 60) from cs),
      'providers', coalesce((select jsonb_agg(jsonb_build_object('provider_name', pv.name, 'median_minutes', m.med) order by pv.name)
        from (select cs.provider_id pid, percentile_cont(0.5) within group (order by cs.seconds / 60) med from cs group by 1) m
        join public.providers pv on pv.id = m.pid), '[]'::jsonb))));
end;
$function$;

create or replace function public.call_list(p_location_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('bookings.view'); v_names boolean; v_full boolean;
begin
  perform private.require_location(p_location_id);
  v_names := private.allowed_at('contacts.view', p_location_id);
  v_full := private.allowed_at('contacts.phone_full', p_location_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', cl.id, 'booking_id', b.id, 'reference', b.reference, 'business_date', b.business_date,
      'bracket_start', b.bracket_start, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'provider_name', pv.name, 'person_name', case when v_names then pr.name end,
      'phone', case when v_full then c.phone_e164 else private.mask_phone(c.phone_e164) end, 'wa_phone', case when v_full and c.phone_e164 is not null then regexp_replace(c.phone_e164, '[^0-9]', '', 'g') end,
      'reached_at', cl.reached_at) order by cl.reached_at nulls first, b.business_date, s.starts_at, b.reference)
    from public.shift_call_list cl
    join public.bookings b on b.id = cl.booking_id
    join public.shifts s on s.id = b.shift_id
    join public.persons pr on pr.id = b.person_id
    left join public.contacts c on c.id = pr.contact_id
    join public.providers pv on pv.id = b.provider_id
    where cl.location_id = p_location_id and cl.entity_id = v_entity and b.business_date >= private.business_date(p_location_id) - 1), '[]'::jsonb);
end;
$function$;

create or replace function public.search_bookings(p_location_id uuid, p_q text, p_from date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('bookings.view'); v_q text := btrim(coalesce(p_q, '')); v_phone text;
begin
  perform private.require_location(p_location_id);
  if char_length(v_q) < 2 then return '[]'::jsonb; end if;
  v_phone := case when v_q ~ '^\+?[0-9 ]{7,16}$' then '+' || regexp_replace(v_q, '[^0-9]', '', 'g') end;
  return coalesce((
    select jsonb_agg(row order by upper(row ->> 'reference') = upper(v_q) desc, (row ->> 'business_date'), (row ->> 'starts_at'), (row ->> 'reference'))
    from (
      select jsonb_build_object('id', b.id, 'reference', b.reference, 'business_date', b.business_date, 'bracket_start', b.bracket_start, 'starts_at', s.starts_at, 'ends_at', s.ends_at,
        'provider_name', pv.name, 'person_name', case when private.allowed_at('contacts.view', p_location_id) then pr.name end, 'phone', private.phone_for_viewer(c.phone_e164, p_location_id), 'no_mobile', b.no_mobile,
        'status', b.status, 'outcome', b.outcome, 'shift_id', b.shift_id) as row
      from public.bookings b
      join public.persons pr on pr.id = b.person_id
      left join public.contacts c on c.id = pr.contact_id
      join public.providers pv on pv.id = b.provider_id
      join public.shifts s on s.id = b.shift_id
      where b.entity_id = v_entity and b.location_id = p_location_id
        and b.business_date >= coalesce(p_from, private.business_date(p_location_id))
        and (upper(b.reference) = upper(v_q)
             or (v_phone is not null and (c.phone_e164 = v_phone or c.phone_e164 like '%' || right(v_phone, 10)))
             or (private.allowed_at('contacts.view', p_location_id) and lower(pr.name) like '%' || lower(v_q) || '%'))
      order by upper(b.reference) = upper(v_q) desc, b.business_date, s.starts_at, b.reference
      limit 51) x), '[]'::jsonb);
end;
$function$;

create or replace function public.outbox_take(p_secret text, p_limit integer DEFAULT 25)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.outbox; v_out jsonb := '[]'::jsonb; v_phone text; v_vals jsonb; v_tpl jsonb;
begin
  perform private.check_server_secret(p_secret);
  update public.outbox set status = 'dropped', error = 'expired' where status = 'pending' and created_at < now() - interval '24 hours';
  for o in
    select * from public.outbox where status = 'pending' and send_after <= now() order by send_after limit least(greatest(p_limit, 1), 100)
    for update skip locked
  loop
    if not private.channel_active(o.entity_id, o.channel) then
      update public.outbox set status = 'dropped', error = 'no_connection' where id = o.id; continue;
    end if;
    if o.contact_id is not null and o.kind <> 'link_code' and not private.has_consent(o.entity_id, o.contact_id) then
      update public.outbox set status = 'dropped', error = 'no_consent' where id = o.id; continue;
    end if;
    v_phone := coalesce((select phone_e164 from public.contacts where id = o.contact_id), (select phone from public.users where id = o.user_id), o.payload ->> 'phone');
    if v_phone is null then update public.outbox set status = 'dropped', error = 'no_mobile' where id = o.id; continue; end if;
    v_vals := jsonb_build_object(
      'organisation', (select name from public.entities where id = o.entity_id),
      'location', (select name from public.locations where id = o.location_id),
      'time_zone', private.location_tz(o.location_id),
      'position', o.payload ->> 'position', 'code', o.payload ->> 'code');
    if o.booking_id is not null then
      v_vals := v_vals || (select jsonb_build_object('name', pr.name, 'reference', b.reference, 'provider', pv.name,
          'date', b.business_date, 'bracket', s.starts_at, 'bracket_end', s.ends_at)
        from public.bookings b join public.persons pr on pr.id = b.person_id join public.providers pv on pv.id = b.provider_id
        join public.shifts s on s.id = b.shift_id where b.id = o.booking_id);
    end if;
    if o.visit_id is not null then
      v_vals := v_vals || (select jsonb_build_object('name', pr.name,
          'token', case v.token_series when 'main' then coalesce(pv.display_prefix || '-', '') || v.token_number else v.token_series || '-' || v.token_number end,
          'provider', pv.name)
        from public.visits v left join public.persons pr on pr.id = v.person_id left join public.providers pv on pv.id = v.first_provider_id where v.id = o.visit_id);
    end if;
    if o.order_id is not null then
      v_vals := v_vals || (select jsonb_build_object('name', pr.name,
          'token', case v.token_series when 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
          'counter', (select name from public.counters where id = (o.payload ->> 'counter_id')::uuid))
        from public.pipeline_orders po join public.visits v on v.id = po.visit_id left join public.persons pr on pr.id = v.person_id where po.id = o.order_id);
    end if;
    if o.kind = 'tv_offline' then
      v_vals := v_vals || jsonb_build_object('display', (select name from public.displays where id = (o.payload ->> 'display_id')::uuid));
    end if;
    v_tpl := private.template_for(o.entity_id, o.location_id, o.kind, o.language);
    update public.outbox set status = 'sending', attempts = attempts + 1 where id = o.id;
    v_out := v_out || jsonb_build_object('id', o.id, 'entity_id', o.entity_id, 'kind', o.kind, 'channel', o.channel, 'language', o.language,
      'to', v_phone, 'values', v_vals, 'body', v_tpl -> 'body', 'provider_template_id', v_tpl -> 'provider_template_id',
      'labels', jsonb_build_object(
        'organisation', (select jsonb_object_agg(lb.key, jsonb_build_object('singular', lb.singular, 'plural', lb.plural)) from public.labels lb
                         where lb.entity_id = o.entity_id and lb.location_id is null and lb.language = 'en'),
        'location', (select jsonb_object_agg(lb.key, jsonb_build_object('singular', lb.singular, 'plural', lb.plural)) from public.labels lb
                     where lb.entity_id = o.entity_id and lb.location_id = o.location_id and lb.language = 'en')));
  end loop;
  return v_out;
end;
$function$;

-- The public link. A mobile network gives one internet address to very many phones, so the limits follow the mobile
-- number first (D-0381). The counts per address stay as a high ceiling against a flood.

create or replace function public.link_meta(p_secret text, p_slug text, p_code text, p_ip text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare bl public.booking_links; v_today date;
begin
  perform private.check_server_secret(p_secret);
  if not private.rate_hit('link_page:' || coalesce(p_ip, '?'), 600, interval '1 minute') then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  if private.wrong_code_blocked('link', p_ip) then return jsonb_build_object('ok', false, 'reason', 'rate_limited'); end if;
  bl := private.open_link_checked(p_slug, p_code, p_ip);
  if bl.id is null then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;
  v_today := private.business_date(bl.location_id);
  return (
    select jsonb_build_object('ok', true,
      'organisation_name', e.name, 'location_name', l.name,
      'phone', l.phone, 'logo_path', coalesce(l.logo_path, e.logo_path),
      'time_zone', private.location_tz(l.id),
      'time_format', coalesce(l.time_format, e.default_time_format),
      'provider', case when bl.provider_id is not null then (select jsonb_build_object('id', pv.id, 'name', pv.name) from public.providers pv where pv.id = bl.provider_id) end,
      'require_code', private.link_requires_code(bl.entity_id),
      'country_code', private.setting_value(bl.entity_id, 'regional.country_code', bl.location_id),
      'today', v_today,
      'dates', coalesce((select jsonb_agg(distinct s.business_date order by s.business_date) from public.shifts s
        where s.location_id = bl.location_id and s.status = 'active' and s.business_date between v_today and v_today + 30
          and (bl.provider_id is null or s.provider_id = bl.provider_id)
          and coalesce(s.online_cap, 1) > 0 and not private.shift_too_late(s)), '[]'::jsonb),
      'labels', private.public_labels(bl.entity_id, bl.location_id))
    from public.entities e join public.locations l on l.id = bl.location_id where e.id = bl.entity_id);
end;
$function$;

create or replace function public.link_day(p_secret text, p_slug text, p_code text, p_date date, p_ip text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare bl public.booking_links;
begin
  perform private.check_server_secret(p_secret);
  if not private.rate_hit('link_read:' || coalesce(p_ip, '?'), 1200, interval '1 minute') then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  bl := private.open_link_checked(p_slug, p_code, p_ip);
  if bl.id is null then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;
  if p_date is null or p_date < private.business_date(bl.location_id) then return jsonb_build_object('ok', true, 'shifts', '[]'::jsonb); end if;
  return jsonb_build_object('ok', true,
    'buffer_minutes', private.same_day_buffer(bl.entity_id, bl.location_id),
    'shifts', coalesce((select jsonb_agg(jsonb_build_object(
        'shift_id', s.id, 'provider_id', s.provider_id, 'provider_name', pv.name, 'starts_at', s.starts_at, 'ends_at', s.ends_at,
        'places_left', private.link_places_left(s), 'too_late', private.shift_too_late(s), 'inputs', private.bracket_inputs(s.id)) order by pv.name, s.starts_at)
      from public.shifts s join public.providers pv on pv.id = s.provider_id
      where s.location_id = bl.location_id and s.business_date = p_date and s.status = 'active'
        and (bl.provider_id is null or s.provider_id = bl.provider_id)), '[]'::jsonb));
end;
$function$;

create or replace function public.link_request_code(p_secret text, p_slug text, p_code text, p_phone text, p_ip text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare bl public.booking_links; v_phone text; v_code text; v_id uuid; v_out uuid;
begin
  perform private.check_server_secret(p_secret);
  bl := private.open_link_checked(p_slug, p_code, p_ip);
  if bl.id is null then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;
  if not private.link_requires_code(bl.entity_id) then return jsonb_build_object('ok', false, 'reason', 'not_required'); end if;
  begin v_phone := private.clean_phone(p_phone); exception when others then v_phone := null; end;
  if v_phone is null then return jsonb_build_object('ok', false, 'reason', 'invalid_phone'); end if;
  if not private.rate_hit('link_code_ip:' || coalesce(p_ip, '?'), 300, interval '15 minutes')
     or not private.rate_hit('link_code:' || bl.entity_id || ':' || v_phone, 3, interval '15 minutes') then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  -- Each code is a message that costs the company money: at most 400 per branch in any 24 hours for all of them
  -- together, and 8 for one mobile number. One address gets 250 of them a day, so that it cannot use up the rest.
  if not private.rate_hit('link_codes_day:' || bl.entity_id || ':' || coalesce(p_ip, '?'), 250, interval '24 hours') then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('qd_link_codes:' || bl.entity_id::text, 0));
  if (select count(*) from private.link_codes where entity_id = bl.entity_id and phone = v_phone and created_at > now() - interval '24 hours') >= 8 then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  if (select count(*) from private.link_codes where entity_id = bl.entity_id and created_at > now() - interval '24 hours')
     >= 400 * (select count(*) from public.locations where entity_id = bl.entity_id and deleted_at is null) then
    return jsonb_build_object('ok', false, 'reason', 'daily_limit');
  end if;
  v_code := private.random_digits(6);
  -- Older unused codes for the number stop working.
  update private.link_codes set expires_at = least(expires_at, now())
    where entity_id = bl.entity_id and phone = v_phone and verified_at is null and expires_at > now();
  insert into private.link_codes (entity_id, link_id, phone, code_hash, expires_at)
  values (bl.entity_id, bl.id, v_phone, '', now() + interval '10 minutes') returning id into v_id;
  update private.link_codes set code_hash = encode(extensions.digest(v_id::text || ':' || v_code, 'sha256'), 'hex') where id = v_id;
  v_out := private.enqueue_message(bl.entity_id, bl.location_id, 'link_code', null, null, null, null, null,
    jsonb_build_object('phone', v_phone, 'code', v_code));
  if v_out is null then return jsonb_build_object('ok', false, 'reason', 'unavailable'); end if;
  return jsonb_build_object('ok', true, 'outbox_id', v_out);
end;
$function$;

create or replace function public.link_verify_code(p_secret text, p_slug text, p_code text, p_phone text, p_otp text, p_ip text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare bl public.booking_links; v_phone text; c private.link_codes; v_token text;
begin
  perform private.check_server_secret(p_secret);
  bl := private.open_link_checked(p_slug, p_code, p_ip);
  if bl.id is null then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;
  if not private.rate_hit('link_verify_ip:' || coalesce(p_ip, '?'), 900, interval '15 minutes') then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  begin v_phone := private.clean_phone(p_phone); exception when others then v_phone := null; end;
  select * into c from private.link_codes
    where entity_id = bl.entity_id and phone = v_phone and verified_at is null and expires_at > now()
    order by created_at desc limit 1 for update;
  if c.id is null then return jsonb_build_object('ok', false, 'reason', 'expired'); end if;
  if c.wrong_tries >= 3 then return jsonb_build_object('ok', false, 'reason', 'too_many'); end if;
  if coalesce(p_otp, '') !~ '^[0-9]{6}$' or encode(extensions.digest(c.id::text || ':' || p_otp, 'sha256'), 'hex') <> c.code_hash then
    update private.link_codes set wrong_tries = wrong_tries + 1 where id = c.id;
    return jsonb_build_object('ok', false, 'reason', case when c.wrong_tries + 1 >= 3 then 'too_many' else 'wrong' end);
  end if;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  update private.link_codes set verified_at = now(), token_hash = encode(extensions.digest(v_token, 'sha256'), 'hex') where id = c.id;
  return jsonb_build_object('ok', true, 'token', v_token,
    'persons', coalesce((select jsonb_agg(jsonb_build_object('id', pr.id, 'name', pr.name) order by pr.created_at)
      from public.persons pr join public.contacts ct on ct.id = pr.contact_id
      where ct.entity_id = bl.entity_id and ct.phone_e164 = v_phone and ct.identity_removed_at is null
        and pr.identity_removed_at is null and pr.name is not null), '[]'::jsonb));
end;
$function$;

create or replace function public.link_confirm(p_secret text, p_slug text, p_code text, p jsonb, p_ip text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bl public.booking_links;
  v_cid uuid;
  v_prior jsonb;
  v_phone text;
  v_name text := nullif(btrim(coalesce(p ->> 'name', '')), '');
  v_person uuid := nullif(p ->> 'person_id', '')::uuid;
  v_shift public.shifts;
  v_contact uuid;
  v_verified uuid;
  v_today date;
  v_id uuid;
  v_result jsonb;
begin
  perform private.check_server_secret(p_secret);
  bl := private.open_link_checked(p_slug, p_code, p_ip);
  if bl.id is null then -- an answer, not an error, so that a wrong link code stays counted (D-0196)
    perform set_config('response.status', '400', true);
    return jsonb_build_object('refused', 'link_closed', 'message', 'QD:link_closed');
  end if;
  begin v_cid := (p ->> 'client_event_id')::uuid; exception when others then perform private.fail('client_event_id_required'); end;
  v_prior := private.receipt_get(bl.entity_id, v_cid, 'link_confirm');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch(bl.location_id);
  -- Refused tries have their own count, so a slot that was just taken does not use up a booking.
  if exists (select 1 from private.rate_limits where bucket = 'link_refused:' || coalesce(p_ip, '?') and hits >= 600
             and window_start = to_timestamp(floor(extract(epoch from now()) / 3600) * 3600)) then
    perform private.fail('rate_limited');
  end if;
  if not private.rate_hit('link_confirm:' || coalesce(p_ip, '?'), 600, interval '1 hour') then perform private.fail('rate_limited'); end if;

  v_phone := private.clean_phone(p ->> 'phone');
  if v_phone is null then perform private.fail('invalid_phone'); end if;
  -- Ten from one address, forty from all together: a stranger alone cannot close the link for somebody else's number.
  if exists (select 1 from private.rate_limits where window_start = to_timestamp(floor(extract(epoch from now()) / 3600) * 3600)
             and (bucket = 'link_mobile:' || bl.entity_id || ':' || v_phone and hits >= 40
               or bucket = 'link_mobile:' || bl.entity_id || ':' || v_phone || ':' || coalesce(p_ip, '?') and hits >= 10)) then
    perform private.fail('rate_limited');
  end if;
  -- Two requests for one number, also through the links of two branches, go one after the other.
  perform private.lock_link_mobile(bl.entity_id, v_phone);
  select * into v_shift from public.shifts where id = nullif(p ->> 'shift_id', '')::uuid;
  if v_shift.id is null or v_shift.location_id <> bl.location_id or (bl.provider_id is not null and v_shift.provider_id <> bl.provider_id) then
    perform private.fail('invalid_shift');
  end if;

  -- The one-time code, when on: a verified, unused token for this number, at most 30 minutes old.
  if private.link_requires_code(bl.entity_id) or v_person is not null then
    select id into v_verified from private.link_codes
      where entity_id = bl.entity_id and phone = v_phone and token_hash = encode(extensions.digest(coalesce(p ->> 'token', ''), 'sha256'), 'hex')
        and verified_at > now() - interval '30 minutes' and used_at is null
      for update;
    if v_verified is null then perform private.fail('code_required'); end if;
  end if;

  if v_person is not null then
    if not exists (select 1 from public.persons pr join public.contacts ct on ct.id = pr.contact_id
                   where pr.id = v_person and ct.entity_id = bl.entity_id and ct.phone_e164 = v_phone and pr.identity_removed_at is null) then
      perform private.fail('invalid_person');
    end if;
  else
    if v_name is null or char_length(v_name) > 80 then perform private.fail('invalid_name'); end if;
    -- The same name under the same number is the same person; the desk matches the rest.
    select pr.id into v_person from public.persons pr join public.contacts ct on ct.id = pr.contact_id
      where ct.entity_id = bl.entity_id and ct.phone_e164 = v_phone and lower(pr.name) = lower(v_name) and pr.identity_removed_at is null
      order by pr.created_at limit 1;
    if v_person is null then
      v_person := private.resolve_person(bl.entity_id, jsonb_build_object('phone', v_phone, 'name', v_name));
    end if;
  end if;

  -- The page was opened twice, or Confirm was pressed again after a reload: one booking, not two.
  if exists (select 1 from public.bookings b where b.person_id = v_person and b.shift_id = v_shift.id and b.source_kind = 'link'
             and b.status = 'booked' and b.created_at > now() - interval '15 minutes') then
    perform private.fail('link_booked_already');
  end if;

  -- At most 2 link bookings per mobile per day (05 §3), counted on the day they are made.
  v_today := private.business_date(bl.location_id);
  if (select count(*) from public.bookings b join public.persons pr on pr.id = b.person_id join public.contacts ct on ct.id = pr.contact_id
      where b.entity_id = bl.entity_id and b.source_kind = 'link' and ct.phone_e164 = v_phone
        and private.business_date(b.location_id, b.created_at) = v_today) >= 2 then
    perform private.fail('link_daily_limit');
  end if;

  v_id := private.insert_booking(bl.entity_id, v_cid, v_person, v_shift.id,
    jsonb_build_object('bracket_start', p ->> 'bracket_start'), 'link', bl.id);
  if v_verified is not null then update private.link_codes set used_at = now() where id = v_verified; end if;

  select contact_id into v_contact from public.persons where id = v_person;
  if v_contact is not null and coalesce((p ->> 'consent')::boolean, false) then
    insert into public.consents (entity_id, contact_id, location_id, given, channel, source)
    values (bl.entity_id, v_contact, bl.location_id, true, 'messages', 'link');
  end if;
  perform private.audit(bl.entity_id, 'bookings.created', 'booking', v_id::text,
    jsonb_build_object('source_kind', 'link', 'booking_link_id', bl.id), bl.location_id);

  select jsonb_build_object('ok', true, 'reference', b.reference, 'business_date', b.business_date, 'bracket_start', b.bracket_start,
      'starts_at', s.starts_at, 'ends_at', s.ends_at,
      'provider_name', pv.name, 'location_name', l.name, 'organisation_name', e.name, 'name', pr.name,
      'template', private.setting_value(bl.entity_id, 'messages.booking_reference_template', b.location_id),
      'labels', private.public_labels(bl.entity_id, bl.location_id))
  into v_result
  from public.bookings b join public.providers pv on pv.id = b.provider_id join public.locations l on l.id = b.location_id
  join public.entities e on e.id = b.entity_id join public.persons pr on pr.id = b.person_id
  join public.shifts s on s.id = b.shift_id
  where b.id = v_id;
  return private.receipt_put(bl.entity_id, v_cid, 'link_confirm', v_result);
exception when sqlstate 'P0001' then
  if sqlerrm !~ '^QD:[a-z_]+$' or sqlerrm in ('QD:forbidden', 'QD:rate_limited', 'QD:client_event_id_required') then raise; end if;
  perform private.rate_hit('link_refused:' || coalesce(p_ip, '?'), 600, interval '1 hour');
  if v_phone is not null and bl.id is not null then
    perform private.rate_hit('link_mobile:' || bl.entity_id || ':' || v_phone, 40, interval '1 hour');
    perform private.rate_hit('link_mobile:' || bl.entity_id || ':' || v_phone || ':' || coalesce(p_ip, '?'), 10, interval '1 hour');
  end if;
  perform set_config('response.status', '400', true);
  return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm);
end;
$function$;

create or replace function private.forget(p_entity uuid, p_persons uuid[], p_contact uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_phone text; v_visits uuid[]; v_bookings uuid[]; v_ids uuid[]; v_names text[]; v_cancelled int;
begin
  -- A request waits until the visitor has left. The storage period and the runbook also pass over a visit that
  -- nobody closed: whoever came two days ago or earlier is not in the building.
  if exists (select 1 from public.visits v where v.person_id = any (p_persons) and v.status = 'open'
             and (p_reason = 'request' or v.business_date >= private.business_date(v.location_id) - 1)) then
    perform private.fail('open_visit');
  end if;
  select phone_e164 into v_phone from public.contacts where id = p_contact;
  v_visits := array(select id from public.visits where person_id = any (p_persons));
  v_bookings := array(select id from public.bookings where person_id = any (p_persons));
  -- Audited by id before it runs.
  perform private.audit(p_entity, 'privacy.identity_removed', case when p_contact is null then 'person' else 'contact' end,
    coalesce(p_contact, p_persons[1])::text, jsonb_build_object('reason', p_reason, 'persons', cardinality(p_persons)),
    null, case when p_reason <> 'request' then 'system' end);

  with c as (
    update public.bookings b set status = 'closed', outcome = 'cancelled', cancel_reason = null
    where b.id = any (v_bookings) and b.status = 'booked' and b.business_date >= private.business_date(b.location_id)
    returning b.id
  ) select count(*) into v_cancelled from c;
  update public.bookings set cancel_reason = null where id = any (v_bookings) and cancel_reason is not null;

  v_ids := array(
    select id from public.outbox where contact_id = p_contact
    union select id from public.outbox where visit_id = any (v_visits)
    union select id from public.outbox where booking_id = any (v_bookings)
    union select id from public.outbox where kind = 'link_code' and entity_id = p_entity and payload ->> 'phone' = v_phone);
  delete from public.outbox where id = any (v_ids) and status in ('pending', 'sending', 'failed');
  update public.outbox set payload = '{}'::jsonb where id = any (v_ids) and payload <> '{}'::jsonb;
  if v_phone is not null then
    delete from private.link_codes where phone = v_phone and entity_id = p_entity;
    delete from private.rate_limits where bucket in ('link_code:' || p_entity || ':' || v_phone, 'link_mobile:' || p_entity || ':' || v_phone)
      or starts_with(bucket, 'link_mobile:' || p_entity || ':' || v_phone || ':');
  end if;
  -- The copies of answers keep their ids, so that a repeated press still does nothing twice.
  v_ids := array(
    select client_event_id from private.action_receipts where entity_id = p_entity and result ->> 'visit_id' = any (v_visits::text[])
    union select client_event_id from private.action_receipts where entity_id = p_entity and result ->> 'person_id' = any (p_persons::text[])
    union select r.client_event_id from public.bookings b join private.action_receipts r on r.entity_id = p_entity and r.action = 'link_confirm'
      and r.result ->> 'reference' = b.reference and r.result ->> 'business_date' = b.business_date::text where b.id = any (v_bookings));
  update private.action_receipts r set result = r.result - 'person_name' - 'wa_phone' - 'name'
  where r.entity_id = p_entity and r.client_event_id = any (v_ids) and r.result ?| array['person_name', 'wa_phone', 'name'];
  -- What staff typed to the waiting area on the days of a visit, when a word of it is a word of the name.
  v_names := array(select distinct w from public.persons x, unnest(private.words_of(x.name)) w where x.id = any (p_persons));
  if cardinality(v_names) > 0 then
    perform set_config('qd.forgets', '1', true);
    delete from public.provider_messages m using public.visits v
    where v.id = any (v_visits) and m.entity_id = p_entity and m.location_id = v.location_id
      and m.created_at between v.checked_in_at - interval '1 day' and coalesce(v.checked_out_at, v.checked_in_at) + interval '1 day'
      and private.words_of(m.body) && v_names;
    perform set_config('qd.forgets', '', true);
  end if;

  update public.persons set name = null, identity_removed_at = now() where id = any (p_persons);
  update public.contacts set phone_e164 = null, identity_removed_at = now() where id = p_contact;
  perform private.write_event(p_entity, null, 'contact.identity_removed', gen_random_uuid(), jsonb_strip_nulls(
    jsonb_build_object('contact_id', p_contact, 'person_id', case when p_contact is null then p_persons[1] end, 'reason', p_reason, 'bookings_cancelled', v_cancelled)));
end;
$function$;

create or replace function private.job_link_codes_cleanup()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_n int;
begin
  delete from private.link_codes where created_at < now() - interval '1 day';
  get diagnostics v_n = row_count;
  delete from private.rate_limits where (bucket like 'link\_code:%' or bucket like 'link\_mobile:%') and window_start < now() - interval '1 day';
  update public.outbox set payload = payload - 'phone' - 'code' where kind = 'link_code' and payload ?| array['phone', 'code'] and created_at < now() - interval '1 day';
  -- In parts, so that a large number of old copies never holds up the rest: what is left goes an hour later.
  delete from private.action_receipts where (entity_id, client_event_id) in (
    select entity_id, client_event_id from private.action_receipts where created_at < now() - interval '48 hours'
      and created_at >= (select value::timestamptz from private.app_config where key = 'receipts_kept_from') order by created_at limit 20000);
  -- Numbers a device kept for a day: it may still send them for 35 days (06 §5).
  delete from public.token_reservations where business_date < current_date - 35
    and created_at >= (select value::timestamptz from private.app_config where key = 'receipts_kept_from');
  return v_n;
end;
$function$;
