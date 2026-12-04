-- Sign-in support (07 §3.2, §3.11): lockout, one-time code limits, trusted devices, the
-- username check, and user provisioning. All tables are server-only (private schema).
--
-- The public functions below are callable by the anon role because sign-in happens before
-- there is a session. Each one first checks a server secret (SERVER_RPC_SECRET, held only
-- by the Next.js server; its SHA-256 hash is stored here), so a browser cannot call them
-- directly to enumerate accounts (decision-log D-0019).

create table private.server_secrets (
  name text primary key,
  hash text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table private.server_secrets enable row level security;

create or replace function private.check_server_secret(p_secret text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_secret is null or not exists (
    select 1 from private.server_secrets s
    where s.name = 'server_rpc' and s.hash = encode(extensions.digest(p_secret, 'sha256'), 'hex')
  ) then
    perform private.fail('forbidden');
  end if;
end;
$$;

-- Fixed-window counters. Returns false when the bucket is over its limit.
create table private.rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  hits int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (bucket, window_start)
);
alter table private.rate_limits enable row level security;
create index rate_limits_window_idx on private.rate_limits (window_start);

create or replace function private.rate_hit(p_bucket text, p_limit int, p_window interval)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_start timestamptz := to_timestamp(floor(extract(epoch from now()) / extract(epoch from p_window)) * extract(epoch from p_window));
  v_hits int;
begin
  insert into private.rate_limits as r (bucket, window_start, hits) values (p_bucket, v_start, 1)
  on conflict (bucket, window_start) do update set hits = r.hits + 1, updated_at = now()
  returning r.hits into v_hits;
  return v_hits <= p_limit;
end;
$$;

-- ---------------------------------------------------------------- sign-in attempts and lockout
create table private.login_attempts (
  id bigint generated always as identity primary key,
  user_id uuid,
  ip text,
  success boolean not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table private.login_attempts enable row level security;
create index login_attempts_user_idx on private.login_attempts (user_id, created_at desc);

create table private.account_locks (
  user_id uuid primary key,
  locked_until timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table private.account_locks enable row level security;

-- Who is signing in: a tenant user or a product admin, found by username or email.
create or replace function private.find_account(p_identifier text)
returns table (user_id uuid, email text, kind text, status text, mfa_required boolean, force_password_reset boolean, entity_status text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.email, 'user', u.status,
    (r.tier = 1 or r.template_key = 'branch_manager'
      or exists (select 1 from public.role_permissions rp where rp.role_id = r.id
                 and rp.permission_key in ('users.create', 'roles.manage', 'settings.manage'))),
    u.force_password_reset, e.status
  from public.users u
  join public.roles r on r.id = u.role_id
  join public.entities e on e.id = u.entity_id
  where lower(u.username) = lower(btrim(p_identifier)) or lower(u.email) = lower(btrim(p_identifier))
  union all
  select pa.user_id, pa.email, 'product_admin', case when pa.active then 'active' else 'deactivated' end, true, false, 'active'
  from public.platform_admins pa
  where lower(pa.username) = lower(btrim(p_identifier)) or lower(pa.email) = lower(btrim(p_identifier))
  limit 1
$$;

create or replace function private.locked_until(p_user uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select l.locked_until from private.account_locks l where l.user_id = p_user and l.locked_until > now()
$$;

-- Step 1 of a password sign-in. Returns the email to give Supabase Auth, or a refusal.
-- The caller shows one message for every refusal (07 §3.2).
create or replace function public.auth_login_lookup(p_secret text, p_identifier text, p_ip text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare a record; v_lock timestamptz;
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
  return jsonb_build_object('ok', true, 'user_id', a.user_id, 'email', a.email, 'kind', a.kind,
    'mfa_required', a.mfa_required, 'force_password_reset', a.force_password_reset);
end;
$$;

-- Step 2: record the outcome. Five failures in 10 minutes lock the account for 15 minutes.
create or replace function public.auth_login_result(p_secret text, p_user_id uuid, p_success boolean, p_ip text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_fails int; v_entity uuid; v_locked timestamptz;
begin
  perform private.check_server_secret(p_secret);
  if p_user_id is null then return jsonb_build_object('ok', true); end if;
  insert into private.login_attempts (user_id, ip, success) values (p_user_id, left(p_ip, 64), p_success);
  select u.entity_id into v_entity from public.users u where u.id = p_user_id;
  if p_success then
    update public.users set last_sign_in_at = now() where id = p_user_id;
    perform private.audit(v_entity, 'auth.signed_in', 'user', p_user_id::text, '{}'::jsonb, null, null, p_user_id);
    return jsonb_build_object('ok', true);
  end if;
  select count(*) into v_fails from private.login_attempts la
    where la.user_id = p_user_id and not la.success and la.created_at > now() - interval '10 minutes'
      and la.created_at > coalesce((select max(s.created_at) from private.login_attempts s
                                    where s.user_id = p_user_id and s.success), '-infinity')
      and la.created_at > coalesce((select l.updated_at from private.account_locks l where l.user_id = p_user_id), '-infinity');
  if v_fails >= 5 then
    v_locked := now() + interval '15 minutes';
    insert into private.account_locks (user_id, locked_until) values (p_user_id, v_locked)
    on conflict (user_id) do update set locked_until = excluded.locked_until, updated_at = now();
    perform private.audit(v_entity, 'auth.locked', 'user', p_user_id::text, jsonb_build_object('failures', v_fails),
      null, 'system', p_user_id);
  end if;
  return jsonb_build_object('ok', true, 'locked_until', v_locked);
end;
$$;

-- ---------------------------------------------------------------- one-time codes
-- Supabase Auth generates, hashes, emails and expires the 6-digit code (10 minutes, single
-- use). This table adds QuDesk's limits on top: 3 requests per user per 5 minutes and
-- 3 wrong tries per code.
create table private.otp_requests (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  purpose text not null check (purpose in ('sign_in', 'second_factor', 'setup')),
  wrong_tries int not null default 0,
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table private.otp_requests enable row level security;
create index otp_requests_user_idx on private.otp_requests (user_id, created_at desc);

create or replace function public.auth_otp_request(p_secret text, p_identifier text, p_purpose text, p_ip text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare a record; v_recent int;
begin
  perform private.check_server_secret(p_secret);
  if not private.rate_hit('ip:' || coalesce(p_ip, '?'), 100, interval '1 minute') then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  select * into a from private.find_account(p_identifier);
  if a.user_id is null or a.status in ('suspended', 'deactivated') or a.entity_status <> 'active' then
    return jsonb_build_object('ok', false, 'reason', 'unknown');
  end if;
  if private.locked_until(a.user_id) is not null then return jsonb_build_object('ok', false, 'reason', 'locked'); end if;
  select count(*) into v_recent from private.otp_requests o
    where o.user_id = a.user_id and o.created_at > now() - interval '5 minutes';
  if v_recent >= 3 then return jsonb_build_object('ok', false, 'reason', 'too_many_codes'); end if;
  -- A new code replaces any earlier one.
  update private.otp_requests set consumed_at = now(), updated_at = now()
    where user_id = a.user_id and consumed_at is null;
  insert into private.otp_requests (user_id, purpose) values (a.user_id, p_purpose);
  return jsonb_build_object('ok', true, 'user_id', a.user_id, 'email', a.email, 'kind', a.kind);
end;
$$;

-- Before checking a code with Supabase Auth: is there a live request with tries left?
create or replace function public.auth_otp_can_try(p_secret text, p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_server_secret(p_secret);
  return exists (select 1 from private.otp_requests o
    where o.user_id = p_user_id and o.consumed_at is null and o.wrong_tries < 3
      and o.created_at > now() - interval '10 minutes');
end;
$$;

create or replace function public.auth_otp_result(p_secret text, p_user_id uuid, p_success boolean, p_ip text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_id bigint; v_tries int; v_entity uuid;
begin
  perform private.check_server_secret(p_secret);
  select o.id into v_id from private.otp_requests o
    where o.user_id = p_user_id and o.consumed_at is null order by o.created_at desc limit 1 for update;
  if v_id is null then return jsonb_build_object('ok', false); end if;
  select u.entity_id into v_entity from public.users u where u.id = p_user_id;
  if p_success then
    update private.otp_requests set consumed_at = now(), updated_at = now() where id = v_id;
    update public.users set last_sign_in_at = now(), status = case when status = 'invited' then 'active' else status end
      where id = p_user_id;
    perform private.audit(v_entity, 'auth.signed_in_code', 'user', p_user_id::text, '{}'::jsonb, null, null, p_user_id);
    return jsonb_build_object('ok', true);
  end if;
  update private.otp_requests set wrong_tries = wrong_tries + 1, updated_at = now(),
    consumed_at = case when wrong_tries + 1 >= 3 then now() end
    where id = v_id returning wrong_tries into v_tries;
  insert into private.login_attempts (user_id, ip, success) values (p_user_id, left(p_ip, 64), false);
  return jsonb_build_object('ok', false, 'tries_left', greatest(0, 3 - v_tries));
end;
$$;

-- ---------------------------------------------------------------- trusted devices (second factor)
-- A device that passed the emailed code is trusted for 30 days, so MFA asks for a code at
-- each sign-in on a new device (07 §3.2).
create table private.trusted_devices (
  user_id uuid not null,
  device_hash text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, device_hash)
);
alter table private.trusted_devices enable row level security;

create or replace function public.auth_device_trusted(p_secret text, p_user_id uuid, p_device text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_server_secret(p_secret);
  return p_device is not null and exists (select 1 from private.trusted_devices d
    where d.user_id = p_user_id and d.device_hash = encode(extensions.digest(p_device, 'sha256'), 'hex') and d.expires_at > now());
end;
$$;

create or replace function public.auth_trust_device(p_secret text, p_user_id uuid, p_device text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_server_secret(p_secret);
  if p_device is null or char_length(p_device) < 32 then perform private.fail('invalid_device'); end if;
  insert into private.trusted_devices (user_id, device_hash, expires_at)
  values (p_user_id, encode(extensions.digest(p_device, 'sha256'), 'hex'), now() + interval '30 days')
  on conflict (user_id, device_hash) do update set expires_at = excluded.expires_at, updated_at = now();
end;
$$;

-- Username availability as the admin types (60 checks per minute per IP).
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
  if v !~ '^[a-z0-9_-]{3,30}$' then return jsonb_build_object('ok', true, 'available', false, 'reason', 'format'); end if;
  return jsonb_build_object('ok', true, 'available', not exists (
    select 1 from public.users u where lower(u.username) = v
    union all select 1 from public.platform_admins pa where lower(pa.username) = v));
end;
$$;

-- Sign-out is recorded server side.
create or replace function public.auth_signed_out()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := (select private.current_entity_id());
begin
  if (select auth.uid()) is null then return; end if;
  perform private.audit(v_entity, 'auth.signed_out', 'user', (select auth.uid())::text);
end;
$$;

-- ---------------------------------------------------------------- user provisioning
-- Users are created in public.users first (status invited). The provisioning job, which
-- holds the service key, creates the matching Supabase Auth user with the same id and no
-- password; the person's first sign-in is by one-time code. A user request never holds
-- the service key (instructions §9).
create table private.auth_provisioning (
  user_id uuid primary key,
  email text not null,
  attempts int not null default 0,
  last_error text,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table private.auth_provisioning enable row level security;
create index auth_provisioning_pending_idx on private.auth_provisioning (created_at) where done_at is null;

-- Called only by the provisioning job (service role).
create or replace function public.job_provisioning_pending(p_limit int default 20)
returns table (user_id uuid, email text)
language sql
security definer
set search_path = ''
as $$
  select p.user_id, p.email from private.auth_provisioning p
  where p.done_at is null and p.attempts < 10 order by p.created_at limit least(greatest(p_limit, 1), 100)
$$;

create or replace function public.job_provisioning_done(p_user_id uuid, p_error text default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update private.auth_provisioning
  set done_at = case when p_error is null then now() end, attempts = attempts + 1,
      last_error = left(p_error, 200), updated_at = now()
  where user_id = p_user_id
$$;

revoke execute on function public.job_provisioning_pending(int), public.job_provisioning_done(uuid, text) from public, anon, authenticated;
grant execute on function public.job_provisioning_pending(int), public.job_provisioning_done(uuid, text) to service_role;

grant execute on function
  public.auth_login_lookup(text, text, text), public.auth_login_result(text, uuid, boolean, text),
  public.auth_otp_request(text, text, text, text), public.auth_otp_can_try(text, uuid),
  public.auth_otp_result(text, uuid, boolean, text), public.auth_device_trusted(text, uuid, text),
  public.auth_trust_device(text, uuid, text), public.auth_username_available(text, text, text)
  to anon, authenticated;
grant execute on function public.auth_signed_out() to authenticated;
