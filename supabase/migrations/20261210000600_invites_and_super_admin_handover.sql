-- First password by invite link, and Super Admin grant and transfer with a code from both
-- people (LBIT General Instructions v4.1 §5.2, §5.6, §1.6; owner-approved audit items 4 and 5;
-- decision-log D-0149).
--
-- 1. Invite links: 32 random bytes made by the server; only the SHA-256 is stored here. A link
--    works once, for 72 hours, and a new link cancels the old one. Opening it lets the person
--    set their own password; nobody else ever sees it.
-- 2. Super Admin handover: the current Super Admin starts a grant or a transfer after
--    confirming a fresh emailed code; the other person accepts after confirming their own.
--    Both steps need the server's secret, which the server sends only after Supabase Auth has
--    checked the code. On transfer the old Super Admin moves to the role chosen at the start.
--    Every Super Admin is notified. Giving the Super Admin role any other way is refused.

alter table private.otp_requests drop constraint otp_requests_purpose_check;
alter table private.otp_requests add constraint otp_requests_purpose_check
  check (purpose in ('sign_in', 'second_factor', 'setup', 'step_up'));

-- ---------------------------------------------------------------- 1. invite links
create table private.user_invites (
  id bigint generated always as identity primary key,
  entity_id uuid not null references public.entities (id),
  user_id uuid not null references public.users (id),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table private.user_invites enable row level security;
create index user_invites_user_idx on private.user_invites (entity_id, user_id);

create or replace function public.create_user_invite(p_user_id uuid, p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_entity();
  u public.users;
  v_expires timestamptz := now() + interval '72 hours';
begin
  if not (private.has_permission('users.create') or private.has_permission('users.edit')) then perform private.fail('forbidden'); end if;
  u := private.require_manageable_user(v_entity, p_user_id);
  if u.status <> 'invited' then perform private.fail('invite_not_needed'); end if;
  if p_token_hash !~ '^[0-9a-f]{64}$' then perform private.fail('invalid_setting'); end if;
  -- A new link cancels any earlier one.
  delete from private.user_invites where user_id = p_user_id and used_at is null;
  insert into private.user_invites (entity_id, user_id, token_hash, created_by, expires_at)
  values (v_entity, p_user_id, p_token_hash, (select auth.uid()), v_expires);
  perform private.audit(v_entity, 'users.invite_created', 'user', p_user_id::text, jsonb_build_object('expires_at', v_expires));
  return jsonb_build_object('expires_at', v_expires);
end;
$$;
revoke all on function public.create_user_invite(uuid, text) from public, anon;
grant execute on function public.create_user_invite(uuid, text) to authenticated;

-- What the invite page shows: whose account it is. Nothing for a used, expired or unknown link.
create or replace function public.auth_invite_info(p_secret text, p_token_hash text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare r record;
begin
  perform private.check_server_secret(p_secret);
  select u.full_name, u.username, e.name as organisation into r
  from private.user_invites i
  join public.users u on u.id = i.user_id and u.status = 'invited'
  join public.entities e on e.id = i.entity_id and e.status = 'active'
  where i.token_hash = p_token_hash and i.used_at is null and i.expires_at > now();
  if r.username is null then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true, 'full_name', r.full_name, 'username', r.username, 'organisation', r.organisation);
end;
$$;
revoke all on function public.auth_invite_info(text, text) from public, authenticated;
grant execute on function public.auth_invite_info(text, text) to anon;

create or replace function public.auth_invite_accept(p_secret text, p_token_hash text, p_password_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare i private.user_invites;
begin
  perform private.check_server_secret(p_secret);
  select * into i from private.user_invites
    where token_hash = p_token_hash and used_at is null and expires_at > now() for update;
  if i.id is null or not exists (select 1 from public.users where id = i.user_id and status = 'invited') then
    return jsonb_build_object('ok', false);
  end if;
  perform private.apply_password_hash(i.user_id, p_password_hash);
  update private.user_invites set used_at = now() where id = i.id;
  update public.users set force_password_reset = false, status = 'active' where id = i.user_id;
  perform private.audit(i.entity_id, 'users.invite_accepted', 'user', i.user_id::text, '{}', null, 'user', i.user_id);
  return jsonb_build_object('ok', true, 'username', (select username from public.users where id = i.user_id));
end;
$$;
revoke all on function public.auth_invite_accept(text, text, text) from public, authenticated;
grant execute on function public.auth_invite_accept(text, text, text) to anon;

-- ---------------------------------------------------------------- 2. Super Admin handover
-- Only the handover functions may give a tenant user the Super Admin role. Onboarding by the
-- Product Admin, seeds and jobs (no tenant user signed in) are not stopped.
create or replace function private.guard_super_admin_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (tg_op = 'INSERT' or new.role_id is distinct from old.role_id)
     and exists (select 1 from public.roles r where r.id = new.role_id and r.tier = 1)
     and coalesce(current_setting('qd.super_admin_handover', true), '') <> 'on'
     and exists (select 1 from public.users x where x.id = (select auth.uid())) then
    perform private.fail('super_admin_handover_required');
  end if;
  return new;
end;
$$;
create trigger users_guard_super_admin_role before insert or update of role_id on public.users
  for each row execute function private.guard_super_admin_role();

create table private.super_admin_handovers (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  from_user uuid not null references public.users (id),
  to_user uuid not null references public.users (id),
  mode text not null check (mode in ('grant', 'transfer')),
  from_role_after uuid references public.roles (id),
  expires_at timestamptz not null default now() + interval '24 hours',
  accepted_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  check (mode = 'grant' or from_role_after is not null)
);
alter table private.super_admin_handovers enable row level security;
create index super_admin_handovers_to_idx on private.super_admin_handovers (to_user) where accepted_at is null and cancelled_at is null;

create or replace function private.super_admin_ids(p_entity uuid)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(u.id), '{}') from public.users u join public.roles r on r.id = u.role_id
  where u.entity_id = p_entity and r.tier = 1 and u.status = 'active'
$$;

-- Step 1, after the caller's own fresh code was checked by the server.
create or replace function public.start_super_admin_handover(p_secret text, p_to_user uuid, p_mode text, p_from_role uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_entity();
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  perform private.check_server_secret(p_secret);
  if not private.is_super_admin() then perform private.fail('forbidden', 'super_admin'); end if;
  if p_mode not in ('grant', 'transfer') then perform private.fail('invalid_setting'); end if;
  if p_to_user = v_me or not exists (
      select 1 from public.users u join public.roles r on r.id = u.role_id
      where u.id = p_to_user and u.entity_id = v_entity and u.status = 'active' and r.tier = 2) then
    perform private.fail('invalid_handover_user');
  end if;
  if p_mode = 'transfer' and not exists (
      select 1 from public.roles r where r.id = p_from_role and r.entity_id = v_entity and r.tier = 2 and r.deleted_at is null) then
    perform private.fail('invalid_role');
  end if;
  -- One open handover per organisation: a new one cancels the last.
  update private.super_admin_handovers set cancelled_at = now()
    where entity_id = v_entity and accepted_at is null and cancelled_at is null;
  insert into private.super_admin_handovers (entity_id, from_user, to_user, mode, from_role_after)
  values (v_entity, v_me, p_to_user, p_mode, case when p_mode = 'transfer' then p_from_role end)
  returning id into v_id;
  perform private.audit(v_entity, 'users.super_admin_offered', 'user', p_to_user::text,
    jsonb_build_object('mode', p_mode, 'from_role_after', p_from_role));
  perform private.notify(v_entity, array[p_to_user], 'users.super_admin_offered',
    jsonb_build_object('text', case when p_mode = 'transfer'
      then 'You have been offered the Super Admin role, handed over to you. Open this to accept it with a code.'
      else 'You have been offered the Super Admin role. Open this to accept it with a code.' end), '/handover');
  return jsonb_build_object('id', v_id);
end;
$$;
revoke all on function public.start_super_admin_handover(text, uuid, text, uuid) from public, anon;
grant execute on function public.start_super_admin_handover(text, uuid, text, uuid) to authenticated;

-- The open offer for the signed-in user, if any (no secret: it only reads).
create or replace function public.my_super_admin_offer()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', h.id, 'mode', h.mode, 'from_name', u.full_name, 'expires_at', h.expires_at)
  from private.super_admin_handovers h join public.users u on u.id = h.from_user
  where h.to_user = (select auth.uid()) and h.accepted_at is null and h.cancelled_at is null and h.expires_at > now()
  order by h.created_at desc limit 1
$$;
revoke all on function public.my_super_admin_offer() from public, anon;
grant execute on function public.my_super_admin_offer() to authenticated;

-- Step 2, after the receiving user's own fresh code was checked by the server.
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
  select * into h from private.super_admin_handovers where id = p_id for update;
  if h.id is null or h.to_user <> v_me or h.accepted_at is not null or h.cancelled_at is not null or h.expires_at <= now() then
    perform private.fail('handover_expired');
  end if;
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
revoke all on function public.accept_super_admin_handover(text, uuid) from public, anon;
grant execute on function public.accept_super_admin_handover(text, uuid) to authenticated;

-- Either person can withdraw or decline an open offer.
create or replace function public.cancel_super_admin_handover(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare h private.super_admin_handovers;
begin
  select * into h from private.super_admin_handovers where id = p_id for update;
  if h.id is null or (select auth.uid()) not in (h.from_user, h.to_user) then perform private.fail('not_found'); end if;
  if h.accepted_at is null and h.cancelled_at is null then
    update private.super_admin_handovers set cancelled_at = now() where id = p_id;
    perform private.audit(h.entity_id, 'users.super_admin_offer_cancelled', 'user', h.to_user::text, '{}');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.cancel_super_admin_handover(uuid) from public, anon;
grant execute on function public.cancel_super_admin_handover(uuid) to authenticated;

revoke all on function private.guard_super_admin_role() from public, anon, authenticated;
revoke all on function private.super_admin_ids(uuid) from public, anon, authenticated;
