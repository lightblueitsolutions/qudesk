-- Consent is a tick that a person set (07 §5, D-0341). `confirmed_at` says when the visitor agreed,
-- `recorded_by` who ticked it. A desk consent without it stays as it was written and counts for nothing. The desk
-- functions read the word `consent_agreed` and no other. The rest of each function is as it was.

alter table public.consents add column confirmed_at timestamptz;

create or replace function private.consent_confirmed(c public.consents)
returns boolean language sql immutable security definer set search_path = '' as $$ select not c.given or c.source <> 'desk' or c.confirmed_at is not null $$;
revoke all on function private.consent_confirmed(public.consents) from public, anon, authenticated;

create or replace function private.has_consent(p_entity uuid, p_contact uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select c.given from public.consents c where c.entity_id = p_entity and c.contact_id = p_contact and private.consent_confirmed(c)
    -- By the moment of the answer: one that was sent later, from a desk without internet, never beats a newer one.
    order by coalesce(c.confirmed_at, c.created_at) desc, c.created_at desc limit 1), false)
$$;

-- One place where the desk notes a consent.
create or replace function private.note_consent(p_entity uuid, p_person uuid, p_location uuid, p jsonb, p_at timestamptz default now(), p_by uuid default null)
returns void language sql security definer set search_path = '' as $$
  insert into public.consents (entity_id, contact_id, location_id, given, channel, source, recorded_by, confirmed_at)
  select p_entity, contact_id, p_location, true, 'messages', 'desk', coalesce(p_by, (select auth.uid())), p_at
  from public.persons where id = p_person and contact_id is not null and coalesce((p ->> 'consent_agreed')::boolean, false)
$$;
revoke all on function private.note_consent(uuid, uuid, uuid, jsonb, timestamptz, uuid) from public, anon, authenticated;

create or replace function public.book(p_client_event_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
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
  perform private.note_consent(v_entity, v_person, v_loc, p);
  if jsonb_typeof(p -> 'quieter') = 'object' then
    perform private.write_event(v_entity, v_loc, 'prompt.shown', private.sub_event_id(p_client_event_id, 'quieter_shown'),
      jsonb_build_object('prompt', 'quieter_bracket', 'offered', p -> 'quieter' -> 'offered'), v_id);
    perform private.write_event(v_entity, v_loc, 'prompt.answered', private.sub_event_id(p_client_event_id, 'quieter_answered'),
      jsonb_build_object('prompt', 'quieter_bracket', 'taken', coalesce((p -> 'quieter' ->> 'taken')::boolean, false)), v_id);
  end if;
  perform private.audit(v_entity, 'bookings.created', 'booking', v_id::text, jsonb_build_object('no_mobile', v_no_mobile), v_loc);
  select jsonb_build_object('booking_id', b.id, 'reference', b.reference, 'person_id', b.person_id, 'business_date', b.business_date,
    'bracket_start', b.bracket_start, 'no_mobile', b.no_mobile, 'provider_name', pv.name, 'location_name', l.name, 'organisation_name', e.name,
    'template', private.setting_value(v_entity, 'messages.booking_reference_template', b.location_id))
  into v_result
  from public.bookings b join public.providers pv on pv.id = b.provider_id join public.locations l on l.id = b.location_id
  join public.entities e on e.id = b.entity_id
  where b.id = v_id;
  return private.receipt_put(v_entity, p_client_event_id, 'book', v_result);
end;
$$;

create or replace function public.walk_in(p_client_event_id uuid, p jsonb)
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
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'walk_in');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.shifts where id = nullif(p ->> 'shift_id', '')::uuid and entity_id = v_entity));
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
  perform private.note_consent(v_entity, v_person, s.location_id, p);
  perform private.log_prompt(v_entity, s.location_id, p_client_event_id, p -> 'prompt', v_visit);
  perform private.audit(v_entity, 'visits.walk_in', 'visit', v_visit::text, jsonb_build_object('no_mobile', v_no_mobile, 'cap_override', v_override), s.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'walk_in', private.token_view(v_visit));
end;
$$;

create or replace function public.issue_otc_token(p_client_event_id uuid, p_pipeline_id uuid, p_counter_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_entity uuid := private.require_permission('orders.otc_token'); v_prior jsonb; v_loc uuid; v_date date; v_person uuid; v_n int;
  v_visit uuid; v public.visits; v_order uuid; v_no_mobile boolean := coalesce((p ->> 'no_mobile')::boolean, false);
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'issue_otc_token');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.pipelines where id = p_pipeline_id and entity_id = v_entity));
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
  perform private.note_consent(v_entity, v_person, v_loc, p);
  v_order := private.start_order(v_entity, p_client_event_id, p_pipeline_id, v, p_counter_id);
  perform private.audit(v_entity, 'visits.otc', 'visit', v_visit::text, jsonb_build_object('no_mobile', v_no_mobile), v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'issue_otc_token', private.token_view(v_visit) || jsonb_build_object('order_id', v_order));
end;
$$;

create or replace function public.offline_check_in(p_client_event_id uuid, p_location_id uuid, p jsonb)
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
  perform private.lock_branch((select id from public.locations where id = p_location_id and entity_id = v_entity));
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
  perform private.note_consent(v_entity, v_person, p_location_id, p, v_at);
  perform private.broadcast_location(p_location_id, 'visit.walk_in', jsonb_build_object('visit_id', v_visit), s.queue_id);
  perform private.audit(v_entity, 'visits.offline_check_in', 'visit', v_visit::text,
    jsonb_build_object('token_number', r.token_number, 'review', v_reasons), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'offline_check_in',
    jsonb_build_object('visit_id', v_visit, 'token_number', r.token_number, 'review', to_jsonb(v_reasons)));
end;
$$;

create or replace function public.register_contact(p_contact_id uuid, p_phone text DEFAULT NULL::text)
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
        'source', cs.source, 'confirmed', private.consent_confirmed(cs), 'by', u.full_name, 'created_at', coalesce(cs.confirmed_at, cs.created_at)) order by coalesce(cs.confirmed_at, cs.created_at) desc, cs.created_at desc)
      from public.consents cs left join public.users u on u.id = cs.recorded_by and cs.confirmed_at is not null where cs.contact_id = p_contact_id), '[]'::jsonb) end);
end;
$$;
