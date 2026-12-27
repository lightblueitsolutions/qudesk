-- ---------------------------------------------------------------- a location's short name (v8.1 §3.3, D-0467)
/** The short name to save: the one given (1 to 15 characters, used once), or with none the first 15 characters of the name. Old ones stay until somebody changes them. */
create function private.short_name_for(p_entity uuid, p_location uuid, p_short text, p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare v text := nullif(btrim(coalesce(p_short, '')), ''); v_base text := btrim(left(btrim(p_name), 15)); n int := 1;
begin
  perform pg_advisory_xact_lock(hashtextextended('short_name:' || p_entity, 0)); -- two at once must not take the same one
  -- A form sends every field: one that did not change is not looked at again.
  if exists (select 1 from public.locations l where l.id = p_location and l.short_name = v) then return v; end if;
  if v is not null then
    if char_length(v) > 15 then perform private.fail('invalid_short_name', 'short_name'); end if;
    if private.short_name_used(p_entity, p_location, v) then perform private.fail('short_name_taken', 'short_name'); end if;
    return v;
  end if;
  v := v_base;
  while private.short_name_used(p_entity, p_location, v) loop
    n := n + 1;
    v := btrim(left(v_base, 14 - char_length(n::text))) || ' ' || n;
  end loop;
  return v;
end;
$$;
create function private.short_name_used(p_entity uuid, p_location uuid, p_short text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.locations l where l.entity_id = p_entity and l.deleted_at is null and l.id is distinct from p_location and lower(btrim(l.short_name)) = lower(p_short))
$$;
create or replace function private.insert_location(p_entity uuid, p jsonb)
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
    day_start_hour, token_start, address_line1, address_line2, city, region, postal_code, address_country, short_name)
  values (p_entity, v_code, btrim(p ->> 'name'), nullif(p ->> 'country', ''), nullif(p ->> 'country_code', ''), v_tz,
    nullif(p ->> 'time_format', ''), nullif(p ->> 'date_format', ''),
    coalesce((p ->> 'day_start_hour')::int, 4), coalesce((p ->> 'token_start')::int, 1),
    nullif(p ->> 'address_line1', ''), nullif(p ->> 'address_line2', ''), nullif(p ->> 'city', ''),
    nullif(p ->> 'region', ''), nullif(p ->> 'postal_code', ''),
    coalesce(nullif(p ->> 'address_country', ''), e.default_country), private.short_name_for(p_entity, null, p ->> 'short_name', p ->> 'name'))
  returning id into v_id;
  insert into public.halls (entity_id, location_id, name, seats, is_default) values (p_entity, v_id, null, 30, true);
  return v_id;
