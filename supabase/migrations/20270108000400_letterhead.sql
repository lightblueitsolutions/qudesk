-- Letterhead (v8.1 §8.14, D-0463): one for the organisation, and a location's own where it differs. It is the head and foot of
-- everything QuDesk prints. Names, address, numbers and logos are never copied here: they are read from their own records.
create table public.letterheads (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id) on delete cascade, -- made with the organisation, goes with it
  location_id uuid references public.locations (id),
  parts jsonb not null default '{}' check (jsonb_typeof(parts) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on column public.letterheads.location_id is 'Null: the organisation''s own.';
comment on column public.letterheads.parts is 'Of a location: only what differs. A part that is missing follows the organisation''s.';
create unique index letterheads_one on public.letterheads (entity_id, location_id) nulls not distinct;
create index letterheads_location_idx on public.letterheads (location_id) where location_id is not null;
create trigger letterheads_updated_at before update on public.letterheads for each row execute function private.set_updated_at();
alter table public.letterheads enable row level security;
revoke all on public.letterheads from anon, authenticated;
grant select on public.letterheads to authenticated;
create policy letterheads_read on public.letterheads for select to authenticated
  using (entity_id = (select private.current_entity_id()) and (location_id is null or location_id = any ((select private.my_location_ids())::uuid[])));

/** Every part of a letterhead with the value it has when nobody chose: the same list as LETTERHEAD in lib/print/letterhead.ts. */
create function private.letterhead_defaults() returns jsonb language sql immutable set search_path = '' as $$
  select '{"head_location_logo": true, "head_organisation_logo": false, "head_organisation": false, "head_location_name": true, "head_local_name": true,
    "head_address_line1": false, "head_address_line2": false, "head_address_line3": false, "head_city": true, "head_region": false, "head_postal_code": false,
    "head_country": false, "head_phone": true, "head_email": false, "foot_support": true, "preprinted": false,
    "logo_position": "centre", "head_lines": [], "foot_lines": []}'::jsonb
