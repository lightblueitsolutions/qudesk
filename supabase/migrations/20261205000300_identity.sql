-- Identity and access: locations, roles, permissions, users and their location scope.

-- ---------------------------------------------------------------- catalogues (platform)
create table public.permission_catalogue (
  key text primary key check (key ~ '^[a-z_]+(\.[a-z_]+)+$'),
  module text not null,
  description text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.permission_catalogue enable row level security;
create policy permission_catalogue_read on public.permission_catalogue for select to authenticated using (true);
grant select on public.permission_catalogue to authenticated;

create table public.role_templates (
  key text primary key,
  name text not null,
  description text not null,
  permissions text[] not null,
  position int not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.role_templates enable row level security;
create policy role_templates_read on public.role_templates for select to authenticated using (true);
grant select on public.role_templates to authenticated;

-- ---------------------------------------------------------------- locations
create table public.locations (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_code text not null check (location_code ~ '^[A-Z0-9]{2,10}$'),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  -- Regional overrides (LBIT D4): NULL means inherit from the organisation.
  country char(2) check (country ~ '^[A-Z]{2}$'),
  country_code text check (country_code ~ '^\+[1-9][0-9]{0,3}$'),
  time_zone text,
  time_format text check (time_format in ('12h', '24h')),
  date_format text,
  day_start_hour int not null default 4 check (day_start_hour between 0 and 12),
  token_start int not null default 1 check (token_start between 1 and 9999),
  address_line1 text,
  address_line2 text,
  city text,
  region text,
  postal_code text,
  address_country char(2) not null default 'IN' check (address_country ~ '^[A-Z]{2}$'),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index locations_code_uq on public.locations (entity_id, location_code) where deleted_at is null;
create index locations_entity_idx on public.locations (entity_id, name) where deleted_at is null;
create trigger locations_updated_at before update on public.locations
  for each row execute function private.set_updated_at();
alter table public.locations enable row level security;

-- ---------------------------------------------------------------- roles
create table public.roles (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  name text not null check (char_length(btrim(name)) between 2 and 60),
  tier int not null check (tier in (1, 2)),
  template_key text,
  description text not null default '',
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index roles_name_uq on public.roles (entity_id, lower(name)) where deleted_at is null;
create unique index roles_one_super_admin_role on public.roles (entity_id) where tier = 1;
create index roles_entity_idx on public.roles (entity_id, tier) where deleted_at is null;
create trigger roles_updated_at before update on public.roles
  for each row execute function private.set_updated_at();
alter table public.roles enable row level security;

create table public.role_permissions (
  entity_id uuid not null references public.entities (id),
  role_id uuid not null references public.roles (id),
  permission_key text not null references public.permission_catalogue (key),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (role_id, permission_key)
);
create index role_permissions_entity_idx on public.role_permissions (entity_id, role_id);
alter table public.role_permissions enable row level security;

-- ---------------------------------------------------------------- users
create table public.users (
  id uuid primary key, -- = auth.users.id
  entity_id uuid not null references public.entities (id),
  username text not null check (username ~ '^[a-z0-9_-]{3,30}$'),
  full_name text not null check (char_length(btrim(full_name)) between 1 and 120),
  email text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone text check (phone ~ '^\+[1-9][0-9]{6,14}$'),
  employee_id text check (char_length(employee_id) <= 30),
  role_id uuid not null references public.roles (id),
  status text not null default 'invited' check (status in ('invited', 'active', 'suspended', 'deactivated')),
  force_password_reset boolean not null default false,
  avatar_path text,
  theme text check (theme in ('light', 'dark')),
  landing_page text check (landing_page ~ '^/[a-z0-9/_-]*$'),
  last_location_id uuid references public.locations (id),
  last_sign_in_at timestamptz,
  deactivated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Usernames are unique across the whole platform, ignoring case; a deactivated username
-- is freed after 12 months (07 §3.7) by the retention job renaming it.
create unique index users_username_uq on public.users (lower(username));
create unique index users_email_uq on public.users (lower(email));
create index users_entity_idx on public.users (entity_id, status, role_id);
create trigger users_updated_at before update on public.users
  for each row execute function private.set_updated_at();
alter table public.users enable row level security;

create table public.user_locations (
  entity_id uuid not null references public.entities (id),
  user_id uuid not null references public.users (id),
  location_id uuid not null references public.locations (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, location_id)
);
create index user_locations_entity_idx on public.user_locations (entity_id, location_id);
alter table public.user_locations enable row level security;

-- ---------------------------------------------------------------- helpers used by policies
-- Each is evaluated once per query because policies wrap it in (select ...).
-- The caller's organisation comes from their users row, read fresh on every query, so
-- suspending a user or organisation takes effect at once (decision-log D-0017).

create or replace function private.current_entity_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select u.entity_id
  from public.users u
  join public.entities e on e.id = u.entity_id
  where u.id = (select auth.uid())
    and u.status in ('active', 'invited')
    and e.status = 'active'
$$;

create or replace function private.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select r.tier = 1
    from public.users u join public.roles r on r.id = u.role_id
    where u.id = (select auth.uid()) and u.status in ('active', 'invited')
  ), false)
$$;

create or replace function private.my_location_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    case when (select private.is_super_admin()) then
      (select array_agg(l.id) from public.locations l
        where l.entity_id = (select private.current_entity_id()) and l.deleted_at is null)
    else
      (select array_agg(ul.location_id) from public.user_locations ul
        join public.locations l on l.id = ul.location_id and l.deleted_at is null
        where ul.user_id = (select auth.uid()) and ul.entity_id = (select private.current_entity_id()))
    end,
    '{}'::uuid[])
$$;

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
        where u.id = (select auth.uid()) and u.entity_id = (select private.current_entity_id())), '{}'::text[])
    end
$$;

create or replace function private.has_permission(p_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_key = any (private.my_permissions())
$$;

grant execute on function private.current_entity_id(), private.is_super_admin(), private.my_location_ids(),
  private.my_permissions(), private.has_permission(text) to authenticated;

-- ---------------------------------------------------------------- read policies
create policy entities_member_read on public.entities
  for select to authenticated using (id = (select private.current_entity_id()));

create policy locations_read on public.locations
  for select to authenticated
  using (entity_id = (select private.current_entity_id())
         and id = any ((select private.my_location_ids())::uuid[]));

create policy roles_read on public.roles
  for select to authenticated using (entity_id = (select private.current_entity_id()));
create policy role_permissions_read on public.role_permissions
  for select to authenticated using (entity_id = (select private.current_entity_id()));

-- Users see themselves; user managers see their organisation's users.
create policy users_read on public.users
  for select to authenticated
  using (entity_id = (select private.current_entity_id())
         and (id = (select auth.uid()) or (select private.has_permission('users.view'))));
create policy user_locations_read on public.user_locations
  for select to authenticated
  using (entity_id = (select private.current_entity_id())
         and (user_id = (select auth.uid()) or (select private.has_permission('users.view'))));

grant select on public.locations, public.roles, public.role_permissions, public.users, public.user_locations to authenticated;
