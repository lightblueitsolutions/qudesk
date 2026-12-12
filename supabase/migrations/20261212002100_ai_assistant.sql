-- v6.1 §22 AI connector (MCP): the data, the gate and the server functions (D-0212..D-0216).
--
-- A user connects an AI app (Claude, ChatGPT, ...) through Supabase's OAuth 2.1 server. Each
-- token the app gets carries the user's id, a session id and the app's `client_id`. QuDesk
-- accepts such a token only while ALL of these hold (checked on every statement, so ending
-- any of them stops the token at once, before its hour runs out):
--   * the connection exists and is live: our own connect page made it, after the normal
--     sign-in and two-factor (§22.2), and nobody disconnected it;
--   * the organisation's AI assistant access is On (§22.4, Off by default) and its plan has it;
--   * the user's role may connect an AI assistant (§22.5, No by default, Yes for Super Admin);
--   * the user's own "My AI access" is On (§22.6);
--   * the user is active, and Supabase still holds the session.
-- What the AI may do is then exactly what the user may do: the same RLS, permissions,
-- functions, validation and audit. Every audit row written under an AI token is marked
-- "via AI assistant (<app name>)" (§22.7).

-- ---------------------------------------------------------------- 1. switches
alter table public.plans add column if not exists ai_assistant boolean not null default true;
alter table public.entities add column if not exists ai_assistant_on boolean not null default false;
alter table public.roles add column if not exists ai_assistant boolean not null default false;
alter table public.users add column if not exists ai_access_on boolean not null default true;

-- Yes for the Super Admin role (existing and new), No for every other role, new or copied.
update public.roles set ai_assistant = true where tier = 1 and not ai_assistant;
create or replace function private.roles_ai_default()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.ai_assistant := new.tier = 1;
  return new;
end;
$$;
drop trigger if exists roles_ai_default on public.roles;
create trigger roles_ai_default before insert on public.roles
  for each row execute function private.roles_ai_default();

-- ---------------------------------------------------------------- 2. connections
create table if not exists private.ai_connections (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  client_id uuid not null,
  client_name text not null check (char_length(client_name) between 1 and 80),
  connected_at timestamptz not null default now(),
  last_used_at timestamptz,
  ended_at timestamptz,
  ended_reason text check (ended_reason in ('own', 'own_all', 'own_switch', 'admin', 'admin_all', 'tenant_off', 'role_off', 'user_off', 'two_factor_reset')),
  ended_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table private.ai_connections enable row level security;
create unique index if not exists ai_connections_live_uq on private.ai_connections (user_id, client_id) where ended_at is null;
create index if not exists ai_connections_entity_idx on private.ai_connections (entity_id, connected_at desc);
drop trigger if exists ai_connections_updated_at on private.ai_connections;
create trigger ai_connections_updated_at before update on private.ai_connections
  for each row execute function private.set_updated_at();

-- The registered name of an AI app, as the app itself gave it (QuDesk cannot verify it).
create or replace function private.ai_client_name(p_client uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(left(btrim(c.client_name), 80), ''), 'AI assistant')
  from auth.oauth_clients c where c.id = p_client and c.deleted_at is null
$$;

create or replace function private.plan_allows_ai(p_entity uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select p.ai_assistant from public.subscriptions s join public.plans p on p.id = s.plan_id
    where s.entity_id = p_entity and s.status = 'active' order by s.started_at desc limit 1), true)
$$;

