-- v6.1 §5.7 closed in the database (D-0211), and a prerequisite of §22 (AI connector).
--
-- Until now the second sign-in step was enforced by the app's server only: the first step's
-- session is kept sealed and set only after the second step (D-0198). But Supabase's public
-- sign-in API hands out a session to anyone who knows a password, and that session could
-- read and write through the Data API without the second step.
--
-- From now on a session is trusted only when the app's server marked it complete at the end
-- of a sign-in (password alone where two-factor does not apply or the computer is remembered;
-- after the second step otherwise). For a user to whom two-factor applies, a session that was
-- not marked complete gets no organisation: every policy and every write refuses it.
-- Users to whom two-factor does not apply keep today's behaviour.

-- ---------------------------------------------------------------- 1. the mark
alter table private.app_sessions add column if not exists sign_in_complete boolean not null default false;
-- Every session already recorded went through the app's sign-in.
update private.app_sessions set sign_in_complete = true where not sign_in_complete;

-- Cheap form of two_factor_state(...)->'applies' for the per-statement check below.
create or replace function private.two_factor_applies(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select ro.two_factor = 'mandatory' or (ro.two_factor = 'optional' and u.two_factor_on)
    from public.users u join public.roles ro on ro.id = u.role_id
    where u.id = p_user), false)
$$;
revoke all on function private.two_factor_applies(uuid) from public, anon, authenticated;

-- True when the caller's token may act. A token without session_id (database jobs, tests)
-- is unaffected. A signed-out session is refused for reads too, not only writes.
create or replace function private.session_allowed()
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_sid uuid := nullif((select auth.jwt()) ->> 'session_id', '')::uuid;
  v_complete boolean;
  v_revoked boolean;
begin
  if v_sid is null then return true; end if;
  select s.sign_in_complete, s.revoked_at is not null into v_complete, v_revoked
    from private.app_sessions s where s.id = v_sid;
  if v_revoked then return false; end if;
  if v_complete then return true; end if;
  return not private.two_factor_applies((select auth.uid()));
end;
$$;
revoke all on function private.session_allowed() from public, anon, authenticated;

-- ---------------------------------------------------------------- 2. the gate
create or replace function private.current_entity_id()
returns uuid language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.session_allowed() then return null; end if;
  return (
    select u.entity_id
    from public.users u
    join public.entities e on e.id = u.entity_id
    where u.id = (select auth.uid())
      and u.status in ('active', 'invited')
      and e.status = 'active'
    limit 1);
end;
$$;

create or replace function private.require_entity()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  v_sid uuid := nullif((select auth.jwt()) ->> 'session_id', '')::uuid;
  v uuid;
begin
  if not private.session_allowed() then perform private.fail('session_ended'); end if;
  v := (select private.current_entity_id());
  if v is null then perform private.fail('not_signed_in'); end if;
  if v_sid is not null and not exists (select 1 from auth.sessions a where a.id = v_sid) then
    perform private.fail('session_ended');
  end if;
  return v;
end;
$$;

-- ---------------------------------------------------------------- 3. marking a sign-in complete
-- Called by the app's server (server secret) at the end of every sign-in, with the new session.
create or replace function public.auth_session_complete(p_secret text, p_session uuid, p_user uuid,
  p_user_agent text default null, p_ip text default null, p_place text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_entity uuid;
begin
  perform private.check_server_secret(p_secret);
  if p_session is null or p_user is null then return false; end if;
  if not exists (select 1 from auth.sessions a where a.id = p_session and a.user_id = p_user) then return false; end if;
  select u.entity_id into v_entity from public.users u join public.entities e on e.id = u.entity_id
    where u.id = p_user and u.status in ('active', 'invited') and e.status = 'active';
  if v_entity is null then return true; end if; -- product admins: no organisation rows to protect here
  insert into private.app_sessions (id, entity_id, user_id, user_agent, ip, place, sign_in_complete)
    values (p_session, v_entity, p_user, left(p_user_agent, 300), left(p_ip, 64), left(p_place, 120), true)
    on conflict (id) do update set sign_in_complete = true, updated_at = now()
      where private.app_sessions.user_id = excluded.user_id and private.app_sessions.revoked_at is null;
  return true;
end;
$$;
revoke all on function public.auth_session_complete(text, uuid, uuid, text, text, text) from public;
grant execute on function public.auth_session_complete(text, uuid, uuid, text, text, text) to anon;

-- The proxy's check no longer adopts an unknown session of a user to whom two-factor applies:
-- only the sign-in itself can vouch for it.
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
  if not s.sign_in_complete and private.two_factor_applies(p_user) then return 'revoked'; end if;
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