$$;
create function private.letterhead(p_entity uuid, p_location uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select private.letterhead_defaults()
    || coalesce((select h.parts from public.letterheads h where h.entity_id = p_entity and h.location_id is null), '{}')
    || coalesce((select h.parts from public.letterheads h where h.entity_id = p_entity and h.location_id = p_location), '{}')
$$;

-- What prints today stays as it is: the organisation starts without the support contact in the foot, and a location that
-- chose its own head on its Printing page keeps it as its own letterhead.
insert into public.letterheads (entity_id, parts) select id, '{"foot_support": false}' from public.entities;
insert into public.letterheads (entity_id, location_id, parts)
select s.entity_id, l.id, o.own from public.settings s join public.locations l on l.id = s.scope_id and l.entity_id = s.entity_id
cross join lateral (select jsonb_object_agg(x.key, x.value) own from jsonb_each(s.value) x
  where x.key like 'head\_%' and private.letterhead_defaults() ? x.key and jsonb_typeof(x.value) = 'boolean' and x.value <> private.letterhead_defaults() -> x.key) o
where s.key = 'print.token_template' and s.level = 'location' and jsonb_typeof(s.value) = 'object' and o.own is not null;

create or replace function private.seed_lists()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.seed_reasons(new.id);
  insert into public.letterheads (entity_id) values (new.id);
  return new;
end;
$function$;

-- ---------------------------------------------------------------- saving
/** The parts of a letterhead as they were sent, checked. A part that was not sent is left out. */
create function private.letterhead_data(p jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare v jsonb := '{}'; k text; x jsonb; v_lines jsonb; v_most int;
begin
  for k, x in select key, value from jsonb_each(p) where private.letterhead_defaults() ? key loop
    if k = 'logo_position' then
      if x #>> '{}' is null or x #>> '{}' not in ('left', 'centre', 'right') then perform private.fail('invalid_letterhead', k); end if;
    elsif k in ('head_lines', 'foot_lines') then
      v_most := case k when 'head_lines' then 4 else 3 end;
      if jsonb_typeof(x) <> 'array' then perform private.fail('invalid_letterhead', k); end if;
      select coalesce(jsonb_agg(btrim(l) order by n), '[]') into v_lines from jsonb_array_elements_text(x) with ordinality t (l, n) where btrim(coalesce(l, '')) <> '';
      if jsonb_array_length(v_lines) > v_most or exists (select 1 from jsonb_array_elements_text(v_lines) l where char_length(l) > 100 or l ~ '[[:cntrl:]]') then
        perform private.fail('invalid_letterhead', k);
      end if;
      x := v_lines;
    elsif jsonb_typeof(x) <> 'boolean' then perform private.fail('invalid_letterhead', k);
    end if;
    v := v || jsonb_build_object(k, x);
  end loop;
  return v;
end;
$$;

/** The organisation's letterhead (no location), or a location's own. Of a location only what differs is kept, so the rest follows the organisation's. */
create function public.save_letterhead(p_client_event_id uuid, p_location_id uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_permission('letterheads.manage'); v_prior jsonb; v_before jsonb; v_new jsonb; v_base jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_letterhead');
  if v_prior is not null then return v_prior; end if;
  if p_location_id is null then perform private.require_applies_to(null); else perform private.require_location(p_location_id); end if;
  perform 1 from public.entities where id = v_entity for update;
  v_before := private.letterhead(v_entity, p_location_id);
  v_new := v_before || private.letterhead_data(coalesce(p, '{}'));
  if p_location_id is not null then
    v_base := private.letterhead(v_entity, null);
    select coalesce(jsonb_object_agg(key, value), '{}') into v_new from jsonb_each(v_new) where value is distinct from v_base -> key;
  end if;
  insert into public.letterheads (entity_id, location_id, parts) values (v_entity, p_location_id, v_new)
    on conflict (entity_id, location_id) do update set parts = excluded.parts;
  v_new := private.letterhead(v_entity, p_location_id);
  perform private.audit(v_entity, 'letterheads.updated', 'letterhead', coalesce(p_location_id, v_entity)::text, jsonb_build_object(
    'before', (select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(v_before) where value is distinct from v_new -> key),
    'after', (select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(v_new) where value is distinct from v_before -> key)), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'save_letterhead', jsonb_build_object('ok', true));
end;
$$;
/** A location goes back to the organisation's letterhead. The organisation's own always stays. */
create function public.delete_letterhead(p_client_event_id uuid, p_location_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_permission('letterheads.delete'); v_prior jsonb; v_old jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_letterhead');
  if v_prior is not null then return v_prior; end if;
  if p_location_id is null then perform private.fail('letterhead_stays'); end if;
  perform private.require_location(p_location_id);
  delete from public.letterheads where entity_id = v_entity and location_id = p_location_id returning parts into v_old;
  if v_old is null then perform private.fail('not_found'); end if;
  perform private.audit(v_entity, 'letterheads.deleted', 'letterhead', p_location_id::text, jsonb_build_object('before', v_old), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_letterhead', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- printing
/** What a print shows at this location: the lines chosen on its Printing page, with the letterhead over them. */
create function private.print_fields(p_entity uuid, p_location uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select case when jsonb_typeof(s.v) = 'object' then s.v else '{}' end || private.letterhead(p_entity, p_location)
  from (select private.setting_value(p_entity, 'print.token_template', p_location) v) s
$$;
create or replace function private.print_head(p_location uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'organisation_name', e.name, 'organisation_logo', e.logo_path, 'location_logo', l.logo_path,
    'location_name', l.name, 'local_name', l.local_name, 'address_line1', l.address_line1, 'address_line2', l.address_line2, 'address_line3', l.address_line3, 'email', l.email,
    'support_name', e.support_name, 'support_phone', e.support_phone, 'support_email', e.support_email,
    'city', l.city, 'region', l.region, 'postal_code', l.postal_code, 'country', l.address_country, 'phone', l.phone)
  from public.locations l join public.entities e on e.id = l.entity_id where l.id = p_location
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
    'fields', private.print_fields(v_entity, v.location_id),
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
declare v_entity uuid := private.require_permission('orders.advance'); o public.pipeline_orders; v public.visits; v_fields jsonb;
begin
  select * into o from public.pipeline_orders where id = p_order_id and entity_id = v_entity;
  if o.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(o.location_id);
  perform private.require_pipeline_counter(o.pipeline_id, o.location_id, null);
  select * into v from public.visits where id = o.visit_id;
  v_fields := private.setting_value(v_entity, 'print.slip_template', o.location_id, 'pipeline', o.pipeline_id);
  return jsonb_build_object(
    'slip_fields', v_fields,
    'token', private.token_text(v.entity_id, v.token_series, v.token_number),
    'person_name', case when private.allowed_at('contacts.view', o.location_id) and v_fields -> 'name' is distinct from 'false'::jsonb then (select name from public.persons where id = v.person_id) end,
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
    'fields', private.print_fields(v_entity, o.location_id),
    'location_id', o.location_id, 'qr_code', private.print_qr_code(v_entity, o.location_id));
end;
$function$;

-- ---------------------------------------------------------------- rights
insert into public.permission_catalogue (key, module, description) values
  ('letterheads.view', 'letterheads', 'See the letterheads'), ('letterheads.manage', 'letterheads', 'Edit the letterheads'), ('letterheads.delete', 'letterheads', 'Remove a location''s own letterhead')
on conflict (key) do nothing;
-- Whoever looks after the print texts looks after the letterheads.
insert into public.role_permissions (entity_id, role_id, permission_key)
select rp.entity_id, rp.role_id, x.key from public.role_permissions rp
join (values ('templates.view', 'letterheads.view'), ('templates.manage', 'letterheads.manage'), ('templates.manage', 'letterheads.delete')) x (had, key) on x.had = rp.permission_key
on conflict (role_id, permission_key) do nothing;

create or replace function private.permission_module(p_key text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when p_key in ('bookings.view', 'bookings.create', 'bookings.edit', 'bookings.cancel', 'bookings.no_mobile') then 'bookings'
    when p_key in ('visits.view', 'visits.create', 'visits.walk_in', 'visits.checkout', 'visits.reprint') then 'arrival'
    when p_key in ('calls.create', 'calls.manage', 'calls.out_of_order', 'transfers.create', 'returning.create', 'direct_tokens.create') then 'calling'
    when p_key in ('touches.create', 'orders.create', 'orders.advance', 'orders.otc_token') then 'stops'
    when p_key in ('contacts.view', 'contacts.phone_full', 'contacts.manage') then 'register'
    when p_key in ('locations.view', 'locations.manage', 'locations.delete', 'settings.location_regional.manage', 'halls.view', 'halls.manage', 'halls.delete', 'counters.view', 'counters.manage', 'counters.delete', 'queues.manage', 'providers.view', 'providers.manage', 'providers.delete', 'shifts.view', 'shifts.manage', 'pipelines.view', 'pipelines.manage', 'pipelines.delete', 'displays.view', 'displays.manage', 'displays.delete', 'booking_links.view', 'booking_links.manage', 'booking_links.delete', 'holidays.view', 'holidays.manage', 'holidays.delete', 'reasons.view', 'reasons.manage', 'reasons.delete', 'letterheads.view', 'letterheads.manage', 'letterheads.delete', 'shift_patterns.view', 'shift_patterns.manage', 'shift_patterns.delete', 'messaging.view', 'messaging.manage', 'templates.view', 'templates.manage') then 'setup'
    when p_key in ('users.view', 'users.manage', 'users.delete', 'users.landing_page', 'users.reset_2fa', 'users.no_admin_set_password', 'users.no_skip_forced_change', 'roles.view', 'roles.manage', 'roles.delete') then 'access'
    when p_key in ('organisation.view', 'organisation.manage', 'subscription.view', 'terminology.view', 'terminology.manage', 'general_rules.view', 'general_rules.manage', 'retention.view', 'retention.manage', 'queue_rules.view', 'queue_rules.manage', 'prompt_rules.view', 'prompt_rules.manage', 'checkout_rules.view', 'checkout_rules.manage', 'booking_rules.view', 'booking_rules.manage', 'ai_assistant.view', 'ai_assistant.manage') then 'settings'
    when p_key in ('live.view', 'reports.view', 'reports.own_stats', 'reports.compare_locations') then 'monitoring'
    when p_key like 'reports.%' then 'monitoring'
    when p_key in ('audit.view', 'audit.export', 'privacy.manage') then 'oversight'
  end
$function$;

-- A role may start on the new page.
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
    when '/displays/preview' then array['displays.view'] end;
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

revoke all on function private.letterhead_defaults(), private.letterhead(uuid, uuid), private.letterhead_data(jsonb), private.print_fields(uuid, uuid) from public;
revoke all on function public.save_letterhead(uuid, uuid, jsonb), public.delete_letterhead(uuid, uuid) from public;
grant execute on function public.save_letterhead(uuid, uuid, jsonb), public.delete_letterhead(uuid, uuid) to authenticated;
