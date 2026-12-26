-- The number of a token with at least so many digits (D-0384): "7" reads "007". The number itself stays a number:
-- order, search and the voice do not change.
create or replace function private.token_digits(p_entity uuid)
 returns int language sql stable security definer set search_path to '' as $$
  select least(3, greatest(1, coalesce((private.setting_value(p_entity, 'tokens.min_digits') #>> '{}')::int, 3)))
$$;

create or replace function private.token_text(p_entity uuid, p_series text, p_number int, p_prefix text default null)
 returns text language sql stable security definer set search_path to '' as $$
  select coalesce(case when p_series = 'main' then nullif(p_prefix, '') else p_series end || '-', '')
    || lpad(p_number::text, greatest(length(p_number::text), private.token_digits(p_entity)), '0')
$$;
revoke all on function private.token_digits(uuid), private.token_text(uuid, text, int, text) from public, anon, authenticated;

create or replace function private.queue_row(q queue_entries, p_names boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', q.id, 'visit_id', q.visit_id, 'token_number', v.token_number, 'token_series', v.token_series,
    'token', private.token_text(v.entity_id, v.token_series, v.token_number, pv.display_prefix),
    'person_name', case when p_names then pr.name end, 'phone', case when p_names then private.phone_for_viewer(c.phone_e164, q.location_id) end,
    'label', q.label, 'state', private.effective_state(q.state, q.last_called_at), 'recall_count', q.recall_count, 'moveback_cycles', q.moveback_cycles,
    'entered_at', q.entered_at, 'origin_checkin_at', q.origin_checkin_at, 'last_called_at', q.last_called_at, 'headcount', v.headcount,
    'tags', coalesce((select jsonb_agg(jsonb_build_object('name', t.name, 'colour', t.colour)) from public.visit_tags vt join public.tags t on t.id = vt.tag_id where vt.visit_id = v.id), '[]'::jsonb))
  from public.visits v left join public.persons pr on pr.id = v.person_id left join public.contacts c on c.id = pr.contact_id
  left join public.providers pv on pv.id = q.provider_id
  where v.id = q.visit_id
$function$;

create or replace function private.token_view(p_visit uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v public.visits; q public.queue_entries; v_ahead int; v_median numeric; v_result jsonb;
begin
  select * into v from public.visits where id = p_visit;
  if v.id is null then return null; end if;
  select * into q from public.queue_entries where visit_id = v.id order by created_at desc limit 1;
  v_ahead := case when q.id is not null and q.state in ('waiting', 'moved_back') then private.waiting_ahead(q.queue_id, q.sort_key, q.shift_id) else 0 end;
  v_median := case when q.provider_id is not null then private.provider_median(q.provider_id, v.location_id) end;
  select jsonb_build_object(
    'visit_id', v.id, 'token_series', v.token_series, 'token_number', v.token_number,
    'token', private.token_text(v.entity_id, v.token_series, v.token_number, pv.display_prefix),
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
$function$;

create or replace function private.tv_token(p_visit uuid, p_provider uuid, p_masked boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'token', private.token_text(v.entity_id, v.token_series, v.token_number, pv.display_prefix),
    'number', v.token_number,
    'letter', case v.token_series when 'main' then lower(pv.display_prefix) else lower(v.token_series) end,
    'masked', case when p_masked and pr.name is not null then left(btrim(pr.name), 3) || '…' end)
  from public.visits v left join public.providers pv on pv.id = p_provider left join public.persons pr on pr.id = v.person_id
  where v.id = p_visit
$function$;

create or replace function public.data_request_access(p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_entity(); r public.data_requests; v_persons uuid[]; v_out jsonb;
begin
  if not private.has_permission('privacy.manage') then perform private.fail('forbidden', 'privacy.manage'); end if;
  select * into r from public.data_requests where id = p_request_id and entity_id = v_entity;
  if not found or not private.request_here(r) or coalesce(r.contact_id, r.person_id) is null then perform private.fail('not_found'); end if;
  v_persons := case when r.contact_id is null then array[r.person_id] else array(select id from public.persons where contact_id = r.contact_id) end;
  select jsonb_build_object(
    'organisation', (select name from public.entities where id = v_entity),
    'generated_at', now(),
    'mobile', private.phone_for_viewer(c.phone_e164),
    'identity_removed_at', case when r.contact_id is null then (select identity_removed_at from public.persons where id = r.person_id) else c.identity_removed_at end,
    'names', coalesce((select jsonb_agg(jsonb_build_object('name', p.name, 'added', p.created_at) order by p.created_at)
        from public.persons p where p.id = any (v_persons)), '[]'::jsonb),
    'bookings', coalesce((select jsonb_agg(jsonb_build_object('reference', b.reference, 'date', b.business_date, 'shift_from', s.starts_at, 'shift_to', s.ends_at,
        'location', l.name, 'provider', pv.name, 'status', b.status, 'outcome', b.outcome, 'made', b.created_at) order by b.created_at)
        from public.bookings b join public.locations l on l.id = b.location_id join public.providers pv on pv.id = b.provider_id
          left join public.shifts s on s.id = b.shift_id
        where b.person_id = any (v_persons)), '[]'::jsonb),
    'visits', coalesce((select jsonb_agg(jsonb_build_object('date', v.business_date, 'location', l.name,
        'token', private.token_text(v.entity_id, v.token_series, v.token_number),
        'checked_in', v.checked_in_at, 'checked_out', v.checked_out_at) order by v.checked_in_at)
        from public.visits v join public.locations l on l.id = v.location_id where v.person_id = any (v_persons)), '[]'::jsonb),
    'consents', coalesce((select jsonb_agg(jsonb_build_object('given', k.given, 'confirmed', private.consent_confirmed(k), 'confirmed_at', k.confirmed_at,
        'channel', k.channel, 'source', k.source, 'at', k.created_at)
        order by k.created_at) from public.consents k where k.contact_id = r.contact_id), '[]'::jsonb),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('kind', o.kind, 'channel', o.channel, 'status', o.status, 'sent_at', o.sent_at)
        order by o.created_at) from public.outbox o where o.contact_id = r.contact_id), '[]'::jsonb))
  into v_out
  from (select 1) x left join public.contacts c on c.id = r.contact_id;
  -- Audited as an export, by id only. The request stays open: whoever hands the file over says so (D-0343).
  perform private.audit(v_entity, 'privacy.access_exported', 'data_request', r.id::text,
    jsonb_strip_nulls(jsonb_build_object('contact_id', r.contact_id, 'person_id', r.person_id)));
  return v_out;
end;
$function$;

create or replace function public.find_visits(p_location_id uuid, p_q text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  return coalesce((select jsonb_agg(x) from (
    select jsonb_build_object('visit_id', v.id, 'token', private.token_text(v.entity_id, v.token_series, v.token_number, pv.display_prefix),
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
    -- The number itself first, then who came last. One more than the page shows, so that it can say there are others.
    order by (m is not null and v.token_number = m[2]::int and v.token_series = case when m[1] in ('D', 'P') then m[1] else 'main' end) desc nulls last, v.checked_in_at desc
    limit 21) y), '[]'::jsonb);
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
            'token', private.token_text(v.entity_id, v.token_series, v.token_number),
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
        'token', private.token_text(v.entity_id, v.token_series, v.token_number),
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
        'token', private.token_text(v.entity_id, v.token_series, v.token_number, pv.display_prefix),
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

create or replace function public.hall_desk_view(p_hall_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
        'median_minutes', tt.minutes, 'typical_source', tt.source,
        -- Two shifts may follow each other at one counter: one of them has it now.
        'calls_now', h2.id = s.id, 'missed_now', h2.id = s.id or private.shift_running(s), 'queue_id', s.queue_id,
        'current', (select private.queue_row(q, v_names) from public.queue_entries q where h2.id = s.id and q.called_by_counter_id = c.id and q.closed_at is null
                    and q.state in ('called', 'in_service') order by q.last_called_at desc limit 1),
        'waiting', coalesce((select jsonb_agg(private.queue_row(q, v_names) order by q.sort_key) from public.queue_entries q
                    where q.queue_id = s.queue_id and q.shift_id = any (h2.line) and q.closed_at is null and q.state in ('waiting', 'moved_back')), '[]'::jsonb),
        'missed', coalesce((select jsonb_agg(private.queue_row(q, v_names) order by q.sort_key) from public.queue_entries q
                    where q.queue_id = s.queue_id and q.shift_id = any (h2.line) and q.closed_at is null and q.state = 'missed'), '[]'::jsonb)) order by c.name)
      from public.shifts s join public.providers pv on pv.id = s.provider_id join public.counters c on c.id = s.counter_id
        cross join lateral (select (private.counter_shift(c.id)).id, private.line_of(s.id) as line) h2
        cross join lateral private.typical_time(s.provider_id, s.location_id) tt
      where s.hall_id = h.id and private.shift_open_now(s) and now() >= s.starts_at - interval '30 minutes'), '[]'::jsonb),
    -- Served today and not in any queue now: candidates for "Returning".
    'returning_soon', coalesce((select jsonb_agg(jsonb_build_object('visit_id', v.id,
        'token', private.token_text(v.entity_id, v.token_series, v.token_number),
        'person_name', case when v_names then pr.name end, 'provider_id', last.provider_id) order by last.closed_at desc)
      from public.visits v
      join lateral (select private.serving_provider(q) as provider_id, q.closed_at from public.queue_entries q join public.shifts s2 on s2.id = q.shift_id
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
$function$;

create or replace function public.live_view(p_location_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('live.view'); v_today date; v_day_start timestamptz; v_day_end timestamptz;
begin
  perform private.require_location(p_location_id);
  v_today := private.business_date(p_location_id);
  v_day_start := private.day_start_at(p_location_id, v_today);
  v_day_end := private.day_start_at(p_location_id, v_today + 1);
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
      'waiting', private.waiting_now(p_location_id),
      'in_service', (select count(*) from open_q where st in ('called', 'in_service')),
      'pipeline_open', (select count(*) from public.pipeline_orders o where o.location_id = p_location_id and o.status = 'open'),
      'pipeline_ready', (select count(*) from public.pipeline_orders o where o.location_id = p_location_id and o.status = 'open' and o.ready_at is not null),
      'tvs_online', (select count(*) from tv where online), 'tvs', (select count(*) from tv),
      'last_heartbeat', (select max(last_heartbeat_at) from tv),
      'prompts', (select count(*) from private.prompts_between(p_location_id, v_day_start, v_day_end)),
      'halls', coalesce((select jsonb_agg(jsonb_build_object('hall_id', h.id, 'hall', h.name, 'seats', h.seats, 'occupied', private.hall_occupied(h.id))
          order by h.name) from public.halls h where h.location_id = p_location_id and h.deleted_at is null), '[]'::jsonb),
      'providers', coalesce((select jsonb_agg(x.j order by x.name, x.starts_at) from (
          select pv.name, s.starts_at, jsonb_build_object('provider_id', pv.id, 'provider', pv.name, 'shift_id', s.id, 'counter', private.counter_name(s.counter_id),
            'starts_at', s.starts_at, 'ends_at', s.ends_at, 'waiting', w.n, 'median_min', round(tt.minutes, 1)::float, 'typical_source', tt.source,
            'projected_wait_min', round(w.n * tt.minutes),
            -- With nobody waiting there is nothing left to finish.
            'projected_finish', case when w.n > 0 then greatest(now(), s.starts_at) + make_interval(secs => (w.n * tt.minutes * 60)::int) end,
            'over_minutes', case when w.n > 0 then greatest(0, round(extract(epoch from greatest(now(), s.starts_at)
                + make_interval(secs => (w.n * tt.minutes * 60)::int) - s.ends_at) / 60)) else 0 end,
            'tv', (select case when count(*) = 0 then null when bool_or(t.online) then 'online' else 'offline' end
                   from public.display_counters dc join tv t on t.id = dc.display_id where dc.counter_id = s.counter_id)) j
          from public.shifts s join public.providers pv on pv.id = s.provider_id
          cross join lateral (select private.waiting_ahead(s.queue_id, null, s.id) n) w
          cross join lateral private.typical_time(pv.id, p_location_id) tt
          where s.location_id = p_location_id and s.business_date = v_today and s.status = 'active') x), '[]'::jsonb),
      'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'at', e.occurred_at, 'kind', e.kind,
          'token', private.token_text(v.entity_id, v.token_series, v.token_number),
          'counter', private.counter_name(e.counter_id), 'by', private.user_name(e.actor_user_id),
          'provider', private.provider_name(coalesce((e.data ->> 'provider_id')::uuid, null)), 'undone', e.reverses_event_id is not null)
          order by e.occurred_at desc, e.seq desc)
        from (select * from public.events e where e.location_id = p_location_id and e.occurred_at >= v_day_start and e.occurred_at <= now()
              order by e.occurred_at desc, e.seq desc limit 50) e
        left join public.visits v on v.id = e.visit_id), '[]'::jsonb)
  ));
end;
$function$;

create or replace function public.offline_review_list(p_location_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_any_permission(array['live.view', 'visits.walk_in']);
begin
  perform private.require_location(p_location_id);
  return coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'visit_id', o.visit_id, 'occurred_at', o.occurred_at, 'reasons', o.reasons,
      'token', private.token_text(v.entity_id, v.token_series, v.token_number),
      'provider', (select name from public.providers where id = v.first_provider_id), 'reviewed', o.reviewed_at is not null) order by o.reviewed_at is not null, o.occurred_at desc)
    from (select * from public.offline_replays o where o.location_id = p_location_id and (o.reviewed_at is null or o.created_at > now() - interval '1 day')
      -- What still has to be looked at first.
      order by o.reviewed_at is not null, o.occurred_at desc limit 101) o join public.visits v on v.id = o.visit_id), '[]'::jsonb);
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
          'token', private.token_text(v.entity_id, v.token_series, v.token_number, pv.display_prefix),
          'provider', pv.name)
        from public.visits v left join public.persons pr on pr.id = v.person_id left join public.providers pv on pv.id = v.first_provider_id where v.id = o.visit_id);
    end if;
    if o.order_id is not null then
      v_vals := v_vals || (select jsonb_build_object('name', pr.name,
          'token', private.token_text(v.entity_id, v.token_series, v.token_number),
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

create or replace function public.pipeline_view(p_counter_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
            'token', private.token_text(v.entity_id, v.token_series, v.token_number),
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
$function$;

create or replace function public.print_slip(p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('orders.advance'); o public.pipeline_orders; v public.visits; v_fields jsonb;
begin
  select * into o from public.pipeline_orders where id = p_order_id and entity_id = v_entity;
  if o.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(o.location_id);
  perform private.require_pipeline_counter(o.pipeline_id, o.location_id, null);
  select * into v from public.visits where id = o.visit_id;
  v_fields := private.setting_value(v_entity, 'print.slip_template', o.location_id, 'pipeline', o.pipeline_id);
  return jsonb_build_object(
    'slip_fields', v_fields,
    'token', private.token_text(v.entity_id, v.token_series, v.token_number),
    'person_name', case when private.allowed_at('contacts.view', o.location_id) and v_fields -> 'name' is distinct from 'false'::jsonb then (select name from public.persons where id = v.person_id) end,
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
    'location_id', o.location_id, 'qr_code', private.print_qr_code(v_entity, o.location_id));
end;
$function$;

create or replace function public.touchpoint_view(p_counter_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
        'token', private.token_text(v.entity_id, v.token_series, v.token_number),
        'person_name', case when private.allowed_at('contacts.view', c.location_id) then pr.name end,
        'credited_provider_name', (select name from public.providers where id = (e.data ->> 'credited_provider_id')::uuid)) order by e.seq desc)
      from public.events e join public.visits v on v.id = e.visit_id left join public.persons pr on pr.id = v.person_id
      where e.counter_id = c.id and e.kind = 'touch.tapped' and (e.data ->> 'business_date')::date = v_date
        and not exists (select 1 from public.events r where r.reverses_event_id = e.id)), '[]'::jsonb));
