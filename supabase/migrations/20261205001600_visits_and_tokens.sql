-- Phase 4: arrival. Visits, token numbers (main, D, P), queue entries, check-in and
-- walk-in, headcount, the estimate, the overrun check, undo and corrections, and the
-- projection rebuild. Every write is one event; projections are rebuildable from events.

-- ---------------------------------------------------------------- tables
create table public.token_counters (
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  business_date date not null,
  series text not null check (series in ('main', 'D', 'P')),
  last_number int not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (location_id, business_date, series)
);
create index token_counters_entity_idx on public.token_counters (entity_id, location_id, business_date);
create trigger token_counters_updated_at before update on public.token_counters for each row execute function private.set_updated_at();
alter table public.token_counters enable row level security;
create policy token_counters_read on public.token_counters for select to authenticated
  using (entity_id = (select private.current_entity_id()) and location_id = any ((select private.my_location_ids())::uuid[]));
grant select on public.token_counters to authenticated;

create table public.visits (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  business_date date not null,
  person_id uuid references public.persons (id),
  booking_id uuid references public.bookings (id),
  kind text not null check (kind in ('booking', 'walk_in', 'direct', 'otc')),
  token_series text not null check (token_series in ('main', 'D', 'P')),
  token_number int not null check (token_number > 0),
  headcount int not null default 1 check (headcount between 1 and 50),
  hall_id uuid references public.halls (id),
  first_provider_id uuid references public.providers (id),
  source_counter_id uuid references public.counters (id),
  status text not null default 'open' check (status in ('open', 'closed', 'undone')),
  outcome text check (outcome in ('complete', 'incomplete')),
  checked_in_at timestamptz not null default now(),
  checked_out_at timestamptz,
  checkout_kind text check (checkout_kind in ('manual', 'idle', 'day_end', 'pickup')),
  last_activity_at timestamptz not null default now(),
  cap_override boolean not null default false,
  no_mobile boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (location_id, business_date, token_series, token_number)
);
create index visits_entity_location_date_idx on public.visits (entity_id, location_id, business_date);
create index visits_person_idx on public.visits (person_id, business_date);
create unique index visits_booking_unique on public.visits (booking_id) where booking_id is not null and status <> 'undone';
create trigger visits_updated_at before update on public.visits for each row execute function private.set_updated_at();
alter table public.visits enable row level security;
create policy visits_read on public.visits for select to authenticated
  using (entity_id = (select private.current_entity_id())
         and location_id = any ((select private.my_location_ids())::uuid[])
         and (select private.has_permission('visits.view')));
grant select on public.visits to authenticated;

