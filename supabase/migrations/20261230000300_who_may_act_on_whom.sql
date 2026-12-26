-- D-0284: who may act on whom.
-- 1. Nobody acts on a person who holds a right they lack: password, status, edit, name, rooms and
--    counters, modules, two-factor, invite link. Every refusal stays in the audit trail.
-- 2. An organisation always keeps one active Super Admin, also when two people act in the same second.
-- 3. A Super Admin's email is not changed here; the handover is the way. Anybody else's new email is
--    the one they sign in with from then on, and Supabase Auth changes none by itself.

-- ---------------------------------------------------------------- 1. more rights than the caller
-- Limits (v6.1 §6.1) take ability away, so holding one is not holding more.
create function private.has_more_rights(p_user uuid)
returns boolean
language plpgsql
stable security definer
set search_path = ''
as $$
declare v_me uuid := (select auth.uid()); r public.roles; v_theirs text[]; v_mine text[];
begin
  if p_user = v_me or private.is_super_admin() then return false; end if;
  select x.* into r from public.users u join public.roles x on x.id = u.role_id where u.id = p_user;
  if r.tier = 1 or (r.location_scope = 'all' and not private.has_all_locations()) then return true; end if;
  select array_agg(k) into v_theirs from unnest(private.role_permission_keys(r.id)) k
    where k not in ('users.no_admin_set_password', 'users.no_skip_forced_change');
  select private.role_permission_keys(u.role_id) into v_mine from public.users u where u.id = v_me;
  if 'reports.all' = any (v_mine) then -- stands for every single report (D-0151)
    v_mine := v_mine || array(select c.key from public.permission_catalogue c where c.key like 'reports.%.%');
  end if;
  if not (coalesce(v_theirs, '{}') <@ coalesce(v_mine, '{}')) then return true; end if;
  -- A module that is off for the caller at a branch, and on for the other person there.
  return exists (select 1 from public.user_location_module_exclusions x
    where x.user_id = v_me and not private.module_excluded(p_user, x.location_id, x.module_key)
      and (r.location_scope = 'all' or exists (select 1 from public.user_locations ul where ul.user_id = p_user and ul.location_id = x.location_id))
      and exists (select 1 from unnest(v_theirs) k where private.permission_module(k) = x.module_key));
end;
$$;
revoke all on function private.has_more_rights(uuid) from public, anon, authenticated;

-- For the screens: which of these people can only be looked at. The same rule as above decides.
create function public.people_above(p_ids uuid[])
returns uuid[]
language plpgsql
stable security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity();
begin
  if not (private.has_permission('users.view') or private.has_permission('counters.manage') or private.has_permission('halls.manage')) then
    perform private.fail('forbidden');
  end if;
  return coalesce((select array_agg(u.id) from public.users u where u.entity_id = v_entity and u.id = any (p_ids[1:1000]) and private.has_more_rights(u.id)), '{}');
end;
$$;
revoke all on function public.people_above(uuid[]) from public, anon;
grant execute on function public.people_above(uuid[]) to authenticated;

-- Who is given a branch, or a new role, starts with the modules off that are off for whoever gives it.
create function private.inherit_module_exclusions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_me uuid := (select auth.uid()); v_user uuid := (to_jsonb(new) ->> case when tg_table_name = 'users' then 'id' else 'user_id' end)::uuid;
begin
  if v_me is not null and v_me <> v_user and not private.is_super_admin() then
    insert into public.user_location_module_exclusions (entity_id, user_id, location_id, module_key)
      select x.entity_id, v_user, x.location_id, x.module_key from public.user_location_module_exclusions x
      where x.user_id = v_me and x.entity_id = new.entity_id
        and (exists (select 1 from public.user_locations ul where ul.user_id = v_user and ul.location_id = x.location_id)
          or exists (select 1 from public.users u join public.roles r on r.id = u.role_id where u.id = v_user and r.location_scope = 'all'))
      on conflict do nothing;
  end if;
  return null;
end;
$$;
revoke all on function private.inherit_module_exclusions() from public, anon, authenticated;
create trigger inherit_module_exclusions after insert on public.user_locations for each row execute function private.inherit_module_exclusions();
create trigger inherit_module_exclusions after insert on public.users for each row execute function private.inherit_module_exclusions();
create trigger inherit_module_exclusions_role after update of role_id on public.users for each row when (old.role_id is distinct from new.role_id)
  execute function private.inherit_module_exclusions();

