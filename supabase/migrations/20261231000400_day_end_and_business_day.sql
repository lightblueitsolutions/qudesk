-- D-0309 to D-0311: the nightly close, one business day, and shifts past midnight.

-- ---------------------------------------------------------------- 1. shifts past midnight
-- When a shift of a business day begins and ends. Its hours may run past midnight, up to the start of the next business
-- day: from 20:00 to 01:00 ends on the next day, and 01:00 to 04:00 is still the day before. Hours that end before they
-- begin and are no such night are a typing mistake; hours that begin before the day-start hour and end after it
-- stay on their own date, as they always did.
create function private.shift_window(p_location uuid, p_date date, p_start time, p_end time, out starts_at timestamptz, out ends_at timestamptz)
returns record
language plpgsql
stable security definer
set search_path = ''
as $$
declare v_day_start time; v_tz text := private.location_tz(p_location); v_night boolean;
begin
  select make_time(day_start_hour, 0, 0) into v_day_start from public.locations where id = p_location;
  if p_end <= p_start then
    -- 16 hours or less over midnight is meant as a night; more is a mistake. Until midnight itself any day is meant.
    if p_end - p_start + interval '24 hours' > interval '16 hours' and (p_end <> '00:00' or p_start = '00:00') then perform private.fail('end_before_start', 'end'); end if;
    if p_end > v_day_start or p_start < v_day_start then perform private.fail('shift_past_day_start', 'end'); end if;
  end if;
  v_night := p_start < v_day_start and p_end <= v_day_start and p_end > p_start;
  starts_at := (p_date + v_night::int + p_start) at time zone v_tz;
  ends_at := (p_date + (v_night or p_end <= p_start)::int + p_end) at time zone v_tz;
end;
$$;
revoke execute on function private.shift_window(uuid, date, time, time) from public, anon;

alter table public.shift_patterns drop constraint shift_patterns_check, add constraint shift_patterns_hours_check check (end_time <> start_time);
alter table public.shift_times drop constraint shift_times_check, add constraint shift_times_hours_check check (end_time <> start_time);

create or replace function private.insert_shift(p_entity uuid, p_location uuid, r jsonb, p_pattern uuid DEFAULT NULL::uuid, p_edited boolean DEFAULT true)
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
  v_window record;
  v_overrun int;
  v_id uuid;
begin
  begin v_date := (r ->> 'date')::date; exception when others then perform private.fail('invalid_date', 'date'); end;
  if v_date is null then perform private.fail('invalid_date', 'date'); end if;
  select * into v_window from private.shift_window(p_location, v_date, v_start, v_end);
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
    v_window.starts_at, v_window.ends_at,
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

