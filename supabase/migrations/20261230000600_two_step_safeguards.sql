-- Two-step sign-in safeguards (standard §5.7, D-0287): days of grace when a role becomes Mandatory,
-- who has set it up, a fresh second step before the rule is weakened, and an own right to reset it.
-- The session row says when its second step was passed. Where two-factor applies and it was not,
-- the database gives that session nothing until it is.

-- ---------------------------------------------------------------- 1. what is remembered
-- The sign-ins open right now passed what was asked of them, so they start as "earlier": the value a
-- new column gives the rows that are there already. Every later one says for itself.
alter table private.app_sessions
  add column second_step_at timestamptz default now(),
  add column second_step_by text default 'earlier' check (second_step_by in ('app', 'email', 'backup', 'remembered', 'earlier'));
alter table private.app_sessions alter column second_step_at drop default, alter column second_step_by drop default;
comment on column private.app_sessions.second_step_by is 'remembered: a computer remembered after an earlier second step. earlier: the website did not say how.';

-- Until when somebody may carry on before two-factor, which their role now requires, applies to them.
create table private.two_factor_grace (
  user_id uuid primary key references public.users (id) on delete cascade,
  until_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table private.two_factor_grace enable row level security;
revoke all on private.two_factor_grace from public, anon, authenticated;
create trigger set_updated_at before update on private.two_factor_grace for each row execute function private.set_updated_at();

-- Who has shown that an emailed code reaches them: that is what "set up" means for this method.
create table private.two_factor_email (
  user_id uuid primary key references public.users (id) on delete cascade,
  confirmed_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table private.two_factor_email enable row level security;
revoke all on private.two_factor_email from public, anon, authenticated;
create trigger set_updated_at before update on private.two_factor_email for each row execute function private.set_updated_at();

-- A new address has to be confirmed again; days of grace belong to the role they were given for.
create or replace function private.two_factor_forget()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.email is distinct from old.email then delete from private.two_factor_email where user_id = new.id; end if;
  if new.role_id is distinct from old.role_id then delete from private.two_factor_grace where user_id = new.id; end if;
  return new;
end;
$$;
revoke all on function private.two_factor_forget() from public, anon, authenticated;
create trigger two_factor_forget after update of email, role_id on public.users for each row execute function private.two_factor_forget();

-- ---------------------------------------------------------------- 2. does it apply, is it set up, is it due
-- The rule alone: the role, then the person's own switch.
create or replace function private.two_factor_demanded(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when ro.tier = 1 then not exists (select 1 from private.no_password_yet n where n.user_id = p_user)
                else ro.two_factor = 'mandatory' or (ro.two_factor = 'optional' and u.two_factor_on) end
    from public.users u join public.roles ro on ro.id = u.role_id
    where u.id = p_user), false)
$$;
revoke all on function private.two_factor_demanded(uuid) from public, anon, authenticated;

create or replace function private.two_factor_methods(p_user uuid)
returns text[] language sql stable security definer set search_path = '' as $$
  -- An address that can receive no mail uses the app, whatever the role says: nobody waits for a code that never comes.
  select case when private.gets_no_mail(u.email) then array['app'] when ro.tier = 1 then array['email', 'app'] else ro.two_factor_methods end
  from public.users u join public.roles ro on ro.id = u.role_id where u.id = p_user
$$;
revoke all on function private.two_factor_methods(uuid) from public, anon, authenticated;

-- With these methods, has the person set one of them up?
create or replace function private.two_factor_set_up(p_user uuid, p_methods text[])
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce('app' = any (p_methods) and exists (select 1 from private.user_totp t where t.user_id = p_user and t.confirmed_at is not null), false)
      or coalesce('email' = any (p_methods) and exists (select 1 from private.two_factor_email e where e.user_id = p_user), false)
$$;
revoke all on function private.two_factor_set_up(uuid, text[]) from public, anon, authenticated;

create or replace function private.two_factor_grace_until(p_user uuid)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select g.until_at from private.two_factor_grace g where g.user_id = p_user and g.until_at > now()
$$;
revoke all on function private.two_factor_grace_until(uuid) from public, anon, authenticated;

-- Is a second step asked for at sign-in? In the days of grace only of those who have set it up.
create or replace function private.two_factor_applies(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.two_factor_demanded(p_user)
     and (private.two_factor_grace_until(p_user) is null or private.two_factor_set_up(p_user, private.two_factor_methods(p_user)))
$$;
revoke all on function private.two_factor_applies(uuid) from public, anon, authenticated;

-- Must this session still pass the second step? An AI connection has no such row: there the person
-- must have set two-factor up.
create or replace function private.second_step_due(p_user uuid, p_session uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_step timestamptz;
begin
  if not private.two_factor_demanded(p_user) or private.two_factor_grace_until(p_user) is not null then return false; end if;
  select s.second_step_at into v_step from private.app_sessions s where s.id = p_session and s.user_id = p_user;
  if found then return v_step is null; end if;
  return not private.is_super_admin_user(p_user) and not private.two_factor_set_up(p_user, private.two_factor_methods(p_user));
end;
$$;
revoke all on function private.second_step_due(uuid, uuid) from public, anon, authenticated;

-- A second step given in this very session within the last five minutes.
create or replace function private.second_step_fresh(p_user uuid, p_session uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.app_sessions s where s.id = p_session and s.user_id = p_user and s.revoked_at is null
    and s.second_step_by in ('app', 'email', 'backup') and s.second_step_at > now() - interval '5 minutes')
$$;
revoke all on function private.second_step_fresh(uuid, uuid) from public, anon, authenticated;

create or replace function private.require_fresh_second_step()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.second_step_fresh((select auth.uid()), nullif((select auth.jwt()) ->> 'session_id', '')::uuid) then
    perform private.fail('second_step_needed');
  end if;
end;
$$;
revoke all on function private.require_fresh_second_step() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.two_factor_state(p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r record; v_admin boolean; v_mode text; v_methods text[]; v_days int; v_set_up boolean;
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
  v_methods := private.two_factor_methods(p_user);
  v_set_up := private.two_factor_set_up(p_user, v_methods);
  v_days := case when v_admin then 30 else r.two_factor_remember_days end;
  return jsonb_build_object(
    'mode', v_mode,
    'applies', private.two_factor_applies(p_user),
    'set_up', v_set_up,
    -- Set while their role gives them days to set it up and they have not.
    'set_up_by', case when private.two_factor_demanded(p_user) and not v_set_up then private.two_factor_grace_until(p_user) end,
    'mail_reaches', not private.gets_no_mail(r.email),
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
$function$;

-- Signed in with an emailed code and no app or backup code so far, on a remembered computer too: the mailbox is used up as a factor, so another
-- emailed code or a first app, set up by whoever reads that mailbox, is no second step (D-0198).
create or replace function private.mailbox_only(p_session uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.app_sessions s where s.id = p_session and s.method = 'code' and coalesce(s.second_step_by, '') not in ('app', 'backup'))
$$;
revoke all on function private.mailbox_only(uuid) from public, anon, authenticated;

-- Nobody makes two-factor weaker for themselves without a fresh second step, whichever way: their own
-- switch or lock, or a move to a role that does not ask for it. A Super Admin only changes by the handover.
create or replace function private.own_two_factor_kept()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_was boolean;
begin
  if new.id is distinct from (select auth.uid()) then return new; end if;
  select ro.two_factor = 'mandatory' or (ro.two_factor = 'optional' and old.two_factor_on) into v_was
    from public.roles ro where ro.id = old.role_id and ro.tier <> 1;
  if v_was and (not private.two_factor_demanded(new.id) or (old.two_factor_locked and not new.two_factor_locked)) then
    perform private.require_fresh_second_step();
  end if;
  return new;
end;
$$;
revoke all on function private.own_two_factor_kept() from public, anon, authenticated;
create trigger own_two_factor_kept after update of role_id, two_factor_on, two_factor_locked on public.users for each row execute function private.own_two_factor_kept();

-- The app's server also asks how the session stands: mailbox_only says that an emailed code is no second step in it.
drop function public.auth_two_factor_state(text, uuid);
create function public.auth_two_factor_state(p_secret text, p_user_id uuid, p_session uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.check_server_secret(p_secret);
  return private.two_factor_state(p_user_id) || jsonb_build_object('mailbox_only', private.mailbox_only(p_session));
end;
$$;
revoke all on function public.auth_two_factor_state(text, uuid, uuid) from public;
grant execute on function public.auth_two_factor_state(text, uuid, uuid) to anon, authenticated;

-- A sign-in that still owes its second step changes no password (D-0257); a password that must be chosen comes first.
CREATE OR REPLACE FUNCTION public.password_change_needs()
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s private.app_sessions;
begin
  if not private.session_allowed() or (select auth.jwt()) ->> 'client_id' is not null then return 'sign_in'; end if;
  select * into s from private.app_sessions where id = ((select auth.jwt()) ->> 'session_id')::uuid;
  if private.must_set_password() then
    return case when s.created_at > now() - interval '1 hour' then 'nothing' else 'sign_in' end;
  end if;
  if private.second_step_due(s.user_id, s.id) then return 'sign_in'; end if;
  return case when s.method = 'code' and s.created_at > now() - interval '15 minutes' then 'nothing' else 'current' end;
end;
$function$;

-- ---------------------------------------------------------------- 3. the door

CREATE OR REPLACE FUNCTION private.current_entity_id()
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not private.session_allowed() then return null; end if;
  return (
    select u.entity_id
    from public.users u
    join public.entities e on e.id = u.entity_id
    where u.id = (select auth.uid())
      and u.status = 'active' and not u.force_password_reset
      and e.status = 'active'
      and not private.second_step_due(u.id, nullif((select auth.jwt()) ->> 'session_id', '')::uuid)
    limit 1);
end;
$function$;


-- Signed in, password chosen, and only the second step is missing.
create or replace function private.must_pass_second_step()
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  return private.session_allowed() and exists (
    select 1 from public.users u join public.entities e on e.id = u.entity_id
    where u.id = (select auth.uid()) and e.status = 'active' and u.status = 'active' and not u.force_password_reset
      and private.second_step_due(u.id, nullif((select auth.jwt()) ->> 'session_id', '')::uuid));
end;
$$;
revoke all on function private.must_pass_second_step() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.app_shell_context(p_location_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    if private.must_pass_second_step() then return jsonb_build_object('kind', 'second_step'); end if;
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
      -- The last day, where the organisation is.
      'two_factor_by', (((private.two_factor_state(u.id) ->> 'set_up_by')::timestamptz - interval '1 second') at time zone e.default_time_zone)::date,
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
$function$;

CREATE OR REPLACE FUNCTION public.auth_session_check(p_secret text, p_session uuid, p_user uuid, p_user_agent text DEFAULT NULL::text, p_ip text DEFAULT NULL::text, p_place text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- Signed in, but nothing opens before the second step. A password to choose comes first.
  -- A suspended organisation has its own page.
  if exists (select 1 from public.users u join public.entities e on e.id = u.entity_id and e.status = 'active'
      where u.id = p_user and u.status = 'active' and not u.force_password_reset)
     and private.second_step_due(p_user, p_session) then
    return 'second_step';
  end if;
  return 'ok';
end;
$function$;


-- ---------------------------------------------------------------- 4. passing the second step
-- A sign-in says how its second step was passed: app, email, backup, remembered (this computer), or
-- none. A website that says nothing ends a sign-in only after every step it asked for.
drop function public.auth_session_complete(text, uuid, uuid, text, text, text, text);

CREATE OR REPLACE FUNCTION public.auth_session_complete(p_secret text, p_session uuid, p_user uuid, p_user_agent text DEFAULT NULL::text, p_ip text DEFAULT NULL::text, p_place text DEFAULT NULL::text, p_method text DEFAULT NULL::text, p_second_step text DEFAULT 'earlier'::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid; v_by text := coalesce(p_second_step, 'none'); v_done boolean;
begin
  perform private.check_server_secret(p_secret);
  if v_by not in ('app', 'email', 'backup', 'remembered', 'earlier', 'none') then perform private.fail('invalid_setting'); end if;
  if p_session is null or p_user is null then return false; end if;
  if v_by = 'earlier' and not private.two_factor_applies(p_user) then v_by := 'none'; end if;
  if not exists (select 1 from auth.sessions a where a.id = p_session and a.user_id = p_user) then return false; end if;
  select u.entity_id into v_entity from public.users u where u.id = p_user and u.status in ('active', 'invited');
  if v_entity is null and not exists (select 1 from public.platform_admins pa where pa.user_id = p_user and pa.active) then return false; end if;
  insert into private.app_sessions (id, entity_id, user_id, user_agent, ip, place, sign_in_complete, method, second_step_at, second_step_by)
    values (p_session, v_entity, p_user, left(p_user_agent, 300), left(p_ip, 64), left(p_place, 120), true, p_method,
      case when v_by <> 'none' then now() end, nullif(v_by, 'none'))
    on conflict (id) do update set sign_in_complete = true, method = excluded.method, updated_at = now(),
      second_step_at = excluded.second_step_at, second_step_by = excluded.second_step_by
      where private.app_sessions.user_id = excluded.user_id and private.app_sessions.revoked_at is null;
  v_done := found;
  if v_done and v_by = 'email' then
    insert into private.two_factor_email (user_id) values (p_user) on conflict (user_id) do nothing;
  end if;
  return v_done;
end;
$function$;

revoke all on function public.auth_session_complete(text, uuid, uuid, text, text, text, text, text) from public;
grant execute on function public.auth_session_complete(text, uuid, uuid, text, text, text, text, text) to anon;

-- The second step inside a session that is open already: when two-factor starts to apply, and before
-- the rule is weakened. Only this server can say so, after it checked the code.
create or replace function public.auth_second_step_done(p_secret text, p_session uuid, p_user uuid, p_by text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_done boolean;
begin
  perform private.check_server_secret(p_secret);
  if p_by is null or p_by not in ('app', 'email', 'backup') then perform private.fail('invalid_setting'); end if;
  if p_by = 'email' and private.mailbox_only(p_session) then perform private.fail('password_first'); end if;
  -- After an emailed code as the first step, the app or backup code stays on record as what proved the second.
  update private.app_sessions set second_step_at = now(), second_step_by = case when p_by = 'email' and method = 'code' then second_step_by else p_by end, updated_at = now()
    where id = p_session and user_id = p_user and revoked_at is null;
  v_done := found;
  if v_done then
    if p_by = 'email' then insert into private.two_factor_email (user_id) values (p_user) on conflict (user_id) do nothing; end if;
    perform private.audit((select entity_id from public.users where id = p_user), 'auth.second_step_passed', 'user', p_user::text,
      jsonb_build_object('method', p_by), null, null, p_user);
  end if;
  return v_done;
end;
$$;
revoke all on function public.auth_second_step_done(text, uuid, uuid, text) from public, authenticated;
grant execute on function public.auth_second_step_done(text, uuid, uuid, text) to anon;

-- Sets up, or replaces, the authenticator app of somebody who is signed in. The server checked one
-- code of the new app. Whoever can already prove who they are does that first, so that an open
-- screen is not enough to put another app in its place.
drop function public.save_my_authenticator(uuid, text, bigint);
create or replace function public.auth_authenticator_save(p_secret text, p_session uuid, p_user uuid, p_secret_enc text, p_step bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_entity uuid; v_email text; v_methods text[];
begin
  perform private.check_server_secret(p_secret);
  select u.entity_id, u.email into v_entity, v_email from public.users u join private.app_sessions s on s.user_id = u.id
    where u.id = p_user and u.status = 'active' and not u.force_password_reset and s.id = p_session and s.revoked_at is null
      and private.sign_in_counts(p_user, s.sign_in_complete, s.created_at);
  if v_entity is null then perform private.fail('session_ended'); end if;
  v_methods := private.two_factor_methods(p_user);
  if not ('app' = any (v_methods)) then perform private.fail('two_factor_method_off'); end if;
  if char_length(coalesce(p_secret_enc, '')) not between 20 and 400 then perform private.fail('invalid_setting'); end if;
  if private.mailbox_only(p_session) then perform private.fail('password_first'); end if;
  if (exists (select 1 from private.user_totp t where t.user_id = p_user and t.confirmed_at is not null)
      or ('email' = any (v_methods) and not private.gets_no_mail(v_email)))
     and not private.second_step_fresh(p_user, p_session) then
    perform private.fail('second_step_needed');
  end if;
  insert into private.user_totp (user_id, secret_enc, confirmed_at, last_step) values (p_user, p_secret_enc, now(), coalesce(p_step, 0))
  on conflict (user_id) do update set secret_enc = excluded.secret_enc, confirmed_at = now(), last_step = excluded.last_step;
  delete from private.trusted_devices where user_id = p_user;
  perform private.audit(v_entity, 'auth.two_factor_app_set_up', 'user', p_user::text, '{}'::jsonb, null, null, p_user);
  update private.app_sessions set second_step_at = now(), second_step_by = 'app', updated_at = now() where id = p_session;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.auth_authenticator_save(text, uuid, uuid, text, bigint) from public, authenticated;
grant execute on function public.auth_authenticator_save(text, uuid, uuid, text, bigint) to anon;

CREATE OR REPLACE FUNCTION public.my_two_factor()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.require_entity();
  -- fresh: a second step was given in this session in the last five minutes.
  return private.two_factor_state((select auth.uid()))
    || jsonb_build_object('fresh', private.second_step_fresh((select auth.uid()), nullif((select auth.jwt()) ->> 'session_id', '')::uuid));
end;
$function$;

CREATE OR REPLACE FUNCTION public.password_save(p_secret text, p_password_hash text, p_current_ok boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := (select auth.uid());
  v_needs text;
  v_code_at timestamptz;
begin
  perform private.check_server_secret(p_secret);
  if v_uid is null then perform private.fail('not_signed_in'); end if;
  v_needs := public.password_change_needs();
  if v_needs = 'sign_in' then perform private.fail('session_ended'); end if;
  -- Signed in with an emailed code, and now the password: that is both steps, given when the code was.
  select s.created_at into v_code_at from private.app_sessions s
    where s.id = ((select auth.jwt()) ->> 'session_id')::uuid and s.method = 'code' and s.second_step_at is null and private.must_set_password();
  if v_needs = 'current' and not coalesce(p_current_ok, false) then perform private.fail('current_password_needed'); end if;
  perform private.apply_password_hash(v_uid, p_password_hash, ((select auth.jwt()) ->> 'session_id')::uuid);
  update public.users set force_password_reset = false, status = case when status = 'invited' then 'active' else status end
    where id = v_uid;
  -- Whoever just chose the password stands where a sign-in with it stands.
  if v_code_at is not null then
    update private.app_sessions set method = 'password', updated_at = now() where id = ((select auth.jwt()) ->> 'session_id')::uuid;
  end if;
  if v_code_at is not null and 'email' = any (private.two_factor_methods(v_uid)) then
    update private.app_sessions set second_step_at = v_code_at, second_step_by = 'email', updated_at = now() where id = ((select auth.jwt()) ->> 'session_id')::uuid;
    insert into private.two_factor_email (user_id) values (v_uid) on conflict (user_id) do nothing;
  end if;
  delete from private.trusted_devices where user_id = v_uid;
  perform private.audit((select entity_id from public.users where id = v_uid), 'auth.password_changed', 'user', v_uid::text);
end;
$function$;

CREATE OR REPLACE FUNCTION public.new_my_backup_codes(p_client_event_id uuid, p_hashes text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := (select auth.uid()); v_entity uuid := private.require_entity(); v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'new_my_backup_codes');
  if v_prior is not null then return v_prior; end if;
  if not coalesce((private.two_factor_state(v_uid) ->> 'backup_codes')::boolean, false) then perform private.fail('forbidden'); end if;
  perform private.require_fresh_second_step();
  if cardinality(p_hashes) <> 10 or exists (select 1 from unnest(p_hashes) h where h !~ '^[0-9a-f]{64}$') then
    perform private.fail('invalid_setting');
  end if;
  delete from private.backup_codes where user_id = v_uid;
  insert into private.backup_codes (user_id, code_hash) select v_uid, h from unnest(p_hashes) h;
  perform private.audit(v_entity, 'auth.backup_codes_created', 'user', v_uid::text, '{}'::jsonb);
  return private.receipt_put(v_entity, p_client_event_id, 'new_my_backup_codes', jsonb_build_object('ok', true));
end;
$function$;


-- ---------------------------------------------------------------- 5. the rule of a role
-- Tells people that two-factor starts to apply to them.
create or replace function private.notify_two_factor_required(p_entity uuid, p_users uuid[], p_until timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare v_zone text := (select default_time_zone from public.entities where id = p_entity);
begin
  perform private.notify(p_entity, p_users, 'users.two_factor_required', jsonb_build_object('text',
    'Your organisation requires two-factor sign-in. ' || case when p_until is null then 'Set it up now.'
      else 'Set it up by ' || to_char((p_until - interval '1 second') at time zone v_zone, 'FMDD Mon YYYY') || '.' end), '/profile');
end;
$$;
revoke all on function private.notify_two_factor_required(uuid, uuid[], timestamptz) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_role_two_factor(p_client_event_id uuid, p_role_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := private.require_permission('roles.manage');
  v_prior jsonb;
  r public.roles;
  v_mode text := p ->> 'mode';
  v_methods text[];
  v_days int;
  v_self boolean := coalesce((p ->> 'self_off')::boolean, false);
  v_grace int;
  v_until timestamptz;
  v_new uuid[];
  v_starts boolean;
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
    v_grace := coalesce((p ->> 'grace_days')::int, 7);
  exception when others then perform private.fail('invalid_setting');
  end;
  if cardinality(v_methods) not between 1 and 2 or not (v_methods <@ array['email', 'app']) or v_days is null or v_days not between 0 and 30
     or v_grace not between 0 and 14 then
    perform private.fail('invalid_setting');
  end if;
  if v_mode = 'mandatory' then v_self := false; end if;
  -- Weaker than it was: whoever saves it proves again that it is them, so that an open screen is not enough.
  if r.two_factor <> 'off' and ((r.two_factor = 'mandatory' and v_mode <> 'mandatory') or v_mode = 'off'
      or (v_mode = 'optional' and v_self and not r.two_factor_self_off)
      or ('app' = any (r.two_factor_methods) and not ('app' = any (v_methods)))
      or ('email' = any (v_methods) and not ('email' = any (r.two_factor_methods)))
      or v_days > r.two_factor_remember_days) then
    perform private.require_fresh_second_step();
  end if;
  -- Nobody shuts themselves out: a rule that would apply to the person saving it needs their own set-up first.
  if exists (select 1 from public.users u where u.id = (select auth.uid()) and u.role_id = p_role_id
      and (v_mode = 'mandatory' or (v_mode = 'optional' and u.two_factor_on)))
     and not private.two_factor_set_up((select auth.uid()), v_methods) then
    perform private.fail('two_factor_set_up_first');
  end if;
  v_starts := v_mode = 'mandatory' and r.two_factor <> 'mandatory';
  if v_starts then
    -- The people to whom it did not apply yet.
    select coalesce(array_agg(u.id), '{}') into v_new from public.users u
      where u.role_id = p_role_id and u.status = 'active' and not private.two_factor_demanded(u.id);
    -- To the end of the last day, where the organisation is.
    if v_grace > 0 then
      select (date_trunc('day', now() at time zone e.default_time_zone) + make_interval(days => v_grace + 1)) at time zone e.default_time_zone
        into v_until from public.entities e where e.id = v_entity;
      insert into private.two_factor_grace (user_id, until_at) select x, v_until from unnest(v_new) x
        on conflict (user_id) do update set until_at = excluded.until_at;
    end if;
  end if;
  if v_mode <> 'mandatory' then
    delete from private.two_factor_grace g using public.users u where u.id = g.user_id and u.role_id = p_role_id;
  end if;
  update public.roles set two_factor = v_mode, two_factor_methods = v_methods, two_factor_remember_days = v_days,
    two_factor_self_off = v_self
  where id = p_role_id;
  perform private.audit(v_entity, 'roles.two_factor_changed', 'role', p_role_id::text,
    jsonb_build_object('mode', v_mode, 'methods', v_methods, 'remember_days', v_days, 'self_off', v_self)
    || case when v_starts then jsonb_build_object('grace_days', v_grace, 'grace_until', v_until) else '{}'::jsonb end
    || jsonb_build_object('before', jsonb_build_object('mode', r.two_factor, 'methods', r.two_factor_methods,
       'remember_days', r.two_factor_remember_days, 'self_off', r.two_factor_self_off)));
  if v_starts then perform private.notify_two_factor_required(v_entity, v_new, v_until); end if;
  return private.receipt_put(v_entity, p_client_event_id, 'set_role_two_factor', jsonb_build_object('ok', true));
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_user_two_factor(p_client_event_id uuid, p_user_id uuid, p_on boolean, p_locked boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid; v_prior jsonb; u public.users; v_was boolean;
begin
  v_entity := private.require_permission('users.manage');
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_user_two_factor');
  if v_prior is not null then return v_prior; end if;
  u := private.require_manageable_user(v_entity, p_user_id);
  if u.two_factor_on = coalesce(p_on, false) and u.two_factor_locked = coalesce(p_locked, false) then
    return private.receipt_put(v_entity, p_client_event_id, 'set_user_two_factor', jsonb_build_object('ok', true));
  end if;
  if p_user_id = (select auth.uid()) and coalesce(p_on, false) and not u.two_factor_on
     and not private.two_factor_set_up(p_user_id, private.two_factor_methods(p_user_id)) then
    perform private.fail('two_factor_set_up_first');
  end if;
  v_was := private.two_factor_demanded(p_user_id);
  update public.users set two_factor_on = coalesce(p_on, false), two_factor_locked = coalesce(p_locked, false) where id = p_user_id;
  if not coalesce(p_on, false) then delete from private.trusted_devices where user_id = p_user_id; end if;
  perform private.audit(v_entity, 'users.two_factor_changed', 'user', p_user_id::text,
    jsonb_build_object('on', coalesce(p_on, false), 'locked', coalesce(p_locked, false), 'before_on', u.two_factor_on, 'before_locked', u.two_factor_locked));
  if not v_was and private.two_factor_demanded(p_user_id) then perform private.notify_two_factor_required(v_entity, array[p_user_id], null); end if;
  return private.receipt_put(v_entity, p_client_event_id, 'set_user_two_factor', jsonb_build_object('ok', true));
exception when sqlstate 'P0001' then
  if private.person_refused(p_user_id, 'set_user_two_factor', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_my_two_factor(p_client_event_id uuid, p_on boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := (select auth.uid()); v_entity uuid := private.require_entity(); v_prior jsonb; s jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_my_two_factor');
  if v_prior is not null then return v_prior; end if;
  s := private.two_factor_state(v_uid);
  if p_on and not (s ->> 'may_turn_on')::boolean then perform private.fail('two_factor_role_decides'); end if;
  if not p_on and not (s ->> 'may_turn_off')::boolean then perform private.fail('two_factor_locked'); end if;
  if p_on and not (s -> 'methods' ? 'email') and not (s ->> 'has_app')::boolean then perform private.fail('two_factor_needs_app'); end if;
  if p_on and not (s ->> 'set_up')::boolean then perform private.fail('two_factor_set_up_first'); end if;
  update public.users set two_factor_on = p_on where id = v_uid;
  delete from private.trusted_devices where user_id = v_uid;
  perform private.audit(v_entity, 'users.two_factor_changed', 'user', v_uid::text, jsonb_build_object('on', p_on, 'by', 'self'));
  return private.receipt_put(v_entity, p_client_event_id, 'set_my_two_factor', jsonb_build_object('ok', true));
end;
$function$;


-- ---------------------------------------------------------------- 6. who has set it up
create or replace function public.role_two_factor_setup(p_role_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_entity uuid := private.require_permission('users.view'); v_missing uuid[]; v_total int;
begin
  perform 1 from public.roles r where r.id = p_role_id and r.entity_id = v_entity and r.deleted_at is null and r.tier <> 1;
  if not found then perform private.fail('not_found'); end if;
  select count(*), coalesce(array_agg(u.id order by u.full_name) filter (where not private.two_factor_set_up(u.id, private.two_factor_methods(u.id))), '{}') into v_total, v_missing
    from public.users u where u.role_id = p_role_id and u.entity_id = v_entity and u.status = 'active'
      and (private.has_all_locations() or u.id = any (private.branch_people()));
  return jsonb_build_object('total', v_total, 'set_up', v_total - cardinality(v_missing), 'missing', to_jsonb(v_missing));
end;
$$;
revoke all on function public.role_two_factor_setup(uuid) from public, anon;
grant execute on function public.role_two_factor_setup(uuid) to authenticated;

-- ---------------------------------------------------------------- 7. the right to reset it
-- Its name, users.reset_2fa, has a digit.
alter table public.permission_catalogue drop constraint permission_catalogue_key_check;
alter table public.permission_catalogue add constraint permission_catalogue_key_check check (key ~ '^[a-z_]+(\.[a-z0-9_]+)+$');

CREATE OR REPLACE FUNCTION private.permission_module(p_key text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when p_key in ('bookings.view', 'bookings.create', 'bookings.edit', 'bookings.cancel', 'bookings.no_mobile') then 'bookings'
    when p_key in ('visits.view', 'visits.create', 'visits.walk_in', 'visits.checkout', 'visits.reprint') then 'arrival'
    when p_key in ('calls.create', 'calls.manage', 'calls.out_of_order', 'transfers.create', 'returning.create', 'direct_tokens.create') then 'calling'
    when p_key in ('touches.create', 'orders.create', 'orders.advance', 'orders.otc_token') then 'stops'
    when p_key in ('contacts.view', 'contacts.phone_full', 'contacts.manage') then 'register'
    when p_key in ('locations.view', 'locations.manage', 'locations.delete', 'settings.location_regional.manage', 'halls.view', 'halls.manage', 'halls.delete', 'counters.view', 'counters.manage', 'counters.delete', 'queues.manage', 'providers.view', 'providers.manage', 'providers.delete', 'shifts.view', 'shifts.manage', 'pipelines.view', 'pipelines.manage', 'pipelines.delete', 'displays.view', 'displays.manage', 'displays.delete', 'booking_links.view', 'booking_links.manage', 'booking_links.delete', 'holidays.view', 'holidays.manage', 'holidays.delete', 'shift_patterns.view', 'shift_patterns.manage', 'shift_patterns.delete', 'messaging.view', 'messaging.manage', 'templates.view', 'templates.manage') then 'setup'
    when p_key in ('users.view', 'users.manage', 'users.delete', 'users.landing_page', 'users.reset_2fa', 'users.no_admin_set_password', 'users.no_skip_forced_change', 'roles.view', 'roles.manage', 'roles.delete') then 'access'
    when p_key in ('organisation.view', 'organisation.manage', 'subscription.view', 'terminology.view', 'terminology.manage', 'general_rules.view', 'general_rules.manage', 'retention.view', 'retention.manage', 'queue_rules.view', 'queue_rules.manage', 'prompt_rules.view', 'prompt_rules.manage', 'checkout_rules.view', 'checkout_rules.manage', 'booking_rules.view', 'booking_rules.manage', 'ai_assistant.view', 'ai_assistant.manage') then 'settings'
    when p_key in ('live.view', 'reports.view', 'reports.own_stats', 'reports.compare_locations') then 'monitoring'
    when p_key like 'reports.%' then 'monitoring'
    when p_key in ('audit.view', 'audit.export', 'privacy.manage') then 'oversight'
  end
$function$;

drop function public.reset_user_two_factor(uuid, uuid);

CREATE OR REPLACE FUNCTION public.reset_user_two_factor(p_client_event_id uuid, p_user_id uuid, p_identity_checked boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid; v_prior jsonb;
begin
  v_entity := private.require_permission('users.reset_2fa');
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'reset_user_two_factor');
  if v_prior is not null then return v_prior; end if;
  perform private.require_manageable_user(v_entity, p_user_id);
  -- One's own would let an open screen take the second step away.
  if p_user_id = (select auth.uid()) then perform private.fail('two_factor_not_own'); end if;
  if not coalesce(p_identity_checked, false) then perform private.fail('identity_not_checked'); end if;
  delete from private.user_totp where user_id = p_user_id;
  delete from private.backup_codes where user_id = p_user_id;
  delete from private.two_factor_email where user_id = p_user_id;
  delete from private.two_factor_grace where user_id = p_user_id;
  delete from private.trusted_devices where user_id = p_user_id;
  perform private.end_sessions(array(select s.id from private.app_sessions s where s.user_id = p_user_id and s.revoked_at is null), 'admin', (select auth.uid()));
  perform private.ai_end_where(v_entity, p_user_id, null, 'two_factor_reset', (select auth.uid()));
  perform private.audit(v_entity, 'users.two_factor_reset', 'user', p_user_id::text, jsonb_build_object('identity_checked', true));
  perform private.notify(v_entity, array[p_user_id], 'users.two_factor_reset',
    jsonb_build_object('text', 'Your two-factor sign-in was reset by an administrator. You set it up again when you sign in.'), '/profile');
  return private.receipt_put(v_entity, p_client_event_id, 'reset_user_two_factor', jsonb_build_object('ok', true));
exception when sqlstate 'P0001' then
  if private.person_refused(p_user_id, 'reset_user_two_factor', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$function$;

revoke all on function public.reset_user_two_factor(uuid, uuid, boolean) from public, anon;
grant execute on function public.reset_user_two_factor(uuid, uuid, boolean) to authenticated;
