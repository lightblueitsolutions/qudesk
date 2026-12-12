-- v6.1 §5.7 Two-factor sign-in, owner decisions 2, 4 and 5 (D-0197..D-0200). Replaces the
-- organisation switch of D-0174 and the "password alone" rule of D-0173.
--
-- Per role (Role Master): Off / Optional / Mandatory, allowed methods (email code, authenticator
-- app), remember this computer 0-30 days, whether users may turn it off, backup codes (Super
-- Admin role only). Per user (User Master): two-factor on, and locked in or not. The role wins.
-- Every existing role starts Off and every existing user off, so nothing changes for existing
-- tenants until they turn it on (owner: "Existing tenants keep two-factor off until they turn it on").
--
-- Decision 2: a Super Admin's first sign-in with a password is followed by an emailed code, for
-- new organisations only. Existing organisations have it switched off (entities.super_admin_first_code).
--
-- The authenticator secret is encrypted by the app's server (AES-256-GCM) before it reaches the
-- database, is never returned to a browser, and is read only through a server-secret function.

-- ---------------------------------------------------------------- 1. columns
alter table public.roles
  add column if not exists two_factor text not null default 'off' check (two_factor in ('off', 'optional', 'mandatory')),
  add column if not exists two_factor_methods text[] not null default array['email', 'app']
    check (cardinality(two_factor_methods) between 1 and 2 and two_factor_methods <@ array['email', 'app']),
  add column if not exists two_factor_remember_days int not null default 7 check (two_factor_remember_days between 0 and 30),
  add column if not exists two_factor_self_off boolean not null default false,
  add column if not exists two_factor_backup_codes boolean not null default true;

-- 0 days for the Super Admin role and admin roles (those that manage users or roles), 7 for others.
update public.roles r set two_factor_remember_days = 0
where r.tier = 1 or exists (select 1 from public.role_permissions rp where rp.role_id = r.id and rp.permission_key in ('users.manage', 'roles.manage'));

create or replace function private.roles_two_factor_defaults()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.tier = 1 or new.template_key = 'branch_manager' then new.two_factor_remember_days := 0; end if;
  return new;
end;
$$;
drop trigger if exists roles_two_factor_defaults on public.roles;
create trigger roles_two_factor_defaults before insert on public.roles
  for each row execute function private.roles_two_factor_defaults();

alter table public.users
  add column if not exists two_factor_on boolean not null default false,
  add column if not exists two_factor_locked boolean not null default false;

alter table public.entities add column if not exists super_admin_first_code boolean not null default true;
update public.entities set super_admin_first_code = false; -- existing organisations: off (decision 2)