end;
$function$;

create or replace function public.reserve_tokens(p_location_id uuid, p_device_key uuid, p_bookings boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_any_permission(array['visits.walk_in', 'visits.create']); v_today date; v_days date[]; d date; v_out jsonb := '[]'; v_bookings boolean; v_busy int;
begin
  perform private.require_location(p_location_id);
  if p_device_key is null then perform private.fail('invalid_value'); end if;
  v_today := private.business_date(p_location_id);
  v_bookings := coalesce(p_bookings, false) and private.allowed_at('visits.create', p_location_id);
  v_days := v_today || array(select distinct s.business_date from public.shifts s
    where s.entity_id = v_entity and s.location_id = p_location_id and s.status = 'active' and s.business_date > v_today and s.business_date <= v_today + 7
    order by 1 limit 2);
  select coalesce(max(x.n), 0) into v_busy from (
    select count(*)::int n from public.visits where entity_id = v_entity and location_id = p_location_id
      and business_date between v_today - 28 and v_today - 1 and status <> 'undone'
    group by business_date) x;
  foreach d in array v_days loop
    perform private.keep_numbers(v_entity, p_location_id, d, p_device_key, v_busy);
    v_out := v_out || jsonb_build_object(
      'business_date', d, 'token_digits', private.token_digits(v_entity), 'starts_at', private.day_start_at(p_location_id, d), 'ends_at', private.day_start_at(p_location_id, d + 1),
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
  return (v_out -> 0) - 'bookings' || jsonb_build_object('days', v_out, 'now', now(), 'user_id', (select auth.uid()),
    -- When this sign-in ends by itself: after so many hours without use, or at the daily time (D-0202).
    'idle_hours', coalesce((private.setting_value(v_entity, 'security.auto_sign_out_idle_hours') #>> '{}')::int, 8),
    'signed_out_at', private.last_daily_sign_out(v_entity, (select auth.uid())) + interval '1 day',
    'organisation', (select name from public.entities where id = v_entity), 'location', (select name from public.locations where id = p_location_id));
end;
$function$;
