-- Shifts (03 §1.7, §1.8; 06 §1.2): by hand, Copy last week, spreadsheet upload (all or
-- nothing), weekly patterns that generate 12 weeks ahead, and closed dates.
-- A shift is provider x date x start to end x service counter, with caps. Two active
-- shifts can never overlap on one counter or for one provider (exclusion constraints).

create table public.shift_patterns (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  provider_id uuid not null references public.providers (id),
  counter_id uuid not null references public.counters (id),
  hall_id uuid references public.halls (id),
  weekday int not null check (weekday between 1 and 7),
  start_time time not null,
  end_time time not null check (end_time > start_time),
  caps jsonb not null default '{}'::jsonb,
  overrun_minutes int not null default 15 check (overrun_minutes between 0 and 240),
  valid_from date not null,
  valid_to date check (valid_to is null or valid_to >= valid_from),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index shift_patterns_entity_location_idx on public.shift_patterns (entity_id, location_id) where deleted_at is null;
create trigger shift_patterns_updated_at before update on public.shift_patterns for each row execute function private.set_updated_at();
alter table public.shift_patterns enable row level security;
create policy shift_patterns_read on public.shift_patterns for select to authenticated
  using (entity_id = (select private.current_entity_id()) and location_id = any ((select private.my_location_ids())::uuid[]));

create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  provider_id uuid not null references public.providers (id),
  counter_id uuid not null references public.counters (id),
  queue_id uuid not null references public.queues (id),
  hall_id uuid not null references public.halls (id),
  business_date date not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  prebook_cap int check (prebook_cap between 0 and 999),
  prebook_block text not null default 'soft' check (prebook_block in ('hard', 'soft')),
  walkin_cap int check (walkin_cap between 0 and 999),
  walkin_block text not null default 'soft' check (walkin_block in ('hard', 'soft')),
  online_cap int check (online_cap between 0 and 999),
  online_block text not null default 'soft' check (online_block in ('hard', 'soft')),
  overrun_minutes int not null default 15 check (overrun_minutes between 0 and 240),
  status text not null default 'active' check (status in ('active', 'cancelled')),
  cancel_reason text,
  pattern_id uuid references public.shift_patterns (id),
  edited boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shifts_no_counter_overlap exclude using gist (counter_id with =, tstzrange(starts_at, ends_at) with &&) where (status = 'active'),
  constraint shifts_no_provider_overlap exclude using gist (provider_id with =, tstzrange(starts_at, ends_at) with &&) where (status = 'active')
);
create index shifts_entity_location_date_idx on public.shifts (entity_id, location_id, business_date);
create unique index shifts_pattern_date on public.shifts (pattern_id, business_date) where pattern_id is not null;
create trigger shifts_updated_at before update on public.shifts for each row execute function private.set_updated_at();
alter table public.shifts enable row level security;
create policy shifts_read on public.shifts for select to authenticated
  using (entity_id = (select private.current_entity_id()) and location_id = any ((select private.my_location_ids())::uuid[]));

