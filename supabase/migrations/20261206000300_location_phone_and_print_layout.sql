-- Owner request (D-0125): every print carries the location's contact number, and the token
-- shows when the visit was booked for. The contact number is the business's own number,
-- typed by staff (never a visitor's), stored in E.164.

alter table public.locations
  add column phone text check (phone ~ '^\+[1-9][0-9]{6,14}$'),
  -- The location's name in a local language (for example Malayalam), for the receipt head.
  add column local_name text check (char_length(btrim(local_name)) between 1 and 120);

-- The organisation's own logo (entities.logo_path, unused until now) for the receipt head:
-- same "brand" bucket and path rule as location logos (D-0102). Public by unguessable URL.
alter table public.entities
  add constraint entities_logo_path_format check (logo_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp)$') not valid;

-- Records the organisation's uploaded logo, or removes it when p_storage_path is null.
-- Returns the replaced file's path so the server action can delete it from Storage.
create or replace function public.save_organisation_logo(p_client_event_id uuid, p_storage_path text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('settings.manage'); v_prior jsonb; v_old text;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_organisation_logo');
  if v_prior is not null then return v_prior; end if;
  if p_storage_path is not null and (p_storage_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp)$'
      or split_part(p_storage_path, '/', 1) <> v_entity::text) then
    perform private.fail('invalid_value');
  end if;
  select logo_path into v_old from public.entities where id = v_entity for update;
  update public.entities set logo_path = p_storage_path where id = v_entity;
  perform private.audit(v_entity, case when p_storage_path is null then 'organisations.logo_removed' else 'organisations.logo_changed' end,
    'entity', v_entity::text, '{}'::jsonb);
  return private.receipt_put(v_entity, p_client_event_id, 'save_organisation_logo',
    jsonb_build_object('ok', true, 'replaced_path', case when v_old is distinct from p_storage_path then v_old end));
end;
$$;
revoke all on function public.save_organisation_logo(uuid, text) from public, anon;
grant execute on function public.save_organisation_logo(uuid, text) to authenticated;

-- update_location gains `phone` (locations.manage). The audit row records that the
-- number changed, not the number itself (audit rows hold no phones, non-negotiable 12).
create or replace function public.update_location(p_client_event_id uuid, p_location_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_location(p_location_id);
  v_prior jsonb;
  v_regional boolean := p ?| array['country', 'country_code', 'time_zone', 'time_format', 'date_format'];
  v_other boolean := p ?| array['name', 'day_start_hour', 'token_start', 'address_line1', 'address_line2', 'city', 'region', 'postal_code', 'address_country', 'phone', 'local_name'];
  v_phone text;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'update_location');
  if v_prior is not null then return v_prior; end if;
  if v_regional and not private.has_permission('settings.location_regional.manage') then
    perform private.fail('forbidden', 'settings.location_regional.manage');
  end if;
  if v_other and not private.has_permission('locations.manage') then perform private.fail('forbidden', 'locations.manage'); end if;
  if nullif(p ->> 'time_zone', '') is not null and not private.valid_time_zone(p ->> 'time_zone') then perform private.fail('invalid_time_zone'); end if;
  if p ? 'phone' then v_phone := private.clean_phone(p ->> 'phone'); end if;
  update public.locations set
    name = coalesce(nullif(btrim(p ->> 'name'), ''), name),
    country = case when p ? 'country' then nullif(p ->> 'country', '') else country end,
    country_code = case when p ? 'country_code' then nullif(p ->> 'country_code', '') else country_code end,
    time_zone = case when p ? 'time_zone' then nullif(p ->> 'time_zone', '') else time_zone end,
    time_format = case when p ? 'time_format' then nullif(p ->> 'time_format', '') else time_format end,
    date_format = case when p ? 'date_format' then nullif(p ->> 'date_format', '') else date_format end,
    day_start_hour = coalesce((p ->> 'day_start_hour')::int, day_start_hour),
    token_start = coalesce((p ->> 'token_start')::int, token_start),
    address_line1 = case when p ? 'address_line1' then nullif(p ->> 'address_line1', '') else address_line1 end,
    address_line2 = case when p ? 'address_line2' then nullif(p ->> 'address_line2', '') else address_line2 end,
    city = case when p ? 'city' then nullif(p ->> 'city', '') else city end,
    region = case when p ? 'region' then nullif(p ->> 'region', '') else region end,
    postal_code = case when p ? 'postal_code' then nullif(p ->> 'postal_code', '') else postal_code end,
    address_country = coalesce(nullif(p ->> 'address_country', ''), address_country),
    phone = case when p ? 'phone' then v_phone else phone end,
    local_name = case when p ? 'local_name' then nullif(btrim(p ->> 'local_name'), '') else local_name end
  where id = p_location_id and entity_id = v_entity;
  perform private.audit(v_entity, 'locations.updated', 'location', p_location_id::text,
    (p - 'phone') || case when p ? 'phone' then jsonb_build_object('phone_changed', true) else '{}'::jsonb end, p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'update_location', jsonb_build_object('ok', true));
end;
$$;

-- The location's QR link code, made on first use when "QR code on all prints" is on.
create or replace function private.print_qr_code(p_entity uuid, p_location uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare v_code text;
begin
  if coalesce(private.setting_value(p_entity, 'print.qr_enabled', p_location), 'false'::jsonb) <> 'true'::jsonb then return null; end if;
  select code into v_code from public.qr_links where location_id = p_location;
  if v_code is null then
    insert into public.qr_links (entity_id, location_id, code) values (p_entity, p_location, lower(private.random_code(8)))
    on conflict (location_id) do nothing;
    select code into v_code from public.qr_links where location_id = p_location;
  end if;
  return v_code;
end;
$$;
revoke all on function private.print_qr_code(uuid, uuid) from public;

-- Everything a receipt head may show (D-0126); the location's token template decides which
-- lines print. The location's own details only: never visitor data.
create or replace function private.print_head(p_location uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'organisation_name', e.name, 'organisation_logo', e.logo_path, 'location_logo', l.logo_path,
    'location_name', l.name, 'local_name', l.local_name, 'address_line1', l.address_line1, 'address_line2', l.address_line2,
    'city', l.city, 'region', l.region, 'postal_code', l.postal_code, 'country', l.address_country, 'phone', l.phone)
  from public.locations l join public.entities e on e.id = l.entity_id where l.id = p_location
$$;
revoke all on function private.print_head(uuid) from public;

-- Token print: adds the booked shift's start and end, the location's contact number and time
-- zone. Still never a visitor's name or phone (non-negotiable 12).
create or replace function public.print_token(p_visit_id uuid, p_reprint boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('visits.view'); v public.visits; v_view jsonb; v_extra jsonb;
begin
  select * into v from public.visits where id = p_visit_id and entity_id = v_entity;
  if v.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(v.location_id);
  if p_reprint then
    if not private.has_permission('visits.reprint') then perform private.fail('forbidden', 'visits.reprint'); end if;
    perform private.audit(v_entity, 'visits.reprinted', 'visit', p_visit_id::text, '{}', v.location_id);
  end if;
  v_view := private.token_view(p_visit_id) - 'wa_phone' - 'template' - 'person_name';
  select jsonb_build_object(
    'booked_from', s.starts_at, 'booked_to', s.ends_at, 'booked_date', b.business_date,
    'location_phone', l.phone, 'time_zone', private.location_tz(v.location_id), 'head', private.print_head(v.location_id))
  into v_extra
  from public.locations l
  left join public.bookings b on b.id = v.booking_id
  left join public.shifts s on s.id = b.shift_id
  where l.id = v.location_id;
  return v_view || v_extra || jsonb_build_object(
    'fields', private.setting_value(v_entity, 'print.token_template', v.location_id),
    'shows_wait', coalesce(private.setting_value(v_entity, 'print.token_shows_wait', v.location_id), 'true'::jsonb),
    'qr_code', private.print_qr_code(v_entity, v.location_id));
end;
$$;

-- Pickup slip: adds the location's contact number and the location QR (05 #66 "on all prints").
create or replace function public.print_slip(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('orders.advance'); o public.pipeline_orders; v public.visits;
begin
  select * into o from public.pipeline_orders where id = p_order_id and entity_id = v_entity;
  if o.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(o.location_id);
  select * into v from public.visits where id = o.visit_id;
  return jsonb_build_object(
    'token', case v.token_series when 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
    'person_name', (select name from public.persons where id = v.person_id),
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
    'qr_code', private.print_qr_code(v_entity, o.location_id));
end;
$$;