-- Why a user may not use an AI assistant now, or null when they may.
create or replace function private.ai_refusal(p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when u.id is null or u.status not in ('active', 'invited') or e.status <> 'active' then 'inactive'
    when not private.plan_allows_ai(e.id) then 'plan'
    when not e.ai_assistant_on then 'tenant_off'
    when not r.ai_assistant then 'role_off'
    when not u.ai_access_on then 'user_off'
  end
  from (select p_user as id) x
  left join public.users u on u.id = x.id
  left join public.entities e on e.id = u.entity_id
  left join public.roles r on r.id = u.role_id
$$;

-- ---------------------------------------------------------------- 3. the gate
-- True when an AI token may act now. Called once per statement through current_entity_id.
create or replace function private.ai_token_ok(p_client text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_sid uuid := nullif((select auth.jwt()) ->> 'session_id', '')::uuid;
begin
  if v_uid is null or p_client !~ '^[0-9a-fA-F-]{36}$' then return false; end if;
  if v_sid is not null and not exists (select 1 from auth.sessions a where a.id = v_sid and a.user_id = v_uid) then return false; end if;
  return exists (select 1 from private.ai_connections c join public.users u on u.id = c.user_id
                 where c.user_id = v_uid and c.client_id = p_client::uuid and c.ended_at is null and c.entity_id = u.entity_id)
     and private.ai_refusal(v_uid) is null;
end;
$$;
revoke all on function private.ai_token_ok(text), private.ai_refusal(uuid), private.plan_allows_ai(uuid), private.ai_client_name(uuid)
  from public, anon, authenticated;

-- A token issued to an AI app is judged by the AI gate alone (it never had a device sign-in).
create or replace function private.session_allowed()
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_sid uuid := nullif((select auth.jwt()) ->> 'session_id', '')::uuid;
  v_client text := nullif((select auth.jwt()) ->> 'client_id', '');
  v_complete boolean;
  v_revoked boolean;
begin
  if v_client is not null then return private.ai_token_ok(v_client); end if;
  if v_sid is null then return true; end if;
  select s.sign_in_complete, s.revoked_at is not null into v_complete, v_revoked
    from private.app_sessions s where s.id = v_sid;
  if v_revoked then return false; end if;
  if v_complete then return true; end if;
  return not private.two_factor_applies((select auth.uid()));
end;
$$;

-- An AI token is refused with its own code, so the AI app can say why in plain words.
create or replace function private.require_entity()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  v_sid uuid := nullif((select auth.jwt()) ->> 'session_id', '')::uuid;
  v_client text := nullif((select auth.jwt()) ->> 'client_id', '');
  v uuid;
begin
  if not private.session_allowed() then perform private.fail(case when v_client is not null then 'ai_access_ended' else 'session_ended' end); end if;
  v := (select private.current_entity_id());
  if v is null then perform private.fail('not_signed_in'); end if;
  if v_sid is not null and not exists (select 1 from auth.sessions a where a.id = v_sid) then
    perform private.fail(case when v_client is not null then 'ai_access_ended' else 'session_ended' end);
  end if;
  return v;
end;
$$;

-- ---------------------------------------------------------------- 4. audit rows say "via AI assistant"
create or replace function private.audit(
  p_entity uuid, p_action text, p_resource_type text, p_resource_id text,
  p_diff jsonb default '{}'::jsonb, p_location uuid default null, p_actor_kind text default null,
  p_actor uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_chain text := coalesce(p_entity::text, 'platform');
  v_prev text;
  v_seq bigint;
  v_actor uuid := coalesce(p_actor, (select auth.uid()));
  v_kind text;
  v_name text;
  v_at timestamptz := clock_timestamp();
  v_headers jsonb := coalesce(nullif(current_setting('request.headers', true), '')::jsonb, '{}'::jsonb);
  v_diff jsonb := private.audit_scrub(coalesce(p_diff, '{}'::jsonb));
  v_client text := nullif((select auth.jwt()) ->> 'client_id', '');
begin
  -- §22.7: a change made through an AI app is marked with that app's name.
  if v_client is not null and v_client ~ '^[0-9a-fA-F-]{36}$' and not (v_diff ? 'via_ai') then
    v_diff := v_diff || jsonb_build_object('via_ai', coalesce(private.ai_client_name(v_client::uuid), 'AI assistant'));
  end if;
  perform pg_advisory_xact_lock(hashtextextended('qd_audit:' || v_chain, 0));
  select a.hash, a.seq into v_prev, v_seq from public.audit_logs a
    where a.chain_key = v_chain order by a.seq desc limit 1;
  v_prev := coalesce(v_prev, 'genesis');
  v_seq := coalesce(v_seq, 0) + 1;

  v_kind := coalesce(p_actor_kind, case
    when v_actor is null then 'system'
    when exists (select 1 from public.platform_admins pa where pa.user_id = v_actor and pa.active) then 'product_admin'
    else 'user' end);
  if v_actor is not null then
    select u.full_name into v_name from public.users u where u.id = v_actor;
    if v_name is null then
      select pa.full_name into v_name from public.platform_admins pa where pa.user_id = v_actor;
    end if;
  end if;

  insert into public.audit_logs (entity_id, chain_key, seq, location_id, actor_user_id, actor_kind, actor_display_name,
    action, resource_type, resource_id, diff, ip_address, user_agent, prev_hash, hash, created_at, updated_at)
  values (p_entity, v_chain, v_seq, p_location, v_actor, v_kind, v_name, p_action, p_resource_type, p_resource_id, v_diff,
    left(split_part(coalesce(v_headers ->> 'x-forwarded-for', v_headers ->> 'x-real-ip', ''), ',', 1), 64),
    left(v_headers ->> 'user-agent', 300), v_prev,
    private.audit_row_hash(v_prev, v_chain, v_seq, p_entity, p_location, v_actor, v_kind, p_action, p_resource_type,
      p_resource_id, v_diff, v_at),
    v_at, v_at);
end;
$$;

-- ---------------------------------------------------------------- 5. ending connections
-- Marks connections ended, withdraws the app's consent, deletes its Supabase sessions (no more
-- refresh) and audits each one.
create or replace function private.ai_end(p_ids uuid[], p_reason text, p_actor uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare r record; n integer := 0;
begin
  for r in
    update private.ai_connections c set ended_at = now(), ended_reason = p_reason, ended_by = p_actor
      where c.id = any(p_ids) and c.ended_at is null
      returning c.id, c.entity_id, c.user_id, c.client_id, c.client_name
  loop
    update auth.oauth_consents set revoked_at = now() where user_id = r.user_id and client_id = r.client_id and revoked_at is null;
    delete from auth.sessions where user_id = r.user_id and oauth_client_id = r.client_id;
    perform private.audit(r.entity_id, 'ai.disconnected', 'ai_connection', r.id::text,
      jsonb_build_object('ai_app', r.client_name, 'connection', r.id, 'user', r.user_id, 'reason', p_reason), null,
      case when p_actor is null then 'system' end, p_actor);
    n := n + 1;
  end loop;
  return n;
end;
$$;

create or replace function private.ai_end_where(p_entity uuid, p_user uuid, p_role uuid, p_reason text, p_actor uuid)
returns integer language sql security definer set search_path = '' as $$
  select private.ai_end(coalesce((
    select array_agg(c.id) from private.ai_connections c join public.users u on u.id = c.user_id
    where c.ended_at is null and c.entity_id = p_entity
      and (p_user is null or c.user_id = p_user)
      and (p_role is null or u.role_id = p_role)), '{}'), p_reason, p_actor)
$$;
revoke all on function private.ai_end(uuid[], text, uuid), private.ai_end_where(uuid, uuid, uuid, text, uuid) from public, anon, authenticated;

-- A user switched off, moved to a role without AI access, or whose own switch goes Off.
create or replace function private.ai_users_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status not in ('active', 'invited') and old.status in ('active', 'invited') then
    perform private.ai_end_where(new.entity_id, new.id, null, 'user_off', (select auth.uid()));
  elsif new.role_id is distinct from old.role_id
        and not coalesce((select r.ai_assistant from public.roles r where r.id = new.role_id), false) then
    perform private.ai_end_where(new.entity_id, new.id, null, 'role_off', (select auth.uid()));
  elsif old.ai_access_on and not new.ai_access_on then
    perform private.ai_end_where(new.entity_id, new.id, null, 'own_switch', (select auth.uid()));
  end if;
  return new;
end;
$$;
drop trigger if exists users_ai_changed on public.users;
create trigger users_ai_changed after update of status, role_id, ai_access_on on public.users
  for each row execute function private.ai_users_changed();

create or replace function private.ai_roles_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.ai_assistant and not new.ai_assistant then
    perform private.ai_end_where(new.entity_id, null, new.id, 'role_off', (select auth.uid()));
  end if;
  return new;
end;
$$;
drop trigger if exists roles_ai_changed on public.roles;
create trigger roles_ai_changed after update of ai_assistant on public.roles
  for each row execute function private.ai_roles_changed();

create or replace function private.ai_entities_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.ai_assistant_on and not new.ai_assistant_on then
    perform private.ai_end_where(new.id, null, null, 'tenant_off', (select auth.uid()));
  end if;
  return new;
end;
$$;
drop trigger if exists entities_ai_changed on public.entities;
create trigger entities_ai_changed after update of ai_assistant_on on public.entities
  for each row execute function private.ai_entities_changed();

-- §22.6: a Super Admin resetting a user's two-factor also ends that user's AI connections.
create or replace function public.reset_user_two_factor(p_client_event_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); v_prior jsonb;
begin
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
end;
$$;

-- ---------------------------------------------------------------- 6. connecting (the connect page)
-- Called by the app's server (server secret) from the connect page, after the user signed in
-- and passed two-factor where their role needs it. Refusals are audited too (§22.7).
-- p_commit false only checks (the page shows a refusal before the Allow button).
create or replace function public.ai_connection_open(p_secret text, p_user uuid, p_client uuid, p_commit boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_entity uuid;
  v_reason text;
  v_name text;
  v_id uuid;
begin
  perform private.check_server_secret(p_secret);
  select u.entity_id into v_entity from public.users u where u.id = p_user;
  v_name := private.ai_client_name(p_client);
  v_reason := private.ai_refusal(p_user);
  if v_reason is null and v_name is null then v_reason := 'unknown_app'; end if;
  if v_reason is null and not private.rate_hit('ai_connect:' || p_user, 20, interval '10 minutes') then v_reason := 'rate_limited'; end if;
  if v_reason is not null then
    if v_entity is not null then
      perform private.audit(v_entity, 'ai.refused', 'ai_connection', null,
        jsonb_build_object('ai_app', coalesce(v_name, 'AI assistant'), 'reason', v_reason, 'step', 'connect'), null, 'user', p_user);
    end if;
    return jsonb_build_object('ok', false, 'reason', v_reason);
  end if;
  if not p_commit then return jsonb_build_object('ok', true, 'ai_app', v_name); end if;
  select c.id into v_id from private.ai_connections c where c.user_id = p_user and c.client_id = p_client and c.ended_at is null;
  if v_id is null then
    insert into private.ai_connections (entity_id, user_id, client_id, client_name)
      values (v_entity, p_user, p_client, v_name) returning id into v_id;
  else
    update private.ai_connections set connected_at = now(), client_name = v_name where id = v_id;
  end if;
  perform private.audit(v_entity, 'ai.connected', 'ai_connection', v_id::text,
    jsonb_build_object('ai_app', v_name, 'connection', v_id), null, 'user', p_user);
  return jsonb_build_object('ok', true, 'ai_app', v_name, 'id', v_id);
end;
$$;

-- What the signed-in user's AI access looks like: the connect page, the AI Assistant page.
create or replace function public.my_ai_state()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); r record;
begin
  if v_uid is null or (select private.current_entity_id()) is null then perform private.fail('not_signed_in'); end if;
  select u.full_name, u.username, u.ai_access_on, ro.name role_name, ro.ai_assistant role_ok, e.name entity_name, e.ai_assistant_on tenant_on,
         private.plan_allows_ai(e.id) plan_ok
    into r
    from public.users u join public.roles ro on ro.id = u.role_id join public.entities e on e.id = u.entity_id where u.id = v_uid;
  return jsonb_build_object(
    'user_name', r.full_name, 'username', r.username, 'role_name', r.role_name, 'organisation', r.entity_name,
    'tenant_on', r.tenant_on, 'plan_ok', r.plan_ok, 'role_ok', r.role_ok, 'user_on', r.ai_access_on,
    'refusal', private.ai_refusal(v_uid),
    'connections', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'ai_app', c.client_name, 'connected_at', c.connected_at, 'last_used_at', c.last_used_at,
        'actions_7d', (select count(*) from public.audit_logs a where a.entity_id = c.entity_id and a.action = 'ai.tool_called'
                         and a.resource_id = c.id::text and a.created_at > now() - interval '7 days'))
      order by c.connected_at) from private.ai_connections c where c.user_id = v_uid and c.ended_at is null), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------- 7. the switches
create or replace function public.set_ai_assistant_access(p_client_event_id uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_permission('ai_assistant.manage'); v_prior jsonb; v_before boolean;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_ai_assistant_access');
  if v_prior is not null then return v_prior; end if;
  if (select auth.jwt()) ->> 'client_id' is not null then perform private.fail('not_through_ai'); end if;
  select ai_assistant_on into v_before from public.entities where id = v_entity;
  if coalesce(p_on, false) and not private.plan_allows_ai(v_entity) then perform private.fail('ai_not_in_plan'); end if;
  if v_before is distinct from coalesce(p_on, false) then
    update public.entities set ai_assistant_on = coalesce(p_on, false) where id = v_entity;
    perform private.audit(v_entity, 'ai.access_changed', 'entity', v_entity::text,
      jsonb_build_object('on', coalesce(p_on, false), 'before', v_before));
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'set_ai_assistant_access', jsonb_build_object('ok', true));
end;
$$;

-- Role Master: may users of this role connect an AI assistant (§22.5). Like two-factor, it is
-- a setting a Super Admin may change on the Super Admin role.
create or replace function public.set_role_ai_assistant(p_client_event_id uuid, p_role_id uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_permission('roles.manage'); v_prior jsonb; r public.roles;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_role_ai_assistant');
  if v_prior is not null then return v_prior; end if;
  if (select auth.jwt()) ->> 'client_id' is not null then perform private.fail('not_through_ai'); end if;
  select * into r from public.roles where id = p_role_id and entity_id = v_entity and deleted_at is null;
  if r.id is null then perform private.fail('not_found'); end if;
  if r.tier = 1 and not (select private.is_super_admin()) then perform private.fail('super_admin_role_locked'); end if;
  if r.tier <> 1 then
    perform private.require_grantable(private.role_permission_keys(p_role_id));
    perform private.require_scope_grantable(r.location_scope);
  end if;
  if r.ai_assistant is distinct from coalesce(p_on, false) then
    update public.roles set ai_assistant = coalesce(p_on, false) where id = p_role_id;
    perform private.audit(v_entity, 'roles.ai_assistant_changed', 'role', p_role_id::text,
      jsonb_build_object('on', coalesce(p_on, false), 'before', r.ai_assistant));
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'set_role_ai_assistant', jsonb_build_object('ok', true));
end;
$$;

create or replace function public.set_my_ai_access(p_client_event_id uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_entity(); v_prior jsonb; v_before boolean;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_my_ai_access');
  if v_prior is not null then return v_prior; end if;
  if (select auth.jwt()) ->> 'client_id' is not null then perform private.fail('not_through_ai'); end if;
  select ai_access_on into v_before from public.users where id = (select auth.uid());
  if v_before is distinct from coalesce(p_on, false) then
    update public.users set ai_access_on = coalesce(p_on, false) where id = (select auth.uid());
    perform private.audit(v_entity, 'ai.my_access_changed', 'user', (select auth.uid())::text,
      jsonb_build_object('on', coalesce(p_on, false), 'before', v_before));
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'set_my_ai_access', jsonb_build_object('ok', true));
end;
$$;

-- Disconnect one connection (own, or anyone's with ai_assistant.manage), or all of the
-- caller's own (p_scope 'mine'), or every one in the organisation (p_scope 'all').
create or replace function public.ai_disconnect(p_client_event_id uuid, p_id uuid default null, p_scope text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_entity uuid := private.require_entity();
  v_uid uuid := (select auth.uid());
  v_prior jsonb;
  v_owner uuid;
  n integer := 0;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'ai_disconnect');
  if v_prior is not null then return v_prior; end if;
  if (select auth.jwt()) ->> 'client_id' is not null then perform private.fail('not_through_ai'); end if;
  if p_id is not null then
    select c.user_id into v_owner from private.ai_connections c where c.id = p_id and c.entity_id = v_entity and c.ended_at is null;
    if v_owner is null then perform private.fail('not_found'); end if;
    if v_owner <> v_uid and not private.has_permission('ai_assistant.manage') then perform private.fail('forbidden', 'ai_assistant.manage'); end if;
    n := private.ai_end(array[p_id], case when v_owner = v_uid then 'own' else 'admin' end, v_uid);
  elsif p_scope = 'mine' then
    n := private.ai_end_where(v_entity, v_uid, null, 'own_all', v_uid);
  elsif p_scope = 'all' then
    if not private.has_permission('ai_assistant.manage') then perform private.fail('forbidden', 'ai_assistant.manage'); end if;
    n := private.ai_end_where(v_entity, null, null, 'admin_all', v_uid);
  else
    perform private.fail('invalid_request');
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'ai_disconnect', jsonb_build_object('ok', true, 'ended', n));
end;
$$;

-- Every live connection in the organisation (AI Assistant rule screen, ai_assistant.view).
create or replace function public.ai_connections_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_entity uuid := private.require_permission('ai_assistant.view');
begin
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'user_id', c.user_id, 'user_name', u.full_name, 'role_name', r.name, 'ai_app', c.client_name,
      'connected_at', c.connected_at, 'last_used_at', c.last_used_at) order by u.full_name, c.connected_at)
    from private.ai_connections c join public.users u on u.id = c.user_id join public.roles r on r.id = u.role_id
    where c.entity_id = v_entity and c.ended_at is null), '[]'::jsonb);
