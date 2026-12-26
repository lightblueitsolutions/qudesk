-- The desk's one tap into the next shift (03 section 5.3, D-0388) and fair counting when a TV is connected (D-0389).

-- What the desk shows after a booking was made or moved: the same facts for both. No name: the answer is kept for a repeated press.
create function private.booked_view(p_booking uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('booking_id', b.id, 'reference', b.reference, 'person_id', b.person_id, 'business_date', b.business_date,
    'bracket_start', b.bracket_start, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'no_mobile', b.no_mobile, 'provider_name', pv.name,
    'location_name', l.name, 'organisation_name', e.name,
    'template', private.setting_value(b.entity_id, 'messages.booking_reference_template', b.location_id))
  from public.bookings b join public.providers pv on pv.id = b.provider_id join public.locations l on l.id = b.location_id
  join public.entities e on e.id = b.entity_id join public.shifts s on s.id = b.shift_id
  where b.id = p_booking
$$;
revoke all on function private.booked_view(uuid) from public;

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
  perform private.log_prompt(v_entity, v_loc, p_client_event_id, p -> 'prompt', null, v_id);
  return private.receipt_put(v_entity, p_client_event_id, 'book', private.booked_view(v_id));
end;
$function$;

create or replace function public.move_booking(p_client_event_id uuid, p_booking_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('bookings.edit'); v_prior jsonb; b public.bookings; v_new uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'move_booking');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.bookings where id = p_booking_id and entity_id = v_entity),
    (select location_id from public.shifts where id = nullif(p ->> 'shift_id', '')::uuid and entity_id = v_entity));
  select * into b from public.bookings where id = p_booking_id and entity_id = v_entity for update;
  if b.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(b.location_id);
  if b.status <> 'booked' then perform private.fail('booking_closed'); end if;
  update public.bookings set status = 'closed', outcome = 'moved' where id = b.id;
  v_new := private.insert_booking(v_entity, p_client_event_id, b.person_id, nullif(p ->> 'shift_id', '')::uuid,
    p || jsonb_build_object('no_mobile', b.no_mobile, 'source_counter_id', b.source_counter_id), b.source_kind, b.booking_link_id, b.id);
  update public.bookings set moved_to_booking_id = v_new where id = b.id;
  perform private.write_event(v_entity, b.location_id, 'booking.moved', private.sub_event_id(p_client_event_id, 'moved'),
    jsonb_build_object('to_booking_id', v_new), b.id);
  perform private.audit(v_entity, 'bookings.moved', 'booking', b.id::text, jsonb_build_object('to_booking_id', v_new), b.location_id);
  perform private.log_prompt(v_entity, b.location_id, p_client_event_id, p -> 'prompt', null, v_new);
  return private.receipt_put(v_entity, p_client_event_id, 'move_booking', private.booked_view(v_new));
end;
$function$;

