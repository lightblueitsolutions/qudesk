-- A visitor replies STOP to a message (03 section 14, 07 section 5; D-0443). The provider hands the reply to the
-- app, the app proves where it came from, and here it becomes a withdrawn consent. The words of a reply are
-- never stored.

-- When a reply last came in through this connection. Empty: nobody has shown yet that replies arrive.
alter table public.messaging_connections add column inbound_at timestamptz;
grant select (inbound_at) on public.messaging_connections to authenticated;

-- The consent text may promise STOP only while it is true for every channel a message can come by.
create function private.stop_works(p_entity uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(bool_and(inbound_at is not null), false) from public.messaging_connections where entity_id = p_entity and status = 'active'
$$;
revoke all on function private.stop_works(uuid) from public;

create function public.messaging_inbound(p_secret text, p_connection uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.check_server_secret(p_secret);
  return (select jsonb_build_object('channel', c.channel, 'provider', c.provider, 'encrypted_keys', c.encrypted_keys)
          from public.messaging_connections c where c.id = p_connection);
end;
$$;

create function public.messaging_reply(p_secret text, p_connection uuid, p_stops text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_entity uuid; v_channel text; v_contact uuid; v_n int := 0;
begin
  perform private.check_server_secret(p_secret);
  update public.messaging_connections set inbound_at = now() where id = p_connection returning entity_id, channel into v_entity, v_channel;
  if v_entity is null then return jsonb_build_object('ok', false); end if;
  -- Providers write a number with or without its country code and never with a plus.
  for v_contact in
    select distinct k.id from (select regexp_replace(s, '[^0-9]', '', 'g') d from unnest(p_stops[1:2000]) s) x
    join public.contacts k on k.entity_id = v_entity and k.identity_removed_at is null and k.phone_e164 in (
      '+' || x.d, (select e.default_country_code from public.entities e where e.id = v_entity) || ltrim(x.d, '0'))
    where char_length(x.d) between 7 and 15
    order by k.id
  loop
    if private.stopped_at(v_entity, v_contact) is null then
      insert into public.consents (entity_id, contact_id, given, channel, source, confirmed_at) values (v_entity, v_contact, false, 'messages', 'reply', clock_timestamp());
      perform private.audit(v_entity, 'messaging.stop_received', 'contact', v_contact::text, jsonb_build_object('channel', v_channel), null, 'system');
      v_n := v_n + 1;
    end if;
    update public.outbox set status = 'dropped', error = 'stopped' where contact_id = v_contact and status = 'pending' and kind <> 'link_code';
  end loop;
  return jsonb_build_object('ok', true, 'stopped', v_n);
end;
$$;
revoke all on function public.messaging_inbound(text, uuid), public.messaging_reply(text, uuid, text[]) from public;
grant execute on function public.messaging_inbound(text, uuid), public.messaging_reply(text, uuid, text[]) to anon;

-- Other keys can mean another account: that one has to show again that it hands replies on.
CREATE OR REPLACE FUNCTION public.save_messaging_connection(p_client_event_id uuid, p_channel text, p_provider text, p_encrypted_keys text, p_key_hint text, p_sender_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('messaging.manage'); v_prior jsonb; v_id uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_messaging_connection');
  if v_prior is not null then return v_prior; end if;
  if p_channel not in ('sms', 'whatsapp') then perform private.fail('invalid_value'); end if;
  if not ((p_channel = 'sms' and p_provider in ('msg91', 'test')) or (p_channel = 'whatsapp' and p_provider in ('whatsapp_cloud', 'test'))) then
    perform private.fail('invalid_value');
  end if;
  insert into public.messaging_connections (entity_id, channel, provider, encrypted_keys, key_hint, sender_id, status, created_by)
  values (v_entity, p_channel, p_provider, p_encrypted_keys, left(coalesce(p_key_hint, ''), 40), nullif(btrim(coalesce(p_sender_id, '')), ''), 'pending', (select auth.uid()))
  on conflict (entity_id, channel) do update set provider = excluded.provider, encrypted_keys = excluded.encrypted_keys,
    key_hint = excluded.key_hint, sender_id = excluded.sender_id, status = 'pending', verified_at = null, last_error = null, inbound_at = null
  returning id into v_id;
  perform private.audit(v_entity, 'messaging.connection_saved', 'messaging_connection', v_id::text,
    jsonb_build_object('channel', p_channel, 'provider', p_provider), null);
  return private.receipt_put(v_entity, p_client_event_id, 'save_messaging_connection', jsonb_build_object('id', v_id));
end;
$function$
;

-- A message for somebody who replied STOP stays in the log as not sent, so that staff see why.
CREATE OR REPLACE FUNCTION private.enqueue_message(p_entity uuid, p_location uuid, p_kind text, p_contact uuid, p_user uuid, p_visit uuid, p_booking uuid, p_order uuid, p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_channel text; v_id uuid; v_after timestamptz := now(); v_refused text;
begin
  v_channel := private.setting_value(p_entity, 'messages.channels') ->> p_kind;
  -- Staff alerts and one-time codes use any active connection unless a channel is chosen.
  if v_channel is null and p_kind in ('link_code', 'tv_offline') then
    v_channel := case when private.channel_active(p_entity, 'sms') then 'sms' when private.channel_active(p_entity, 'whatsapp') then 'whatsapp' end;
  end if;
  if v_channel is null or v_channel not in ('sms', 'whatsapp') or not private.channel_active(p_entity, v_channel) then return null; end if;
  if p_contact is not null and p_kind <> 'link_code' then
    v_refused := private.message_refused(p_entity, p_contact);
    if v_refused = 'no_consent' then return null; end if;
  end if;
  if p_kind = 'booking_confirmation' and p_location is not null then v_after := private.quiet_until(p_location); end if;
  insert into public.outbox (entity_id, location_id, kind, channel, language, contact_id, user_id, visit_id, booking_id, order_id, payload, send_after, status, error)
  values (p_entity, p_location, p_kind, v_channel, private.message_language(p_entity), p_contact, p_user, p_visit, p_booking, p_order,
          case when v_refused is null then coalesce(p_payload, '{}') else '{}' end, v_after, case when v_refused is null then 'pending' else 'dropped' end, v_refused)
  on conflict do nothing
  returning id into v_id;
  return case when v_refused is null then v_id end;
exception when others then
  raise warning 'enqueue_message % failed: %', p_kind, sqlstate;
  return null;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.desk_contact_lookup(p_location_id uuid, p_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_any_permission(array['bookings.create', 'visits.create', 'visits.walk_in']); v_phone text := private.clean_phone(p_phone); v_contact uuid;
begin
  perform private.require_location(p_location_id);
  select id into v_contact from public.contacts where entity_id = v_entity and phone_e164 = v_phone and identity_removed_at is null;
  return jsonb_build_object('contact_id', v_contact, 'stopped_at', private.stopped_at(v_entity, v_contact), 'stop_works', private.stop_works(v_entity), 'phone', private.phone_for_viewer(v_phone, p_location_id),
    'persons', coalesce((
      select jsonb_agg(jsonb_build_object('id', pr.id, 'name', pr.name, 'last_date', lb.business_date, 'last_provider', pv.name) order by lb.business_date desc nulls last, pr.created_at)
      from public.persons pr
      left join lateral (select b.business_date, b.provider_id from public.bookings b where b.person_id = pr.id
        and coalesce(b.outcome, '') not in ('cancelled', 'moved') order by b.business_date desc limit 1) lb on true
      left join public.providers pv on pv.id = lb.provider_id
      where pr.contact_id = v_contact and pr.identity_removed_at is null and private.allowed_at('contacts.view', p_location_id)), '[]'::jsonb));
end;
$function$
;

-- On the public link anybody can type anybody's number. A tick there counts, unless the owner of that number
-- replied STOP: then only somebody who proved with a one-time code that the number is theirs can say yes again.
create function private.link_consent_counts(p_entity uuid, p_contact uuid, p_proven boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_proven or private.stopped_at(p_entity, p_contact) is null
$$;
revoke all on function private.link_consent_counts(uuid, uuid, boolean) from public;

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
  if v_contact is not null and coalesce((p ->> 'consent')::boolean, false) and private.link_consent_counts(bl.entity_id, v_contact, v_verified is not null) then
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
$function$
;

CREATE OR REPLACE FUNCTION public.link_meta(p_secret text, p_slug text, p_code text, p_ip text)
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
  if private.long_code_hash(btrim(coalesce(p_code, ''))) is null and private.wrong_code_blocked('link', p_ip) then return jsonb_build_object('ok', false, 'reason', 'rate_limited'); end if;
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
      'require_code', private.link_requires_code(bl.entity_id), 'stop_works', private.stop_works(bl.entity_id),
      'country_code', private.setting_value(bl.entity_id, 'regional.country_code', bl.location_id),
      'today', v_today,
      'dates', coalesce((select jsonb_agg(distinct s.business_date order by s.business_date) from public.shifts s
        where s.location_id = bl.location_id and s.status = 'active' and s.business_date between v_today and v_today + 30
          and (bl.provider_id is null or s.provider_id = bl.provider_id)
          and coalesce(s.online_cap, 1) > 0 and not private.shift_too_late(s)), '[]'::jsonb),
      'labels', private.public_labels(bl.entity_id, bl.location_id))
    from public.entities e join public.locations l on l.id = bl.location_id where e.id = bl.entity_id);
end;
$function$
;
