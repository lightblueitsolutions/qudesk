-- ---------------------------------------------------------------- single-key shortcuts can be switched off (v8.1 §9.11, WCAG 2.1.4; D-0471)
alter table public.users add column single_keys_on boolean not null default true;
comment on column public.users.single_keys_on is 'False: one letter alone never opens or does anything for this person, on every device.';
create or replace function public.set_my_preferences(p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_entity(); v_loc uuid := nullif(p ->> 'last_location_id', '')::uuid;
begin
  if v_loc is not null and not (v_loc = any (private.my_location_ids())) then perform private.fail('location_forbidden'); end if;
  update public.users set
    theme = case when p ? 'theme' then nullif(p ->> 'theme', '') else theme end,
    single_keys_on = case when p ? 'single_keys_on' then coalesce((p ->> 'single_keys_on')::boolean, true) else single_keys_on end,
    last_location_id = coalesce(v_loc, last_location_id)
  where id = (select auth.uid());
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
      'avatar_path', u.avatar_path, 'theme', u.theme, 'single_keys_on', u.single_keys_on, 'landing_page', u.landing_page, 'status', u.status,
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
