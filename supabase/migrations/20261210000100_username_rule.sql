-- Username rule from LBIT General Instructions v4.1 §5.1 (decision-log D-0142).
--
-- Allowed: lower-case letters, digits, dot, hyphen and underscore; 3 to 30 characters;
-- first and last character a letter or digit. No comma, no spaces. One function holds the
-- rule so every check (table constraints, create, rename, onboarding, live check) agrees.
-- Every username on the live project already meets it (checked 2026-12-10).

create or replace function private.username_ok(p text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p ~ '^[a-z0-9]([a-z0-9._-]{1,28})[a-z0-9]$', false)
$$;

alter table public.users drop constraint users_username_check;
alter table public.users add constraint users_username_check check (private.username_ok(username));
alter table public.platform_admins drop constraint platform_admins_username_check;
alter table public.platform_admins add constraint platform_admins_username_check check (private.username_ok(username));

create or replace function public.create_user(p_client_event_id uuid, p jsonb, p_password_hash text default null, p_force_reset boolean default true)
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
  v_hash text := nullif(p_password_hash, '');
  -- Without a password the person sets one after a one-time code, so a change is always due.
  v_force boolean := v_hash is null or coalesce(p_force_reset, true);
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'create_user');
  if v_prior is not null then return v_prior; end if;
  perform private.check_assignment(v_entity, v_role, v_locations);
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
  if char_length(btrim(coalesce(p ->> 'full_name', ''))) not between 1 and 120 then perform private.fail('invalid_name'); end if;

  insert into public.users (id, entity_id, username, full_name, email, phone, employee_id, role_id, status, landing_page, last_location_id, force_password_reset)
  values (v_id, v_entity, v_username, btrim(p ->> 'full_name'), v_email, private.clean_phone(p ->> 'phone'),
    nullif(btrim(p ->> 'employee_id'), ''), v_role, case when v_force then 'invited' else 'active' end, v_landing, v_locations[1], v_force);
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
$$;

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
$$;

create or replace function public.rename_user(p_client_event_id uuid, p_user_id uuid, p_username text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('users.edit');
  v_prior jsonb;
  u public.users;
  v text := lower(btrim(coalesce(p_username, '')));
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'rename_user');
  if v_prior is not null then return v_prior; end if;
  u := private.require_manageable_user(v_entity, p_user_id);
  if not private.username_ok(v) then perform private.fail('invalid_username'); end if;
  if v = lower(u.username) then
    return private.receipt_put(v_entity, p_client_event_id, 'rename_user', jsonb_build_object('ok', true));
  end if;
  if exists (select 1 from public.users where lower(username) = v and id <> p_user_id)
     or exists (select 1 from public.platform_admins where lower(username) = v) then perform private.fail('username_taken'); end if;
  update public.users set username = v where id = p_user_id;
  perform private.audit(v_entity, 'users.renamed', 'user', p_user_id::text,
    jsonb_build_object('before', u.username, 'after', v));
  return private.receipt_put(v_entity, p_client_event_id, 'rename_user', jsonb_build_object('ok', true));
end;
$$;

create or replace function public.auth_username_available(p_secret text, p_username text, p_ip text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v text := lower(btrim(coalesce(p_username, '')));
begin
  perform private.check_server_secret(p_secret);
  if not private.rate_hit('username:' || coalesce(p_ip, '?'), 60, interval '1 minute') then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  if not private.username_ok(v) then return jsonb_build_object('ok', true, 'available', false, 'reason', 'format'); end if;
  return jsonb_build_object('ok', true, 'available', not exists (
    select 1 from public.users u where lower(u.username) = v
    union all select 1 from public.platform_admins pa where lower(pa.username) = v));
end;
$$;

-- A deactivated user's username is freed for reuse after 12 months (§5.1). The account keeps
-- its history: audit rows hold the display name snapshot, and the user row gets a placeholder
-- username that no one can type by accident. Runs nightly after the retention job.
create or replace function private.job_free_usernames()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare u record; n int := 0; v_new text;
begin
  for u in
    select id, entity_id, username from public.users
    where status = 'deactivated' and deactivated_at < now() - interval '12 months'
      and username !~ '^freed-[0-9a-f]{20}$'
    limit 1000
  loop
    v_new := 'freed-' || left(replace(u.id::text, '-', ''), 20);
    update public.users set username = v_new where id = u.id;
    perform private.audit(u.entity_id, 'users.username_freed', 'user', u.id::text,
      jsonb_build_object('before', u.username, 'after', v_new), null, 'system');
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function private.job_free_usernames() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('qudesk-free-usernames', '50 21 * * *', 'select private.job_free_usernames()');
  end if;
end $$;