create or replace function public.save_shift_time(p_client_event_id uuid, p_location_id uuid, p_shift_time_id uuid, p jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('shifts.manage');
  v_prior jsonb;
  v_id uuid := p_shift_time_id;
  v_start time;
  v_end time;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_caps record;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_shift_time');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  v_start := private.parse_time(p ->> 'start', 'start');
  v_end := private.parse_time(p ->> 'end', 'end');
  perform private.shift_window(p_location_id, current_date, v_start, v_end);
  if char_length(v_name) > 40 then perform private.fail('invalid_name', 'name'); end if;
  select private.parse_cap(p ->> 'prebook_cap', 'prebook_cap') as pc, private.parse_block(p ->> 'prebook_block', 'prebook_block') as pb,
         private.parse_cap(p ->> 'walkin_cap', 'walkin_cap') as wc, private.parse_block(p ->> 'walkin_block', 'walkin_block') as wb,
         private.parse_cap(p ->> 'online_cap', 'online_cap') as oc, private.parse_block(p ->> 'online_block', 'online_block') as ob
    into v_caps;
  if exists (select 1 from public.shift_times where location_id = p_location_id and deleted_at is null
      and start_time = v_start and end_time = v_end and id is distinct from v_id) then
    perform private.fail('shift_time_exists', 'start');
  end if;
  if v_id is null then
    if (select count(*) from public.shift_times where location_id = p_location_id and deleted_at is null) >= 24 then
      perform private.fail('too_many_shift_times');
    end if;
    insert into public.shift_times (entity_id, location_id, name, start_time, end_time,
      prebook_cap, prebook_block, walkin_cap, walkin_block, online_cap, online_block)
    values (v_entity, p_location_id, v_name, v_start, v_end, v_caps.pc, v_caps.pb, v_caps.wc, v_caps.wb, v_caps.oc, v_caps.ob)
    returning id into v_id;
  else
    update public.shift_times set name = v_name, start_time = v_start, end_time = v_end,
      prebook_cap = v_caps.pc, prebook_block = v_caps.pb, walkin_cap = v_caps.wc, walkin_block = v_caps.wb,
      online_cap = v_caps.oc, online_block = v_caps.ob, updated_at = now()
    where id = v_id and location_id = p_location_id and entity_id = v_entity and deleted_at is null;
    if not found then perform private.fail('not_found'); end if;
  end if;
  perform private.audit(v_entity, case when p_shift_time_id is null then 'shift_times.created' else 'shift_times.updated' end,
    'shift_time', v_id::text, jsonb_build_object('name', v_name, 'start', v_start, 'end', v_end,
    'prebook_cap', v_caps.pc, 'prebook_block', v_caps.pb, 'walkin_cap', v_caps.wc, 'walkin_block', v_caps.wb, 'online_cap', v_caps.oc, 'online_block', v_caps.ob), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'save_shift_time', jsonb_build_object('id', v_id));
end;
$$;

create or replace function public.save_shift_pattern(p_client_event_id uuid, p_location_id uuid, p_pattern_id uuid, p jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('shift_patterns.manage');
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
  perform private.lock_branch((select id from public.locations where id = p_location_id and entity_id = v_entity));
  perform private.require_location(p_location_id);
  v_today := private.business_date(p_location_id);
  v_from := coalesce(nullif(p ->> 'valid_from', '')::date, v_today);
  if v_weekday is null or v_weekday not between 1 and 7 then perform private.fail('invalid_weekday'); end if;
  perform private.shift_window(p_location_id, v_today, v_start, v_end);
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
declare v_entity uuid := private.require_permission('shift_patterns.delete'); v_prior jsonb; v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_shift_pattern');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.record_location('shift_patterns', p_pattern_id);
  perform private.lock_branch(v_loc);
  update public.shift_patterns set deleted_at = now() where id = p_pattern_id;
  perform private.clear_pattern_future(p_pattern_id, private.business_date(v_loc));
  perform private.audit(v_entity, 'shift_patterns.deleted', 'shift_pattern', p_pattern_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_shift_pattern', jsonb_build_object('ok', true));
end;
$$;

create or replace function public.set_closed_date(p_client_event_id uuid, p_location_id uuid, p_date date, p_closed boolean, p_reason text DEFAULT ''::text)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission(case when p_closed then 'holidays.manage' else 'holidays.delete' end); v_prior jsonb; v_removed int := 0;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_closed_date');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select id from public.locations where id = p_location_id and entity_id = v_entity));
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

-- Copying a week and uploading a sheet take the branch lock too, like every other change of shifts (D-0304).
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
  perform private.lock_branch((select id from public.locations where id = p_location_id and entity_id = v_entity));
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
  perform private.lock_branch((select id from public.locations where id = p_location_id and entity_id = v_entity));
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

-- ---------------------------------------------------------------- 2. the nightly close
-- When an open visit or booking of a business day is closed: at 11:59 pm of that day. If its shift still runs then, its
-- overrun time included, 2 hours after the end of the shift (or after its overrun time, when that is longer). p_shifts are
-- the shifts it waits for; with none, the last shift of the branch counts. Whoever came after 11:59 pm has at least 2 hours.
-- Nobody is carried into the next business day: no screen would show them.
create function private.day_end_due(p_location uuid, p_tz text, p_date date, p_shifts uuid[], p_arrived timestamptz default null)
returns timestamptz
language plpgsql
stable security definer
set search_path = ''
as $$
declare v_mark timestamptz := (p_date + time '23:59') at time zone p_tz; v_due timestamptz; v_late timestamptz; v_last timestamptz;
begin
  select x.t - interval '1 minute'
      -- The clocks go back over that hour: the business day begins when it comes the first time.
      - case when (x.t - interval '1 hour') at time zone p_tz = x.t at time zone p_tz then interval '1 hour' else interval '0' end
    into v_last from public.locations l, lateral (select (p_date + 1 + make_time(l.day_start_hour, 0, 0)) at time zone p_tz as t) x where l.id = p_location;
  v_due := least(case when p_arrived >= v_mark then p_arrived + interval '2 hours' else v_mark end, v_last);
  if v_due > now() then return v_due; end if;
  select max(s.ends_at + greatest(interval '2 hours', make_interval(mins => coalesce(s.overrun_minutes, 15)))) into v_late
  from public.shifts s
  where s.location_id = p_location and s.business_date = p_date and s.status = 'active'
    and s.ends_at + make_interval(mins => coalesce(s.overrun_minutes, 15)) > v_mark
    and (cardinality(p_shifts) = 0 or s.id = any (p_shifts));
  return least(greatest(v_due, v_late), v_last);
end;
$$;
revoke execute on function private.day_end_due(uuid, text, date, uuid[], timestamptz) from public, anon;

-- The open visits and bookings of a branch that are due now. A visitor who stands in a line waits for every shift of that
-- line, because whoever has the counter calls from it (D-0301). One whose own shift was
-- cancelled, which every change of a shift does, waits for that provider's other shifts of the day as well: it may have
-- moved to another counter. A visitor in no line, with a job in work, or with a cancelled shift and none over the same
-- hours in its place, waits for the branch.
create function private.day_end_visits(p_location uuid)
returns table (id uuid, entity_id uuid, last_activity_at timestamptz)
language sql
stable security definer
set search_path = ''
as $$
  select v.id, v.entity_id, v.last_activity_at from public.visits v, (select private.location_tz(p_location) tz, private.day_end_mark(private.location_tz(p_location)) mark) z
  where v.location_id = p_location and v.status = 'open'
    and private.day_end_due(p_location, z.tz, v.business_date, case
        when exists (select 1 from public.pipeline_orders o where o.visit_id = v.id and o.status = 'open')
          or exists (select 1 from public.queue_entries q join public.shifts gone on gone.id = q.shift_id and gone.status <> 'active'
            where q.visit_id = v.id and q.state in ('waiting', 'moved_back', 'called', 'in_service', 'missed')
              and not exists (select 1 from public.shifts s where s.entity_id = v.entity_id and s.location_id = v.location_id
                and s.business_date = v.business_date and s.status = 'active' and (s.queue_id = q.queue_id or s.provider_id = gone.provider_id)
                and s.starts_at < gone.ends_at and gone.starts_at < s.ends_at)) then '{}'::uuid[]
        else array(select s.id from public.queue_entries q
        left join public.shifts gone on gone.id = q.shift_id and gone.status <> 'active'
        join public.shifts s on s.entity_id = v.entity_id and s.location_id = v.location_id and s.business_date = v.business_date and s.status = 'active'
          and (s.queue_id = q.queue_id or s.provider_id = gone.provider_id)
        where q.visit_id = v.id and q.state in ('waiting', 'moved_back', 'called', 'in_service', 'missed')) end, v.checked_in_at) <= now()
    -- A close that a manager reversed stays reversed until the next 11:59 pm.
    and not exists (select 1 from public.events e where e.visit_id = v.id and e.kind = 'visit.checked_out' and e.data ->> 'checkout_kind' = 'day_end'
      and e.occurred_at >= z.mark and exists (select 1 from public.events r where r.reverses_event_id = e.id))
$$;
revoke execute on function private.day_end_visits(uuid) from public, anon;

create function private.day_end_bookings(p_location uuid)
returns table (id uuid, entity_id uuid)
language sql
stable security definer
set search_path = ''
as $$
  select b.id, b.entity_id from public.bookings b
  where b.location_id = p_location and b.status = 'booked' and b.business_date <= (now() at time zone 'utc')::date + 1
    and private.day_end_due(p_location, private.location_tz(p_location), b.business_date, array[b.shift_id]) <= now()
$$;
revoke execute on function private.day_end_bookings(uuid) from public, anon;

-- The branches to look at now. One that switched the nightly close off is here only while a booking may be due: no zone
-- is more than 14 hours ahead. The exact times are worked out branch by branch, so a fault in one stops no other.
create function private.day_end_places()
returns table (id uuid, entity_id uuid, close_visits boolean)
language sql
stable security definer
set search_path = ''
as $$
  select * from (
    select lo.id, lo.entity_id, exists (select 1 from public.visits v where v.location_id = lo.id and v.status = 'open')
        and coalesce(private.setting_value(lo.entity_id, 'checkout.day_end_enabled', lo.id), 'true'::jsonb) = 'true'::jsonb as close_visits
    from public.locations lo) l
  where l.close_visits or exists (select 1 from public.bookings b where b.location_id = l.id and b.status = 'booked'
    and b.business_date <= (now() at time zone 'utc' + interval '14 hours' - interval '23 hours 59 minutes')::date)
$$;
revoke execute on function private.day_end_places() from public, anon;

create or replace function private.job_day_end()
 returns integer
 language plpgsql
 security definer
 set search_path = ''
 set lock_timeout = '10s'
as $$
declare l record; v record; b record; v_n int := 0; vv public.visits; v_done boolean;
begin
  for l in
    select * from private.day_end_places()
  loop
    exit when private.job_must_end();
    continue when private.job_item_resting('day_end', l.id::text);
    begin
      if l.close_visits then
        for v in
          select vi.* from private.day_end_visits(l.id) vi where not private.job_item_resting('day_end', vi.id::text)
        loop
          exit when private.job_must_end();
          begin
            select * into vv from public.visits where id = v.id for update skip locked;
            if vv.id is null or vv.status <> 'open' then continue; end if;
            perform private.close_visit(v.entity_id, gen_random_uuid(), vv, coalesce(v.last_activity_at, vv.checked_in_at), 'day_end');
            perform private.job_item_done('day_end', v.id::text);
            v_n := v_n + 1;
          exception when query_canceled or others then
            perform private.job_item_failed('day_end', v.id::text, v.entity_id, sqlstate, sqlerrm);
          end;
        end loop;
      end if;
      for b in
        select bk.* from private.day_end_bookings(l.id) bk where not private.job_item_resting('day_end', bk.id::text)
      loop
        exit when private.job_must_end();
        begin
          -- Somebody works on this booking now: the next minute looks again.
          perform 1 from public.bookings where id = b.id and status = 'booked' for update skip locked;
          continue when not found;
          update public.bookings set status = 'closed', outcome = 'no_show' where id = b.id and status = 'booked';
          v_done := found;
          if v_done then
            perform private.write_event(b.entity_id, l.id, 'booking.no_show', gen_random_uuid(), '{}', b.id);
          end if;
          perform private.job_item_done('day_end', b.id::text);
        exception when query_canceled or others then
          perform private.job_item_failed('day_end', b.id::text, b.entity_id, sqlstate, sqlerrm);
        end;
      end loop;
      perform private.job_item_done('day_end', l.id::text);
    exception when query_canceled or others then
      perform private.job_item_failed('day_end', l.id::text, l.entity_id, sqlstate, sqlerrm);
    end;
  end loop;
  return v_n;
end;
$$;

create or replace function private.job_minute()
returns void language plpgsql security definer set search_path = '' as $$
declare v_due boolean;
begin
  -- Day end: an open visit or a booking after 11:59 pm of its own business day, the earliest it can be due (D-0309).
  begin
    v_due := exists (select 1 from public.visits v join public.locations l on l.id = v.location_id
               where v.status = 'open' and ((v.business_date + time '23:59') at time zone private.location_tz(l.id)) <= now())
       or exists (select 1 from public.bookings b join public.locations l on l.id = b.location_id
                  where b.status = 'booked' and b.business_date <= (now() at time zone 'utc')::date + 1
                    and ((b.business_date + time '23:59') at time zone private.location_tz(l.id)) <= now());
  exception
    when query_canceled then
      insert into private.job_failures (job, error) values ('day_end', sqlstate);
      perform private.raise_alarm('job', 'day_end', jsonb_build_object('job', 'day_end'));
      return;
    when others then v_due := true;
  end;
  if v_due then perform private.job_minute_task('day_end', 'select private.job_day_end()'); end if;
  if private.job_must_end() then return; end if;

  -- Display health: a paired TV silent for 5 minutes and not yet alerted.
  if exists (select 1 from public.displays d
             where d.deleted_at is null and d.secret_hash is not null
               and coalesce(d.last_heartbeat_at, d.paired_at) < now() - interval '5 minutes'
               and (d.offline_alerted_at is null or d.offline_alerted_at < coalesce(d.last_heartbeat_at, d.paired_at))) then
    perform private.job_minute_task('display_health', 'select private.job_display_health()');
  end if;
  if private.job_must_end() then return; end if;

  -- Outbox: a message due now (job_outbox_kick also needs the app URL to post to).
  if exists (select 1 from public.outbox o where o.status = 'pending' and o.send_after <= now()) then
    perform private.job_minute_task('outbox', 'select private.job_outbox_kick()');
  end if;
  if private.job_must_end() then return; end if;

  -- Idle checkout: every fifth minute, as before.
  if extract(minute from now())::int % 5 = 0
     and exists (select 1 from public.visits v where v.status = 'open') then
    perform private.job_minute_task('idle_checkout', 'select private.job_idle_checkout()');
  end if;
end;
$$;