create table public.closed_dates (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  date date not null,
  reason text not null default '' check (char_length(reason) <= 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (location_id, date)
);
create index closed_dates_entity_idx on public.closed_dates (entity_id, location_id, date);
alter table public.closed_dates enable row level security;
create policy closed_dates_read on public.closed_dates for select to authenticated
  using (entity_id = (select private.current_entity_id()) and location_id = any ((select private.my_location_ids())::uuid[]));

grant select on public.shift_patterns, public.shifts, public.closed_dates to authenticated;

-- ---------------------------------------------------------------- helpers
create or replace function private.location_tz(p_location uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(l.time_zone, e.default_time_zone) from public.locations l join public.entities e on e.id = l.entity_id where l.id = p_location
$$;

-- Today's business date at a location: its wall clock, minus the day-start hour.
create or replace function private.business_date(p_location uuid, p_at timestamptz default now())
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select ((p_at at time zone private.location_tz(l.id)) - make_interval(hours => l.day_start_hour))::date
  from public.locations l where l.id = p_location
$$;

-- Phase 3 redefines this to look at bookings; until then a shift is never in use.
create or replace function private.shift_in_use(p_shift uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select false $$;

create or replace function private.parse_time(p text, p_column text)
returns time
language plpgsql
immutable
set search_path = ''
as $$
declare v text := lower(btrim(coalesce(p, ''))); m text[];
begin
  m := regexp_match(v, '^([0-9]{1,2})(?::([0-9]{2}))?\s*(am|pm)?$');
  if m is null then perform private.fail('invalid_time', p_column); end if;
  if m[3] is not null and (m[1]::int not between 1 and 12) then perform private.fail('invalid_time', p_column); end if;
  if m[3] is null and m[1]::int > 23 then perform private.fail('invalid_time', p_column); end if;
  if coalesce(m[2], '0')::int > 59 then perform private.fail('invalid_time', p_column); end if;
  return make_time(
    case when m[3] = 'pm' and m[1]::int < 12 then m[1]::int + 12 when m[3] = 'am' and m[1]::int = 12 then 0 else m[1]::int end,
    coalesce(m[2], '0')::int, 0);
end;
$$;

create or replace function private.parse_cap(p text, p_column text)
returns int
language plpgsql
immutable
set search_path = ''
as $$
declare v text := btrim(coalesce(p, ''));
begin
  if v = '' then return null; end if;
  if v !~ '^[0-9]{1,3}$' then perform private.fail('invalid_cap', p_column); end if;
  return v::int;
end;
$$;

create or replace function private.parse_block(p text, p_column text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare v text := lower(btrim(coalesce(p, '')));
begin
  if v = '' then return 'soft'; end if;
  if v not in ('hard', 'soft') then perform private.fail('invalid_block', p_column); end if;
  return v;
end;
$$;

-- Validates one shift and inserts it. r holds text values keyed as in the upload sheet:
-- date, start, end, counter_id, provider_id, hall_id, prebook_cap, prebook_block,
-- walkin_cap, walkin_block, online_cap, online_block, overrun_minutes.
create or replace function private.insert_shift(p_entity uuid, p_location uuid, r jsonb, p_pattern uuid default null, p_edited boolean default true)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_date date;
  v_start time := private.parse_time(r ->> 'start', 'start');
  v_end time := private.parse_time(r ->> 'end', 'end');
  v_counter public.counters;
  v_queue uuid;
  v_provider uuid := nullif(r ->> 'provider_id', '')::uuid;
  v_hall uuid := nullif(r ->> 'hall_id', '')::uuid;
  v_tz text := private.location_tz(p_location);
  v_overrun int;
  v_id uuid;
begin
  begin v_date := (r ->> 'date')::date; exception when others then perform private.fail('invalid_date', 'date'); end;
  if v_date is null then perform private.fail('invalid_date', 'date'); end if;
  if v_end <= v_start then perform private.fail('end_before_start', 'end'); end if;
  select * into v_counter from public.counters where id = nullif(r ->> 'counter_id', '')::uuid and location_id = p_location and deleted_at is null;
  if v_counter.id is null then perform private.fail('invalid_counter', 'counter'); end if;
  if v_counter.type <> 'service' then perform private.fail('not_a_service_counter', 'counter'); end if;
  select queue_id into v_queue from public.queue_counters where counter_id = v_counter.id;
  if v_provider is null or not exists (select 1 from public.provider_locations pl join public.providers p on p.id = pl.provider_id
      where pl.provider_id = v_provider and pl.location_id = p_location and p.deleted_at is null) then
    perform private.fail('invalid_provider', 'provider');
  end if;
  v_hall := coalesce(v_hall, v_counter.default_hall_id, (select id from public.halls where location_id = p_location and is_default and deleted_at is null));
  if not exists (select 1 from public.halls where id = v_hall and location_id = p_location and deleted_at is null) then perform private.fail('invalid_hall', 'hall'); end if;
  v_overrun := coalesce(nullif(btrim(coalesce(r ->> 'overrun_minutes', '')), ''), '15')::int;
  if v_overrun not between 0 and 240 then perform private.fail('invalid_overrun', 'overrun_minutes'); end if;
  if exists (select 1 from public.closed_dates where location_id = p_location and date = v_date) then perform private.fail('date_closed', 'date'); end if;
  insert into public.shifts (entity_id, location_id, provider_id, counter_id, queue_id, hall_id, business_date, starts_at, ends_at,
    prebook_cap, prebook_block, walkin_cap, walkin_block, online_cap, online_block, overrun_minutes, pattern_id, edited)
  values (p_entity, p_location, v_provider, v_counter.id, v_queue, v_hall, v_date,
    (v_date + v_start) at time zone v_tz, (v_date + v_end) at time zone v_tz,
    private.parse_cap(r ->> 'prebook_cap', 'prebook_cap'), private.parse_block(r ->> 'prebook_block', 'prebook_block'),
    private.parse_cap(r ->> 'walkin_cap', 'walkin_cap'), private.parse_block(r ->> 'walkin_block', 'walkin_block'),
    private.parse_cap(r ->> 'online_cap', 'online_cap'), private.parse_block(r ->> 'online_block', 'online_block'),
    v_overrun, p_pattern, p_edited)
  returning id into v_id;
  return v_id;
exception
  when exclusion_violation then
    declare v_c text;
    begin
      get stacked diagnostics v_c = constraint_name;
      if v_c = 'shifts_no_counter_overlap' then perform private.fail('overlaps_counter', 'counter'); end if;
      perform private.fail('overlaps_provider', 'provider');
    end;
  when invalid_text_representation then perform private.fail('invalid_value');
end;
$$;

-- Pulls the QD code and the column out of a caught error: 'QD:code' with detail = column.
create or replace function private.error_row(p_row int, p_message text, p_detail text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object('row', p_row, 'column', nullif(p_detail, ''),
    'problem', case when p_message like 'QD:%' then substr(p_message, 4) else 'invalid_value' end)
$$;

-- ---------------------------------------------------------------- shifts by hand
-- p: date, start, end, counter_id, provider_id, hall_id, caps and blocks, overrun_minutes.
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
    -- Edit = cancel the old row and write the new one, so its bookings move with it (phase 3).
    update public.shifts set status = 'cancelled', cancel_reason = 'edited' where id = v_old.id;
    update public.shifts set pattern_id = null where id = v_old.id;
  end if;
  v_id := private.insert_shift(v_entity, p_location_id, p, v_old.pattern_id, true);
  perform private.audit(v_entity, case when p_shift_id is null then 'shifts.created' else 'shifts.updated' end, 'shift', v_id::text,
    (p - 'provider_name') || jsonb_build_object('replaces', p_shift_id), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'save_shift', jsonb_build_object('id', v_id));
end;
$$;

create or replace function public.cancel_shift(p_client_event_id uuid, p_shift_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('shifts.manage'); v_prior jsonb; v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'cancel_shift');
  if v_prior is not null then return v_prior; end if;
  select location_id into v_loc from public.shifts where id = p_shift_id and entity_id = v_entity and status = 'active';
  if v_loc is null then perform private.fail('not_found'); end if;
  perform private.require_location(v_loc);
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then perform private.fail('reason_required'); end if;
  update public.shifts set status = 'cancelled', cancel_reason = btrim(p_reason), edited = true where id = p_shift_id;
  perform private.audit(v_entity, 'shifts.cancelled', 'shift', p_shift_id::text, jsonb_build_object('reason', btrim(p_reason)), v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'cancel_shift', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- spreadsheet upload
-- rows: [{date, start, end, counter, provider, prebook_cap, prebook_block, walkin_cap,
-- walkin_block, online_cap, overrun_minutes, hall}] as text, counter / provider / hall by
-- name (counter also by number). Every row is checked; if any fails, nothing is saved and
-- each bad row comes back with its column and reason (03 §1.7).
create or replace function public.upload_shifts(p_client_event_id uuid, p_location_id uuid, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('shifts.manage');
  v_prior jsonb;
  v_errors jsonb := '[]'::jsonb;
  v_saved int := 0;
  v_row jsonb;
  v_i int := 0;
  v_r jsonb;
  v_msg text;
  v_detail text;
  v_counter uuid;
  v_provider uuid;
  v_hall uuid;
  v_n int;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'upload_shifts');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then perform private.fail('empty_upload'); end if;
  if jsonb_array_length(p_rows) > 2000 then perform private.fail('upload_too_large'); end if;
  if private.setting_value(v_entity, 'shifts.spreadsheet_upload', p_location_id) = 'false'::jsonb then perform private.fail('upload_off'); end if;

  begin
    for v_row in select value from jsonb_array_elements(p_rows) loop
      v_i := v_i + 1;
      begin
        select id into v_counter from public.counters c where c.location_id = p_location_id and c.deleted_at is null
          and (lower(c.name) = lower(btrim(v_row ->> 'counter')) or c.number::text = btrim(v_row ->> 'counter'))
          order by (lower(c.name) = lower(btrim(v_row ->> 'counter'))) desc limit 1;
        if v_counter is null then perform private.fail('unknown_counter', 'counter'); end if;
        select count(*), min(p.id::text)::uuid into v_n, v_provider from public.providers p join public.provider_locations pl on pl.provider_id = p.id
          where pl.location_id = p_location_id and p.deleted_at is null and lower(p.name) = lower(btrim(v_row ->> 'provider'));
        if v_n = 0 then perform private.fail('unknown_provider', 'provider'); end if;
        if v_n > 1 then perform private.fail('ambiguous_provider', 'provider'); end if;
        v_hall := null;
        if nullif(btrim(coalesce(v_row ->> 'hall', '')), '') is not null then
          select id into v_hall from public.halls h where h.location_id = p_location_id and h.deleted_at is null
            and lower(coalesce(h.name, '')) = lower(btrim(v_row ->> 'hall')) limit 1;
          if v_hall is null then perform private.fail('unknown_hall', 'hall'); end if;
        end if;
        v_r := v_row || jsonb_build_object('counter_id', v_counter, 'provider_id', v_provider, 'hall_id', v_hall);
        perform private.insert_shift(v_entity, p_location_id, v_r, null, true);
        v_saved := v_saved + 1;
      exception when others then
        get stacked diagnostics v_msg = message_text, v_detail = pg_exception_detail;
        v_errors := v_errors || private.error_row(v_i, v_msg, v_detail);
      end;
    end loop;
    if jsonb_array_length(v_errors) > 0 then
      raise exception 'QD:upload_rejected' using errcode = 'QD001';
    end if;
  exception when sqlstate 'QD001' then
    -- Rolls back every row saved above: all or nothing.
    return jsonb_build_object('ok', false, 'errors', v_errors);
  end;
  perform private.audit(v_entity, 'shifts.uploaded', 'location', p_location_id::text, jsonb_build_object('rows', v_saved), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'upload_shifts', jsonb_build_object('ok', true, 'saved', v_saved));
end;
$$;

-- ---------------------------------------------------------------- copy last week
-- Copies the 7 days before p_week_start onto the week starting p_week_start. A shift that
-- would overlap or falls on a closed date is skipped and counted.
create or replace function public.copy_last_week(p_client_event_id uuid, p_location_id uuid, p_week_start date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('shifts.manage');
  v_prior jsonb;
  s public.shifts;
  v_tz text := private.location_tz(p_location_id);
  v_copied int := 0;
  v_skipped int := 0;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'copy_last_week');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  if p_week_start is null then perform private.fail('invalid_date'); end if;
  for s in select * from public.shifts where location_id = p_location_id and status = 'active'
      and business_date between p_week_start - 7 and p_week_start - 1 order by starts_at loop
    begin
      perform private.insert_shift(v_entity, p_location_id, jsonb_build_object(
        'date', s.business_date + 7, 'start', to_char(s.starts_at at time zone v_tz, 'HH24:MI'), 'end', to_char(s.ends_at at time zone v_tz, 'HH24:MI'),
        'counter_id', s.counter_id, 'provider_id', s.provider_id, 'hall_id', s.hall_id,
        'prebook_cap', s.prebook_cap, 'prebook_block', s.prebook_block, 'walkin_cap', s.walkin_cap, 'walkin_block', s.walkin_block,
        'online_cap', s.online_cap, 'online_block', s.online_block, 'overrun_minutes', s.overrun_minutes), null, true);
      v_copied := v_copied + 1;
    exception when others then
      v_skipped := v_skipped + 1;
    end;
  end loop;
  perform private.audit(v_entity, 'shifts.copied_week', 'location', p_location_id::text,
    jsonb_build_object('week_start', p_week_start, 'copied', v_copied, 'skipped', v_skipped), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'copy_last_week', jsonb_build_object('copied', v_copied, 'skipped', v_skipped));
end;
$$;

-- ---------------------------------------------------------------- patterns and generation
-- Generates shifts from active patterns for dates p_from..p_to. Skips closed dates, dates
-- that already have a shift from the same pattern, and anything that would overlap.
create or replace function private.generate_shifts(p_location uuid, p_from date, p_to date, p_pattern uuid default null)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  sp public.shift_patterns;
  d date;
  v_made int := 0;
begin
  for sp in select * from public.shift_patterns where location_id = p_location and deleted_at is null
      and (p_pattern is null or id = p_pattern) loop
    for d in select g::date from generate_series(greatest(p_from, sp.valid_from), least(p_to, coalesce(sp.valid_to, p_to)), interval '1 day') g
        where extract(isodow from g) = sp.weekday loop
      continue when exists (select 1 from public.closed_dates where location_id = p_location and date = d);
      continue when exists (select 1 from public.shifts where pattern_id = sp.id and business_date = d);
      begin
        perform private.insert_shift(sp.entity_id, p_location, jsonb_build_object(
          'date', d, 'start', to_char(sp.start_time, 'HH24:MI'), 'end', to_char(sp.end_time, 'HH24:MI'),
          'counter_id', sp.counter_id, 'provider_id', sp.provider_id, 'hall_id', sp.hall_id,
          'prebook_cap', sp.caps ->> 'prebook_cap', 'prebook_block', sp.caps ->> 'prebook_block',
          'walkin_cap', sp.caps ->> 'walkin_cap', 'walkin_block', sp.caps ->> 'walkin_block',
          'online_cap', sp.caps ->> 'online_cap', 'online_block', sp.caps ->> 'online_block',
          'overrun_minutes', sp.overrun_minutes), sp.id, false);
        v_made := v_made + 1;
      exception when others then
        null; -- a hand-made shift holds this slot; the hand-made one wins
      end;
    end loop;
  end loop;
  return v_made;
end;
$$;

-- Removes a pattern's future generated shifts that nobody edited and nothing uses.
create or replace function private.clear_pattern_future(p_pattern uuid, p_from date)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.shifts s where s.pattern_id = p_pattern and s.business_date >= p_from and not s.edited
    and not private.shift_in_use(s.id)
$$;

-- p: provider_id, counter_id, hall_id, weekday (1 = Monday), start, end, caps
-- {prebook_cap, prebook_block, walkin_cap, walkin_block, online_cap, online_block},
-- overrun_minutes, valid_from, valid_to.
create or replace function public.save_shift_pattern(p_client_event_id uuid, p_location_id uuid, p_pattern_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('shifts.manage');
  v_prior jsonb;
  v_id uuid := p_pattern_id;
  v_today date;
  v_start time := private.parse_time(p ->> 'start', 'start');
  v_end time := private.parse_time(p ->> 'end', 'end');
  v_weekday int := (p ->> 'weekday')::int;
  v_from date;
  v_to date := nullif(p ->> 'valid_to', '')::date;
  v_caps jsonb;
  v_made int;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_shift_pattern');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  v_today := private.business_date(p_location_id);
  v_from := coalesce(nullif(p ->> 'valid_from', '')::date, v_today);
  if v_weekday is null or v_weekday not between 1 and 7 then perform private.fail('invalid_weekday'); end if;
  if v_end <= v_start then perform private.fail('end_before_start'); end if;
  if v_to is not null and v_to < v_from then perform private.fail('invalid_date'); end if;
  v_caps := jsonb_strip_nulls(jsonb_build_object(
    'prebook_cap', private.parse_cap(p ->> 'prebook_cap', 'prebook_cap'), 'prebook_block', private.parse_block(p ->> 'prebook_block', 'prebook_block'),
    'walkin_cap', private.parse_cap(p ->> 'walkin_cap', 'walkin_cap'), 'walkin_block', private.parse_block(p ->> 'walkin_block', 'walkin_block'),
    'online_cap', private.parse_cap(p ->> 'online_cap', 'online_cap'), 'online_block', private.parse_block(p ->> 'online_block', 'online_block')));
  -- Validate counter, provider and hall the same way a shift is validated.
  perform private.require_counters_at(p_location_id, array[(p ->> 'counter_id')::uuid], array['service']);
  if not exists (select 1 from public.provider_locations where provider_id = (p ->> 'provider_id')::uuid and location_id = p_location_id) then
    perform private.fail('invalid_provider');
  end if;
  if nullif(p ->> 'hall_id', '') is not null and not exists (select 1 from public.halls where id = (p ->> 'hall_id')::uuid and location_id = p_location_id and deleted_at is null) then
    perform private.fail('invalid_hall');
  end if;
  if v_id is null then
    insert into public.shift_patterns (entity_id, location_id, provider_id, counter_id, hall_id, weekday, start_time, end_time, caps, overrun_minutes, valid_from, valid_to)
    values (v_entity, p_location_id, (p ->> 'provider_id')::uuid, (p ->> 'counter_id')::uuid, nullif(p ->> 'hall_id', '')::uuid, v_weekday, v_start, v_end, v_caps,
      coalesce((p ->> 'overrun_minutes')::int, 15), v_from, v_to)
    returning id into v_id;
  else
    if private.record_location('shift_patterns', v_id) <> p_location_id then perform private.fail('not_found'); end if;
    update public.shift_patterns set provider_id = (p ->> 'provider_id')::uuid, counter_id = (p ->> 'counter_id')::uuid,
      hall_id = nullif(p ->> 'hall_id', '')::uuid, weekday = v_weekday, start_time = v_start, end_time = v_end, caps = v_caps,
      overrun_minutes = coalesce((p ->> 'overrun_minutes')::int, 15), valid_from = v_from, valid_to = v_to
    where id = v_id;
    perform private.clear_pattern_future(v_id, v_today);
  end if;
  v_made := private.generate_shifts(p_location_id, v_today, v_today + 83, v_id);
  perform private.audit(v_entity, case when p_pattern_id is null then 'shift_patterns.created' else 'shift_patterns.updated' end, 'shift_pattern', v_id::text,
    p || jsonb_build_object('generated', v_made), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'save_shift_pattern', jsonb_build_object('id', v_id, 'generated', v_made));
end;
$$;

create or replace function public.delete_shift_pattern(p_client_event_id uuid, p_pattern_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('shifts.manage'); v_prior jsonb; v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_shift_pattern');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.record_location('shift_patterns', p_pattern_id);
  update public.shift_patterns set deleted_at = now() where id = p_pattern_id;
  perform private.clear_pattern_future(p_pattern_id, private.business_date(v_loc));
  perform private.audit(v_entity, 'shift_patterns.deleted', 'shift_pattern', p_pattern_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_shift_pattern', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- closed dates
create or replace function public.set_closed_date(p_client_event_id uuid, p_location_id uuid, p_date date, p_closed boolean, p_reason text default '')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('shifts.manage'); v_prior jsonb; v_removed int := 0;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_closed_date');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  if p_date is null then perform private.fail('invalid_date'); end if;
  if p_closed then
    insert into public.closed_dates (entity_id, location_id, date, reason) values (v_entity, p_location_id, p_date, left(btrim(coalesce(p_reason, '')), 120))
    on conflict (location_id, date) do update set reason = excluded.reason;
    -- Generated shifts on that day go; hand-made ones stay for the manager to decide.
    with d as (
      delete from public.shifts s where s.location_id = p_location_id and s.business_date = p_date and s.pattern_id is not null
        and not s.edited and not private.shift_in_use(s.id) returning 1)
    select count(*) into v_removed from d;
  else
    delete from public.closed_dates where location_id = p_location_id and date = p_date;
    perform private.generate_shifts(p_location_id, p_date, p_date);
  end if;
  perform private.audit(v_entity, case when p_closed then 'closed_dates.added' else 'closed_dates.removed' end, 'location', p_location_id::text,
    jsonb_build_object('date', p_date, 'reason', p_reason, 'generated_removed', v_removed), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'set_closed_date', jsonb_build_object('ok', true, 'removed', v_removed));
end;
$$;

-- ---------------------------------------------------------------- nightly job
-- Keeps every branch 12 weeks ahead (05 §3). Safe to re-run.
create or replace function private.job_generate_shifts()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare l record; v_total int := 0; v_today date;
begin
  for l in select loc.id from public.locations loc join public.entities e on e.id = loc.entity_id
      where loc.deleted_at is null and e.status = 'active'
        and exists (select 1 from public.shift_patterns sp where sp.location_id = loc.id and sp.deleted_at is null) loop
    v_today := private.business_date(l.id);
    v_total := v_total + private.generate_shifts(l.id, v_today, v_today + 83);
  end loop;
  return v_total;
end;
$$;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('qudesk-generate-shifts', '30 21 * * *', 'select private.job_generate_shifts()');
  end if;
end;
$$;

grant execute on function
  public.save_shift(uuid, uuid, uuid, jsonb), public.cancel_shift(uuid, uuid, text),
  public.upload_shifts(uuid, uuid, jsonb), public.copy_last_week(uuid, uuid, date),
  public.save_shift_pattern(uuid, uuid, uuid, jsonb), public.delete_shift_pattern(uuid, uuid),
  public.set_closed_date(uuid, uuid, date, boolean, text)
to authenticated;
