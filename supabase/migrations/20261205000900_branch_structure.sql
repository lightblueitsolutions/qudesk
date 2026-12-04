-- Branch structure (06 §1.2, 03 §1): halls, counters, queues, providers, staff
-- assignments, pipelines with versioned stages, displays and pairing, booking links, tags.
-- Reads go through row-level security; every write is one security definer function that
-- checks permission and branch, validates, writes, audits and records an idempotency receipt.

create extension if not exists btree_gist with schema extensions;

-- ---------------------------------------------------------------- halls
-- name null = the tenant's word for hall (registry halls.name default "label:hall").
create table public.halls (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  name text check (name is null or char_length(btrim(name)) between 1 and 60),
  seats int not null default 30 check (seats between 1 and 2000),
  is_default boolean not null default false,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index halls_entity_location_idx on public.halls (entity_id, location_id) where deleted_at is null;
create unique index halls_one_default on public.halls (location_id) where is_default and deleted_at is null;
create trigger halls_updated_at before update on public.halls for each row execute function private.set_updated_at();
alter table public.halls enable row level security;
create policy halls_read on public.halls for select to authenticated
  using (entity_id = (select private.current_entity_id()) and location_id = any ((select private.my_location_ids())::uuid[]));

-- ---------------------------------------------------------------- counters and queues
-- Display is the fifth type but is stored as a device (02 §1), so it is not allowed here.
create table public.counters (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  number int not null check (number between 1 and 999),
  type text not null check (type in ('front_desk', 'service', 'touchpoint', 'pipeline')),
  default_hall_id uuid references public.halls (id),
  call_by text not null default 'both' check (call_by in ('provider', 'operator', 'both')),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index counters_entity_location_idx on public.counters (entity_id, location_id) where deleted_at is null;
create unique index counters_number_unique on public.counters (location_id, number) where deleted_at is null;
create trigger counters_updated_at before update on public.counters for each row execute function private.set_updated_at();
create trigger counters_type_fixed before update of type on public.counters for each row
  when (old.type is distinct from new.type) execute function private.forbid_change();
alter table public.counters enable row level security;
create policy counters_read on public.counters for select to authenticated
  using (entity_id = (select private.current_entity_id()) and location_id = any ((select private.my_location_ids())::uuid[]));

create table public.queues (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  name text not null,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index queues_entity_location_idx on public.queues (entity_id, location_id);
create trigger queues_updated_at before update on public.queues for each row execute function private.set_updated_at();
alter table public.queues enable row level security;
create policy queues_read on public.queues for select to authenticated
  using (entity_id = (select private.current_entity_id()) and location_id = any ((select private.my_location_ids())::uuid[]));

-- Exactly one service counter per queue in this build (06 §1.2).
create table public.queue_counters (
  entity_id uuid not null references public.entities (id),
  queue_id uuid not null references public.queues (id),
  counter_id uuid not null references public.counters (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (queue_id, counter_id)
);
create unique index queue_counters_one_counter on public.queue_counters (queue_id);
create unique index queue_counters_one_queue on public.queue_counters (counter_id);
create index queue_counters_entity_idx on public.queue_counters (entity_id, counter_id);
alter table public.queue_counters enable row level security;
create policy queue_counters_read on public.queue_counters for select to authenticated
  using (entity_id = (select private.current_entity_id()));

-- ---------------------------------------------------------------- providers (organisation-wide)
create table public.providers (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  user_id uuid references public.users (id),
  target_minutes int not null default 10 check (target_minutes between 1 and 240),
  display_prefix text check (display_prefix ~ '^[A-Z]$'),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index providers_entity_idx on public.providers (entity_id) where deleted_at is null;
create unique index providers_one_user on public.providers (user_id) where user_id is not null and deleted_at is null;
create trigger providers_updated_at before update on public.providers for each row execute function private.set_updated_at();
alter table public.providers enable row level security;
create policy providers_read on public.providers for select to authenticated
  using (entity_id = (select private.current_entity_id()));

create table public.provider_locations (
  entity_id uuid not null references public.entities (id),
  provider_id uuid not null references public.providers (id),
  location_id uuid not null references public.locations (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (provider_id, location_id)
);
create index provider_locations_entity_idx on public.provider_locations (entity_id, location_id);
alter table public.provider_locations enable row level security;
create policy provider_locations_read on public.provider_locations for select to authenticated
  using (entity_id = (select private.current_entity_id()));

-- ---------------------------------------------------------------- staff assignments
-- A counter with no user_counters rows may be worked by everyone at the branch (03 §1.3).
create table public.user_counters (
  entity_id uuid not null references public.entities (id),
  user_id uuid not null references public.users (id),
  counter_id uuid not null references public.counters (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, counter_id)
);
create index user_counters_entity_idx on public.user_counters (entity_id, counter_id);
alter table public.user_counters enable row level security;
create policy user_counters_read on public.user_counters for select to authenticated
  using (entity_id = (select private.current_entity_id()));

-- Queue operator scope; no rows = all halls of the user's branches (#10).
create table public.user_halls (
  entity_id uuid not null references public.entities (id),
  user_id uuid not null references public.users (id),
  hall_id uuid not null references public.halls (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, hall_id)
);
create index user_halls_entity_idx on public.user_halls (entity_id, hall_id);
alter table public.user_halls enable row level security;
create policy user_halls_read on public.user_halls for select to authenticated
  using (entity_id = (select private.current_entity_id()));

-- ---------------------------------------------------------------- pipelines
create table public.pipelines (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  capacity int check (capacity is null or capacity between 1 and 9999),
  on_done_queue_id uuid check (on_done_queue_id is null),
  current_version int not null default 1,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index pipelines_entity_location_idx on public.pipelines (entity_id, location_id) where deleted_at is null;
create trigger pipelines_updated_at before update on public.pipelines for each row execute function private.set_updated_at();
alter table public.pipelines enable row level security;
create policy pipelines_read on public.pipelines for select to authenticated
  using (entity_id = (select private.current_entity_id()) and location_id = any ((select private.my_location_ids())::uuid[]));

-- Versions and stages are never edited: a stage change writes a new version, so orders on
-- an older version keep their stage names (08 phase 2 check).
create table public.pipeline_versions (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  pipeline_id uuid not null references public.pipelines (id),
  version int not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (pipeline_id, version)
);
create index pipeline_versions_entity_idx on public.pipeline_versions (entity_id, pipeline_id);
alter table public.pipeline_versions enable row level security;
create policy pipeline_versions_read on public.pipeline_versions for select to authenticated
  using (entity_id = (select private.current_entity_id()));

create table public.pipeline_stages (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  pipeline_version_id uuid not null references public.pipeline_versions (id),
  position int not null check (position between 1 and 5),
  name text not null check (char_length(btrim(name)) between 1 and 40),
  counter_id uuid references public.counters (id),
  is_done boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (pipeline_version_id, position)
);
create index pipeline_stages_entity_idx on public.pipeline_stages (entity_id, pipeline_version_id);
create trigger pipeline_versions_frozen before update or delete on public.pipeline_versions for each row execute function private.forbid_change();
create trigger pipeline_stages_frozen before update or delete on public.pipeline_stages for each row execute function private.forbid_change();
alter table public.pipeline_stages enable row level security;
create policy pipeline_stages_read on public.pipeline_stages for select to authenticated
  using (entity_id = (select private.current_entity_id()));

create table public.pipeline_entry_counters (
  entity_id uuid not null references public.entities (id),
  pipeline_id uuid not null references public.pipelines (id),
  counter_id uuid not null references public.counters (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (pipeline_id, counter_id)
);
create index pipeline_entry_counters_entity_idx on public.pipeline_entry_counters (entity_id, counter_id);
alter table public.pipeline_entry_counters enable row level security;
create policy pipeline_entry_counters_read on public.pipeline_entry_counters for select to authenticated
  using (entity_id = (select private.current_entity_id()));

-- ---------------------------------------------------------------- displays
-- A device, not a user. secret_hash is the SHA-256 of the TV's own random secret; the
-- secret itself is never sent to or stored by the server in plain form after pairing.
create table public.displays (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  layout text not null default 'calls_next_five' check (layout in ('calls_next_five', 'columns_per_counter', 'calls_only', 'pipeline_board')),
  privacy text not null default 'tokens_only' check (privacy in ('tokens_only', 'masked_names')),
  voice_languages text[],
  voice_repeat int not null default 1 check (voice_repeat between 1 and 3),
  hide_first_stage boolean not null default false,
  secret_hash text,
  paired_at timestamptz,
  last_heartbeat_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index displays_entity_location_idx on public.displays (entity_id, location_id) where deleted_at is null;
create unique index displays_secret_unique on public.displays (secret_hash) where secret_hash is not null;
create trigger displays_updated_at before update on public.displays for each row execute function private.set_updated_at();
alter table public.displays enable row level security;
create policy displays_read on public.displays for select to authenticated
  using (entity_id = (select private.current_entity_id()) and location_id = any ((select private.my_location_ids())::uuid[]));
-- The secret hash is never readable by the browser.
revoke select on public.displays from authenticated;
grant select (id, entity_id, location_id, name, layout, privacy, voice_languages, voice_repeat, hide_first_stage,
  paired_at, last_heartbeat_at, deleted_at, created_at, updated_at) on public.displays to authenticated;

create table public.display_counters (
  entity_id uuid not null references public.entities (id),
  display_id uuid not null references public.displays (id),
  counter_id uuid not null references public.counters (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (display_id, counter_id)
);
create index display_counters_entity_idx on public.display_counters (entity_id, counter_id);
alter table public.display_counters enable row level security;
create policy display_counters_read on public.display_counters for select to authenticated
  using (entity_id = (select private.current_entity_id()));

-- Short-lived pairing codes (6 digits, 15 minutes). Server-only.
create table private.display_pairings (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null,
  device_hash text not null,
  ip inet,
  expires_at timestamptz not null default now() + interval '15 minutes',
  entity_id uuid,
  confirmed_display_id uuid,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index display_pairings_code_idx on private.display_pairings (code_hash) where confirmed_at is null;
alter table private.display_pairings enable row level security;

-- ---------------------------------------------------------------- booking links and tags
create table public.booking_links (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  provider_id uuid references public.providers (id),
  label text not null check (char_length(btrim(label)) between 1 and 60),
  code text not null unique check (code ~ '^[A-Za-z0-9]{4,12}$'),
  active boolean not null default false,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index booking_links_entity_idx on public.booking_links (entity_id, location_id) where deleted_at is null;
create trigger booking_links_updated_at before update on public.booking_links for each row execute function private.set_updated_at();
alter table public.booking_links enable row level security;
create policy booking_links_read on public.booking_links for select to authenticated
  using (entity_id = (select private.current_entity_id()) and location_id = any ((select private.my_location_ids())::uuid[]));

create table public.tags (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  name text not null check (char_length(btrim(name)) between 1 and 30),
  colour text not null default 'grey' check (colour in ('grey', 'blue', 'green', 'amber', 'red', 'purple', 'teal', 'pink')),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tags_entity_idx on public.tags (entity_id) where deleted_at is null;
create unique index tags_name_unique on public.tags (entity_id, lower(name)) where deleted_at is null;
create trigger tags_updated_at before update on public.tags for each row execute function private.set_updated_at();
alter table public.tags enable row level security;
create policy tags_read on public.tags for select to authenticated
  using (entity_id = (select private.current_entity_id()));

grant select on public.halls, public.counters, public.queues, public.queue_counters, public.providers,
  public.provider_locations, public.user_counters, public.user_halls, public.pipelines, public.pipeline_versions,
  public.pipeline_stages, public.pipeline_entry_counters, public.display_counters, public.booking_links, public.tags
  to authenticated;

-- ---------------------------------------------------------------- helpers
-- Every location given must be one of the caller's locations.
create or replace function private.require_locations(p_locations uuid[])
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from unnest(coalesce(p_locations, '{}')) l where not (l = any (private.my_location_ids()))) then
    perform private.fail('location_forbidden');
  end if;
end;
$$;

-- Reads a record's location and checks branch access; fails not_found for another tenant's id.
create or replace function private.record_location(p_table text, p_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_loc uuid; v_entity uuid := private.require_entity();
begin
  execute format('select location_id from public.%I where id = $1 and entity_id = $2 and deleted_at is null', p_table)
    into v_loc using p_id, v_entity;
  if v_loc is null then perform private.fail('not_found'); end if;
  perform private.require_location(v_loc);
  return v_loc;
end;
$$;

-- All ids must be live counters of one location.
create or replace function private.require_counters_at(p_location uuid, p_ids uuid[], p_types text[] default null)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from unnest(coalesce(p_ids, '{}')) i
      where not exists (select 1 from public.counters c where c.id = i and c.location_id = p_location and c.deleted_at is null
        and (p_types is null or c.type = any (p_types)))) then
    perform private.fail('invalid_counter');
  end if;
end;
$$;

create or replace function private.random_code(p_len int)
returns text
language sql
volatile
set search_path = ''
as $$
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789', 1 + floor(random() * 57)::int, 1), '')
  from generate_series(1, p_len)
$$;

-- Each new location gets its default hall (03 §1.2). Redefined from 0700 with that insert.
create or replace function private.insert_location(p_entity uuid, p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  e public.entities;
  v_code text;
  v_id uuid;
  v_tz text := nullif(p ->> 'time_zone', '');
begin
  select * into e from public.entities where id = p_entity;
  v_code := upper(btrim(coalesce(nullif(p ->> 'location_code', ''), private.next_location_code(p_entity), '')));
  if not private.location_code_ok(e.location_id_format, e.location_id_width, v_code) then
    perform private.fail('invalid_location_code');
  end if;
  if exists (select 1 from public.locations l where l.entity_id = p_entity and l.location_code = v_code and l.deleted_at is null) then
    perform private.fail('location_code_taken');
  end if;
  if v_tz is not null and not private.valid_time_zone(v_tz) then perform private.fail('invalid_time_zone'); end if;
  insert into public.locations (entity_id, location_code, name, country, country_code, time_zone, time_format, date_format,
    day_start_hour, token_start, address_line1, address_line2, city, region, postal_code, address_country)
  values (p_entity, v_code, btrim(p ->> 'name'), nullif(p ->> 'country', ''), nullif(p ->> 'country_code', ''), v_tz,
    nullif(p ->> 'time_format', ''), nullif(p ->> 'date_format', ''),
    coalesce((p ->> 'day_start_hour')::int, 4), coalesce((p ->> 'token_start')::int, 1),
    nullif(p ->> 'address_line1', ''), nullif(p ->> 'address_line2', ''), nullif(p ->> 'city', ''),
    nullif(p ->> 'region', ''), nullif(p ->> 'postal_code', ''),
    coalesce(nullif(p ->> 'address_country', ''), e.default_country))
  returning id into v_id;
  insert into public.halls (entity_id, location_id, name, seats, is_default) values (p_entity, v_id, null, 30, true);
  return v_id;
end;
$$;

-- Locations made before this migration get their default hall too.
insert into public.halls (entity_id, location_id, name, seats, is_default)
select l.entity_id, l.id, null, 30, true from public.locations l
where not exists (select 1 from public.halls h where h.location_id = l.id and h.is_default and h.deleted_at is null);

-- ---------------------------------------------------------------- halls
create or replace function public.save_hall(p_client_event_id uuid, p_location_id uuid, p_hall_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('halls.manage');
  v_prior jsonb;
  v_id uuid := p_hall_id;
  v_name text := nullif(btrim(coalesce(p ->> 'name', '')), '');
  v_seats int;
begin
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
  return private.receipt_put(v_entity, p_client_event_id, 'save_hall', jsonb_build_object('id', v_id));
end;
$$;

create or replace function public.delete_hall(p_client_event_id uuid, p_hall_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('halls.manage'); v_prior jsonb; v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_hall');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.record_location('halls', p_hall_id);
  if exists (select 1 from public.halls where id = p_hall_id and is_default) then perform private.fail('hall_is_default'); end if;
  if exists (select 1 from public.counters where default_hall_id = p_hall_id and deleted_at is null) then perform private.fail('hall_in_use'); end if;
  update public.halls set deleted_at = now() where id = p_hall_id;
  delete from public.user_halls where hall_id = p_hall_id;
  perform private.audit(v_entity, 'halls.deleted', 'hall', p_hall_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_hall', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- counters
-- p: name, type (create only), number (optional), default_hall_id, call_by, user_ids (who may work here).
create or replace function public.save_counter(p_client_event_id uuid, p_location_id uuid, p_counter_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('counters.manage');
  v_prior jsonb;
  v_id uuid := p_counter_id;
  v_type text;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_number int;
  v_hall uuid := nullif(p ->> 'default_hall_id', '')::uuid;
  v_call_by text := coalesce(nullif(p ->> 'call_by', ''), 'both');
  v_users uuid[];
  v_queue uuid;
begin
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
    update public.counters set name = v_name, number = v_number, default_hall_id = coalesce(v_hall, default_hall_id), call_by = v_call_by
    where id = v_id;
    update public.queues q set name = v_name from public.queue_counters qc where qc.queue_id = q.id and qc.counter_id = v_id;
    perform private.audit(v_entity, 'counters.updated', 'counter', v_id::text,
      jsonb_build_object('name', v_name, 'number', v_number, 'default_hall_id', v_hall, 'call_by', v_call_by), p_location_id);
  end if;
  if v_type <> 'service' and v_call_by <> 'both' then
    update public.counters set call_by = 'both' where id = v_id;
  end if;

  if v_users is not null then
    delete from public.user_counters where counter_id = v_id and not (user_id = any (v_users));
    insert into public.user_counters (entity_id, user_id, counter_id)
    select v_entity, u, v_id from unnest(v_users) u on conflict do nothing;
    perform private.audit(v_entity, 'counters.staff_set', 'counter', v_id::text, jsonb_build_object('user_ids', to_jsonb(v_users)), p_location_id);
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'save_counter', jsonb_build_object('id', v_id));
end;
$$;

create or replace function public.delete_counter(p_client_event_id uuid, p_counter_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('counters.manage'); v_prior jsonb; v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_counter');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.record_location('counters', p_counter_id);
  update public.counters set deleted_at = now() where id = p_counter_id;
  update public.queues q set deleted_at = now() from public.queue_counters qc where qc.queue_id = q.id and qc.counter_id = p_counter_id;
  delete from public.user_counters where counter_id = p_counter_id;
  delete from public.display_counters where counter_id = p_counter_id;
  delete from public.pipeline_entry_counters where counter_id = p_counter_id;
  perform private.audit(v_entity, 'counters.deleted', 'counter', p_counter_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_counter', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- staff assignments
-- Replaces a user's counter and hall assignments at the given location only.
create or replace function public.set_user_assignments(p_client_event_id uuid, p_user_id uuid, p_location_id uuid,
  p_counter_ids uuid[], p_hall_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('users.edit'); v_prior jsonb;
begin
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
end;
$$;

-- The counters the caller may work at a location today (03 §1.5): those assigned to them,
-- plus every counter with no assignment list. Used by the counter picker after sign-in.
create or replace function public.my_counters(p_location_id uuid)
returns table (id uuid, name text, number int, type text, assigned boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_location(p_location_id);
  return query
  select c.id, c.name, c.number, c.type,
    exists (select 1 from public.user_counters uc where uc.counter_id = c.id and uc.user_id = (select auth.uid()))
  from public.counters c
  where c.location_id = p_location_id and c.deleted_at is null
    and (exists (select 1 from public.user_counters uc where uc.counter_id = c.id and uc.user_id = (select auth.uid()))
         or not exists (select 1 from public.user_counters uc where uc.counter_id = c.id))
  order by c.number;
end;
$$;

-- ---------------------------------------------------------------- providers
-- p: name, target_minutes, display_prefix, user_id, location_ids.
create or replace function public.save_provider(p_client_event_id uuid, p_provider_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('providers.manage');
  v_prior jsonb;
  v_id uuid := p_provider_id;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_target int;
  v_prefix text := nullif(upper(btrim(coalesce(p ->> 'display_prefix', ''))), '');
  v_user uuid := nullif(p ->> 'user_id', '')::uuid;
  v_locs uuid[];
  v_old_locs uuid[];
begin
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
end;
$$;

create or replace function public.delete_provider(p_client_event_id uuid, p_provider_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('providers.manage'); v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_provider');
  if v_prior is not null then return v_prior; end if;
  if not exists (select 1 from public.providers where id = p_provider_id and entity_id = v_entity and deleted_at is null) then perform private.fail('not_found'); end if;
  perform private.require_locations(array(select location_id from public.provider_locations where provider_id = p_provider_id));
  update public.providers set deleted_at = now(), user_id = null where id = p_provider_id;
  perform private.audit(v_entity, 'providers.deleted', 'provider', p_provider_id::text, '{}');
  return private.receipt_put(v_entity, p_client_event_id, 'delete_provider', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- pipelines
-- p: name, capacity, stages [{name, counter_id}] (2 to 5, the last is the done stage), entry_counter_ids.
create or replace function public.save_pipeline(p_client_event_id uuid, p_location_id uuid, p_pipeline_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('pipelines.manage');
  v_prior jsonb;
  v_id uuid := p_pipeline_id;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_capacity int := nullif(p ->> 'capacity', '')::int;
  v_stages jsonb := coalesce(p -> 'stages', '[]');
  v_n int := jsonb_array_length(coalesce(p -> 'stages', '[]'));
  v_entry uuid[];
  v_version int;
  v_version_id uuid;
  v_old jsonb;
  v_new jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_pipeline');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  if char_length(v_name) not between 1 and 60 then perform private.fail('invalid_name'); end if;
  if v_capacity is not null and v_capacity not between 1 and 9999 then perform private.fail('invalid_capacity'); end if;
  if v_n not between 2 and 5 then perform private.fail('invalid_stage_count'); end if;
  if exists (select 1 from jsonb_array_elements(v_stages) s where char_length(btrim(coalesce(s ->> 'name', ''))) not between 1 and 40) then
    perform private.fail('invalid_stage_name');
  end if;
  perform private.require_counters_at(p_location_id,
    array(select (s ->> 'counter_id')::uuid from jsonb_array_elements(v_stages) s where nullif(s ->> 'counter_id', '') is not null));
  select coalesce(array_agg(x::uuid), '{}') into v_entry from jsonb_array_elements_text(coalesce(p -> 'entry_counter_ids', '[]')) x;
  perform private.require_counters_at(p_location_id, v_entry, array['front_desk', 'service', 'touchpoint', 'pipeline']);
  v_new := (select jsonb_agg(jsonb_build_object('name', btrim(s ->> 'name'), 'counter_id', nullif(s ->> 'counter_id', '')) order by o)
            from jsonb_array_elements(v_stages) with ordinality as t(s, o));

  if v_id is null then
    insert into public.pipelines (entity_id, location_id, name, capacity, current_version)
    values (v_entity, p_location_id, v_name, v_capacity, 1) returning id into v_id;
    v_version := 1;
  else
    if private.record_location('pipelines', v_id) <> p_location_id then perform private.fail('not_found'); end if;
    select current_version into v_version from public.pipelines where id = v_id for update;
    select jsonb_agg(jsonb_build_object('name', s.name, 'counter_id', s.counter_id) order by s.position) into v_old
    from public.pipeline_stages s join public.pipeline_versions v on v.id = s.pipeline_version_id
    where v.pipeline_id = v_id and v.version = v_version;
    -- Any change to the stage list writes a new version; earlier versions stay untouched (D-0028).
    if v_old is distinct from v_new then v_version := v_version + 1; end if;
    update public.pipelines set name = v_name, capacity = v_capacity, current_version = v_version where id = v_id;
  end if;

  if not exists (select 1 from public.pipeline_versions where pipeline_id = v_id and version = v_version) then
    insert into public.pipeline_versions (entity_id, pipeline_id, version) values (v_entity, v_id, v_version) returning id into v_version_id;
    insert into public.pipeline_stages (entity_id, pipeline_version_id, position, name, counter_id, is_done)
    select v_entity, v_version_id, o::int, btrim(s ->> 'name'), nullif(s ->> 'counter_id', '')::uuid, o = v_n
    from jsonb_array_elements(v_stages) with ordinality as t(s, o);
  end if;

  delete from public.pipeline_entry_counters where pipeline_id = v_id and not (counter_id = any (v_entry));
  insert into public.pipeline_entry_counters (entity_id, pipeline_id, counter_id) select v_entity, v_id, c from unnest(v_entry) c on conflict do nothing;
  perform private.audit(v_entity, case when p_pipeline_id is null then 'pipelines.created' else 'pipelines.updated' end, 'pipeline', v_id::text,
    jsonb_build_object('name', v_name, 'capacity', v_capacity, 'version', v_version, 'stages', v_new, 'entry_counter_ids', to_jsonb(v_entry)), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'save_pipeline', jsonb_build_object('id', v_id, 'version', v_version));
end;
$$;

create or replace function public.delete_pipeline(p_client_event_id uuid, p_pipeline_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('pipelines.manage'); v_prior jsonb; v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_pipeline');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.record_location('pipelines', p_pipeline_id);
  update public.pipelines set deleted_at = now() where id = p_pipeline_id;
  delete from public.pipeline_entry_counters where pipeline_id = p_pipeline_id;
  perform private.audit(v_entity, 'pipelines.deleted', 'pipeline', p_pipeline_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_pipeline', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- displays
-- p: name, layout, privacy, voice_languages, voice_repeat, hide_first_stage, counter_ids.
create or replace function public.save_display(p_client_event_id uuid, p_location_id uuid, p_display_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('displays.manage');
  v_prior jsonb;
  v_id uuid := p_display_id;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_layout text := coalesce(nullif(p ->> 'layout', ''), 'calls_next_five');
  v_privacy text := coalesce(nullif(p ->> 'privacy', ''), 'tokens_only');
  v_langs text[] := case when jsonb_typeof(p -> 'voice_languages') = 'array' then array(select jsonb_array_elements_text(p -> 'voice_languages')) end;
  v_repeat int := coalesce(nullif(p ->> 'voice_repeat', '')::int, 1);
  v_hide boolean := coalesce((p ->> 'hide_first_stage')::boolean, false);
  v_counters uuid[];
  v_old_privacy text;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_display');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  if char_length(v_name) not between 1 and 60 then perform private.fail('invalid_name'); end if;
  if v_layout not in ('calls_next_five', 'columns_per_counter', 'calls_only', 'pipeline_board') then perform private.fail('invalid_layout'); end if;
  if v_privacy not in ('tokens_only', 'masked_names') then perform private.fail('invalid_privacy'); end if;
  if v_repeat not between 1 and 3 then perform private.fail('invalid_voice_repeat'); end if;
  if v_langs is not null and exists (select 1 from unnest(v_langs) l where l !~ '^[a-z]{2}$') then perform private.fail('invalid_language'); end if;
  select coalesce(array_agg(x::uuid), '{}') into v_counters from jsonb_array_elements_text(coalesce(p -> 'counter_ids', '[]')) x;
  perform private.require_counters_at(p_location_id, v_counters);
  if v_id is null then
    insert into public.displays (entity_id, location_id, name, layout, privacy, voice_languages, voice_repeat, hide_first_stage)
    values (v_entity, p_location_id, v_name, v_layout, v_privacy, v_langs, v_repeat, v_hide) returning id into v_id;
  else
    if private.record_location('displays', v_id) <> p_location_id then perform private.fail('not_found'); end if;
    select privacy into v_old_privacy from public.displays where id = v_id;
    update public.displays set name = v_name, layout = v_layout, privacy = v_privacy, voice_languages = v_langs,
      voice_repeat = v_repeat, hide_first_stage = v_hide where id = v_id;
  end if;
  delete from public.display_counters where display_id = v_id and not (counter_id = any (v_counters));
  insert into public.display_counters (entity_id, display_id, counter_id) select v_entity, v_id, c from unnest(v_counters) c on conflict do nothing;
  perform private.audit(v_entity, case when p_display_id is null then 'displays.created' else 'displays.updated' end, 'display', v_id::text,
    jsonb_build_object('name', v_name, 'layout', v_layout, 'privacy', v_privacy, 'privacy_before', v_old_privacy, 'voice_languages', to_jsonb(v_langs),
      'voice_repeat', v_repeat, 'hide_first_stage', v_hide, 'counter_ids', to_jsonb(v_counters)), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'save_display', jsonb_build_object('id', v_id));
end;
$$;

create or replace function public.delete_display(p_client_event_id uuid, p_display_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('displays.manage'); v_prior jsonb; v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_display');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.record_location('displays', p_display_id);
  update public.displays set deleted_at = now(), secret_hash = null where id = p_display_id;
  delete from public.display_counters where display_id = p_display_id;
  perform private.audit(v_entity, 'displays.deleted', 'display', p_display_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_display', jsonb_build_object('ok', true));
end;
$$;

-- Pairing step 1 (TV, through the server route): the TV makes its own long random secret
-- and sends only its SHA-256. It gets a 6-digit code to show, valid 15 minutes.
create or replace function public.display_pair_start(p_secret text, p_device_hash text, p_ip inet)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_code text; v_try int := 0;
begin
  perform private.check_server_secret(p_secret);
  if p_device_hash is null or p_device_hash !~ '^[0-9a-f]{64}$' then perform private.fail('invalid_device'); end if;
  if not private.rate_hit('pair:' || coalesce(host(p_ip), 'none'), 10, interval '1 hour') then perform private.fail('rate_limited'); end if;
  delete from private.display_pairings where expires_at < now() - interval '1 day';
  loop
    v_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
    exit when not exists (select 1 from private.display_pairings
      where code_hash = encode(extensions.digest(v_code, 'sha256'), 'hex') and confirmed_at is null and expires_at > now());
    v_try := v_try + 1;
    if v_try > 20 then perform private.fail('try_again'); end if;
  end loop;
  insert into private.display_pairings (code_hash, device_hash, ip)
  values (encode(extensions.digest(v_code, 'sha256'), 'hex'), p_device_hash, p_ip);
  return jsonb_build_object('code', v_code, 'expires_in_seconds', 900);
end;
$$;

-- Pairing step 2 (admin in Settings, Displays): the code binds the waiting TV to a display.
create or replace function public.display_pair_confirm(p_client_event_id uuid, p_display_id uuid, p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('displays.manage'); v_prior jsonb; v_loc uuid; v_pair private.display_pairings;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'display_pair_confirm');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.record_location('displays', p_display_id);
  if not private.rate_hit('pair_confirm:' || (select auth.uid())::text, 10, interval '15 minutes') then perform private.fail('rate_limited'); end if;
  select * into v_pair from private.display_pairings
  where code_hash = encode(extensions.digest(btrim(coalesce(p_code, '')), 'sha256'), 'hex') and confirmed_at is null and expires_at > now()
  order by created_at desc limit 1 for update;
  if v_pair.id is null then perform private.fail('invalid_pairing_code'); end if;
  update private.display_pairings set entity_id = v_entity, confirmed_display_id = p_display_id, confirmed_at = now() where id = v_pair.id;
  update public.displays set secret_hash = v_pair.device_hash, paired_at = now(), last_heartbeat_at = null where id = p_display_id;
  perform private.audit(v_entity, 'displays.paired', 'display', p_display_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'display_pair_confirm', jsonb_build_object('ok', true));
end;
$$;

-- Unpairing revokes the device secret at once (03 §12).
create or replace function public.display_unpair(p_client_event_id uuid, p_display_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('displays.manage'); v_prior jsonb; v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'display_unpair');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.record_location('displays', p_display_id);
  update public.displays set secret_hash = null, paired_at = null where id = p_display_id;
  perform private.audit(v_entity, 'displays.unpaired', 'display', p_display_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'display_unpair', jsonb_build_object('ok', true));
end;
$$;

-- The display a device secret belongs to, or null. Organisation must be active.
create or replace function private.display_for_secret(p_device_secret text)
returns public.displays
language sql
stable
security definer
set search_path = ''
as $$
  select d.* from public.displays d join public.entities e on e.id = d.entity_id and e.status = 'active'
  where d.secret_hash = encode(extensions.digest(coalesce(p_device_secret, ''), 'sha256'), 'hex') and d.deleted_at is null
$$;

-- Feed (stub until phase 7): which display this is and its layout. Token numbers only.
create or replace function public.display_feed(p_secret text, p_device_secret text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare d public.displays;
begin
  perform private.check_server_secret(p_secret);
  d := private.display_for_secret(p_device_secret);
  if d.id is null then return jsonb_build_object('paired', false); end if;
  return jsonb_build_object('paired', true, 'display_id', d.id, 'name', d.name, 'layout', d.layout, 'calls', '[]'::jsonb, 'next', '[]'::jsonb);
end;
$$;

create or replace function public.display_heartbeat(p_secret text, p_device_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare d public.displays;
begin
  perform private.check_server_secret(p_secret);
  d := private.display_for_secret(p_device_secret);
  if d.id is null then return jsonb_build_object('paired', false); end if;
  update public.displays set last_heartbeat_at = now() where id = d.id;
  return jsonb_build_object('paired', true);
end;
$$;

-- ---------------------------------------------------------------- booking links
-- p: label, provider_id (null = whole branch), active.
create or replace function public.save_booking_link(p_client_event_id uuid, p_location_id uuid, p_link_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('booking_links.manage');
  v_prior jsonb;
  v_id uuid := p_link_id;
  v_label text := btrim(coalesce(p ->> 'label', ''));
  v_provider uuid := nullif(p ->> 'provider_id', '')::uuid;
  v_active boolean := coalesce((p ->> 'active')::boolean, false);
  v_code text;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_booking_link');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  if char_length(v_label) not between 1 and 60 then perform private.fail('invalid_name'); end if;
  if v_provider is not null and not exists (select 1 from public.provider_locations pl join public.providers pr on pr.id = pl.provider_id
      where pl.provider_id = v_provider and pl.location_id = p_location_id and pr.deleted_at is null) then
    perform private.fail('invalid_provider');
  end if;
  if v_id is null then
    loop
      v_code := private.random_code(5);
      exit when not exists (select 1 from public.booking_links where code = v_code);
    end loop;
    insert into public.booking_links (entity_id, location_id, provider_id, label, code, active)
    values (v_entity, p_location_id, v_provider, v_label, v_code, v_active) returning id into v_id;
  else
    if private.record_location('booking_links', v_id) <> p_location_id then perform private.fail('not_found'); end if;
    update public.booking_links set label = v_label, provider_id = v_provider, active = v_active where id = v_id returning code into v_code;
  end if;
  perform private.audit(v_entity, case when p_link_id is null then 'booking_links.created' else 'booking_links.updated' end, 'booking_link', v_id::text,
    jsonb_build_object('label', v_label, 'provider_id', v_provider, 'active', v_active), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'save_booking_link', jsonb_build_object('id', v_id, 'code', v_code));
end;
$$;

create or replace function public.delete_booking_link(p_client_event_id uuid, p_link_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('booking_links.manage'); v_prior jsonb; v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_booking_link');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.record_location('booking_links', p_link_id);
  update public.booking_links set deleted_at = now(), active = false where id = p_link_id;
  perform private.audit(v_entity, 'booking_links.deleted', 'booking_link', p_link_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_booking_link', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- tags
create or replace function public.save_tag(p_client_event_id uuid, p_tag_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('tags.manage');
  v_prior jsonb;
  v_id uuid := p_tag_id;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_colour text := coalesce(nullif(p ->> 'colour', ''), 'grey');
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_tag');
  if v_prior is not null then return v_prior; end if;
  if char_length(v_name) not between 1 and 30 then perform private.fail('invalid_name'); end if;
  if v_colour not in ('grey', 'blue', 'green', 'amber', 'red', 'purple', 'teal', 'pink') then perform private.fail('invalid_colour'); end if;
  if exists (select 1 from public.tags where entity_id = v_entity and lower(name) = lower(v_name) and deleted_at is null and id is distinct from v_id) then
    perform private.fail('tag_name_taken');
  end if;
  if v_id is null then
    insert into public.tags (entity_id, name, colour) values (v_entity, v_name, v_colour) returning id into v_id;
  else
    update public.tags set name = v_name, colour = v_colour where id = v_id and entity_id = v_entity and deleted_at is null;
    if not found then perform private.fail('not_found'); end if;
  end if;
  perform private.audit(v_entity, case when p_tag_id is null then 'tags.created' else 'tags.updated' end, 'tag', v_id::text,
    jsonb_build_object('name', v_name, 'colour', v_colour));
  return private.receipt_put(v_entity, p_client_event_id, 'save_tag', jsonb_build_object('id', v_id));
end;
$$;

create or replace function public.delete_tag(p_client_event_id uuid, p_tag_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('tags.manage'); v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_tag');
  if v_prior is not null then return v_prior; end if;
  update public.tags set deleted_at = now() where id = p_tag_id and entity_id = v_entity and deleted_at is null;
  if not found then perform private.fail('not_found'); end if;
  perform private.audit(v_entity, 'tags.deleted', 'tag', p_tag_id::text, '{}');
  return private.receipt_put(v_entity, p_client_event_id, 'delete_tag', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- grants
grant execute on function
  public.save_hall(uuid, uuid, uuid, jsonb), public.delete_hall(uuid, uuid),
  public.save_counter(uuid, uuid, uuid, jsonb), public.delete_counter(uuid, uuid),
  public.set_user_assignments(uuid, uuid, uuid, uuid[], uuid[]), public.my_counters(uuid),
  public.save_provider(uuid, uuid, jsonb), public.delete_provider(uuid, uuid),
  public.save_pipeline(uuid, uuid, uuid, jsonb), public.delete_pipeline(uuid, uuid),
  public.save_display(uuid, uuid, uuid, jsonb), public.delete_display(uuid, uuid),
  public.display_pair_confirm(uuid, uuid, text), public.display_unpair(uuid, uuid),
  public.save_booking_link(uuid, uuid, uuid, jsonb), public.delete_booking_link(uuid, uuid),
  public.save_tag(uuid, uuid, jsonb), public.delete_tag(uuid, uuid)
to authenticated;
-- Device functions are reached only through the server routes, which hold the server secret.
grant execute on function public.display_pair_start(text, text, inet), public.display_feed(text, text),
  public.display_heartbeat(text, text) to anon, authenticated;