create or replace function public.overrun_check(p_shift_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_finish := greatest(now(), s.starts_at) + make_interval(secs => ((private.waiting_ahead(s.queue_id, null, s.id) + 1) * v_median * 60)::int);
  v_limit := s.ends_at + make_interval(mins => coalesce(s.overrun_minutes, 15));
  if v_finish <= v_limit then return jsonb_build_object('over', false, 'finish_at', v_finish, 'limit_at', v_limit); end if;
  select coalesce(jsonb_agg(x order by x ->> 'finish_at'), '[]'::jsonb) into v_alts from (
    select jsonb_build_object('shift_id', o.id, 'provider_name', pv.name, 'counter_name', c.name, 'finish_at', f.finish_at) x
    from public.shifts o
    join public.providers pv on pv.id = o.provider_id
    join public.counters c on c.id = o.counter_id
    cross join lateral (select greatest(now(), o.starts_at) + make_interval(secs => ((private.waiting_ahead(o.queue_id, null, o.id) + 1)
      * private.provider_median(o.provider_id, o.location_id) * 60)::int) as finish_at) f
    where o.location_id = s.location_id and o.hall_id = s.hall_id and o.id <> s.id and private.shift_open_now(o)
      and o.starts_at <= now() + interval '30 minutes'
      and f.finish_at <= o.ends_at + make_interval(mins => coalesce(o.overrun_minutes, 15))) y(x);
  -- The next shift that still has a free place, so that one tap is enough. What this person may do with it is said with it.
  select jsonb_build_object('shift_id', n.id, 'business_date', n.business_date, 'starts_at', n.starts_at, 'ends_at', n.ends_at,
    'can_book', private.allowed_at('bookings.create', s.location_id), 'can_move', private.allowed_at('bookings.edit', s.location_id)) into v_next
  from public.shifts n where n.provider_id = s.provider_id and n.location_id = s.location_id and n.status = 'active' and n.starts_at >= s.ends_at
    and not private.shift_too_late(n) and (n.prebook_cap is null or private.shift_booked_count(n.id) < n.prebook_cap)
  order by n.starts_at limit 1;
  return jsonb_build_object('over', true, 'finish_at', v_finish, 'limit_at', v_limit,
    'over_minutes', ceil(extract(epoch from v_finish - v_limit) / 60)::int, 'provider_name', (select name from public.providers where id = s.provider_id),
    'alternatives', v_alts, 'next_shift', v_next);
end;
$function$;

create or replace function public.display_pair_start(p_secret text, p_device_hash text, p_ip inet)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_code text; v_try int := 0;
begin
  perform private.check_server_secret(p_secret);
  if p_device_hash is null or p_device_hash !~ '^[0-9a-f]{64}$' then perform private.fail('invalid_device'); end if;
  -- Asking for a code is no guess: a branch with many TVs, or a TV that restarts all day, is not refused. A high ceiling stays.
  if not private.rate_hit('pair:' || coalesce(host(p_ip), 'none'), 600, interval '1 hour') then perform private.fail('rate_limited'); end if;
  delete from private.display_pairings where expires_at < now() - interval '1 day';
  loop
    v_code := private.random_digits(6);
    exit when not exists (select 1 from private.display_pairings
      where code_hash = encode(extensions.digest(v_code, 'sha256'), 'hex') and confirmed_at is null and expires_at > now());
    v_try := v_try + 1;
    if v_try > 20 then perform private.fail('try_again'); end if;
  end loop;
  insert into private.display_pairings (code_hash, device_hash, ip)
  values (encode(extensions.digest(v_code, 'sha256'), 'hex'), p_device_hash, p_ip);
  return jsonb_build_object('code', v_code, 'expires_in_seconds', 900);
end;
$function$;

create or replace function public.display_pair_confirm(p_client_event_id uuid, p_display_id uuid, p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('displays.manage'); v_prior jsonb; v_loc uuid; v_pair private.display_pairings;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'display_pair_confirm');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.record_location('displays', p_display_id);
  -- Only wrong codes count: ten in a quarter of an hour, and the right one is refused too until it is over.
  if private.wrong_code_blocked('pair', (select auth.uid())::text) then perform private.fail('rate_limited'); end if;
  select * into v_pair from private.display_pairings
  where code_hash = encode(extensions.digest(btrim(coalesce(p_code, '')), 'sha256'), 'hex') and confirmed_at is null and expires_at > now()
  order by created_at desc limit 1 for update;
  if v_pair.id is null then perform private.fail('invalid_pairing_code'); end if;
  update private.display_pairings set entity_id = v_entity, confirmed_display_id = p_display_id, confirmed_at = now() where id = v_pair.id;
  update public.displays set secret_hash = v_pair.device_hash, paired_at = now(), last_heartbeat_at = null where id = p_display_id;
  perform private.audit(v_entity, 'displays.paired', 'display', p_display_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'display_pair_confirm', jsonb_build_object('ok', true));
exception when sqlstate 'P0001' then
  -- The wrong code is counted here, and the answer is given without undoing the count.
  if sqlerrm <> 'QD:invalid_pairing_code' then raise; end if;
  perform private.wrong_code_hit('pair', (select auth.uid())::text);
  perform set_config('response.status', '400', true);
  return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm);
end;
$function$;
