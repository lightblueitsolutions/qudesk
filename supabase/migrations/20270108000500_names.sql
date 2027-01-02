-- First, last and preferred name (v8.1 §7.2, §7.4; D-0464). The full name stays, and is always first and last name together.
-- People saved before keep their one full name as it is: nothing here changes a row. Their first name is read from it.
alter table public.users
  add column first_name text check (char_length(first_name) between 1 and 50 and first_name = btrim(first_name)),
  add column last_name text check (char_length(last_name) between 1 and 50 and last_name = btrim(last_name)),
  add column preferred_name text check (char_length(preferred_name) between 1 and 30 and preferred_name = btrim(preferred_name));
comment on column public.users.first_name is 'Null: from before D-0464, read from the full name.';

/** The name on every page and "done by" line. The same rule as displayName in lib/people/names.ts. */
create function private.display_name(u public.users) returns text language sql immutable set search_path = '' as $$
  select coalesce(nullif(u.preferred_name, ''), nullif(u.first_name, ''),
    (select w from regexp_split_to_table(btrim(u.full_name), '\s+') with ordinality t (w, n) where w not like '%.' and char_length(w) > 2 order by n limit 1), btrim(u.full_name))
    || coalesce(' · ' || nullif(u.employee_id, ''), '')
$$;
/** The names someone sent, checked. A page from before sends one full name: its first word becomes the first name. */
create function private.names_of(p jsonb) returns table (full_name text, first_name text, last_name text, preferred_name text)
language plpgsql immutable set search_path = '' as $$
begin
  preferred_name := nullif(btrim(coalesce(p ->> 'preferred_name', '')), '');
  if p ? 'first_name' then
    first_name := btrim(coalesce(p ->> 'first_name', ''));
    last_name := nullif(btrim(coalesce(p ->> 'last_name', '')), '');
    if char_length(first_name) not between 1 and 50 or char_length(last_name) > 50 or char_length(preferred_name) > 30 then perform private.fail('invalid_name'); end if;
    full_name := first_name || coalesce(' ' || last_name, '');
  else
    full_name := btrim(coalesce(p ->> 'full_name', ''));
    if char_length(full_name) not between 1 and 120 or char_length(preferred_name) > 30 then perform private.fail('invalid_name'); end if;
    first_name := split_part(full_name, ' ', 1);
    last_name := nullif(btrim(substr(full_name, char_length(first_name) + 1)), '');
    if char_length(first_name) > 50 or char_length(last_name) > 50 then first_name := null; last_name := null; end if;
  end if;
  return next;
