-- Holidays (standard v8.1 §8.10 and §8.11; D-0460): one list for the organisation. A holiday has a name, a first and a
-- last day, may come back every year, and applies to all locations or to the chosen ones. private.holiday_on is the one
-- place that answers whether a location is closed; making shifts reads it.

create table public.holidays (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  starts_on date not null,
  ends_on date not null,
  repeats_yearly boolean not null default false,
  repeat_until date,
  location_ids uuid[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint holidays_dates check (ends_on >= starts_on and ends_on - starts_on <= 90),
  constraint holidays_locations check (location_ids is null or cardinality(location_ids) > 0)
);
comment on column public.holidays.location_ids is 'Empty: every location, also those added later.';
comment on column public.holidays.repeat_until is 'A yearly holiday that was stopped: this is the last day it may close; a run that was going on ends here.';
create index holidays_entity_idx on public.holidays (entity_id, starts_on);
alter table public.holidays enable row level security;
create policy holidays_read on public.holidays for select to authenticated using (
  entity_id = (select private.current_entity_id())
  and (location_ids is null or location_ids && (select private.my_location_ids())::uuid[]));
grant select on public.holidays to authenticated;
create trigger holidays_updated_at before update on public.holidays for each row execute function private.set_updated_at();

-- The single closed days become holidays of one location. The old table stays for the website that is live until this release.
insert into public.holidays (entity_id, name, starts_on, ends_on, location_ids)
select c.entity_id, left(coalesce(nullif(btrim(c.reason), ''), 'Closed'), 80), c.date, c.date, array[c.location_id] from public.closed_dates c;
comment on table public.closed_dates is 'Only for the website before D-0460, kept in step by private.apply_holidays. QuDesk reads public.holidays.';

-- ---------------------------------------------------------------- applies to (§8.10), shared by every list
/** The locations a form chose: nothing for "all locations". Only locations the person works at. */
create function private.applies_to(p jsonb) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
declare v uuid[];
begin
  if coalesce((p ->> 'all_locations')::boolean, false) then v := null;
  else
    v := array(select distinct x::uuid from jsonb_array_elements_text(coalesce(p -> 'location_ids', '[]')) x order by 1);
    if cardinality(v) = 0 then perform private.fail('locations_required', 'applies_to'); end if;
  end if;
  perform private.require_applies_to(v);
  return v;
end;
$$;
/** A record is changed only by someone who works at every location it applies to. */
create function private.require_applies_to(p_locations uuid[]) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if exists (select 1 from public.locations l where l.entity_id = private.require_entity() and l.deleted_at is null
      and (p_locations is null or l.id = any (p_locations)) and not (l.id = any (private.my_location_ids())))
    or exists (select 1 from unnest(p_locations) x where not exists (select 1 from public.locations l where l.id = x and l.entity_id = private.require_entity())) then
    perform private.fail('location_forbidden', 'applies_to');
  end if;
end;
$$;

-- ---------------------------------------------------------------- the one helper
create function private.holidays_at(p_location uuid, p_from date, p_to date)
returns table (holiday_id uuid, name text, first_day date, last_day date)
language sql stable security definer set search_path = '' as $$
  select h.id, h.name, s.first_day, s.last_day
  from public.locations l
  join public.holidays h on h.entity_id = l.entity_id and (h.location_ids is null or l.id = any (h.location_ids))
  cross join lateral generate_series(
    case when h.repeats_yearly then greatest(0, extract(year from p_from)::int - 1 - extract(year from h.starts_on)::int) else 0 end,
    case when h.repeats_yearly then extract(year from p_to)::int - extract(year from h.starts_on)::int else 0 end) k
  -- Both ends by their date, so that a holiday over the end of February is right in every year.
  cross join lateral (select (h.starts_on + make_interval(years => k))::date as first_day,
    case when k = 0 then h.ends_on else least((h.ends_on + make_interval(years => k))::date, h.repeat_until) end as last_day) s
  where l.id = p_location and s.first_day <= p_to and s.last_day >= p_from
    and (k = 0 or h.repeat_until is null or s.first_day <= h.repeat_until)
$$;
/** The name of the holiday that closes this location on this day, or nothing. */
create function private.holiday_on(p_location uuid, p_date date) returns text
language sql stable security definer set search_path = '' as $$
  select name from private.holidays_at(p_location, p_date, p_date) order by first_day, name limit 1
$$;
create function private.is_working_day(p_location uuid, p_date date) returns boolean
language sql stable security definer set search_path = '' as $$ select private.holiday_on(p_location, p_date) is null $$;

/** The first day that may still change for these locations (none: all of them): the business day of the one that is furthest behind. */
create function private.holiday_today(p_entity uuid, p_locations uuid[]) returns date
language sql stable security definer set search_path = '' as $$
  select coalesce((select min(private.business_date(l.id)) from public.locations l
    where l.entity_id = p_entity and l.deleted_at is null and (p_locations is null or l.id = any (p_locations))), private.today_of(p_entity))
$$;
/** The newest day among them. With locations far apart a day can be over at one and not at another; what is over anywhere stays. */
create function private.holiday_last_today(p_entity uuid, p_locations uuid[]) returns date
language sql stable security definer set search_path = '' as $$
  select coalesce((select max(private.business_date(l.id)) from public.locations l
    where l.entity_id = p_entity and l.deleted_at is null and (p_locations is null or l.id = any (p_locations))), private.today_of(p_entity))
$$;
/** Two lists of locations are the same when the ones in use are; a location that went inactive is on no form any more. */
create function private.same_locations(a uuid[], b uuid[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select (a is null) = (b is null) and not exists (select 1 from public.locations l where l.id = any (a || b) and l.deleted_at is null and (l.id = any (a)) is distinct from (l.id = any (b)))
$$;

/** The closed days of one location, for the screens. */
create function public.closed_days(p_location_id uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_location(p_location_id);
  if p_from is null or p_to is null or p_to - p_from not between 0 and 800 then perform private.fail('invalid_dates'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('date', x.day, 'name', x.name) order by x.day) from (
    select distinct on (d) d::date as day, h.name from private.holidays_at(p_location_id, p_from, p_to) h
    cross join lateral generate_series(greatest(h.first_day, p_from), least(h.last_day, p_to), interval '1 day') d
    order by d, h.first_day, h.name) x), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------- what a change does to the shifts
/** Takes the shifts a pattern made off the closed days ahead, makes those of opened days, and keeps the old table in step. */
create function private.apply_holidays(p_entity uuid, p_locations uuid[]) returns int
language plpgsql security definer set search_path = '' as $$
declare v_locs uuid[]; l uuid; v_today date; v_days date[]; v_removed int := 0;
begin
  v_locs := array(select x.id from public.locations x where x.entity_id = p_entity and x.deleted_at is null and (p_locations is null or x.id = any (p_locations)) order by x.id);
  perform private.lock_branch(variadic v_locs);
  foreach l in array v_locs loop
    v_today := private.business_date(l);
    v_days := array(select distinct d::date from private.holidays_at(l, v_today, v_today + 400) h
      cross join lateral generate_series(greatest(h.first_day, v_today), least(h.last_day, v_today + 400), interval '1 day') d);
    -- Shifts a pattern made go; those made or changed by hand, or in use, stay for the manager to decide.
    v_removed := v_removed + private.take_away_shifts(array(select s.id from public.shifts s where s.location_id = l and s.business_date = any (v_days)
      and s.pattern_id is not null and not s.edited and not private.shift_in_use(s.id)));
    perform private.generate_shifts(l, v_today, v_today + 83);
    delete from public.closed_dates c where c.location_id = l and c.date >= v_today and not (c.date = any (v_days));
    insert into public.closed_dates (entity_id, location_id, date, reason)
      select p_entity, l, d, private.holiday_on(l, d) from unnest(v_days) d
      on conflict (location_id, date) do update set reason = excluded.reason;
  end loop;
  return v_removed;
end;
$$;

/** Checks one holiday and writes it. Answers the locations it touches, before and after; all of them when either applied to all. */
create function private.put_holiday(p_entity uuid, p_id uuid, p jsonb, out holiday_id uuid, out touched uuid[], out every boolean)
language plpgsql security definer set search_path = '' as $$
declare v_old public.holidays; v_today date; v_last date; v_name text := btrim(coalesce(p ->> 'name', '')); v_from date; v_to date; v_locs uuid[]; v_yearly boolean := coalesce((p ->> 'repeats_yearly')::boolean, false);
begin
  if char_length(v_name) not between 1 and 80 then perform private.fail('invalid_name', 'name'); end if;
  begin
    v_from := nullif(p ->> 'starts_on', '')::date;
    v_to := coalesce(nullif(p ->> 'ends_on', '')::date, v_from);
  exception when invalid_datetime_format or datetime_field_overflow then perform private.fail('invalid_date', 'starts_on');
  end;
  if v_from is null then perform private.fail('invalid_date', 'starts_on'); end if;
  if v_to < v_from or v_to - v_from > 90 then perform private.fail('invalid_dates', 'ends_on'); end if;
  v_locs := private.applies_to(p);
  if p_id is not null then
    select * into v_old from public.holidays where id = p_id and entity_id = p_entity for update;
    if v_old.id is null then perform private.fail('not_found'); end if;
    perform private.require_applies_to(v_old.location_ids);
    v_today := private.holiday_today(p_entity, v_old.location_ids);
    v_last := private.holiday_last_today(p_entity, v_old.location_ids);
    if v_old.ends_on < v_today then perform private.fail('holiday_past'); end if;
    -- One that has begun keeps its past days: only the name, the last day and "every year" may change.
    if v_old.starts_on < v_last then
      if v_from <> v_old.starts_on or not private.same_locations(v_locs, v_old.location_ids) then perform private.fail('holiday_started', 'starts_on'); end if;
      if v_to < v_last - 1 and v_to <> v_old.ends_on then perform private.fail('holiday_past', 'ends_on'); end if;
      v_locs := v_old.location_ids;
    end if;
  end if;
  if (p_id is null or v_old.starts_on >= v_last) and v_from < private.holiday_today(p_entity, v_locs) then perform private.fail('holiday_past', 'starts_on'); end if;
  if exists (select 1 from public.holidays o where o.entity_id = p_entity and o.id is distinct from p_id and lower(o.name) = lower(v_name) and o.starts_on = v_from and o.ends_on = v_to
      and o.repeats_yearly = v_yearly and o.repeat_until is null and private.same_locations(o.location_ids, v_locs)) then perform private.fail('holiday_exists', 'name'); end if;
  if p_id is not null then
    update public.holidays set name = v_name, starts_on = v_from, ends_on = v_to, repeats_yearly = v_yearly, location_ids = v_locs where id = p_id;
    holiday_id := p_id;
  else
    insert into public.holidays (entity_id, name, starts_on, ends_on, repeats_yearly, location_ids) values (p_entity, v_name, v_from, v_to, v_yearly, v_locs)
    returning id into holiday_id;
  end if;
  every := v_locs is null or (p_id is not null and v_old.location_ids is null);
  touched := coalesce(v_locs, '{}') || coalesce(v_old.location_ids, '{}');
  perform private.audit(p_entity, case when p_id is null then 'holidays.created' else 'holidays.updated' end, 'holiday', holiday_id::text,
    jsonb_strip_nulls(jsonb_build_object(
      'before', case when p_id is not null then jsonb_build_object('holiday', v_old.name, 'starts_on', v_old.starts_on, 'ends_on', v_old.ends_on, 'repeats_yearly', v_old.repeats_yearly, 'location_ids', v_old.location_ids) end,
      'after', jsonb_build_object('holiday', v_name, 'starts_on', v_from, 'ends_on', v_to, 'repeats_yearly', v_yearly, 'location_ids', v_locs))));
end;
$$;

create function public.save_holiday(p_client_event_id uuid, p_holiday_id uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_permission('holidays.manage'); v_prior jsonb; r record;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_holiday');
  if v_prior is not null then return v_prior; end if;
  r := private.put_holiday(v_entity, p_holiday_id, p);
  return private.receipt_put(v_entity, p_client_event_id, 'save_holiday', jsonb_build_object('id', r.holiday_id,
    'removed', private.apply_holidays(v_entity, case when not r.every then r.touched end)));
end;
$$;

/**
 * Takes a holiday off the list. What is over stays: at each location one that has begun ends yesterday, and one that came
 * back every year since an earlier time stops coming back; a run that is going on ends yesterday too. Yesterday is the
 * location's own: locations that stand on another day get a row of their own.
 */
create function private.end_holiday(p_entity uuid, h public.holidays) returns void
language plpgsql security definer set search_path = '' as $$
declare v_last date := private.holiday_last_today(p_entity, h.location_ids); v_ends jsonb; r record; v_kept boolean := false;
begin
  -- A location that is out of use goes with the newest day.
  select jsonb_agg(to_jsonb(g) order by g.today desc) into v_ends from (
    select x.ends_on, x.yearly, x.until, max(x.today) as today, array_agg(x.id) as ids, bool_or(x.changes) as changes
    from (
      select l.id, t.today, h.repeats_yearly and h.ends_on < t.today as yearly,
        case when h.ends_on >= t.today then t.today - 1 else h.ends_on end as ends_on,
        case when h.repeats_yearly and h.ends_on < t.today then least(h.repeat_until, case when t.running then t.today - 1 else v_last - 1 end) else h.repeat_until end as until,
        h.ends_on >= t.today or (h.repeats_yearly and coalesce(h.repeat_until >= t.today, true)) as changes
      from public.locations l
      cross join lateral (select case when l.deleted_at is null then private.business_date(l.id) else v_last end as today) d
      -- Not on from its today to the newest one: every end in between is the same, and the holiday stays one row.
      cross join lateral (select d.today, exists (select 1 from private.holidays_at(l.id, d.today, v_last) a where a.holiday_id = h.id) as running) t
      where l.entity_id = p_entity and (h.location_ids is null or l.id = any (h.location_ids))) x
    group by x.ends_on, x.yearly, x.until) g;
  if not exists (select 1 from jsonb_array_elements(v_ends) e where (e ->> 'changes')::boolean) then perform private.fail('holiday_past'); end if;
  for r in select * from jsonb_to_recordset(v_ends) as e (ends_on date, yearly boolean, until date, ids uuid[]) where e.ends_on >= h.starts_on loop
    if not v_kept then
      update public.holidays set ends_on = r.ends_on, repeats_yearly = r.yearly, repeat_until = r.until,
        location_ids = case when jsonb_array_length(v_ends) = 1 then h.location_ids else r.ids end where id = h.id;
      v_kept := true;
    else
      insert into public.holidays (entity_id, name, starts_on, ends_on, repeats_yearly, repeat_until, location_ids, created_at)
      values (p_entity, h.name, h.starts_on, r.ends_on, r.yearly, r.until, r.ids, h.created_at);
    end if;
  end loop;
  if not v_kept then delete from public.holidays where id = h.id; end if;
  perform private.audit(p_entity, 'holidays.removed', 'holiday', h.id::text, jsonb_build_object('before',
    jsonb_build_object('holiday', h.name, 'starts_on', h.starts_on, 'ends_on', h.ends_on, 'repeats_yearly', h.repeats_yearly, 'location_ids', h.location_ids)));
end;
$$;

create function public.remove_holiday(p_client_event_id uuid, p_holiday_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_permission('holidays.delete'); v_prior jsonb; h public.holidays;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'remove_holiday');
  if v_prior is not null then return v_prior; end if;
  select * into h from public.holidays where id = p_holiday_id and entity_id = v_entity for update;
  if h.id is null then perform private.fail('not_found'); end if;
  perform private.require_applies_to(h.location_ids);
  perform private.end_holiday(v_entity, h);
  perform private.apply_holidays(v_entity, h.location_ids);
  return private.receipt_put(v_entity, p_client_event_id, 'remove_holiday', jsonb_build_object('ok', true));
end;
$$;

/**
 * Last year's holidays once more, one year later. Left out and counted: one that this year already has for the same
 * locations. That is asked by name, since a feast can fall on another day; a name that stood more than once in last
 * year's list ("Closed") is asked by its day.
 */
create function public.copy_holidays(p_client_event_id uuid, p_year int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_permission('holidays.manage'); v_prior jsonb; h public.holidays; v_n int := 0; v_skipped int := 0; v_first date; v_need uuid[]; v_have uuid[]; v_often boolean;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'copy_holidays');
  if v_prior is not null then return v_prior; end if;
  if p_year is null or p_year not between 2020 and 2100 then perform private.fail('invalid_date'); end if;
  for h in select * from public.holidays x where x.entity_id = v_entity and not x.repeats_yearly and extract(year from x.starts_on) = p_year - 1
      and (x.starts_on + interval '1 year')::date >= private.holiday_today(v_entity, x.location_ids) order by x.starts_on, x.id loop
    v_need := array(select l.id from public.locations l where l.entity_id = v_entity and l.deleted_at is null and (h.location_ids is null or l.id = any (h.location_ids)));
    continue when cardinality(v_need) = 0 or not v_need <@ private.my_location_ids();
    v_first := (h.starts_on + interval '1 year')::date;
    v_often := exists (select 1 from public.holidays o where o.entity_id = v_entity and o.id <> h.id and lower(o.name) = lower(h.name) and extract(year from o.starts_on) = p_year - 1
      and (o.location_ids is null or h.location_ids is null or o.location_ids && h.location_ids));
    v_have := array(select distinct l.id from public.locations l join public.holidays o on o.entity_id = v_entity and (o.location_ids is null or l.id = any (o.location_ids))
      where l.id = any (v_need) and lower(o.name) = lower(h.name) and extract(year from o.starts_on) = p_year and (o.starts_on = v_first or not v_often));
    if v_need <@ v_have then v_skipped := v_skipped + 1; continue; end if;
    insert into public.holidays (entity_id, name, starts_on, ends_on, location_ids)
    values (v_entity, h.name, v_first, least((h.ends_on + interval '1 year')::date, v_first + 90),
      case when h.location_ids is null and cardinality(v_have) = 0 then null else array(select unnest(v_need) except select unnest(v_have)) end);
    v_n := v_n + 1;
  end loop;
  if v_n > 0 then
    perform private.audit(v_entity, 'holidays.copied', 'entity', v_entity::text, jsonb_build_object('year', p_year, 'copied', v_n));
    perform private.apply_holidays(v_entity, null);
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'copy_holidays', jsonb_build_object('copied', v_n, 'skipped', v_skipped));
end;
$$;

/** A list from a file: name, first and last day, "yes" for every year, and location IDs or All. With p_check it is only looked at. */
create function public.import_holidays(p_client_event_id uuid, p_rows jsonb, p_check boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_permission('holidays.manage'); v_prior jsonb; v_row jsonb; v_i int := 0; v_errors jsonb := '[]'; v_seen jsonb := '[]';
  v_codes text[]; v_ids uuid[]; v_all boolean; v_msg text; v_detail text;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'import_holidays');
  if v_prior is not null then return v_prior; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then perform private.fail('empty_upload'); end if;
  if jsonb_array_length(p_rows) > 300 then perform private.fail('upload_too_large'); end if;
  begin
    for v_row in select value from jsonb_array_elements(p_rows) loop
      v_i := v_i + 1;
      begin
        v_codes := array(select upper(btrim(x)) from regexp_split_to_table(coalesce(v_row ->> 'applies_to', ''), '[;,]') x where btrim(x) <> '');
        v_all := cardinality(v_codes) = 0 or v_codes = array['ALL'];
        v_ids := array(select l.id from public.locations l where l.entity_id = v_entity and l.deleted_at is null and l.location_code = any (v_codes));
        if not v_all and btrim(coalesce(v_row ->> 'name', '')) <> '' and cardinality(v_ids) <> (select count(distinct c) from unnest(v_codes) c) then
          perform private.fail('unknown_location', 'applies_to');
        end if;
        perform private.put_holiday(v_entity, null, jsonb_build_object('name', v_row ->> 'name', 'starts_on', v_row ->> 'starts_on', 'ends_on', v_row ->> 'ends_on',
          'repeats_yearly', lower(btrim(coalesce(v_row ->> 'repeats', ''))) in ('yes', 'y', 'true', '1'), 'all_locations', v_all, 'location_ids', to_jsonb(v_ids)));
        v_seen := v_seen || jsonb_build_object('name', btrim(v_row ->> 'name'), 'starts_on', v_row ->> 'starts_on', 'ends_on', coalesce(nullif(v_row ->> 'ends_on', ''), v_row ->> 'starts_on'),
          'repeats', lower(btrim(coalesce(v_row ->> 'repeats', ''))) in ('yes', 'y', 'true', '1'), 'locations', case when not v_all then to_jsonb(v_codes) end);
      exception when sqlstate 'P0001' then
        get stacked diagnostics v_msg = message_text, v_detail = pg_exception_detail;
        v_errors := v_errors || private.error_row(v_i, v_msg, v_detail);
      end;
    end loop;
    if p_check or jsonb_array_length(v_errors) > 0 then raise exception 'QD:upload_rejected' using errcode = 'QD001'; end if;
  exception when sqlstate 'QD001' then -- nothing is saved: the list was only looked at, or a row is wrong
    return case when jsonb_array_length(v_errors) > 0 then jsonb_build_object('ok', false, 'errors', v_errors) else jsonb_build_object('ok', true, 'saved', 0, 'rows', v_seen) end;
  end;
  perform private.apply_holidays(v_entity, null);
  return private.receipt_put(v_entity, p_client_event_id, 'import_holidays', jsonb_build_object('ok', true, 'saved', v_i));
end;
$$;

/** The Holidays screen: each holiday with its next day, and how many shifts are still planned on it. */
create function public.list_holidays() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_entity uuid := private.require_permission('holidays.view'); v_mine uuid[] := private.my_location_ids(); v_every boolean;
begin
  v_every := not exists (select 1 from public.locations l where l.entity_id = v_entity and l.deleted_at is null and not (l.id = any (v_mine)));
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.starts_on, x.name, x.id) from (
    select h.id, h.name, h.starts_on, h.ends_on, h.repeats_yearly, h.repeat_until,
      array(select i from unnest(h.location_ids) i join public.locations l on l.id = i and l.deleted_at is null) as location_ids, h.location_ids is null as all_locations,
      h.ends_on < t.today as past, h.starts_on < private.holiday_last_today(v_entity, h.location_ids) as started, not h.repeats_yearly and h.ends_on < t.today or coalesce(h.repeat_until <= t.today, false) as over,
      case when h.location_ids is null then v_every else not exists (select 1 from public.locations l where l.id = any (h.location_ids) and l.deleted_at is null and not (l.id = any (v_mine))) end as may_change,
      (select count(*) from public.locations l cross join lateral private.holidays_at(l.id, t.today, t.today + 83) d
        join public.shifts s on s.location_id = l.id and s.business_date between greatest(d.first_day, t.today) and d.last_day and s.status = 'active'
        where l.id = any (v_mine) and d.holiday_id = h.id and l.entity_id = v_entity) as planned
    from public.holidays h cross join lateral (select private.holiday_today(v_entity, h.location_ids) as today) t where h.entity_id = v_entity and (h.location_ids is null or h.location_ids && v_mine)) x), '[]'::jsonb);
