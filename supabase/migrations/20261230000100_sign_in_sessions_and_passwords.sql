-- Sign-in sessions, password changes and AI apps' passes (D-0280, D-0281, D-0282; finish plan M3).
--
-- 1. A session counts only when QuDesk's own sign-in page recorded it as finished.
-- 2. Until a password that must be changed is changed, the session opens nothing.
-- 3. A password is changed only through QuDesk's server, which asks for the current one first.
-- 4. A password hash from an administrator is taken only from QuDesk's server.
-- 5. An AI app's pass counts only when it comes through QuDesk's AI address.

-- ---------------------------------------------------------------- the sessions table holds product admins too
alter table private.app_sessions alter column entity_id drop not null;
alter table private.app_sessions drop constraint app_sessions_user_id_fkey;
alter table private.app_sessions add column method text check (method in ('password', 'code'));
comment on column private.app_sessions.entity_id is 'The organisation. Null for a product admin, who belongs to none.';
comment on column private.app_sessions.method is 'The first step of the sign-in. Null: before 2026-12-30, unknown.';

-- ---------------------------------------------------------------- 5. an AI app's pass
-- QuDesk's AI address adds "<unix seconds>.<hex HMAC-SHA256>" over the time and the pass it
-- was made for. The key is the hash of the server secret, so only the server can make one.
create or replace function private.ai_proof_ok()
returns boolean
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_headers text := nullif(current_setting('request.headers', true), '');
  v_claims jsonb := (select auth.jwt());
  v_part text[];
begin
  if v_headers is null then return false; end if;
  v_part := regexp_match(v_headers::jsonb ->> 'x-qd-proof', '^([0-9]{10,11})\.([0-9a-f]{64})$');
  if v_part is null or abs(extract(epoch from now()) - v_part[1]::bigint) > 300 then return false; end if;
  return exists (
    select 1 from private.server_secrets s
    where s.name = 'server_rpc'
      and encode(extensions.hmac(concat_ws('.', v_part[1], v_claims ->> 'sub', v_claims ->> 'session_id', v_claims ->> 'client_id'), s.hash, 'sha256'), 'hex') = v_part[2]);
end;
$$;
revoke all on function private.ai_proof_ok() from public, anon, authenticated;

-- ---------------------------------------------------------------- 1. which sessions count
create or replace function private.session_allowed()
returns boolean
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_sid uuid := nullif((select auth.jwt()) ->> 'session_id', '')::uuid;
  v_client text := nullif((select auth.jwt()) ->> 'client_id', '');
begin
  if v_uid is null or v_sid is null then return false; end if;
  if v_client is not null then
    return private.ai_proof_ok() and private.ai_token_ok(v_client) and private.ai_connection_counts(v_uid, v_client::uuid, v_sid);
  end if;
  return exists (
    select 1 from private.app_sessions s join auth.sessions a on a.id = s.id and a.user_id = s.user_id
    where s.id = v_sid and s.user_id = v_uid and s.revoked_at is null
      and private.sign_in_counts(v_uid, s.sign_in_complete, s.created_at));
end;
$$;

-- 2. A person who must choose a password first belongs to no organisation until they have.
create or replace function private.current_entity_id()
returns uuid
language plpgsql
stable security definer
set search_path = ''
as $$
begin
  if not private.session_allowed() then return null; end if;
  return (
    select u.entity_id
    from public.users u
    join public.entities e on e.id = u.entity_id
    where u.id = (select auth.uid())
      and u.status = 'active' and not u.force_password_reset
      and e.status = 'active'
    limit 1);
end;
$$;

create or replace function private.require_entity()
returns uuid
language plpgsql
stable security definer
set search_path = ''
as $$
declare v uuid;
begin
  if not private.session_allowed() then
    perform private.fail(case when nullif((select auth.jwt()) ->> 'client_id', '') is not null then 'ai_access_ended' else 'session_ended' end);
  end if;
  v := (select private.current_entity_id());
  if v is null then perform private.fail('not_signed_in'); end if;
  return v;
