-- D-0283: sign-in gives the same answers for a name somebody has and a name nobody has, and counts
-- wrong passwords by the name typed and the address together.
--
-- What is counted is the name as it was typed (as a hash), never the account it belongs to: so the
-- count itself says nothing about accounts, and one address cannot close someone's account for them.
-- A try is counted before it is judged; the right password takes it back.

-- ---------------------------------------------------------------- 1. a username has a letter
create or replace function private.username_ok(p text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p ~ '^(?=.*[a-z])[a-z0-9]([a-z0-9._-]{1,28})[a-z0-9]$', false)
$$;
-- The checks on users and platform_admins call this function; look at what is there already.
alter table public.users drop constraint users_username_check, add constraint users_username_check check (private.username_ok(username));
alter table public.platform_admins drop constraint platform_admins_username_check, add constraint platform_admins_username_check check (private.username_ok(username));

-- ---------------------------------------------------------------- 2. what was typed
-- A mobile number in any common spelling, as +country number; null when it is not one.
create function private.typed_phone(p text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare v text := regexp_replace(btrim(coalesce(p, '')), '[\s().-]', '', 'g');
begin
  if v !~ '^\+?[0-9]{7,15}$' then return null; end if;
  return case
    when v like '00%' then '+' || substr(v, 3)
    when v ~ '^[0-9]{10}$' then '+91' || v
    when v ~ '^0[0-9]{10}$' then '+91' || substr(v, 2)
    when v ~ '^91[0-9]{10}$' then '+' || v
    when v like '+%' then v
  end;
end;
$$;
revoke all on function private.typed_phone(text) from public, anon, authenticated;

-- A mobile number becomes the username it belongs to (D-0154); anything else stays as typed.
create function private.resolve_identifier(p text)
returns text
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_in text := btrim(coalesce(p, ''));
  v_phone text := private.typed_phone(v_in);
  v_username text;
  v_count int;
begin
  if v_phone is null then return v_in; end if;
  select count(*), min(u.username) into v_count, v_username from public.users u where u.phone = v_phone and u.status <> 'deactivated';
  return case when v_count = 1 then v_username else v_in end;
end;
$$;
revoke all on function private.resolve_identifier(text) from public, anon, authenticated;

-- Only an earlier version of the website still asks for this.
create or replace function public.auth_resolve_identifier(p_secret text, p_identifier text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_server_secret(p_secret);
  return private.resolve_identifier(p_identifier);
end;
$$;

create function private.sign_in_subject(p_identifier text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(coalesce(private.typed_phone(p_identifier), lower(btrim(coalesce(p_identifier, '')))), 'sha256'), 'hex')
$$;
revoke all on function private.sign_in_subject(text) from public, anon, authenticated;

-- ---------------------------------------------------------------- 3. tries and locks
create table private.sign_in_tries (
  id bigint generated always as identity primary key,
  subject text not null,
  ip text not null,
  was_right boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table private.sign_in_tries enable row level security;
revoke all on private.sign_in_tries from public, anon, authenticated;
create index sign_in_tries_subject_idx on private.sign_in_tries (subject, created_at desc);
create index sign_in_tries_created_idx on private.sign_in_tries (created_at);
create trigger set_updated_at before update on private.sign_in_tries for each row execute function private.set_updated_at();

create table private.sign_in_locks (
  subject text not null,
  ip text not null,
  locked_until timestamptz not null,
  try_id bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (subject, ip)
);
alter table private.sign_in_locks enable row level security;
revoke all on private.sign_in_locks from public, anon, authenticated;
create trigger set_updated_at before update on private.sign_in_locks for each row execute function private.set_updated_at();

-- Counts a try. Answers its number, or until when this name is closed at this address.
create function private.sign_in_try(p_subject text, p_ip text, out try_id bigint, out locked_until timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare v_ip text := left(coalesce(p_ip, ''), 64); v_wrong int; v_since timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('sign_in:' || p_subject, 0));
  select l.locked_until into locked_until from private.sign_in_locks l where l.subject = p_subject and l.ip = v_ip and l.locked_until > now();
  if locked_until is not null then return; end if;
  -- Many addresses at once: only an address this name has signed in from still gets a try.
  if (select count(*) from private.sign_in_tries t where t.subject = p_subject and not t.was_right and t.created_at > now() - interval '1 hour') >= 50
     and not exists (select 1 from private.sign_in_tries t where t.subject = p_subject and t.ip = v_ip and t.was_right) then
    locked_until := now() + interval '15 minutes';
    return;
  end if;
  insert into private.sign_in_tries (subject, ip) values (p_subject, v_ip) returning id into try_id;
  -- Wrong ones since the last right one and since the last lock ended.
  select greatest(now() - interval '10 minutes', max(t.created_at) filter (where t.was_right),
      (select l.locked_until from private.sign_in_locks l where l.subject = p_subject and l.ip = v_ip)) into v_since
    from private.sign_in_tries t where t.subject = p_subject and t.ip = v_ip;
  select count(*) into v_wrong from private.sign_in_tries t
    where t.subject = p_subject and t.ip = v_ip and not t.was_right and (t.created_at > v_since or t.id = try_id);
  if v_wrong >= 5 then
    insert into private.sign_in_locks as l (subject, ip, locked_until, try_id) values (p_subject, v_ip, now() + interval '15 minutes', sign_in_try.try_id)
      on conflict (subject, ip) do update set locked_until = excluded.locked_until, try_id = excluded.try_id;
  end if;
  -- Old ones go as new ones come. Right ones stay 30 days: they say which addresses are known.
  delete from private.sign_in_tries where id in (select t.id from private.sign_in_tries t
    where t.created_at < now() - interval '30 days' or (t.created_at < now() - interval '1 day' and not t.was_right) order by t.created_at limit 20);
  delete from private.sign_in_locks l where l.locked_until < now() - interval '1 day';
end;
$$;
revoke all on function private.sign_in_try(text, text) from public, anon, authenticated;

-- The password was right (true), or nobody could tell (null): the try no longer counts.
create function public.auth_try_done(p_secret text, p_try bigint, p_right boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_server_secret(p_secret);
  if p_try is null or p_right is false then return; end if;
  delete from private.sign_in_locks l where l.try_id = p_try;
  if p_right then
    update private.sign_in_tries set was_right = true where id = p_try;
  else
    delete from private.sign_in_tries where id = p_try and not was_right;
  end if;
end;
$$;
revoke all on function public.auth_try_done(text, bigint, boolean) from public, authenticated;
grant execute on function public.auth_try_done(text, bigint, boolean) to anon;

drop function public.auth_login_lookup(text, text, text);
create function public.auth_login_lookup(p_secret text, p_identifier text, p_ip text, p_try boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare a record; t record; v_tf jsonb; v_subject text;
begin
  perform private.check_server_secret(p_secret);
  if not private.rate_hit('ip:' || coalesce(p_ip, '?'), 100, interval '1 minute') then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  select * into a from private.find_account(private.resolve_identifier(p_identifier));
  if p_try then
    v_subject := private.sign_in_subject(p_identifier);
    select * into t from private.sign_in_try(v_subject, p_ip);
  else
    -- An earlier version of the website tells only afterwards that a password was wrong.
    select null::bigint try_id, max(l.locked_until) locked_until into t from private.sign_in_locks l
      where l.subject = 'account:' || a.user_id and l.ip = left(coalesce(p_ip, ''), 64) and l.locked_until > now();
  end if;
  if t.locked_until is not null then return jsonb_build_object('ok', false, 'reason', 'locked', 'locked_until', t.locked_until); end if;
  if a.user_id is null then return jsonb_build_object('ok', false, 'reason', 'unknown', 'try', t.try_id); end if;
  if a.status in ('suspended', 'deactivated') or a.entity_status <> 'active' then
    return jsonb_build_object('ok', false, 'reason', 'inactive', 'user_id', a.user_id, 'try', t.try_id);
  end if;
  v_tf := case when a.kind = 'user' then private.two_factor_state(a.user_id) end;
  return jsonb_build_object('ok', true, 'user_id', a.user_id, 'email', a.email, 'kind', a.kind, 'try', t.try_id,
    'mfa_required', coalesce((v_tf ->> 'applies')::boolean, false), 'two_factor', v_tf,
    'force_password_reset', a.force_password_reset);
end;
$$;
revoke all on function public.auth_login_lookup(text, text, text, boolean) from public, authenticated;
grant execute on function public.auth_login_lookup(text, text, text, boolean) to anon;

drop function public.auth_login_result(text, uuid, boolean, text);
create function public.auth_login_result(p_secret text, p_user_id uuid, p_success boolean, p_ip text, p_try bigint default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid; v_locked timestamptz; v_try bigint := p_try;
begin
  perform private.check_server_secret(p_secret);
  if p_user_id is null then return jsonb_build_object('ok', true); end if;
  insert into private.login_attempts (user_id, ip, success) values (p_user_id, left(p_ip, 64), p_success);
  select u.entity_id into v_entity from public.users u where u.id = p_user_id;
  if p_success then
    update public.users set last_sign_in_at = now() where id = p_user_id;
    -- The count below, kept for an earlier version of the website, starts again.
    delete from private.sign_in_tries where subject = 'account:' || p_user_id and ip = left(coalesce(p_ip, ''), 64);
    perform private.audit(v_entity, 'auth.signed_in', 'user', p_user_id::text, '{}'::jsonb, null, null, p_user_id);
    return jsonb_build_object('ok', true);
  end if;
  perform private.audit(v_entity, 'auth.sign_in_failed', 'user', p_user_id::text, jsonb_build_object('method', 'password'), null, 'public', null);
  -- An earlier version of the website did not count the try beforehand: count it now, by account and address.
  if v_try is null then select s.try_id into v_try from private.sign_in_try('account:' || p_user_id, p_ip) s; end if;
  select l.locked_until into v_locked from private.sign_in_locks l where l.try_id = v_try and l.locked_until > now();
  if v_locked is not null then
    perform private.audit(v_entity, 'auth.locked', 'user', p_user_id::text, jsonb_build_object('failures', 5), null, 'system', p_user_id);
  end if;
  return jsonb_build_object('ok', true, 'locked_until', v_locked);
end;
$$;
revoke all on function public.auth_login_result(text, uuid, boolean, text, bigint) from public, authenticated;
grant execute on function public.auth_login_result(text, uuid, boolean, text, bigint) to anon;

-- ---------------------------------------------------------------- 4. wrong codes of the second step
-- Whoever is here knows the password already, so these are counted for the account, wherever they come from.
create function private.second_step_wrong(p_user_id uuid, p_ip text, p_method text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := (select u.entity_id from public.users u where u.id = p_user_id); v_wrong int;
begin
  perform pg_advisory_xact_lock(hashtextextended('second_step:' || p_user_id, 0));
  insert into private.login_attempts (user_id, ip, success, second_step) values (p_user_id, left(p_ip, 64), false, true);
  perform private.audit(v_entity, 'auth.sign_in_failed', 'user', p_user_id::text, jsonb_build_object('method', p_method), null, 'public', null);
  select count(*) into v_wrong from private.login_attempts la
    where la.user_id = p_user_id and la.second_step and la.created_at > now() - interval '10 minutes'
      and la.created_at > coalesce((select max(s.created_at) from private.login_attempts s where s.user_id = p_user_id and s.success), '-infinity')
      and la.created_at > coalesce((select l.locked_until from private.account_locks l where l.user_id = p_user_id), '-infinity');
  if v_wrong >= 5 and private.locked_until(p_user_id) is null then
    insert into private.account_locks (user_id, locked_until) values (p_user_id, now() + interval '15 minutes')
      on conflict (user_id) do update set locked_until = excluded.locked_until, updated_at = now();
    perform private.audit(v_entity, 'auth.locked', 'user', p_user_id::text, jsonb_build_object('failures', v_wrong, 'step', 'second'), null, 'system', p_user_id);
  end if;
end;
$$;
revoke all on function private.second_step_wrong(uuid, text, text) from public, anon, authenticated;
alter table private.login_attempts add column second_step boolean not null default false;
comment on table private.account_locks is 'Closed second steps (D-0283). Wrong passwords are in private.sign_in_locks.';

create or replace function public.auth_totp_result(p_secret text, p_user_id uuid, p_step bigint, p_ip text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_ok boolean;
begin
  perform private.check_server_secret(p_secret);
  -- One at a time per account, so that many at once give no extra guesses.
  perform pg_advisory_xact_lock(hashtextextended('second_step:' || p_user_id, 0));
  if private.locked_until(p_user_id) is not null then return false; end if;
  if p_step is not null then
    update private.user_totp set last_step = p_step where user_id = p_user_id and last_step < p_step returning true into v_ok;
  end if;
  if not coalesce(v_ok, false) then perform private.second_step_wrong(p_user_id, p_ip, 'app'); end if;
  return coalesce(v_ok, false);
end;
$$;

create or replace function public.auth_backup_code_use(p_secret text, p_user_id uuid, p_code_hash text, p_ip text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid;
begin
  perform private.check_server_secret(p_secret);
  perform pg_advisory_xact_lock(hashtextextended('second_step:' || p_user_id, 0));
  if private.locked_until(p_user_id) is not null then return false; end if;
  if coalesce((private.two_factor_state(p_user_id) ->> 'backup_codes')::boolean, false) then
    update private.backup_codes set used_at = now(), updated_at = now()
    where id = (select b.id from private.backup_codes b where b.user_id = p_user_id and b.code_hash = p_code_hash and b.used_at is null limit 1)
      and used_at is null
    returning id into v_id;
  end if;
  if v_id is null then
    perform private.second_step_wrong(p_user_id, p_ip, 'backup_code');
    return false;
  end if;
  perform private.audit((select entity_id from public.users where id = p_user_id), 'auth.backup_code_used', 'user', p_user_id::text, '{}'::jsonb, null, null, p_user_id);
  return true;
end;
$$;

-- ---------------------------------------------------------------- 5. emailed codes
-- A request for a name nobody has is kept like any other, without a person.
alter table private.otp_requests alter column user_id drop not null;
alter table private.otp_requests add column request uuid not null default gen_random_uuid(), add column subject text;
create unique index otp_requests_request_idx on private.otp_requests (request);
create index otp_requests_subject_idx on private.otp_requests (subject, created_at desc) where subject is not null;

create or replace function public.auth_otp_request(p_secret text, p_identifier text, p_purpose text, p_ip text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare a record; v_request uuid; v_subject text; v_known boolean; v_recent int;
begin
  perform private.check_server_secret(p_secret);
  if not private.rate_hit('ip:' || coalesce(p_ip, '?'), 100, interval '1 minute') then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  v_subject := case when p_purpose = 'sign_in' then private.sign_in_subject(p_identifier) end;
  perform pg_advisory_xact_lock(hashtextextended('otp:' || coalesce(v_subject, lower(p_identifier)), 0));
  select * into a from private.find_account(private.resolve_identifier(p_identifier));
  v_known := a.user_id is not null and a.status not in ('suspended', 'deactivated') and a.entity_status = 'active';
  if v_known then
    perform pg_advisory_xact_lock(hashtextextended('otp:' || a.user_id, 0));
    select count(*) into v_recent from private.otp_requests o where o.user_id = a.user_id and o.purpose = p_purpose and o.created_at > now() - interval '5 minutes';
  end if;

  if v_subject is null then
    -- A step after another proof: the person is known, so the answer can be plain.
    if not v_known then return jsonb_build_object('ok', false, 'reason', 'unknown'); end if;
    if private.locked_until(a.user_id) is not null then return jsonb_build_object('ok', false, 'reason', 'locked'); end if;
    if v_recent >= 3 then return jsonb_build_object('ok', false, 'reason', 'too_many_codes'); end if;
  else
    -- The first step: whatever is said here is said for every name.
    if (select count(*) from private.otp_requests o where o.subject = v_subject and o.created_at > now() - interval '5 minutes') >= 3 then
      return jsonb_build_object('ok', false, 'reason', 'too_many_codes');
    end if;
    v_known := v_known and v_recent < 3; -- asked for under another name too: nothing more is sent
  end if;

  -- A new code replaces the earlier one of the same step. At the first step that is the same name
  -- typed again: ending the one asked for under another name would tell that both are one person.
  update private.otp_requests set consumed_at = now(), updated_at = now()
    where consumed_at is null and purpose = p_purpose and case when v_subject is null then user_id = a.user_id else subject = v_subject end;
  insert into private.otp_requests (user_id, purpose, subject) values (case when v_known then a.user_id end, p_purpose, v_subject) returning request into v_request;
  -- Names nobody has fill no list: they go as new ones come.
  delete from private.otp_requests where id in (select o.id from private.otp_requests o where o.user_id is null and o.created_at < now() - interval '1 day' limit 20);
  if not v_known then return jsonb_build_object('ok', true, 'request', v_request); end if;
  return jsonb_build_object('ok', true, 'request', v_request, 'user_id', a.user_id, 'email', a.email, 'kind', a.kind);
end;
$$;

drop function public.auth_otp_can_try(text, uuid);
create function public.auth_otp_can_try(p_secret text, p_user_id uuid, p_request uuid default null)
returns boolean
language plpgsql
stable security definer
set search_path = ''
as $$
begin
  perform private.check_server_secret(p_secret);
  return exists (select 1 from private.otp_requests o
    where case when p_request is null then o.user_id = p_user_id else o.request = p_request and o.user_id is not distinct from p_user_id end
      and o.consumed_at is null and o.wrong_tries < 3 and o.created_at > now() - interval '10 minutes'
      and (o.purpose = 'sign_in' or private.locked_until(p_user_id) is null));
end;
$$;
revoke all on function public.auth_otp_can_try(text, uuid, uuid) from public, authenticated;
grant execute on function public.auth_otp_can_try(text, uuid, uuid) to anon;

drop function public.auth_otp_result(text, uuid, boolean, text);
create function public.auth_otp_result(p_secret text, p_user_id uuid, p_success boolean, p_ip text, p_request uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare o private.otp_requests; v_tries int; v_entity uuid;
begin
  perform private.check_server_secret(p_secret);
  select * into o from private.otp_requests x
    where case when p_request is null then x.user_id = p_user_id else x.request = p_request and x.user_id is not distinct from p_user_id end
      and x.consumed_at is null order by x.created_at desc limit 1 for update;
  if o.id is null then return jsonb_build_object('ok', false); end if;
  if p_success and p_user_id is null then return jsonb_build_object('ok', false); end if;
  if o.purpose <> 'sign_in' then
    perform pg_advisory_xact_lock(hashtextextended('second_step:' || p_user_id, 0));
    if private.locked_until(p_user_id) is not null then return jsonb_build_object('ok', false); end if;
  end if;
  select u.entity_id into v_entity from public.users u where u.id = p_user_id;
  if p_success then
    update private.otp_requests set consumed_at = now(), updated_at = now() where id = o.id;
    update public.users set last_sign_in_at = now(), status = case when status = 'invited' then 'active' else status end
      where id = p_user_id;
    perform private.audit(v_entity, 'auth.signed_in_code', 'user', p_user_id::text, '{}'::jsonb, null, null, p_user_id);
    return jsonb_build_object('ok', true);
  end if;
  update private.otp_requests set wrong_tries = wrong_tries + 1, updated_at = now(),
    consumed_at = case when wrong_tries + 1 >= 3 then now() end
    where id = o.id returning wrong_tries into v_tries;
  if p_user_id is not null then
    if o.purpose <> 'sign_in' then
      perform private.second_step_wrong(p_user_id, p_ip, 'code');
    else
      insert into private.login_attempts (user_id, ip, success) values (p_user_id, left(p_ip, 64), false);
      perform private.audit(v_entity, 'auth.sign_in_failed', 'user', p_user_id::text, jsonb_build_object('method', 'code'), null, 'public', null);
    end if;
  end if;
  return jsonb_build_object('ok', false, 'tries_left', greatest(0, 3 - v_tries));
end;
$$;
revoke all on function public.auth_otp_result(text, uuid, boolean, text, uuid) from public, authenticated;
grant execute on function public.auth_otp_result(text, uuid, boolean, text, uuid) to anon;
