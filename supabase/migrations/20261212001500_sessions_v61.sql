-- v6.1 §5.5 Sessions (D-0201, D-0202).
--
-- Every signed-in device is one row, keyed by the Supabase session id that sits in the
-- access token's `session_id` claim. The proxy (lib/auth/session-proxy.ts) records it on the
-- first request after sign-in and checks it on every full page load and every write; in-app
-- page reads may reuse its answer for up to 60 seconds (§13.3 A19). Every database write
-- refuses an access token whose session was signed out (private.require_entity below).
--
-- Organisation auto sign-out (General Rules): after N hours without activity (1 to 720,
-- default 8, the old fixed limit) and/or at a fixed time every day in the user's location
-- time zone. Whichever comes first applies.

create table private.app_sessions (
  id uuid primary key,
  entity_id uuid not null references public.entities (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  user_agent text,
  ip text,
  place text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_reason text check (revoked_reason in ('signed_out', 'admin', 'own', 'idle', 'daily', 'password', 'user_off')),
  revoked_by uuid
);
alter table private.app_sessions enable row level security;
create index app_sessions_live_idx on private.app_sessions (entity_id, user_id) where revoked_at is null;
create index app_sessions_user_idx on private.app_sessions (user_id);

-- ---------------------------------------------------------------------------------------
-- Settings (generic registry rows; the catalogue seed adds the definitions).

-- Time of the most recent daily sign-out at or before now, in the user's location zone.
create or replace function private.last_daily_sign_out(p_entity uuid, p_user uuid)
returns timestamptz language plpgsql stable security definer set search_path = '' as $$
declare
  v_at text := private.setting_value(p_entity, 'security.auto_sign_out_at') #>> '{}';
  v_zone text;
  v_local timestamp;
  v_t timestamptz;
begin
  if v_at is null or v_at = 'off' or v_at !~ '^\d{2}:\d{2}$' then return null; end if;
  select l.time_zone into v_zone from public.user_locations ul join public.locations l on l.id = ul.location_id
    where ul.user_id = p_user and l.time_zone is not null order by ul.created_at limit 1;
  if v_zone is null then
    select l.time_zone into v_zone from public.locations l
      where l.entity_id = p_entity and l.time_zone is not null order by l.created_at limit 1;
  end if;
  v_zone := coalesce(v_zone, 'Asia/Kolkata');
  v_local := date_trunc('day', now() at time zone v_zone) + v_at::time;
  v_t := v_local at time zone v_zone;
  if v_t > now() then v_t := v_t - interval '1 day'; end if;
  return v_t;
end;
$$;

-- Ends sessions: marks them, deletes the Supabase session (no more refresh) and audits every
-- forced sign-out. A Super Admin sign-out also ends that user's remembered computers (§5.7).
create or replace function private.end_sessions(p_ids uuid[], p_reason text, p_actor uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  r record;
  n integer := 0;
begin
  for r in
    update private.app_sessions s set revoked_at = now(), revoked_reason = p_reason, revoked_by = p_actor, updated_at = now()
      where s.id = any(p_ids) and s.revoked_at is null
      returning s.id, s.entity_id, s.user_id
  loop
    delete from auth.sessions a where a.id = r.id;
    n := n + 1;
    if p_reason <> 'signed_out' then
      perform private.audit(r.entity_id, 'auth.session_signed_out', 'user', r.user_id::text,
        jsonb_build_object('session', r.id, 'reason', p_reason), null,
        case when p_actor is null then 'system' else null end, p_actor);
    end if;
    if p_reason = 'admin' then
      delete from private.trusted_devices t where t.user_id = r.user_id;
    end if;
  end loop;
  return n;
end;
$$;

-- ---------------------------------------------------------------------------------------
-- The proxy's check (server secret). Records an unknown session (first request after
-- sign-in, or a session that existed before this migration), then applies revocation and
-- the organisation's auto sign-out. Answers ok, revoked, idle or daily.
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
    insert into private.app_sessions (id, entity_id, user_id, user_agent, ip, place)
      values (p_session, v_entity, p_user, left(p_user_agent, 300), left(p_ip, 64), left(p_place, 120))
      on conflict (id) do nothing;
    return 'ok';
  end if;
  if s.user_id <> p_user or s.revoked_at is not null then return 'revoked'; end if;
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
revoke all on function public.auth_session_check(text, uuid, uuid, text, text, text) from public;
grant execute on function public.auth_session_check(text, uuid, uuid, text, text, text) to anon;

-- ---------------------------------------------------------------------------------------
-- Writes refuse a signed-out session. A token without session_id (database jobs, tests)
-- is unaffected.
create or replace function private.require_entity()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  v uuid := (select private.current_entity_id());
  v_sid uuid := nullif((select auth.jwt()) ->> 'session_id', '')::uuid;
begin
  if v is null then perform private.fail('not_signed_in'); end if;
  if v_sid is not null and (
       not exists (select 1 from auth.sessions a where a.id = v_sid)
       or exists (select 1 from private.app_sessions s where s.id = v_sid and s.revoked_at is not null)) then
    perform private.fail('session_ended');
  end if;
  return v;
end;
$$;

-- Sign-out from the menu marks this device signed out (not a forced sign-out: no audit row
-- beyond the existing auth.signed_out one).
create or replace function public.auth_signed_out()
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_entity uuid := (select private.current_entity_id());
  v_sid uuid := nullif((select auth.jwt()) ->> 'session_id', '')::uuid;
begin
  if (select auth.uid()) is null then return; end if;
  perform private.audit(v_entity, 'auth.signed_out', 'user', (select auth.uid())::text);
  if v_sid is not null then
    update private.app_sessions set revoked_at = now(), revoked_reason = 'signed_out', revoked_by = (select auth.uid()), updated_at = now()
      where id = v_sid and user_id = (select auth.uid()) and revoked_at is null;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------------------
-- Lists. A session is live while it is not signed out and Supabase still holds it.
create or replace function private.session_rows(p_entity uuid, p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'user_id', s.user_id, 'user_name', u.full_name, 'username', u.username,
      'user_agent', s.user_agent, 'ip', s.ip, 'place', s.place,
      'signed_in_at', s.created_at, 'last_active_at', s.last_seen_at,
      'current', s.id = nullif((select auth.jwt()) ->> 'session_id', '')::uuid)
    order by u.full_name, s.last_seen_at desc), '[]'::jsonb)
  from private.app_sessions s
  join public.users u on u.id = s.user_id
  where s.entity_id = p_entity and s.revoked_at is null
    and (p_user is null or s.user_id = p_user)
    and exists (select 1 from auth.sessions a where a.id = s.id)