end;
$$;
/** Saves the names in p, if it holds any. */
create function private.put_names(p_user uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p ? 'first_name' or nullif(btrim(p ->> 'full_name'), '') is not null then
    update public.users u set full_name = n.full_name, first_name = n.first_name, last_name = n.last_name,
      preferred_name = case when p ? 'preferred_name' then n.preferred_name else u.preferred_name end
    from private.names_of(p) n where u.id = p_user
      and (u.full_name, u.first_name, u.last_name, u.preferred_name) is distinct from (n.full_name, n.first_name, n.last_name, case when p ? 'preferred_name' then n.preferred_name else u.preferred_name end);
  end if;
end;
$$;

create or replace function public.create_user(p_client_event_id uuid, p jsonb, p_password_hash text DEFAULT NULL::text, p_force_reset boolean DEFAULT true, p_secret text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := private.require_permission('users.manage');
  v_prior jsonb;
  v_id uuid := gen_random_uuid();
  v_username text := lower(btrim(coalesce(p ->> 'username', '')));
  v_email text := lower(btrim(coalesce(p ->> 'email', '')));
  v_role uuid := (p ->> 'role_id')::uuid;
  v_locations uuid[] := (select coalesce(array_agg(x::uuid), '{}') from jsonb_array_elements_text(coalesce(p -> 'location_ids', '[]')) x);
  v_landing text := nullif(p ->> 'landing_page', '');
  v_hash text := nullif(p_password_hash, '');
  -- Without a password the person sets one after a one-time code, so a change is always due.
  v_force boolean := v_hash is null or coalesce(p_force_reset, true);
begin
  -- The password rule is checked, and the hash made, on QuDesk's server only.
  if v_hash is not null then perform private.check_server_secret(p_secret); end if;
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'create_user');
  if v_prior is not null then return v_prior; end if;
  perform private.check_assignment(v_entity, v_role, v_locations);
  -- v6.1 §5.2: behaviour limits on the person adding the user.
  if v_hash is not null and private.has_limit('users.no_admin_set_password') then perform private.fail('forbidden'); end if;
  if v_hash is not null and not v_force and private.has_limit('users.no_skip_forced_change') then perform private.fail('forbidden'); end if;
  if not private.username_ok(v_username) then perform private.fail('invalid_username'); end if;
  if exists (select 1 from public.users where lower(username) = v_username)
     or exists (select 1 from public.platform_admins where lower(username) = v_username) then perform private.fail('username_taken'); end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then perform private.fail('invalid_email'); end if;
  if exists (select 1 from public.users where lower(email) = v_email)
     or exists (select 1 from public.platform_admins where lower(email) = v_email) then perform private.fail('email_taken'); end if;
  if v_landing is not null then
    if not private.has_permission('users.landing_page') then perform private.fail('forbidden', 'users.landing_page'); end if;
    if not private.landing_page_allowed(v_entity, v_id, v_role, v_locations, v_landing) then perform private.fail('landing_page_not_allowed'); end if;
  end if;
  insert into public.users (id, entity_id, username, full_name, email, phone, employee_id, role_id, status, landing_page, last_location_id, force_password_reset)
  values (v_id, v_entity, v_username, (select n.full_name from private.names_of(p) n), v_email, private.clean_phone(p ->> 'phone'),
    nullif(btrim(p ->> 'employee_id'), ''), v_role, case when v_force then 'invited' else 'active' end, v_landing, v_locations[1], v_force);
  perform private.put_names(v_id, p);
  insert into public.user_locations (entity_id, user_id, location_id) select v_entity, v_id, l from unnest(v_locations) l;
  insert into private.auth_provisioning (user_id, email) values (v_id, v_email);
  perform private.audit(v_entity, 'users.created', 'user', v_id::text,
    jsonb_build_object('username', v_username, 'role_id', v_role, 'location_ids', to_jsonb(v_locations), 'landing_page', v_landing));
  if v_hash is not null then
    perform private.apply_password_hash(v_id, v_hash);
    perform private.audit(v_entity, 'users.password_set_by_admin', 'user', v_id::text, jsonb_build_object('force_reset', v_force));
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'create_user', jsonb_build_object('id', v_id));
end;
$function$;
create or replace function public.update_user(p_client_event_id uuid, p_user_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid;
  v_prior jsonb;
  u public.users;
  v_role uuid := coalesce(nullif(p ->> 'role_id', '')::uuid, null);
  v_locations uuid[];
  v_email text := lower(btrim(coalesce(p ->> 'email', '')));
  v_old_tier int;
  v_new_tier int;
  v_landing text;
  v_landing_changed boolean;
  v_email_changed boolean;
begin
  v_entity := private.require_permission('users.manage');
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'update_user');
  if v_prior is not null then return v_prior; end if;
  perform private.hold_super_admins(v_entity);
  perform private.require_permission('users.manage'); -- again: the caller may have been suspended during the wait
  u := private.require_manageable_user(v_entity, p_user_id);
  if p ? 'location_ids' then
    v_locations := (select coalesce(array_agg(x::uuid), '{}') from jsonb_array_elements_text(p -> 'location_ids') x);
  else
    v_locations := (select coalesce(array_agg(location_id), '{}') from public.user_locations where user_id = p_user_id);
  end if;
  if v_role is not null or p ? 'location_ids' then
    v_new_tier := private.check_assignment(v_entity, coalesce(v_role, u.role_id), v_locations);
    select tier into v_old_tier from public.roles where id = u.role_id;
    if v_old_tier = 1 and v_new_tier = 2 then perform private.require_other_super_admin(v_entity, p_user_id); end if;
  end if;
  v_email_changed := p ? 'email' and v_email <> lower(u.email);
  if v_email_changed then
    if private.is_super_admin_user(p_user_id) then perform private.fail('super_admin_email_fixed'); end if;
    if not private.is_super_admin() then perform private.fail('forbidden', 'super_admin'); end if;
    if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then perform private.fail('invalid_email'); end if;
    if exists (select 1 from public.users where lower(email) = v_email and id <> p_user_id)
       or exists (select 1 from public.platform_admins where lower(email) = v_email) then perform private.fail('email_taken'); end if;
  end if;

  -- Landing page: only users.landing_page holders change it, and only to a page the
  -- (new) role allows. A role or location change that makes the old page impossible clears it.
  v_landing := case when p ? 'landing_page' then nullif(p ->> 'landing_page', '') else u.landing_page end;
  v_landing_changed := v_landing is distinct from u.landing_page;
  if v_landing_changed and not private.has_permission('users.landing_page') then perform private.fail('forbidden', 'users.landing_page'); end if;
  if not private.landing_page_allowed(v_entity, p_user_id, coalesce(v_role, u.role_id), v_locations, v_landing) then
    if v_landing_changed then perform private.fail('landing_page_not_allowed'); end if;
    v_landing := null;
    v_landing_changed := true;
  end if;

  update public.users set
    email = case when v_email_changed then v_email else email end,
    phone = case when p ? 'phone' then private.clean_phone(p ->> 'phone') else phone end,
    employee_id = case when p ? 'employee_id' then nullif(btrim(p ->> 'employee_id'), '') else employee_id end,
    role_id = coalesce(v_role, role_id),
    landing_page = v_landing
  where id = p_user_id;
  perform private.put_names(p_user_id, p);
  if v_email_changed then perform private.apply_email(p_user_id, v_email); end if;
  if p ? 'location_ids' then
    delete from public.user_locations where user_id = p_user_id and not (location_id = any (v_locations));
    insert into public.user_locations (entity_id, user_id, location_id)
    select v_entity, p_user_id, l from unnest(v_locations) l on conflict do nothing;
  end if;
  perform private.audit(v_entity, 'users.updated', 'user', p_user_id::text,
    jsonb_build_object('changed', (select jsonb_agg(k) from jsonb_object_keys(p) k),
      'role_id', v_role, 'location_ids', case when p ? 'location_ids' then to_jsonb(v_locations) end,
      'landing_page', case when v_landing_changed then to_jsonb(v_landing) end));
  return private.receipt_put(v_entity, p_client_event_id, 'update_user', jsonb_build_object('ok', true));
