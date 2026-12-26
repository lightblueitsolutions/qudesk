-- Long links (D-0383, standard §1.6): a new booking link, and the code behind a printed QR, is 32 random bytes and only
-- its SHA-256 is stored. Short codes made before keep working until their own end.
alter table public.booking_links alter column code drop not null;
alter table public.booking_links add column code_hash text unique check (code_hash ~ '^[0-9a-f]{64}$');
-- When a link with a short code has got a long one: the last moment of the short one. Null: it ends with the link.
alter table public.booking_links add column code_ends_at timestamptz;
alter table public.booking_links add constraint booking_links_has_a_code check (code is not null or code_hash is not null) not valid;
alter table public.booking_links validate constraint booking_links_has_a_code;

create or replace function private.long_code_hash(p_code text)
 returns text language sql immutable set search_path to '' as $$
  select case when p_code ~ '^[A-Za-z0-9_-]{43}$' then encode(extensions.digest(p_code, 'sha256'), 'hex') end
$$;
revoke all on function private.long_code_hash(text) from public, anon, authenticated;

create or replace function private.open_link(p_slug text, p_code text)
 RETURNS booking_links
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select bl.* from public.booking_links bl
  join public.entities e on e.id = bl.entity_id
  join public.locations l on l.id = bl.location_id
  where e.slug = lower(btrim(coalesce(p_slug, '')))
    and (bl.code_hash = private.long_code_hash(btrim(coalesce(p_code, '')))
      or (bl.code = btrim(coalesce(p_code, '')) and coalesce(bl.code_ends_at, 'infinity') > now()))
    and bl.active and bl.deleted_at is null and bl.expires_at > now() and l.deleted_at is null and e.status = 'active'
  limit 1
$function$;

create or replace function private.open_link_checked(p_slug text, p_code text, p_ip text)
 RETURNS booking_links
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare bl public.booking_links;
begin
  -- Nobody finds a long code by trying, so a stranger's mistakes behind the same address never close one.
  if private.long_code_hash(btrim(coalesce(p_code, ''))) is not null then return private.open_link(p_slug, p_code); end if;
  if private.wrong_code_blocked('link', p_ip) then return null; end if;
  bl := private.open_link(p_slug, p_code);
  if bl.id is null and not exists (
      select 1 from public.booking_links x join public.entities e on e.id = x.entity_id
      where e.slug = lower(btrim(coalesce(p_slug, ''))) and x.code = btrim(coalesce(p_code, ''))) then
    perform private.wrong_code_hit('link', p_ip);
  end if;
  return bl;
end;
$function$;

create or replace function public.link_meta(p_secret text, p_slug text, p_code text, p_ip text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare bl public.booking_links; v_today date;
begin
  perform private.check_server_secret(p_secret);
  if not private.rate_hit('link_page:' || coalesce(p_ip, '?'), 600, interval '1 minute') then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  if private.long_code_hash(btrim(coalesce(p_code, ''))) is null and private.wrong_code_blocked('link', p_ip) then return jsonb_build_object('ok', false, 'reason', 'rate_limited'); end if;
  bl := private.open_link_checked(p_slug, p_code, p_ip);
  if bl.id is null then return jsonb_build_object('ok', false, 'reason', 'closed'); end if;
  v_today := private.business_date(bl.location_id);
  return (
    select jsonb_build_object('ok', true,
      'organisation_name', e.name, 'location_name', l.name,
      'phone', l.phone, 'logo_path', coalesce(l.logo_path, e.logo_path),
      'time_zone', private.location_tz(l.id),
      'time_format', coalesce(l.time_format, e.default_time_format),
      'provider', case when bl.provider_id is not null then (select jsonb_build_object('id', pv.id, 'name', pv.name) from public.providers pv where pv.id = bl.provider_id) end,
      'require_code', private.link_requires_code(bl.entity_id),
      'country_code', private.setting_value(bl.entity_id, 'regional.country_code', bl.location_id),
      'today', v_today,
      'dates', coalesce((select jsonb_agg(distinct s.business_date order by s.business_date) from public.shifts s
        where s.location_id = bl.location_id and s.status = 'active' and s.business_date between v_today and v_today + 30
          and (bl.provider_id is null or s.provider_id = bl.provider_id)
          and coalesce(s.online_cap, 1) > 0 and not private.shift_too_late(s)), '[]'::jsonb),
      'labels', private.public_labels(bl.entity_id, bl.location_id))
    from public.entities e join public.locations l on l.id = bl.location_id where e.id = bl.entity_id);
end;
$function$;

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
    -- The website before long links sends no code of its own and still gets a short one.
    while v_hash is null loop
      v_code := private.random_code(5);
      exit when not exists (select 1 from public.booking_links where code = v_code);
    end loop;
    insert into public.booking_links (entity_id, location_id, provider_id, label, code, code_hash, active, expires_at)
    values (v_entity, p_location_id, v_provider, v_label, v_code, v_hash, v_active, coalesce(v_expires, now() + interval '1 year')) returning id into v_id;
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

-- A new address for a link. One that already has a long code stops at once; a short one, which may stand on paper,
-- works on for 30 days at most, or until somebody ends it.
create or replace function public.renew_booking_link(p_client_event_id uuid, p_link_id uuid, p_code_hash text)
 returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_entity uuid := private.require_permission('booking_links.manage'); v_prior jsonb; v_loc uuid; bl public.booking_links;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'renew_booking_link');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.record_location('booking_links', p_link_id);
  if coalesce(p_code_hash, '') !~ '^[0-9a-f]{64}$' then perform private.fail('invalid_setting'); end if;
  update public.booking_links set code_hash = p_code_hash,
      code_ends_at = case when code is not null then least(coalesce(code_ends_at, 'infinity'), now() + interval '30 days') end
    where id = p_link_id and deleted_at is null returning * into bl;
  if bl.id is null then perform private.fail('not_found'); end if;
  perform private.audit(v_entity, 'booking_links.renewed', 'booking_link', p_link_id::text, jsonb_build_object('old_ends_at', bl.code_ends_at), v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'renew_booking_link', jsonb_build_object('id', bl.id, 'code_hash', bl.code_hash));