end;
$function$;
create or replace function public.create_location(p_client_event_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    local_name = nullif(btrim(p ->> 'local_name'), '')
  where id = v_id;
  perform private.audit(v_entity, 'locations.created', 'location', v_id::text, p - array['phone', 'email'], v_id);
  return private.receipt_put(v_entity, p_client_event_id, 'create_location', jsonb_build_object('id', v_id));
end;
$function$;
create or replace function public.update_location(p_client_event_id uuid, p_location_id uuid, p jsonb)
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
    short_name = case when p ? 'short_name' then private.short_name_for(v_entity, p_location_id, p ->> 'short_name', coalesce(nullif(btrim(p ->> 'name'), ''), name)) else short_name end,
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

-- ---------------------------------------------------------------- the organisation's page (v8.1 §2.3, D-0467)
alter table public.entities add column financial_year_start smallint check (financial_year_start between 1 and 12);
comment on column public.entities.financial_year_start is 'Month 1 to 12. Null: the usual month of the country (lib/regions/financial-year.ts).';
create or replace function public.update_organisation(p_client_event_id uuid, p jsonb)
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

  if p ? 'financial_year_start' and coalesce(p ->> 'financial_year_start', '') !~ '^([1-9]|1[0-2])?$' then perform private.fail('invalid_setting', 'financial_year_start'); end if;
  if p ? 'location_head' then
    if char_length(btrim(p ->> 'location_head')) not between 1 and 40 or char_length(btrim(coalesce(p ->> 'location_head_plural', ''))) not between 1 and 40 then
      perform private.fail('invalid_label', 'location_head');
    end if;
    insert into public.labels (entity_id, key, singular, plural, updated_by)
    values (v_entity, 'location_head', btrim(p ->> 'location_head'), btrim(p ->> 'location_head_plural'), (select auth.uid()))
    on conflict (coalesce(entity_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid), pack, key, language)
    do update set singular = excluded.singular, plural = excluded.plural, updated_by = excluded.updated_by
    where (labels.singular, labels.plural) is distinct from (excluded.singular, excluded.plural);
  end if;

  update public.entities set
    financial_year_start = case when p ? 'financial_year_start' then nullif(p ->> 'financial_year_start', '')::smallint else financial_year_start end,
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
/** Name, email and phone of each Super Admin, from their own user records, and how many locations there are: one trip for the page (D-0474). */
create function public.organisation_super_admins() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_entity uuid := private.require_any_permission(array['organisation.view', 'organisation.manage']);
begin
  return jsonb_build_object('people', coalesce((select jsonb_agg(jsonb_build_object('name', u.full_name, 'email', u.email, 'phone', u.phone) order by u.full_name, u.id)
      from public.users u join public.roles r on r.id = u.role_id where u.entity_id = v_entity and r.tier = 1 and u.status in ('active', 'invited')), '[]'::jsonb),
    'locations', (select count(*) from public.locations l where l.entity_id = v_entity and l.deleted_at is null));
end;
$$;
create or replace function public.app_shell_context(p_location_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := (select auth.uid());
  v_entity uuid := (select private.current_entity_id());
  u public.users;
  e public.entities;
  v_locs uuid[];
  v_loc uuid;
  v_labels jsonb;
begin
  if v_uid is null then return null; end if;
  if v_entity is null then
    if private.is_product_admin() then
      return (select jsonb_build_object('kind', 'product_admin',
        'user', jsonb_build_object('id', pa.user_id, 'full_name', pa.full_name, 'username', pa.username),
        'labels', (select jsonb_object_agg(l.key, jsonb_build_array(l.singular, l.plural)) from public.labels l where l.entity_id is null))
        from public.platform_admins pa where pa.user_id = v_uid);
    end if;
    if private.must_set_password() then return jsonb_build_object('kind', 'set_password'); end if;
    if private.must_pass_second_step() then return jsonb_build_object('kind', 'second_step'); end if;
    return jsonb_build_object('kind', 'none');
  end if;

  select * into u from public.users where id = v_uid;
  select * into e from public.entities where id = v_entity;
  v_locs := private.my_location_ids();
  v_loc := case
    when p_location_id = any (v_locs) then p_location_id
    when u.last_location_id = any (v_locs) then u.last_location_id
    else (select l.id from public.locations l where l.id = any (v_locs) order by l.location_code limit 1) end;

  select jsonb_object_agg(x.key, jsonb_build_array(x.singular, x.plural)) into v_labels from (
    select distinct on (l.key) l.key, l.singular, l.plural from public.labels l
    where l.language = 'en' and (l.entity_id is null
      or (l.entity_id = v_entity and (l.location_id is null or l.location_id = v_loc)))
    order by l.key, (l.location_id is not null) desc, (l.entity_id is not null) desc) x;

  return jsonb_build_object(
    'kind', 'tenant',
    'user', jsonb_build_object('id', u.id, 'full_name', u.full_name, 'first_name', u.first_name, 'preferred_name', u.preferred_name, 'username', u.username, 'employee_id', u.employee_id,
      'avatar_path', u.avatar_path, 'theme', u.theme, 'landing_page', u.landing_page, 'status', u.status,
      -- The last day, where the organisation is.
      'two_factor_by', (((private.two_factor_state(u.id) ->> 'set_up_by')::timestamptz - interval '1 second') at time zone e.default_time_zone)::date,
      'role_name', (select r.name from public.roles r where r.id = u.role_id),
      'ai_assistant', coalesce(private.ai_withheld(e.id) is null
        and (select r.tier = 1 or r.ai_assistant from public.roles r where r.id = u.role_id), false)),
    'entity', jsonb_build_object('id', e.id, 'org_number', e.org_number, 'slug', e.slug, 'name', e.name,
      'location_word', e.location_word, 'location_word_plural', e.location_word_plural, 'theme_colour', e.theme_colour,
      'logo_path', e.logo_path, 'default_country', e.default_country, 'default_country_code', e.default_country_code,
      'setup_completed', e.setup_completed_at is not null, 'financial_year_start', e.financial_year_start),
    'is_super_admin', private.is_super_admin(),
    'permissions', to_jsonb(case when private.is_super_admin() then private.my_permissions() else private.my_permissions_at(v_loc) end),
    'locations', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'code', l.location_code, 'name', l.name, 'short_name', l.short_name,
        'time_zone', coalesce(l.time_zone, e.default_time_zone), 'time_format', coalesce(l.time_format, e.default_time_format),
        'date_format', coalesce(l.date_format, e.default_date_format), 'country', coalesce(l.country, e.default_country),
        'country_code', coalesce(l.country_code, e.default_country_code), 'day_start_hour', l.day_start_hour)
      order by l.location_code) from public.locations l where l.id = any (v_locs)), '[]'),
    'location_id', v_loc,
    'labels', coalesce(v_labels, '{}'),
    'clock', jsonb_build_object(
      'show', private.setting_value(v_entity, 'clock.show', v_loc),
      'seconds', private.setting_value(v_entity, 'clock.seconds', v_loc),
      'date', private.setting_value(v_entity, 'clock.date', v_loc)),
    'unread_notifications', (select count(*) from public.notifications n where n.user_id = v_uid and n.read_at is null and n.expires_at > now()));