create table public.visit_tags (
  entity_id uuid not null references public.entities (id),
  visit_id uuid not null references public.visits (id),
  tag_id uuid not null references public.tags (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (visit_id, tag_id)
);
create index visit_tags_entity_idx on public.visit_tags (entity_id, visit_id);
alter table public.visit_tags enable row level security;
create policy visit_tags_read on public.visit_tags for select to authenticated
  using (entity_id = (select private.current_entity_id()) and (select private.has_permission('visits.view')));
grant select on public.visit_tags to authenticated;

create table public.queue_entries (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  queue_id uuid not null references public.queues (id),
  visit_id uuid not null references public.visits (id),
  shift_id uuid references public.shifts (id),
  provider_id uuid references public.providers (id),
  sort_key numeric not null,
  state text not null default 'waiting'
    check (state in ('waiting', 'called', 'in_service', 'served', 'moved_back', 'missed', 'transferred_out', 'left', 'undone')),
  recall_count int not null default 0,
  moveback_cycles int not null default 0,
  label text check (label in ('returning', 'transferred', 'direct')),
  entered_at timestamptz not null default now(),
  origin_checkin_at timestamptz not null,
  last_called_at timestamptz,
  called_by_counter_id uuid references public.counters (id),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index queue_entries_entity_location_idx on public.queue_entries (entity_id, location_id, entered_at);
create index queue_entries_queue_open_idx on public.queue_entries (queue_id, sort_key) where closed_at is null;
create index queue_entries_visit_idx on public.queue_entries (visit_id);
create trigger queue_entries_updated_at before update on public.queue_entries for each row execute function private.set_updated_at();
alter table public.queue_entries enable row level security;
create policy queue_entries_read on public.queue_entries for select to authenticated
  using (entity_id = (select private.current_entity_id())
         and location_id = any ((select private.my_location_ids())::uuid[])
         and (select private.has_permission('visits.view')));
grant select on public.queue_entries to authenticated;

-- QR short links on prints (03 §13): one code per location; scans counted per day.
create table public.qr_links (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id) unique,
  code text not null unique check (code ~ '^[a-z0-9]{8}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index qr_links_entity_idx on public.qr_links (entity_id, location_id);
alter table public.qr_links enable row level security;
create policy qr_links_read on public.qr_links for select to authenticated
  using (entity_id = (select private.current_entity_id()) and location_id = any ((select private.my_location_ids())::uuid[]));
grant select on public.qr_links to authenticated;

create table public.qr_scans (
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  business_date date not null,
  scans int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (location_id, business_date)
);
create index qr_scans_entity_idx on public.qr_scans (entity_id, location_id, business_date);
alter table public.qr_scans enable row level security;
create policy qr_scans_read on public.qr_scans for select to authenticated
  using (entity_id = (select private.current_entity_id()) and location_id = any ((select private.my_location_ids())::uuid[]));
grant select on public.qr_scans to authenticated;

-- ---------------------------------------------------------------- helpers
-- Live updates (06 §3): kind and ids only, never names or phones. A no-op where Realtime
-- is not installed (local tests).
create or replace function private.broadcast(p_topic text, p_kind text, p_ids jsonb default '{}')
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if to_regprocedure('realtime.send(jsonb, text, text, boolean)') is not null then
    execute 'select realtime.send($1, $2, $3, true)' using jsonb_build_object('kind', p_kind) || p_ids, p_kind, p_topic;
  end if;
exception when others then
  null; -- a broadcast never fails the write; screens re-read every 15 s anyway
end;
$$;

create or replace function private.broadcast_location(p_location uuid, p_kind text, p_ids jsonb default '{}', p_queue uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.broadcast('location:' || p_location || ':frontdesk', p_kind, p_ids);
  if p_queue is not null then perform private.broadcast('queue:' || p_queue, p_kind, p_ids); end if;
end;
$$;

-- Next number in a series, under a row lock (06 §2 concurrency). The main series starts
-- each business day at the location's starting number; D and P start at 1.
create or replace function private.issue_token(p_entity uuid, p_location uuid, p_date date, p_series text)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare v_start int; v_n int;
begin
  select case when p_series = 'main' then token_start else 1 end into v_start from public.locations where id = p_location;
  insert into public.token_counters (entity_id, location_id, business_date, series, last_number)
  values (p_entity, p_location, p_date, p_series, v_start)
  on conflict (location_id, business_date, series) do update set last_number = public.token_counters.last_number + 1
  returning last_number into v_n;
  return v_n;
end;
$$;

-- The provider's median service minutes (03 §5.4): 30-day median once 30 days of served
-- visits exist, today's median once 5 are served today, otherwise the target (D-0036).
-- Service times come from queue.served events (phase 5); until then the target applies.
create or replace function private.provider_median(p_provider uuid, p_location uuid)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_target int; v_today numeric; v_today_n int; v_30 numeric; v_days int;
begin
  select target_minutes into v_target from public.providers where id = p_provider;
  select percentile_cont(0.5) within group (order by (e.data ->> 'service_seconds')::numeric / 60), count(*)
    into v_today, v_today_n
  from public.events e
  where e.kind = 'queue.served' and e.location_id = p_location and (e.data ->> 'provider_id')::uuid = p_provider
    and e.occurred_at >= now() - interval '24 hours' and (e.data ->> 'business_date')::date = private.business_date(p_location)
    and not exists (select 1 from public.events r where r.reverses_event_id = e.id);
  if v_today_n >= 5 then return v_today; end if;
  select percentile_cont(0.5) within group (order by (e.data ->> 'service_seconds')::numeric / 60),
         count(distinct (e.data ->> 'business_date'))
    into v_30, v_days
  from public.events e
  where e.kind = 'queue.served' and (e.data ->> 'provider_id')::uuid = p_provider and e.occurred_at >= now() - interval '30 days'
    and not exists (select 1 from public.events r where r.reverses_event_id = e.id);
  if v_days >= 30 then return v_30; end if;
  return coalesce(v_target, 10);
end;
$$;

-- The estimate as a range (03 §5.4): ahead x median, rounded down and up to 10 minutes.
create or replace function private.estimate_range(p_ahead int, p_median numeric)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object('minutes', round(p_ahead * p_median), 'low', (floor(round(p_ahead * p_median) / 10) * 10)::int,
    'high', (floor(round(p_ahead * p_median) / 10) * 10 + 10)::int)
$$;

create or replace function private.waiting_ahead(p_queue uuid, p_sort_key numeric default null)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int from public.queue_entries q
  where q.queue_id = p_queue and q.closed_at is null and q.state in ('waiting', 'moved_back')
    and (p_sort_key is null or q.sort_key < p_sort_key)
$$;

-- A shift is "on" for arrivals until its end plus the overrun limit.
create or replace function private.shift_open_now(s public.shifts)
returns boolean
language sql
stable
set search_path = ''
as $$
  select s.status = 'active' and s.business_date = private.business_date(s.location_id)
    and now() < s.ends_at + make_interval(mins => coalesce(s.overrun_minutes, 15))
$$;

-- Records a desk prompt and the answer, when the screen showed one (prompt.shown / answered).
create or replace function private.log_prompt(p_entity uuid, p_location uuid, p_cid uuid, p jsonb, p_visit uuid default null, p_booking uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if jsonb_typeof(p) <> 'object' or coalesce(p ->> 'prompt', '') !~ '^[a-z_]{3,30}$' then return; end if;
  perform private.write_event(p_entity, p_location, 'prompt.shown', private.sub_event_id(p_cid, 'prompt_shown'),
    jsonb_build_object('prompt', p ->> 'prompt', 'offered', p -> 'offered'), p_booking, p_visit);
  perform private.write_event(p_entity, p_location, 'prompt.answered', private.sub_event_id(p_cid, 'prompt_answered'),
    jsonb_build_object('prompt', p ->> 'prompt', 'answer', p -> 'answer'), p_booking, p_visit);
end;
$$;

-- Opens a visit and its queue entry, writes the arrival event. Returns the visit id.
create or replace function private.open_visit(p_entity uuid, p_cid uuid, p_kind text, p_series text, p_person uuid,
  p_booking uuid, s public.shifts, p_headcount int, p_counter uuid, p_cap_override boolean, p_no_mobile boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_date date := private.business_date(s.location_id); v_n int; v_visit uuid; v_entry uuid; v_event text;
begin
  v_n := private.issue_token(p_entity, s.location_id, v_date, p_series);
  insert into public.visits (entity_id, location_id, business_date, person_id, booking_id, kind, token_series, token_number, headcount,
    hall_id, first_provider_id, source_counter_id, cap_override, no_mobile, created_by)
  values (p_entity, s.location_id, v_date, p_person, p_booking, p_kind, p_series, v_n, coalesce(p_headcount, 1),
    s.hall_id, s.provider_id, p_counter, p_cap_override, p_no_mobile, (select auth.uid()))
  returning id into v_visit;
  insert into public.queue_entries (entity_id, location_id, queue_id, visit_id, shift_id, provider_id, sort_key, state, label, origin_checkin_at)
  values (p_entity, s.location_id, s.queue_id, v_visit, s.id, s.provider_id, extract(epoch from now())::numeric,
    case when p_kind = 'direct' then 'in_service' else 'waiting' end, case when p_kind = 'direct' then 'direct' end, now())
  returning id into v_entry;
  v_event := case p_kind when 'booking' then 'visit.checked_in' when 'walk_in' then 'visit.walk_in' when 'direct' then 'visit.direct' else 'visit.otc' end;
  perform private.write_event(p_entity, s.location_id, v_event, p_cid,
    jsonb_build_object('token_series', p_series, 'token_number', v_n, 'shift_id', s.id, 'queue_id', s.queue_id, 'provider_id', s.provider_id,
      'hall_id', s.hall_id, 'headcount', coalesce(p_headcount, 1), 'business_date', v_date, 'sort_key', extract(epoch from now())::numeric),
    p_booking, v_visit, p_counter, null, v_entry);
  perform private.broadcast_location(s.location_id, v_event, jsonb_build_object('visit_id', v_visit), s.queue_id);
  return v_visit;
end;
$$;

-- What the token screen and the print show (03 §5.4, §13). No phone; the name only for staff.
create or replace function private.token_view(p_visit uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v public.visits; q public.queue_entries; v_ahead int; v_median numeric; v_result jsonb;
begin
  select * into v from public.visits where id = p_visit;
  if v.id is null then return null; end if;
  select * into q from public.queue_entries where visit_id = v.id order by created_at desc limit 1;
  v_ahead := case when q.id is not null and q.state in ('waiting', 'moved_back') then private.waiting_ahead(q.queue_id, q.sort_key) else 0 end;
  v_median := case when q.provider_id is not null then private.provider_median(q.provider_id, v.location_id) end;
  select jsonb_build_object(
    'visit_id', v.id, 'token_series', v.token_series, 'token_number', v.token_number,
    'token', case v.token_series when 'main' then coalesce(pv.display_prefix || '-', '') || v.token_number else v.token_series || '-' || v.token_number end,
    'kind', v.kind, 'status', v.status, 'headcount', v.headcount, 'checked_in_at', v.checked_in_at, 'business_date', v.business_date,
    'provider_name', pv.name, 'counter_name', c.name, 'counter_number', c.number, 'hall_name', h.name,
    'person_name', case when private.has_permission('contacts.view') then pr.name end,
    'booking_reference', b.reference, 'ahead', v_ahead, 'median_minutes', v_median,
    'estimate', case when v_median is not null then private.estimate_range(v_ahead, v_median) end,
    'queue_entry_id', q.id, 'state', q.state, 'location_name', l.name,
    'event_id', (select a.id from public.events a where a.visit_id = v.id and a.kind in ('visit.checked_in', 'visit.walk_in', 'visit.direct', 'visit.otc') limit 1), 'organisation_name', e.name, 'location_id', v.location_id,
    'wa_phone', case when ct.phone_e164 is not null and private.has_permission('visits.create') then regexp_replace(ct.phone_e164, '[^0-9]', '', 'g') end,
    'template', private.setting_value(v.entity_id, 'messages.token_template', v.location_id))
  into v_result
  from public.locations l join public.entities e on e.id = l.entity_id
  left join public.providers pv on pv.id = q.provider_id
  left join public.shifts s on s.id = q.shift_id
  left join public.counters c on c.id = s.counter_id
  left join public.halls h on h.id = v.hall_id
  left join public.persons pr on pr.id = v.person_id
  left join public.contacts ct on ct.id = pr.contact_id
  left join public.bookings b on b.id = v.booking_id
  where l.id = v.location_id;
  return v_result;
end;
$$;

-- ---------------------------------------------------------------- arrival writes
-- Check-in of a booking (03 §5.1). p: switch_shift_id (when the booked provider is off
-- shift and the visitor accepts another), headcount, prompt.
create or replace function public.check_in(p_client_event_id uuid, p_booking_id uuid, p jsonb default '{}')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('visits.create');
  v_prior jsonb; b public.bookings; s public.shifts; v_switch uuid := nullif(p ->> 'switch_shift_id', '')::uuid;
  v_visit uuid; v_counter uuid := nullif(p ->> 'source_counter_id', '')::uuid; v_no_mobile boolean;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'check_in');
  if v_prior is not null then return v_prior; end if;
  select * into b from public.bookings where id = p_booking_id and entity_id = v_entity for update;
  if b.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(b.location_id);
  if b.status <> 'booked' then perform private.fail('booking_closed'); end if;
  if b.business_date <> private.business_date(b.location_id) then perform private.fail('not_today'); end if;
  if v_counter is not null and not exists (select 1 from public.counters where id = v_counter and location_id = b.location_id and deleted_at is null) then
    v_counter := null;
  end if;

  select * into s from public.shifts where id = coalesce(v_switch, b.shift_id);
  if v_switch is null then
    if not private.shift_open_now(s) then perform private.fail('provider_not_on_shift'); end if;
  else
    if s.id is null or s.location_id <> b.location_id or not private.shift_open_now(s) or now() < s.starts_at - interval '2 hours' then
      perform private.fail('invalid_shift');
    end if;
  end if;

  select no_mobile into v_no_mobile from public.bookings where id = b.id;
  v_visit := private.open_visit(v_entity, p_client_event_id, 'booking', 'main', b.person_id, b.id, s,
    least(greatest(coalesce((p ->> 'headcount')::int, 1), 1), 50), v_counter, false, v_no_mobile);
  update public.bookings set status = 'closed', outcome = case when v_switch is null or s.provider_id = b.provider_id then 'checked_in' else 'switched_provider' end
  where id = b.id;
  perform private.log_prompt(v_entity, b.location_id, p_client_event_id, p -> 'prompt', v_visit, b.id);
  perform private.audit(v_entity, 'visits.checked_in', 'visit', v_visit::text, jsonb_build_object('booking_id', b.id, 'switched', v_switch is not null), b.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'check_in', private.token_view(v_visit));
end;
$$;

-- The visitor leaves rather than see another provider: never a no-show (03 §5.1).
create or replace function public.decline_switch(p_client_event_id uuid, p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('visits.create'); v_prior jsonb; b public.bookings;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'decline_switch');
  if v_prior is not null then return v_prior; end if;
  select * into b from public.bookings where id = p_booking_id and entity_id = v_entity for update;
  if b.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(b.location_id);
  if b.status <> 'booked' then perform private.fail('booking_closed'); end if;
  update public.bookings set status = 'closed', outcome = 'showed_declined' where id = b.id;
  perform private.write_event(v_entity, b.location_id, 'booking.declined', p_client_event_id, jsonb_build_object('shift_id', b.shift_id), b.id);
  perform private.audit(v_entity, 'bookings.declined', 'booking', b.id::text, '{}', b.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'decline_switch', jsonb_build_object('ok', true));
end;
$$;

-- Walk-in (03 §5.2): today only, the shift's walk-in cap decides (hard or soft with a reason).
-- p: person_id | phone + name | no_mobile (+ name); shift_id; override_reason; headcount;
-- consent; source_counter_id; prompt.
create or replace function public.walk_in(p_client_event_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('visits.walk_in');
  v_prior jsonb; s public.shifts; v_person uuid; v_visit uuid; v_n int; v_override boolean := false;
  v_reason text := nullif(btrim(coalesce(p ->> 'override_reason', '')), '');
  v_counter uuid := nullif(p ->> 'source_counter_id', '')::uuid;
  v_no_mobile boolean := coalesce((p ->> 'no_mobile')::boolean, false);
  v_contact uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'walk_in');
  if v_prior is not null then return v_prior; end if;
  select * into s from public.shifts where id = nullif(p ->> 'shift_id', '')::uuid and entity_id = v_entity for update;
  if s.id is null then perform private.fail('invalid_shift'); end if;
  perform private.require_location(s.location_id);
  if not private.shift_open_now(s) then perform private.fail('provider_not_on_shift'); end if;
  if v_no_mobile and not private.has_permission('bookings.no_mobile') then perform private.fail('forbidden', 'bookings.no_mobile'); end if;
  -- Only the front desk issues walk-in tokens (#33, fixed).
  if v_counter is not null and not exists (select 1 from public.counters where id = v_counter and location_id = s.location_id and type = 'front_desk' and deleted_at is null) then
    perform private.fail('counter_cannot_walk_in');
  end if;

  select count(*)::int into v_n from public.visits v join public.queue_entries q on q.visit_id = v.id
  where q.shift_id = s.id and v.kind = 'walk_in' and v.status <> 'undone';
  if s.walkin_cap is not null and v_n >= s.walkin_cap then
    if s.walkin_block = 'hard' then perform private.fail('cap_reached'); end if;
    if v_reason is null or char_length(v_reason) < 3 then perform private.fail('cap_reason_required'); end if;
    if not private.has_permission('caps.override') then perform private.fail('forbidden', 'caps.override'); end if;
    v_override := true;
  end if;

  v_person := private.resolve_person(v_entity, p);
  v_visit := private.open_visit(v_entity, p_client_event_id, 'walk_in', 'main', v_person, null, s,
    least(greatest(coalesce((p ->> 'headcount')::int, 1), 1), 50), v_counter, v_override, v_no_mobile);
  if v_override then
    perform private.write_event(v_entity, s.location_id, 'cap.override', private.sub_event_id(p_client_event_id, 'cap'),
      jsonb_build_object('shift_id', s.id, 'cap', 'walkin', 'cap_value', s.walkin_cap, 'issued', v_n), null, v_visit, v_counter, v_reason);
  end if;
  if v_no_mobile then
    perform private.write_event(v_entity, s.location_id, 'no_mobile.used', private.sub_event_id(p_client_event_id, 'no_mobile'), '{}', null, v_visit, v_counter);
  end if;
  select contact_id into v_contact from public.persons where id = v_person;
  if v_contact is not null and coalesce((p ->> 'consent')::boolean, false) then
    insert into public.consents (entity_id, contact_id, location_id, given, channel, source, recorded_by)
    values (v_entity, v_contact, s.location_id, true, 'messages', 'desk', (select auth.uid()));
  end if;
  perform private.log_prompt(v_entity, s.location_id, p_client_event_id, p -> 'prompt', v_visit);
  perform private.audit(v_entity, 'visits.walk_in', 'visit', v_visit::text, jsonb_build_object('no_mobile', v_no_mobile, 'cap_override', v_override), s.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'walk_in', private.token_view(v_visit));
end;
$$;

create or replace function public.set_headcount(p_client_event_id uuid, p_visit_id uuid, p_headcount int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('visits.create'); v_prior jsonb; v public.visits; v_event uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_headcount');
  if v_prior is not null then return v_prior; end if;
  select * into v from public.visits where id = p_visit_id and entity_id = v_entity for update;
  if v.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(v.location_id);
  if v.status <> 'open' then perform private.fail('visit_closed'); end if;
  if p_headcount is null or p_headcount not between 1 and 50 then perform private.fail('invalid_headcount'); end if;
  update public.visits set headcount = p_headcount, last_activity_at = now() where id = v.id;
  v_event := private.write_event(v_entity, v.location_id, 'visit.headcount_set', p_client_event_id,
    jsonb_build_object('headcount', p_headcount, 'previous', v.headcount), null, v.id);
  perform private.broadcast('hall:' || v.hall_id, 'visit.headcount_set', jsonb_build_object('visit_id', v.id));
  perform private.audit(v_entity, 'visits.headcount_set', 'visit', v.id::text, jsonb_build_object('headcount', p_headcount), v.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'set_headcount', jsonb_build_object('ok', true, 'headcount', p_headcount, 'event_id', v_event));
end;
$$;

-- ---------------------------------------------------------------- reads
create or replace function public.token_view(p_visit_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('visits.view'); v_loc uuid;
begin
  select location_id into v_loc from public.visits where id = p_visit_id and entity_id = v_entity;
  if v_loc is null then perform private.fail('not_found'); end if;
  perform private.require_location(v_loc);
  return private.token_view(p_visit_id);
end;
$$;

-- The overrun check before the token prints (03 §5.3). Advice only: never blocks.
create or replace function public.overrun_check(p_shift_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_entity(); s public.shifts; v_median numeric; v_finish timestamptz; v_limit timestamptz;
  v_alts jsonb; v_next jsonb;
begin
  select * into s from public.shifts where id = p_shift_id and entity_id = v_entity;
  if s.id is null then perform private.fail('invalid_shift'); end if;
  perform private.require_location(s.location_id);
  if coalesce(private.setting_value(v_entity, 'prompts.overrun_enabled', s.location_id), 'true'::jsonb) = 'false'::jsonb then
    return jsonb_build_object('over', false);
  end if;
  v_median := private.provider_median(s.provider_id, s.location_id);
  v_finish := greatest(now(), s.starts_at) + make_interval(secs => ((private.waiting_ahead(s.queue_id) + 1) * v_median * 60)::int);
  v_limit := s.ends_at + make_interval(mins => coalesce(s.overrun_minutes, 15));
  if v_finish <= v_limit then return jsonb_build_object('over', false, 'finish_at', v_finish, 'limit_at', v_limit); end if;
  select coalesce(jsonb_agg(x order by x ->> 'finish_at'), '[]'::jsonb) into v_alts from (
    select jsonb_build_object('shift_id', o.id, 'provider_name', pv.name, 'counter_name', c.name, 'finish_at', f.finish_at) x
    from public.shifts o
    join public.providers pv on pv.id = o.provider_id
    join public.counters c on c.id = o.counter_id
    cross join lateral (select greatest(now(), o.starts_at) + make_interval(secs => ((private.waiting_ahead(o.queue_id) + 1)
      * private.provider_median(o.provider_id, o.location_id) * 60)::int) as finish_at) f
    where o.location_id = s.location_id and o.hall_id = s.hall_id and o.id <> s.id and private.shift_open_now(o)
      and o.starts_at <= now() + interval '30 minutes'
      and f.finish_at <= o.ends_at + make_interval(mins => coalesce(o.overrun_minutes, 15))) y(x);
  select jsonb_build_object('shift_id', n.id, 'business_date', n.business_date, 'starts_at', n.starts_at) into v_next
  from public.shifts n where n.provider_id = s.provider_id and n.location_id = s.location_id and n.status = 'active' and n.starts_at > s.ends_at
  order by n.starts_at limit 1;
  return jsonb_build_object('over', true, 'finish_at', v_finish, 'limit_at', v_limit,
    'over_minutes', ceil(extract(epoch from v_finish - v_limit) / 60)::int, 'provider_name', (select name from public.providers where id = s.provider_id),
    'alternatives', v_alts, 'next_shift', v_next);
end;
$$;

-- Everything the front desk screen needs in one read (06 §2).
create or replace function public.front_desk_view(p_location_id uuid, p_counter_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('visits.view'); v_date date; v_names boolean := private.has_permission('contacts.view');
begin
  perform private.require_location(p_location_id);
  v_date := private.business_date(p_location_id);
  return jsonb_build_object(
    'business_date', v_date,
    'auto_print', coalesce(private.setting_value(v_entity, 'counters.auto_print', p_location_id, 'counter', p_counter_id), 'true'::jsonb),
    'booked', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'reference', b.reference, 'person_name', case when v_names then pr.name end,
        'phone', private.phone_for_viewer(c.phone_e164), 'provider_name', pv.name, 'provider_id', b.provider_id, 'shift_id', b.shift_id,
        'bracket_start', b.bracket_start, 'source_kind', b.source_kind, 'no_mobile', b.no_mobile,
        'provider_on_shift', private.shift_open_now(s)) order by b.bracket_start, b.reference)
      from public.bookings b join public.persons pr on pr.id = b.person_id left join public.contacts c on c.id = pr.contact_id
      join public.providers pv on pv.id = b.provider_id join public.shifts s on s.id = b.shift_id
      where b.entity_id = v_entity and b.location_id = p_location_id and b.business_date = v_date and b.status = 'booked'), '[]'::jsonb),
    'visits', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'token_series', v.token_series, 'token_number', v.token_number,
        'token', case v.token_series when 'main' then coalesce(pv.display_prefix || '-', '') || v.token_number else v.token_series || '-' || v.token_number end,
        'person_name', case when v_names then pr.name end, 'provider_name', pv.name, 'kind', v.kind, 'status', v.status, 'outcome', v.outcome,
        'checked_in_at', v.checked_in_at, 'checked_out_at', v.checked_out_at, 'state', q.state, 'last_called_at', q.last_called_at,
        'ahead', case when q.state in ('waiting', 'moved_back') then private.waiting_ahead(q.queue_id, q.sort_key) end,
        'source_counter_id', v.source_counter_id, 'cap_override', v.cap_override, 'booking_source', b.source_kind, 'label', q.label)
        order by v.checked_in_at desc)
      from public.visits v
      left join lateral (select * from public.queue_entries qe where qe.visit_id = v.id order by qe.created_at desc limit 1) q on true
      left join public.providers pv on pv.id = q.provider_id
      left join public.persons pr on pr.id = v.person_id
      left join public.bookings b on b.id = v.booking_id
      where v.entity_id = v_entity and v.location_id = p_location_id and v.business_date = v_date and v.status <> 'undone'), '[]'::jsonb),
    'providers', coalesce((select jsonb_agg(jsonb_build_object('shift_id', s.id, 'provider_name', pv.name, 'counter_name', c.name, 'hall_id', s.hall_id,
        'starts_at', s.starts_at, 'ends_at', s.ends_at, 'on_now', private.shift_open_now(s) and now() >= s.starts_at - interval '30 minutes',
        'waiting', private.waiting_ahead(s.queue_id), 'median_minutes', private.provider_median(s.provider_id, s.location_id),
        'prebook_cap', s.prebook_cap, 'prebook_block', s.prebook_block, 'booked', private.shift_booked_count(s.id),
        'walkin_cap', s.walkin_cap, 'walkin_block', s.walkin_block,
        'walkins', (select count(*) from public.visits v join public.queue_entries q on q.visit_id = v.id where q.shift_id = s.id and v.kind = 'walk_in' and v.status <> 'undone'),
        'online_cap', s.online_cap, 'online', private.shift_booked_count(s.id, 'link')) order by s.starts_at, pv.name)
      from public.shifts s join public.providers pv on pv.id = s.provider_id join public.counters c on c.id = s.counter_id
      where s.entity_id = v_entity and s.location_id = p_location_id and s.business_date = v_date and s.status = 'active'), '[]'::jsonb),
    'halls', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name, 'seats', h.seats,
        'occupied', (select coalesce(sum(v.headcount), 0) from public.visits v where v.hall_id = h.id and v.business_date = v_date and v.status = 'open')))
      from public.halls h where h.location_id = p_location_id and h.deleted_at is null), '[]'::jsonb),
    'desk', case when p_counter_id is not null then jsonb_build_object(
        'check_ins', (select count(*) from public.events e where e.counter_id = p_counter_id and e.kind = 'visit.checked_in' and (e.data ->> 'business_date')::date = v_date
                       and not exists (select 1 from public.events r where r.reverses_event_id = e.id)),
        'walk_ins', (select count(*) from public.events e where e.counter_id = p_counter_id and e.kind = 'visit.walk_in' and (e.data ->> 'business_date')::date = v_date
                       and not exists (select 1 from public.events r where r.reverses_event_id = e.id)),
        'bookings', (select count(*) from public.bookings b where b.source_counter_id = p_counter_id and b.created_at >= now() - interval '24 hours'
                       and private.business_date(b.location_id, b.created_at) = v_date),
        'no_mobile', (select count(*) from public.events e where e.counter_id = p_counter_id and e.kind = 'no_mobile.used' and e.occurred_at >= now() - interval '24 hours'
                       and private.business_date(p_location_id, e.occurred_at) = v_date),
        'overrides', (select count(*) from public.events e where e.counter_id = p_counter_id and e.kind = 'cap.override' and e.occurred_at >= now() - interval '24 hours'
                       and private.business_date(p_location_id, e.occurred_at) = v_date)) end);
