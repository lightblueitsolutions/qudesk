-- v6.1 §1.6 with the owner's exception (D-0191): "Short printed QR and booking codes: keep, but
-- make sure each expires and has a wrong-attempt limit." (D-0196)
--
-- Booking links (/b/<organisation>/<code>, 5-character code):
--   * every link now has an expiry date, at most 2 years ahead. New links default to one year;
--     existing links get one year from today. An expired link reads as closed, like a link that
--     is off. Settings, Booking links shows the date and lets you change it.
--   * wrong codes are counted per IP: after 10 wrong codes in 15 minutes the IP is refused, even
--     for a right code, until the 15 minutes pass. The one-time SMS codes keep their own limit
--     (3 wrong tries, 10 minutes).
-- QR short links on prints (/q/<code>, 8 characters):
--   * each code lives 30 days. A print uses the current code only while it has more than a day
--     left; then a new code is made, and the old one keeps working to its own end, so a {token}
--     printed yesterday still opens.
--   * the redirect now goes through the app's server with the server secret, which passes the
--     visitor's IP; after 10 wrong codes in 15 minutes the IP is refused. The old anon qr_open is
--     removed.

-- ---------------------------------------------------------------- wrong-code counter
-- Counts a wrong code for an IP in the current fixed 15-minute window, and reads whether the IP
-- is blocked. Uses the existing private.rate_limits table (cleaned by its own job).
create or replace function private.wrong_code_blocked(p_kind text, p_ip text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_start timestamptz := to_timestamp(floor(extract(epoch from now()) / 900) * 900);
begin
  return coalesce((select hits >= 10 from private.rate_limits
                   where bucket = 'wrong_' || p_kind || ':' || coalesce(p_ip, '?') and window_start = v_start), false);
end;
$$;

create or replace function private.wrong_code_hit(p_kind text, p_ip text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.rate_hit('wrong_' || p_kind || ':' || coalesce(p_ip, '?'), 10, interval '15 minutes');
end;
$$;
revoke all on function private.wrong_code_blocked(text, text), private.wrong_code_hit(text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- booking link expiry
alter table public.booking_links add column if not exists expires_at timestamptz;
update public.booking_links set expires_at = now() + interval '1 year' where expires_at is null;
alter table public.booking_links alter column expires_at set default now() + interval '1 year';
alter table public.booking_links alter column expires_at set not null;

create or replace function private.open_link(p_slug text, p_code text)
returns public.booking_links
language sql
stable
security definer
set search_path = ''
as $$
  select bl.* from public.booking_links bl
  join public.entities e on e.id = bl.entity_id
  join public.locations l on l.id = bl.location_id
  where e.slug = lower(btrim(coalesce(p_slug, ''))) and bl.code = btrim(coalesce(p_code, ''))
    and bl.active and bl.deleted_at is null and bl.expires_at > now() and l.deleted_at is null and e.status = 'active'
  limit 1
$$;

-- open_link with the wrong-code limit: a blocked IP gets nothing; a code that matches no link
-- at all counts as wrong. (A real link that is off or expired is not a guess, so it does not count.)
create or replace function private.open_link_checked(p_slug text, p_code text, p_ip text)
returns public.booking_links
language plpgsql
security definer
set search_path = ''
as $$
declare bl public.booking_links;
begin
  if private.wrong_code_blocked('link', p_ip) then return null; end if;
  bl := private.open_link(p_slug, p_code);
  if bl.id is null and not exists (
      select 1 from public.booking_links x join public.entities e on e.id = x.entity_id
      where e.slug = lower(btrim(coalesce(p_slug, ''))) and x.code = btrim(coalesce(p_code, ''))) then
    perform private.wrong_code_hit('link', p_ip);
  end if;
  return bl;
end;
$$;
revoke all on function private.open_link(text, text), private.open_link_checked(text, text, text) from public, anon, authenticated;

-- The five public link functions, unchanged except that they use open_link_checked; link_meta
-- also answers rate_limited to a blocked IP so the page says "Too many tries".

CREATE OR REPLACE FUNCTION public.link_meta(p_secret text, p_slug text, p_code text, p_ip text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare bl public.booking_links; v_today date;
begin
  perform private.check_server_secret(p_secret);
  if not private.rate_hit('link_page:' || coalesce(p_ip, '?'), 20, interval '1 minute') then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  if private.wrong_code_blocked('link', p_ip) then return jsonb_build_object('ok', false, 'reason', 'rate_limited'); end if;
  bl := private.open_link_checked(p_slug, p_code, p_ip);
  if bl.id is null then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;
  v_today := private.business_date(bl.location_id);
  return (
    select jsonb_build_object('ok', true,
      'organisation_name', e.name, 'location_name', l.name,
      'time_zone', private.location_tz(l.id),
      'time_format', coalesce(l.time_format, e.default_time_format),
      'provider', case when bl.provider_id is not null then (select jsonb_build_object('id', pv.id, 'name', pv.name) from public.providers pv where pv.id = bl.provider_id) end,
      'require_code', private.link_requires_code(bl.entity_id),
      'country_code', private.setting_value(bl.entity_id, 'regional.country_code', bl.location_id),
      'today', v_today,
      'dates', coalesce((select jsonb_agg(distinct s.business_date order by s.business_date) from public.shifts s
        where s.location_id = bl.location_id and s.status = 'active' and s.business_date between v_today and v_today + 30
          and (bl.provider_id is null or s.provider_id = bl.provider_id)
          and coalesce(s.online_cap, 1) > 0), '[]'::jsonb),
      'labels', private.public_labels(bl.entity_id, bl.location_id))
    from public.entities e join public.locations l on l.id = bl.location_id where e.id = bl.entity_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.link_day(p_secret text, p_slug text, p_code text, p_date date, p_ip text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare bl public.booking_links;
begin
  perform private.check_server_secret(p_secret);
  if not private.rate_hit('link_read:' || coalesce(p_ip, '?'), 60, interval '1 minute') then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  bl := private.open_link_checked(p_slug, p_code, p_ip);
  if bl.id is null then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;
  if p_date is null or p_date < private.business_date(bl.location_id) then return jsonb_build_object('ok', true, 'shifts', '[]'::jsonb); end if;
  return jsonb_build_object('ok', true,
    'buffer_minutes', coalesce((private.setting_value(bl.entity_id, 'booking.same_day_buffer_minutes', bl.location_id) #>> '{}')::int, 30),
    'shifts', coalesce((select jsonb_agg(jsonb_build_object(
        'shift_id', s.id, 'provider_id', s.provider_id, 'provider_name', pv.name, 'starts_at', s.starts_at, 'ends_at', s.ends_at,
        'places_left', private.link_places_left(s), 'inputs', private.bracket_inputs(s.id)) order by pv.name, s.starts_at)
      from public.shifts s join public.providers pv on pv.id = s.provider_id
      where s.location_id = bl.location_id and s.business_date = p_date and s.status = 'active'
        and (bl.provider_id is null or s.provider_id = bl.provider_id)), '[]'::jsonb));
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
  v_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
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

CREATE OR REPLACE FUNCTION public.link_verify_code(p_secret text, p_slug text, p_code text, p_phone text, p_otp text, p_ip text)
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
  if not private.rate_hit('link_verify_ip:' || coalesce(p_ip, '?'), 30, interval '15 minutes') then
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
  if bl.id is null then perform private.fail('link_closed'); end if;
  begin v_cid := (p ->> 'client_event_id')::uuid; exception when others then perform private.fail('client_event_id_required'); end;
  v_prior := private.receipt_get(bl.entity_id, v_cid, 'link_confirm');
  if v_prior is not null then return v_prior; end if;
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
end;
$function$;

-- save_booking_link takes `expires_on` (a date in the {location}'s zone; the link closes at the
-- end of that day): tomorrow at the earliest, two years ahead at the latest.

CREATE OR REPLACE FUNCTION public.save_booking_link(p_client_event_id uuid, p_location_id uuid, p_link_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := private.require_permission('booking_links.manage');
  v_prior jsonb;
  v_id uuid := p_link_id;
  v_label text := btrim(coalesce(p ->> 'label', ''));
  v_provider uuid := nullif(p ->> 'provider_id', '')::uuid;
  v_active boolean := coalesce((p ->> 'active')::boolean, false);
  v_code text;
  v_tz text := private.location_tz(p_location_id);
  v_on date;
  v_expires timestamptz;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_booking_link');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  if char_length(v_label) not between 1 and 60 then perform private.fail('invalid_name'); end if;
  if v_provider is not null and not exists (select 1 from public.provider_locations pl join public.providers pr on pr.id = pl.provider_id
      where pl.provider_id = v_provider and pl.location_id = p_location_id and pr.deleted_at is null) then
    perform private.fail('invalid_provider');
  end if;
  -- Expiry date (D-0196): optional on edit, defaults to a year on create.
  if nullif(p ->> 'expires_on', '') is not null then
    begin v_on := (p ->> 'expires_on')::date; exception when others then perform private.fail('invalid_expiry'); end;
    if v_on <= (now() at time zone v_tz)::date or v_on > (now() at time zone v_tz)::date + 730 then perform private.fail('invalid_expiry'); end if;
    v_expires := ((v_on + 1)::timestamp at time zone v_tz);
  end if;
  if v_id is null then
    loop
      v_code := private.random_code(5);
      exit when not exists (select 1 from public.booking_links where code = v_code);
    end loop;
    insert into public.booking_links (entity_id, location_id, provider_id, label, code, active, expires_at)
    values (v_entity, p_location_id, v_provider, v_label, v_code, v_active, coalesce(v_expires, now() + interval '1 year')) returning id into v_id;
  else
    if private.record_location('booking_links', v_id) <> p_location_id then perform private.fail('not_found'); end if;
    update public.booking_links set label = v_label, provider_id = v_provider, active = v_active, expires_at = coalesce(v_expires, expires_at)
      where id = v_id returning code into v_code;
  end if;
  perform private.audit(v_entity, case when p_link_id is null then 'booking_links.created' else 'booking_links.updated' end, 'booking_link', v_id::text,
    jsonb_build_object('label', v_label, 'provider_id', v_provider, 'active', v_active, 'expires_on', v_on), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'save_booking_link', jsonb_build_object('id', v_id, 'code', v_code));
end;
$function$;


-- ---------------------------------------------------------------- QR short links
alter table public.qr_links add column if not exists expires_at timestamptz;
alter table public.qr_links add column if not exists previous_code text check (previous_code ~ '^[a-z0-9]{8}$');
alter table public.qr_links add column if not exists previous_expires_at timestamptz;
update public.qr_links set expires_at = now() + interval '30 days' where expires_at is null;
alter table public.qr_links alter column expires_at set default now() + interval '30 days';
alter table public.qr_links alter column expires_at set not null;
create unique index if not exists qr_links_previous_code_uq on public.qr_links (previous_code) where previous_code is not null;

-- The code to print: the current one while it has more than a day left, else a new one (the
-- old one stays valid to its own end).
create or replace function private.print_qr_code(p_entity uuid, p_location uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare q public.qr_links; v_new text;
begin
  if coalesce(private.setting_value(p_entity, 'print.qr_enabled', p_location), 'false'::jsonb) <> 'true'::jsonb then return null; end if;
  select * into q from public.qr_links where location_id = p_location;
  if q.id is not null and q.expires_at > now() + interval '1 day' then return q.code; end if;
  loop
    v_new := lower(private.random_code(8));
    exit when not exists (select 1 from public.qr_links where code = v_new or previous_code = v_new);
  end loop;
  if q.id is null then
    insert into public.qr_links (entity_id, location_id, code) values (p_entity, p_location, v_new)
    on conflict (location_id) do nothing;
  else
    update public.qr_links set previous_code = code, previous_expires_at = expires_at, code = v_new, expires_at = now() + interval '30 days'
    where id = q.id and expires_at <= now() + interval '1 day';
  end if;
  return (select code from public.qr_links where location_id = p_location);
end;
$$;
revoke all on function private.print_qr_code(uuid, uuid) from public, anon, authenticated;

drop function if exists public.qr_open(text);

-- Public QR redirect, called by the app's server with the server secret and the visitor's IP:
-- counts the scan per {location} per day and returns the tenant's link.
create or replace function public.qr_open(p_secret text, p_code text, p_ip text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare l public.qr_links; v_dest text;
begin
  perform private.check_server_secret(p_secret);
  if private.wrong_code_blocked('qr', p_ip) then return null; end if;
  if coalesce(p_code, '') !~ '^[a-z0-9]{8}$' then perform private.wrong_code_hit('qr', p_ip); return null; end if;
  select * into l from public.qr_links
  where (code = p_code and expires_at > now()) or (previous_code = p_code and previous_expires_at > now())
  limit 1;
  if l.id is null then perform private.wrong_code_hit('qr', p_ip); return null; end if;
  v_dest := private.setting_value(l.entity_id, 'print.qr_destination', l.location_id) #>> '{}';
  if v_dest is null or v_dest !~ '^https://' then return null; end if;
  insert into public.qr_scans (entity_id, location_id, business_date, scans) values (l.entity_id, l.location_id, private.business_date(l.location_id), 1)
  on conflict (location_id, business_date) do update set scans = public.qr_scans.scans + 1;
  return v_dest;
end;
$$;
revoke all on function public.qr_open(text, text, text) from public;
grant execute on function public.qr_open(text, text, text) to anon, authenticated;
