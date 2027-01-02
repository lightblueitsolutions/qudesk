-- The last open lines of the standard's fixed rules that code can close (D-0482 to D-0484).

-- ---------------------------------------------------------------- addresses that reveal no company (v8.1 §1.6, D-0482)
-- A long code is the whole address: it is unique, so the organisation is no longer named beside it. A short one from
-- before still needs its organisation, and ends as D-0383 says.
create or replace function private.open_link(p_slug text, p_code text)
 RETURNS booking_links
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select bl.* from public.booking_links bl
  join public.entities e on e.id = bl.entity_id
  join public.locations l on l.id = bl.location_id
  where (bl.code_hash = private.long_code_hash(btrim(coalesce(p_code, '')))
      or (e.slug = lower(btrim(coalesce(p_slug, ''))) and bl.code = btrim(coalesce(p_code, '')) and coalesce(bl.code_ends_at, 'infinity') > now()))
    and bl.active and bl.deleted_at is null and bl.expires_at > now() and l.deleted_at is null and e.status = 'active'
  limit 1
$function$;

-- No short code is made any more, for a link or for a print. Those given out before run to their end.
create or replace function public.save_booking_link(p_client_event_id uuid, p_location_id uuid, p_link_id uuid, p jsonb)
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
  v_hash text := nullif(p ->> 'code_hash', '');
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
  if v_hash is not null and v_hash !~ '^[0-9a-f]{64}$' then perform private.fail('invalid_setting'); end if;
  if v_id is null then
    if v_hash is null then perform private.fail('invalid_setting'); end if;
    insert into public.booking_links (entity_id, location_id, provider_id, label, code_hash, active, expires_at)
    values (v_entity, p_location_id, v_provider, v_label, v_hash, v_active, coalesce(v_expires, now() + interval '1 year')) returning id into v_id;
  else
    if private.record_location('booking_links', v_id) <> p_location_id then perform private.fail('not_found'); end if;
    update public.booking_links set label = v_label, provider_id = v_provider, active = v_active, expires_at = coalesce(v_expires, expires_at)
      where id = v_id returning code into v_code;
  end if;
  perform private.audit(v_entity, case when p_link_id is null then 'booking_links.created' else 'booking_links.updated' end, 'booking_link', v_id::text,
    jsonb_build_object('label', v_label, 'provider_id', v_provider, 'active', v_active, 'expires_on', v_on), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'save_booking_link', jsonb_build_object('id', v_id, 'code', v_code, 'code_hash', v_hash));
end;
$function$;

/** Whether prints of this location carry a QR. The website's server makes the code itself and hands over its SHA-256 (qr_register). */
create or replace function private.print_qr_code(p_entity uuid, p_location uuid) returns text
language sql stable security definer set search_path = '' as $$
  select 'on' where private.setting_value(p_entity, 'print.qr_enabled', p_location) = 'true'::jsonb
$$;

-- ---------------------------------------------------------------- every phone number with its country code (v8.1 §12.4)
alter table private.code_mobiles add constraint code_mobiles_phone_check check (phone ~ '^\+[1-9][0-9]{6,14}$');
alter table private.mobile_codes add constraint mobile_codes_phone_check check (phone ~ '^\+[1-9][0-9]{6,14}$');

