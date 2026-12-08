-- Modules per user (owner request, decision-log D-0138).
--
-- A module is one of the permission areas a manager recognises (lib/permissions/groups.ts).
-- Each user has the modules switched on for them; what they may do inside a module is still
-- their role's. So a permission is held only when the role holds it AND its module is on
-- for the user: switching a module on never grants anything the role lacks. The
-- "{Tag_plural}, limits and corrections" area is not a module: those keys (including the
-- data-discipline ones caps.override and events.correct) stay with the role alone. The
-- super admin holds everything regardless.

-- Which module a permission belongs to; null = role-level only. Kept in step with
-- PERMISSION_GROUPS by a database test.
create or replace function private.permission_module(p_key text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_key in ('bookings.view', 'bookings.create', 'bookings.edit', 'bookings.cancel', 'bookings.no_mobile') then 'bookings'
    when p_key in ('visits.view', 'visits.create', 'visits.walk_in', 'visits.checkout', 'visits.reprint') then 'arrival'
    when p_key in ('calls.create', 'calls.manage', 'calls.out_of_order', 'transfers.create', 'returning.create', 'direct_tokens.create') then 'calling'
    when p_key in ('touches.create', 'orders.create', 'orders.advance', 'orders.otc_token') then 'stops'
    when p_key in ('contacts.view', 'contacts.phone_full', 'contacts.manage') then 'register'
    when p_key in ('locations.view', 'locations.manage', 'settings.location_regional.manage', 'halls.manage', 'counters.manage',
      'queues.manage', 'providers.manage', 'shifts.view', 'shifts.manage', 'pipelines.manage', 'displays.manage',
      'booking_links.manage', 'messaging.manage', 'templates.manage') then 'setup'
    when p_key in ('users.view', 'users.create', 'users.edit', 'users.deactivate', 'users.landing_page', 'roles.view', 'roles.manage') then 'access'
    when p_key in ('settings.view', 'settings.manage', 'labels.manage') then 'settings'
    when p_key in ('live.view', 'reports.view', 'reports.own_stats', 'reports.compare_locations', 'reports.export') then 'monitoring'
    when p_key in ('audit.view', 'audit.export', 'privacy.manage') then 'oversight'
  end
$$;

create or replace function private.module_keys()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['bookings', 'arrival', 'calling', 'stops', 'register', 'setup', 'access', 'settings', 'monitoring', 'oversight']
$$;

create table public.user_modules (
  entity_id uuid not null references public.entities (id),
  user_id uuid not null references public.users (id),
  module_key text not null check (module_key = any (private.module_keys())),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, module_key)
);
create index user_modules_entity_idx on public.user_modules (entity_id, user_id);
alter table public.user_modules enable row level security;
create policy user_modules_read on public.user_modules for select to authenticated
  using (entity_id = (select private.current_entity_id())
         and (user_id = (select auth.uid()) or (select private.has_permission('users.view'))));
grant select on public.user_modules to authenticated;

-- Everyone already signed up keeps what they had: every module on.
insert into public.user_modules (entity_id, user_id, module_key)
select u.entity_id, u.id, m from public.users u cross join unnest(private.module_keys()) m
on conflict do nothing;

-- A new user starts with every module on; the add screen then sets the ones chosen.
create or replace function private.user_modules_default()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.user_modules (entity_id, user_id, module_key)
  select new.entity_id, new.id, m from unnest(private.module_keys()) m on conflict do nothing;
  return new;
end;
$$;
create trigger users_modules_default after insert on public.users
  for each row execute function private.user_modules_default();

-- Role AND module.
create or replace function private.my_permissions()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select case when (select private.is_super_admin()) then
      (select array_agg(key) from public.permission_catalogue)
    else
      coalesce((select array_agg(rp.permission_key)
        from public.users u
        join public.role_permissions rp on rp.role_id = u.role_id
        join public.roles r on r.id = u.role_id and r.deleted_at is null
        where u.id = (select auth.uid()) and u.entity_id = (select private.current_entity_id())
          and (private.permission_module(rp.permission_key) is null
               or exists (select 1 from public.user_modules um
                          where um.user_id = u.id and um.module_key = private.permission_module(rp.permission_key)))), '{}'::text[])
    end
$$;

-- Replaces a user's modules. Same reach as editing the user.
create or replace function public.set_user_modules(p_client_event_id uuid, p_user_id uuid, p_modules text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('users.edit'); v_prior jsonb; v_mods text[] := coalesce(p_modules, '{}');
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_user_modules');
  if v_prior is not null then return v_prior; end if;
  perform private.require_manageable_user(v_entity, p_user_id);
  if exists (select 1 from unnest(v_mods) m where not (m = any (private.module_keys()))) then perform private.fail('invalid_setting'); end if;
  delete from public.user_modules where user_id = p_user_id and not (module_key = any (v_mods));
  insert into public.user_modules (entity_id, user_id, module_key)
  select v_entity, p_user_id, m from unnest(v_mods) m on conflict do nothing;
  perform private.audit(v_entity, 'users.modules_set', 'user', p_user_id::text, jsonb_build_object('modules', to_jsonb(v_mods)));
  return private.receipt_put(v_entity, p_client_event_id, 'set_user_modules', jsonb_build_object('ok', true));
end;
$$;
revoke execute on function public.set_user_modules(uuid, uuid, text[]) from public, anon;
grant execute on function public.set_user_modules(uuid, uuid, text[]) to authenticated;
