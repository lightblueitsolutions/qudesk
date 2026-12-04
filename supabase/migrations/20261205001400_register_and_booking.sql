-- Register and booking (03 §2, 02 §3, §6.2, §7.3).
-- Contacts (one mobile each) and persons (name only, many per contact), consent history,
-- bookings with references, caps with hard and soft blocks, the same-day buffer,
-- cancel and move, and a cancelled shift's call list. A booking never enters a queue.

-- ---------------------------------------------------------------- register
create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  phone_e164 text check (phone_e164 is null or phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  identity_removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index contacts_phone_unique on public.contacts (entity_id, phone_e164) where phone_e164 is not null;
create index contacts_entity_idx on public.contacts (entity_id);
create trigger contacts_updated_at before update on public.contacts for each row execute function private.set_updated_at();
alter table public.contacts enable row level security;
-- Phones are read only through functions that mask them by permission; no direct reads.
create policy contacts_no_direct_read on public.contacts for select to authenticated using (false);
-- Non-phone columns only, so RLS (which returns nothing) is what answers a direct read.
grant select (id, entity_id, identity_removed_at, created_at) on public.contacts to authenticated;

-- Name only (non-negotiable 7): no other attribute may ever be added to this table.
create table public.persons (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  contact_id uuid references public.contacts (id),
  name text check (name is null or char_length(btrim(name)) between 1 and 80),
  is_anonymous boolean not null default false,
  identity_removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index persons_entity_contact_idx on public.persons (entity_id, contact_id);
create index persons_entity_name_idx on public.persons (entity_id, lower(name)) where name is not null;
create trigger persons_updated_at before update on public.persons for each row execute function private.set_updated_at();
alter table public.persons enable row level security;
create policy persons_read on public.persons for select to authenticated
  using (entity_id = (select private.current_entity_id()) and (select private.has_permission('contacts.view')));
grant select (id, entity_id, contact_id, name, is_anonymous, created_at) on public.persons to authenticated;

-- Consent history is append-only.
create table public.consents (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  contact_id uuid not null references public.contacts (id),
  location_id uuid references public.locations (id),
  given boolean not null,
  channel text not null default 'messages' check (channel in ('messages', 'sms', 'whatsapp')),
  source text not null check (source in ('desk', 'link', 'reply', 'request')),
  recorded_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index consents_entity_contact_idx on public.consents (entity_id, contact_id, created_at);
create trigger consents_append_only before update or delete on public.consents for each row execute function private.forbid_change();
alter table public.consents enable row level security;
create policy consents_read on public.consents for select to authenticated
  using (entity_id = (select private.current_entity_id()) and (select private.has_permission('contacts.manage')));
grant select on public.consents to authenticated;

-- ---------------------------------------------------------------- bookings
create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  person_id uuid not null references public.persons (id),
  shift_id uuid not null references public.shifts (id),
  provider_id uuid not null references public.providers (id),
  business_date date not null,
  bracket_start timestamptz not null,
  reference text not null,
  ref_year int not null,
  source_kind text not null check (source_kind in ('counter', 'link')),
  source_counter_id uuid references public.counters (id),
  source_user_id uuid,
  booking_link_id uuid references public.booking_links (id),
  no_mobile boolean not null default false,
  status text not null default 'booked' check (status in ('booked', 'closed')),
  outcome text check (outcome in ('checked_in', 'switched_provider', 'showed_declined', 'cancelled', 'moved', 'no_show')),
  cancel_reason text,
  moved_to_booking_id uuid references public.bookings (id),
  moved_from_booking_id uuid references public.bookings (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'booked') = (outcome is null))
);
create unique index bookings_reference_unique on public.bookings (entity_id, reference, ref_year);
create index bookings_entity_location_date_idx on public.bookings (entity_id, location_id, business_date);
create index bookings_shift_idx on public.bookings (shift_id) where status = 'booked';
create index bookings_person_idx on public.bookings (person_id, business_date);
create trigger bookings_updated_at before update on public.bookings for each row execute function private.set_updated_at();
alter table public.bookings enable row level security;
create policy bookings_read on public.bookings for select to authenticated
  using (entity_id = (select private.current_entity_id())
         and location_id = any ((select private.my_location_ids())::uuid[])
         and (select private.has_permission('bookings.view')));
grant select on public.bookings to authenticated;

-- Per organisation per booking date, so references never repeat inside the organisation
-- on one date even across branches (D-0034).
create table private.booking_ref_counters (
  entity_id uuid not null,
  business_date date not null,
  last_number int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (entity_id, business_date)
);
alter table private.booking_ref_counters enable row level security;

-- A cancelled shift's call list (03 §2): who to tell, and a "reached" tick.
create table public.shift_call_list (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  shift_id uuid not null references public.shifts (id),
  booking_id uuid not null references public.bookings (id),
  reached_at timestamptz,
  reached_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (booking_id)
);
create index shift_call_list_entity_idx on public.shift_call_list (entity_id, location_id, created_at);
create trigger shift_call_list_updated_at before update on public.shift_call_list for each row execute function private.set_updated_at();
alter table public.shift_call_list enable row level security;
create policy shift_call_list_read on public.shift_call_list for select to authenticated
  using (entity_id = (select private.current_entity_id())
         and location_id = any ((select private.my_location_ids())::uuid[])
         and (select private.has_permission('bookings.view')));
grant select on public.shift_call_list to authenticated;

-- ---------------------------------------------------------------- helpers
-- "••••••3210": the last 4 digits only, unless the caller may see the full number.
create or replace function private.mask_phone(p text)
returns text
language sql
immutable
set search_path = ''
as $$ select case when p is null then null else '••••••' || right(p, 4) end $$;

create or replace function private.phone_for_viewer(p text)
returns text
language sql
stable
security definer
set search_path = ''
as $$ select case when private.has_permission('contacts.phone_full') then p else private.mask_phone(p) end $$;

-- Bookings that count against a shift's caps: everything not cancelled or moved away.
create or replace function private.shift_booked_count(p_shift uuid, p_source text default null)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int from public.bookings b
  where b.shift_id = p_shift and coalesce(b.outcome, '') not in ('cancelled', 'moved')
    and (p_source is null or b.source_kind = p_source)
$$;

-- Phase 2 left this false; a shift with live bookings is now in use.
create or replace function private.shift_in_use(p_shift uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select exists (select 1 from public.bookings b where b.shift_id = p_shift and b.status = 'booked') $$;

-- Next reference for a booking date, from the organisation's format (#4).
create or replace function private.next_booking_reference(p_entity uuid, p_date date)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fmt jsonb := coalesce(private.setting_value(p_entity, 'booking.reference_format'), '{}'::jsonb);
  v_prefix text := upper(coalesce(v_fmt ->> 'prefix', 'BK'));
  v_date text := coalesce(v_fmt ->> 'date', 'MMDD');
  v_digits int := least(greatest(coalesce((v_fmt ->> 'sequenceDigits')::int, 3), 2), 6);
  v_n int;
  v_part text;
begin
  insert into private.booking_ref_counters (entity_id, business_date, last_number) values (p_entity, p_date, 1)
  on conflict (entity_id, business_date) do update set last_number = private.booking_ref_counters.last_number + 1
  returning last_number into v_n;
  v_part := case v_date when 'DDMM' then to_char(p_date, 'DDMM') when 'YYMMDD' then to_char(p_date, 'YYMMDD') when 'none' then null else to_char(p_date, 'MMDD') end;
  return concat_ws('-', nullif(v_prefix, ''), v_part, lpad(v_n::text, greatest(v_digits, length(v_n::text)), '0'));
end;
$$;

-- Find or create the contact for a phone, and the person under it.
create or replace function private.resolve_person(p_entity uuid, p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_person uuid := nullif(p ->> 'person_id', '')::uuid;
  v_phone text := private.clean_phone(p ->> 'phone');
  v_name text := nullif(btrim(coalesce(p ->> 'name', '')), '');
  v_contact uuid;
begin
  if v_person is not null then
    if not exists (select 1 from public.persons where id = v_person and entity_id = p_entity and identity_removed_at is null) then
      perform private.fail('invalid_person');
    end if;
    return v_person;
  end if;
  if v_name is not null and char_length(v_name) > 80 then perform private.fail('invalid_name'); end if;
  if coalesce((p ->> 'no_mobile')::boolean, false) then
    insert into public.persons (entity_id, contact_id, name, is_anonymous) values (p_entity, null, v_name, true) returning id into v_person;
    return v_person;
  end if;
  if v_phone is null then perform private.fail('invalid_phone'); end if;
  if v_name is null then perform private.fail('invalid_name'); end if;
  insert into public.contacts (entity_id, phone_e164) values (p_entity, v_phone)
  on conflict (entity_id, phone_e164) where phone_e164 is not null do update set updated_at = now()
  returning id into v_contact;
  insert into public.persons (entity_id, contact_id, name) values (p_entity, v_contact, v_name) returning id into v_person;
  return v_person;
end;
$$;

-- Validates a booking against a shift and writes it. Shared by book and move.
-- p: bracket_start, override_reason, no_mobile, source_counter_id. Returns the booking id.
create or replace function private.insert_booking(p_entity uuid, p_client_event_id uuid, p_person uuid, p_shift uuid, p jsonb,
  p_source text, p_link uuid default null, p_moved_from uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.shifts;
  v_bracket timestamptz;
  v_offset_min numeric;
  v_today date;
  v_buffer int;
  v_booked int;
  v_reason text := nullif(btrim(coalesce(p ->> 'override_reason', '')), '');
  v_counter uuid := nullif(p ->> 'source_counter_id', '')::uuid;
  v_no_mobile boolean := coalesce((p ->> 'no_mobile')::boolean, false);
  v_id uuid;
  v_ref text;
  v_cap_override boolean := false;
begin
  select * into s from public.shifts where id = p_shift and entity_id = p_entity and status = 'active' for update;
  if s.id is null then perform private.fail('invalid_shift'); end if;
  if p_source = 'counter' then perform private.require_location(s.location_id); end if;
  begin v_bracket := (p ->> 'bracket_start')::timestamptz; exception when others then perform private.fail('invalid_bracket'); end;
  if v_bracket is null or v_bracket < s.starts_at or v_bracket >= s.ends_at then perform private.fail('invalid_bracket'); end if;
  v_offset_min := extract(epoch from v_bracket - s.starts_at) / 60;
  if v_offset_min <> floor(v_offset_min) or v_offset_min::int % 30 <> 0 then perform private.fail('invalid_bracket'); end if;

  v_today := private.business_date(s.location_id);
  if s.business_date < v_today then perform private.fail('date_in_past'); end if;
  if s.business_date = v_today then
    v_buffer := coalesce((private.setting_value(p_entity, 'booking.same_day_buffer_minutes', s.location_id) #>> '{}')::int, 30);
    if v_bracket < now() + make_interval(mins => v_buffer) then perform private.fail('same_day_too_soon', v_buffer::text); end if;
  end if;

  if v_counter is not null then
    if not exists (select 1 from public.counters c where c.id = v_counter and c.location_id = s.location_id and c.deleted_at is null) then
      perform private.fail('invalid_counter');
    end if;
    if exists (select 1 from public.counters c where c.id = v_counter and c.type = 'touchpoint')
       and private.setting_value(p_entity, 'touchpoint.can_book', s.location_id, 'counter', v_counter) = 'false'::jsonb then
      perform private.fail('counter_cannot_book');
    end if;
  end if;

  -- Caps (03 §2): the pre-book cap decides; online bookings also meet the online cap.
  v_booked := private.shift_booked_count(s.id);
  if s.prebook_cap is not null and v_booked >= s.prebook_cap then
    if s.prebook_block = 'hard' then perform private.fail('cap_reached'); end if;
    if p_source = 'link' then perform private.fail('cap_reached'); end if;
    if v_reason is null or char_length(v_reason) < 3 then perform private.fail('cap_reason_required'); end if;
    if not private.has_permission('caps.override') then perform private.fail('forbidden', 'caps.override'); end if;
    v_cap_override := true;
  end if;
  if p_source = 'link' and s.online_cap is not null and private.shift_booked_count(s.id, 'link') >= s.online_cap then
    perform private.fail('cap_reached');
  end if;

  v_ref := private.next_booking_reference(p_entity, s.business_date);
  insert into public.bookings (entity_id, location_id, person_id, shift_id, provider_id, business_date, bracket_start, reference, ref_year,
    source_kind, source_counter_id, source_user_id, booking_link_id, no_mobile, moved_from_booking_id)
  values (p_entity, s.location_id, p_person, s.id, s.provider_id, s.business_date, v_bracket, v_ref, extract(year from s.business_date)::int,
    p_source, v_counter, case when p_source = 'counter' then (select auth.uid()) end, p_link, v_no_mobile, p_moved_from)
  returning id into v_id;

  perform private.write_event(p_entity, s.location_id, 'booking.created', p_client_event_id,
    jsonb_build_object('shift_id', s.id, 'provider_id', s.provider_id, 'bracket_start', v_bracket, 'business_date', s.business_date,
      'source_kind', p_source, 'booking_link_id', p_link, 'no_mobile', v_no_mobile, 'moved_from', p_moved_from),
    v_id, null, v_counter);
  if v_cap_override then
    perform private.write_event(p_entity, s.location_id, 'cap.override', private.sub_event_id(p_client_event_id, 'cap'),
      jsonb_build_object('shift_id', s.id, 'cap', 'prebook', 'cap_value', s.prebook_cap, 'booked', v_booked), v_id, null, v_counter, v_reason);
  end if;
  if v_no_mobile then
    perform private.write_event(p_entity, s.location_id, 'no_mobile.used', private.sub_event_id(p_client_event_id, 'no_mobile'), '{}', v_id, null, v_counter);
  end if;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------- desk reads
-- Persons under a mobile, with their last visit (booking for now) date and provider.
create or replace function public.desk_contact_lookup(p_location_id uuid, p_phone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); v_phone text := private.clean_phone(p_phone); v_contact uuid;
begin
  perform private.require_location(p_location_id);
  if not (private.has_permission('bookings.create') or private.has_permission('visits.create') or private.has_permission('visits.walk_in')) then
    perform private.fail('forbidden', 'bookings.create');
  end if;
  select id into v_contact from public.contacts where entity_id = v_entity and phone_e164 = v_phone and identity_removed_at is null;
  return jsonb_build_object('contact_id', v_contact, 'phone', private.phone_for_viewer(v_phone),
    'persons', coalesce((
      select jsonb_agg(jsonb_build_object('id', pr.id, 'name', pr.name, 'last_date', lb.business_date, 'last_provider', pv.name) order by lb.business_date desc nulls last, pr.created_at)
      from public.persons pr
      left join lateral (select b.business_date, b.provider_id from public.bookings b where b.person_id = pr.id
        and coalesce(b.outcome, '') not in ('cancelled', 'moved') order by b.business_date desc limit 1) lb on true
      left join public.providers pv on pv.id = lb.provider_id
      where pr.contact_id = v_contact and pr.identity_removed_at is null), '[]'::jsonb));
end;
$$;

-- Providers with a shift that date (03 §2 step 3): times and pre-book places left.
create or replace function public.booking_day(p_location_id uuid, p_date date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity();
begin
  perform private.require_location(p_location_id);
  if not (private.has_permission('bookings.create') or private.has_permission('bookings.view')) then perform private.fail('forbidden', 'bookings.create'); end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'shift_id', s.id, 'provider_id', s.provider_id, 'provider_name', pv.name, 'counter_id', s.counter_id,
      'starts_at', s.starts_at, 'ends_at', s.ends_at, 'prebook_cap', s.prebook_cap, 'prebook_block', s.prebook_block,
      'walkin_cap', s.walkin_cap, 'online_cap', s.online_cap, 'booked', private.shift_booked_count(s.id)) order by pv.name, s.starts_at)
    from public.shifts s join public.providers pv on pv.id = s.provider_id
    where s.location_id = p_location_id and s.business_date = p_date and s.status = 'active' and s.entity_id = v_entity), '[]'::jsonb);
end;
$$;

-- Everything the bracket-fill derivation needs for one shift (03 §3). History-based
-- inputs come from the event log once visits exist (phases 4 and 5 add them); until
-- then the spec's defaults apply: target time, no late start, 100% show-up, cap spread.
create or replace function private.bracket_inputs(p_shift uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare s public.shifts; v_target int;
begin
  select * into s from public.shifts where id = p_shift;
  if s.id is null then return null; end if;
  select target_minutes into v_target from public.providers where id = s.provider_id;
  return jsonb_build_object(
    'shift_id', s.id, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'is_today', s.business_date = private.business_date(s.location_id),
    'now', now(), 'walkin_cap', s.walkin_cap,
    'median_minutes', null, 'target_minutes', v_target, 'today_median_minutes', null, 'served_today', 0,
    'late_start_minutes', 0, 'show_up_rate', 1, 'drift', null, 'walkins_history', null, 'waiting_now', 0,
    'booked', coalesce((select jsonb_agg(jsonb_build_object('bracket_start', b.bracket_start, 'count', b.n) order by b.bracket_start)
      from (select bracket_start, count(*)::int n from public.bookings where shift_id = s.id and status = 'booked' group by bracket_start) b), '[]'::jsonb));
end;
$$;

create or replace function public.bracket_inputs(p_shift_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); v_loc uuid;
begin
  select location_id into v_loc from public.shifts where id = p_shift_id and entity_id = v_entity;
  if v_loc is null then perform private.fail('invalid_shift'); end if;
  perform private.require_location(v_loc);
  return private.bracket_inputs(p_shift_id);
end;
$$;

-- ---------------------------------------------------------------- desk writes
-- p: person_id | (phone, name) | no_mobile (+ optional name); shift_id; bracket_start;
-- source_counter_id; override_reason; consent; quieter {offered, taken}.
create or replace function public.book(p_client_event_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('bookings.create');
  v_prior jsonb;
  v_person uuid;
  v_id uuid;
  v_loc uuid;
  v_contact uuid;
  v_no_mobile boolean := coalesce((p ->> 'no_mobile')::boolean, false);
  v_result jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'book');
  if v_prior is not null then return v_prior; end if;
  if v_no_mobile and not private.has_permission('bookings.no_mobile') then perform private.fail('forbidden', 'bookings.no_mobile'); end if;
  v_person := private.resolve_person(v_entity, p);
  v_id := private.insert_booking(v_entity, p_client_event_id, v_person, nullif(p ->> 'shift_id', '')::uuid, p, 'counter');
  select location_id into v_loc from public.bookings where id = v_id;
  select contact_id into v_contact from public.persons where id = v_person;
  if v_contact is not null and (p ->> 'consent')::boolean then
    insert into public.consents (entity_id, contact_id, location_id, given, channel, source, recorded_by)
    values (v_entity, v_contact, v_loc, true, 'messages', 'desk', (select auth.uid()));
  end if;
  if jsonb_typeof(p -> 'quieter') = 'object' then
    perform private.write_event(v_entity, v_loc, 'prompt.shown', private.sub_event_id(p_client_event_id, 'quieter_shown'),
      jsonb_build_object('prompt', 'quieter_bracket', 'offered', p -> 'quieter' -> 'offered'), v_id);
    perform private.write_event(v_entity, v_loc, 'prompt.answered', private.sub_event_id(p_client_event_id, 'quieter_answered'),
      jsonb_build_object('prompt', 'quieter_bracket', 'taken', coalesce((p -> 'quieter' ->> 'taken')::boolean, false)), v_id);
  end if;
  perform private.audit(v_entity, 'bookings.created', 'booking', v_id::text, jsonb_build_object('no_mobile', v_no_mobile), v_loc);
  select jsonb_build_object('booking_id', b.id, 'reference', b.reference, 'person_id', b.person_id, 'business_date', b.business_date,
    'bracket_start', b.bracket_start, 'no_mobile', b.no_mobile, 'provider_name', pv.name, 'location_name', l.name, 'organisation_name', e.name,
    'template', private.setting_value(v_entity, 'messages.booking_reference_template', b.location_id))
  into v_result
  from public.bookings b join public.providers pv on pv.id = b.provider_id join public.locations l on l.id = b.location_id
  join public.entities e on e.id = b.entity_id
  where b.id = v_id;
  return private.receipt_put(v_entity, p_client_event_id, 'book', v_result);
end;
$$;

create or replace function public.cancel_booking(p_client_event_id uuid, p_booking_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('bookings.cancel'); v_prior jsonb; b public.bookings;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'cancel_booking');
  if v_prior is not null then return v_prior; end if;
  select * into b from public.bookings where id = p_booking_id and entity_id = v_entity for update;
  if b.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(b.location_id);
  if b.status <> 'booked' then perform private.fail('booking_closed'); end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then perform private.fail('reason_required'); end if;
  update public.bookings set status = 'closed', outcome = 'cancelled', cancel_reason = btrim(p_reason) where id = b.id;
  perform private.write_event(v_entity, b.location_id, 'booking.cancelled', p_client_event_id, jsonb_build_object('shift_id', b.shift_id), b.id, null, null, btrim(p_reason));
  perform private.audit(v_entity, 'bookings.cancelled', 'booking', b.id::text, '{}', b.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'cancel_booking', jsonb_build_object('ok', true));
end;
$$;

-- Move to another date or provider: the old booking closes as moved and links to the new one.
-- p: shift_id, bracket_start, override_reason.
create or replace function public.move_booking(p_client_event_id uuid, p_booking_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('bookings.edit'); v_prior jsonb; b public.bookings; v_new uuid; v_result jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'move_booking');
  if v_prior is not null then return v_prior; end if;
  select * into b from public.bookings where id = p_booking_id and entity_id = v_entity for update;
  if b.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(b.location_id);
  if b.status <> 'booked' then perform private.fail('booking_closed'); end if;
  update public.bookings set status = 'closed', outcome = 'moved' where id = b.id;
  v_new := private.insert_booking(v_entity, p_client_event_id, b.person_id, nullif(p ->> 'shift_id', '')::uuid,
    p || jsonb_build_object('no_mobile', b.no_mobile, 'source_counter_id', b.source_counter_id), b.source_kind, b.booking_link_id, b.id);
  update public.bookings set moved_to_booking_id = v_new where id = b.id;
  perform private.write_event(v_entity, b.location_id, 'booking.moved', private.sub_event_id(p_client_event_id, 'moved'),
    jsonb_build_object('to_booking_id', v_new), b.id);
  perform private.audit(v_entity, 'bookings.moved', 'booking', b.id::text, jsonb_build_object('to_booking_id', v_new), b.location_id);
  select jsonb_build_object('booking_id', id, 'reference', reference) into v_result from public.bookings where id = v_new;
  return private.receipt_put(v_entity, p_client_event_id, 'move_booking', v_result);
end;
$$;

-- Booking search for the desk: reference, mobile or name, from a date on.
create or replace function public.search_bookings(p_location_id uuid, p_q text, p_from date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('bookings.view'); v_q text := btrim(coalesce(p_q, '')); v_phone text;
begin
  perform private.require_location(p_location_id);
  if char_length(v_q) < 2 then return '[]'::jsonb; end if;
  v_phone := case when v_q ~ '^\+?[0-9 ]{7,16}$' then '+' || regexp_replace(v_q, '[^0-9]', '', 'g') end;
  return coalesce((
    select jsonb_agg(row order by (row ->> 'business_date'), (row ->> 'bracket_start'))
    from (
      select jsonb_build_object('id', b.id, 'reference', b.reference, 'business_date', b.business_date, 'bracket_start', b.bracket_start,
        'provider_name', pv.name, 'person_name', pr.name, 'phone', private.phone_for_viewer(c.phone_e164), 'no_mobile', b.no_mobile,
        'status', b.status, 'outcome', b.outcome, 'shift_id', b.shift_id) as row
      from public.bookings b
      join public.persons pr on pr.id = b.person_id
      left join public.contacts c on c.id = pr.contact_id
      join public.providers pv on pv.id = b.provider_id
      where b.entity_id = v_entity and b.location_id = p_location_id
        and b.business_date >= coalesce(p_from, private.business_date(p_location_id))
        and (upper(b.reference) = upper(v_q)
             or (v_phone is not null and (c.phone_e164 = v_phone or c.phone_e164 like '%' || right(v_phone, 10)))
             or (private.has_permission('contacts.view') and lower(pr.name) like '%' || lower(v_q) || '%'))
      limit 50) x), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------- shifts and bookings
-- Redefined from 1100: cancelling a shift cancels its bookings and opens the call list.
create or replace function public.cancel_shift(p_client_event_id uuid, p_shift_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('shifts.manage'); v_prior jsonb; v_loc uuid; b record; v_n int := 0;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'cancel_shift');
  if v_prior is not null then return v_prior; end if;
  select location_id into v_loc from public.shifts where id = p_shift_id and entity_id = v_entity and status = 'active' for update;
  if v_loc is null then perform private.fail('not_found'); end if;
  perform private.require_location(v_loc);
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then perform private.fail('reason_required'); end if;
  update public.shifts set status = 'cancelled', cancel_reason = btrim(p_reason), edited = true where id = p_shift_id;
  for b in select id from public.bookings where shift_id = p_shift_id and status = 'booked' for update loop
    update public.bookings set status = 'closed', outcome = 'cancelled', cancel_reason = 'shift_cancelled' where id = b.id;
    perform private.write_event(v_entity, v_loc, 'booking.cancelled', private.sub_event_id(p_client_event_id, b.id::text),
      jsonb_build_object('shift_id', p_shift_id, 'by_shift', true), b.id, null, null, 'shift_cancelled');
    insert into public.shift_call_list (entity_id, location_id, shift_id, booking_id) values (v_entity, v_loc, p_shift_id, b.id);
    v_n := v_n + 1;
  end loop;
  perform private.audit(v_entity, 'shifts.cancelled', 'shift', p_shift_id::text, jsonb_build_object('reason', btrim(p_reason), 'bookings_cancelled', v_n), v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'cancel_shift', jsonb_build_object('ok', true, 'bookings_cancelled', v_n));
end;
$$;

-- Redefined from 1100: an edited shift keeps its bookings (they move to the new row).
create or replace function public.save_shift(p_client_event_id uuid, p_location_id uuid, p_shift_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('shifts.manage'); v_prior jsonb; v_id uuid; v_old public.shifts;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_shift');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  if p_shift_id is not null then
    select * into v_old from public.shifts where id = p_shift_id and location_id = p_location_id and entity_id = v_entity and status = 'active' for update;
    if v_old.id is null then perform private.fail('not_found'); end if;
    update public.shifts set status = 'cancelled', cancel_reason = 'edited', pattern_id = null where id = v_old.id;
  end if;
  v_id := private.insert_shift(v_entity, p_location_id, p, v_old.pattern_id, true);
  if v_old.id is not null then
    if (select provider_id from public.shifts where id = v_id) <> v_old.provider_id
       and exists (select 1 from public.bookings where shift_id = v_old.id and status = 'booked') then
      perform private.fail('shift_has_bookings');
    end if;
    update public.bookings set shift_id = v_id where shift_id = v_old.id and status = 'booked';
  end if;
  perform private.audit(v_entity, case when p_shift_id is null then 'shifts.created' else 'shifts.updated' end, 'shift', v_id::text,
    p || jsonb_build_object('replaces', p_shift_id), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'save_shift', jsonb_build_object('id', v_id));
end;
$$;

create or replace function public.mark_call_reached(p_client_event_id uuid, p_item_id uuid, p_reached boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('bookings.view'); v_prior jsonb; v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'mark_call_reached');
  if v_prior is not null then return v_prior; end if;
  select location_id into v_loc from public.shift_call_list where id = p_item_id and entity_id = v_entity;
  if v_loc is null then perform private.fail('not_found'); end if;
  perform private.require_location(v_loc);
  update public.shift_call_list set reached_at = case when p_reached then now() end, reached_by = case when p_reached then (select auth.uid()) end
  where id = p_item_id;
  perform private.audit(v_entity, 'call_list.marked', 'call_list_item', p_item_id::text, jsonb_build_object('reached', p_reached), v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'mark_call_reached', jsonb_build_object('ok', true));
end;
$$;

-- The call list with names and masked phones, for the desk.
create or replace function public.call_list(p_location_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('bookings.view');
begin
  perform private.require_location(p_location_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', cl.id, 'booking_id', b.id, 'reference', b.reference, 'business_date', b.business_date,
      'bracket_start', b.bracket_start, 'provider_name', pv.name, 'person_name', pr.name,
      'phone', private.phone_for_viewer(c.phone_e164), 'wa_phone', case when c.phone_e164 is not null then regexp_replace(c.phone_e164, '[^0-9]', '', 'g') end,
      'reached_at', cl.reached_at) order by cl.reached_at nulls first, b.business_date, b.bracket_start)
    from public.shift_call_list cl
    join public.bookings b on b.id = cl.booking_id
    join public.persons pr on pr.id = b.person_id
    left join public.contacts c on c.id = pr.contact_id
    join public.providers pv on pv.id = b.provider_id
    where cl.location_id = p_location_id and cl.entity_id = v_entity and b.business_date >= private.business_date(p_location_id) - 1), '[]'::jsonb);
end;
$$;

grant execute on function
  public.desk_contact_lookup(uuid, text), public.booking_day(uuid, date), public.bracket_inputs(uuid),
  public.book(uuid, jsonb), public.cancel_booking(uuid, uuid, text), public.move_booking(uuid, uuid, jsonb),
  public.search_bookings(uuid, text, date), public.mark_call_reached(uuid, uuid, boolean), public.call_list(uuid)
to authenticated;
