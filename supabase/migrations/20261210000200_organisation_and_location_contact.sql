-- Organisation profile and location contact fields from LBIT General Instructions v4.1
-- §2.3, §2.4, §3.3 and §12.5 (owner-approved audit items 7 to 9; decision-log D-0145).
--
-- Organisation: support name, email and number (who staff and visitors contact for help),
-- the registered address (three lines, city, state, postal code, country) and a default
-- state. Location: contact email, location head (a user of the organisation) and a third
-- address line. Columns are nullable so existing records stay valid; the screens require
-- them on the next save and the first sign-in setup asks for anything missing.
--
-- State is stored as an ISO 3166-2 code (for example IN-KL) where QuDesk has the country's
-- list, else as text. Existing Indian state names are converted below.
-- Support details are staff contact data: audit rows record that they changed, never the
-- values (spec 07 §3.11, non-negotiable 12).

alter table public.entities
  add column support_name text check (support_name is null or char_length(btrim(support_name)) between 2 and 120),
  add column support_email text check (support_email is null or support_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  add column support_phone text check (support_phone is null or support_phone ~ '^\+[1-9][0-9]{6,14}$'),
  add column default_region text check (default_region is null or char_length(default_region) between 1 and 100),
  add column address_line1 text check (address_line1 is null or char_length(address_line1) <= 200),
  add column address_line2 text check (address_line2 is null or char_length(address_line2) <= 200),
  add column address_line3 text check (address_line3 is null or char_length(address_line3) <= 200),
  add column city text check (city is null or char_length(city) <= 100),
  add column region text check (region is null or char_length(region) <= 100),
  add column postal_code text check (postal_code is null or char_length(postal_code) <= 20),
  add column address_country char(2) check (address_country is null or address_country ~ '^[A-Z]{2}$');

alter table public.locations
  add column email text check (email is null or email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  add column head_user_id uuid references public.users (id),
  add column address_line3 text check (address_line3 is null or char_length(address_line3) <= 200);
create index locations_head_idx on public.locations (entity_id, head_user_id) where head_user_id is not null;

-- Indian state names typed so far become ISO 3166-2 codes.
update public.locations l set region = m.code
from (values
  ('andaman and nicobar islands', 'IN-AN'), ('andhra pradesh', 'IN-AP'), ('arunachal pradesh', 'IN-AR'), ('assam', 'IN-AS'),
  ('bihar', 'IN-BR'), ('chandigarh', 'IN-CH'), ('chhattisgarh', 'IN-CG'), ('delhi', 'IN-DL'), ('goa', 'IN-GA'),
  ('gujarat', 'IN-GJ'), ('haryana', 'IN-HR'), ('himachal pradesh', 'IN-HP'), ('jammu and kashmir', 'IN-JK'),
  ('jharkhand', 'IN-JH'), ('karnataka', 'IN-KA'), ('kerala', 'IN-KL'), ('keralam', 'IN-KL'), ('ladakh', 'IN-LA'),
  ('lakshadweep', 'IN-LD'), ('madhya pradesh', 'IN-MP'), ('maharashtra', 'IN-MH'), ('manipur', 'IN-MN'),
  ('meghalaya', 'IN-ML'), ('mizoram', 'IN-MZ'), ('nagaland', 'IN-NL'), ('odisha', 'IN-OD'), ('puducherry', 'IN-PY'),
  ('punjab', 'IN-PB'), ('rajasthan', 'IN-RJ'), ('sikkim', 'IN-SK'), ('tamil nadu', 'IN-TN'), ('telangana', 'IN-TS'),
  ('tripura', 'IN-TR'), ('uttar pradesh', 'IN-UP'), ('uttarakhand', 'IN-UK'), ('west bengal', 'IN-WB')
) as m(name, code)
where l.address_country = 'IN' and lower(btrim(l.region)) = m.name;

-- The location head must be an active or invited user of the same organisation.
create or replace function private.check_location_head(p_entity uuid, p_user uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_user is null then return null; end if;
  if not exists (select 1 from public.users u where u.id = p_user and u.entity_id = p_entity and u.status in ('active', 'invited')) then
    perform private.fail('invalid_location_head');
  end if;
  return p_user;
end;
$$;

create or replace function private.clean_email(p text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare v text := lower(nullif(btrim(coalesce(p, '')), ''));
begin
  if v is null then return null; end if;
  if v !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v) > 254 then perform private.fail('invalid_email'); end if;
  return v;
end;
$$;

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
  v_regional boolean := p ?| array['country', 'country_code', 'time_zone', 'time_format', 'date_format'];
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


-- A new location needs its contact number and email (v4.1 §3.3). Onboarding's first
-- location is created by private.insert_location directly; the first sign-in setup then
-- asks for them.
create or replace function public.create_location(p_client_event_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('locations.manage');
  v_prior jsonb;
  v_id uuid;
  v_phone text := private.clean_phone(p ->> 'phone');
  v_email text := private.clean_email(p ->> 'email');
  v_head uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'create_location');
  if v_prior is not null then return v_prior; end if;
  if not private.is_super_admin() then perform private.fail('forbidden', 'super_admin'); end if;
  if v_phone is null or v_email is null then perform private.fail('location_contact_required'); end if;
  v_head := private.check_location_head(v_entity, nullif(p ->> 'head_user_id', '')::uuid);
  v_id := private.insert_location(v_entity, p);
  update public.locations set phone = v_phone, email = v_email, head_user_id = v_head,
    address_line3 = nullif(btrim(p ->> 'address_line3'), ''),
    local_name = nullif(btrim(p ->> 'local_name'), ''), short_name = nullif(btrim(p ->> 'short_name'), '')
  where id = v_id;
  perform private.audit(v_entity, 'locations.created', 'location', v_id::text, p - array['phone', 'email'], v_id);
  return private.receipt_put(v_entity, p_client_event_id, 'create_location', jsonb_build_object('id', v_id));
end;
$$;

revoke all on function private.check_location_head(uuid, uuid), private.clean_email(text) from public, anon, authenticated;