end;
$$;

-- Search today's tokens at any counter: "23", "S-23", "D-4", "P-2" (02 §6.1).
create or replace function public.find_token(p_location_id uuid, p_q text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('visits.view'); m text[]; v_series text; v_n int; v_id uuid;
begin
  perform private.require_location(p_location_id);
  m := regexp_match(upper(btrim(coalesce(p_q, ''))), '^(?:([A-Z])-?)?([0-9]{1,5})$');
  if m is null then return null; end if;
  v_series := case when m[1] in ('D', 'P') then m[1] else 'main' end;
  v_n := m[2]::int;
  select id into v_id from public.visits where entity_id = v_entity and location_id = p_location_id
    and business_date = private.business_date(p_location_id) and token_series = v_series and token_number = v_n and status <> 'undone';
  return case when v_id is null then null else private.token_view(v_id) end;
end;
$$;

-- ---------------------------------------------------------------- undo and corrections
-- Reverses one arrival or headcount event (03 §15). Shared by undo and correct.
create or replace function private.reverse_event(p_entity uuid, p_cid uuid, e public.events, p_kind text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare q public.queue_entries;
begin
  if exists (select 1 from public.events r where r.reverses_event_id = e.id) then perform private.fail('already_undone'); end if;
  if e.kind in ('visit.checked_in', 'visit.walk_in', 'visit.direct', 'visit.otc') then
    select * into q from public.queue_entries where id = e.queue_entry_id for update;
    -- Once the visit has moved on (called, served, transferred), undo would rewrite history.
    if q.id is not null and (q.state not in ('waiting', 'in_service') or q.recall_count > 0 or q.last_called_at is not null
       or (q.state = 'in_service' and e.kind <> 'visit.direct')) then
      perform private.fail('cannot_undo');
    end if;
    update public.queue_entries set state = 'undone', closed_at = now() where id = q.id;
    update public.visits set status = 'undone', checked_out_at = now() where id = e.visit_id;
    if e.booking_id is not null then update public.bookings set status = 'booked', outcome = null where id = e.booking_id; end if;
  elsif e.kind = 'visit.headcount_set' then
    update public.visits set headcount = (e.data ->> 'previous')::int where id = e.visit_id and status = 'open';
  else
    perform private.fail('cannot_undo');
  end if;
  perform private.write_event(p_entity, e.location_id, p_kind, p_cid, jsonb_build_object('reversed_kind', e.kind),
    e.booking_id, e.visit_id, e.counter_id, p_reason, e.queue_entry_id, null, e.id);
  perform private.broadcast_location(e.location_id, p_kind, jsonb_build_object('visit_id', e.visit_id), q.queue_id);
end;
$$;

-- The doer's own action, within 60 seconds.
create or replace function public.undo_event(p_client_event_id uuid, p_event_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); v_prior jsonb; e public.events;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'undo_event');
  if v_prior is not null then return v_prior; end if;
  select * into e from public.events where id = p_event_id and entity_id = v_entity;
  if e.id is null then perform private.fail('not_found'); end if;
  if e.location_id is not null then perform private.require_location(e.location_id); end if;
  if e.actor_user_id is distinct from (select auth.uid()) then perform private.fail('not_your_action'); end if;
  if e.occurred_at < now() - interval '60 seconds' then perform private.fail('undo_expired'); end if;
  perform private.reverse_event(v_entity, p_client_event_id, e, 'event.undone', null);
  perform private.audit(v_entity, 'events.undone', 'event', e.id::text, jsonb_build_object('kind', e.kind), e.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'undo_event', jsonb_build_object('ok', true));
end;
$$;

-- After the undo window: a manager's correction with a reason.
create or replace function public.correct_event(p_client_event_id uuid, p_event_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('events.correct'); v_prior jsonb; e public.events;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'correct_event');
  if v_prior is not null then return v_prior; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then perform private.fail('reason_required'); end if;
  select * into e from public.events where id = p_event_id and entity_id = v_entity;
  if e.id is null then perform private.fail('not_found'); end if;
  if e.location_id is not null then perform private.require_location(e.location_id); end if;
  perform private.reverse_event(v_entity, p_client_event_id, e, 'event.corrected', btrim(p_reason));
  perform private.audit(v_entity, 'events.corrected', 'event', e.id::text, jsonb_build_object('kind', e.kind, 'reason', btrim(p_reason)), e.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'correct_event', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- projections
-- Rebuilds queue entry state and visit status/headcount from events alone (06 §1.4).
-- Returns the rebuilt rows; a test compares them with the cached tables.
create or replace function private.project_queue_entries(p_location uuid, p_date date)
returns table (queue_entry_id uuid, visit_id uuid, queue_id uuid, sort_key numeric, state text, recall_count int, label text)
language sql
stable
security definer
set search_path = ''
as $$
  with live as (
    select e.* from public.events e
    where e.location_id = p_location and e.occurred_at >= (p_date::timestamp - interval '1 day') and e.occurred_at < (p_date::timestamp + interval '2 days')
      and e.kind not in ('event.undone', 'event.corrected')
      and not exists (select 1 from public.events r where r.reverses_event_id = e.id)
  ), born as (
    select e.queue_entry_id, e.visit_id, (e.data ->> 'queue_id')::uuid as queue_id, (e.data ->> 'sort_key')::numeric as sort_key, e.kind
    from live e where e.kind in ('visit.checked_in', 'visit.walk_in', 'visit.direct', 'visit.otc') and (e.data ->> 'business_date')::date = p_date
  )
  select b.queue_entry_id, b.visit_id, b.queue_id, b.sort_key,
    case when b.kind = 'visit.direct' then 'in_service' else 'waiting' end, 0, case when b.kind = 'visit.direct' then 'direct' end
  from born b
  union all
  -- Reversed arrivals keep their row (the number is never reused) in the undone state.
  select e.queue_entry_id, e.visit_id, (e.data ->> 'queue_id')::uuid, (e.data ->> 'sort_key')::numeric, 'undone', 0,
    case when e.kind = 'visit.direct' then 'direct' end
  from public.events e
  where e.location_id = p_location and e.kind in ('visit.checked_in', 'visit.walk_in', 'visit.direct', 'visit.otc')
    and (e.data ->> 'business_date')::date = p_date and exists (select 1 from public.events r where r.reverses_event_id = e.id)
$$;

create or replace function private.project_visits(p_location uuid, p_date date)
returns table (visit_id uuid, token_series text, token_number int, headcount int, status text)
language sql
stable
security definer
set search_path = ''
as $$
  select a.visit_id, a.data ->> 'token_series', (a.data ->> 'token_number')::int,
    coalesce((select (h.data ->> 'headcount')::int from public.events h
              where h.visit_id = a.visit_id and h.kind = 'visit.headcount_set'
                and not exists (select 1 from public.events r where r.reverses_event_id = h.id)
              order by h.occurred_at desc, h.id desc limit 1), (a.data ->> 'headcount')::int),
    case when exists (select 1 from public.events r where r.reverses_event_id = a.id) then 'undone' else 'open' end
  from public.events a
  where a.location_id = p_location and a.kind in ('visit.checked_in', 'visit.walk_in', 'visit.direct', 'visit.otc')
    and (a.data ->> 'business_date')::date = p_date
$$;

-- ---------------------------------------------------------------- printing and QR
create or replace function public.print_token(p_visit_id uuid, p_reprint boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('visits.view'); v_loc uuid; v_code text; v_view jsonb;
begin
  select location_id into v_loc from public.visits where id = p_visit_id and entity_id = v_entity;
  if v_loc is null then perform private.fail('not_found'); end if;
  perform private.require_location(v_loc);
  if p_reprint then
    if not private.has_permission('visits.reprint') then perform private.fail('forbidden', 'visits.reprint'); end if;
    perform private.audit(v_entity, 'visits.reprinted', 'visit', p_visit_id::text, '{}', v_loc);
  end if;
  if coalesce(private.setting_value(v_entity, 'print.qr_enabled', v_loc), 'false'::jsonb) = 'true'::jsonb then
    select code into v_code from public.qr_links where location_id = v_loc;
    if v_code is null then
      insert into public.qr_links (entity_id, location_id, code) values (v_entity, v_loc, lower(private.random_code(8)))
      on conflict (location_id) do nothing;
      select code into v_code from public.qr_links where location_id = v_loc;
    end if;
  end if;
  v_view := private.token_view(p_visit_id) - 'wa_phone' - 'template';
  -- Prints never carry a phone, and the visitor's name only on a pickup slip (non-negotiable 12).
  return (v_view - 'person_name') || jsonb_build_object(
    'fields', private.setting_value(v_entity, 'print.token_template', v_loc),
    'shows_wait', coalesce(private.setting_value(v_entity, 'print.token_shows_wait', v_loc), 'true'::jsonb),
    'qr_code', v_code);
end;
$$;

-- Public QR redirect (anon): counts the scan per location per day and returns the link.
create or replace function public.qr_open(p_code text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare l public.qr_links; v_dest text;
begin
  if coalesce(p_code, '') !~ '^[a-z0-9]{8}$' then return null; end if;
  select * into l from public.qr_links where code = p_code;
  if l.id is null then return null; end if;
  v_dest := private.setting_value(l.entity_id, 'print.qr_destination', l.location_id) #>> '{}';
  if v_dest is null or v_dest !~ '^https://' then return null; end if;
  insert into public.qr_scans (entity_id, location_id, business_date, scans) values (l.entity_id, l.location_id, private.business_date(l.location_id), 1)
  on conflict (location_id, business_date) do update set scans = public.qr_scans.scans + 1;
  return v_dest;
end;
$$;

grant execute on function
  public.check_in(uuid, uuid, jsonb), public.decline_switch(uuid, uuid), public.walk_in(uuid, jsonb), public.set_headcount(uuid, uuid, int),
  public.token_view(uuid), public.overrun_check(uuid), public.front_desk_view(uuid, uuid), public.find_token(uuid, text),
  public.undo_event(uuid, uuid), public.correct_event(uuid, uuid, text), public.print_token(uuid, boolean)
to authenticated;
grant execute on function public.qr_open(text) to anon, authenticated;