end;
$function$;
-- A location without a logo shows the organisation's on its TVs.
create or replace function private.display_feed_body(d displays)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  l public.locations; v_masked boolean; v_langs jsonb; v_counters uuid[]; v_pipes uuid[]; v_date date;
  v_share boolean; v_cursor bigint;
begin
  select * into l from public.locations where id = d.location_id;
  v_date := private.business_date(l.id);
  v_masked := d.privacy = 'masked_names';
  v_langs := coalesce(private.setting_value(d.entity_id, 'languages.visitor'), '["en"]'::jsonb);
  if d.voice_languages is not null and cardinality(d.voice_languages) > 0 then
    v_langs := coalesce((select jsonb_agg(x) from jsonb_array_elements_text(v_langs) x where x = any (d.voice_languages)), '[]'::jsonb);
  end if;
  select array_agg(dc.counter_id) into v_counters from public.display_counters dc
    join public.counters c on c.id = dc.counter_id and c.deleted_at is null where dc.display_id = d.id;
  v_counters := coalesce(v_counters, '{}');
  -- Pipelines on this TV: those worked or entered at a bound counter (#46 decides whether
  -- several pipeline counters share it; when off, only the first by name shows).
  select array_agg(p.id order by p.name) into v_pipes from public.pipelines p
  where p.location_id = d.location_id and p.deleted_at is null and (
    exists (select 1 from public.pipeline_stages s join public.pipeline_versions pv on pv.id = s.pipeline_version_id
            where pv.pipeline_id = p.id and pv.version = p.current_version
              and (s.counter_id = any (v_counters)
                   or (s.counter_id is null and exists (select 1 from public.counters c where c.id = any (v_counters) and c.type = 'pipeline'))))
    or exists (select 1 from public.pipeline_entry_counters pe join public.counters c on c.id = pe.counter_id
               where pe.pipeline_id = p.id and pe.counter_id = any (v_counters) and c.type = 'pipeline'));
  v_share := coalesce(private.setting_value(d.entity_id, 'display.pipelines_share_tv', d.location_id, 'display', d.id), 'true'::jsonb) = 'true'::jsonb;
  if not v_share and cardinality(v_pipes) > 1 then v_pipes := v_pipes[1:1]; end if;
  v_pipes := coalesce(v_pipes, '{}');
  select coalesce(max(e.seq), 0) into v_cursor from public.events e
  where e.location_id = d.location_id and e.counter_id = any (v_counters) and e.kind in ('queue.called', 'queue.recalled')
    and e.occurred_at > now() - interval '1 day';

  return jsonb_build_object(
    'paired', true, 'display_id', d.id, 'name', d.name, 'layout', d.layout, 'hide_first_stage', d.hide_first_stage,
    'tv_topic', d.tv_topic, 'now', now(), 'organisation_name', (select name from public.entities where id = d.entity_id),
    'location_name', l.name,
    -- The location's logo (path in the public "brand" bucket) and the display's announcement line (D-0102).
    'logo_path', coalesce(l.logo_path, (select logo_path from public.entities where id = d.entity_id)), 'announcement', d.announcement,
    'time_zone', coalesce(l.time_zone, (select default_time_zone from public.entities where id = d.entity_id)),
    'time_format', coalesce(l.time_format, (select default_time_format from public.entities where id = d.entity_id)),
    'voice', jsonb_build_object('languages', v_langs, 'repeat', d.voice_repeat,
      'clips', coalesce((select jsonb_agg(jsonb_build_object('language', vc.language, 'key', vc.clip_key, 'path', vc.storage_path))
        from public.voice_clips vc where vc.entity_id = d.entity_id and vc.deleted_at is null
          and (vc.clip_key not like 'counter/%' or substr(vc.clip_key, 9)::uuid = any (v_counters))), '[]'::jsonb),
      'test_at', d.test_voice_at),
    -- The organisation's and location's word overrides, so the TV uses the tenant's words.
    'labels', jsonb_build_object(
      'organisation', (select jsonb_object_agg(lb.key, jsonb_build_object('singular', lb.singular, 'plural', lb.plural)) from public.labels lb
                       where lb.entity_id = d.entity_id and lb.location_id is null and lb.language = 'en'),
      'location', (select jsonb_object_agg(lb.key, jsonb_build_object('singular', lb.singular, 'plural', lb.plural)) from public.labels lb
                   where lb.entity_id = d.entity_id and lb.location_id = d.location_id and lb.language = 'en')),
    'counters', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'number', c.number) order by c.number)
      from public.counters c where c.id = any (v_counters)), '[]'::jsonb),
    -- Current calls at the bound counters, newest call first.
    'calling', coalesce((select jsonb_agg(x.j order by x.at desc) from (
        select private.tv_token(q.visit_id, q.provider_id, v_masked) || jsonb_build_object('counter_id', c.id, 'counter_name', c.name,
          'recall', q.recall_count, 'returning', q.label = 'returning', 'called_at', q.last_called_at,
          'provider_name', pv.name) j, q.last_called_at at
        from public.counters c join lateral (select * from private.counter_current(c.id)) q on q.id is not null
        left join public.providers pv on pv.id = q.provider_id
        where c.id = any (v_counters)) x), '[]'::jsonb),
    -- Waiting at the bound counters' current shifts, in queue order; the TV shows five.
    'next', coalesce((select jsonb_agg(x.j order by x.k) from (
        select private.tv_token(q.visit_id, q.provider_id, v_masked) || jsonb_build_object('counter_id', c.id, 'counter_name', c.name,
          'returning', q.label = 'returning') j, q.sort_key k
        from public.counters c join lateral (select * from private.counter_shift(c.id)) s on s.id is not null
        cross join lateral (select private.line_of(s.id) as line) n
        join public.queue_entries q on q.queue_id = s.queue_id and q.closed_at is null and q.state in ('waiting', 'moved_back') and q.shift_id = any (n.line)
        where c.id = any (v_counters) and c.type = 'service'
        order by q.sort_key limit 40) x), '[]'::jsonb),
    -- One column per bound service counter, by counter number (layout "side by side": the TV shows two at a time).
    'columns', coalesce((select jsonb_agg(jsonb_build_object('counter_id', c.id, 'counter_name', c.name,
        'counter_number', c.number,
        -- Who serves here now: the provider of the counter's current shift; with none, the
        -- staff member who made this counter's latest call in the last 12 hours (D-0102).
        'provider_name', coalesce(
          (select pv.name from private.counter_shift(c.id) s join public.providers pv on pv.id = s.provider_id where s.id is not null),
          (select u.full_name from public.events e join public.users u on u.id = e.actor_user_id
           where e.counter_id = c.id and e.kind in ('queue.called', 'queue.recalled') and e.occurred_at > now() - interval '12 hours'
           order by e.occurred_at desc limit 1)),
        'current', (select private.tv_token(q.visit_id, q.provider_id, v_masked) || jsonb_build_object('recall', q.recall_count)
                    from private.counter_current(c.id) q where q.id is not null),
        'next', coalesce((select jsonb_agg(y.j order by y.k) from (
            select private.tv_token(q.visit_id, q.provider_id, v_masked) || jsonb_build_object('returning', q.label = 'returning') j, q.sort_key k
            from private.counter_shift(c.id) s join public.queue_entries q on q.queue_id = s.queue_id and q.closed_at is null and q.shift_id = any (private.line_of(s.id))
              and q.state in ('waiting', 'moved_back')
            where s.id is not null order by q.sort_key limit 5) y), '[]'::jsonb)) order by c.number)
      from public.counters c where c.id = any (v_counters) and c.type = 'service'), '[]'::jsonb),
    -- Pipeline boards: open orders by stage; Ready shows for #47 minutes after ready.
    'pipelines', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name,
        'stages', (select jsonb_agg(jsonb_build_object('position', st.position, 'name', st.name, 'is_done', st.is_done,
            'tokens', coalesce((select jsonb_agg(private.tv_token(o.visit_id, null, v_masked) -> 'token' order by o.stage_entered_at)
              from public.pipeline_orders o
              where o.pipeline_id = p.id and o.status = 'open' and o.stage_position = st.position
                and (o.ready_at is null or o.ready_at > now() - make_interval(mins =>
                  coalesce((private.setting_value(d.entity_id, 'pipeline.ready_on_tv_minutes', d.location_id, 'pipeline', p.id) #>> '{}')::int, 3)))),
              '[]'::jsonb)) order by st.position)
          from public.pipeline_stages st join public.pipeline_versions pv on pv.id = st.pipeline_version_id
          where pv.pipeline_id = p.id and pv.version = p.current_version)) order by p.name)
      from public.pipelines p where p.id = any (v_pipes)), '[]'::jsonb),
    -- Voice: calls of the last 20 seconds, with their sequence numbers. The TV plays only
    -- those after its cursor, and resets the cursor without playing after any gap (no replay).
    'cursor', v_cursor,
    'calls', coalesce((select jsonb_agg(x.j order by x.seq) from (
        select e.seq, private.tv_token(e.visit_id, (e.data -> 'after' ->> 'provider_id')::uuid, false) - 'masked'
          || jsonb_build_object('seq', e.seq, 'counter_id', c.id, 'counter_number', c.number, 'counter_name', c.name,
             'recall', coalesce((e.data -> 'after' ->> 'recall_count')::int, 0)) j
        from public.events e join public.counters c on c.id = e.counter_id
        where e.location_id = d.location_id and e.counter_id = any (v_counters) and e.kind in ('queue.called', 'queue.recalled')
          and e.occurred_at > now() - interval '20 seconds'
          and not exists (select 1 from public.events r where r.reverses_event_id = e.id)) x), '[]'::jsonb));