create or replace function private.require_manageable_user(p_entity uuid, p_user uuid)
returns public.users
language plpgsql
stable security definer
set search_path = ''
as $$
declare u public.users;
begin
  select * into u from public.users where id = p_user and entity_id = p_entity;
  if u.id is null then perform private.fail('not_found'); end if;
  if private.has_more_rights(p_user) then perform private.fail('person_has_more_rights'); end if;
  if not private.is_super_admin() and exists (select 1 from public.user_locations ul
      where ul.user_id = p_user and not (ul.location_id = any (private.my_location_ids()))) then
    perform private.fail('location_forbidden');
  end if;
  return u;
end;
$$;

-- People put on or taken off a counter, a waiting area or a provider from its own page. Those who
-- stay are not touched, and nobody is protected by an old row: one who is deactivated or no longer
-- at that branch may be taken off by anyone who may save the page.
create function private.require_assignable(p_before uuid[], p_after uuid[], p_location uuid default null)
returns void
language plpgsql
stable security definer
set search_path = ''
as $$
declare v_user uuid;
begin
  for v_user in
    (select b.id from unnest(coalesce(p_before, '{}')) b (id) join public.users u on u.id = b.id
      where not (b.id = any (coalesce(p_after, '{}'))) and u.status <> 'deactivated'
        and (p_location is null or exists (select 1 from public.user_locations ul where ul.user_id = b.id and ul.location_id = p_location)))
    union (select unnest(coalesce(p_after, '{}')) except select unnest(coalesce(p_before, '{}')))
  loop
    if private.has_more_rights(v_user) then perform private.fail('person_has_more_rights', v_user::text); end if;
  end loop;
end;
$$;
revoke all on function private.require_assignable(uuid[], uuid[], uuid) from public, anon, authenticated;

