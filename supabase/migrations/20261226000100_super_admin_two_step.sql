-- Two-factor sign-in is compulsory for every Super Admin (finish plan Default 15; D-0257,
-- replaces D-0177). It is worked out here, so no role or user row is changed: whatever the
-- Super Admin role's own row says, two-factor is Mandatory, asked once every 30 days on each
-- computer, with backup codes.
--
-- A sign-in counts when it was made under this rule, so a Super Admin signs in once more when it
-- starts and every remembered computer is asked again. No row is deleted.

-- ---------------------------------------------------------------- 1. the moment it starts
-- The time this migration runs, fixed for good.
do $$
begin
  execute format('create or replace function private.two_step_since() returns timestamptz language sql immutable set search_path = '''' as $f$ select %L::timestamptz $f$', now());
end;
$$;
revoke all on function private.two_step_since() from public, anon, authenticated;

create or replace function private.is_super_admin_user(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.users u join public.roles ro on ro.id = u.role_id where u.id = p_user and ro.tier = 1)
$$;
revoke all on function private.is_super_admin_user(uuid) from public, anon, authenticated;

-- An address nobody can receive mail at (RFC 2606).
create or replace function private.gets_no_mail(p_email text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_email ~* '[@.](test|example|invalid|localhost|example\.(com|net|org))$', true)
$$;
revoke all on function private.gets_no_mail(text) from public, anon, authenticated;

-- ---------------------------------------------------------------- 2. an account with no password yet
-- A new organisation's first Super Admin is created without a password: the emailed code lets
-- them in to choose one (07 §3.2). Two-factor starts for them with that password.
create table private.no_password_yet (
  user_id uuid primary key references public.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table private.no_password_yet enable row level security;
revoke all on private.no_password_yet from public, anon, authenticated;

create or replace function private.note_no_password()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.password_hash is null and private.is_super_admin_user(new.user_id) then
    insert into private.no_password_yet (user_id) values (new.user_id) on conflict do nothing;
  end if;
  return new;
end;
$$;
revoke all on function private.note_no_password() from public, anon, authenticated;
create trigger note_no_password after insert on private.auth_provisioning for each row execute function private.note_no_password();
-- The same for a Super Admin created before this who has not chosen a password yet.
insert into private.no_password_yet (user_id)
  select u.id from public.users u join public.roles ro on ro.id = u.role_id
  where ro.tier = 1 and not private.gets_no_mail(u.email) and u.force_password_reset and u.status in ('invited', 'active')
    and not exists (select 1 from private.sign_ins s where s.user_id = u.id and s.method = 'password')
    and not exists (select 1 from private.auth_provisioning p where p.user_id = u.id and p.password_hash is not null)
    and not exists (select 1 from public.audit_logs l where l.entity_id = u.entity_id and l.action = 'users.password_set_by_admin' and l.resource_id = u.id::text)
  on conflict do nothing;

-- ---------------------------------------------------------------- 3. choosing a password
-- Supabase Auth saves the password a person chooses. Where two-factor applies it is saved only
-- just after a sign-in that passed it asked for the change (password_change_start), which the
-- app closes again when the password was not accepted.
create table private.password_changes_open (
  user_id uuid primary key references public.users (id) on delete cascade,
  expires_at timestamptz not null
);
alter table private.password_changes_open enable row level security;
revoke all on private.password_changes_open from public, anon, authenticated;

create or replace function public.password_change_start(p_open boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then perform private.fail('not_signed_in'); end if;
  if (select auth.jwt()) ->> 'client_id' is not null then perform private.fail('forbidden'); end if; -- an AI app
  if not private.two_factor_applies(v_uid) then return; end if;
  perform private.require_entity();
  if not coalesce(p_open, true) then
    delete from private.password_changes_open where user_id = v_uid;
    return;
  end if;
  insert into private.password_changes_open (user_id, expires_at) values (v_uid, now() + interval '10 seconds')
    on conflict (user_id) do update set expires_at = excluded.expires_at;
end;
$$;
revoke all on function public.password_change_start(boolean) from public, anon;
grant execute on function public.password_change_start(boolean) to authenticated;

create or replace function private.guard_auth_password()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- Only what comes through Supabase Auth itself; the database's own functions check for themselves.
  if session_user <> 'supabase_auth_admin' then return new; end if;
  -- The provisioning job hands over the password an administrator set.
  if exists (select 1 from private.auth_provisioning p where p.user_id = new.id and p.password_hash = new.encrypted_password) then return new; end if;
  if private.two_factor_applies(new.id) then
    delete from private.password_changes_open where user_id = new.id and expires_at > now();
    if not found then perform private.fail('forbidden'); end if;
  end if;
  delete from private.no_password_yet where user_id = new.id;
  return new;
end;
$$;
revoke all on function private.guard_auth_password() from public, anon, authenticated;
create trigger guard_auth_password before update of encrypted_password on auth.users
  for each row when (old.encrypted_password is distinct from new.encrypted_password) execute function private.guard_auth_password();

-- A new password of a Super Admin ends their AI connections: the apps ask again (§22.2).
alter table private.ai_connections drop constraint ai_connections_ended_reason_check;
alter table private.ai_connections add constraint ai_connections_ended_reason_check
  check (ended_reason in ('own', 'own_all', 'own_switch', 'admin', 'admin_all', 'tenant_off', 'role_off', 'user_off', 'two_factor_reset', 'password_changed'));

create or replace function private.ai_end_for_super_admin(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if private.is_super_admin_user(p_user) then
    perform private.ai_end_where((select entity_id from public.users where id = p_user), p_user, null, 'password_changed', (select auth.uid()));
  end if;
end;
$$;
revoke all on function private.ai_end_for_super_admin(uuid) from public, anon, authenticated;

-- So does being given the Super Admin role.
create or replace function private.ai_users_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status not in ('active', 'invited') and old.status in ('active', 'invited') then
    perform private.ai_end_where(new.entity_id, new.id, null, 'user_off', (select auth.uid()));
  elsif new.role_id is distinct from old.role_id
        and not coalesce((select r.ai_assistant and r.tier <> 1 from public.roles r where r.id = new.role_id), false) then
    perform private.ai_end_where(new.entity_id, new.id, null, 'role_off', (select auth.uid()));
  elsif old.ai_access_on and not new.ai_access_on then
    perform private.ai_end_where(new.entity_id, new.id, null, 'own_switch', (select auth.uid()));
  end if;
  return new;
end;
$$;

create or replace function private.apply_password_hash(p_user uuid, p_hash text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_hash !~ '^\$2[aby]\$(1[0-4]|0[4-9])\$[./A-Za-z0-9]{53}$' then perform private.fail('invalid_password'); end if;
  delete from private.no_password_yet where user_id = p_user;
  perform private.ai_end_for_super_admin(p_user);
  if exists (select 1 from auth.users where id = p_user) then
    update auth.users set encrypted_password = p_hash where id = p_user;
    delete from auth.sessions where user_id = p_user;
  else
    update private.auth_provisioning set password_hash = p_hash, done_at = null, attempts = 0, last_error = null, updated_at = now()
      where user_id = p_user;
    if not found then perform private.fail('not_found'); end if;
  end if;
end;
$$;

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
  delete from private.no_password_yet where user_id = (select auth.uid());
  perform private.ai_end_for_super_admin((select auth.uid()));
  delete from private.trusted_devices where user_id = (select auth.uid());
  perform private.audit(v_entity, 'auth.password_changed', 'user', (select auth.uid())::text);
end;
$$;

-- Someone who signed in with a password has one, however it was given to them.
create or replace function public.auth_record_sign_in(p_secret text, p_user_id uuid, p_method text, p_ip text, p_user_agent text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_server_secret(p_secret);
  if p_user_id is null or p_method not in ('password', 'code') then return; end if;
  if not exists (select 1 from public.users u where u.id = p_user_id) then return; end if;
  if p_method = 'password' then delete from private.no_password_yet where user_id = p_user_id; end if;
  insert into private.sign_ins (user_id, method, ip, user_agent) values (p_user_id, p_method, left(p_ip, 64), left(p_user_agent, 300));
  delete from private.sign_ins s where s.user_id = p_user_id
    and s.id < (select x.id from private.sign_ins x where x.user_id = p_user_id order by x.id desc offset 49 limit 1);
end;
$$;

-- The only Super Admin of an organisation lost the password and the second step: once the person
-- is verified, this puts the account back to its first day (runbook). Run by hand, never by the app.
create or replace function private.restart_super_admin(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_entity uuid;
begin
  if not private.is_super_admin_user(p_user) then perform private.fail('not_found'); end if;
  select entity_id into v_entity from public.users where id = p_user;
  perform private.end_sessions(array(select s.id from private.app_sessions s where s.user_id = p_user and s.revoked_at is null), 'admin', null);
  perform private.apply_password_hash(p_user, extensions.crypt(gen_random_uuid()::text || gen_random_uuid()::text, extensions.gen_salt('bf', 10)));
  delete from private.user_totp where user_id = p_user;
  delete from private.backup_codes where user_id = p_user;
  delete from private.trusted_devices where user_id = p_user;
  update public.users set force_password_reset = true where id = p_user;
  insert into private.no_password_yet (user_id) values (p_user) on conflict do nothing;
  perform private.audit(v_entity, 'users.super_admin_restarted', 'user', p_user::text, '{}'::jsonb, null, 'system', null);
end;
$$;
revoke all on function private.restart_super_admin(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- 4. who it applies to
-- An address nobody can receive mail at (RFC 2606) gets no emailed code: the app instead.
create or replace function private.two_factor_state(p_user uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare r record; v_admin boolean; v_mode text; v_methods text[]; v_days int;
begin
  select u.two_factor_on, u.two_factor_locked, u.last_sign_in_at, u.email, ro.tier, ro.two_factor, ro.two_factor_methods,
         ro.two_factor_remember_days, ro.two_factor_self_off, ro.two_factor_backup_codes, e.super_admin_first_code,
         t.confirmed_at is not null has_app,
         (select count(*) from private.backup_codes b where b.user_id = u.id and b.used_at is null) codes_left
  into r
  from public.users u join public.roles ro on ro.id = u.role_id join public.entities e on e.id = u.entity_id
  left join private.user_totp t on t.user_id = u.id
  where u.id = p_user;
  if not found then return null; end if;
  v_admin := r.tier = 1;
  v_mode := case when v_admin then 'mandatory' else r.two_factor end;
  v_methods := case when not v_admin then r.two_factor_methods
                    when private.gets_no_mail(r.email) then array['app']
                    else array['email', 'app'] end;
  v_days := case when v_admin then 30 else r.two_factor_remember_days end;
  return jsonb_build_object(
    'mode', v_mode,
    'applies', case when v_admin then not exists (select 1 from private.no_password_yet n where n.user_id = p_user)
                    else v_mode = 'mandatory' or (v_mode = 'optional' and r.two_factor_on) end,
    'user_on', r.two_factor_on,
    'locked', r.two_factor_locked,
    'methods', to_jsonb(v_methods),
    'remember_days', v_days,
    -- The user may switch it off in their profile: role Optional, users may turn it off, not locked in.
    'may_turn_off', v_mode = 'optional' and r.two_factor_self_off and not r.two_factor_locked,
    'may_turn_on', v_mode = 'optional',
    'has_app', r.has_app,
    'backup_codes', v_admin,
    'backup_codes_left', r.codes_left,
    'first_code', r.super_admin_first_code and v_admin and r.last_sign_in_at is null and 'email' = any (v_methods));
end;
$$;

-- Cheap form of two_factor_state(...)->'applies' for the per-statement check below.
create or replace function private.two_factor_applies(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when ro.tier = 1 then not exists (select 1 from private.no_password_yet n where n.user_id = p_user)
                else ro.two_factor = 'mandatory' or (ro.two_factor = 'optional' and u.two_factor_on) end
    from public.users u join public.roles ro on ro.id = u.role_id
    where u.id = p_user), false)
$$;

-- ---------------------------------------------------------------- 5. sessions and computers from before
-- True when the app vouched for this sign-in under the rule that holds now. Someone who is
-- handed the Super Admin role signs in again: the session they accepted it with is older.
create or replace function private.sign_in_counts(p_user uuid, p_complete boolean, p_started timestamptz)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(p_complete, false) and ((
    p_started >= private.two_step_since()
    and not exists (select 1 from private.super_admin_handovers h where h.to_user = p_user and h.accepted_at > p_started))
    or not private.is_super_admin_user(p_user))
$$;
revoke all on function private.sign_in_counts(uuid, boolean, timestamptz) from public, anon, authenticated;

-- An AI app acts for a Super Admin only when it was connected after a second step under the rule
-- that holds now, and only with the token given at that moment.
create or replace function private.ai_connection_counts(p_user uuid, p_client uuid, p_session uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select not private.is_super_admin_user(p_user) or exists (
    select 1 from private.ai_connections c join auth.sessions a on a.id = p_session and a.user_id = c.user_id
    where c.user_id = p_user and c.client_id = p_client and c.ended_at is null
      and private.sign_in_counts(p_user, true, c.connected_at)
      and a.created_at between c.connected_at - interval '1 minute' and c.connected_at + interval '10 minutes')
$$;
revoke all on function private.ai_connection_counts(uuid, uuid, uuid) from public, anon, authenticated;

create or replace function private.session_allowed()
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_sid uuid := nullif((select auth.jwt()) ->> 'session_id', '')::uuid;
  v_client text := nullif((select auth.jwt()) ->> 'client_id', '');
  v_complete boolean;
  v_started timestamptz;
  v_revoked boolean;
begin
  if v_client is not null then
    return private.ai_token_ok(v_client) and private.ai_connection_counts((select auth.uid()), v_client::uuid, v_sid);
  end if;
  if v_sid is null then return true; end if;
  select s.sign_in_complete, s.created_at, s.revoked_at is not null into v_complete, v_started, v_revoked
    from private.app_sessions s where s.id = v_sid;
  if v_revoked then return false; end if;
  if private.sign_in_counts((select auth.uid()), v_complete, v_started) then return true; end if;
  return not private.two_factor_applies((select auth.uid()));
end;
$$;

create or replace function public.auth_session_check(p_secret text, p_session uuid, p_user uuid,
  p_user_agent text default null, p_ip text default null, p_place text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  s private.app_sessions;
  v_entity uuid;
  v_idle integer;
  v_daily timestamptz;
begin
  perform private.check_server_secret(p_secret);
  if p_session is null or p_user is null then return 'revoked'; end if;
  select * into s from private.app_sessions where id = p_session for update;
  if not found then
    select u.entity_id into v_entity from public.users u join public.entities e on e.id = u.entity_id
      where u.id = p_user and u.status in ('active', 'invited') and e.status = 'active';
    if v_entity is null then return 'ok'; end if; -- product admins and suspended orgs: handled elsewhere
    if not exists (select 1 from auth.sessions a where a.id = p_session and a.user_id = p_user) then return 'revoked'; end if;
    if private.two_factor_applies(p_user) then return 'revoked'; end if;
    insert into private.app_sessions (id, entity_id, user_id, user_agent, ip, place, sign_in_complete)
      values (p_session, v_entity, p_user, left(p_user_agent, 300), left(p_ip, 64), left(p_place, 120), true)
      on conflict (id) do nothing;
    return 'ok';
  end if;
  if s.user_id <> p_user or s.revoked_at is not null then return 'revoked'; end if;
  if not private.sign_in_counts(p_user, s.sign_in_complete, s.created_at) and private.two_factor_applies(p_user) then return 'revoked'; end if;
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

-- A computer remembered before the switch-on is asked again. Its old cookie never counts again
-- for anyone, so the app gives that computer a new one.
create or replace function public.auth_device_trusted(p_secret text, p_user_id uuid, p_device text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_hash text := encode(extensions.digest(p_device, 'sha256'), 'hex');
begin
  perform private.check_server_secret(p_secret);
  return p_device is not null
    and exists (select 1 from private.trusted_devices d where d.user_id = p_user_id and d.device_hash = v_hash and d.expires_at > now())
    and not exists (select 1 from private.trusted_devices d where d.device_hash = v_hash and d.created_at < private.two_step_since());
end;
$$;

-- ---------------------------------------------------------------- 6. the Super Admin role's section is fixed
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
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_role_two_factor');
  if v_prior is not null then return v_prior; end if;
  select * into r from public.roles where id = p_role_id and entity_id = v_entity and deleted_at is null;
  if r.id is null then perform private.fail('not_found'); end if;
  if r.tier = 1 then perform private.fail('two_factor_super_admin_fixed'); end if;
  perform private.require_grantable(private.role_permission_keys(p_role_id));
  perform private.require_scope_grantable(r.location_scope);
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
  update public.roles set two_factor = v_mode, two_factor_methods = v_methods, two_factor_remember_days = v_days,
    two_factor_self_off = v_self
  where id = p_role_id;
  perform private.audit(v_entity, 'roles.two_factor_changed', 'role', p_role_id::text,
    jsonb_build_object('mode', v_mode, 'methods', v_methods, 'remember_days', v_days, 'self_off', v_self)
    || jsonb_build_object('before', jsonb_build_object('mode', r.two_factor, 'methods', r.two_factor_methods,
       'remember_days', r.two_factor_remember_days, 'self_off', r.two_factor_self_off)));
  return private.receipt_put(v_entity, p_client_event_id, 'set_role_two_factor', jsonb_build_object('ok', true));
end;
$$;