end;
$function$;
-- The support details stand at the end of every notice sent by email.
create or replace function public.job_notice_mails()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v jsonb;
begin
  with due as (
    select m.notification_id from private.notice_mails m join public.notifications n on n.id = m.notification_id join public.users u on u.id = n.user_id
    where m.sent_at is null and m.failed_at is null and m.tries < 3 and (m.taken_at is null or m.taken_at < now() - interval '5 minutes')
      and n.created_at > now() - interval '1 day' and u.status = 'active'
    order by private.notice_is_security(n.kind) desc, m.created_at limit 20 for update of m skip locked
  ), taken as (
    update private.notice_mails m set taken_at = now(), tries = m.tries + 1 from due where m.notification_id = due.notification_id returning m.notification_id
  )
  select jsonb_agg(jsonb_build_object('id', n.id, 'to', u.email, 'kind', n.kind, 'text', n.body ->> 'text', 'link', n.link, 'at', n.created_at,
      'zone', e.default_time_zone, 'organisation', e.name, 'support', nullif(concat_ws(', ', e.support_name, e.support_phone, e.support_email), '')) order by private.notice_is_security(n.kind) desc, n.created_at) into v
    from taken t join public.notifications n on n.id = t.notification_id join public.users u on u.id = n.user_id join public.entities e on e.id = n.entity_id;
  return coalesce(v, '[]'::jsonb);