end;
$$;

-- The organisation's AI assistant screen state.
create or replace function public.ai_assistant_settings()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_entity uuid := private.require_permission('ai_assistant.view');
begin
  return (select jsonb_build_object('on', e.ai_assistant_on, 'plan_ok', private.plan_allows_ai(e.id))
          from public.entities e where e.id = v_entity);
end;
$$;

-- ---------------------------------------------------------------- 8. tool calls (the /connect-ai endpoint)
-- Before each tool call, as the AI token: the gate (require_entity), then a limit per user and
-- per organisation so an assistant stuck in a loop cannot slow the product for others.
create or replace function public.ai_tool_begin()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_entity uuid := private.require_entity();
  v_uid uuid := (select auth.uid());
  v_client text := nullif((select auth.jwt()) ->> 'client_id', '');
  v_id uuid;
begin
  if v_client is null then perform private.fail('ai_access_ended'); end if;
  if not private.rate_hit('ai_user:' || v_uid, 60, interval '1 minute')
     or not private.rate_hit('ai_org:' || v_entity, 300, interval '1 minute') then
    perform private.fail('ai_rate_limited');
  end if;
  update private.ai_connections set last_used_at = now()
    where user_id = v_uid and client_id = v_client::uuid and ended_at is null
    returning id into v_id;
  return jsonb_build_object('connection', v_id);
