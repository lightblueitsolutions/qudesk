-- Onboarding, the platform console, locations, users, roles and the shell context.
-- Every write: security definer, pinned search_path, permission check, validation,
-- idempotency receipt and an audit row in one transaction (06 §1.5).

-- ---------------------------------------------------------------- shared validation
create or replace function private.valid_time_zone(p text)
returns boolean
language sql
stable
set search_path = ''
as $$ select p is not null and exists (select 1 from pg_catalog.pg_timezone_names where name = p) $$;

create or replace function private.location_code_ok(p_format text, p_width int, p_code text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_format
    when 'numeric' then p_code ~ ('^[0-9]{' || p_width || '}$')
    when 'letters' then p_code ~ '^[A-Z]{2,8}$'
    when 'alphanumeric' then p_code ~ '^[A-Z0-9]{2,10}$'
    else false end
$$;

-- Next free code in the organisation's format (auto-generation, 07 §3.1).
create or replace function private.next_location_code(p_entity uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare e public.entities; v_n int;
begin
  select * into e from public.entities where id = p_entity;
  if e.location_id_format <> 'numeric' then return null; end if;
  select coalesce(max(l.location_code::int), 0) + 1 into v_n from public.locations l
    where l.entity_id = p_entity and l.location_code ~ '^[0-9]+$';
  if char_length(v_n::text) > e.location_id_width then return null; end if;
  return lpad(v_n::text, e.location_id_width, '0');
end;
$$;

create or replace function private.clean_phone(p text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare v text := nullif(btrim(coalesce(p, '')), '');
begin
  if v is null then return null; end if;
  if v !~ '^\+[1-9][0-9]{6,14}$' then perform private.fail('invalid_phone'); end if;
  return v;
end;
$$;

-- Writes one location after validating it against its organisation's rules.
create or replace function private.insert_location(p_entity uuid, p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  e public.entities;
  v_code text;
  v_id uuid;
  v_tz text := nullif(p ->> 'time_zone', '');
begin
  select * into e from public.entities where id = p_entity;
  v_code := upper(btrim(coalesce(nullif(p ->> 'location_code', ''), private.next_location_code(p_entity), '')));
  if not private.location_code_ok(e.location_id_format, e.location_id_width, v_code) then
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
  return v_id;
end;
$$;

-- Permissions a role holds (tier 1 = everything).
create or replace function private.role_permission_keys(p_role uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select case when r.tier = 1 then (select array_agg(key) from public.permission_catalogue)
    else coalesce((select array_agg(rp.permission_key) from public.role_permissions rp where rp.role_id = r.id), '{}') end
  from public.roles r where r.id = p_role
$$;

-- A non-super-admin may hand out only what they hold themselves.
create or replace function private.require_grantable(p_permissions text[])
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if private.is_super_admin() then return; end if;
  if exists (select 1 from unnest(coalesce(p_permissions, '{}')) k where not (k = any (private.my_permissions()))) then
    perform private.fail('cannot_grant_more_than_own');
  end if;
end;
$$;

-- ---------------------------------------------------------------- platform console (tier 0)
create table public.platform_support_sessions (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  admin_user_id uuid not null,
  reason text not null check (char_length(btrim(reason)) between 5 and 300),
  expires_at timestamptz not null default now() + interval '1 hour',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index platform_support_sessions_entity_idx on public.platform_support_sessions (entity_id, created_at desc);
alter table public.platform_support_sessions enable row level security;
create policy platform_support_sessions_read on public.platform_support_sessions
  for select to authenticated using ((select private.is_product_admin()));
grant select on public.platform_support_sessions to authenticated;

create or replace function private.require_product_admin()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_product_admin() then perform private.fail('forbidden'); end if;
end;
$$;

-- Creates an organisation, its super admin role and the template roles, its first
-- location, its first user (the super admin, invited), its subscription and any label
-- overrides, in one transaction. The super admin's first sign-in is a one-time code.
create or replace function public.platform_create_organisation(p_client_event_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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

  insert into public.entities (org_number, slug, name, location_word, location_word_plural, location_id_format,
    location_id_width, default_country, default_country_code, default_time_zone, default_time_format, default_date_format)
  values (v_org, v_slug, btrim(p ->> 'name'),
    coalesce(nullif(btrim(p ->> 'location_word'), ''), 'Location'),
    coalesce(nullif(btrim(p ->> 'location_word_plural'), ''), nullif(btrim(p ->> 'location_word'), '') || 's', 'Locations'),
    coalesce(nullif(p ->> 'location_id_format', ''), 'numeric'), coalesce((p ->> 'location_id_width')::int, 2),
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

  if lower(btrim(coalesce(v_admin ->> 'username', ''))) !~ '^[a-z0-9_-]{3,30}$' then perform private.fail('invalid_username'); end if;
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
$$;

create or replace function public.platform_set_organisation_status(p_client_event_id uuid, p_entity uuid, p_status text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_prior jsonb; v_old text;
begin
  perform private.require_product_admin();
  v_prior := private.receipt_get(null, p_client_event_id, 'platform_set_organisation_status');
  if v_prior is not null then return v_prior; end if;
  if p_status not in ('active', 'suspended') then perform private.fail('invalid_status'); end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then perform private.fail('reason_required'); end if;
  select status into v_old from public.entities where id = p_entity for update;
  if v_old is null then perform private.fail('not_found'); end if;
  update public.entities set status = p_status, suspended_at = case when p_status = 'suspended' then now() end where id = p_entity;
  update public.subscriptions set status = p_status where entity_id = p_entity and status <> 'cancelled';
  perform private.audit(null, 'organisations.status_changed', 'entity', p_entity::text,
    jsonb_build_object('before', v_old, 'after', p_status, 'reason', p_reason));
  perform private.audit(p_entity, 'organisations.status_changed', 'entity', p_entity::text,
    jsonb_build_object('before', v_old, 'after', p_status), null, 'product_admin');
  return private.receipt_put(null, p_client_event_id, 'platform_set_organisation_status', jsonb_build_object('ok', true));
end;
$$;

create or replace function public.platform_upsert_plan(p_client_event_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_prior jsonb; v_id uuid := nullif(p ->> 'id', '')::uuid;
begin
  perform private.require_product_admin();
  v_prior := private.receipt_get(null, p_client_event_id, 'platform_upsert_plan');
  if v_prior is not null then return v_prior; end if;
  if v_id is null then
    insert into public.plans (name, price_per_location_month, currency, included_users, included_counters, included_displays, active)
    values (btrim(p ->> 'name'), (p ->> 'price_per_location_month')::numeric, coalesce(p ->> 'currency', 'INR'),
      (p ->> 'included_users')::int, (p ->> 'included_counters')::int, (p ->> 'included_displays')::int,
      coalesce((p ->> 'active')::boolean, true))
    returning id into v_id;
  else
    update public.plans set name = btrim(p ->> 'name'), price_per_location_month = (p ->> 'price_per_location_month')::numeric,
      currency = coalesce(p ->> 'currency', currency), included_users = (p ->> 'included_users')::int,
      included_counters = (p ->> 'included_counters')::int, included_displays = (p ->> 'included_displays')::int,
      active = coalesce((p ->> 'active')::boolean, active)
    where id = v_id;
    if not found then perform private.fail('not_found'); end if;
  end if;
  perform private.audit(null, 'plans.saved', 'plan', v_id::text, p - 'id');
  return private.receipt_put(null, p_client_event_id, 'platform_upsert_plan', jsonb_build_object('id', v_id));
end;
$$;

-- Usage per organisation for the console. Counts only; no tenant personal data.
create or replace function public.platform_organisations()
returns table (id uuid, org_number text, slug text, name text, status text, location_word text, created_at timestamptz,
  plan_name text, locations bigint, users bigint, active_users bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_product_admin();
  return query
  select e.id, e.org_number, e.slug, e.name, e.status, e.location_word, e.created_at,
    (select p.name from public.subscriptions s join public.plans p on p.id = s.plan_id
      where s.entity_id = e.id order by s.started_at desc limit 1),
    (select count(*) from public.locations l where l.entity_id = e.id and l.deleted_at is null),
    (select count(*) from public.users u where u.entity_id = e.id and u.status <> 'deactivated'),
    (select count(*) from public.users u where u.entity_id = e.id and u.status = 'active')
  from public.entities e order by e.created_at desc;
end;
$$;

-- Support access (07 §3.3): names the organisation, records the reason in both audit
-- chains, and returns a read-only summary. Nothing else gives tier 0 tenant data.
create or replace function public.platform_support_view(p_client_event_id uuid, p_entity uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_result jsonb;
begin
  perform private.require_product_admin();
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then perform private.fail('reason_required'); end if;
  if not exists (select 1 from public.entities where id = p_entity) then perform private.fail('not_found'); end if;
  insert into public.platform_support_sessions (entity_id, admin_user_id, reason) values (p_entity, (select auth.uid()), btrim(p_reason));
  perform private.audit(p_entity, 'support.accessed', 'entity', p_entity::text, jsonb_build_object('reason', p_reason), null, 'product_admin');
  perform private.audit(null, 'support.accessed', 'entity', p_entity::text, jsonb_build_object('reason', p_reason));
  select jsonb_build_object(
    'entity', (select to_jsonb(e) - 'logo_path' from public.entities e where e.id = p_entity),
    'locations', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'code', l.location_code, 'name', l.name, 'time_zone', l.time_zone) order by l.location_code)
      from public.locations l where l.entity_id = p_entity and l.deleted_at is null), '[]'),
    'roles', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'tier', r.tier) order by r.tier, r.name)
      from public.roles r where r.entity_id = p_entity and r.deleted_at is null), '[]'),
    'user_counts', (select jsonb_object_agg(s, n) from (select u.status s, count(*) n from public.users u where u.entity_id = p_entity group by u.status) x),
    'settings', coalesce((select jsonb_agg(jsonb_build_object('level', s.level, 'scope_id', s.scope_id, 'key', s.key, 'value', s.value))
      from public.settings s where s.entity_id = p_entity), '[]')
  ) into v_result;
  return v_result;
end;
$$;

-- ---------------------------------------------------------------- organisation and locations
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
  v_has_locations boolean;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'update_organisation');
  if v_prior is not null then return v_prior; end if;
  select * into e from public.entities where id = v_entity for update;
  select exists (select 1 from public.locations where entity_id = v_entity) into v_has_locations;
  if v_has_locations and ((p ? 'location_id_format' and p ->> 'location_id_format' <> e.location_id_format)
       or (p ? 'location_id_width' and (p ->> 'location_id_width')::int <> e.location_id_width)) then
    perform private.fail('location_id_format_locked');
  end if;
  if p ? 'default_time_zone' and not private.valid_time_zone(p ->> 'default_time_zone') then perform private.fail('invalid_time_zone'); end if;
  update public.entities set
    name = coalesce(nullif(btrim(p ->> 'name'), ''), name),
    location_word = coalesce(nullif(btrim(p ->> 'location_word'), ''), location_word),
    location_word_plural = coalesce(nullif(btrim(p ->> 'location_word_plural'), ''), location_word_plural),
    location_id_format = coalesce(nullif(p ->> 'location_id_format', ''), location_id_format),
    location_id_width = coalesce((p ->> 'location_id_width')::int, location_id_width),
    default_country = coalesce(nullif(p ->> 'default_country', ''), default_country),
    default_country_code = coalesce(nullif(p ->> 'default_country_code', ''), default_country_code),
    default_time_zone = coalesce(nullif(p ->> 'default_time_zone', ''), default_time_zone),
    default_time_format = coalesce(nullif(p ->> 'default_time_format', ''), default_time_format),
    default_date_format = coalesce(nullif(p ->> 'default_date_format', ''), default_date_format),
    theme_colour = case when p ? 'theme_colour' then nullif(p ->> 'theme_colour', '') else theme_colour end
  where id = v_entity;
  perform private.audit(v_entity, 'organisations.updated', 'entity', v_entity::text,
    jsonb_build_object('changed', (select jsonb_agg(k) from jsonb_object_keys(p) k)) || jsonb_build_object('values', p));
  return private.receipt_put(v_entity, p_client_event_id, 'update_organisation', jsonb_build_object('ok', true));
end;
$$;

create or replace function public.create_location(p_client_event_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('locations.manage'); v_prior jsonb; v_id uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'create_location');
  if v_prior is not null then return v_prior; end if;
  if not private.is_super_admin() then perform private.fail('forbidden', 'super_admin'); end if;
  v_id := private.insert_location(v_entity, p);
  perform private.audit(v_entity, 'locations.created', 'location', v_id::text, p, v_id);
  return private.receipt_put(v_entity, p_client_event_id, 'create_location', jsonb_build_object('id', v_id));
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
  v_other boolean := p ?| array['name', 'day_start_hour', 'token_start', 'address_line1', 'address_line2', 'city', 'region', 'postal_code', 'address_country'];
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'update_location');
  if v_prior is not null then return v_prior; end if;
  if v_regional and not private.has_permission('settings.location_regional.manage') then
    perform private.fail('forbidden', 'settings.location_regional.manage');
  end if;
  if v_other and not private.has_permission('locations.manage') then perform private.fail('forbidden', 'locations.manage'); end if;
  if nullif(p ->> 'time_zone', '') is not null and not private.valid_time_zone(p ->> 'time_zone') then perform private.fail('invalid_time_zone'); end if;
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
    address_country = coalesce(nullif(p ->> 'address_country', ''), address_country)
  where id = p_location_id and entity_id = v_entity;
  perform private.audit(v_entity, 'locations.updated', 'location', p_location_id::text, p, p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'update_location', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- roles
create or replace function private.validate_permission_keys(p text[])
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v text[] := (select coalesce(array_agg(distinct k order by k), '{}') from unnest(coalesce(p, '{}')) k);
begin
  if exists (select 1 from unnest(v) k where not exists (select 1 from public.permission_catalogue c where c.key = k)) then
    perform private.fail('unknown_permission');
  end if;
  return v;
end;
$$;

create or replace function public.save_role(p_client_event_id uuid, p_role_id uuid, p_name text, p_description text,
  p_permissions text[], p_template_key text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('roles.manage');
  v_prior jsonb;
  v_perms text[] := private.validate_permission_keys(p_permissions);
  v_old text[];
  v_id uuid := p_role_id;
  v_tier int;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_role');
  if v_prior is not null then return v_prior; end if;
  perform private.require_grantable(v_perms);
  if char_length(btrim(coalesce(p_name, ''))) not between 2 and 60 then perform private.fail('invalid_name'); end if;
  if v_id is null then
    insert into public.roles (entity_id, name, tier, template_key, description)
    values (v_entity, btrim(p_name), 2, p_template_key, coalesce(btrim(p_description), '')) returning id into v_id;
  else
    select tier into v_tier from public.roles where id = v_id and entity_id = v_entity and deleted_at is null for update;
    if v_tier is null then perform private.fail('not_found'); end if;
    if v_tier = 1 then perform private.fail('super_admin_role_locked'); end if;
    v_old := private.role_permission_keys(v_id);
    perform private.require_grantable(v_old); -- cannot edit a role that holds more than you
    update public.roles set name = btrim(p_name), description = coalesce(btrim(p_description), '') where id = v_id;
    delete from public.role_permissions where role_id = v_id;
  end if;
  insert into public.role_permissions (entity_id, role_id, permission_key) select v_entity, v_id, k from unnest(v_perms) k;
  perform private.audit(v_entity, case when p_role_id is null then 'roles.created' else 'roles.updated' end, 'role', v_id::text,
    jsonb_build_object('name', p_name,
      'added', (select coalesce(jsonb_agg(k), '[]') from unnest(v_perms) k where not (k = any (coalesce(v_old, '{}')))),
      'removed', (select coalesce(jsonb_agg(k), '[]') from unnest(coalesce(v_old, '{}')) k where not (k = any (v_perms)))));
  return private.receipt_put(v_entity, p_client_event_id, 'save_role', jsonb_build_object('id', v_id));
end;
$$;

create or replace function public.delete_role(p_client_event_id uuid, p_role_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('roles.manage'); v_prior jsonb; v_tier int;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_role');
  if v_prior is not null then return v_prior; end if;
  select tier into v_tier from public.roles where id = p_role_id and entity_id = v_entity and deleted_at is null for update;
  if v_tier is null then perform private.fail('not_found'); end if;
  if v_tier = 1 then perform private.fail('super_admin_role_locked'); end if;
  perform private.require_grantable(private.role_permission_keys(p_role_id));
  if exists (select 1 from public.users where role_id = p_role_id and status <> 'deactivated') then perform private.fail('role_in_use'); end if;
  update public.roles set deleted_at = now() where id = p_role_id;
  perform private.audit(v_entity, 'roles.deleted', 'role', p_role_id::text);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_role', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- users
-- Checks that the caller may give this role and these locations.
create or replace function private.check_assignment(p_entity uuid, p_role uuid, p_locations uuid[])
returns int
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_tier int;
begin
  select tier into v_tier from public.roles where id = p_role and entity_id = p_entity and deleted_at is null;
  if v_tier is null then perform private.fail('invalid_role'); end if;
  if v_tier = 1 and not private.is_super_admin() then perform private.fail('forbidden', 'super_admin'); end if;
  perform private.require_grantable(private.role_permission_keys(p_role));
  if exists (select 1 from unnest(coalesce(p_locations, '{}')) l where not (l = any (private.my_location_ids()))) then
    perform private.fail('location_forbidden');
  end if;
  if v_tier = 2 and coalesce(cardinality(p_locations), 0) = 0 then perform private.fail('location_required'); end if;
  return v_tier;
end;
$$;

-- The target user must be in the caller's organisation; only a super admin edits a super admin.
create or replace function private.require_manageable_user(p_entity uuid, p_user uuid)
returns public.users
language plpgsql
stable
security definer
set search_path = ''
as $$
declare u public.users; v_tier int;
begin
  select * into u from public.users where id = p_user and entity_id = p_entity;
  if u.id is null then perform private.fail('not_found'); end if;
  select tier into v_tier from public.roles where id = u.role_id;
  if v_tier = 1 and not private.is_super_admin() then perform private.fail('forbidden', 'super_admin'); end if;
  if not private.is_super_admin() and exists (select 1 from public.user_locations ul
      where ul.user_id = p_user and not (ul.location_id = any (private.my_location_ids()))) then
    perform private.fail('location_forbidden');
  end if;
  return u;
end;
$$;

create or replace function public.create_user(p_client_event_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('users.create');
  v_prior jsonb;
  v_id uuid := gen_random_uuid();
  v_username text := lower(btrim(coalesce(p ->> 'username', '')));
  v_email text := lower(btrim(coalesce(p ->> 'email', '')));
  v_role uuid := (p ->> 'role_id')::uuid;
  v_locations uuid[] := (select coalesce(array_agg(x::uuid), '{}') from jsonb_array_elements_text(coalesce(p -> 'location_ids', '[]')) x);
  v_landing text := nullif(p ->> 'landing_page', '');
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'create_user');
  if v_prior is not null then return v_prior; end if;
  perform private.check_assignment(v_entity, v_role, v_locations);
  if v_username !~ '^[a-z0-9_-]{3,30}$' then perform private.fail('invalid_username'); end if;
  if exists (select 1 from public.users where lower(username) = v_username)
     or exists (select 1 from public.platform_admins where lower(username) = v_username) then perform private.fail('username_taken'); end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then perform private.fail('invalid_email'); end if;
  if exists (select 1 from public.users where lower(email) = v_email)
     or exists (select 1 from public.platform_admins where lower(email) = v_email) then perform private.fail('email_taken'); end if;
  if v_landing is not null and not private.has_permission('users.landing_page') then perform private.fail('forbidden', 'users.landing_page'); end if;
  if char_length(btrim(coalesce(p ->> 'full_name', ''))) not between 1 and 120 then perform private.fail('invalid_name'); end if;

  insert into public.users (id, entity_id, username, full_name, email, phone, employee_id, role_id, status, landing_page, last_location_id, force_password_reset)
  values (v_id, v_entity, v_username, btrim(p ->> 'full_name'), v_email, private.clean_phone(p ->> 'phone'),
    nullif(btrim(p ->> 'employee_id'), ''), v_role, 'invited', v_landing, v_locations[1], true);
  insert into public.user_locations (entity_id, user_id, location_id) select v_entity, v_id, l from unnest(v_locations) l;
  insert into private.auth_provisioning (user_id, email) values (v_id, v_email);
  perform private.audit(v_entity, 'users.created', 'user', v_id::text,
    jsonb_build_object('username', v_username, 'role_id', v_role, 'location_ids', to_jsonb(v_locations), 'landing_page', v_landing));
  return private.receipt_put(v_entity, p_client_event_id, 'create_user', jsonb_build_object('id', v_id));
end;
$$;

create or replace function public.update_user(p_client_event_id uuid, p_user_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('users.edit');
  v_prior jsonb;
  u public.users;
  v_role uuid := coalesce(nullif(p ->> 'role_id', '')::uuid, null);
  v_locations uuid[];
  v_email text := lower(btrim(coalesce(p ->> 'email', '')));
  v_old_tier int;
  v_new_tier int;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'update_user');
  if v_prior is not null then return v_prior; end if;
  u := private.require_manageable_user(v_entity, p_user_id);
  if p ? 'location_ids' then
    v_locations := (select coalesce(array_agg(x::uuid), '{}') from jsonb_array_elements_text(p -> 'location_ids') x);
  else
    v_locations := (select coalesce(array_agg(location_id), '{}') from public.user_locations where user_id = p_user_id);
  end if;
  if v_role is not null or p ? 'location_ids' then
    v_new_tier := private.check_assignment(v_entity, coalesce(v_role, u.role_id), v_locations);
    select tier into v_old_tier from public.roles where id = u.role_id;
    if v_old_tier = 1 and v_new_tier = 2 and (select count(*) from public.users x join public.roles r on r.id = x.role_id
        where x.entity_id = v_entity and r.tier = 1 and x.status in ('active', 'invited')) <= 1 then
      perform private.fail('last_super_admin');
    end if;
  end if;
  if p ? 'email' and v_email <> u.email then
    if not private.is_super_admin() then perform private.fail('forbidden', 'super_admin'); end if;
    if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then perform private.fail('invalid_email'); end if;
    if exists (select 1 from public.users where lower(email) = v_email and id <> p_user_id) then perform private.fail('email_taken'); end if;
  end if;
  if p ? 'landing_page' and not private.has_permission('users.landing_page') then perform private.fail('forbidden', 'users.landing_page'); end if;

  update public.users set
    full_name = coalesce(nullif(btrim(p ->> 'full_name'), ''), full_name),
    email = case when p ? 'email' then v_email else email end,
    phone = case when p ? 'phone' then private.clean_phone(p ->> 'phone') else phone end,
    employee_id = case when p ? 'employee_id' then nullif(btrim(p ->> 'employee_id'), '') else employee_id end,
    role_id = coalesce(v_role, role_id),
    landing_page = case when p ? 'landing_page' then nullif(p ->> 'landing_page', '') else landing_page end
  where id = p_user_id;
  if p ? 'location_ids' then
    delete from public.user_locations where user_id = p_user_id and not (location_id = any (v_locations));
    insert into public.user_locations (entity_id, user_id, location_id)
    select v_entity, p_user_id, l from unnest(v_locations) l on conflict do nothing;
  end if;
  perform private.audit(v_entity, 'users.updated', 'user', p_user_id::text,
    jsonb_build_object('changed', (select jsonb_agg(k) from jsonb_object_keys(p) k),
      'role_id', v_role, 'location_ids', case when p ? 'location_ids' then to_jsonb(v_locations) end,
      'landing_page', p -> 'landing_page'));
  return private.receipt_put(v_entity, p_client_event_id, 'update_user', jsonb_build_object('ok', true));
end;
$$;

create or replace function public.set_user_status(p_client_event_id uuid, p_user_id uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('users.deactivate'); v_prior jsonb; u public.users; v_tier int;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_user_status');
  if v_prior is not null then return v_prior; end if;
  if p_status not in ('active', 'suspended', 'deactivated') then perform private.fail('invalid_status'); end if;
  if p_user_id = (select auth.uid()) then perform private.fail('cannot_change_self'); end if;
  u := private.require_manageable_user(v_entity, p_user_id);
  select tier into v_tier from public.roles where id = u.role_id;
  if v_tier = 1 and p_status <> 'active' and (select count(*) from public.users x join public.roles r on r.id = x.role_id
      where x.entity_id = v_entity and r.tier = 1 and x.status in ('active', 'invited')) <= 1 then
    perform private.fail('last_super_admin');
  end if;
  update public.users set status = p_status, deactivated_at = case when p_status = 'deactivated' then now() end where id = p_user_id;
  perform private.audit(v_entity, 'users.status_changed', 'user', p_user_id::text, jsonb_build_object('before', u.status, 'after', p_status));
  return private.receipt_put(v_entity, p_client_event_id, 'set_user_status', jsonb_build_object('ok', true));
end;
$$;

create or replace function public.force_password_reset(p_client_event_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('users.edit'); v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'force_password_reset');
  if v_prior is not null then return v_prior; end if;
  perform private.require_manageable_user(v_entity, p_user_id);
  update public.users set force_password_reset = true where id = p_user_id;
  perform private.audit(v_entity, 'users.password_reset_forced', 'user', p_user_id::text);
  return private.receipt_put(v_entity, p_client_event_id, 'force_password_reset', jsonb_build_object('ok', true));
end;
$$;

-- The signed-in user's own preferences (theme, last location).
create or replace function public.set_my_preferences(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); v_loc uuid := nullif(p ->> 'last_location_id', '')::uuid;
begin
  if v_loc is not null and not (v_loc = any (private.my_location_ids())) then perform private.fail('location_forbidden'); end if;
  update public.users set
    theme = case when p ? 'theme' then nullif(p ->> 'theme', '') else theme end,
    last_location_id = coalesce(v_loc, last_location_id)
  where id = (select auth.uid());
end;
$$;

-- Called after the person has set a new password through Supabase Auth.
create or replace function public.password_changed()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := (select private.current_entity_id());
begin
  if (select auth.uid()) is null then perform private.fail('not_signed_in'); end if;
  update public.users set force_password_reset = false, status = case when status = 'invited' then 'active' else status end
    where id = (select auth.uid());
  perform private.audit(v_entity, 'auth.password_changed', 'user', (select auth.uid())::text);
end;
$$;

-- ---------------------------------------------------------------- shell context
-- Everything the signed-in shell needs in one round trip (07 §4 rule 3).
create or replace function public.app_shell_context(p_location_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_entity uuid := (select private.current_entity_id());
  u public.users;
  e public.entities;
  v_locs uuid[];
  v_loc uuid;
  v_labels jsonb;
  v_pa public.platform_admins;
begin
  if v_uid is null then return null; end if;
  if v_entity is null then
    select * into v_pa from public.platform_admins where user_id = v_uid and active;
    if v_pa.user_id is null then return jsonb_build_object('kind', 'none'); end if;
    return jsonb_build_object('kind', 'product_admin',
      'user', jsonb_build_object('id', v_pa.user_id, 'full_name', v_pa.full_name, 'username', v_pa.username),
      'labels', (select jsonb_object_agg(l.key, jsonb_build_array(l.singular, l.plural)) from public.labels l where l.entity_id is null));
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
    'user', jsonb_build_object('id', u.id, 'full_name', u.full_name, 'username', u.username, 'employee_id', u.employee_id,
      'avatar_path', u.avatar_path, 'theme', u.theme, 'landing_page', u.landing_page, 'status', u.status,
      'force_password_reset', u.force_password_reset,
      'role_name', (select r.name from public.roles r where r.id = u.role_id)),
    'entity', jsonb_build_object('id', e.id, 'org_number', e.org_number, 'slug', e.slug, 'name', e.name,
      'location_word', e.location_word, 'location_word_plural', e.location_word_plural, 'theme_colour', e.theme_colour,
      'logo_path', e.logo_path, 'default_country', e.default_country, 'default_country_code', e.default_country_code),
    'is_super_admin', private.is_super_admin(),
    'permissions', to_jsonb(private.my_permissions()),
    'locations', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'code', l.location_code, 'name', l.name,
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
$$;

grant execute on function
  public.platform_create_organisation(uuid, jsonb), public.platform_set_organisation_status(uuid, uuid, text, text),
  public.platform_upsert_plan(uuid, jsonb), public.platform_organisations(), public.platform_support_view(uuid, uuid, text),
  public.update_organisation(uuid, jsonb), public.create_location(uuid, jsonb), public.update_location(uuid, uuid, jsonb),
  public.save_role(uuid, uuid, text, text, text[], text), public.delete_role(uuid, uuid),
  public.create_user(uuid, jsonb), public.update_user(uuid, uuid, jsonb), public.set_user_status(uuid, uuid, text),
  public.force_password_reset(uuid, uuid), public.set_my_preferences(jsonb), public.password_changed(),
  public.app_shell_context(uuid)
  to authenticated;