end;
$function$;

-- ---------------------------------------------------------------- the set-up steps (v8.1 §2.5, D-0468)
/** Off: the Super Admin is not taken to the set-up steps any more, also when something is missing. On: the next page they open is the set-up again. */
create function public.set_setup_steps(p_client_event_id uuid, p_on boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_entity(); v_prior jsonb;
begin
  if not private.is_super_admin() then perform private.fail('forbidden'); end if;
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_setup_steps');
  if v_prior is not null then return v_prior; end if;
  update public.entities set setup_completed_at = case when p_on then null else coalesce(setup_completed_at, now()) end where id = v_entity;
  perform private.audit(v_entity, 'organisations.setup_steps', 'entity', v_entity::text, jsonb_build_object('on', p_on));
  return private.receipt_put(v_entity, p_client_event_id, 'set_setup_steps', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- a suspended organisation (v8.1 §2.6, D-0469)
-- Its people can sign in, with every step their role asks, and see one page. Everything else stays shut: private.current_entity_id() knows active organisations only.
create or replace function public.auth_login_lookup(p_secret text, p_identifier text, p_ip text, p_try boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a record; t record; v_tf jsonb; v_subject text;
begin
  perform private.check_server_secret(p_secret);
  if not private.rate_hit('ip:' || coalesce(p_ip, '?'), 100, interval '1 minute') then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  select * into a from private.find_account(private.resolve_identifier(p_identifier));
  if p_try then
    v_subject := private.sign_in_subject(p_identifier);
    select * into t from private.sign_in_try(v_subject, p_ip);
  else
    -- An earlier version of the website tells only afterwards that a password was wrong.
    select null::bigint try_id, max(l.locked_until) locked_until into t from private.sign_in_locks l
      where l.subject = 'account:' || a.user_id and l.ip = left(coalesce(p_ip, ''), 64) and l.locked_until > now();
  end if;
  if t.locked_until is not null then return jsonb_build_object('ok', false, 'reason', 'locked', 'locked_until', t.locked_until); end if;
  if a.user_id is null then return jsonb_build_object('ok', false, 'reason', 'unknown', 'try', t.try_id); end if;
  if a.status in ('suspended', 'deactivated') or a.entity_status not in ('active', 'suspended') then
    return jsonb_build_object('ok', false, 'reason', 'inactive', 'user_id', a.user_id, 'try', t.try_id);
  end if;
  v_tf := case when a.kind = 'user' then private.two_factor_state(a.user_id) end;
  return jsonb_build_object('ok', true, 'user_id', a.user_id, 'email', a.email, 'kind', a.kind, 'try', t.try_id,
    'mfa_required', coalesce((v_tf ->> 'applies')::boolean, false), 'two_factor', v_tf,
    'force_password_reset', a.force_password_reset);
end;
$function$;
create or replace function public.auth_otp_request(p_secret text, p_identifier text, p_purpose text, p_ip text, p_by text DEFAULT 'email'::text, p_password_ok boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a record; v_request uuid; v_subject text; v_known boolean; v_recent int;
begin
  perform private.check_server_secret(p_secret);
  if not private.rate_hit('ip:' || coalesce(p_ip, '?'), 100, interval '1 minute') then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  v_subject := case when p_purpose = 'sign_in' then private.sign_in_subject(p_identifier) end;
  perform pg_advisory_xact_lock(hashtextextended('otp:' || coalesce(v_subject, lower(p_identifier)), 0));
  select * into a from private.find_account(private.resolve_identifier(p_identifier));
  v_known := a.user_id is not null and a.status not in ('suspended', 'deactivated') and a.entity_status in ('active', 'suspended');
  if v_known then
    perform pg_advisory_xact_lock(hashtextextended('otp:' || a.user_id, 0));
    select count(*) into v_recent from private.otp_requests o where o.user_id = a.user_id and o.purpose = p_purpose and o.created_at > now() - interval '5 minutes';
  end if;

  if v_subject is null then
    -- A step after another proof: the person is known, so the answer can be plain.
    if not v_known then return jsonb_build_object('ok', false, 'reason', 'unknown'); end if;
    if private.locked_until(a.user_id) is not null then return jsonb_build_object('ok', false, 'reason', 'locked'); end if;
    if p_purpose = 'mobile' and not exists (select 1 from public.users u where u.id = a.user_id and u.phone is not null and private.staff_codes_on(u.entity_id)) then
      return jsonb_build_object('ok', false, 'reason', 'no_mobile');
    end if;
    -- An open screen is not enough to make a way in for good.
    if p_purpose = 'mobile' and not coalesce(p_password_ok, false) then return jsonb_build_object('ok', false, 'reason', 'password_first'); end if;
    -- The sign-in service makes one code a minute for a person. The last one went the other way, so "use that one" would be wrong. One that came to the mobile still counts when it is asked for again.
    if (case when p_purpose = 'mobile' then exists (select 1 from private.otp_requests o where o.user_id = a.user_id and o.created_at > now() - interval '1 minute'
          and not (o.by_mobile and exists (select 1 from private.mobile_codes m where m.user_id = o.user_id and m.sent_at > o.created_at - interval '1 minute')))
        else exists (select 1 from private.mobile_codes m where m.user_id = a.user_id and m.sent_at > now() - interval '1 minute') end) then
      return jsonb_build_object('ok', false, 'reason', 'wait');
    end if;
    if v_recent >= 3 then return jsonb_build_object('ok', false, 'reason', 'too_many_codes'); end if;
  else
    -- The first step: whatever is said here is said for every name.
    if (select count(*) from private.otp_requests o where o.subject = v_subject and o.created_at > now() - interval '5 minutes') >= 3 then
      return jsonb_build_object('ok', false, 'reason', 'too_many_codes');
    end if;
    v_known := v_known and v_recent < 3; -- asked for under another name too: nothing more is sent
    -- Somebody past the password waits for an emailed code, and the sign-in service keeps one code for a person. So this one goes
    -- by email too: a stranger who types the name does not take it away from them.
    if exists (select 1 from private.otp_requests o where o.user_id = a.user_id and o.purpose not in ('sign_in', 'mobile') and o.consumed_at is null and o.created_at > now() - interval '10 minutes') then p_by := 'email'; end if;
  end if;

  -- A new code replaces the earlier one of the same step. At the first step that is the same name
  -- typed again: ending the one asked for under another name would tell that both are one person.
  update private.otp_requests set consumed_at = now(), updated_at = now()
    where consumed_at is null and purpose = p_purpose and case when v_subject is null then user_id = a.user_id else subject = v_subject end;
  insert into private.otp_requests (user_id, purpose, subject, by_mobile) values (case when v_known then a.user_id end, p_purpose, v_subject, p_by = 'mobile' and p_purpose in ('sign_in', 'mobile')) returning request into v_request;
  -- Names nobody has fill no list: they go as new ones come.
  delete from private.otp_requests where id in (select o.id from private.otp_requests o where o.user_id is null and o.created_at < now() - interval '1 day' limit 20);
  if not v_known then return jsonb_build_object('ok', true, 'request', v_request); end if;
  return jsonb_build_object('ok', true, 'request', v_request, 'user_id', a.user_id, 'email', a.email, 'kind', a.kind);
end;
$function$;
create function private.subscription_of(p_entity uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := p_entity;
  s record;
begin
  select c.status, coalesce(c.term_start, c.started_at::date) as term_start, coalesce(c.term_end, c.ends_at::date) as term_end,
         coalesce(c.plan_name, p.name) as plan, p.price_per_location_month as price, p.currency,
         p.included_users, p.included_counters, p.included_displays
  into s
  from private.current_subscription(v_entity) c join public.plans p on p.id = c.plan_id;
  return jsonb_build_object(
    'organisation_status', (select e.status from public.entities e where e.id = v_entity),
    'plan', case when s.plan is null then null else jsonb_build_object(
      'name', s.plan, 'status', s.status,
      -- The website from before reads these two; they go in a later release.
      'started_at', s.term_start, 'ends_at', s.term_end,
      'term_start', s.term_start, 'term_end', s.term_end,
      'renewed_to', (select max(x.term_end) from public.subscriptions x where x.entity_id = v_entity and x.status in ('active', 'suspended') and x.term_start > s.term_end),
      'price_per_location_month', s.price, 'currency', s.currency,
      'included_users', s.included_users, 'included_counters', s.included_counters, 'included_displays', s.included_displays) end,
    'since', (select min(coalesce(x.term_start, x.started_at::date)) from public.subscriptions x where x.entity_id = v_entity),
    -- Only the organisation's own payments, and nothing about how one was typed wrongly.
    'payments', coalesce((select jsonb_agg(jsonb_build_object('paid_on', y.paid_on, 'amount', y.amount, 'currency', y.currency, 'plan', y.plan_name, 'reference', y.reference) order by y.paid_on desc, y.created_at desc)
      from public.payments y where y.entity_id = v_entity and y.status = 'received'), '[]'::jsonb),
    'usage', jsonb_build_object(
      'locations', (select count(*) from public.locations l where l.entity_id = v_entity and l.deleted_at is null),
      'users', (select count(*) from public.users u where u.entity_id = v_entity and u.status in ('active', 'invited')),
      'counters', (select count(*) from public.counters c join public.locations l on l.id = c.location_id where c.entity_id = v_entity and c.deleted_at is null and l.deleted_at is null),
      'displays', (select count(*) from public.displays d join public.locations l on l.id = d.location_id where d.entity_id = v_entity and d.deleted_at is null and l.deleted_at is null)));
end;
$function$;
create or replace function public.my_subscription() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  return private.subscription_of(private.require_permission('subscription.view'));
end;
$$;
/** For someone signed in whose organisation is suspended: its name, and for its Super Admin after their second step the subscription. Null for everybody else. */
create function public.suspended_context() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); u record; v_admin boolean;
begin
  if not private.session_allowed() then return null; end if;
  select e.id as entity_id, e.name, e.default_date_format, r.tier, x.force_password_reset into u
    from public.users x join public.entities e on e.id = x.entity_id join public.roles r on r.id = x.role_id
    where x.id = v_uid and x.status = 'active' and e.status = 'suspended';
  if not found then return null; end if;
  v_admin := u.tier = 1 and not u.force_password_reset and not private.second_step_due(v_uid, nullif((select auth.jwt()) ->> 'session_id', '')::uuid);
  return jsonb_build_object('organisation', u.name, 'date_format', u.default_date_format, 'super_admin', u.tier = 1,
    'labels', (select jsonb_object_agg(x.key, jsonb_build_array(x.singular, x.plural)) from (
      select distinct on (l.key) l.key, l.singular, l.plural from public.labels l
      where l.language = 'en' and l.location_id is null and (l.entity_id is null or l.entity_id = u.entity_id) order by l.key, (l.entity_id is not null) desc) x),
    'subscription', case when v_admin then private.subscription_of(u.entity_id) end);
end;
$$;

revoke all on function private.short_name_for(uuid, uuid, text, text), private.short_name_used(uuid, uuid, text), private.subscription_of(uuid) from public;
revoke all on function public.organisation_super_admins(), public.set_setup_steps(uuid, boolean), public.suspended_context() from public, anon;
grant execute on function public.organisation_super_admins(), public.set_setup_steps(uuid, boolean), public.suspended_context() to authenticated;
