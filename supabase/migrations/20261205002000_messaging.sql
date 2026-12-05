-- Phase 8, part 1: messaging (03 §14, 06 §6). Connections with encrypted keys, templates
-- per kind and language, the outbox with its once-per-kind rule, consent and quiet hours,
-- the toggle guard on the server, and the automatic messages written in the same
-- transaction as the change that causes them.

-- ---------------------------------------------------------------- connections
-- encrypted_keys is AES-256-GCM ciphertext made by the server with a key that lives only
-- in the host's environment; the browser never reads it (column grants below).
create table public.messaging_connections (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  channel text not null check (channel in ('sms', 'whatsapp')),
  provider text not null check (provider in ('msg91', 'whatsapp_cloud', 'test')),
  encrypted_keys text not null check (char_length(encrypted_keys) between 20 and 8000),
  key_hint text not null check (char_length(key_hint) <= 40),
  sender_id text check (sender_id is null or char_length(sender_id) <= 40),
  status text not null default 'pending' check (status in ('pending', 'active', 'failed')),
  checklist jsonb not null default '{}'::jsonb,
  verified_at timestamptz,
  last_test_at timestamptz,
  last_error text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (entity_id, channel)
);
create index messaging_connections_entity_idx on public.messaging_connections (entity_id, channel);
create trigger messaging_connections_updated_at before update on public.messaging_connections for each row execute function private.set_updated_at();
alter table public.messaging_connections enable row level security;
create policy messaging_connections_read on public.messaging_connections for select to authenticated
  using (entity_id = (select private.current_entity_id()) and (select private.has_permission('messaging.manage')));
grant select (id, entity_id, channel, provider, key_hint, sender_id, status, checklist, verified_at, last_test_at, last_error, created_at, updated_at)
  on public.messaging_connections to authenticated;

create or replace function private.channel_active(p_entity uuid, p_channel text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.messaging_connections where entity_id = p_entity and channel = p_channel and status = 'active')
$$;