-- Keeps a refusal in the audit trail. A failed call would take the audit row away with it, so the
-- functions below undo their own work and answer the refusal instead: with status 403 and the same
-- message a failed call has, so whoever calls gets an error as before. False for anything that is
-- not such a refusal, and for a counter or waiting area refused for its own sake (no person).
create function private.person_refused(p_user uuid, p_action text, p_message text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.current_entity_id(); v_code text := substring(p_message from '^QD:([a-z_]+)$');
begin
  if v_entity is null or v_code is null
     or v_code not in ('person_has_more_rights', 'forbidden', 'location_forbidden', 'cannot_grant_more_than_own', 'super_admin_handover_required') then
    return false;
  end if;
  if p_user is null and v_code <> 'person_has_more_rights' then return false; end if;
  if p_user is not null and not exists (select 1 from public.users where id = p_user and entity_id = v_entity) then return false; end if;
  perform private.audit(v_entity, 'users.refused', 'user', p_user::text, jsonb_build_object('action', p_action, 'code', v_code));
  perform set_config('response.status', '403', true);
  return true;
end;
$$;
revoke all on function private.person_refused(uuid, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- 2. the last active Super Admin
-- Whatever changes a role or a status holds the organisation's row before it reads anything about
-- the person, so two of them wait for each other and the second sees what the first did.
create function private.hold_super_admins(p_entity uuid)
returns void
language sql
security definer
set search_path = ''
as $$ select 1 from public.entities where id = p_entity for no key update $$;
revoke all on function private.hold_super_admins(uuid) from public, anon, authenticated;

create function private.require_other_super_admin(p_entity uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.hold_super_admins(p_entity);
  if not exists (select 1 from public.users u join public.roles r on r.id = u.role_id
      where u.entity_id = p_entity and r.tier = 1 and u.status = 'active' and u.id <> p_user) then
    perform private.fail('last_super_admin');
  end if;
end;
$$;
revoke all on function private.require_other_super_admin(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- 3. sign-in emails
create function private.apply_email(p_user uuid, p_email text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from auth.users where id = p_user) then
    update auth.users set email = p_email, email_change = '' where id = p_user;
    update auth.identities set identity_data = identity_data || jsonb_build_object('email', p_email) where user_id = p_user and provider = 'email';
  end if;
  update private.auth_provisioning set email = p_email, updated_at = now() where user_id = p_user;
end;
$$;
revoke all on function private.apply_email(uuid, text) from public, anon, authenticated;

create function private.guard_auth_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Only what comes through Supabase Auth itself; the database's own functions check for themselves.
  if session_user <> 'supabase_auth_admin' then return new; end if;
  if coalesce(new.email_change, '') = '' and (
      exists (select 1 from public.users u where u.id = new.id and lower(u.email) = lower(new.email))
      or exists (select 1 from public.platform_admins pa where pa.user_id = new.id and lower(pa.email) = lower(new.email))) then
    return new;
  end if;
  perform private.fail('forbidden');
  return null;
end;
$$;
revoke all on function private.guard_auth_email() from public, anon, authenticated;
create trigger guard_auth_email before update on auth.users for each row
  when (old.email is distinct from new.email or (new.email_change is distinct from old.email_change and coalesce(new.email_change, '') <> ''))
  execute function private.guard_auth_email();

-- ---------------------------------------------------------------- 4. the functions that act on a person
-- The same as before with the rules above; the exception part keeps the refusal.

create or replace function public.set_user_password(p_client_event_id uuid, p_user_id uuid, p_password_hash text, p_force_reset boolean DEFAULT true, p_secret text DEFAULT NULL::text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid; v_prior jsonb; u public.users; v_force boolean := coalesce(p_force_reset, true);
begin
  v_entity := private.require_permission('users.manage');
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
exception when sqlstate 'P0001' then
  if private.person_refused(p_user_id, 'set_user_password', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$$;

create or replace function public.force_password_reset(p_client_event_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid; v_prior jsonb;
begin
  v_entity := private.require_permission('users.manage');
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'force_password_reset');
  if v_prior is not null then return v_prior; end if;
  perform private.require_manageable_user(v_entity, p_user_id);
  update public.users set force_password_reset = true where id = p_user_id;
  perform private.end_sessions(array(select s.id from private.app_sessions s where s.user_id = p_user_id and s.revoked_at is null), 'password', (select auth.uid()));
  perform private.audit(v_entity, 'users.password_reset_forced', 'user', p_user_id::text);
  return private.receipt_put(v_entity, p_client_event_id, 'force_password_reset', jsonb_build_object('ok', true));
exception when sqlstate 'P0001' then
  if private.person_refused(p_user_id, 'force_password_reset', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$$;

create or replace function public.rename_user(p_client_event_id uuid, p_user_id uuid, p_username text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid;
  v_prior jsonb;
  u public.users;
  v text := lower(btrim(coalesce(p_username, '')));
begin
  v_entity := private.require_permission('users.manage');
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
exception when sqlstate 'P0001' then
  if private.person_refused(p_user_id, 'rename_user', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$$;

create or replace function public.set_user_assignments(p_client_event_id uuid, p_user_id uuid, p_location_id uuid, p_counter_ids uuid[], p_hall_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid; v_prior jsonb;
begin
  v_entity := private.require_permission('users.manage');
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_user_assignments');
  if v_prior is not null then return v_prior; end if;
  perform private.require_manageable_user(v_entity, p_user_id);
  perform private.require_location(p_location_id);
  if not exists (select 1 from public.user_locations where user_id = p_user_id and location_id = p_location_id) then
    perform private.fail('user_not_at_location');
  end if;
  perform private.require_counters_at(p_location_id, p_counter_ids);
  if exists (select 1 from unnest(coalesce(p_hall_ids, '{}')) h
      where not exists (select 1 from public.halls where id = h and location_id = p_location_id and deleted_at is null)) then
    perform private.fail('invalid_hall');
  end if;
  delete from public.user_counters uc using public.counters c
    where uc.counter_id = c.id and c.location_id = p_location_id and uc.user_id = p_user_id and not (uc.counter_id = any (coalesce(p_counter_ids, '{}')));
  insert into public.user_counters (entity_id, user_id, counter_id) select v_entity, p_user_id, c from unnest(coalesce(p_counter_ids, '{}')) c on conflict do nothing;
  delete from public.user_halls uh using public.halls h
    where uh.hall_id = h.id and h.location_id = p_location_id and uh.user_id = p_user_id and not (uh.hall_id = any (coalesce(p_hall_ids, '{}')));
  insert into public.user_halls (entity_id, user_id, hall_id) select v_entity, p_user_id, h from unnest(coalesce(p_hall_ids, '{}')) h on conflict do nothing;
  perform private.audit(v_entity, 'users.assignments_set', 'user', p_user_id::text,
    jsonb_build_object('counter_ids', to_jsonb(coalesce(p_counter_ids, '{}')), 'hall_ids', to_jsonb(coalesce(p_hall_ids, '{}'))), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'set_user_assignments', jsonb_build_object('ok', true));
exception when sqlstate 'P0001' then
  if private.person_refused(p_user_id, 'set_user_assignments', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$$;

create or replace function public.set_user_location_modules(p_client_event_id uuid, p_user_id uuid, p_location_id uuid, p_excluded text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid; v_prior jsonb; v_off text[] := coalesce(p_excluded, '{}');
begin
  v_entity := private.require_permission('users.manage');
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_user_location_modules');
  if v_prior is not null then return v_prior; end if;
  perform private.require_manageable_user(v_entity, p_user_id);
  if not exists (select 1 from public.locations where id = p_location_id and entity_id = v_entity and deleted_at is null)
     or not (p_location_id = any (private.my_location_ids())) then
    perform private.fail('location_forbidden');
  end if;
  if exists (select 1 from unnest(v_off) m where not (m = any (private.module_keys()))) then perform private.fail('invalid_setting'); end if;
  -- What is off for the caller here stays off: nobody switches on more than they have.
  if not private.is_super_admin() then
    v_off := array(select unnest(v_off) union select x.module_key from public.user_location_module_exclusions x where x.user_id = (select auth.uid()) and x.location_id = p_location_id);
  end if;
  delete from public.user_location_module_exclusions where user_id = p_user_id and location_id = p_location_id and not (module_key = any (v_off));
  insert into public.user_location_module_exclusions (entity_id, user_id, location_id, module_key)
  select v_entity, p_user_id, p_location_id, m from unnest(v_off) m on conflict do nothing;
  perform private.audit(v_entity, 'users.modules_set', 'user', p_user_id::text,
    jsonb_build_object('location_id', p_location_id, 'excluded', to_jsonb(v_off)), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'set_user_location_modules', jsonb_build_object('ok', true));
exception when sqlstate 'P0001' then
  if private.person_refused(p_user_id, 'set_user_location_modules', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$$;

create or replace function public.set_user_two_factor(p_client_event_id uuid, p_user_id uuid, p_on boolean, p_locked boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid; v_prior jsonb; u public.users;
begin
  v_entity := private.require_permission('users.manage');
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_user_two_factor');
  if v_prior is not null then return v_prior; end if;
  u := private.require_manageable_user(v_entity, p_user_id);
  if u.two_factor_on = coalesce(p_on, false) and u.two_factor_locked = coalesce(p_locked, false) then
    return private.receipt_put(v_entity, p_client_event_id, 'set_user_two_factor', jsonb_build_object('ok', true));
  end if;
  update public.users set two_factor_on = coalesce(p_on, false), two_factor_locked = coalesce(p_locked, false) where id = p_user_id;
  if not coalesce(p_on, false) then delete from private.trusted_devices where user_id = p_user_id; end if;
  perform private.audit(v_entity, 'users.two_factor_changed', 'user', p_user_id::text,
    jsonb_build_object('on', coalesce(p_on, false), 'locked', coalesce(p_locked, false), 'before_on', u.two_factor_on, 'before_locked', u.two_factor_locked));
  return private.receipt_put(v_entity, p_client_event_id, 'set_user_two_factor', jsonb_build_object('ok', true));
exception when sqlstate 'P0001' then
  if private.person_refused(p_user_id, 'set_user_two_factor', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$$;

create or replace function public.save_provider(p_client_event_id uuid, p_provider_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid;
  v_prior jsonb;
  v_id uuid := p_provider_id;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_target int;
  v_prefix text := nullif(upper(btrim(coalesce(p ->> 'display_prefix', ''))), '');
  v_user uuid := nullif(p ->> 'user_id', '')::uuid;
  v_locs uuid[];
  v_old_locs uuid[];
  v_about text;
begin
  v_entity := private.require_permission('providers.manage');
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_provider');
  if v_prior is not null then return v_prior; end if;
  if char_length(v_name) not between 1 and 80 then perform private.fail('invalid_name'); end if;
  begin v_target := coalesce((p ->> 'target_minutes')::int, 10); exception when others then perform private.fail('invalid_target'); end;
  if v_target not between 1 and 240 then perform private.fail('invalid_target'); end if;
  if v_prefix is not null and v_prefix !~ '^[A-Z]$' then perform private.fail('invalid_prefix'); end if;
  if v_prefix in ('D', 'P') then perform private.fail('prefix_reserved'); end if;
  if v_user is not null and not exists (select 1 from public.users where id = v_user and entity_id = v_entity and status <> 'deactivated') then
    perform private.fail('invalid_user');
  end if;
  select coalesce(array_agg(x::uuid), '{}') into v_locs from jsonb_array_elements_text(coalesce(p -> 'location_ids', '[]')) x;
  if cardinality(v_locs) = 0 then perform private.fail('location_required'); end if;
  perform private.require_locations(v_locs);

  perform private.require_assignable(array(select pr.user_id from public.providers pr where pr.id = v_id and pr.entity_id = v_entity and pr.user_id is not null), array_remove(array[v_user], null));

  if v_id is null then
    insert into public.providers (entity_id, name, target_minutes, display_prefix, user_id)
    values (v_entity, v_name, v_target, v_prefix, v_user) returning id into v_id;
  else
    if not exists (select 1 from public.providers where id = v_id and entity_id = v_entity and deleted_at is null) then perform private.fail('not_found'); end if;
    select coalesce(array_agg(location_id), '{}') into v_old_locs from public.provider_locations where provider_id = v_id;
    -- A branch the caller cannot see stays as it is.
    perform private.require_locations(array(select unnest(v_old_locs) except select unnest(v_locs)));
    update public.providers set name = v_name, target_minutes = v_target, display_prefix = v_prefix, user_id = v_user where id = v_id;
  end if;
  delete from public.provider_locations where provider_id = v_id and not (location_id = any (v_locs));
  insert into public.provider_locations (entity_id, provider_id, location_id) select v_entity, v_id, l from unnest(v_locs) l on conflict do nothing;
  perform private.audit(v_entity, case when p_provider_id is null then 'providers.created' else 'providers.updated' end, 'provider', v_id::text,
    jsonb_build_object('target_minutes', v_target, 'display_prefix', v_prefix, 'user_id', v_user, 'location_ids', to_jsonb(v_locs)));
  return private.receipt_put(v_entity, p_client_event_id, 'save_provider', jsonb_build_object('id', v_id));
exception when unique_violation then
  perform private.fail('provider_user_taken');
  return null;
when sqlstate 'P0001' then
  get stacked diagnostics v_about = pg_exception_detail;
  if private.person_refused(case when sqlerrm = 'QD:person_has_more_rights' then v_about::uuid end, 'save_provider', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$$;

create or replace function public.reset_user_two_factor(p_client_event_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid; v_prior jsonb;
begin
  v_entity := private.require_entity();
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'reset_user_two_factor');
  if v_prior is not null then return v_prior; end if;
  if not (select private.is_super_admin()) then perform private.fail('forbidden'); end if;
  if not exists (select 1 from public.users where id = p_user_id and entity_id = v_entity) then perform private.fail('not_found'); end if;
  delete from private.user_totp where user_id = p_user_id;
  delete from private.backup_codes where user_id = p_user_id;
  delete from private.trusted_devices where user_id = p_user_id;
  perform private.ai_end_where(v_entity, p_user_id, null, 'two_factor_reset', (select auth.uid()));
  perform private.audit(v_entity, 'users.two_factor_reset', 'user', p_user_id::text, '{}'::jsonb);
  perform private.notify(v_entity, array[p_user_id], 'users.two_factor_reset',
    jsonb_build_object('text', 'Your two-factor sign-in was reset by an administrator. Set up your authenticator again from My profile if you use one.'), '/profile');
  return private.receipt_put(v_entity, p_client_event_id, 'reset_user_two_factor', jsonb_build_object('ok', true));
exception when sqlstate 'P0001' then
  if private.person_refused(p_user_id, 'reset_user_two_factor', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$$;

create or replace function public.sign_out_sessions(p_client_event_id uuid, p_ids uuid[] DEFAULT NULL::uuid[], p_user uuid DEFAULT NULL::uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid;
  v_ids uuid[];
  v_prior jsonb;
  v_out jsonb;
begin
  v_entity := private.require_entity();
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
exception when sqlstate 'P0001' then
  if private.person_refused(p_user, 'sign_out_sessions', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$$;

create or replace function public.create_user_invite(p_user_id uuid, p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid;
  u public.users;
  v_expires timestamptz := now() + interval '72 hours';
begin
  v_entity := private.require_permission('users.manage');
  u := private.require_manageable_user(v_entity, p_user_id);
  if u.status <> 'invited' then perform private.fail('invite_not_needed'); end if;
  if p_token_hash !~ '^[0-9a-f]{64}$' then perform private.fail('invalid_setting'); end if;
  -- A new link cancels any earlier one.
  delete from private.user_invites where user_id = p_user_id and used_at is null;
  insert into private.user_invites (entity_id, user_id, token_hash, created_by, expires_at)
  values (v_entity, p_user_id, p_token_hash, (select auth.uid()), v_expires);
  perform private.audit(v_entity, 'users.invite_created', 'user', p_user_id::text, jsonb_build_object('expires_at', v_expires));
  return jsonb_build_object('expires_at', v_expires);
exception when sqlstate 'P0001' then
  if private.person_refused(p_user_id, 'create_user_invite', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$$;

create or replace function public.set_user_status(p_client_event_id uuid, p_user_id uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid; v_prior jsonb; u public.users; v_tier int;
begin
  v_entity := private.require_permission('users.delete');
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_user_status');
  if v_prior is not null then return v_prior; end if;
  if p_status not in ('active', 'suspended', 'deactivated') then perform private.fail('invalid_status'); end if;
  if p_user_id = (select auth.uid()) then perform private.fail('cannot_change_self'); end if;
  perform private.hold_super_admins(v_entity);
  perform private.require_permission('users.delete'); -- again: the caller may have been suspended during the wait
  u := private.require_manageable_user(v_entity, p_user_id);
  select tier into v_tier from public.roles where id = u.role_id;
  if v_tier = 1 and p_status <> 'active' then perform private.require_other_super_admin(v_entity, p_user_id); end if;
  update public.users set status = p_status, deactivated_at = case when p_status = 'deactivated' then now() end where id = p_user_id;
  perform private.audit(v_entity, 'users.status_changed', 'user', p_user_id::text, jsonb_build_object('before', u.status, 'after', p_status));
  return private.receipt_put(v_entity, p_client_event_id, 'set_user_status', jsonb_build_object('ok', true));
exception when sqlstate 'P0001' then
  if private.person_refused(p_user_id, 'set_user_status', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$$;

create or replace function public.update_user(p_client_event_id uuid, p_user_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid;
  v_prior jsonb;
  u public.users;
  v_role uuid := coalesce(nullif(p ->> 'role_id', '')::uuid, null);
  v_locations uuid[];
  v_email text := lower(btrim(coalesce(p ->> 'email', '')));
  v_old_tier int;
  v_new_tier int;
  v_landing text;
  v_landing_changed boolean;
  v_email_changed boolean;
begin
  v_entity := private.require_permission('users.manage');
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'update_user');
  if v_prior is not null then return v_prior; end if;
  perform private.hold_super_admins(v_entity);
  perform private.require_permission('users.manage'); -- again: the caller may have been suspended during the wait
  u := private.require_manageable_user(v_entity, p_user_id);
  if p ? 'location_ids' then
    v_locations := (select coalesce(array_agg(x::uuid), '{}') from jsonb_array_elements_text(p -> 'location_ids') x);
  else
    v_locations := (select coalesce(array_agg(location_id), '{}') from public.user_locations where user_id = p_user_id);
  end if;
  if v_role is not null or p ? 'location_ids' then
    v_new_tier := private.check_assignment(v_entity, coalesce(v_role, u.role_id), v_locations);
    select tier into v_old_tier from public.roles where id = u.role_id;
    if v_old_tier = 1 and v_new_tier = 2 then perform private.require_other_super_admin(v_entity, p_user_id); end if;
  end if;
  v_email_changed := p ? 'email' and v_email <> lower(u.email);
  if v_email_changed then
    if private.is_super_admin_user(p_user_id) then perform private.fail('super_admin_email_fixed'); end if;
    if not private.is_super_admin() then perform private.fail('forbidden', 'super_admin'); end if;
    if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then perform private.fail('invalid_email'); end if;
    if exists (select 1 from public.users where lower(email) = v_email and id <> p_user_id)
       or exists (select 1 from public.platform_admins where lower(email) = v_email) then perform private.fail('email_taken'); end if;
  end if;

  -- Landing page: only users.landing_page holders change it, and only to a page the
  -- (new) role allows. A role or location change that makes the old page impossible clears it.
  v_landing := case when p ? 'landing_page' then nullif(p ->> 'landing_page', '') else u.landing_page end;
  v_landing_changed := v_landing is distinct from u.landing_page;
  if v_landing_changed and not private.has_permission('users.landing_page') then perform private.fail('forbidden', 'users.landing_page'); end if;
  if not private.landing_page_allowed(v_entity, p_user_id, coalesce(v_role, u.role_id), v_locations, v_landing) then
    if v_landing_changed then perform private.fail('landing_page_not_allowed'); end if;
    v_landing := null;
    v_landing_changed := true;
  end if;

  update public.users set
    full_name = coalesce(nullif(btrim(p ->> 'full_name'), ''), full_name),
    email = case when v_email_changed then v_email else email end,
    phone = case when p ? 'phone' then private.clean_phone(p ->> 'phone') else phone end,
    employee_id = case when p ? 'employee_id' then nullif(btrim(p ->> 'employee_id'), '') else employee_id end,
    role_id = coalesce(v_role, role_id),
    landing_page = v_landing
  where id = p_user_id;
  if v_email_changed then perform private.apply_email(p_user_id, v_email); end if;
  if p ? 'location_ids' then
    delete from public.user_locations where user_id = p_user_id and not (location_id = any (v_locations));
    insert into public.user_locations (entity_id, user_id, location_id)
    select v_entity, p_user_id, l from unnest(v_locations) l on conflict do nothing;
  end if;
  perform private.audit(v_entity, 'users.updated', 'user', p_user_id::text,
    jsonb_build_object('changed', (select jsonb_agg(k) from jsonb_object_keys(p) k),
      'role_id', v_role, 'location_ids', case when p ? 'location_ids' then to_jsonb(v_locations) end,
      'landing_page', case when v_landing_changed then to_jsonb(v_landing) end));
  return private.receipt_put(v_entity, p_client_event_id, 'update_user', jsonb_build_object('ok', true));
exception when sqlstate 'P0001' then
  if private.person_refused(p_user_id, 'update_user', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$$;

create or replace function public.save_counter(p_client_event_id uuid, p_location_id uuid, p_counter_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid;
  v_prior jsonb;
  v_id uuid := p_counter_id;
  v_type text;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_number int;
  v_hall uuid := nullif(p ->> 'default_hall_id', '')::uuid;
  v_call_by text := coalesce(nullif(p ->> 'call_by', ''), 'both');
  v_users uuid[];
  v_queue uuid;
  v_about text;
begin
  v_entity := private.require_permission('counters.manage');
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_counter');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  if char_length(v_name) not between 1 and 60 then perform private.fail('invalid_name'); end if;
  if v_call_by not in ('provider', 'operator', 'both') then perform private.fail('invalid_call_by'); end if;
  if v_hall is not null and not exists (select 1 from public.halls where id = v_hall and location_id = p_location_id and deleted_at is null) then
    perform private.fail('invalid_hall');
  end if;
  if p ? 'user_ids' then
    select coalesce(array_agg(x::uuid), '{}') into v_users from jsonb_array_elements_text(p -> 'user_ids') x;
    if exists (select 1 from unnest(v_users) u where not exists (
        select 1 from public.user_locations ul where ul.user_id = u and ul.location_id = p_location_id and ul.entity_id = v_entity)) then
      perform private.fail('invalid_user');
    end if;
  end if;

  if v_id is null then
    v_type := p ->> 'type';
    if v_type is null or v_type not in ('front_desk', 'service', 'touchpoint', 'pipeline') then perform private.fail('invalid_counter_type'); end if;
    v_number := coalesce(nullif(p ->> 'number', '')::int,
      (select coalesce(max(number), 0) + 1 from public.counters where location_id = p_location_id and deleted_at is null));
    if v_type = 'service' and v_hall is null then
      select id into v_hall from public.halls where location_id = p_location_id and is_default and deleted_at is null;
    end if;
    if exists (select 1 from public.counters where location_id = p_location_id and number = v_number and deleted_at is null) then
      perform private.fail('counter_number_taken');
    end if;
    insert into public.counters (entity_id, location_id, name, number, type, default_hall_id, call_by)
    values (v_entity, p_location_id, v_name, v_number, v_type, v_hall, v_call_by) returning id into v_id;
    if v_type = 'service' then
      insert into public.queues (entity_id, location_id, name) values (v_entity, p_location_id, v_name) returning id into v_queue;
      insert into public.queue_counters (entity_id, queue_id, counter_id) values (v_entity, v_queue, v_id);
    end if;
    perform private.audit(v_entity, 'counters.created', 'counter', v_id::text,
      jsonb_build_object('name', v_name, 'type', v_type, 'number', v_number, 'default_hall_id', v_hall, 'call_by', v_call_by), p_location_id);
  else
    if private.record_location('counters', v_id) <> p_location_id then perform private.fail('not_found'); end if;
    select type into v_type from public.counters where id = v_id;
    if p ? 'type' and p ->> 'type' is distinct from v_type then perform private.fail('counter_type_fixed'); end if;
    v_number := coalesce(nullif(p ->> 'number', '')::int, (select number from public.counters where id = v_id));
    if exists (select 1 from public.counters where location_id = p_location_id and number = v_number and id <> v_id and deleted_at is null) then
      perform private.fail('counter_number_taken');
    end if;
    update public.counters set name = v_name, number = v_number, default_hall_id = case
        when not (p ? 'default_hall_id') then default_hall_id
        when v_type <> 'service' then v_hall
        else coalesce(v_hall, (select h.id from public.halls h where h.location_id = p_location_id and h.is_default and h.deleted_at is null))
      end, call_by = v_call_by
    where id = v_id;
    update public.queues q set name = v_name from public.queue_counters qc where qc.queue_id = q.id and qc.counter_id = v_id;
    perform private.audit(v_entity, 'counters.updated', 'counter', v_id::text,
      jsonb_build_object('name', v_name, 'number', v_number, 'default_hall_id', v_hall, 'call_by', v_call_by), p_location_id);
  end if;
  if v_type <> 'service' and v_call_by <> 'both' then
    update public.counters set call_by = 'both' where id = v_id;
  end if;

  if v_users is not null then
    perform private.require_assignable(array(select uc.user_id from public.user_counters uc where uc.counter_id = v_id), v_users, p_location_id);
    delete from public.user_counters where counter_id = v_id and not (user_id = any (v_users));
    insert into public.user_counters (entity_id, user_id, counter_id)
    select v_entity, u, v_id from unnest(v_users) u on conflict do nothing;
    perform private.audit(v_entity, 'counters.staff_set', 'counter', v_id::text, jsonb_build_object('user_ids', to_jsonb(v_users)), p_location_id);
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'save_counter', jsonb_build_object('id', v_id));
exception when sqlstate 'P0001' then
  get stacked diagnostics v_about = pg_exception_detail;
  if private.person_refused(case when sqlerrm = 'QD:person_has_more_rights' then v_about::uuid end, 'save_counter', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$$;

create or replace function public.save_hall(p_client_event_id uuid, p_location_id uuid, p_hall_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid;
  v_prior jsonb;
  v_id uuid := p_hall_id;
  v_name text := nullif(btrim(coalesce(p ->> 'name', '')), '');
  v_seats int;
  v_ops uuid[];
  v_about text;
begin
  v_entity := private.require_permission('halls.manage');
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_hall');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  begin v_seats := coalesce((p ->> 'seats')::int, 30); exception when others then perform private.fail('invalid_seats'); end;
  if v_seats not between 1 and 2000 then perform private.fail('invalid_seats'); end if;
  if v_name is not null and char_length(v_name) > 60 then perform private.fail('invalid_name'); end if;
  if v_id is null then
    insert into public.halls (entity_id, location_id, name, seats) values (v_entity, p_location_id, v_name, v_seats) returning id into v_id;
    perform private.audit(v_entity, 'halls.created', 'hall', v_id::text, jsonb_build_object('name', v_name, 'seats', v_seats), p_location_id);
  else
    if private.record_location('halls', v_id) <> p_location_id then perform private.fail('not_found'); end if;
    update public.halls set name = v_name, seats = v_seats where id = v_id;
    perform private.audit(v_entity, 'halls.updated', 'hall', v_id::text, jsonb_build_object('name', v_name, 'seats', v_seats), p_location_id);
  end if;
  if p ? 'operator_ids' then
    if not private.has_permission('users.manage') then perform private.fail('forbidden', 'users.manage'); end if;
    select coalesce(array_agg(distinct x::uuid), '{}') into v_ops from jsonb_array_elements_text(p -> 'operator_ids') x;
    if exists (select 1 from unnest(v_ops) u where not exists (
        select 1 from public.user_locations ul where ul.user_id = u and ul.location_id = p_location_id and ul.entity_id = v_entity)) then
      perform private.fail('invalid_user');
    end if;
    perform private.require_assignable(array(select uh.user_id from public.user_halls uh where uh.hall_id = v_id), v_ops, p_location_id);
    delete from public.user_halls where hall_id = v_id and not (user_id = any (v_ops));
    insert into public.user_halls (entity_id, user_id, hall_id) select v_entity, u, v_id from unnest(v_ops) u on conflict do nothing;
    perform private.audit(v_entity, 'halls.operators_set', 'hall', v_id::text, jsonb_build_object('user_ids', to_jsonb(v_ops)), p_location_id);
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'save_hall', jsonb_build_object('id', v_id));
exception when sqlstate 'P0001' then
  get stacked diagnostics v_about = pg_exception_detail;
  if private.person_refused(case when sqlerrm = 'QD:person_has_more_rights' then v_about::uuid end, 'save_hall', sqlerrm) then return jsonb_build_object('refused', substr(sqlerrm, 4), 'message', sqlerrm); end if;
  raise;
end;
$$;

create or replace function public.accept_super_admin_handover(p_secret text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
  perform private.hold_super_admins(h.entity_id); -- one change of role or status at a time (D-0284)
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