-- ---------------------------------------------------------------- 2. secrets
create table if not exists private.user_totp (
  user_id uuid primary key references public.users (id) on delete cascade,
  secret_enc text not null check (char_length(secret_enc) between 20 and 400),
  confirmed_at timestamptz,
  last_step bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table private.user_totp enable row level security;
drop trigger if exists user_totp_updated_at on private.user_totp;
create trigger user_totp_updated_at before update on private.user_totp for each row execute function private.set_updated_at();

create table if not exists private.backup_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists backup_codes_user_idx on private.backup_codes (user_id) where used_at is null;
alter table private.backup_codes enable row level security;

-- ---------------------------------------------------------------- 3. the state for one user
create or replace function private.two_factor_state(p_user uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare r record;
begin
  select u.two_factor_on, u.two_factor_locked, u.last_sign_in_at, ro.tier, ro.two_factor, ro.two_factor_methods,
         ro.two_factor_remember_days, ro.two_factor_self_off, ro.two_factor_backup_codes, e.super_admin_first_code,
         t.confirmed_at is not null has_app,
         (select count(*) from private.backup_codes b where b.user_id = u.id and b.used_at is null) codes_left
  into r
  from public.users u join public.roles ro on ro.id = u.role_id join public.entities e on e.id = u.entity_id
  left join private.user_totp t on t.user_id = u.id
  where u.id = p_user;
  if not found then return null; end if;
  return jsonb_build_object(
    'mode', r.two_factor,
    'applies', r.two_factor = 'mandatory' or (r.two_factor = 'optional' and r.two_factor_on),
    'user_on', r.two_factor_on,
    'locked', r.two_factor_locked,
    'methods', to_jsonb(r.two_factor_methods),
    'remember_days', r.two_factor_remember_days,
    -- The user may switch it off in their profile: role Optional, users may turn it off, not locked in.
    'may_turn_off', r.two_factor = 'optional' and r.two_factor_self_off and not r.two_factor_locked,
    'may_turn_on', r.two_factor = 'optional',
    'has_app', r.has_app,
    'backup_codes', r.tier = 1 and r.two_factor_backup_codes,
    'backup_codes_left', r.codes_left,
    'first_code', r.super_admin_first_code and r.tier = 1 and r.last_sign_in_at is null);
end;
$$;
revoke all on function private.two_factor_state(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- 4. sign-in (server secret)
create or replace function public.auth_login_lookup(p_secret text, p_identifier text, p_ip text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare a record; v_lock timestamptz; v_tf jsonb;
begin
  perform private.check_server_secret(p_secret);
  if not private.rate_hit('ip:' || coalesce(p_ip, '?'), 100, interval '1 minute') then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  select * into a from private.find_account(p_identifier);
  if a.user_id is null then return jsonb_build_object('ok', false, 'reason', 'unknown'); end if;
  v_lock := private.locked_until(a.user_id);
  if v_lock is not null then return jsonb_build_object('ok', false, 'reason', 'locked', 'locked_until', v_lock); end if;
  if a.status in ('suspended', 'deactivated') or a.entity_status <> 'active' then
    return jsonb_build_object('ok', false, 'reason', 'inactive', 'user_id', a.user_id);
  end if;
  v_tf := case when a.kind = 'user' then private.two_factor_state(a.user_id) end;
  return jsonb_build_object('ok', true, 'user_id', a.user_id, 'email', a.email, 'kind', a.kind,
    'mfa_required', coalesce((v_tf ->> 'applies')::boolean, false), 'two_factor', v_tf,
    'force_password_reset', a.force_password_reset);
end;
$$;

-- The state for a user already identified by a verified email code.
create or replace function public.auth_two_factor_state(p_secret text, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_server_secret(p_secret);
  return private.two_factor_state(p_user_id);
end;
$$;

-- The stored (encrypted) authenticator secret and the last time step used, for the app's server.
create or replace function public.auth_totp_get(p_secret text, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_server_secret(p_secret);
  if private.locked_until(p_user_id) is not null then return jsonb_build_object('ok', false, 'reason', 'locked'); end if;
  return coalesce((select jsonb_build_object('ok', true, 'secret_enc', t.secret_enc, 'last_step', t.last_step, 'confirmed', t.confirmed_at is not null)
                   from private.user_totp t where t.user_id = p_user_id), jsonb_build_object('ok', false, 'reason', 'none'));
end;
$$;

-- Records an authenticator answer. A right code moves last_step on, so the same code cannot be
-- used twice; a wrong one counts as a failed sign-in (§5.7: towards the §1.4 limits).
create or replace function public.auth_totp_result(p_secret text, p_user_id uuid, p_step bigint, p_ip text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_ok boolean;
begin
  perform private.check_server_secret(p_secret);
  if p_step is null then
    perform public.auth_login_result(p_secret, p_user_id, false, p_ip);
    return false;
  end if;
  update private.user_totp set last_step = p_step where user_id = p_user_id and last_step < p_step returning true into v_ok;
  if not coalesce(v_ok, false) then perform public.auth_login_result(p_secret, p_user_id, false, p_ip); end if;
  return coalesce(v_ok, false);
end;
$$;

-- Uses one backup code (Super Admin roles with backup codes on).
create or replace function public.auth_backup_code_use(p_secret text, p_user_id uuid, p_code_hash text, p_ip text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid; v_entity uuid;
begin
  perform private.check_server_secret(p_secret);
  if private.locked_until(p_user_id) is not null then return false; end if;
  if coalesce((private.two_factor_state(p_user_id) ->> 'backup_codes')::boolean, false) then
    update private.backup_codes set used_at = now(), updated_at = now()
    where id = (select b.id from private.backup_codes b where b.user_id = p_user_id and b.code_hash = p_code_hash and b.used_at is null limit 1)
    returning id into v_id;
  end if;
  if v_id is null then
    perform public.auth_login_result(p_secret, p_user_id, false, p_ip);
    return false;
  end if;
  select entity_id into v_entity from public.users where id = p_user_id;
  perform private.audit(v_entity, 'auth.backup_code_used', 'user', p_user_id::text, '{}'::jsonb, null, null, p_user_id);
  return true;
end;
$$;

-- Sets up the authenticator during sign-in, when the role allows only the app and the user has
-- none yet (the password was checked first). Confirmed by the app's server after one right code.
create or replace function public.auth_totp_enrol(p_secret text, p_user_id uuid, p_secret_enc text, p_step bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid;
begin
  perform private.check_server_secret(p_secret);
  if exists (select 1 from private.user_totp where user_id = p_user_id and confirmed_at is not null) then
    perform private.fail('already_set_up');
  end if;
  insert into private.user_totp (user_id, secret_enc, confirmed_at, last_step) values (p_user_id, p_secret_enc, now(), p_step)
  on conflict (user_id) do update set secret_enc = excluded.secret_enc, confirmed_at = now(), last_step = excluded.last_step;
  select entity_id into v_entity from public.users where id = p_user_id;
  perform private.audit(v_entity, 'auth.two_factor_app_set_up', 'user', p_user_id::text, '{}'::jsonb, null, null, p_user_id);
end;
$$;

-- Remember this computer for the role's number of days (0 = never trusted).
drop function if exists public.auth_trust_device(text, uuid, text);
create or replace function public.auth_trust_device(p_secret text, p_user_id uuid, p_device text, p_days int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_server_secret(p_secret);
  if p_device is null or char_length(p_device) < 32 then perform private.fail('invalid_device'); end if;
  if coalesce(p_days, 0) < 1 then return; end if;
  insert into private.trusted_devices (user_id, device_hash, expires_at)
  values (p_user_id, encode(extensions.digest(p_device, 'sha256'), 'hex'), now() + make_interval(days => least(p_days, 30)))
  on conflict (user_id, device_hash) do update set expires_at = excluded.expires_at, updated_at = now();
end;
$$;

-- ---------------------------------------------------------------- 5. own profile
create or replace function public.my_two_factor()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then perform private.fail('not_signed_in'); end if;
  return private.two_factor_state((select auth.uid()));
end;
$$;

-- Switch own two-factor on or off (role Optional; off only when allowed). Turning it off ends
-- trusted devices; it keeps the authenticator, which can be removed separately.
create or replace function public.set_my_two_factor(p_client_event_id uuid, p_on boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_uid uuid := (select auth.uid()); v_entity uuid := private.require_entity(); v_prior jsonb; s jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_my_two_factor');
  if v_prior is not null then return v_prior; end if;
  s := private.two_factor_state(v_uid);
  if p_on and not (s ->> 'may_turn_on')::boolean then perform private.fail('two_factor_role_decides'); end if;
  if not p_on and not (s ->> 'may_turn_off')::boolean then perform private.fail('two_factor_locked'); end if;
  if p_on and not (s -> 'methods' ? 'email') and not (s ->> 'has_app')::boolean then perform private.fail('two_factor_needs_app'); end if;
  update public.users set two_factor_on = p_on where id = v_uid;
  delete from private.trusted_devices where user_id = v_uid;
  perform private.audit(v_entity, 'users.two_factor_changed', 'user', v_uid::text, jsonb_build_object('on', p_on, 'by', 'self'));
  return private.receipt_put(v_entity, p_client_event_id, 'set_my_two_factor', jsonb_build_object('ok', true));
end;
$$;

-- Set up the authenticator from the profile: the app's server checked one code against the
-- secret first. Setting up the app does not switch two-factor on by itself.
create or replace function public.save_my_authenticator(p_client_event_id uuid, p_secret_enc text, p_step bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_uid uuid := (select auth.uid()); v_entity uuid := private.require_entity(); v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_my_authenticator');
  if v_prior is not null then return v_prior; end if;
  if not ((private.two_factor_state(v_uid) -> 'methods') ? 'app') then perform private.fail('two_factor_method_off'); end if;
  if char_length(coalesce(p_secret_enc, '')) not between 20 and 400 then perform private.fail('invalid_setting'); end if;
  insert into private.user_totp (user_id, secret_enc, confirmed_at, last_step) values (v_uid, p_secret_enc, now(), coalesce(p_step, 0))
  on conflict (user_id) do update set secret_enc = excluded.secret_enc, confirmed_at = now(), last_step = excluded.last_step;
  delete from private.trusted_devices where user_id = v_uid;
  perform private.audit(v_entity, 'auth.two_factor_app_set_up', 'user', v_uid::text, '{}'::jsonb);
  return private.receipt_put(v_entity, p_client_event_id, 'save_my_authenticator', jsonb_build_object('ok', true));
end;
$$;

-- A new set of backup codes (Super Admin roles with backup codes on). Cancels the old set.
create or replace function public.new_my_backup_codes(p_client_event_id uuid, p_hashes text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_uid uuid := (select auth.uid()); v_entity uuid := private.require_entity(); v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'new_my_backup_codes');
  if v_prior is not null then return v_prior; end if;
  if not coalesce((private.two_factor_state(v_uid) ->> 'backup_codes')::boolean, false) then perform private.fail('forbidden'); end if;
  if cardinality(p_hashes) <> 10 or exists (select 1 from unnest(p_hashes) h where h !~ '^[0-9a-f]{64}$') then
    perform private.fail('invalid_setting');
  end if;
  delete from private.backup_codes where user_id = v_uid;
  insert into private.backup_codes (user_id, code_hash) select v_uid, h from unnest(p_hashes) h;
  perform private.audit(v_entity, 'auth.backup_codes_created', 'user', v_uid::text, '{}'::jsonb);
  return private.receipt_put(v_entity, p_client_event_id, 'new_my_backup_codes', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- 6. admin
-- A role's two-factor section. roles.manage; the Super Admin role's section is the one part of
-- that role a Super Admin may change (§5.7), and only a Super Admin.
create or replace function public.set_role_two_factor(p_client_event_id uuid, p_role_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('roles.manage');
  v_prior jsonb;
  r public.roles;
  v_mode text := p ->> 'mode';
  v_methods text[];
  v_days int;
  v_self boolean := coalesce((p ->> 'self_off')::boolean, false);
  v_backup boolean := coalesce((p ->> 'backup_codes')::boolean, true);
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_role_two_factor');
  if v_prior is not null then return v_prior; end if;
  select * into r from public.roles where id = p_role_id and entity_id = v_entity and deleted_at is null;
  if r.id is null then perform private.fail('not_found'); end if;
  if r.tier = 1 and not (select private.is_super_admin()) then perform private.fail('super_admin_role_locked'); end if;
  if r.tier <> 1 then
    perform private.require_grantable(private.role_permission_keys(p_role_id));
    perform private.require_scope_grantable(r.location_scope);
  end if;
  if v_mode is null or v_mode not in ('off', 'optional', 'mandatory') then perform private.fail('invalid_setting'); end if;
  begin
    v_methods := array(select distinct x from jsonb_array_elements_text(p -> 'methods') x order by x);
    v_days := (p ->> 'remember_days')::int;
  exception when others then perform private.fail('invalid_setting');
  end;
  if cardinality(v_methods) not between 1 and 2 or not (v_methods <@ array['email', 'app']) or v_days is null or v_days not between 0 and 30 then
    perform private.fail('invalid_setting');
  end if;
  if v_mode = 'mandatory' then v_self := false; end if;
  if r.tier <> 1 then v_backup := r.two_factor_backup_codes; end if;
  update public.roles set two_factor = v_mode, two_factor_methods = v_methods, two_factor_remember_days = v_days,
    two_factor_self_off = v_self, two_factor_backup_codes = v_backup
  where id = p_role_id;
  perform private.audit(v_entity, 'roles.two_factor_changed', 'role', p_role_id::text,
    jsonb_build_object('mode', v_mode, 'methods', v_methods, 'remember_days', v_days, 'self_off', v_self, 'backup_codes', v_backup)
    || jsonb_build_object('before', jsonb_build_object('mode', r.two_factor, 'methods', r.two_factor_methods,
       'remember_days', r.two_factor_remember_days, 'self_off', r.two_factor_self_off, 'backup_codes', r.two_factor_backup_codes)));
  return private.receipt_put(v_entity, p_client_event_id, 'set_role_two_factor', jsonb_build_object('ok', true));
end;
$$;

-- A user's two-factor switch and lock (User Master, users.manage). Under a Mandatory role the
-- values are kept but have no effect; under Off they wait until the role allows it.
create or replace function public.set_user_two_factor(p_client_event_id uuid, p_user_id uuid, p_on boolean, p_locked boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('users.manage'); v_prior jsonb; u public.users;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_user_two_factor');
  if v_prior is not null then return v_prior; end if;
  select * into u from public.users where id = p_user_id and entity_id = v_entity;
  if u.id is null then perform private.fail('not_found'); end if;
  perform private.require_manageable_user(v_entity, p_user_id);
  if u.two_factor_on = coalesce(p_on, false) and u.two_factor_locked = coalesce(p_locked, false) then
    return private.receipt_put(v_entity, p_client_event_id, 'set_user_two_factor', jsonb_build_object('ok', true));
  end if;
  update public.users set two_factor_on = coalesce(p_on, false), two_factor_locked = coalesce(p_locked, false) where id = p_user_id;
  if not coalesce(p_on, false) then delete from private.trusted_devices where user_id = p_user_id; end if;
  perform private.audit(v_entity, 'users.two_factor_changed', 'user', p_user_id::text,
    jsonb_build_object('on', coalesce(p_on, false), 'locked', coalesce(p_locked, false), 'before_on', u.two_factor_on, 'before_locked', u.two_factor_locked));
  return private.receipt_put(v_entity, p_client_event_id, 'set_user_two_factor', jsonb_build_object('ok', true));
end;
$$;

-- Reset a user's two-factor (Super Admin only): removes the authenticator, backup codes and
-- trusted devices. The user sets it up again at their next sign-in. Audited; the user is told.
create or replace function public.reset_user_two_factor(p_client_event_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'reset_user_two_factor');
  if v_prior is not null then return v_prior; end if;
  if not (select private.is_super_admin()) then perform private.fail('forbidden'); end if;
  if not exists (select 1 from public.users where id = p_user_id and entity_id = v_entity) then perform private.fail('not_found'); end if;
  delete from private.user_totp where user_id = p_user_id;
  delete from private.backup_codes where user_id = p_user_id;
  delete from private.trusted_devices where user_id = p_user_id;
  perform private.audit(v_entity, 'users.two_factor_reset', 'user', p_user_id::text, '{}'::jsonb);
  perform private.notify(v_entity, array[p_user_id], 'users.two_factor_reset',
    jsonb_build_object('text', 'Your two-factor sign-in was reset by an administrator. Set up your authenticator again from My profile if you use one.'), '/profile');
  return private.receipt_put(v_entity, p_client_event_id, 'reset_user_two_factor', jsonb_build_object('ok', true));
end;
$$;

-- A password change ends every trusted device (§5.7 remember this computer).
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
  delete from private.trusted_devices where user_id = (select auth.uid());
  perform private.audit(v_entity, 'auth.password_changed', 'user', (select auth.uid())::text);
end;
$$;

-- ---------------------------------------------------------------- 7. retire D-0174's switch
delete from public.settings where key = 'security.two_factor_sign_in';
delete from public.setting_definitions where key = 'security.two_factor_sign_in';

-- find_account no longer reads the retired setting; mfa_required comes from the role (above).
create or replace function private.find_account(p_identifier text)
returns table(user_id uuid, email text, kind text, status text, mfa_required boolean, force_password_reset boolean, entity_status text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.email, 'user', u.status, false, u.force_password_reset, e.status
  from public.users u
  join public.entities e on e.id = u.entity_id
  where lower(u.username) = lower(btrim(p_identifier)) or lower(u.email) = lower(btrim(p_identifier))
  union all
  select pa.user_id, pa.email, 'product_admin', case when pa.active then 'active' else 'deactivated' end, false, false, 'active'
  from public.platform_admins pa
  where lower(pa.username) = lower(btrim(p_identifier)) or lower(pa.email) = lower(btrim(p_identifier))
  limit 1
$$;

-- ---------------------------------------------------------------- 8. grants
revoke all on function public.auth_two_factor_state(text, uuid), public.auth_totp_get(text, uuid),
  public.auth_totp_result(text, uuid, bigint, text), public.auth_backup_code_use(text, uuid, text, text),
  public.auth_totp_enrol(text, uuid, text, bigint), public.auth_trust_device(text, uuid, text, int) from public;
grant execute on function public.auth_two_factor_state(text, uuid), public.auth_totp_get(text, uuid),
  public.auth_totp_result(text, uuid, bigint, text), public.auth_backup_code_use(text, uuid, text, text),
  public.auth_totp_enrol(text, uuid, text, bigint), public.auth_trust_device(text, uuid, text, int) to anon, authenticated;
revoke all on function public.my_two_factor(), public.set_my_two_factor(uuid, boolean), public.save_my_authenticator(uuid, text, bigint),
  public.new_my_backup_codes(uuid, text[]), public.set_role_two_factor(uuid, uuid, jsonb),
  public.set_user_two_factor(uuid, uuid, boolean, boolean), public.reset_user_two_factor(uuid, uuid) from public, anon;
grant execute on function public.my_two_factor(), public.set_my_two_factor(uuid, boolean), public.save_my_authenticator(uuid, text, bigint),
  public.new_my_backup_codes(uuid, text[]), public.set_role_two_factor(uuid, uuid, jsonb),
  public.set_user_two_factor(uuid, uuid, boolean, boolean), public.reset_user_two_factor(uuid, uuid) to authenticated;