-- Saves (or replaces) a connection. The keys arrive already encrypted by the server action;
-- the connection stays pending until the server records a passing test.
create or replace function public.save_messaging_connection(p_client_event_id uuid, p_channel text, p_provider text,
  p_encrypted_keys text, p_key_hint text, p_sender_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('messaging.manage'); v_prior jsonb; v_id uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_messaging_connection');
  if v_prior is not null then return v_prior; end if;
  if p_channel not in ('sms', 'whatsapp') then perform private.fail('invalid_value'); end if;
  if not ((p_channel = 'sms' and p_provider in ('msg91', 'test')) or (p_channel = 'whatsapp' and p_provider in ('whatsapp_cloud', 'test'))) then
    perform private.fail('invalid_value');
  end if;
  insert into public.messaging_connections (entity_id, channel, provider, encrypted_keys, key_hint, sender_id, status, created_by)
  values (v_entity, p_channel, p_provider, p_encrypted_keys, left(coalesce(p_key_hint, ''), 40), nullif(btrim(coalesce(p_sender_id, '')), ''), 'pending', (select auth.uid()))
  on conflict (entity_id, channel) do update set provider = excluded.provider, encrypted_keys = excluded.encrypted_keys,
    key_hint = excluded.key_hint, sender_id = excluded.sender_id, status = 'pending', verified_at = null, last_error = null
  returning id into v_id;
  perform private.audit(v_entity, 'messaging.connection_saved', 'messaging_connection', v_id::text,
    jsonb_build_object('channel', p_channel, 'provider', p_provider), null);
  return private.receipt_put(v_entity, p_client_event_id, 'save_messaging_connection', jsonb_build_object('id', v_id));
end;
$$;

create or replace function public.delete_messaging_connection(p_client_event_id uuid, p_channel text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('messaging.manage'); v_prior jsonb; v_id uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_messaging_connection');
  if v_prior is not null then return v_prior; end if;
  delete from public.messaging_connections where entity_id = v_entity and channel = p_channel returning id into v_id;
  if v_id is null then perform private.fail('not_found'); end if;
  -- Nothing waits on a channel that no longer exists.
  update public.outbox set status = 'dropped', error = 'no_connection' where entity_id = v_entity and channel = p_channel and status = 'pending';
  perform private.audit(v_entity, 'messaging.connection_deleted', 'messaging_connection', v_id::text, jsonb_build_object('channel', p_channel), null);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_messaging_connection', jsonb_build_object('ok', true));
end;
$$;

-- The DLT / Meta checklist ticks (03 §14 Regulation).
create or replace function public.save_messaging_checklist(p_client_event_id uuid, p_channel text, p_checklist jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('messaging.manage'); v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_messaging_checklist');
  if v_prior is not null then return v_prior; end if;
  if jsonb_typeof(p_checklist) <> 'object' or pg_column_size(p_checklist) > 2000 then perform private.fail('invalid_value'); end if;
  update public.messaging_connections set checklist = p_checklist where entity_id = v_entity and channel = p_channel;
  if not found then perform private.fail('not_found'); end if;
  return private.receipt_put(v_entity, p_client_event_id, 'save_messaging_checklist', jsonb_build_object('ok', true));
end;
$$;

-- Server-only (server secret): the encrypted keys for a test or a send, and the test result.
create or replace function public.messaging_keys(p_secret text, p_entity uuid, p_channel text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare c public.messaging_connections;
begin
  perform private.check_server_secret(p_secret);
  select * into c from public.messaging_connections where entity_id = p_entity and channel = p_channel;
  if c.id is null then return null; end if;
  return jsonb_build_object('provider', c.provider, 'encrypted_keys', c.encrypted_keys, 'sender_id', c.sender_id, 'status', c.status);
end;
$$;

create or replace function public.messaging_test_result(p_secret text, p_entity uuid, p_channel text, p_ok boolean, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_server_secret(p_secret);
  update public.messaging_connections
  set status = case when p_ok then 'active' else 'failed' end, verified_at = case when p_ok then now() else verified_at end,
      last_test_at = now(), last_error = case when p_ok then null else left(p_error, 200) end
  where entity_id = p_entity and channel = p_channel;
  perform private.audit(p_entity, case when p_ok then 'messaging.connection_verified' else 'messaging.connection_failed' end,
    'messaging_connection', p_channel, jsonb_build_object('channel', p_channel), null);
end;
$$;

-- True once the organisation has an active SMS or WhatsApp connection.
create or replace function private.has_messaging_connection(p_entity uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.messaging_connections where entity_id = p_entity and status = 'active')
$$;

-- ---------------------------------------------------------------- the toggle guard
-- #57 message channels: {kind: "sms" | "whatsapp" | "off"}. Any channel without an active
-- connection is refused; #55 and #65 need any active connection (03 §14).
create or replace function private.connection_guard(p_entity uuid, p_key text, p_value jsonb)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_kind text; v_channel text;
begin
  if p_key = 'messages.channels' and jsonb_typeof(p_value) = 'object' then
    for v_kind, v_channel in select key, value #>> '{}' from jsonb_each(p_value) loop
      if v_kind not in ('booking_confirmation', 'token_issued', 'places_away', 'ready_for_pickup', 'link_code', 'tv_offline') then
        perform private.fail('invalid_setting');
      end if;
      if v_channel not in ('off', 'sms', 'whatsapp') then perform private.fail('invalid_setting'); end if;
      if v_channel <> 'off' and not private.channel_active(p_entity, v_channel) then perform private.fail('needs_connection', p_key); end if;
    end loop;
  elsif p_key = 'messages.channels' and p_value is not null and jsonb_typeof(p_value) <> 'null'
        and not (jsonb_typeof(p_value) = 'array' and p_value = '["wa_me"]'::jsonb) then
    perform private.fail('invalid_setting');
  end if;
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
  perform private.connection_guard(v_entity, p_key, p_value);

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

-- ---------------------------------------------------------------- templates
-- One per message kind and visitor language, organisation-wide or per location, with the
-- provider's template id (DLT or Meta). For booking confirmations and token messages in
-- English the body is settings #5 and #54; a row here then carries only the template id.
create table public.message_templates (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid references public.locations (id),
  kind text not null check (kind in ('booking_confirmation', 'token_issued', 'places_away', 'ready_for_pickup', 'link_code', 'tv_offline')),
  language text not null check (language in ('en', 'ml')),
  body text check (body is null or char_length(body) between 1 and 1000),
  provider_template_id text check (provider_template_id is null or char_length(provider_template_id) <= 120),
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index message_templates_unique on public.message_templates
  (entity_id, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid), kind, language);
create index message_templates_entity_idx on public.message_templates (entity_id, kind);
create trigger message_templates_updated_at before update on public.message_templates for each row execute function private.set_updated_at();
alter table public.message_templates enable row level security;
create policy message_templates_read on public.message_templates for select to authenticated
  using (entity_id = (select private.current_entity_id()));
grant select on public.message_templates to authenticated;

create or replace function public.save_message_template(p_client_event_id uuid, p_location_id uuid, p_kind text, p_language text,
  p_body text, p_provider_template_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('templates.manage'); v_prior jsonb; v_id uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_message_template');
  if v_prior is not null then return v_prior; end if;
  if p_location_id is not null then perform private.require_location(p_location_id); end if;
  if p_kind not in ('booking_confirmation', 'token_issued', 'places_away', 'ready_for_pickup', 'link_code', 'tv_offline')
     or p_language not in ('en', 'ml') then perform private.fail('invalid_value'); end if;
  if p_body is not null and char_length(btrim(p_body)) not between 1 and 1000 then perform private.fail('invalid_value'); end if;
  insert into public.message_templates (entity_id, location_id, kind, language, body, provider_template_id, updated_by)
  values (v_entity, p_location_id, p_kind, p_language, nullif(btrim(coalesce(p_body, '')), ''), nullif(btrim(coalesce(p_provider_template_id, '')), ''), (select auth.uid()))
  on conflict (entity_id, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid), kind, language)
  do update set body = excluded.body, provider_template_id = excluded.provider_template_id, updated_by = excluded.updated_by
  returning id into v_id;
  perform private.audit(v_entity, 'templates.saved', 'message_template', v_id::text,
    jsonb_build_object('kind', p_kind, 'language', p_language), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'save_message_template', jsonb_build_object('id', v_id));
end;
$$;

-- The body (or null for the provided text) and the provider template id for a message.
create or replace function private.template_for(p_entity uuid, p_location uuid, p_kind text, p_language text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with rows as (
    select body, provider_template_id, (location_id is not null) as at_location from public.message_templates
    where entity_id = p_entity and kind = p_kind and language = p_language and (location_id is null or location_id = p_location)
  )
  select jsonb_build_object(
    'body', coalesce(
      (select body from rows where body is not null order by at_location desc limit 1),
      case when p_language = 'en' and p_kind = 'booking_confirmation'
           then nullif(private.setting_value(p_entity, 'messages.booking_reference_template', p_location) #>> '{}', 'provided')
           when p_language = 'en' and p_kind = 'token_issued'
           then nullif(private.setting_value(p_entity, 'messages.token_template', p_location) #>> '{}', 'provided') end),
    'provider_template_id', (select provider_template_id from rows where provider_template_id is not null order by at_location desc limit 1))
$$;

-- ---------------------------------------------------------------- outbox
-- One row per automatic message. Holds ids only: the phone and the values are read when
-- the message is sent, so no name or phone sits in a queue row.
create table public.outbox (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid references public.locations (id),
  kind text not null check (kind in ('booking_confirmation', 'token_issued', 'places_away', 'ready_for_pickup', 'link_code', 'tv_offline')),
  channel text not null check (channel in ('sms', 'whatsapp')),
  language text not null default 'en' check (language in ('en', 'ml')),
  contact_id uuid references public.contacts (id),
  user_id uuid references public.users (id),
  visit_id uuid references public.visits (id),
  booking_id uuid references public.bookings (id),
  order_id uuid references public.pipeline_orders (id),
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'dropped')),
  attempts int not null default 0,
  send_after timestamptz not null default now(),
  sent_at timestamptz,
  provider_message_id text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (contact_id is not null or user_id is not null or kind = 'link_code')
);
create index outbox_entity_idx on public.outbox (entity_id, created_at desc);
create index outbox_due_idx on public.outbox (send_after) where status = 'pending';
-- Each kind at most once per visit, booking or order (03 §14).
create unique index outbox_once_visit on public.outbox (kind, visit_id) where visit_id is not null;
create unique index outbox_once_booking on public.outbox (kind, booking_id) where booking_id is not null;
create unique index outbox_once_order on public.outbox (kind, order_id) where order_id is not null;
create trigger outbox_updated_at before update on public.outbox for each row execute function private.set_updated_at();
alter table public.outbox enable row level security;
create policy outbox_read on public.outbox for select to authenticated
  using (entity_id = (select private.current_entity_id()) and (select private.has_permission('messaging.manage')));
grant select (id, entity_id, location_id, kind, channel, language, status, attempts, send_after, sent_at, error, created_at) on public.outbox to authenticated;

-- 9 PM to 8 AM branch time (fixed): the next 8 AM when inside quiet hours, else now.
create or replace function private.quiet_until(p_location uuid, p_at timestamptz default now())
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  with z as (select private.location_tz(p_location) tz),
  l as (select (p_at at time zone z.tz) lt, z.tz from z)
  select case
    when extract(hour from l.lt) >= 21 then ((l.lt::date + 1) + time '08:00') at time zone l.tz
    when extract(hour from l.lt) < 8 then (l.lt::date + time '08:00') at time zone l.tz
    else p_at end
  from l
$$;

-- The organisation's first visitor language is the language of its automatic messages
-- (a visitor record holds only a name and a mobile, so no per-visitor language).
create or replace function private.message_language(p_entity uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select x from jsonb_array_elements_text(coalesce(private.setting_value(p_entity, 'languages.visitor'), '["en"]'::jsonb)) x
                   where x in ('en', 'ml') limit 1), 'en')
$$;

create or replace function private.has_consent(p_entity uuid, p_contact uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select given from public.consents where entity_id = p_entity and contact_id = p_contact order by created_at desc limit 1), false)
$$;

-- Writes an automatic message if its kind has a connected channel and, for a visitor,
-- recorded consent. Booking confirmations wait out quiet hours; messages about a visit
-- that is happening now, staff alerts and one-time codes go at once. Never raises.
create or replace function private.enqueue_message(p_entity uuid, p_location uuid, p_kind text, p_contact uuid, p_user uuid,
  p_visit uuid, p_booking uuid, p_order uuid, p_payload jsonb default '{}')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_channel text; v_id uuid; v_after timestamptz := now();
begin
  v_channel := private.setting_value(p_entity, 'messages.channels') ->> p_kind;
  -- Staff alerts and one-time codes use any active connection unless a channel is chosen.
  if v_channel is null and p_kind in ('link_code', 'tv_offline') then
    v_channel := case when private.channel_active(p_entity, 'sms') then 'sms' when private.channel_active(p_entity, 'whatsapp') then 'whatsapp' end;
  end if;
  if v_channel is null or v_channel not in ('sms', 'whatsapp') or not private.channel_active(p_entity, v_channel) then return null; end if;
  if p_contact is not null and p_kind <> 'link_code' and not private.has_consent(p_entity, p_contact) then return null; end if;
  if p_kind = 'booking_confirmation' and p_location is not null then v_after := private.quiet_until(p_location); end if;
  insert into public.outbox (entity_id, location_id, kind, channel, language, contact_id, user_id, visit_id, booking_id, order_id, payload, send_after)
  values (p_entity, p_location, p_kind, v_channel, private.message_language(p_entity), p_contact, p_user, p_visit, p_booking, p_order,
          coalesce(p_payload, '{}'), v_after)
  on conflict do nothing
  returning id into v_id;
  return v_id;
exception when others then
  raise warning 'enqueue_message % failed: %', p_kind, sqlstate;
  return null;
end;
$$;

-- ---------------------------------------------------------------- the automatic messages
-- Deferred to commit, so a consent ticked in the same action is already recorded.
create or replace function private.outbox_on_booking()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_contact uuid;
begin
  if new.no_mobile then return null; end if;
  select contact_id into v_contact from public.persons where id = new.person_id;
  if v_contact is not null and new.status = 'booked' then
    perform private.enqueue_message(new.entity_id, new.location_id, 'booking_confirmation', v_contact, null, null, new.id, null);
  end if;
  return null;
end;
$$;
create constraint trigger bookings_outbox after insert on public.bookings deferrable initially deferred
  for each row execute function private.outbox_on_booking();

create or replace function private.outbox_on_visit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_contact uuid;
begin
  if new.person_id is null or new.no_mobile then return null; end if;
  select contact_id into v_contact from public.persons where id = new.person_id;
  if v_contact is not null then
    perform private.enqueue_message(new.entity_id, new.location_id, 'token_issued', v_contact, null, new.id, null, null);
  end if;
  return null;
end;
$$;
create constraint trigger visits_outbox after insert on public.visits deferrable initially deferred
  for each row execute function private.outbox_on_visit();

-- "You are X away" (#55, #56): after a call, the waiting entry that now has exactly X
-- people before it in that queue gets the message once.
create or replace function private.outbox_on_call()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_x int; q public.queue_entries; v_contact uuid;
begin
  if new.state <> 'called' or (old.state = 'called' and old.recall_count = new.recall_count) then return null; end if;
  if coalesce(private.setting_value(new.entity_id, 'messages.places_away_enabled', new.location_id), 'false'::jsonb) <> 'true'::jsonb then return null; end if;
  v_x := coalesce((private.setting_value(new.entity_id, 'messages.places_away_count', new.location_id) #>> '{}')::int, 3);
  select * into q from public.queue_entries
  where queue_id = new.queue_id and closed_at is null and state in ('waiting', 'moved_back')
  order by sort_key offset v_x - 1 limit 1;
  if q.id is null then return null; end if;
  select p.contact_id into v_contact from public.visits v join public.persons p on p.id = v.person_id where v.id = q.visit_id and not v.no_mobile;
  if v_contact is not null then
    perform private.enqueue_message(new.entity_id, new.location_id, 'places_away', v_contact, null, q.visit_id, null, null,
      jsonb_build_object('position', v_x, 'queue_entry_id', q.id));
  end if;
  return null;
end;
$$;
create constraint trigger queue_entries_outbox after update of state, recall_count on public.queue_entries deferrable initially deferred
  for each row execute function private.outbox_on_call();

create or replace function private.outbox_on_ready()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_contact uuid;
begin
  if new.ready_at is null or old.ready_at is not null then return null; end if;
  select p.contact_id into v_contact from public.visits v join public.persons p on p.id = v.person_id where v.id = new.visit_id and not v.no_mobile;
  if v_contact is not null then
    perform private.enqueue_message(new.entity_id, new.location_id, 'ready_for_pickup', v_contact, null, null, null, new.id,
      jsonb_build_object('counter_id', new.entry_counter_id));
  end if;
  return null;
end;
$$;
create constraint trigger pipeline_orders_outbox after update of ready_at on public.pipeline_orders deferrable initially deferred
  for each row execute function private.outbox_on_ready();

-- TV offline (03 §14): besides the in-app alert, an SMS or WhatsApp to each manager who
-- has a mobile on their user record.
create or replace function private.job_display_health()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare d public.displays; v_n int := 0; v_user uuid;
begin
  for d in
    select * from public.displays
    where deleted_at is null and secret_hash is not null
      and coalesce(last_heartbeat_at, paired_at) < now() - interval '5 minutes'
      and (offline_alerted_at is null or offline_alerted_at < coalesce(last_heartbeat_at, paired_at))
    for update skip locked
  loop
    perform private.notify_permission(d.entity_id, 'displays.manage', 'display.offline',
      jsonb_build_object('text', format('%s offline 5 min', d.name)), '/settings/displays', d.location_id);
    for v_user in
      select u.id from public.users u join public.roles r on r.id = u.role_id and r.deleted_at is null
      where u.entity_id = d.entity_id and u.status = 'active' and u.phone is not null
        and (r.tier = 1 or exists (select 1 from public.role_permissions rp where rp.role_id = r.id and rp.permission_key = 'displays.manage'))
        and (r.tier = 1 or exists (select 1 from public.user_locations ul where ul.user_id = u.id and ul.location_id = d.location_id))
    loop
      perform private.enqueue_message(d.entity_id, d.location_id, 'tv_offline', null, v_user, null, null, null, jsonb_build_object('display_id', d.id));
    end loop;
    update public.displays set offline_alerted_at = now() where id = d.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- ---------------------------------------------------------------- the sender (server only)
-- Takes due rows under skip-locked; returns what the sender needs to fill and send each.
-- Rows older than 24 hours are dropped; consent and the connection are checked again.
create or replace function public.outbox_take(p_secret text, p_limit int default 25)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare o public.outbox; v_out jsonb := '[]'::jsonb; v_phone text; v_vals jsonb; v_tpl jsonb;
begin
  perform private.check_server_secret(p_secret);
  update public.outbox set status = 'dropped', error = 'expired' where status = 'pending' and created_at < now() - interval '24 hours';
  for o in
    select * from public.outbox where status = 'pending' and send_after <= now() order by send_after limit least(greatest(p_limit, 1), 100)
    for update skip locked
  loop
    if not private.channel_active(o.entity_id, o.channel) then
      update public.outbox set status = 'dropped', error = 'no_connection' where id = o.id; continue;
    end if;
    if o.contact_id is not null and o.kind <> 'link_code' and not private.has_consent(o.entity_id, o.contact_id) then
      update public.outbox set status = 'dropped', error = 'no_consent' where id = o.id; continue;
    end if;
    v_phone := coalesce((select phone_e164 from public.contacts where id = o.contact_id), (select phone from public.users where id = o.user_id), o.payload ->> 'phone');
    if v_phone is null then update public.outbox set status = 'dropped', error = 'no_mobile' where id = o.id; continue; end if;
    v_vals := jsonb_build_object(
      'organisation', (select name from public.entities where id = o.entity_id),
      'location', (select name from public.locations where id = o.location_id),
      'time_zone', private.location_tz(o.location_id),
      'position', o.payload ->> 'position', 'code', o.payload ->> 'code');
    if o.booking_id is not null then
      v_vals := v_vals || (select jsonb_build_object('name', pr.name, 'reference', b.reference, 'provider', pv.name,
          'date', b.business_date, 'bracket', b.bracket_start)
        from public.bookings b join public.persons pr on pr.id = b.person_id join public.providers pv on pv.id = b.provider_id where b.id = o.booking_id);
    end if;
    if o.visit_id is not null then
      v_vals := v_vals || (select jsonb_build_object('name', pr.name,
          'token', case v.token_series when 'main' then coalesce(pv.display_prefix || '-', '') || v.token_number else v.token_series || '-' || v.token_number end,
          'provider', pv.name)
        from public.visits v left join public.persons pr on pr.id = v.person_id left join public.providers pv on pv.id = v.first_provider_id where v.id = o.visit_id);
    end if;
    if o.order_id is not null then
      v_vals := v_vals || (select jsonb_build_object('name', pr.name,
          'token', case v.token_series when 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
          'counter', (select name from public.counters where id = (o.payload ->> 'counter_id')::uuid))
        from public.pipeline_orders po join public.visits v on v.id = po.visit_id left join public.persons pr on pr.id = v.person_id where po.id = o.order_id);
    end if;
    if o.kind = 'tv_offline' then
      v_vals := v_vals || jsonb_build_object('display', (select name from public.displays where id = (o.payload ->> 'display_id')::uuid));
    end if;
    v_tpl := private.template_for(o.entity_id, o.location_id, o.kind, o.language);
    update public.outbox set status = 'sending', attempts = attempts + 1 where id = o.id;
    v_out := v_out || jsonb_build_object('id', o.id, 'entity_id', o.entity_id, 'kind', o.kind, 'channel', o.channel, 'language', o.language,
      'to', v_phone, 'values', v_vals, 'body', v_tpl -> 'body', 'provider_template_id', v_tpl -> 'provider_template_id',
      'labels', jsonb_build_object(
        'organisation', (select jsonb_object_agg(lb.key, jsonb_build_object('singular', lb.singular, 'plural', lb.plural)) from public.labels lb
                         where lb.entity_id = o.entity_id and lb.location_id is null and lb.language = 'en'),
        'location', (select jsonb_object_agg(lb.key, jsonb_build_object('singular', lb.singular, 'plural', lb.plural)) from public.labels lb
                     where lb.entity_id = o.entity_id and lb.location_id = o.location_id and lb.language = 'en')));
  end loop;
  return v_out;
end;
$$;

-- Records a send: sent, or retried up to 3 times (1, 5, 15 minutes), then failed.
create or replace function public.outbox_done(p_secret text, p_id uuid, p_ok boolean, p_provider_message_id text, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.check_server_secret(p_secret);
  update public.outbox set
    status = case when p_ok then 'sent' when attempts >= 3 then 'failed' else 'pending' end,
    sent_at = case when p_ok then now() end,
    provider_message_id = left(p_provider_message_id, 120),
    error = case when p_ok then null else left(p_error, 200) end,
    -- A one-time code and its number leave the row once it is sent or given up on.
    payload = case when p_ok or attempts >= 3 then payload - 'code' - 'phone' else payload end,
    send_after = case when p_ok then send_after else now() + (case attempts when 1 then interval '1 minute' when 2 then interval '5 minutes' else interval '15 minutes' end) end
  where id = p_id and status = 'sending';
end;
$$;

-- A connection test or one-time code goes straight to the sender; this records the test send.
create or replace function public.outbox_due_count(p_secret text)
returns int
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.check_server_secret(p_secret);
  return (select count(*)::int from public.outbox where status = 'pending' and send_after <= now());
end;
$$;

-- The delivery log on the Messaging page: kinds, channels and outcomes; never a phone or name.
create or replace function public.outbox_log(p_limit int default 100)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('messaging.manage');
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'channel', o.channel, 'status', o.status, 'attempts', o.attempts,
      'created_at', o.created_at, 'sent_at', o.sent_at, 'error', o.error, 'location_name', l.name) order by o.created_at desc)
    from (select * from public.outbox where entity_id = v_entity order by created_at desc limit least(greatest(p_limit, 1), 500)) o
    left join public.locations l on l.id = o.location_id), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------- job kick from the database
-- The sender also runs on a schedule (held messages, retries): pg_cron calls the app's job
-- route with a token kept in Vault, once the app address is set at go-live
-- (private.app_config 'app_url'). Until then, actions kick the sender themselves.
create table private.app_config (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
alter table private.app_config enable row level security;

create or replace function private.job_kick_token()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare v text;
begin
  if to_regclass('vault.decrypted_secrets') is null then return null; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = ''qudesk_job_kick'' limit 1' into v;
  if v is null then
    execute 'select vault.create_secret(encode(extensions.gen_random_bytes(32), ''hex''), ''qudesk_job_kick'')';
    execute 'select decrypted_secret from vault.decrypted_secrets where name = ''qudesk_job_kick'' limit 1' into v;
  end if;
  return v;
end;
$$;

-- The job route accepts this token as well as the cron secret.
create or replace function public.job_kick_ok(p_secret text, p_token text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v text;
begin
  perform private.check_server_secret(p_secret);
  if p_token is null or char_length(p_token) <> 64 or to_regclass('vault.decrypted_secrets') is null then return false; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = ''qudesk_job_kick'' limit 1' into v;
  return v is not null and v = p_token;
end;
$$;

create or replace function private.job_outbox_kick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_url text; v_token text;
begin
  select value into v_url from private.app_config where key = 'app_url';
  if v_url is null or to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') is null then return; end if;
  if not exists (select 1 from public.outbox where status = 'pending' and send_after <= now()) then return; end if;
  v_token := private.job_kick_token();
  if v_token is null then return; end if;
  execute 'select net.http_post(url := $1, body := ''{}''::jsonb, headers := $2, timeout_milliseconds := 5000)'
    using rtrim(v_url, '/') || '/api/jobs/outbox', jsonb_build_object('Content-Type', 'application/json', 'x-qudesk-job', v_token);
end;
$$;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('qudesk-outbox', '* * * * *', 'select private.job_outbox_kick()');
  end if;
end;
$$;

revoke all on function public.save_messaging_connection(uuid, text, text, text, text, text), public.delete_messaging_connection(uuid, text),
  public.save_messaging_checklist(uuid, text, jsonb), public.save_message_template(uuid, uuid, text, text, text, text), public.outbox_log(int)
  from public, anon;
grant execute on function public.save_messaging_connection(uuid, text, text, text, text, text), public.delete_messaging_connection(uuid, text),
  public.save_messaging_checklist(uuid, text, jsonb), public.save_message_template(uuid, uuid, text, text, text, text), public.outbox_log(int)
  to authenticated;
revoke all on function public.messaging_keys(text, uuid, text), public.messaging_test_result(text, uuid, text, boolean, text),
  public.outbox_take(text, int), public.outbox_done(text, uuid, boolean, text, text), public.outbox_due_count(text), public.job_kick_ok(text, text)
  from public, authenticated;
grant execute on function public.messaging_keys(text, uuid, text), public.messaging_test_result(text, uuid, text, boolean, text),
  public.outbox_take(text, int), public.outbox_done(text, uuid, boolean, text, text), public.outbox_due_count(text), public.job_kick_ok(text, text)
  to anon;
revoke all on function private.channel_active(uuid, text), private.connection_guard(uuid, text, jsonb), private.template_for(uuid, uuid, text, text),
  private.quiet_until(uuid, timestamptz), private.message_language(uuid), private.has_consent(uuid, uuid),
  private.enqueue_message(uuid, uuid, text, uuid, uuid, uuid, uuid, uuid, jsonb), private.job_kick_token(), private.job_outbox_kick()
  from public, anon, authenticated;