exception when sqlstate 'P0001' then
  if private.person_refused(p_user_id, 'update_user', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$function$;
create or replace function public.update_my_profile(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_entity(); v_uid uuid := (select auth.uid());
begin
  if p ? 'full_name' and not p ? 'first_name' then perform private.names_of(p); end if; -- an empty name is refused, not passed over
  perform private.put_names(v_uid, p);
  update public.users set
    employee_id = case when p ? 'employee_id' then nullif(btrim(p ->> 'employee_id'), '') else employee_id end,
    phone = case when p ? 'phone' then private.clean_phone(p ->> 'phone') else phone end,
    theme = case when p ? 'theme' then nullif(p ->> 'theme', '') else theme end
  where id = v_uid;
  perform private.audit(v_entity, 'users.profile_updated', 'user', v_uid::text,
    jsonb_build_object('changed', (select jsonb_agg(k) from jsonb_object_keys(p) k)));
  return jsonb_build_object('ok', true);
end;
$function$;
create or replace function private.create_organisation(p jsonb, p_admin uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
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
  v_start date;
  v_plan public.plans;
begin
  if v_slug !~ '^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$' then perform private.fail('invalid_slug'); end if;
  if exists (select 1 from public.entities where slug = v_slug) then perform private.fail('slug_taken'); end if;
  if not private.valid_time_zone(v_tz) then perform private.fail('invalid_time_zone'); end if;
  select * into v_plan from public.plans where id = nullif(p ->> 'plan_id', '')::uuid and active;
  if v_plan.id is null then perform private.fail('invalid_plan'); end if;

  insert into public.entities (org_number, slug, name, location_word, location_word_plural,
    default_country, default_country_code, default_time_zone, default_time_format, default_date_format)
  values (v_org, v_slug, btrim(p ->> 'name'),
    coalesce(nullif(btrim(p ->> 'location_word'), ''), 'Location'),
    coalesce(nullif(btrim(p ->> 'location_word_plural'), ''), nullif(btrim(p ->> 'location_word'), '') || 's', 'Locations'),
    coalesce(nullif(p ->> 'country', ''), 'IN'), coalesce(nullif(p ->> 'country_code', ''), '+91'), v_tz,
    coalesce(nullif(p ->> 'time_format', ''), '12h'), coalesce(nullif(p ->> 'date_format', ''), 'ddd, DD MMM YYYY'))
  returning id into v_entity;

  v_start := coalesce(nullif(p ->> 'term_start', '')::date, private.today_of(v_entity));
  insert into public.subscriptions (entity_id, plan_id, plan_name, term_start, term_end)
  values (v_entity, v_plan.id, v_plan.name, v_start, coalesce(nullif(p ->> 'term_end', '')::date, (v_start + interval '1 month')::date - 1));
  perform private.check_term(v_start, nullif(p ->> 'term_end', '')::date);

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
  if exists (select 1 from public.users where lower(username) = lower(btrim(v_admin ->> 'username'))) then
    perform private.fail('username_taken');
  end if;
  if exists (select 1 from public.users where lower(email) = lower(btrim(v_admin ->> 'email')))
     or exists (select 1 from public.platform_admins pa where pa.active and pa.email = lower(btrim(v_admin ->> 'email'))) then perform private.fail('email_taken'); end if;
  insert into public.users (id, entity_id, username, full_name, email, phone, employee_id, role_id, status, last_location_id, force_password_reset)
  values (v_user, v_entity, lower(btrim(v_admin ->> 'username')), (select n.full_name from private.names_of(v_admin) n), lower(btrim(v_admin ->> 'email')),
    private.clean_phone(v_admin ->> 'phone'), nullif(btrim(v_admin ->> 'employee_id'), ''), v_role, 'invited', v_location, true);
  perform private.put_names(v_user, v_admin);
  insert into private.auth_provisioning (user_id, email) values (v_user, lower(btrim(v_admin ->> 'email')));

  for v_label in select * from jsonb_to_recordset(coalesce(p -> 'labels', '[]'::jsonb)) as x(key text, singular text, plural text) loop
    if not exists (select 1 from public.labels l where l.entity_id is null and l.key = v_label.key) then
      perform private.fail('unknown_label', v_label.key);
    end if;
    insert into public.labels (entity_id, key, singular, plural, updated_by)
    values (v_entity, v_label.key, btrim(v_label.singular), btrim(v_label.plural), null);
  end loop;

  v_result := jsonb_build_object('entity_id', v_entity, 'org_number', v_org, 'user_id', v_user, 'location_id', v_location);
  perform private.audit(v_entity, 'organisations.onboarded', 'entity', v_entity::text,
    jsonb_build_object('org_number', v_org, 'location_id', v_location, 'super_admin_user_id', v_user), null, 'product_admin', p_admin);
  return v_result;
end;
$function$;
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
      'setup_completed', e.setup_completed_at is not null),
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

-- ---------------------------------------------------------------- who did it
create or replace function private.user_name(p uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select case when private.has_permission('contacts.view') then private.display_name(users) else 'Staff ' || upper(left(md5(id::text), 4)) end
  from public.users where id = p $function$;
create or replace function public.bookings_for_day(p_location_id uuid, p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('bookings.view'); v_names boolean; v_full boolean;
begin
  perform private.require_location(p_location_id);
  v_names := private.allowed_at('contacts.view', p_location_id);
  v_full := private.allowed_at('contacts.phone_full', p_location_id);
  return jsonb_build_object(
    'bookings', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.id, 'reference', b.reference, 'shift_id', b.shift_id, 'provider_id', b.provider_id,
        'provider_name', pv.name, 'bracket_start', b.bracket_start, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'person_name', case when v_names then pr.name end,
        'phone', case when v_full then c.phone_e164 else private.mask_phone(c.phone_e164) end, 'no_mobile', b.no_mobile, 'source_kind', b.source_kind,
        'booked_by', private.display_name(u), 'created_at', b.created_at, 'status', b.status, 'outcome', b.outcome) order by s.starts_at, pv.name, b.created_at)
      from public.bookings b
      join public.persons pr on pr.id = b.person_id
      left join public.contacts c on c.id = pr.contact_id
      join public.providers pv on pv.id = b.provider_id
      join public.shifts s on s.id = b.shift_id
      left join public.users u on u.id = b.source_user_id
      where b.entity_id = v_entity and b.location_id = p_location_id and b.business_date = p_date
        and (b.status = 'booked' or b.outcome = 'checked_in')), '[]'::jsonb),
    'cancelled_shifts', coalesce((
      select jsonb_agg(jsonb_build_object('shift_id', s.id, 'provider_name', pv.name,
        'to_call', (select count(*) from public.shift_call_list cl where cl.shift_id = s.id and cl.reached_at is null)))
      from public.shifts s join public.providers pv on pv.id = s.provider_id
      where s.entity_id = v_entity and s.location_id = p_location_id and s.business_date = p_date and s.status = 'cancelled'
        and exists (select 1 from public.shift_call_list cl where cl.shift_id = s.id)), '[]'::jsonb));
