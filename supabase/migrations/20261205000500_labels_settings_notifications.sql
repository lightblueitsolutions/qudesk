-- Labels (02 §5), settings (05 §4), staff notifications (07 §3.9), and the shared helpers
-- every write function uses: caller checks, idempotency receipts.

-- ---------------------------------------------------------------- write helpers
-- The caller's organisation, or a QD:not_signed_in error.
create or replace function private.require_entity()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v uuid := (select private.current_entity_id());
begin
  if v is null then perform private.fail('not_signed_in'); end if;
  return v;
end;
$$;

create or replace function private.require_permission(p_key text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v uuid := private.require_entity();
begin
  if not private.has_permission(p_key) then perform private.fail('forbidden', p_key); end if;
  return v;
end;
$$;

-- The location must belong to the caller's organisation and be one of their locations.
create or replace function private.require_location(p_location uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v uuid := private.require_entity();
begin
  if p_location is null or not (p_location = any (private.my_location_ids())) then
    perform private.fail('location_forbidden');
  end if;
  return v;
end;
$$;

-- Idempotency: every write carries a client_event_id. A retried press returns the first
-- result instead of acting twice (06 §2).
create table private.action_receipts (
  entity_id uuid not null,
  client_event_id uuid not null,
  action text not null,
  result jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (entity_id, client_event_id)
);
alter table private.action_receipts enable row level security;
create index action_receipts_created_idx on private.action_receipts (created_at);

-- Returns the stored result for a retried client_event_id, or null for a new one.
-- Takes a transaction lock on the id so two concurrent retries cannot both act.
create or replace function private.receipt_get(p_entity uuid, p_client_event_id uuid, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v jsonb; v_action text;
begin
  if p_client_event_id is null then perform private.fail('client_event_id_required'); end if;
  perform pg_advisory_xact_lock(hashtextextended('qd_receipt:' || p_client_event_id::text, 0));
  select r.result, r.action into v, v_action from private.action_receipts r
    where r.entity_id = coalesce(p_entity, '00000000-0000-0000-0000-000000000000') and r.client_event_id = p_client_event_id;
  if v_action is not null and v_action <> p_action then perform private.fail('client_event_id_reused'); end if;
  return v;
end;
$$;

create or replace function private.receipt_put(p_entity uuid, p_client_event_id uuid, p_action text, p_result jsonb)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  insert into private.action_receipts (entity_id, client_event_id, action, result)
  values (coalesce(p_entity, '00000000-0000-0000-0000-000000000000'), p_client_event_id, p_action, coalesce(p_result, '{}'::jsonb))
  on conflict do nothing;
  select coalesce(p_result, '{}'::jsonb);
$$;

-- ---------------------------------------------------------------- labels
-- entity_id null = the shipped pack; location_id null = organisation level.
-- Resolution: location → organisation → pack (02 §5.2).
create table public.labels (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid references public.entities (id),
  location_id uuid references public.locations (id),
  pack text not null default 'generic' check (pack = 'generic'),
  key text not null check (key ~ '^[a-z_]+(\.[a-z_]+)?$'),
  language text not null default 'en' check (language ~ '^[a-z]{2}$'),
  singular text not null check (char_length(btrim(singular)) between 1 and 40),
  plural text not null check (char_length(btrim(plural)) between 1 and 40),
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (location_id is null or entity_id is not null)
);
create unique index labels_uq on public.labels (
  coalesce(entity_id, '00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid), pack, key, language);
create index labels_entity_idx on public.labels (entity_id, location_id);
create trigger labels_updated_at before update on public.labels
  for each row execute function private.set_updated_at();
alter table public.labels enable row level security;
create policy labels_read on public.labels
  for select to authenticated
  using (entity_id is null or entity_id = (select private.current_entity_id()));
grant select on public.labels to authenticated;

create or replace function public.set_label(
  p_client_event_id uuid, p_location_id uuid, p_key text, p_singular text, p_plural text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('labels.manage');
  v_prior jsonb;
  v_old record;
  v_single text := btrim(coalesce(p_singular, ''));
  v_plural text := btrim(coalesce(p_plural, ''));
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_label');
  if v_prior is not null then return v_prior; end if;
  if p_location_id is not null then perform private.require_location(p_location_id); end if;
  if not exists (select 1 from public.labels l where l.entity_id is null and l.key = p_key) then
    perform private.fail('unknown_label', p_key);
  end if;
  if char_length(v_single) not between 1 and 40 or char_length(v_plural) not between 1 and 40 then
    perform private.fail('invalid_label');
  end if;

  select l.singular, l.plural into v_old from public.labels l
    where l.entity_id = v_entity and l.location_id is not distinct from p_location_id and l.key = p_key and l.language = 'en';
  insert into public.labels (entity_id, location_id, key, singular, plural, updated_by)
  values (v_entity, p_location_id, p_key, v_single, v_plural, (select auth.uid()))
  on conflict (coalesce(entity_id, '00000000-0000-0000-0000-000000000000'::uuid),
               coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid), pack, key, language)
  do update set singular = excluded.singular, plural = excluded.plural, updated_by = excluded.updated_by;

  perform private.audit(v_entity, 'labels.updated', 'label', p_key,
    jsonb_build_object('location_id', p_location_id,
      'before', case when v_old is null then null else jsonb_build_object('singular', v_old.singular, 'plural', v_old.plural) end,
      'after', jsonb_build_object('singular', v_single, 'plural', v_plural)), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'set_label', jsonb_build_object('ok', true));
end;
$$;

-- "Reset to pack": removes the override at that level.
create or replace function public.reset_label(p_client_event_id uuid, p_location_id uuid, p_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('labels.manage'); v_prior jsonb; v_n int;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'reset_label');
  if v_prior is not null then return v_prior; end if;
  if p_location_id is not null then perform private.require_location(p_location_id); end if;
  delete from public.labels l
    where l.entity_id = v_entity and l.location_id is not distinct from p_location_id and l.key = p_key;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    perform private.audit(v_entity, 'labels.reset', 'label', p_key, jsonb_build_object('location_id', p_location_id), p_location_id);
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'reset_label', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- settings
create table public.setting_definitions (
  key text primary key check (key ~ '^[a-z_]+(\.[a-z_0-9]+)+$'),
  ref text not null,
  type jsonb not null,
  default_value jsonb,
  levels text[] not null,
  fixed boolean not null default false,
  needs_connection boolean not null default false,
  permission text not null references public.permission_catalogue (key),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.setting_definitions enable row level security;
create policy setting_definitions_read on public.setting_definitions for select to authenticated using (true);
grant select on public.setting_definitions to authenticated;

create table public.settings (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  level text not null check (level in ('organisation', 'location', 'role', 'user', 'shift', 'counter', 'display', 'pipeline', 'hall', 'provider', 'booking_link')),
  scope_id uuid, -- null for organisation level
  key text not null references public.setting_definitions (key),
  value jsonb not null,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((level = 'organisation') = (scope_id is null))
);
create unique index settings_uq on public.settings (entity_id, level,
  coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid), key);
create index settings_entity_key_idx on public.settings (entity_id, key);
create trigger settings_updated_at before update on public.settings
  for each row execute function private.set_updated_at();
alter table public.settings enable row level security;
create policy settings_read on public.settings
  for select to authenticated
  using (entity_id = (select private.current_entity_id())
         and (level <> 'location' or (select private.is_super_admin())
              or scope_id = any ((select private.my_location_ids())::uuid[])));
grant select on public.settings to authenticated;

-- Tables that hold each setting level's records. A level whose table does not exist yet
-- (built in a later phase) is refused.
create or replace function private.setting_scope_ok(p_entity uuid, p_level text, p_scope uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_table text := case p_level
    when 'location' then 'locations' when 'role' then 'roles' when 'user' then 'users'
    when 'shift' then 'shifts' when 'counter' then 'counters' when 'display' then 'displays'
    when 'pipeline' then 'pipelines' when 'hall' then 'halls' when 'provider' then 'providers'
    when 'booking_link' then 'booking_links' end;
  v_loc uuid;
  v_has_loc boolean;
  v_ok boolean;
begin
  if p_level = 'organisation' then return p_scope is null; end if;
  if v_table is null or p_scope is null or to_regclass('public.' || v_table) is null then return false; end if;
  if p_level = 'location' then
    return p_scope = any (private.my_location_ids());
  end if;
  execute format('select exists (select 1 from public.%I where id = $1 and entity_id = $2)', v_table)
    into v_ok using p_scope, p_entity;
  if not v_ok then return false; end if;
  select exists (select 1 from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = v_table and c.column_name = 'location_id') into v_has_loc;
  if v_has_loc then
    execute format('select location_id from public.%I where id = $1', v_table) into v_loc using p_scope;
    return v_loc is null or v_loc = any (private.my_location_ids());
  end if;
  return true;
end;
$$;

-- True once the organisation has an active SMS or WhatsApp connection (built in phase 8).
create or replace function private.has_messaging_connection(p_entity uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v boolean := false;
begin
  if to_regclass('public.messaging_connections') is not null then
    execute 'select exists (select 1 from public.messaging_connections where entity_id = $1 and status = ''active'')'
      into v using p_entity;
  end if;
  return v;
end;
$$;

-- Validates a value against the registry type; raises QD:invalid_setting.
create or replace function private.validate_setting_value(p_type jsonb, p_value jsonb)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare v_kind text := p_type ->> 'kind';
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then return; end if; -- null = "not set / off"
  if v_kind = 'boolean' and jsonb_typeof(p_value) = 'boolean' then return; end if;
  if v_kind = 'integer' and jsonb_typeof(p_value) = 'number'
     and (p_value #>> '{}')::numeric = trunc((p_value #>> '{}')::numeric)
     and (p_value #>> '{}')::numeric between (p_type ->> 'min')::numeric and (p_type ->> 'max')::numeric then return; end if;
  if v_kind = 'enum' and jsonb_typeof(p_value) = 'string' and (p_type -> 'options') ? (p_value #>> '{}') then return; end if;
  if v_kind in ('text', 'template') and jsonb_typeof(p_value) = 'string'
     and char_length(p_value #>> '{}') <= (p_type ->> 'maxLength')::int then return; end if;
  if v_kind = 'json' and pg_column_size(p_value) <= 16384 then return; end if;
  perform private.fail('invalid_setting');
end;
$$;

create or replace function public.set_setting(
  p_client_event_id uuid, p_level text, p_scope_id uuid, p_key text, p_value jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_entity();
  v_def public.setting_definitions;
  v_prior jsonb;
  v_old jsonb;
  v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_setting');
  if v_prior is not null then return v_prior; end if;
  select * into v_def from public.setting_definitions d where d.key = p_key;
  if v_def.key is null then perform private.fail('unknown_setting', p_key); end if;
  if v_def.fixed or not (p_level = any (v_def.levels)) then perform private.fail('setting_level_not_allowed', p_key); end if;
  if not private.has_permission(v_def.permission) then perform private.fail('forbidden', v_def.permission); end if;
  if not private.setting_scope_ok(v_entity, p_level, p_scope_id) then perform private.fail('scope_forbidden'); end if;
  perform private.validate_setting_value(v_def.type, p_value);
  if v_def.needs_connection and p_value = 'true'::jsonb and not private.has_messaging_connection(v_entity) then
    perform private.fail('needs_connection', p_key);
  end if;

  select s.value into v_old from public.settings s
    where s.entity_id = v_entity and s.level = p_level and s.scope_id is not distinct from p_scope_id and s.key = p_key;
  insert into public.settings (entity_id, level, scope_id, key, value, updated_by)
  values (v_entity, p_level, p_scope_id, p_key, coalesce(p_value, 'null'::jsonb), (select auth.uid()))
  on conflict (entity_id, level, coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid), key)
  do update set value = excluded.value, updated_by = excluded.updated_by;

  v_loc := case when p_level = 'location' then p_scope_id end;
  perform private.audit(v_entity, 'settings.updated', 'setting', p_key,
    jsonb_build_object('level', p_level, 'scope_id', p_scope_id, 'before', v_old, 'after', p_value), v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'set_setting', jsonb_build_object('ok', true));
end;
$$;

-- Removes a stored value so the level inherits again.
create or replace function public.reset_setting(p_client_event_id uuid, p_level text, p_scope_id uuid, p_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_entity();
  v_def public.setting_definitions;
  v_prior jsonb;
  v_old jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'reset_setting');
  if v_prior is not null then return v_prior; end if;
  select * into v_def from public.setting_definitions d where d.key = p_key;
  if v_def.key is null then perform private.fail('unknown_setting', p_key); end if;
  if not private.has_permission(v_def.permission) then perform private.fail('forbidden', v_def.permission); end if;
  if not private.setting_scope_ok(v_entity, p_level, p_scope_id) then perform private.fail('scope_forbidden'); end if;
  delete from public.settings s
    where s.entity_id = v_entity and s.level = p_level and s.scope_id is not distinct from p_scope_id and s.key = p_key
    returning s.value into v_old;
  if v_old is not null then
    perform private.audit(v_entity, 'settings.reset', 'setting', p_key,
      jsonb_build_object('level', p_level, 'scope_id', p_scope_id, 'before', v_old),
      case when p_level = 'location' then p_scope_id end);
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'reset_setting', jsonb_build_object('ok', true));
end;
$$;

-- Server-side resolution for functions: most specific scope first, then location, then
-- organisation, then the registry default.
create or replace function private.setting_value(
  p_entity uuid, p_key text, p_location uuid default null, p_level text default null, p_scope uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select s.value from public.settings s where p_level is not null and s.entity_id = p_entity
       and s.level = p_level and s.scope_id = p_scope and s.key = p_key),
    (select s.value from public.settings s where p_location is not null and s.entity_id = p_entity
       and s.level = 'location' and s.scope_id = p_location and s.key = p_key),
    (select s.value from public.settings s where s.entity_id = p_entity
       and s.level = 'organisation' and s.scope_id is null and s.key = p_key),
    (select d.default_value from public.setting_definitions d where d.key = p_key))
$$;

-- ---------------------------------------------------------------- notifications
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  user_id uuid not null references public.users (id),
  location_id uuid references public.locations (id),
  kind text not null check (kind ~ '^[a-z_]+(\.[a-z_]+)+$'),
  -- Text with label placeholders plus ids; never a visitor's name or phone.
  body jsonb not null,
  link text check (link ~ '^/[A-Za-z0-9/_?=&.-]*$'),
  read_at timestamptz,
  expires_at timestamptz not null default now() + interval '90 days',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index notifications_entity_user_idx on public.notifications (entity_id, user_id, created_at desc);
create index notifications_unread_idx on public.notifications (user_id) where read_at is null;
create index notifications_expiry_idx on public.notifications (expires_at);
create trigger notifications_updated_at before update on public.notifications
  for each row execute function private.set_updated_at();
alter table public.notifications enable row level security;
create policy notifications_own_read on public.notifications
  for select to authenticated
  using (entity_id = (select private.current_entity_id()) and user_id = (select auth.uid()));
grant select on public.notifications to authenticated;

-- The one dispatcher (07 §3.9): in-app always; other channels join it when configured.
-- Never raises: a failed notification must not break the action that caused it.
create or replace function private.notify(
  p_entity uuid, p_user_ids uuid[], p_kind text, p_body jsonb, p_link text default null, p_location uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_user uuid;
begin
  for v_user in
    select u.id from public.users u
    where u.id = any (p_user_ids) and u.entity_id = p_entity and u.status = 'active'
  loop
    begin
      insert into public.notifications (entity_id, user_id, location_id, kind, body, link)
      values (p_entity, v_user, p_location, p_kind, private.audit_scrub(p_body), p_link);
      perform realtime.send(jsonb_build_object('kind', 'notification'), 'notification', 'user:' || v_user::text, true);
    exception when others then
      raise warning 'notify failed for kind %: %', p_kind, sqlstate;
    end;
  end loop;
end;
$$;

-- Notifies every active user who holds a permission for a location (or the organisation).
create or replace function private.notify_permission(
  p_entity uuid, p_permission text, p_kind text, p_body jsonb, p_link text default null, p_location uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_ids uuid[];
begin
  select array_agg(distinct u.id) into v_ids
  from public.users u
  join public.roles r on r.id = u.role_id and r.deleted_at is null
  where u.entity_id = p_entity and u.status = 'active'
    and (r.tier = 1 or exists (select 1 from public.role_permissions rp where rp.role_id = r.id and rp.permission_key = p_permission))
    and (p_location is null or r.tier = 1
         or exists (select 1 from public.user_locations ul where ul.user_id = u.id and ul.location_id = p_location));
  if v_ids is not null then perform private.notify(p_entity, v_ids, p_kind, p_body, p_link, p_location); end if;
end;
$$;

create or replace function public.mark_notifications_read(p_ids uuid[] default null)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); v_n int;
begin
  update public.notifications n set read_at = now()
  where n.entity_id = v_entity and n.user_id = (select auth.uid()) and n.read_at is null
    and (p_ids is null or n.id = any (p_ids));
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

grant execute on function public.set_label(uuid, uuid, text, text, text), public.reset_label(uuid, uuid, text),
  public.set_setting(uuid, text, uuid, text, jsonb), public.reset_setting(uuid, text, uuid, text),
  public.mark_notifications_read(uuid[]) to authenticated;
