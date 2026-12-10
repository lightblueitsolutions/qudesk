-- Currency as a regional default (owner request 2026-12-10; LBIT v5.0 §2.4, §3.4; D-0152).
-- QuDesk records no amounts, so the currency is display-only: an organisation default and an
-- optional per-location override (NULL = inherit), ready for any figure that needs one.

alter table public.entities
  add column default_currency text not null default 'INR' check (default_currency ~ '^[A-Z]{3}$');
alter table public.locations
  add column currency text check (currency is null or currency ~ '^[A-Z]{3}$');

create or replace function public.update_organisation(p_client_event_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('settings.manage');
  v_prior jsonb;
  e public.entities;
  v_format text;
  v_width int;
  v_codes jsonb := '[]'::jsonb;
  r record;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'update_organisation');
  if v_prior is not null then return v_prior; end if;
  select * into e from public.entities where id = v_entity for update;
  if p ? 'default_time_zone' and not private.valid_time_zone(p ->> 'default_time_zone') then perform private.fail('invalid_time_zone'); end if;
  if p ? 'support_name' and char_length(btrim(coalesce(p ->> 'support_name', ''))) not between 2 and 120 then perform private.fail('support_required'); end if;
  if p ? 'support_email' and private.clean_email(p ->> 'support_email') is null then perform private.fail('support_required'); end if;
  if p ? 'support_phone' and private.clean_phone(p ->> 'support_phone') is null then perform private.fail('support_required'); end if;
  if p ? 'address_line1' and nullif(btrim(p ->> 'address_line1'), '') is null then perform private.fail('address_required'); end if;
  if p ? 'city' and nullif(btrim(p ->> 'city'), '') is null then perform private.fail('address_required'); end if;

  v_format := coalesce(nullif(p ->> 'location_id_format', ''), e.location_id_format);
  v_width := coalesce(nullif(p ->> 'location_id_width', '')::int, e.location_id_width);
  if v_format not in ('numeric', 'letters', 'alphanumeric') then perform private.fail('invalid_setting', 'location_id_format'); end if;
  if v_width not between 2 and 6 then perform private.fail('invalid_setting', 'location_id_width'); end if;

  if v_format <> e.location_id_format or v_width <> e.location_id_width then
    -- Existing IDs move to the new format: numbers are re-padded, anything else is kept as is.
    for r in
      select l.id, l.location_code as old_code,
        case when v_format = 'numeric' and l.location_code ~ '^[0-9]+$'
               and char_length((l.location_code::bigint)::text) <= v_width
             then lpad((l.location_code::bigint)::text, v_width, '0')
             else l.location_code end as new_code
      from public.locations l where l.entity_id = v_entity and l.deleted_at is null
    loop
      if not private.location_code_ok(v_format, v_width, r.new_code) then perform private.fail('location_codes_dont_fit'); end if;
      v_codes := v_codes || jsonb_build_object('id', r.id, 'from', r.old_code, 'to', r.new_code);
    end loop;
    if (select count(*) <> count(distinct c ->> 'to') from jsonb_array_elements(v_codes) c) then
      perform private.fail('location_code_taken');
    end if;
    for r in select c ->> 'id' as id, c ->> 'from' as old_code, c ->> 'to' as new_code from jsonb_array_elements(v_codes) c
      where c ->> 'from' <> c ->> 'to'
    loop
      update public.locations set location_code = r.new_code where id = r.id::uuid;
      perform private.audit(v_entity, 'locations.updated', 'location', r.id,
        jsonb_build_object('location_code', jsonb_build_object('from', r.old_code, 'to', r.new_code), 'reason', 'location_id_format'), r.id::uuid);
    end loop;
  end if;

  update public.entities set
    name = coalesce(nullif(btrim(p ->> 'name'), ''), name),
    location_word = coalesce(nullif(btrim(p ->> 'location_word'), ''), location_word),
    location_word_plural = coalesce(nullif(btrim(p ->> 'location_word_plural'), ''), location_word_plural),
    location_id_format = v_format,
    location_id_width = v_width,
    default_country = coalesce(nullif(p ->> 'default_country', ''), default_country),
    default_country_code = coalesce(nullif(p ->> 'default_country_code', ''), default_country_code),
    default_time_zone = coalesce(nullif(p ->> 'default_time_zone', ''), default_time_zone),
    default_time_format = coalesce(nullif(p ->> 'default_time_format', ''), default_time_format),
    default_date_format = coalesce(nullif(p ->> 'default_date_format', ''), default_date_format),
    theme_colour = case when p ? 'theme_colour' then nullif(p ->> 'theme_colour', '') else theme_colour end,
    default_region = case when p ? 'default_region' then nullif(btrim(p ->> 'default_region'), '') else default_region end,
    default_currency = coalesce(nullif(upper(btrim(p ->> 'default_currency')), ''), default_currency),
    support_name = case when p ? 'support_name' then btrim(p ->> 'support_name') else support_name end,
    support_email = case when p ? 'support_email' then private.clean_email(p ->> 'support_email') else support_email end,
    support_phone = case when p ? 'support_phone' then private.clean_phone(p ->> 'support_phone') else support_phone end,
    address_line1 = case when p ? 'address_line1' then nullif(btrim(p ->> 'address_line1'), '') else address_line1 end,
    address_line2 = case when p ? 'address_line2' then nullif(btrim(p ->> 'address_line2'), '') else address_line2 end,
    address_line3 = case when p ? 'address_line3' then nullif(btrim(p ->> 'address_line3'), '') else address_line3 end,
    city = case when p ? 'city' then nullif(btrim(p ->> 'city'), '') else city end,
    region = case when p ? 'region' then nullif(btrim(p ->> 'region'), '') else region end,
    postal_code = case when p ? 'postal_code' then nullif(btrim(p ->> 'postal_code'), '') else postal_code end,
    address_country = case when p ? 'address_country' then nullif(p ->> 'address_country', '') else address_country end
  where id = v_entity;
  perform private.audit(v_entity, 'organisations.updated', 'entity', v_entity::text,
    jsonb_build_object('changed', (select jsonb_agg(k) from jsonb_object_keys(p) k))
      || jsonb_build_object('values', p - array['support_name', 'support_email', 'support_phone']));
  return private.receipt_put(v_entity, p_client_event_id, 'update_organisation', jsonb_build_object('ok', true));
