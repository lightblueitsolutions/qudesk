-- Public booking links (03 §4): the pages a visitor opens from /b/<organisation slug>/<link code>.
-- The browser never calls these: the app's server does, with the server secret, after its
-- own checks (Turnstile on Confirm). Spam guards are fixed (05 §3): 20 page loads a minute
-- and 5 confirmations an hour per IP, 2 link bookings per mobile per day, the shift's own
-- online cap. Without a verified one-time code no name under a mobile is ever returned.

-- ---------------------------------------------------------------- one-time codes
create table private.link_codes (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  link_id uuid not null references public.booking_links (id),
  phone text not null check (phone ~ '^\+[1-9][0-9]{6,14}$'),
  code_hash text not null,
  wrong_tries int not null default 0,
  expires_at timestamptz not null,
  verified_at timestamptz,
  token_hash text,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index link_codes_lookup_idx on private.link_codes (entity_id, phone, created_at desc);
create index link_codes_created_idx on private.link_codes (created_at);
create trigger link_codes_updated_at before update on private.link_codes for each row execute function private.set_updated_at();
alter table private.link_codes enable row level security;

-- The organisation's and location's word overrides, for public pages.
create or replace function private.public_labels(p_entity uuid, p_location uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'organisation', (select jsonb_object_agg(lb.key, jsonb_build_object('singular', lb.singular, 'plural', lb.plural)) from public.labels lb
                     where lb.entity_id = p_entity and lb.location_id is null and lb.language = 'en'),
    'location', (select jsonb_object_agg(lb.key, jsonb_build_object('singular', lb.singular, 'plural', lb.plural)) from public.labels lb
                 where lb.entity_id = p_entity and lb.location_id = p_location and lb.language = 'en'))
$$;

-- The live link for a slug and code, or nothing: inactive links, deleted links, deleted
-- locations and suspended organisations all read as closed.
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
    and bl.active and bl.deleted_at is null and l.deleted_at is null and e.status = 'active'
  limit 1
$$;

-- #65 is on and a channel can carry the code.
create or replace function private.link_requires_code(p_entity uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.setting_value(p_entity, 'booking_links.require_code') = 'true'::jsonb, false)
     and private.has_messaging_connection(p_entity)
$$;

-- Online places left on a shift: the online cap and the pre-book cap, whichever is
-- tighter; null when neither is set.
create or replace function private.link_places_left(s public.shifts)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when s.online_cap is null and s.prebook_cap is null then null
    else greatest(0, least(
      coalesce(s.online_cap - private.shift_booked_count(s.id, 'link'), 2147483647),
      coalesce(s.prebook_cap - private.shift_booked_count(s.id), 2147483647)))
  end
$$;

-- ---------------------------------------------------------------- page data
create or replace function public.link_meta(p_secret text, p_slug text, p_code text, p_ip text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare bl public.booking_links; v_today date;
begin
  perform private.check_server_secret(p_secret);
  if not private.rate_hit('link_page:' || coalesce(p_ip, '?'), 20, interval '1 minute') then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  bl := private.open_link(p_slug, p_code);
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
$$;

-- Providers on a date with online places left, and each shift's bracket inputs. The app's
-- server turns the inputs into colours; counts never reach the browser (03 §4 step 6).
create or replace function public.link_day(p_secret text, p_slug text, p_code text, p_date date, p_ip text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare bl public.booking_links;
begin
  perform private.check_server_secret(p_secret);
  if not private.rate_hit('link_read:' || coalesce(p_ip, '?'), 60, interval '1 minute') then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  bl := private.open_link(p_slug, p_code);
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
$$;

-- ---------------------------------------------------------------- one-time code
-- Six digits, 10 minutes, 3 wrong tries; 3 sends per mobile per 15 minutes. The answer is
-- the same whether or not the mobile is known.
create or replace function public.link_request_code(p_secret text, p_slug text, p_code text, p_phone text, p_ip text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare bl public.booking_links; v_phone text; v_code text; v_id uuid; v_out uuid;
begin
  perform private.check_server_secret(p_secret);
  bl := private.open_link(p_slug, p_code);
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
$$;

-- A right code returns a token for Confirm and the names already under the number.
create or replace function public.link_verify_code(p_secret text, p_slug text, p_code text, p_phone text, p_otp text, p_ip text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare bl public.booking_links; v_phone text; c private.link_codes; v_token text;
begin
  perform private.check_server_secret(p_secret);
  bl := private.open_link(p_slug, p_code);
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
$$;

-- ---------------------------------------------------------------- confirm
-- p: client_event_id, phone, name | person_id (needs a verified code), shift_id,
-- bracket_start, consent, token (when #65 is on).
create or replace function public.link_confirm(p_secret text, p_slug text, p_code text, p jsonb, p_ip text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
  bl := private.open_link(p_slug, p_code);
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
$$;

-- ---------------------------------------------------------------- retention
-- Codes are kept a day for rate checks, then removed.
create or replace function private.job_link_codes_cleanup()
returns int
language sql
security definer
set search_path = ''
as $$
  with d as (delete from private.link_codes where created_at < now() - interval '1 day' returning 1) select count(*)::int from d
$$;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('qudesk-link-codes', '17 * * * *', 'select private.job_link_codes_cleanup()');
  end if;
end $$;

-- ---------------------------------------------------------------- grants
revoke all on function private.public_labels(uuid, uuid), private.open_link(text, text), private.link_requires_code(uuid),
  private.link_places_left(public.shifts), private.job_link_codes_cleanup() from public, anon, authenticated;
revoke all on function public.link_meta(text, text, text, text), public.link_day(text, text, text, date, text),
  public.link_request_code(text, text, text, text, text), public.link_verify_code(text, text, text, text, text, text),
  public.link_confirm(text, text, text, jsonb, text) from public;
-- Each checks the server secret first; the app's server calls them with the anon key.
grant execute on function public.link_meta(text, text, text, text), public.link_day(text, text, text, date, text),
  public.link_request_code(text, text, text, text, text), public.link_verify_code(text, text, text, text, text, text),
  public.link_confirm(text, text, text, jsonb, text) to anon, authenticated;