end;
$function$;
create or replace function public.booking_list(p_list_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('bookings.create'); l public.booking_lists; v_names boolean; v_full boolean;
begin
  select * into l from public.booking_lists where id = p_list_id and entity_id = v_entity;
  if l.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(l.location_id);
  v_names := private.allowed_at('contacts.view', l.location_id);
  v_full := private.allowed_at('contacts.phone_full', l.location_id);
  return jsonb_build_object('id', l.id, 'location_id', l.location_id, 'consent', l.consent, 'created_at', l.created_at,
    -- Who confirmed a consent is proof, so it names the whole person (D-0464).
    'confirmed_by', (select u.full_name from public.users u where u.id = l.confirmed_by),
    'organisation_name', (select e.name from public.entities e where e.id = l.entity_id), 'location_name', (select x.name from public.locations x where x.id = l.location_id),
    'template', private.setting_value(v_entity, 'messages.booking_reference_template', l.location_id),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('booking_id', b.id, 'reference', b.reference, 'status', b.status, 'business_date', b.business_date, 'starts_at', s.starts_at, 'ends_at', s.ends_at,
        'provider_name', pv.name, 'person_name', case when v_names then pr.name end, 'phone', private.phone_for_viewer(c.phone_e164, l.location_id),
        -- Asked again for each visitor: one who said no since then gets nothing.
        'wa_phone', case when v_full and b.status = 'booked' and l.consent and private.has_consent(v_entity, c.id) then c.phone_e164 end,
        'sent_at', w.sent_at) order by w.position)
      from public.booking_list_rows w join public.bookings b on b.id = w.booking_id join public.shifts s on s.id = b.shift_id join public.providers pv on pv.id = b.provider_id
      join public.persons pr on pr.id = b.person_id left join public.contacts c on c.id = pr.contact_id
      where w.list_id = l.id), '[]'::jsonb));
