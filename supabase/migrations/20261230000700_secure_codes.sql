-- D-0289: codes nobody can work out, and tries that count even when they fail.
-- 1. The codes for pairing a TV, for a booking link and for the slip's link come from the secure
--    generator. The ordinary one can be worked out from the numbers it gave before.
-- 2. A refused try is undone with everything around it, so its count was lost too. Pairing and
--    the booking page now keep the count and still change nothing else.
-- No row that exists is changed.

create or replace function private.random_below(p_n int)
returns int language sql volatile set search_path = '' as $$
  -- 7 random bytes: at most 1 part in 10^10 from even for the sizes used here.
  select ((('x' || encode(extensions.gen_random_bytes(7), 'hex'))::bit(56)::bigint) % p_n)::int
$$;
revoke all on function private.random_below(int) from public;

create or replace function private.random_digits(p_len int)
returns text language sql volatile set search_path = '' as $$
  select string_agg(private.random_below(10)::text, '') from generate_series(1, p_len)
$$;
revoke all on function private.random_digits(int) from public;

CREATE OR REPLACE FUNCTION private.random_code(p_len integer)
 RETURNS text
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789', 1 + private.random_below(57), 1), '')
  from generate_series(1, p_len)
$function$;

CREATE OR REPLACE FUNCTION public.display_pair_start(p_secret text, p_device_hash text, p_ip inet)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_code text; v_try int := 0;
begin
  perform private.check_server_secret(p_secret);
  if p_device_hash is null or p_device_hash !~ '^[0-9a-f]{64}$' then perform private.fail('invalid_device'); end if;
  if not private.rate_hit('pair:' || coalesce(host(p_ip), 'none'), 10, interval '1 hour') then perform private.fail('rate_limited'); end if;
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

CREATE OR REPLACE FUNCTION public.link_request_code(p_secret text, p_slug text, p_code text, p_phone text, p_ip text)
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
  if not private.rate_hit('link_code_ip:' || coalesce(p_ip, '?'), 10, interval '15 minutes')
     or not private.rate_hit('link_code:' || bl.entity_id || ':' || v_phone, 3, interval '15 minutes') then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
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

CREATE OR REPLACE FUNCTION public.display_pair_confirm(p_client_event_id uuid, p_display_id uuid, p_code text)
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
  if not private.rate_hit('pair_confirm:' || (select auth.uid())::text, 10, interval '15 minutes') then perform private.fail('rate_limited'); end if;
  select * into v_pair from private.display_pairings
  where code_hash = encode(extensions.digest(btrim(coalesce(p_code, '')), 'sha256'), 'hex') and confirmed_at is null and expires_at > now()
  order by created_at desc limit 1 for update;
  if v_pair.id is null then perform private.fail('invalid_pairing_code'); end if;
  update private.display_pairings set entity_id = v_entity, confirmed_display_id = p_display_id, confirmed_at = now() where id = v_pair.id;
  update public.displays set secret_hash = v_pair.device_hash, paired_at = now(), last_heartbeat_at = null where id = p_display_id;
  perform private.audit(v_entity, 'displays.paired', 'display', p_display_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'display_pair_confirm', jsonb_build_object('ok', true));
exception when sqlstate 'P0001' then
  -- The count taken above went with the refusal: take it again, and answer without undoing it.
  if sqlerrm <> 'QD:invalid_pairing_code' then raise; end if;
  perform private.rate_hit('pair_confirm:' || (select auth.uid())::text, 10, interval '15 minutes');
  perform set_config('response.status', '400', true);
  return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm);
end;
$function$;

CREATE OR REPLACE FUNCTION public.link_confirm(p_secret text, p_slug text, p_code text, p jsonb, p_ip text)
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
  -- Refused tries have their own count, so a slot that was just taken does not use up a booking.
  if exists (select 1 from private.rate_limits where bucket = 'link_refused:' || coalesce(p_ip, '?') and hits >= 20
             and window_start = to_timestamp(floor(extract(epoch from now()) / 3600) * 3600)) then
    perform private.fail('rate_limited');
  end if;
  if not private.rate_hit('link_confirm:' || coalesce(p_ip, '?'), 5, interval '1 hour') then perform private.fail('rate_limited'); end if;

  v_phone := private.clean_phone(p ->> 'phone');
  if v_phone is null then perform private.fail('invalid_phone'); end if;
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

  -- At most 2 link bookings per mobile per day (05 §3), counted on the day they are made.
  v_today := private.business_date(bl.location_id);
  if (select count(*) from public.bookings b join public.persons pr on pr.id = b.person_id join public.contacts ct on ct.id = pr.contact_id
      where b.entity_id = bl.entity_id and b.source_kind = 'link' and ct.phone_e164 = v_phone
        and private.business_date(b.location_id, b.created_at) = v_today) >= 2 then
    perform private.fail('link_daily_limit');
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
      'provider_name', pv.name, 'location_name', l.name, 'organisation_name', e.name, 'name', pr.name,
      'template', private.setting_value(bl.entity_id, 'messages.booking_reference_template', b.location_id),
      'labels', private.public_labels(bl.entity_id, bl.location_id))
  into v_result
  from public.bookings b join public.providers pv on pv.id = b.provider_id join public.locations l on l.id = b.location_id
  join public.entities e on e.id = b.entity_id join public.persons pr on pr.id = b.person_id
  where b.id = v_id;
  return private.receipt_put(bl.entity_id, v_cid, 'link_confirm', v_result);
exception when sqlstate 'P0001' then
  if sqlerrm !~ '^QD:[a-z_]+$' or sqlerrm in ('QD:forbidden', 'QD:rate_limited', 'QD:client_event_id_required') then raise; end if;
  perform private.rate_hit('link_refused:' || coalesce(p_ip, '?'), 20, interval '1 hour');
  perform set_config('response.status', '400', true);
  return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm);
end;
$function$;