-- ---------------------------------------------------------------- a start page asks what the page itself asks (D-0470)
create or replace function private.landing_page_allowed(p_entity uuid, p_user uuid, p_role uuid, p_locations uuid[], p_path text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_perms text[] := private.role_permission_keys(p_role);
  v_super boolean := exists (select 1 from public.roles r where r.id = p_role and r.tier = 1);
  v_locs uuid[] := private.locations_for(p_entity, p_role, p_locations);
  v_need text[];
  v_id uuid;
  m text[];
begin
  if p_path is null then return true; end if;
  if p_path in ('/counter', '/notifications', '/profile') then return true; end if;
  if p_path = '/all' then return cardinality(v_locs) >= 2; end if;
  v_need := case p_path
    when '/today' then array['reports.view']
    when '/live' then array['live.view']
    when '/bookings' then array['bookings.view']
    when '/register' then array['contacts.view']
    when '/shifts' then array['shifts.view', 'shifts.manage']
    when '/displays/preview' then array['displays.manage'] end;
  if v_need is null then
    m := regexp_match(p_path, '^/reports/([a-z_]+)$');
    if m is not null then
      if not (m[1] = any (array['onward', 'discipline', 'mix', 'lead_time', 'arrival', 'service', 'wait', 'turnaround',
          'pipeline', 'lost', 'source', 'heatmap', 'transfers', 'uptime', 'forecast', 'walked_out'])) then return false; end if;
      v_need := array['reports.' || m[1] || '.view', 'reports.all'];
    end if;
  end if;
  if v_need is null then
    m := regexp_match(p_path, '^/settings/([a-z-]+)$');
    if m is not null then
      v_need := case m[1]
        when 'organisation' then array['organisation.view']
        when 'subscription' then array['subscription.view']
        when 'locations' then array['locations.view']
        when 'users' then array['users.view']
        when 'roles' then array['roles.view']
        when 'words' then array['terminology.view']
        when 'templates' then array['templates.view']
        when 'booking-links' then array['booking_links.view']
        when 'holidays' then array['holidays.view']
        when 'reasons' then array['reasons.view']
        when 'letterhead' then array['letterheads.view']
        when 'tags' then array['tags.view']
        when 'halls' then array['halls.view']
        when 'counters' then array['counters.view']
        when 'providers' then array['providers.view']
        when 'pipelines' then array['pipelines.view']
        when 'displays' then array['displays.view']
        when 'shift-patterns' then array['shift_patterns.view']
        when 'general-rules' then array['general_rules.view']
        when 'ai-assistant' then array['super_admin.only']
        when 'data-retention' then array['retention.view']
        when 'queue-rules' then array['queue_rules.view']
        when 'prompts-and-warnings' then array['prompt_rules.view']
        when 'checkout-rules' then array['checkout_rules.view']
        when 'booking-rules' then array['booking_rules.view']
        when 'messaging' then array['messaging.view']
        when 'audit' then array['audit.view', 'privacy.manage']
        when 'staff' then array['users.view']
        when 'location' then array['locations.view']
        when 'rules' then array['queue_rules.view']
        when 'privacy' then array['audit.view', 'privacy.manage'] end;
      if v_need is null then return false; end if;
    end if;
  end if;
  if v_need is not null then return v_super or v_need && v_perms; end if;

  m := regexp_match(p_path, '^/w/hall/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$');
  if m is not null then
    v_id := m[1]::uuid;
    return exists (select 1 from public.halls h where h.id = v_id and h.entity_id = p_entity and h.deleted_at is null and h.location_id = any (v_locs))
      and (v_super or 'calls.manage' = any (v_perms));
  end if;
  m := regexp_match(p_path, '^/w/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$');
  if m is not null then
    v_id := m[1]::uuid;
    if not exists (select 1 from public.counters c where c.id = v_id and c.entity_id = p_entity and c.deleted_at is null and c.location_id = any (v_locs)) then
      return false;
    end if;
    return v_super or 'counters.manage' = any (v_perms)
      or not private.counter_taken(v_id)
      or exists (select 1 from public.user_counters uc where uc.counter_id = v_id and uc.user_id = p_user);
  end if;
  return false;
end;
$function$;

-- ---------------------------------------------------------------- the first location has its contact number and email too (v8.1 §3.3, D-0467)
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
  update public.locations set phone = private.clean_phone(p -> 'location' ->> 'phone'), email = private.clean_email(p -> 'location' ->> 'email') where id = v_location;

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
create or replace function public.console_create_organisation(p_secret text, p_session_hash text, p_client_event_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b record; r jsonb;
begin
  b := private.console_begin(p_secret, p_session_hash, p_client_event_id, 'console_create_organisation', null);
  if b.prior is not null then return b.prior; end if;
  if private.clean_phone(p -> 'location' ->> 'phone') is null or private.clean_email(p -> 'location' ->> 'email') is null then perform private.fail('location_contact_required'); end if;
  r := private.create_organisation(p, b.admin);
  perform private.console_log(b.admin, 'organisation.added', (r ->> 'entity_id')::uuid);
  return private.receipt_put(null, p_client_event_id, 'console_create_organisation', jsonb_build_object('org_number', r ->> 'org_number'));
end;
$function$;
