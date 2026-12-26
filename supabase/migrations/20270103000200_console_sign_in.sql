-- The Product Admin Console's own sign-in (D-0363 to D-0367; standard §24.3 to §24.5, §24.8).
--
-- A Product Admin has no account in the sign-in service of the organisations: their password,
-- authenticator, codes and sessions live here and open the console only. Every function below asks
-- for the server secret first, so only QuDesk's server can call it, and then for a live console session.

-- The visitor's address and device, as QuDesk's server passes them on. Trusted only after the server secret.
create function private.console_from()
returns table(ip text, device text)
language sql
stable
set search_path = ''
as $$
  select left(coalesce(nullif(h ->> 'x-qd-ip', ''), '?'), 64), left(coalesce(h ->> 'x-qd-device', ''), 300)
  from (select coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb) h) x
$$;

-- ---------------------------------------------------------------- who
alter table public.platform_admins alter column username drop not null;
alter table public.platform_admins drop constraint platform_admins_username_check;
alter table public.platform_admins add constraint platform_admins_username_check check (username is null or private.username_ok(username));
comment on table public.platform_admins is 'Product Admins. Added and removed only by hand in the database (docs/runbook.md); they sign in only at the console.';

create table private.console_logins (
  admin_id uuid primary key references public.platform_admins (user_id) on delete cascade,
  password_hash text check (password_hash ~ '^\$2[aby]\$(1[0-4])\$[./A-Za-z0-9]{53}$'),
  totp_enc text check (char_length(totp_enc) between 20 and 400),
  totp_last_step bigint not null default 0,
  set_up_at timestamptz,
  setup_hash text,
  setup_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table private.console_logins enable row level security;
create trigger set_updated_at before update on private.console_logins for each row execute function private.set_updated_at();

create table private.console_backup_codes (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references public.platform_admins (user_id) on delete cascade,
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index console_backup_codes_admin_idx on private.console_backup_codes (admin_id);
alter table private.console_backup_codes enable row level security;

-- ---------------------------------------------------------------- tries and locks
create table private.console_tries (
  id bigint generated always as identity primary key,
  subject text not null, -- a scrambled email address, never the address
  ip text not null,
  step text not null check (step in ('details', 'app', 'email', 'set_up', 'confirm')),
  counts boolean not null default true,
  judged boolean not null default false,
  created_at timestamptz not null default clock_timestamp()
);
create index console_tries_subject_idx on private.console_tries (subject, created_at);
create index console_tries_ip_idx on private.console_tries (ip, created_at);
alter table private.console_tries enable row level security;

create table private.console_locks (
  key text primary key, -- 'subject:<scrambled email>' or 'ip:<address>'
  until timestamptz not null,
  created_at timestamptz not null default now()
);
alter table private.console_locks enable row level security;

-- ---------------------------------------------------------------- a sign-in on its way, and the sessions
create table private.console_sign_ins (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  admin_id uuid not null references public.platform_admins (user_id) on delete cascade,
  step text not null check (step in ('app', 'email', 'set_up', 'save_codes')),
  totp_enc text,
  code_hash text,
  code_expires_at timestamptz,
  code_tries int not null default 0,
  expires_at timestamptz not null default now() + interval '10 minutes',
  created_at timestamptz not null default now()
);
create index console_sign_ins_admin_idx on private.console_sign_ins (admin_id);
alter table private.console_sign_ins enable row level security;

create table private.console_sessions (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  admin_id uuid not null references public.platform_admins (user_id) on delete cascade,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  confirmed_at timestamptz not null default now(), -- the last fresh second step
  ended_at timestamptz,
  ended_reason text check (ended_reason in ('signed_out', 'idle', 'hours', 'password', 'locked', 'reset', 'removed'))
);
create index console_sessions_admin_idx on private.console_sessions (admin_id) where ended_at is null;
alter table private.console_sessions enable row level security;

-- ---------------------------------------------------------------- the console's own log (§24.8)
create table private.platform_audit (
  id bigint generated always as identity primary key,
  seq bigint not null unique,
  admin_id uuid,
  admin_name text,
  action text not null check (action ~ '^[a-z_]+(\.[a-z_]+)+$'),
  entity_id uuid,
  org_number text,
  detail jsonb not null default '{}'::jsonb,
  ip text,
  device text,
  prev_hash text not null,
  hash text not null,
  created_at timestamptz not null
);
create index platform_audit_entity_idx on private.platform_audit (entity_id, seq desc);
alter table private.platform_audit enable row level security;
create trigger platform_audit_append_only before update or delete on private.platform_audit
  for each row execute function private.forbid_change();
create trigger platform_audit_no_truncate before truncate on private.platform_audit
  for each statement execute function private.forbid_change();
comment on table private.platform_audit is 'What happened in the Product Admin Console. Append-only; each row is sealed to the one before.';

create function private.platform_audit_hash(a private.platform_audit)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(a.prev_hash || '|' || jsonb_build_array(a.seq, a.admin_id, a.admin_name, a.action, a.entity_id,
    a.org_number, a.detail, a.ip, a.device, to_char(a.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'))::text, 'sha256'), 'hex')
$$;

-- A plain day such as 2027-01-31 is no phone number, so both logs may keep it (D-0367).
create or replace function private.audit_scrub(p jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $$
  select case jsonb_typeof(p)
    when 'object' then coalesce((
      select jsonb_object_agg(k, case
          when k in ('full_name', 'person_name', 'contact_name', 'phone', 'mobile', 'email', 'password', 'secret', 'token_hash')
            then to_jsonb('[removed]'::text)
          else private.audit_scrub(v) end)
      from jsonb_each(p) as e(k, v)), '{}'::jsonb)
    when 'array' then coalesce((select jsonb_agg(private.audit_scrub(v)) from jsonb_array_elements(p) as a(v)), '[]'::jsonb)
    when 'string' then case
      when p #>> '{}' ~ '^(19|20)[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' then p
      when p #>> '{}' ~ '^\+?[0-9][0-9 -]{7,16}$' then to_jsonb('[removed]'::text) else p end
    else p end
$$;

create function private.console_log(p_admin uuid, p_action text, p_entity uuid default null, p_detail jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare a private.platform_audit;
begin
  perform pg_advisory_xact_lock(hashtextextended('qd_console_log', 0));
  select l.hash, l.seq into a.prev_hash, a.seq from private.platform_audit l order by l.seq desc limit 1;
  a.prev_hash := coalesce(a.prev_hash, 'genesis');
  a.seq := coalesce(a.seq, 0) + 1;
  a.admin_id := p_admin;
  a.admin_name := (select pa.full_name from public.platform_admins pa where pa.user_id = p_admin);
  a.action := p_action;
  a.entity_id := p_entity;
  a.org_number := (select e.org_number from public.entities e where e.id = p_entity);
  a.detail := private.audit_scrub(coalesce(p_detail, '{}'::jsonb));
  select f.ip, f.device into a.ip, a.device from private.console_from() f;
  a.created_at := clock_timestamp();
  insert into private.platform_audit (seq, admin_id, admin_name, action, entity_id, org_number, detail, ip, device, prev_hash, hash, created_at)
  values (a.seq, a.admin_id, a.admin_name, a.action, a.entity_id, a.org_number, a.detail, a.ip, a.device, a.prev_hash, private.platform_audit_hash(a), a.created_at);
end;
$$;

create function private.platform_audit_breaks()
returns table(seq bigint, reason text)
language sql
stable security definer
set search_path = ''
as $$
  select o.seq, case when o.seq <> coalesce(o.before, 0) + 1 then 'gap' when o.prev_hash <> coalesce(o.hash_before, 'genesis') then 'link' else 'hash' end
  from (select a.*, private.platform_audit_hash(a) as should_be, lag(a.seq) over w as before, lag(a.hash) over w as hash_before
        from private.platform_audit a window w as (order by a.seq)) o
  where o.seq <> coalesce(o.before, 0) + 1 or o.prev_hash <> coalesce(o.hash_before, 'genesis') or o.hash <> o.should_be
  union all
  -- Rows removed from the end since last night.
  select m.seq, 'end' from private.audit_checkpoints m
  where m.chain_key = 'console' and not exists (select 1 from private.platform_audit a where a.seq = m.seq and a.hash = m.hash)
$$;

-- The nightly tamper check reads this log too.
CREATE OR REPLACE FUNCTION private.job_audit_check()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b record; v_found int := 0;
begin
  for b in
    with found as (
      -- Rows removed from the end: the row where the chain ended last night is gone or different.
      select m.chain_key, m.seq, 'end' as reason, m.hash as mark from private.audit_checkpoints m
      where m.chain_key <> 'console' and not exists (select 1 from public.audit_logs a where a.chain_key = m.chain_key and a.seq = m.seq and a.hash = m.hash)
      union all
      -- One reading of the whole trail for all chains together. The mark tells two changes at the
      -- same row apart: what the row says now, and the row that stands before it.
      select k.chain_key, k.seq, k.reason, concat_ws(':', a.hash, a.prev_hash,
          private.audit_row_hash(a.prev_hash, a.chain_key, a.seq, a.entity_id, a.location_id, a.actor_user_id,
            a.actor_kind, a.action, a.resource_type, a.resource_id, a.diff, a.created_at),
          (select max(p.seq) from public.audit_logs p where p.chain_key = k.chain_key and p.seq < k.seq))
      from private.audit_chain_breaks() k join public.audit_logs a on a.chain_key = k.chain_key and a.seq = k.seq
      union all
      -- The console's own log (D-0367).
      select 'console', k.seq, k.reason, coalesce(a.hash, '') || coalesce(private.platform_audit_hash(a), '')
      from private.platform_audit_breaks() k left join private.platform_audit a on a.seq = k.seq),
    keyed as (select f.*, concat_ws(':', f.chain_key, f.seq, f.reason, left(md5(f.mark), 12)) as key from found f),
    -- One alarm for each change, ever. At most 20 new ones of one chain are named in one night.
    fresh as (
      select k.*, row_number() over (partition by k.chain_key order by k.seq) as n from keyed k
      where not exists (select 1 from private.alarms x where x.kind = 'audit_broken' and x.key = k.key))
    select f.*, (select e.org_number from public.entities e where e.id::text = f.chain_key) as organisation from fresh f where f.n <= 20
  loop
    -- Rows cannot be repaired, so this alarm does not close by itself: private.clear_alarm
    -- closes it once the change is explained (docs/runbook.md).
    perform private.raise_alarm('audit_broken', b.key,
      jsonb_build_object('row', b.seq, 'reason', b.reason, 'organisation', b.organisation), interval '100 years');
    v_found := v_found + 1;
  end loop;
  -- The new marks. A removed end is reported by now, so its mark moves too and the next removal shows.
  delete from private.audit_checkpoints m where m.chain_key <> 'console' and not exists (select 1 from public.audit_logs a where a.chain_key = m.chain_key);
  insert into private.audit_checkpoints (chain_key, seq, hash)
  select distinct on (a.chain_key) a.chain_key, a.seq, a.hash from public.audit_logs a order by a.chain_key, a.seq desc
  on conflict (chain_key) do update set seq = excluded.seq, hash = excluded.hash, at = now();
  delete from private.audit_checkpoints m where m.chain_key = 'console' and not exists (select 1 from private.platform_audit);
  insert into private.audit_checkpoints (chain_key, seq, hash)
  select 'console', a.seq, a.hash from private.platform_audit a order by a.seq desc limit 1
  on conflict (chain_key) do update set seq = excluded.seq, hash = excluded.hash, at = now();
  return v_found;
end;
$function$;

-- ---------------------------------------------------------------- emails to every Product Admin
create table private.console_notices (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('lock', 'backup_code_used', 'app_replaced', 'codes_replaced', 'password_changed', 'admin_added', 'admin_reset', 'admin_removed')),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  emailed_at timestamptz
);
create index console_notices_waiting_idx on private.console_notices (id) where emailed_at is null;
alter table private.console_notices enable row level security;

-- Says who it was about, so each of them knows whether it was them.
create function private.console_notice(p_kind text, p_admin uuid, p_detail jsonb default '{}'::jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into private.console_notices (kind, detail)
  select p_kind, coalesce(p_detail, '{}'::jsonb) || jsonb_build_object('ip', f.ip, 'device', f.device,
    'who', (select pa.full_name from public.platform_admins pa where pa.user_id = p_admin)) from private.console_from() f
$$;

-- Every lock is emailed. The first at once; those within the next 30 minutes together in one
-- email, so nobody can use up the day's emails by trying (D-0366).
create function public.console_mails_due(p_secret text)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare v_locks_wait boolean;
begin
  perform private.check_server_secret(p_secret);
  v_locks_wait := exists (select 1 from private.console_notices n where n.kind = 'lock' and n.emailed_at > now() - interval '30 minutes');
  return jsonb_build_object(
    'to', coalesce((select jsonb_agg(pa.email) from public.platform_admins pa where pa.active), '[]'::jsonb),
    'notices', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'at', n.created_at, 'detail', n.detail) order by n.id)
      from (select * from private.console_notices n where n.emailed_at is null and not (n.kind = 'lock' and v_locks_wait) order by n.id limit 50) n), '[]'::jsonb));
end;
$$;

-- One address that refuses mail stops nothing: the others have it, and an alarm tells about the one.
create function public.console_mails_sent(p_secret text, p_ids bigint[], p_refused int default 0)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_server_secret(p_secret);
  update private.console_notices set emailed_at = now() where id = any (p_ids) and emailed_at is null;
  if p_refused > 0 then perform private.raise_alarm('console_mail', 'refused', jsonb_build_object('count', p_refused)); else perform private.clear_alarm('console_mail', 'refused'); end if;
end;
$$;

-- ---------------------------------------------------------------- counting tries (§1.4, §24.4)
create function private.console_subject(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$ select encode(extensions.digest('console:' || lower(btrim(coalesce(p_email, ''))), 'sha256'), 'hex') $$;

-- Counts a try before it is judged, so that many at once are no way round. Null: locked.
create function private.console_try(p_subject text, p_step text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare v_ip text := (select f.ip from private.console_from() f); v_id bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended('qd_console_try', 0));
  delete from private.console_tries where created_at < now() - interval '1 day';
  delete from private.console_locks where until < now();
  delete from private.console_sign_ins where expires_at < now() - interval '1 day';
  if exists (select 1 from private.console_locks l where l.key in ('subject:' || p_subject, 'ip:' || v_ip))
     or (select count(*) from private.console_tries t where t.counts and t.subject = p_subject and t.created_at > now() - interval '10 minutes') >= 5
     or (select count(*) from private.console_tries t where t.counts and t.ip = v_ip and t.created_at > now() - interval '10 minutes') >= 5 then
    -- One line a minute from one address: a flood of tries may not fill the log.
    if not exists (select 1 from private.platform_audit a where a.action = 'sign_in.refused_locked' and a.ip = v_ip and a.created_at > now() - interval '1 minute') then
      perform private.console_log(null, 'sign_in.refused_locked', null, jsonb_build_object('step', p_step));
    end if;
    return null;
  end if;
  insert into private.console_tries (subject, ip, step) values (p_subject, v_ip, p_step) returning id into v_id;
  return v_id;
end;
$$;

create function private.console_try_right(p_try bigint)
returns void
language sql
security definer
set search_path = ''
as $$ update private.console_tries set counts = false, judged = true where id = p_try $$;

-- Writes down a wrong try. The fifth within 10 minutes, for the account or for the address, locks for 30 minutes.
create function private.console_try_wrong(p_try bigint, p_admin uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare t private.console_tries; v_key text; v_n int; v_locked text[] := '{}';
begin
  -- Always in this order: the tries, the sign-ins and sessions, the log. Two at once then wait for each other and never stop each other.
  perform pg_advisory_xact_lock(hashtextextended('qd_console_try', 0));
  if p_admin is not null then
    perform 1 from private.console_sign_ins where admin_id = p_admin for update;
    perform 1 from private.console_sessions where admin_id = p_admin and ended_at is null order by token_hash for update;
  end if;
  update private.console_tries set judged = true where id = p_try and not judged returning * into t;
  if t.id is null then return; end if;
  perform private.console_log(p_admin, case when t.step = 'confirm' then 'confirm.failed' when t.step = 'set_up' then 'set_up.failed' else 'sign_in.failed' end,
    null, jsonb_build_object('step', t.step));
  foreach v_key in array array['subject', 'ip'] loop
    select count(*) into v_n from private.console_tries x
      where x.counts and x.created_at > now() - interval '10 minutes' and case v_key when 'ip' then x.ip = t.ip else x.subject = t.subject end;
    if v_n >= 5 then
      insert into private.console_locks (key, until) values (v_key || ':' || case v_key when 'ip' then t.ip else t.subject end, now() + interval '30 minutes')
        on conflict (key) do nothing;
      if found then v_locked := v_locked || case v_key when 'ip' then 'address' else 'account' end; end if;
    end if;
  end loop;
  if cardinality(v_locked) > 0 then
    if p_admin is not null then
      delete from private.console_sign_ins where admin_id = p_admin;
      if t.step = 'confirm' then
        update private.console_sessions set ended_at = now(), ended_reason = 'locked' where admin_id = p_admin and ended_at is null;
      end if;
    end if;
    perform private.console_log(p_admin, 'sign_in.locked', null, jsonb_build_object('locked', to_jsonb(v_locked), 'minutes', 30));
    perform private.console_notice('lock', p_admin, jsonb_build_object('locked', to_jsonb(v_locked), 'step', t.step));
  end if;
end;
$$;

-- ---------------------------------------------------------------- 1. email, Product ID and password
-- Gives QuDesk's server what it needs to judge all three at once. Null ids: nobody has that address.
create function public.console_details_try(p_secret text, p_email text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_try bigint; v_admin uuid; v_hash text;
begin
  perform private.check_server_secret(p_secret);
  v_try := private.console_try(private.console_subject(p_email), 'details');
  if v_try is null then return jsonb_build_object('locked', true); end if;
  select pa.user_id, l.password_hash into v_admin, v_hash
    from public.platform_admins pa join private.console_logins l on l.admin_id = pa.user_id
    where lower(pa.email) = lower(btrim(p_email)) and pa.active and l.set_up_at is not null;
  return jsonb_build_object('try', v_try, 'admin', v_admin, 'password_hash', v_hash, 'product_id', (select i.product_id from private.product_identity i));
end;
$$;

create function public.console_details_done(p_secret text, p_try bigint, p_admin uuid, p_token_hash text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare o record;
begin
  perform private.check_server_secret(p_secret);
  if p_token_hash is null or p_admin is null then
    -- Which of the three was wrong is not written down either: only that this step failed.
    perform private.console_try_wrong(p_try, p_admin);
    return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('qd_console_try', 0));
  if not exists (select 1 from private.console_tries t where t.id = p_try and not t.judged) then perform private.fail('forbidden'); end if;
  perform private.console_try_right(p_try);
  -- A code emailed a moment ago stays good after starting again: only so many are sent in 5 minutes.
  delete from private.console_sign_ins where admin_id = p_admin returning code_hash, code_expires_at, code_tries into o;
  insert into private.console_sign_ins (token_hash, admin_id, step, code_hash, code_expires_at, code_tries)
    values (p_token_hash, p_admin, 'app', o.code_hash, o.code_expires_at, coalesce(o.code_tries, 0));
end;
$$;

create function private.console_sign_in(p_token_hash text, p_step text)
returns private.console_sign_ins
language sql
security definer
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended('qd_console_try', 0));
  select s from private.console_sign_ins s join public.platform_admins pa on pa.user_id = s.admin_id
  where s.token_hash = p_token_hash and s.step = p_step and s.expires_at > now() and pa.active for update of s
$$;
create function private.console_email_of(p_admin uuid)
returns text
language sql
stable security definer
set search_path = ''
as $$ select pa.email from public.platform_admins pa where pa.user_id = p_admin $$;

-- ---------------------------------------------------------------- 2. the authenticator app, or a backup code
create function public.console_app_try(p_secret text, p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare s private.console_sign_ins; v_try bigint;
begin
  perform private.check_server_secret(p_secret);
  s := private.console_sign_in(p_token_hash, 'app');
  if s.admin_id is null then return jsonb_build_object('gone', true); end if;
  v_try := private.console_try(private.console_subject(private.console_email_of(s.admin_id)), 'app');
  if v_try is null then return jsonb_build_object('locked', true); end if;
  return (select jsonb_build_object('try', v_try, 'totp_enc', l.totp_enc, 'last_step', l.totp_last_step) from private.console_logins l where l.admin_id = s.admin_id);
end;
$$;

-- A code of the app counts once; so does a backup code. True: right.
create function private.console_code_right(p_admin uuid, p_step bigint, p_backup_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_step is not null then
    update private.console_logins set totp_last_step = p_step where admin_id = p_admin and totp_last_step < p_step;
    return found;
  end if;
  if p_backup_hash is null then return false; end if;
  update private.console_backup_codes set used_at = now() where admin_id = p_admin and code_hash = p_backup_hash and used_at is null;
  if not found then return false; end if;
  perform private.console_log(p_admin, 'backup_code.used', null,
    jsonb_build_object('left', (select count(*) from private.console_backup_codes b where b.admin_id = p_admin and b.used_at is null)));
  perform private.console_notice('backup_code_used', p_admin);
  return true;
end;
$$;

-- Right: the address to email the code to; its scrambled form is kept. Wrong: null.
create function public.console_app_done(p_secret text, p_token_hash text, p_try bigint, p_step bigint, p_backup_hash text, p_code_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare s private.console_sign_ins;
begin
  perform private.check_server_secret(p_secret);
  s := private.console_sign_in(p_token_hash, 'app');
  if s.admin_id is null or not exists (select 1 from private.console_tries t where t.id = p_try and not t.judged) then return null; end if;
  if not private.console_code_right(s.admin_id, p_step, p_backup_hash) then
    perform private.console_try_wrong(p_try, s.admin_id);
    return null;
  end if;
  perform private.console_try_right(p_try);
  update private.console_sign_ins set step = 'email', expires_at = now() + interval '15 minutes' where token_hash = p_token_hash;
  return public.console_email_again(p_secret, p_token_hash, p_code_hash);
end;
$$;

-- ---------------------------------------------------------------- 3. the emailed code
create function public.console_email_again(p_secret text, p_token_hash text, p_code_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare s private.console_sign_ins;
begin
  perform private.check_server_secret(p_secret);
  s := private.console_sign_in(p_token_hash, 'email');
  if s.admin_id is null then return jsonb_build_object('gone', true); end if;
  if not private.rate_hit('console_code:' || s.admin_id, 3, interval '5 minutes') then
    return jsonb_build_object('wait', true, 'has_code', s.code_hash is not null and s.code_expires_at > now());
  end if;
  update private.console_sign_ins set code_hash = p_code_hash, code_expires_at = now() + interval '10 minutes', code_tries = 0,
    expires_at = now() + interval '15 minutes' where token_hash = p_token_hash;
  return jsonb_build_object('to', private.console_email_of(s.admin_id));
end;
$$;

create function public.console_email_done(p_secret text, p_token_hash text, p_code_hash text, p_session_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare s private.console_sign_ins; v_try bigint;
begin
  perform private.check_server_secret(p_secret);
  s := private.console_sign_in(p_token_hash, 'email');
  if s.admin_id is null then return jsonb_build_object('gone', true); end if;
  v_try := private.console_try(private.console_subject(private.console_email_of(s.admin_id)), 'email');
  if v_try is null then return jsonb_build_object('locked', true); end if;
  if s.code_hash is null or s.code_expires_at <= now() or s.code_tries >= 3 or s.code_hash is distinct from p_code_hash then
    -- The third wrong try makes the code useless; a new one must be asked for.
    update private.console_sign_ins set code_tries = code_tries + 1, code_hash = case when code_tries >= 2 then null else code_hash end where token_hash = p_token_hash;
    perform private.console_try_wrong(v_try, s.admin_id);
    return jsonb_build_object('ok', false);
  end if;
  perform private.console_try_right(v_try);
  delete from private.console_sign_ins where admin_id = s.admin_id;
  insert into private.console_sessions (token_hash, admin_id) values (p_session_hash, s.admin_id);
  perform private.console_log(s.admin_id, 'sign_in.done');
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------- the session (§24.4: 30 minutes without use, 8 hours at most)
create function public.console_session(p_secret text, p_session_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare s private.console_sessions; v_why text;
begin
  perform private.check_server_secret(p_secret);
  select * into s from private.console_sessions where token_hash = p_session_hash and ended_at is null for update;
  if s.admin_id is null then return null; end if;
  v_why := case when not exists (select 1 from public.platform_admins pa where pa.user_id = s.admin_id and pa.active) then 'removed'
    when s.created_at <= now() - interval '8 hours' then 'hours'
    when s.last_seen_at <= now() - interval '30 minutes' then 'idle' end;
  if v_why is not null then
    update private.console_sessions set ended_at = now(), ended_reason = v_why where token_hash = p_session_hash;
    perform private.console_log(s.admin_id, 'session.ended', null, jsonb_build_object('reason', v_why));
    return null;
  end if;
  update private.console_sessions set last_seen_at = now() where token_hash = p_session_hash;
  return (select jsonb_build_object('admin', pa.user_id, 'full_name', pa.full_name, 'email', pa.email,
      'confirmed', s.confirmed_at > now() - interval '5 minutes',
      'product_id', (select i.product_id from private.product_identity i),
      'backup_codes_left', (select count(*) from private.console_backup_codes b where b.admin_id = pa.user_id and b.used_at is null))
    from public.platform_admins pa where pa.user_id = s.admin_id);
end;
$$;

-- Every console function starts with one of these two.
create function private.console_admin(p_secret text, p_session_hash text)
returns uuid
language plpgsql
stable security definer
set search_path = ''
as $$
declare v uuid;
begin
  perform private.check_server_secret(p_secret);
  select s.admin_id into v from private.console_sessions s join public.platform_admins pa on pa.user_id = s.admin_id and pa.active
    where s.token_hash = p_session_hash and s.ended_at is null
      and s.created_at > now() - interval '8 hours' and s.last_seen_at > now() - interval '30 minutes';
  if v is null then perform private.fail('console_signed_out'); end if;
  return v;
end;
$$;
-- A change also needs a second step given in the last 5 minutes.
create function private.console_writer(p_secret text, p_session_hash text)
returns uuid
language plpgsql
stable security definer
set search_path = ''
as $$
declare v uuid := private.console_admin(p_secret, p_session_hash);
begin
  if not exists (select 1 from private.console_sessions s where s.token_hash = p_session_hash and s.confirmed_at > now() - interval '5 minutes') then
    perform private.fail('console_code_needed');
  end if;
  return v;
end;
$$;

create function public.console_confirm_try(p_secret text, p_session_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_admin uuid := private.console_admin(p_secret, p_session_hash); v_try bigint;
begin
  v_try := private.console_try(private.console_subject(private.console_email_of(v_admin)), 'confirm');
  if v_try is null then return jsonb_build_object('locked', true); end if;
  return (select jsonb_build_object('try', v_try, 'totp_enc', l.totp_enc, 'last_step', l.totp_last_step, 'password_hash', l.password_hash)
    from private.console_logins l where l.admin_id = v_admin);
end;
$$;

create function public.console_confirm_done(p_secret text, p_session_hash text, p_try bigint, p_step bigint, p_backup_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_admin uuid := private.console_admin(p_secret, p_session_hash);
begin
  if not exists (select 1 from private.console_tries t where t.id = p_try and not t.judged) then return false; end if;
  if not private.console_code_right(v_admin, p_step, p_backup_hash) then
    perform private.console_try_wrong(p_try, v_admin);
    return false;
  end if;
  perform private.console_try_right(p_try);
  update private.console_sessions set confirmed_at = now() where token_hash = p_session_hash;
  return true;
end;
$$;

create function public.console_sign_out(p_secret text, p_session_hash text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_admin uuid;
begin
  perform private.check_server_secret(p_secret);
  update private.console_sessions set ended_at = now(), ended_reason = 'signed_out' where token_hash = p_session_hash and ended_at is null returning admin_id into v_admin;
  if v_admin is not null then perform private.console_log(v_admin, 'sign_out.done'); end if;
end;
$$;

-- ---------------------------------------------------------------- a Product Admin's own sign-in
create function private.console_set_backup_codes(p_admin uuid, p_hashes text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if cardinality(p_hashes) is distinct from 10 or (select count(distinct h) from unnest(p_hashes) h) <> 10 then perform private.fail('invalid_setting'); end if;
  delete from private.console_backup_codes where admin_id = p_admin;
  insert into private.console_backup_codes (admin_id, code_hash) select p_admin, h from unnest(p_hashes) h;
end;
$$;

create function public.console_new_backup_codes(p_secret text, p_session_hash text, p_hashes text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_admin uuid := private.console_writer(p_secret, p_session_hash);
begin
  perform private.console_set_backup_codes(v_admin, p_hashes);
  perform private.console_log(v_admin, 'backup_codes.replaced');
  perform private.console_notice('codes_replaced', v_admin);
end;
$$;

create function public.console_replace_app(p_secret text, p_session_hash text, p_totp_enc text, p_step bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_admin uuid := private.console_writer(p_secret, p_session_hash);
begin
  update private.console_logins set totp_enc = p_totp_enc, totp_last_step = p_step where admin_id = v_admin;
  perform private.console_log(v_admin, 'authenticator.replaced');
  perform private.console_notice('app_replaced', v_admin);
end;
$$;

-- The server has checked the current password. Every other session ends.
create function public.console_change_password(p_secret text, p_session_hash text, p_password_hash text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_admin uuid := private.console_writer(p_secret, p_session_hash);
begin
  update private.console_logins set password_hash = p_password_hash where admin_id = v_admin;
  update private.console_sessions set ended_at = now(), ended_reason = 'password' where admin_id = v_admin and ended_at is null and token_hash <> p_session_hash;
  delete from private.console_sign_ins where admin_id = v_admin;
  perform private.console_log(v_admin, 'password.changed');
  perform private.console_notice('password_changed', v_admin);
end;
$$;

create function public.console_admins(p_secret text, p_session_hash text)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare v_admin uuid := private.console_admin(p_secret, p_session_hash);
begin
  return (select jsonb_agg(jsonb_build_object('id', pa.user_id, 'full_name', pa.full_name, 'email', pa.email, 'me', pa.user_id = v_admin,
      'set_up', l.set_up_at is not null) order by pa.created_at)
    from public.platform_admins pa left join private.console_logins l on l.admin_id = pa.user_id where pa.active);
end;
$$;

-- ---------------------------------------------------------------- setting up (D-0364)
-- A code of 20 characters, shown once to whoever made it. It opens the set-up page, never the console.
create function private.console_new_setup_code(p_admin uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare v_set constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; v text;
begin
  select string_agg(substr(v_set, 1 + private.random_below(32), 1), '') into v from generate_series(1, 20);
  insert into private.console_logins (admin_id, setup_hash, setup_expires_at)
    values (p_admin, encode(extensions.digest(v, 'sha256'), 'hex'), now() + interval '24 hours')
    on conflict (admin_id) do update set setup_hash = excluded.setup_hash, setup_expires_at = excluded.setup_expires_at,
      set_up_at = null, password_hash = null, totp_enc = null, totp_last_step = 0;
  delete from private.console_backup_codes where admin_id = p_admin;
  delete from private.console_sign_ins where admin_id = p_admin;
  update private.console_sessions set ended_at = now(), ended_reason = 'reset' where admin_id = p_admin and ended_at is null;
  return regexp_replace(v, '(.{5})(?=.)', '\1-', 'g');
end;
$$;

-- By hand in the database, by the owner only (docs/runbook.md, "Product Admins"). No screen adds one.
-- For somebody who is one already it makes a new start: the way back for who lost every method.
create function private.console_add_admin(p_email text, p_full_name text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare v_email text := lower(btrim(p_email)); v_admin uuid; v_known boolean; v_code text;
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then perform private.fail('invalid_email'); end if;
  if char_length(btrim(coalesce(p_full_name, ''))) not between 1 and 120 then perform private.fail('invalid_name'); end if;
  if exists (select 1 from public.users u where lower(u.email) = v_email) then perform private.fail('email_taken'); end if;
  select pa.user_id, pa.active into v_admin, v_known from public.platform_admins pa where lower(pa.email) = v_email order by pa.active desc, pa.created_at limit 1 for update;
  if v_admin is null then
    insert into public.platform_admins (user_id, full_name, email) values (gen_random_uuid(), btrim(p_full_name), v_email) returning user_id into v_admin;
  else
    update public.platform_admins set full_name = btrim(p_full_name), email = v_email, active = true where user_id = v_admin;
  end if;
  v_code := private.console_new_setup_code(v_admin);
  perform private.console_log(v_admin, case when v_known then 'admin.reset' else 'admin.added' end);
  perform private.console_notice(case when v_known then 'admin_reset' else 'admin_added' end, v_admin);
  return v_code;
end;
$$;
create function private.console_remove_admin(p_email text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare v_admin uuid;
begin
  update public.platform_admins set active = false where lower(email) = lower(btrim(p_email)) and active returning user_id into v_admin;
  if v_admin is null then perform private.fail('not_found'); end if;
  perform private.console_new_setup_code(v_admin);
  update private.console_logins set setup_hash = null where admin_id = v_admin;
  perform private.console_log(v_admin, 'admin.removed');
  perform private.console_notice('admin_removed', v_admin);
  return 'ok';
end;
$$;

create function public.console_reset_admin(p_secret text, p_session_hash text, p_admin uuid, p_reason text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare v_me uuid := private.console_writer(p_secret, p_session_hash); v_code text;
begin
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then perform private.fail('reason_required'); end if;
  if p_admin = v_me then perform private.fail('two_factor_not_own'); end if;
  if not exists (select 1 from public.platform_admins pa where pa.user_id = p_admin and pa.active) then perform private.fail('not_found'); end if;
  v_code := private.console_new_setup_code(p_admin);
  perform private.console_log(v_me, 'admin.reset', null, jsonb_build_object('admin', p_admin, 'reason', btrim(p_reason)));
  perform private.console_notice('admin_reset', p_admin);
  return v_code;
end;
$$;

-- The code opens the set-up page for 30 minutes and stays good until the set-up is finished.
create function public.console_set_up_open(p_secret text, p_email text, p_setup_code text, p_token_hash text, p_totp_enc text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_try bigint; v_admin uuid;
begin
  perform private.check_server_secret(p_secret);
  v_try := private.console_try(private.console_subject(p_email), 'set_up');
  if v_try is null then return jsonb_build_object('locked', true); end if;
  select pa.user_id into v_admin from public.platform_admins pa join private.console_logins l on l.admin_id = pa.user_id
    where lower(pa.email) = lower(btrim(p_email)) and pa.active and l.setup_expires_at > now()
      and l.setup_hash = encode(extensions.digest(upper(regexp_replace(coalesce(p_setup_code, ''), '[^A-Za-z0-9]', '', 'g')), 'sha256'), 'hex');
  if v_admin is null then
    perform private.console_try_wrong(v_try);
    return jsonb_build_object('ok', false);
  end if;
  perform private.console_try_right(v_try);
  delete from private.console_sign_ins where admin_id = v_admin;
  insert into private.console_sign_ins (token_hash, admin_id, step, totp_enc, expires_at) values (p_token_hash, v_admin, 'set_up', p_totp_enc, now() + interval '30 minutes');
  return jsonb_build_object('ok', true);
end;
$$;

create function public.console_set_up_state(p_secret text, p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare s private.console_sign_ins;
begin
  perform private.check_server_secret(p_secret);
  s := private.console_sign_in(p_token_hash, 'set_up');
  if s.admin_id is null then return null; end if;
  return jsonb_build_object('email', private.console_email_of(s.admin_id), 'totp_enc', s.totp_enc);
end;
$$;

-- Keeps the password, the app and the codes. They count from the moment the codes are said to be saved.
create function public.console_set_up_save(p_secret text, p_token_hash text, p_password_hash text, p_step bigint, p_hashes text[])
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare s private.console_sign_ins;
begin
  perform private.check_server_secret(p_secret);
  s := private.console_sign_in(p_token_hash, 'set_up');
  if s.admin_id is null then return null; end if;
  update private.console_logins set password_hash = p_password_hash, totp_enc = s.totp_enc, totp_last_step = p_step where admin_id = s.admin_id;
  perform private.console_set_backup_codes(s.admin_id, p_hashes);
  update private.console_sign_ins set step = 'save_codes', totp_enc = null, expires_at = now() + interval '30 minutes' where token_hash = p_token_hash;
  return (select i.product_id from private.product_identity i);
end;
$$;

create function public.console_set_up_finish(p_secret text, p_token_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare s private.console_sign_ins;
begin
  perform private.check_server_secret(p_secret);
  s := private.console_sign_in(p_token_hash, 'save_codes');
  if s.admin_id is null then return false; end if;
  update private.console_logins set set_up_at = now(), setup_hash = null, setup_expires_at = null where admin_id = s.admin_id;
  delete from private.console_sign_ins where admin_id = s.admin_id;
  perform private.console_log(s.admin_id, 'set_up.done');
  return true;
end;
$$;

-- ---------------------------------------------------------------- "Console activity"
create function public.console_activity(p_secret text, p_session_hash text, p_before bigint default null)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
begin
  perform private.console_admin(p_secret, p_session_hash);
  return coalesce((select jsonb_agg(jsonb_build_object('seq', a.seq, 'at', a.created_at, 'who', a.admin_name, 'action', a.action, 'org_number', a.org_number,
      'organisation', (select e.name from public.entities e where e.id = a.entity_id), 'detail', a.detail, 'ip', a.ip, 'device', a.device) order by a.seq desc)
    from (select * from private.platform_audit x where p_before is null or x.seq < p_before order by x.seq desc limit 101) a), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------- rights: QuDesk's server only
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and (p.proname like 'console\_%' or p.proname like 'platform\_audit\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.nspname = 'public' then execute format('grant execute on function %s to anon', f.sig); end if;
  end loop;
end;
$$;