end;
$$;

-- The website before this release closes and opens one day of one location.
create or replace function public.set_closed_date(p_client_event_id uuid, p_location_id uuid, p_date date, p_closed boolean, p_reason text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_permission(case when p_closed then 'holidays.manage' else 'holidays.delete' end); v_prior jsonb; v_removed int := 0; h public.holidays; v_open boolean := false;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_closed_date');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select id from public.locations where id = p_location_id and entity_id = v_entity));
  perform private.require_location(p_location_id);
  if p_date is null then perform private.fail('invalid_date'); end if;
  if p_closed then
    if private.holiday_on(p_location_id, p_date) is null then
      if p_date < private.business_date(p_location_id) then perform private.fail('holiday_past'); end if;
      insert into public.holidays (entity_id, name, starts_on, ends_on, location_ids)
      values (v_entity, left(coalesce(nullif(btrim(p_reason), ''), 'Closed'), 80), p_date, p_date, array[p_location_id]) returning * into h;
      perform private.audit(v_entity, 'holidays.created', 'holiday', h.id::text, jsonb_build_object('after',
        jsonb_build_object('holiday', h.name, 'starts_on', p_date, 'ends_on', p_date, 'location_ids', h.location_ids)), p_location_id);
    end if;
  else
    for h in select x.* from public.holidays x where x.id in (select holiday_id from private.holidays_at(p_location_id, p_date, p_date)) for update loop
      if h.repeats_yearly or h.starts_on <> h.ends_on or h.location_ids is distinct from array[p_location_id] then perform private.fail('holiday_shared'); end if;
      perform private.end_holiday(v_entity, h);
    end loop;
  end if;
  v_removed := private.apply_holidays(v_entity, array[p_location_id]);
  return private.receipt_put(v_entity, p_client_event_id, 'set_closed_date', jsonb_build_object('ok', true, 'removed', v_removed));
end;
$$;

-- Making shifts asks the one helper.
create or replace function private.generate_shifts(p_location uuid, p_from date, p_to date, p_pattern uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  sp public.shift_patterns;
  d date;
  v_made int := 0;
  v_closed date[];
begin
  v_closed := array(select x::date from private.holidays_at(p_location, p_from, p_to) h
    cross join lateral generate_series(h.first_day, h.last_day, interval '1 day') x);
  for sp in select * from public.shift_patterns where location_id = p_location and deleted_at is null
      and (p_pattern is null or id = p_pattern) loop
    for d in select g::date from generate_series(greatest(p_from, sp.valid_from), least(p_to, coalesce(sp.valid_to, p_to)), interval '1 day') g
        where extract(isodow from g) = sp.weekday loop
      continue when d = any (v_closed);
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
        -- Normal: a hand-made shift holds this slot and wins, or what the pattern used was removed.
        -- Anything else is a fault of the pattern; the nightly job reports it.
        if p_pattern is null and sqlerrm not in ('QD:overlaps_counter', 'QD:overlaps_provider', 'QD:date_closed',
            'QD:invalid_counter', 'QD:not_a_service_counter', 'QD:invalid_provider', 'QD:invalid_hall') then
          perform private.job_item_failed('generate_shifts', sp.id::text, sp.entity_id, sqlstate, sqlerrm, interval '50 hours');
          exit;
        end if;
      end;
    end loop;
  end loop;
  return v_made;
end;
$function$;

create or replace function private.insert_shift(p_entity uuid, p_location uuid, r jsonb, p_pattern uuid DEFAULT NULL::uuid, p_edited boolean DEFAULT true)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  if not private.is_working_day(p_location, v_date) then perform private.fail('date_closed', 'date'); end if;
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
$function$;

revoke all on function private.applies_to(jsonb), private.require_applies_to(uuid[]), private.holidays_at(uuid, date, date), private.holiday_on(uuid, date),
  private.is_working_day(uuid, date), private.holiday_today(uuid, uuid[]), private.holiday_last_today(uuid, uuid[]), private.same_locations(uuid[], uuid[]), private.apply_holidays(uuid, uuid[]), private.put_holiday(uuid, uuid, jsonb), private.end_holiday(uuid, public.holidays) from public;
revoke all on function public.closed_days(uuid, date, date), public.save_holiday(uuid, uuid, jsonb), public.remove_holiday(uuid, uuid), public.copy_holidays(uuid, int),
  public.import_holidays(uuid, jsonb, boolean), public.list_holidays() from public;
grant execute on function public.closed_days(uuid, date, date), public.save_holiday(uuid, uuid, jsonb), public.remove_holiday(uuid, uuid), public.copy_holidays(uuid, int),
  public.import_holidays(uuid, jsonb, boolean), public.list_holidays() to authenticated;
