-- D-0291: the Location ID is free text of 1 to 15 capital letters, digits, "-" and "." (v8.1 3.6).
-- It only allows more: no ID that exists changes. entities.location_id_format and
-- location_id_width are no longer read; they stay so that nothing is dropped.
alter table public.locations drop constraint locations_location_code_check;
alter table public.locations add constraint locations_location_code_check check (location_code ~ '^[A-Z0-9.-]{1,15}$');
comment on column public.entities.location_id_format is 'No longer used (D-0291).';
comment on column public.entities.location_id_width is 'No longer used (D-0291).';

create or replace function private.location_code_ok(p_code text)
returns boolean language sql immutable set search_path = '' as $$ select coalesce(p_code ~ '^[A-Z0-9.-]{1,15}$', false) $$;
revoke all on function private.location_code_ok(text) from public;

-- The number after the highest one, as wide as the widest there is. Null when the IDs in use are not
-- numbers, or the next one would not fit: then it is typed.
create or replace function private.next_location_code(p_entity uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case when x.live = 0 then '01' when x.next is null or char_length(x.next::text) > 15 then null
    else lpad(x.next::text, greatest(x.width, char_length(x.next::text)), '0') end
  from (select count(*) filter (where l.deleted_at is null) live,
          max(l.location_code::bigint) filter (where l.location_code ~ '^[0-9]+$') + 1 as next,
          max(char_length(l.location_code)) filter (where l.location_code ~ '^[0-9]+$') as width
        from public.locations l where l.entity_id = p_entity) x
$$;

CREATE OR REPLACE FUNCTION private.insert_location(p_entity uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  e public.entities;
  v_code text;
  v_id uuid;
  v_tz text := nullif(p ->> 'time_zone', '');
begin
  select * into e from public.entities where id = p_entity;
  v_code := upper(btrim(coalesce(nullif(p ->> 'location_code', ''), private.next_location_code(p_entity), '')));
  if not private.location_code_ok(v_code) then
    perform private.fail('invalid_location_code');
  end if;
  if exists (select 1 from public.locations l where l.entity_id = p_entity and l.location_code = v_code and l.deleted_at is null) then
    perform private.fail('location_code_taken');
  end if;
  if v_tz is not null and not private.valid_time_zone(v_tz) then perform private.fail('invalid_time_zone'); end if;
  insert into public.locations (entity_id, location_code, name, country, country_code, time_zone, time_format, date_format,
    day_start_hour, token_start, address_line1, address_line2, city, region, postal_code, address_country)
  values (p_entity, v_code, btrim(p ->> 'name'), nullif(p ->> 'country', ''), nullif(p ->> 'country_code', ''), v_tz,
    nullif(p ->> 'time_format', ''), nullif(p ->> 'date_format', ''),
    coalesce((p ->> 'day_start_hour')::int, 4), coalesce((p ->> 'token_start')::int, 1),
    nullif(p ->> 'address_line1', ''), nullif(p ->> 'address_line2', ''), nullif(p ->> 'city', ''),
    nullif(p ->> 'region', ''), nullif(p ->> 'postal_code', ''),
    coalesce(nullif(p ->> 'address_country', ''), e.default_country))
  returning id into v_id;
  insert into public.halls (entity_id, location_id, name, seats, is_default) values (p_entity, v_id, null, 30, true);
  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_location(p_client_event_id uuid, p_location_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := private.require_location(p_location_id);
  v_prior jsonb;
  v_regional boolean := p ?| array['country', 'country_code', 'time_zone', 'time_format', 'date_format', 'currency'];
  v_other boolean := p ?| array['name', 'location_code', 'day_start_hour', 'token_start', 'address_line1', 'address_line2', 'city', 'region', 'postal_code', 'address_country', 'phone', 'local_name', 'short_name', 'email', 'head_user_id', 'address_line3'];
  v_phone text;
  v_code text := upper(btrim(coalesce(p ->> 'location_code', '')));
  v_old_code text;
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
  -- D-0292: the head it already has may stay, also after they left.
  if nullif(p ->> 'head_user_id', '') is not null and not exists (select 1 from public.locations l
      where l.id = p_location_id and l.entity_id = v_entity and l.head_user_id = (p ->> 'head_user_id')::uuid) then
    perform private.check_location_head(v_entity, (p ->> 'head_user_id')::uuid);
  end if;
  if v_code <> '' then
    if not private.location_code_ok(v_code) then perform private.fail('invalid_location_code'); end if;
    if exists (select 1 from public.locations l where l.entity_id = v_entity and l.location_code = v_code and l.id <> p_location_id and l.deleted_at is null) then
      perform private.fail('location_code_taken');
    end if;
  end if;
  select location_code into v_old_code from public.locations where id = p_location_id and entity_id = v_entity for update;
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
    (p - array['phone', 'email', 'location_code'])
      || case when v_code not in ('', v_old_code) then jsonb_build_object('location_code', jsonb_build_object('from', v_old_code, 'to', v_code)) else '{}'::jsonb end
      || case when p ? 'phone' then jsonb_build_object('phone_changed', true) else '{}'::jsonb end
      || case when p ? 'email' then jsonb_build_object('email_changed', true) else '{}'::jsonb end, p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'update_location', jsonb_build_object('ok', true));
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_organisation(p_client_event_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := private.require_permission('organisation.manage');
  v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'update_organisation');
  if v_prior is not null then return v_prior; end if;
  perform 1 from public.entities where id = v_entity for update;
  if p ? 'default_time_zone' and not private.valid_time_zone(p ->> 'default_time_zone') then perform private.fail('invalid_time_zone'); end if;
  if p ? 'support_name' and char_length(btrim(coalesce(p ->> 'support_name', ''))) not between 2 and 120 then perform private.fail('support_required'); end if;
  if p ? 'support_email' and private.clean_email(p ->> 'support_email') is null then perform private.fail('support_required'); end if;
  if p ? 'support_phone' and private.clean_phone(p ->> 'support_phone') is null then perform private.fail('support_required'); end if;
  if p ? 'address_line1' and nullif(btrim(p ->> 'address_line1'), '') is null then perform private.fail('address_required'); end if;
  if p ? 'city' and nullif(btrim(p ->> 'city'), '') is null then perform private.fail('address_required'); end if;

  update public.entities set
    name = coalesce(nullif(btrim(p ->> 'name'), ''), name),
    location_word = coalesce(nullif(btrim(p ->> 'location_word'), ''), location_word),
    location_word_plural = coalesce(nullif(btrim(p ->> 'location_word_plural'), ''), location_word_plural),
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
$function$;

CREATE OR REPLACE FUNCTION public.platform_create_organisation(p_client_event_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_prior jsonb;
  v_entity uuid;
  v_org text := private.new_org_number();
  v_role uuid;
  v_location uuid;
  v_user uuid := gen_random_uuid();
  v_admin jsonb := coalesce(p -> 'admin', '{}'::jsonb);
  v_slug text := lower(btrim(coalesce(p ->> 'slug', '')));
  v_label record;
  v_template record;
  v_tz text := coalesce(nullif(p ->> 'time_zone', ''), 'Asia/Kolkata');
  v_result jsonb;
begin
  perform private.require_product_admin();
  v_prior := private.receipt_get(null, p_client_event_id, 'platform_create_organisation');
  if v_prior is not null then return v_prior; end if;

  if v_slug !~ '^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$' then perform private.fail('invalid_slug'); end if;
  if exists (select 1 from public.entities where slug = v_slug) then perform private.fail('slug_taken'); end if;
  if not private.valid_time_zone(v_tz) then perform private.fail('invalid_time_zone'); end if;
  if not exists (select 1 from public.plans where id = (p ->> 'plan_id')::uuid and active) then perform private.fail('invalid_plan'); end if;

  insert into public.entities (org_number, slug, name, location_word, location_word_plural,
    default_country, default_country_code, default_time_zone, default_time_format, default_date_format)
  values (v_org, v_slug, btrim(p ->> 'name'),
    coalesce(nullif(btrim(p ->> 'location_word'), ''), 'Location'),
    coalesce(nullif(btrim(p ->> 'location_word_plural'), ''), nullif(btrim(p ->> 'location_word'), '') || 's', 'Locations'),
    coalesce(nullif(p ->> 'country', ''), 'IN'), coalesce(nullif(p ->> 'country_code', ''), '+91'), v_tz,
    coalesce(nullif(p ->> 'time_format', ''), '12h'), coalesce(nullif(p ->> 'date_format', ''), 'ddd, DD MMM YYYY'))
  returning id into v_entity;

  insert into public.subscriptions (entity_id, plan_id) values (v_entity, (p ->> 'plan_id')::uuid);

  insert into public.roles (entity_id, name, tier, description)
  values (v_entity, 'Super admin', 1, 'Holds every permission in the organisation.') returning id into v_role;
  for v_template in select * from public.role_templates order by position loop
    with r as (
      insert into public.roles (entity_id, name, tier, template_key, description)
      values (v_entity, v_template.name, 2, v_template.key, v_template.description) returning id)
    insert into public.role_permissions (entity_id, role_id, permission_key)
    select v_entity, r.id, k from r, unnest(v_template.permissions) k;
  end loop;

  v_location := private.insert_location(v_entity, coalesce(p -> 'location', '{}'::jsonb));

  if not private.username_ok(lower(btrim(coalesce(v_admin ->> 'username', '')))) then perform private.fail('invalid_username'); end if;
  if exists (select 1 from public.users where lower(username) = lower(btrim(v_admin ->> 'username')))
     or exists (select 1 from public.platform_admins where lower(username) = lower(btrim(v_admin ->> 'username'))) then
    perform private.fail('username_taken');
  end if;
  if exists (select 1 from public.users where lower(email) = lower(btrim(v_admin ->> 'email'))) then perform private.fail('email_taken'); end if;
  insert into public.users (id, entity_id, username, full_name, email, phone, employee_id, role_id, status, last_location_id, force_password_reset)
  values (v_user, v_entity, lower(btrim(v_admin ->> 'username')), btrim(v_admin ->> 'full_name'), lower(btrim(v_admin ->> 'email')),
    private.clean_phone(v_admin ->> 'phone'), nullif(btrim(v_admin ->> 'employee_id'), ''), v_role, 'invited', v_location, true);
  insert into private.auth_provisioning (user_id, email) values (v_user, lower(btrim(v_admin ->> 'email')));

  for v_label in select * from jsonb_to_recordset(coalesce(p -> 'labels', '[]'::jsonb)) as x(key text, singular text, plural text) loop
    if not exists (select 1 from public.labels l where l.entity_id is null and l.key = v_label.key) then
      perform private.fail('unknown_label', v_label.key);
    end if;
    insert into public.labels (entity_id, key, singular, plural, updated_by)
    values (v_entity, v_label.key, btrim(v_label.singular), btrim(v_label.plural), (select auth.uid()));
  end loop;

  v_result := jsonb_build_object('entity_id', v_entity, 'org_number', v_org, 'user_id', v_user, 'location_id', v_location);
  perform private.audit(null, 'organisations.created', 'entity', v_entity::text, jsonb_build_object('org_number', v_org, 'slug', v_slug));
  perform private.audit(v_entity, 'organisations.onboarded', 'entity', v_entity::text,
    jsonb_build_object('org_number', v_org, 'location_id', v_location, 'super_admin_user_id', v_user), null, 'product_admin');
  return private.receipt_put(null, p_client_event_id, 'platform_create_organisation', v_result);
end;
$function$;

drop function private.location_code_ok(text, int, text);