end;
$function$;
create or replace function public.booking_lists_recent(p_location_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('bookings.create');
begin
  perform private.require_location(p_location_id);
  return coalesce((select jsonb_agg(x.j order by x.at desc) from (
    select l.created_at as at, jsonb_build_object('id', l.id, 'created_at', l.created_at, 'consent', l.consent, 'confirmed_by', (select u.full_name from public.users u where u.id = l.confirmed_by),
      'bookings', (select count(*) from public.booking_list_rows w where w.list_id = l.id), 'sent', (select count(*) from public.booking_list_rows w where w.list_id = l.id and w.sent_at is not null)) j
    from public.booking_lists l where l.entity_id = v_entity and l.location_id = p_location_id order by l.created_at desc limit 20) x), '[]'::jsonb);
end;
$function$;
create or replace function public.visit_trail(p_visit_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('visits.view'); v public.visits;
begin
  select * into v from public.visits where id = p_visit_id and entity_id = v_entity;
  if v.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(v.location_id);
  return jsonb_build_object(
    'visit_id', v.id, 'status', v.status, 'outcome', v.outcome, 'checked_in_at', v.checked_in_at, 'checked_out_at', v.checked_out_at,
    'checkout_kind', v.checkout_kind,
    'tag_ids', coalesce((select jsonb_agg(vt.tag_id) from public.visit_tags vt where vt.visit_id = v.id), '[]'::jsonb),
    'booking', (select jsonb_build_object('created_at', b.created_at, 'source_kind', b.source_kind,
        'booked_by', (select private.display_name(u) from public.users u where u.id = b.source_user_id)) from public.bookings b where b.id = v.booking_id),
    'steps', coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'at', e.occurred_at, 'counter_name', c.name,
        'provider_name', (select name from public.providers where id = coalesce((e.data ->> 'provider_id')::uuid, (e.data ->> 'credited_provider_id')::uuid)),
        'recall', e.data ->> 'recall', 'stage', e.data ->> 'stage_name', 'by', private.display_name(u)) order by e.seq)
      from public.events e left join public.counters c on c.id = e.counter_id left join public.users u on u.id = e.actor_user_id
      where e.visit_id = v.id and e.kind not in ('event.undone', 'event.corrected', 'prompt.shown', 'prompt.answered', 'queue.transferred_out')
        and not exists (select 1 from public.events r where r.reverses_event_id = e.id)), '[]'::jsonb));