end;
$$;

create or replace function private.is_super_admin()
returns boolean
language plpgsql
stable security definer
set search_path = ''
as $$
begin
  return coalesce((
    select r.tier = 1
    from public.users u join public.roles r on r.id = u.role_id
    where u.id = (select auth.uid()) and u.entity_id = (select private.current_entity_id())
    limit 1), false);
end;
$$;

create or replace function private.has_all_locations()
returns boolean
language plpgsql
stable security definer
set search_path = ''
as $$
begin
  return coalesce((
    select r.tier = 1 or r.location_scope = 'all'
    from public.users u join public.roles r on r.id = u.role_id and r.deleted_at is null
    where u.id = (select auth.uid()) and u.entity_id = (select private.current_entity_id())
    limit 1), false);
end;
$$;

create or replace function private.is_product_admin()
returns boolean
language plpgsql
stable security definer
set search_path = ''
as $$
begin
  return exists (
    select 1 from public.platform_admins pa
    where pa.user_id = (select auth.uid()) and pa.active)
    and private.session_allowed();
end;
$$;

alter policy platform_admins_self_read on public.platform_admins using ((select private.is_product_admin()));

-- ---------------------------------------------------------------- recording and checking a session
drop function public.auth_session_complete(text, uuid, uuid, text, text, text);
create function public.auth_session_complete(p_secret text, p_session uuid, p_user uuid, p_user_agent text default null, p_ip text default null, p_place text default null, p_method text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid;
begin
  perform private.check_server_secret(p_secret);
  if p_session is null or p_user is null then return false; end if;
  if not exists (select 1 from auth.sessions a where a.id = p_session and a.user_id = p_user) then return false; end if;
  select u.entity_id into v_entity from public.users u where u.id = p_user and u.status in ('active', 'invited');
  if v_entity is null and not exists (select 1 from public.platform_admins pa where pa.user_id = p_user and pa.active) then return false; end if;
  insert into private.app_sessions (id, entity_id, user_id, user_agent, ip, place, sign_in_complete, method)
    values (p_session, v_entity, p_user, left(p_user_agent, 300), left(p_ip, 64), left(p_place, 120), true, p_method)
    on conflict (id) do update set sign_in_complete = true, method = excluded.method, updated_at = now()
      where private.app_sessions.user_id = excluded.user_id and private.app_sessions.revoked_at is null;
  return found;
end;
$$;
revoke all on function public.auth_session_complete(text, uuid, uuid, text, text, text, text) from public, authenticated;
grant execute on function public.auth_session_complete(text, uuid, uuid, text, text, text, text) to anon;
create or replace function public.auth_session_check(p_secret text, p_session uuid, p_user uuid, p_user_agent text DEFAULT NULL::text, p_ip text DEFAULT NULL::text, p_place text DEFAULT NULL::text)
returns text
language plpgsql
security definer
set search_path = ''
AS $$
declare
  s private.app_sessions;
  v_idle integer;
  v_daily timestamptz;
begin
  perform private.check_server_secret(p_secret);
  if p_session is null or p_user is null then return 'revoked'; end if;
  select * into s from private.app_sessions where id = p_session for update;
  if not found then return 'revoked'; end if; -- not opened by QuDesk's own sign-in (D-0280)
  if s.user_id <> p_user or s.revoked_at is not null then return 'revoked'; end if;
  if not private.sign_in_counts(p_user, s.sign_in_complete, s.created_at) then return 'revoked'; end if;
  if not exists (select 1 from auth.sessions a where a.id = s.id) then
    -- Ended by Supabase (expired, or a password set by an administrator).
    perform private.end_sessions(array[s.id], 'signed_out', null);
    return 'revoked';
  end if;

  v_idle := coalesce((private.setting_value(s.entity_id, 'security.auto_sign_out_idle_hours') #>> '{}')::integer, 8);
  if s.last_seen_at < now() - make_interval(hours => v_idle) then
    perform private.end_sessions(array[s.id], 'idle', null);
    return 'idle';
  end if;
  v_daily := private.last_daily_sign_out(s.entity_id, s.user_id);
  if v_daily is not null and s.created_at < v_daily then
    perform private.end_sessions(array[s.id], 'daily', null);
    return 'daily';
  end if;
  if s.last_seen_at < now() - interval '30 seconds' or s.ip is distinct from left(p_ip, 64) then
    update private.app_sessions set last_seen_at = now(), updated_at = now(),
      ip = coalesce(left(p_ip, 64), ip), place = coalesce(left(p_place, 120), place)
      where id = s.id;
  end if;
  return 'ok';
end;
$$;

-- ---------------------------------------------------------------- 2. the shell of a person who must choose a password
create or replace function private.must_set_password()
returns boolean
language plpgsql
stable security definer
set search_path = ''
as $$
begin
  return private.session_allowed() and exists (
    select 1 from public.users u join public.entities e on e.id = u.entity_id
    where u.id = (select auth.uid()) and e.status = 'active'
      and (u.status = 'invited' or (u.status = 'active' and u.force_password_reset)));
end;
$$;
revoke all on function private.must_set_password() from public, anon, authenticated;

create or replace function public.app_shell_context(p_location_id uuid DEFAULT NULL::uuid)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
AS $$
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
    'user', jsonb_build_object('id', u.id, 'full_name', u.full_name, 'username', u.username, 'employee_id', u.employee_id,
      'avatar_path', u.avatar_path, 'theme', u.theme, 'landing_page', u.landing_page, 'status', u.status,
      'role_name', (select r.name from public.roles r where r.id = u.role_id),
      'ai_assistant', coalesce(e.ai_assistant_on and private.plan_allows_ai(e.id)
        and (select r.ai_assistant from public.roles r where r.id = u.role_id), false)),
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
$$;

-- ---------------------------------------------------------------- 3. changing a password
-- What QuDesk asks for before a new password: 'current' (the current password), 'nothing' (the
-- person has just proved who they are) or 'sign_in' (they must sign in again first).
create function public.password_change_needs()
returns text
language plpgsql
stable security definer
set search_path = ''
as $$
declare s private.app_sessions;
begin
  if not private.session_allowed() or (select auth.jwt()) ->> 'client_id' is not null then return 'sign_in'; end if;
  select * into s from private.app_sessions where id = ((select auth.jwt()) ->> 'session_id')::uuid;
  if private.must_set_password() then
    return case when s.created_at > now() - interval '1 hour' then 'nothing' else 'sign_in' end;
  end if;
  return case when s.method = 'code' and s.created_at > now() - interval '15 minutes' then 'nothing' else 'current' end;
end;
$$;
revoke all on function public.password_change_needs() from public, anon;
grant execute on function public.password_change_needs() to authenticated;

-- QuDesk's server checks the current password and the password rule, scrambles the new one and saves
-- it here, in one step (D-0282). Supabase Auth itself saves no password any more.
drop function public.password_change_start(boolean);
drop function public.password_changed();
create function public.password_save(p_secret text, p_password_hash text, p_current_ok boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_needs text;
begin
  perform private.check_server_secret(p_secret);
  if v_uid is null then perform private.fail('not_signed_in'); end if;
  v_needs := public.password_change_needs();
  if v_needs = 'sign_in' then perform private.fail('session_ended'); end if;
  if v_needs = 'current' and not coalesce(p_current_ok, false) then perform private.fail('current_password_needed'); end if;
  perform private.apply_password_hash(v_uid, p_password_hash, ((select auth.jwt()) ->> 'session_id')::uuid);
  update public.users set force_password_reset = false, status = case when status = 'invited' then 'active' else status end
    where id = v_uid;
  delete from private.trusted_devices where user_id = v_uid;
  perform private.audit((select entity_id from public.users where id = v_uid), 'auth.password_changed', 'user', v_uid::text);
end;
$$;
revoke all on function public.password_save(text, text, boolean) from public, anon;
grant execute on function public.password_save(text, text, boolean) to authenticated;

create or replace function private.guard_auth_password()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Only what comes through Supabase Auth itself; the database's own functions check for themselves.
  if session_user <> 'supabase_auth_admin' then return new; end if;
  -- The provisioning job hands over the password an administrator set. Nothing else is saved this way.
  if exists (select 1 from private.auth_provisioning p where p.user_id = new.id and p.password_hash = new.encrypted_password) then return new; end if;
  perform private.fail('forbidden');
  return null;
end;
$$;
drop table private.password_changes_open;

-- Forcing a change signs the person out, so they prove who they are and then choose a password.
create or replace function public.force_password_reset(p_client_event_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
AS $$
declare v_entity uuid := private.require_permission('users.manage'); v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'force_password_reset');
  if v_prior is not null then return v_prior; end if;
  perform private.require_manageable_user(v_entity, p_user_id);
  update public.users set force_password_reset = true where id = p_user_id;
  perform private.end_sessions(array(select s.id from private.app_sessions s where s.user_id = p_user_id and s.revoked_at is null), 'password', (select auth.uid()));
  perform private.audit(v_entity, 'users.password_reset_forced', 'user', p_user_id::text);
  return private.receipt_put(v_entity, p_client_event_id, 'force_password_reset', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- 4. a password given by an administrator
drop function private.apply_password_hash(uuid, text);
create function private.apply_password_hash(p_user uuid, p_hash text, p_keep_session uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_hash is null or p_hash !~ '^\$2[aby]\$(1[0-4]|0[4-9])\$[./A-Za-z0-9]{53}$' then perform private.fail('invalid_password'); end if;
  delete from private.no_password_yet where user_id = p_user;
  perform private.ai_end_for_super_admin(p_user);
  if exists (select 1 from auth.users where id = p_user) then
    update auth.users set encrypted_password = p_hash where id = p_user;
    delete from auth.sessions where user_id = p_user and id is distinct from p_keep_session;
    update private.app_sessions set revoked_at = now(), revoked_reason = 'password', revoked_by = (select auth.uid()), updated_at = now()
      where user_id = p_user and revoked_at is null and id is distinct from p_keep_session;
  else
    update private.auth_provisioning set password_hash = p_hash, done_at = null, attempts = 0, last_error = null, updated_at = now()
      where user_id = p_user;
    if not found then perform private.fail('not_found'); end if;
  end if;
end;
$$;
revoke all on function private.apply_password_hash(uuid, text, uuid) from public, anon, authenticated;

drop function public.create_user(uuid, jsonb, text, boolean);
create function public.create_user(p_client_event_id uuid, p jsonb, p_password_hash text DEFAULT NULL::text, p_force_reset boolean DEFAULT true, p_secret text DEFAULT NULL::text)
returns jsonb
language plpgsql
security definer
set search_path = ''
AS $$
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
revoke all on function public.create_user(uuid, jsonb, text, boolean, text) from public, anon;
grant execute on function public.create_user(uuid, jsonb, text, boolean, text) to authenticated;

drop function public.set_user_password(uuid, uuid, text, boolean);
create function public.set_user_password(p_client_event_id uuid, p_user_id uuid, p_password_hash text, p_force_reset boolean DEFAULT true, p_secret text DEFAULT NULL::text)
returns jsonb
language plpgsql
security definer
set search_path = ''
AS $$
declare v_entity uuid := private.require_permission('users.manage'); v_prior jsonb; u public.users; v_force boolean := coalesce(p_force_reset, true);
begin
  perform private.check_server_secret(p_secret);
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_user_password');
  if v_prior is not null then return v_prior; end if;
  if p_user_id = (select auth.uid()) then perform private.fail('own_password'); end if;
  -- v6.1 §5.2: behaviour limits on the person setting the password.
  if private.has_limit('users.no_admin_set_password') then perform private.fail('forbidden'); end if;
  if not v_force and private.has_limit('users.no_skip_forced_change') then perform private.fail('forbidden'); end if;
  u := private.require_manageable_user(v_entity, p_user_id);
  perform private.apply_password_hash(p_user_id, p_password_hash);
  update public.users set force_password_reset = v_force,
    status = case when status = 'invited' and not v_force then 'active' else status end
    where id = p_user_id;
  perform private.audit(v_entity, 'users.password_set_by_admin', 'user', p_user_id::text, jsonb_build_object('force_reset', v_force));
  return private.receipt_put(v_entity, p_client_event_id, 'set_user_password', jsonb_build_object('ok', true));
end;
$$;
revoke all on function public.set_user_password(uuid, uuid, text, boolean, text) from public, anon;
grant execute on function public.set_user_password(uuid, uuid, text, boolean, text) to authenticated;

-- ---------------------------------------------------------------- the last functions that looked only at who the caller is
create or replace function public.my_two_factor()
returns jsonb
language plpgsql
stable security definer
set search_path = ''
AS $$
begin
  perform private.require_entity();
  return private.two_factor_state((select auth.uid()));
end;
$$;

create or replace function public.my_super_admin_offer()
returns jsonb
language sql
stable security definer
set search_path = ''
AS $$
  select jsonb_build_object('id', h.id, 'mode', h.mode, 'from_name', u.full_name, 'expires_at', h.expires_at)
  from private.super_admin_handovers h join public.users u on u.id = h.from_user
  where h.to_user = (select auth.uid()) and h.entity_id = (select private.current_entity_id()) and h.accepted_at is null and h.cancelled_at is null and h.expires_at > now()
  order by h.created_at desc limit 1
$$;

create or replace function public.my_sign_ins()
returns jsonb
language sql
stable security definer
set search_path = ''
AS $$
  select coalesce(jsonb_agg(jsonb_build_object('at', s.created_at, 'method', s.method, 'ip', s.ip, 'user_agent', s.user_agent)
    order by s.created_at desc), '[]'::jsonb)
  from (select * from private.sign_ins where user_id = (select auth.uid()) and (select private.current_entity_id()) is not null order by created_at desc limit 20) s
$$;

create or replace function public.auth_signed_out()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_uid uuid := (select auth.uid());
begin
  if not private.session_allowed() then return; end if; -- nothing QuDesk opened, nothing to close
  perform private.audit((select u.entity_id from public.users u where u.id = v_uid), 'auth.signed_out', 'user', v_uid::text);
  update private.app_sessions set revoked_at = now(), revoked_reason = 'signed_out', revoked_by = v_uid, updated_at = now()
    where id = ((select auth.jwt()) ->> 'session_id')::uuid and user_id = v_uid and revoked_at is null;
end;
$$;

create or replace function public.cancel_super_admin_handover(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
AS $$
declare h private.super_admin_handovers;
begin
  perform private.require_entity();
  select * into h from private.super_admin_handovers where id = p_id for update;
  if h.id is null or (select auth.uid()) not in (h.from_user, h.to_user) then perform private.fail('not_found'); end if;
  if h.accepted_at is null and h.cancelled_at is null then
    update private.super_admin_handovers set cancelled_at = now() where id = p_id;
    perform private.audit(h.entity_id, 'users.super_admin_offer_cancelled', 'user', h.to_user::text, '{}');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.accept_super_admin_handover(p_secret text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
AS $$
declare
  v_me uuid := (select auth.uid());
  h private.super_admin_handovers;
  v_sa_role uuid;
begin
  perform private.check_server_secret(p_secret);
  perform private.require_entity();
  select * into h from private.super_admin_handovers where id = p_id for update;
  if h.id is null or h.to_user <> v_me or h.accepted_at is not null or h.cancelled_at is not null or h.expires_at <= now() then
    perform private.fail('handover_expired');
  end if;
  -- The offer stands only while the person who made it is still an active Super Admin.
  if not (h.from_user = any (private.super_admin_ids(h.entity_id))) then perform private.fail('handover_expired'); end if;
  if not exists (select 1 from public.users where id = v_me and status = 'active') then perform private.fail('handover_expired'); end if;
  select id into v_sa_role from public.roles where entity_id = h.entity_id and tier = 1;

  perform set_config('qd.super_admin_handover', 'on', true);
  update public.users set role_id = v_sa_role, landing_page = null where id = v_me;
  if h.mode = 'transfer' then
    if not exists (select 1 from public.roles where id = h.from_role_after and deleted_at is null) then perform private.fail('invalid_role'); end if;
    update public.users set role_id = h.from_role_after, landing_page = null where id = h.from_user;
    -- Never left without a place to work: a former Super Admin with no locations keeps them all.
    insert into public.user_locations (entity_id, user_id, location_id)
      select h.entity_id, h.from_user, l.id from public.locations l
      where l.entity_id = h.entity_id and l.deleted_at is null
        and not exists (select 1 from public.user_locations x where x.user_id = h.from_user);
  end if;
  perform set_config('qd.super_admin_handover', 'off', true);
  update private.super_admin_handovers set accepted_at = now() where id = h.id;

  perform private.audit(h.entity_id, case h.mode when 'transfer' then 'users.super_admin_transferred' else 'users.super_admin_granted' end,
    'user', v_me::text, jsonb_build_object('from_user', h.from_user, 'from_role_after', h.from_role_after));
  perform private.notify(h.entity_id, private.super_admin_ids(h.entity_id) || h.from_user, 'users.super_admin_changed',
    jsonb_build_object('text', case h.mode when 'transfer' then 'The Super Admin role has been handed over. Check Settings, User master.'
      else 'Another user is now a Super Admin. Check Settings, User master.' end), '/settings/users');
  return jsonb_build_object('ok', true, 'mode', h.mode);
end;
$$;

-- A pass acts only when it comes from the sign-in that made the connection, for every person (D-0281).
create or replace function private.ai_connection_counts(p_user uuid, p_client uuid, p_session uuid)
returns boolean
language sql
stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.ai_connections c join auth.sessions a on a.id = p_session and a.user_id = c.user_id
    where c.user_id = p_user and c.client_id = p_client and c.ended_at is null
      and private.sign_in_counts(p_user, true, c.connected_at)
      and a.created_at between c.connected_at - interval '1 minute' and c.connected_at + interval '10 minutes')
$$;

-- Its activity is written only from QuDesk's AI address too.
create or replace function public.ai_tool_log(p_tool text, p_action text, p_changed boolean, p_result text, p_record_type text DEFAULT NULL::text, p_record_id text DEFAULT NULL::text, p_link text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
as $$
declare
  v_entity uuid := (select private.current_entity_id());
  v_uid uuid := (select auth.uid());
  v_client text := nullif((select auth.jwt()) ->> 'client_id', '');
  c private.ai_connections;
begin
  if v_client is null or v_uid is null or not private.ai_proof_ok() then perform private.fail('ai_access_ended'); end if;
  select * into c from private.ai_connections where user_id = v_uid and client_id = v_client::uuid
    order by (ended_at is null) desc, connected_at desc limit 1;
  if c.id is null then perform private.fail('ai_access_ended'); end if;
  if p_tool !~ '^[a-z_]{2,40}$' or p_result not in ('done', 'refused') or char_length(coalesce(p_action, '')) not between 1 and 200 then
    perform private.fail('invalid_request');
  end if;
  perform private.audit(coalesce(v_entity, c.entity_id), 'ai.tool_called', 'ai_connection', c.id::text,
    jsonb_build_object('ai_app', c.client_name, 'connection', c.id, 'tool', p_tool, 'action', left(p_action, 200),
      'changed', coalesce(p_changed, false), 'result', p_result,
      'record_type', left(p_record_type, 40), 'record_id', left(p_record_id, 80),
      'link', case when p_link ~ '^/[A-Za-z0-9/_?=&.-]{0,200}$' then p_link end));
end;
$$;
