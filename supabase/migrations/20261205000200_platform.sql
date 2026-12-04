-- Platform: organisations (entities), plans, subscriptions and product admins.

-- Organisation ID (07 §3.1, LBIT D1, decision-log D-0012): 10 digits from a cryptographic
-- source, 1000000001..9999999999, never sequential and never "fancy".
create or replace function private.is_fancy_number(n text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  period int;
  i int;
  asc_run int := 1;
  desc_run int := 1;
  same_run int := 1;
  max_asc int := 1;
  max_desc int := 1;
  max_same int := 1;
  d int;
  prev int;
begin
  -- repeating blocks: 1111111111, 1212121212, 1231231231..., 1234512345
  foreach period in array array[1, 2, 3, 4, 5] loop
    if substr(repeat(substr(n, 1, period), 10), 1, 10) = n then
      return true;
    end if;
  end loop;
  prev := substr(n, 1, 1)::int;
  for i in 2..10 loop
    d := substr(n, i, 1)::int;
    asc_run := case when d = (prev + 1) % 10 then asc_run + 1 else 1 end;
    desc_run := case when d = (prev + 9) % 10 then desc_run + 1 else 1 end;
    same_run := case when d = prev then same_run + 1 else 1 end;
    max_asc := greatest(max_asc, asc_run);
    max_desc := greatest(max_desc, desc_run);
    max_same := greatest(max_same, same_run);
    prev := d;
  end loop;
  -- long counting runs (4+ digits like 3456 or 8765) or 4+ of the same digit in a row
  return max_asc >= 4 or max_desc >= 4 or max_same >= 4;
end;
$$;

create or replace function private.new_org_number()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  candidate text;
  raw bigint;
  tries int := 0;
begin
  loop
    tries := tries + 1;
    if tries > 1000 then
      perform private.fail('org_number_exhausted');
    end if;
    -- 8 random bytes, reduced into 1000000001..9999999999 (bias is negligible at 2^64).
    raw := ('x' || encode(extensions.gen_random_bytes(8), 'hex'))::bit(64)::bigint;
    candidate := (1000000001 + (abs(raw) % 8999999999))::text;
    continue when private.is_fancy_number(candidate);
    continue when exists (select 1 from public.entities e where e.org_number = candidate);
    return candidate;
  end loop;
end;
$$;

create table public.entities (
  id uuid primary key default gen_random_uuid(),
  org_number text not null unique check (org_number ~ '^[1-9][0-9]{9}$'),
  slug text not null unique check (slug ~ '^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$'),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  word_pack text not null default 'generic' check (word_pack = 'generic'),
  location_word text not null default 'Location' check (char_length(btrim(location_word)) between 2 and 30),
  location_word_plural text not null default 'Locations' check (char_length(btrim(location_word_plural)) between 2 and 30),
  location_id_format text not null default 'numeric' check (location_id_format in ('numeric', 'letters', 'alphanumeric')),
  location_id_width int not null default 2 check (location_id_width between 2 and 10),
  -- Regional defaults (LBIT D3). Locations may override each (NULL = inherit).
  default_country char(2) not null default 'IN' check (default_country ~ '^[A-Z]{2}$'),
  default_country_code text not null default '+91' check (default_country_code ~ '^\+[1-9][0-9]{0,3}$'),
  default_time_zone text not null default 'Asia/Kolkata',
  default_time_format text not null default '12h' check (default_time_format in ('12h', '24h')),
  default_date_format text not null default 'ddd, DD MMM YYYY',
  theme_colour text check (theme_colour ~ '^#[0-9a-fA-F]{6}$'),
  logo_path text,
  status text not null default 'active' check (status in ('active', 'suspended')),
  suspended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger entities_updated_at before update on public.entities
  for each row execute function private.set_updated_at();
alter table public.entities enable row level security;

create table public.plans (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  price_per_location_month numeric(12, 2) not null check (price_per_location_month >= 0),
  currency char(3) not null default 'INR',
  included_users int not null check (included_users >= 0),
  included_counters int not null check (included_counters >= 0),
  included_displays int not null check (included_displays >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger plans_updated_at before update on public.plans
  for each row execute function private.set_updated_at();
alter table public.plans enable row level security;

-- Product admins (tier 0; decision-log D-0008). Not tenant users: no entity_id.
create table public.platform_admins (
  user_id uuid primary key,
  username text not null unique check (username ~ '^[a-z0-9_-]{3,30}$'),
  full_name text not null,
  email text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger platform_admins_updated_at before update on public.platform_admins
  for each row execute function private.set_updated_at();
alter table public.platform_admins enable row level security;

create or replace function private.is_product_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.platform_admins pa
    where pa.user_id = (select auth.uid()) and pa.active
  )
$$;
grant execute on function private.is_product_admin() to authenticated;

create policy entities_product_admin_read on public.entities
  for select to authenticated using ((select private.is_product_admin()));
create policy plans_read on public.plans
  for select to authenticated using (true);
create policy platform_admins_self_read on public.platform_admins
  for select to authenticated using (user_id = (select auth.uid()) or (select private.is_product_admin()));

grant select on public.entities, public.plans, public.platform_admins to authenticated;

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  plan_id uuid not null references public.plans (id),
  status text not null default 'active' check (status in ('active', 'suspended', 'cancelled')),
  started_at timestamptz not null default now(),
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index subscriptions_entity_idx on public.subscriptions (entity_id, status);
create trigger subscriptions_updated_at before update on public.subscriptions
  for each row execute function private.set_updated_at();
alter table public.subscriptions enable row level security;
create policy subscriptions_product_admin_read on public.subscriptions
  for select to authenticated using ((select private.is_product_admin()));
grant select on public.subscriptions to authenticated;