end;
$function$;
create or replace function public.register_contact(p_contact_id uuid, p_phone text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('contacts.view'); v_phone text; v_here boolean;
begin
  select phone_e164 into v_phone from public.contacts where id = p_contact_id and entity_id = v_entity and identity_removed_at is null;
  if not found then perform private.fail('not_found'); end if;
  v_here := private.known_here(p_contact_id);
  -- The card of another branch's visitor opens with the number that found it.
  if not v_here and not v_phone = any (private.exact_numbers(p_phone)) then perform private.fail('not_found'); end if;
  return jsonb_build_object(
    'contact_id', p_contact_id, 'phone', private.phone_for_viewer(v_phone), 'can_change', v_here,
    'persons', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.created_at)
      from public.persons p where p.contact_id = p_contact_id and p.identity_removed_at is null), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object('reference', b.reference, 'business_date', b.business_date, 'person_name', p.name,
        'location_name', l.name, 'provider_name', pv.name, 'status', b.status, 'outcome', b.outcome) order by b.business_date desc, b.bracket_start desc)
      from public.bookings b join public.persons p on p.id = b.person_id join public.locations l on l.id = b.location_id
      join public.providers pv on pv.id = b.provider_id
      where p.contact_id = p_contact_id), '[]'::jsonb),
    'consents', case when private.has_permission('contacts.manage') then coalesce((select jsonb_agg(jsonb_build_object('given', cs.given,
        'source', cs.source, 'confirmed', private.consent_confirmed(cs), 'by', u.full_name, 'created_at', coalesce(cs.confirmed_at, cs.created_at)) order by coalesce(cs.confirmed_at, cs.created_at) desc, cs.created_at desc)
      from public.consents cs left join public.users u on u.id = cs.recorded_by and cs.confirmed_at is not null where cs.contact_id = p_contact_id), '[]'::jsonb) end);
end;
$function$;

revoke all on function private.display_name(public.users), private.names_of(jsonb), private.put_names(uuid, jsonb) from public;
