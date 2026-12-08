-- Passwords set by an admin (decision-log D-0135).
--
-- Whoever adds or edits a user may give them a password, and choose whether the person
-- must replace it at their first sign-in. The password never reaches the database: the
-- server action hashes it with bcrypt (the format Supabase Auth stores) and sends only
-- the hash. The hash is written straight into Supabase Auth's own column for an account
-- that already exists, or held in private.auth_provisioning until the provisioning job
-- creates the account with it, and then cleared. Audit rows say a password was set and
-- whether a change is forced; never the hash.

-- Only a bcrypt hash fits, so a plain password can never be stored by mistake.
alter table private.auth_provisioning
  add column password_hash text check (password_hash is null or password_hash ~ '^\$2[aby]\$(1[0-4]|0[4-9])\$[./A-Za-z0-9]{53}$');

-- ---------------------------------------------------------------- provisioning job

drop function public.job_provisioning_pending(int);
create function public.job_provisioning_pending(p_limit int default 20)
returns table (user_id uuid, email text, password_hash text)
language sql
security definer
set search_path = ''
as $$
  select p.user_id, p.email, p.password_hash from private.auth_provisioning p
  where p.done_at is null and p.attempts < 10 order by p.created_at limit least(greatest(p_limit, 1), 100)
$$;

-- A finished (or given-up) row drops its hash: Supabase Auth holds the only copy.
create or replace function public.job_provisioning_done(p_user_id uuid, p_error text default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update private.auth_provisioning
  set done_at = case when p_error is null then now() end, attempts = attempts + 1,
      last_error = left(p_error, 200), updated_at = now(),
      password_hash = case when p_error is null or attempts + 1 >= 10 then null else password_hash end
  where user_id = p_user_id
$$;

revoke execute on function public.job_provisioning_pending(int), public.job_provisioning_done(uuid, text) from public, anon, authenticated;
grant execute on function public.job_provisioning_pending(int), public.job_provisioning_done(uuid, text) to service_role;

-- ---------------------------------------------------------------- the shared step

-- Puts a bcrypt hash on a user's sign-in: into Supabase Auth when the account exists
-- (ending their other sessions), otherwise onto the pending provisioning row.
create or replace function private.apply_password_hash(p_user uuid, p_hash text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_hash !~ '^\$2[aby]\$(1[0-4]|0[4-9])\$[./A-Za-z0-9]{53}$' then perform private.fail('invalid_password'); end if;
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
revoke execute on function private.apply_password_hash(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- create_user

drop function public.create_user(uuid, jsonb);
create function public.create_user(p_client_event_id uuid, p jsonb, p_password_hash text default null, p_force_reset boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('users.create');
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
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'create_user');
  if v_prior is not null then return v_prior; end if;
  perform private.check_assignment(v_entity, v_role, v_locations);
  if v_username !~ '^[a-z0-9_-]{3,30}$' then perform private.fail('invalid_username'); end if;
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

-- ---------------------------------------------------------------- set_user_password

-- A new password for someone else's account. Same reach as editing them; not for your own
-- account (that is My profile, which asks for nothing more than being signed in as you).
create or replace function public.set_user_password(p_client_event_id uuid, p_user_id uuid, p_password_hash text, p_force_reset boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('users.edit'); v_prior jsonb; u public.users; v_force boolean := coalesce(p_force_reset, true);
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_user_password');
  if v_prior is not null then return v_prior; end if;
  if p_user_id = (select auth.uid()) then perform private.fail('own_password'); end if;
  u := private.require_manageable_user(v_entity, p_user_id);
  perform private.apply_password_hash(p_user_id, p_password_hash);
  update public.users set force_password_reset = v_force,
    status = case when status = 'invited' and not v_force then 'active' else status end
    where id = p_user_id;
  perform private.audit(v_entity, 'users.password_set_by_admin', 'user', p_user_id::text, jsonb_build_object('force_reset', v_force));
  return private.receipt_put(v_entity, p_client_event_id, 'set_user_password', jsonb_build_object('ok', true));
end;
$$;

revoke execute on function public.create_user(uuid, jsonb, text, boolean), public.set_user_password(uuid, uuid, text, boolean) from public, anon;
grant execute on function public.create_user(uuid, jsonb, text, boolean), public.set_user_password(uuid, uuid, text, boolean) to authenticated;