end;
$$;

create or replace function public.update_location(p_client_event_id uuid, p_location_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_location(p_location_id);
  v_prior jsonb;
  v_regional boolean := p ?| array['country', 'country_code', 'time_zone', 'time_format', 'date_format', 'currency'];
  v_other boolean := p ?| array['name', 'location_code', 'day_start_hour', 'token_start', 'address_line1', 'address_line2', 'city', 'region', 'postal_code', 'address_country', 'phone', 'local_name', 'short_name', 'email', 'head_user_id', 'address_line3'];
  v_phone text;
  v_code text := upper(btrim(coalesce(p ->> 'location_code', '')));
  e public.entities;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'update_location');
  if v_prior is not null then return v_prior; end if;
  if v_regional and not private.has_permission('settings.location_regional.manage') then
    perform private.fail('forbidden', 'settings.location_regional.manage');
  end if;
  if v_other and not private.has_permission('locations.manage') then perform private.fail('forbidden', 'locations.manage'); end if;
  if nullif(p ->> 'time_zone', '') is not null and not private.valid_time_zone(p ->> 'time_zone') then perform private.fail('invalid_time_zone'); end if;
  -- v4.1 §3.3: contact number and email are required whenever the form sends them.
  if p ? 'phone' then
    v_phone := private.clean_phone(p ->> 'phone');
    if v_phone is null then perform private.fail('location_contact_required'); end if;
  end if;
  if p ? 'email' and private.clean_email(p ->> 'email') is null then perform private.fail('location_contact_required'); end if;
  if nullif(p ->> 'head_user_id', '') is not null then perform private.check_location_head(v_entity, (p ->> 'head_user_id')::uuid); end if;
  if v_code <> '' then
    select * into e from public.entities where id = v_entity;
    if not private.location_code_ok(e.location_id_format, e.location_id_width, v_code) then perform private.fail('invalid_location_code'); end if;
    if exists (select 1 from public.locations l where l.entity_id = v_entity and l.location_code = v_code and l.id <> p_location_id and l.deleted_at is null) then
      perform private.fail('location_code_taken');
    end if;
  end if;
  update public.locations set
    name = coalesce(nullif(btrim(p ->> 'name'), ''), name),
    location_code = coalesce(nullif(v_code, ''), location_code),
    country = case when p ? 'country' then nullif(p ->> 'country', '') else country end,
    country_code = case when p ? 'country_code' then nullif(p ->> 'country_code', '') else country_code end,
    time_zone = case when p ? 'time_zone' then nullif(p ->> 'time_zone', '') else time_zone end,
    currency = case when p ? 'currency' then nullif(upper(btrim(p ->> 'currency')), '') else currency end,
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
    local_name = case when p ? 'local_name' then nullif(btrim(p ->> 'local_name'), '') else local_name end,
    short_name = case when p ? 'short_name' then nullif(btrim(p ->> 'short_name'), '') else short_name end,
    email = case when p ? 'email' then private.clean_email(p ->> 'email') else email end,
    head_user_id = case when p ? 'head_user_id' then nullif(p ->> 'head_user_id', '')::uuid else head_user_id end,
    address_line3 = case when p ? 'address_line3' then nullif(btrim(p ->> 'address_line3'), '') else address_line3 end
  where id = p_location_id and entity_id = v_entity;
  perform private.audit(v_entity, 'locations.updated', 'location', p_location_id::text,
    (p - array['phone', 'email']) || case when p ? 'phone' then jsonb_build_object('phone_changed', true) else '{}'::jsonb end
      || case when p ? 'email' then jsonb_build_object('email_changed', true) else '{}'::jsonb end, p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'update_location', jsonb_build_object('ok', true));
end;
$$;