$$;

create or replace function public.my_sessions()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_entity uuid := private.require_entity();
begin
  return private.session_rows(v_entity, (select auth.uid()));
end;
$$;

-- Super Admin only: one user's sessions, or everyone's when p_user is null.
create or replace function public.list_sessions(p_user uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_entity uuid := private.require_entity();
begin
  if not (select private.is_super_admin()) then perform private.fail('forbidden'); end if;
  return private.session_rows(v_entity, p_user);
end;
$$;

-- Super Admin: sign out ticked sessions, or every device of p_user.
create or replace function public.sign_out_sessions(p_client_event_id uuid, p_ids uuid[] default null, p_user uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_entity uuid := private.require_entity();
  v_ids uuid[];
  v_prior jsonb;
  v_out jsonb;
begin
  if not (select private.is_super_admin()) then perform private.fail('forbidden'); end if;
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'sign_out_sessions');
  if v_prior is not null then return v_prior; end if;
  if p_ids is null and p_user is null then perform private.fail('no_sessions_ticked'); end if;
  select array_agg(s.id) into v_ids from private.app_sessions s
    where s.entity_id = v_entity and s.revoked_at is null
      and (p_ids is null or s.id = any(p_ids))
      and (p_user is null or s.user_id = p_user);
  v_out := jsonb_build_object('signed_out', private.end_sessions(coalesce(v_ids, '{}'), 'admin', (select auth.uid())));
  return private.receipt_put(v_entity, p_client_event_id, 'sign_out_sessions', v_out);
end;
$$;

-- Own: sign out chosen own sessions, or all other devices when p_ids is null.
create or replace function public.sign_out_my_sessions(p_client_event_id uuid, p_ids uuid[] default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_entity uuid := private.require_entity();
  v_me uuid := (select auth.uid());
  v_sid uuid := nullif((select auth.jwt()) ->> 'session_id', '')::uuid;
  v_ids uuid[];
  v_prior jsonb;
  v_out jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'sign_out_my_sessions');
  if v_prior is not null then return v_prior; end if;
  select array_agg(s.id) into v_ids from private.app_sessions s
    where s.entity_id = v_entity and s.user_id = v_me and s.revoked_at is null
      and s.id is distinct from v_sid
      and (p_ids is null or s.id = any(p_ids));
  v_out := jsonb_build_object('signed_out', private.end_sessions(coalesce(v_ids, '{}'), 'own', v_me));
  return private.receipt_put(v_entity, p_client_event_id, 'sign_out_my_sessions', v_out);
end;
$$;

revoke all on function public.my_sessions(), public.list_sessions(uuid),
  public.sign_out_sessions(uuid, uuid[], uuid), public.sign_out_my_sessions(uuid, uuid[]) from public, anon;
grant execute on function public.my_sessions(), public.list_sessions(uuid),
  public.sign_out_sessions(uuid, uuid[], uuid), public.sign_out_my_sessions(uuid, uuid[]) to authenticated;

-- A user switched off or deleted is signed out everywhere.
create or replace function private.app_sessions_user_off()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status not in ('active', 'invited') and old.status in ('active', 'invited') then
    perform private.end_sessions(
      (select coalesce(array_agg(s.id), '{}') from private.app_sessions s where s.user_id = new.id and s.revoked_at is null),
      'user_off', (select auth.uid()));
  end if;
  return new;
end;
$$;
create trigger users_sessions_off after update of status on public.users
  for each row execute function private.app_sessions_user_off();

-- Old session rows are removed after 90 days (the audit rows stay).
create or replace function private.job_sweep_app_sessions()
returns void language sql security definer set search_path = '' as $$
  delete from private.app_sessions where coalesce(revoked_at, last_seen_at) < now() - interval '90 days'
$$;
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('qudesk-app-sessions-sweep', '17 21 * * *', 'select private.job_sweep_app_sessions()');
  end if;
end $$;