end;
$$;

-- After each tool call: one AI Activity row (§22.7). p_action is plain words built by QuDesk
-- from fixed templates (token numbers and record types, never a visitor's name or phone).
create or replace function public.ai_tool_log(p_tool text, p_action text, p_changed boolean, p_result text,
  p_record_type text default null, p_record_id text default null, p_link text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_entity uuid := (select private.current_entity_id());
  v_uid uuid := (select auth.uid());
  v_client text := nullif((select auth.jwt()) ->> 'client_id', '');
  c private.ai_connections;
begin
  if v_client is null or v_uid is null then perform private.fail('ai_access_ended'); end if;
  select * into c from private.ai_connections where user_id = v_uid and client_id = v_client::uuid
    order by (ended_at is null) desc, connected_at desc limit 1;
  if c.id is null then perform private.fail('ai_access_ended'); end if;
  if p_tool !~ '^[a-z_]{2,40}$' or p_result not in ('done', 'refused') or char_length(coalesce(p_action, '')) not between 1 and 200 then
    perform private.fail('invalid_request');
  end if;
  perform private.audit(coalesce(v_entity, c.entity_id), 'ai.tool_called', 'ai_connection', c.id::text,
    jsonb_build_object('ai_app', c.client_name, 'connection', c.id, 'tool', p_tool, 'action', left(p_action, 200),
      'changed', coalesce(p_changed, false), 'result', p_result,
      'record_type', left(p_record_type, 40), 'record_id', left(p_record_id, 80),
      'link', case when p_link ~ '^/[A-Za-z0-9/_?=&.-]{0,200}$' then p_link end));
end;
$$;

-- ---------------------------------------------------------------- 9. AI Activity
-- One user's own (p_all false), or everyone's with ai_assistant.view (p_all true).
create or replace function public.ai_activity(p_all boolean default false, p_user uuid default null, p_role uuid default null,
  p_ai_app text default null, p_from timestamptz default null, p_to timestamptz default null, p_kind text default null,
  p_limit integer default 100, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_entity uuid := private.require_entity();
  v_uid uuid := (select auth.uid());
begin
  if (select auth.jwt()) ->> 'client_id' is not null then perform private.fail('not_through_ai'); end if;
  if p_all and not private.has_permission('ai_assistant.view') then perform private.fail('forbidden', 'ai_assistant.view'); end if;
  return coalesce((select jsonb_agg(x order by x ->> 'at' desc) from (
    select jsonb_build_object('id', a.id, 'at', a.created_at, 'user_id', a.actor_user_id, 'user_name', a.actor_display_name,
      'role_name', r.name, 'ai_app', a.diff ->> 'ai_app', 'kind', a.action, 'tool', a.diff ->> 'tool',
      'action', a.diff ->> 'action', 'changed', coalesce((a.diff ->> 'changed')::boolean, false),
      'result', coalesce(a.diff ->> 'result', case a.action when 'ai.refused' then 'refused' else 'done' end),
      'reason', a.diff ->> 'reason', 'record_type', a.diff ->> 'record_type', 'record_id', a.diff ->> 'record_id',
      'link', a.diff ->> 'link') x
    from public.audit_logs a
    left join public.users u on u.id = a.actor_user_id
    left join public.roles r on r.id = u.role_id
    where a.entity_id = v_entity and a.action in ('ai.tool_called', 'ai.connected', 'ai.disconnected', 'ai.refused')
      and (case when p_all then (p_user is null or a.actor_user_id = p_user or (a.diff ->> 'user')::text = p_user::text)
                else (a.actor_user_id = v_uid or a.diff ->> 'user' = v_uid::text) end)
      and (p_role is null or u.role_id = p_role)
      and (p_ai_app is null or a.diff ->> 'ai_app' = p_ai_app)
      and (p_from is null or a.created_at >= p_from) and (p_to is null or a.created_at <= p_to)
      and (p_kind is null or (p_kind = 'changed') = coalesce((a.diff ->> 'changed')::boolean, false))
    order by a.created_at desc
    limit least(greatest(coalesce(p_limit, 100), 1), 500) offset greatest(coalesce(p_offset, 0), 0)) t), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------- 10. grants
revoke all on function public.ai_connection_open(text, uuid, uuid, boolean) from public;
grant execute on function public.ai_connection_open(text, uuid, uuid, boolean) to anon;
revoke all on function public.my_ai_state(), public.set_ai_assistant_access(uuid, boolean), public.set_role_ai_assistant(uuid, uuid, boolean),
  public.set_my_ai_access(uuid, boolean), public.ai_disconnect(uuid, uuid, text), public.ai_connections_list(), public.ai_assistant_settings(),
  public.ai_tool_begin(), public.ai_tool_log(text, text, boolean, text, text, text, text),
  public.ai_activity(boolean, uuid, uuid, text, timestamptz, timestamptz, text, integer, integer) from public, anon;
grant execute on function public.my_ai_state(), public.set_ai_assistant_access(uuid, boolean), public.set_role_ai_assistant(uuid, uuid, boolean),
  public.set_my_ai_access(uuid, boolean), public.ai_disconnect(uuid, uuid, text), public.ai_connections_list(), public.ai_assistant_settings(),
  public.ai_tool_begin(), public.ai_tool_log(text, text, boolean, text, text, text, text),
  public.ai_activity(boolean, uuid, uuid, text, timestamptz, timestamptz, text, integer, integer) to authenticated;

-- ---------------------------------------------------------------- 11. module of the new keys
create or replace function private.permission_module(p_key text)
 returns text
 language sql
 immutable
 set search_path to ''
as $function$
  select case
    when p_key in ('bookings.view', 'bookings.create', 'bookings.edit', 'bookings.cancel', 'bookings.no_mobile') then 'bookings'
    when p_key in ('visits.view', 'visits.create', 'visits.walk_in', 'visits.checkout', 'visits.reprint') then 'arrival'
    when p_key in ('calls.create', 'calls.manage', 'calls.out_of_order', 'transfers.create', 'returning.create', 'direct_tokens.create') then 'calling'
    when p_key in ('touches.create', 'orders.create', 'orders.advance', 'orders.otc_token') then 'stops'
    when p_key in ('contacts.view', 'contacts.phone_full', 'contacts.manage') then 'register'
    when p_key in ('locations.view', 'locations.manage', 'locations.delete', 'settings.location_regional.manage', 'halls.view', 'halls.manage', 'halls.delete', 'counters.view', 'counters.manage', 'counters.delete', 'queues.manage', 'providers.view', 'providers.manage', 'providers.delete', 'shifts.view', 'shifts.manage', 'pipelines.view', 'pipelines.manage', 'pipelines.delete', 'displays.view', 'displays.manage', 'displays.delete', 'booking_links.view', 'booking_links.manage', 'booking_links.delete', 'holidays.view', 'holidays.manage', 'holidays.delete', 'shift_patterns.view', 'shift_patterns.manage', 'shift_patterns.delete', 'messaging.view', 'messaging.manage', 'templates.view', 'templates.manage') then 'setup'
    when p_key in ('users.view', 'users.manage', 'users.delete', 'users.landing_page', 'users.no_admin_set_password', 'users.no_skip_forced_change', 'roles.view', 'roles.manage', 'roles.delete') then 'access'
    when p_key in ('organisation.view', 'organisation.manage', 'subscription.view', 'terminology.view', 'terminology.manage', 'general_rules.view', 'general_rules.manage', 'retention.view', 'retention.manage', 'queue_rules.view', 'queue_rules.manage', 'prompt_rules.view', 'prompt_rules.manage', 'checkout_rules.view', 'checkout_rules.manage', 'booking_rules.view', 'booking_rules.manage', 'ai_assistant.view', 'ai_assistant.manage') then 'settings'
    when p_key in ('live.view', 'reports.view', 'reports.own_stats', 'reports.compare_locations') then 'monitoring'
    when p_key like 'reports.%' then 'monitoring'
    when p_key in ('audit.view', 'audit.export', 'privacy.manage') then 'oversight'
  end
$function$;

-- ---------------------------------------------------------------- 12. start page: the new Settings screen
create or replace function private.landing_page_allowed(p_entity uuid, p_user uuid, p_role uuid, p_locations uuid[], p_path text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_perms text[] := private.role_permission_keys(p_role);
  v_super boolean := exists (select 1 from public.roles r where r.id = p_role and r.tier = 1);
  v_locs uuid[] := private.locations_for(p_entity, p_role, p_locations);
  v_need text[];
  v_id uuid;
  m text[];
begin
  if p_path is null then return true; end if;
  if p_path in ('/counter', '/notifications', '/profile') then return true; end if;
  if p_path = '/all' then return v_super or cardinality(v_locs) >= 2; end if;
  v_need := case p_path
    when '/today' then array['reports.view']
    when '/live' then array['live.view']
    when '/bookings' then array['bookings.view']
    when '/register' then array['contacts.view']
    when '/shifts' then array['shifts.view', 'shifts.manage']
    when '/displays/preview' then array['displays.view'] end;
  if v_need is null then
    m := regexp_match(p_path, '^/reports/([a-z_]+)$');
    if m is not null then
      if not (m[1] = any (array['onward', 'discipline', 'mix', 'lead_time', 'arrival', 'service', 'wait', 'turnaround',
          'pipeline', 'lost', 'source', 'heatmap', 'transfers', 'uptime', 'forecast', 'walked_out'])) then return false; end if;
      v_need := array['reports.' || m[1] || '.view', 'reports.all'];
    end if;
  end if;
  if v_need is null then
    m := regexp_match(p_path, '^/settings/([a-z-]+)$');
    if m is not null then
      v_need := case m[1]
        when 'organisation' then array['organisation.view']
        when 'subscription' then array['subscription.view']
        when 'locations' then array['locations.view']
        when 'users' then array['users.view']
        when 'roles' then array['roles.view']
        when 'words' then array['terminology.view']
        when 'templates' then array['templates.view']
        when 'booking-links' then array['booking_links.view']
        when 'holidays' then array['holidays.view']
        when 'tags' then array['tags.view']
        when 'halls' then array['halls.view']
        when 'counters' then array['counters.view']
        when 'providers' then array['providers.view']
        when 'pipelines' then array['pipelines.view']
        when 'displays' then array['displays.view']
        when 'shift-patterns' then array['shift_patterns.view']
        when 'general-rules' then array['general_rules.view']
        when 'ai-assistant' then array['ai_assistant.view']
        when 'data-retention' then array['retention.view']
        when 'queue-rules' then array['queue_rules.view']
        when 'prompts-and-warnings' then array['prompt_rules.view']
        when 'checkout-rules' then array['checkout_rules.view']
        when 'booking-rules' then array['booking_rules.view']
        when 'messaging' then array['messaging.view']
        when 'audit' then array['audit.view', 'privacy.manage']
        when 'staff' then array['users.view']
        when 'location' then array['locations.view']
        when 'rules' then array['queue_rules.view']
        when 'privacy' then array['audit.view', 'privacy.manage'] end;
      if v_need is null then return false; end if;
    end if;
  end if;
  if v_need is not null then return v_super or v_need && v_perms; end if;

  m := regexp_match(p_path, '^/w/hall/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$');
  if m is not null then
    v_id := m[1]::uuid;
    return exists (select 1 from public.halls h where h.id = v_id and h.entity_id = p_entity and h.deleted_at is null and h.location_id = any (v_locs))
      and (v_super or 'calls.manage' = any (v_perms));
  end if;
  m := regexp_match(p_path, '^/w/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$');
  if m is not null then
    v_id := m[1]::uuid;
    if not exists (select 1 from public.counters c where c.id = v_id and c.entity_id = p_entity and c.deleted_at is null and c.location_id = any (v_locs)) then
      return false;
    end if;
    return v_super or 'counters.manage' = any (v_perms)
      or not exists (select 1 from public.user_counters uc where uc.counter_id = v_id)
      or exists (select 1 from public.user_counters uc where uc.counter_id = v_id and uc.user_id = p_user);
  end if;
  return false;
end;
$function$;

-- ---------------------------------------------------------------- 13. AI Activity export (§22.7)
-- Under the normal export permission (audit.export); the export itself is audited.
create or replace function public.ai_activity_exported(p_client_event_id uuid, p_rows integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_permission('audit.export'); v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'ai_activity_exported');
  if v_prior is not null then return v_prior; end if;
  if (select auth.jwt()) ->> 'client_id' is not null then perform private.fail('not_through_ai'); end if;
  if not private.has_permission('ai_assistant.view') then perform private.fail('forbidden', 'ai_assistant.view'); end if;
  perform private.audit(v_entity, 'ai.activity_exported', 'ai_activity', null, jsonb_build_object('rows', greatest(coalesce(p_rows, 0), 0)));
  return private.receipt_put(v_entity, p_client_event_id, 'ai_activity_exported', jsonb_build_object('ok', true));
end;
$$;
revoke all on function public.ai_activity_exported(uuid, integer) from public, anon;
grant execute on function public.ai_activity_exported(uuid, integer) to authenticated;