end;
$$;

create or replace function public.end_old_booking_code(p_client_event_id uuid, p_link_id uuid)
 returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_entity uuid := private.require_permission('booking_links.manage'); v_prior jsonb; v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'end_old_booking_code');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.record_location('booking_links', p_link_id);
  update public.booking_links set code_ends_at = now() where id = p_link_id and code is not null and code_hash is not null and coalesce(code_ends_at, 'infinity') > now();
  if not found then perform private.fail('not_found'); end if;
  perform private.audit(v_entity, 'booking_links.old_ended', 'booking_link', p_link_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'end_old_booking_code', jsonb_build_object('ok', true));
end;
$$;
revoke all on function public.renew_booking_link(uuid, uuid, text), public.end_old_booking_code(uuid, uuid) from public, anon;
grant execute on function public.renew_booking_link(uuid, uuid, text), public.end_old_booking_code(uuid, uuid) to authenticated;

-- The code behind a printed QR. The server makes a new one each month for each branch; a print of the last day of a
-- month still works for 30 days and more.
create table private.qr_codes (
  code_hash text primary key check (code_hash ~ '^[0-9a-f]{64}$'),
  entity_id uuid not null references public.entities (id) on delete cascade,
  location_id uuid not null references public.locations (id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index qr_codes_location_idx on private.qr_codes (entity_id, location_id);
alter table private.qr_codes enable row level security;

create or replace function public.qr_register(p_secret text, p_location_id uuid, p_code_hash text, p_expires_at timestamptz)
 returns boolean language plpgsql security definer set search_path to '' as $$
begin
  perform private.check_server_secret(p_secret);
  if coalesce(p_code_hash, '') !~ '^[0-9a-f]{64}$' or p_expires_at is null or p_expires_at > now() + interval '70 days' then perform private.fail('invalid_setting'); end if;
  insert into private.qr_codes (code_hash, entity_id, location_id, expires_at)
  select p_code_hash, l.entity_id, l.id, p_expires_at from public.locations l where l.id = p_location_id and l.deleted_at is null
  on conflict (code_hash) do nothing;
  delete from private.qr_codes where location_id = p_location_id and expires_at < now();
  return exists (select 1 from private.qr_codes where code_hash = p_code_hash and location_id = p_location_id);
end;
$$;
revoke all on function public.qr_register(text, uuid, text, timestamptz) from public, authenticated;
grant execute on function public.qr_register(text, uuid, text, timestamptz) to anon;

create or replace function public.qr_open(p_secret text, p_code text, p_ip text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid; v_location uuid; v_dest text; v_hash text := private.long_code_hash(p_code);
begin
  perform private.check_server_secret(p_secret);
  if v_hash is not null then
    select entity_id, location_id into v_entity, v_location from private.qr_codes where code_hash = v_hash and expires_at > now();
    if v_location is null then return null; end if;
  else
    -- A short code, from a print made before the long ones.
    if private.wrong_code_blocked('qr', p_ip) then return null; end if;
    if coalesce(p_code, '') !~ '^[a-z0-9]{8}$' then perform private.wrong_code_hit('qr', p_ip); return null; end if;
    select entity_id, location_id into v_entity, v_location from public.qr_links
    where (code = p_code and expires_at > now()) or (previous_code = p_code and previous_expires_at > now())
    limit 1;
    if v_location is null then perform private.wrong_code_hit('qr', p_ip); return null; end if;
  end if;
  v_dest := private.setting_value(v_entity, 'print.qr_destination', v_location) #>> '{}';
  if v_dest is null or v_dest !~ '^https://' then return null; end if;
  insert into public.qr_scans (entity_id, location_id, business_date, scans) values (v_entity, v_location, private.business_date(v_location), 1)
  on conflict (location_id, business_date) do update set scans = public.qr_scans.scans + 1;
  return v_dest;
end;
$function$;

create or replace function public.print_token(p_visit_id uuid, p_reprint boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('visits.view'); v public.visits; v_view jsonb; v_extra jsonb;
begin
  select * into v from public.visits where id = p_visit_id and entity_id = v_entity;
  if v.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(v.location_id);
  if p_reprint then
    if not private.has_permission('visits.reprint') then perform private.fail('forbidden', 'visits.reprint'); end if;
    if private.only_at_stops_without(v.location_id, 'counters.reprint_allowed') then perform private.fail('counter_cannot_reprint'); end if;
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
    'location_id', v.location_id, 'qr_code', private.print_qr_code(v_entity, v.location_id));
end;
$function$;

create or replace function public.print_slip(p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('orders.advance'); o public.pipeline_orders; v public.visits;
begin
  select * into o from public.pipeline_orders where id = p_order_id and entity_id = v_entity;
  if o.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(o.location_id);
  perform private.require_pipeline_counter(o.pipeline_id, o.location_id, null);
  select * into v from public.visits where id = o.visit_id;
  return jsonb_build_object(
    'token', case v.token_series when 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
    'person_name', case when private.allowed_at('contacts.view', o.location_id) then (select name from public.persons where id = v.person_id) end,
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
    'location_id', o.location_id, 'qr_code', private.print_qr_code(v_entity, o.location_id));
end;
$function$;
