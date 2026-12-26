-- D-0324: a correction puts its day in line to be counted again, however old the day is. In plain words:
-- every new line of the event log that touches a day in the past puts that day in `report_queue`; the report job, now every
-- minute, counts those days. Until then the report says so.

-- No unique key: writing a line here never waits for anybody, so it never slows a counter down.
create table private.report_queue (
  id bigint generated always as identity primary key,
  location_id uuid not null references public.locations (id),
  business_date date not null,
  queued_at timestamptz not null default now()
);
create index report_queue_day_idx on private.report_queue (location_id, business_date);
alter table private.report_queue enable row level security;
revoke all on private.report_queue from public, anon, authenticated;

create function private.queue_report_days()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  with t as materialized (select l.location_id as loc, private.business_date(l.location_id) as today from (select distinct f.location_id from fresh f where f.location_id is not null) l),
  days as (
    select f.location_id as loc, v.business_date as day from fresh f join public.visits v on v.id = f.visit_id
    union select f.location_id, b.business_date from fresh f join public.bookings b on b.id = f.booking_id
    -- The day of the action itself: data discipline counts it there. A reversed action leaves its own day.
    union select f.location_id, private.business_date(f.location_id, f.occurred_at) from fresh f where f.location_id is not null
    union select f.location_id, private.business_date(f.location_id, e.occurred_at) from fresh f join public.events e on e.id = f.reverses_event_id where f.location_id is not null
  )
  insert into private.report_queue (location_id, business_date) select days.loc, days.day from days join t on t.loc = days.loc where days.day < t.today;

  -- A service of a past day that came or went also moves the provider's usual time of the 30 days after it, at every branch (D-0306).
  if exists (select 1 from fresh f where f.kind = 'queue.served' or f.reverses_event_id is not null) then
    with s as (
      select (f.data ->> 'provider_id')::uuid as prov, min(f.occurred_at) as at from fresh f where f.kind = 'queue.served' group by 1
      union
      select (e.data ->> 'provider_id')::uuid, min(e.occurred_at) from fresh f join public.events e on e.id = f.reverses_event_id where e.kind = 'queue.served' group by 1
    ),
    -- A service of today changes no day in the past.
    past as (select s.prov, s.at from s where s.prov is not null and s.at < now() - interval '20 hours')
    insert into private.report_queue (location_id, business_date)
    -- By the hour first: thousands of services are a few hundred hours, and the correction holds the branch while it looks.
    select distinct h.location_id, d.day from (
      select distinct x.location_id, date_trunc('hour', x.occurred_at) as at from past
      join public.events x on x.kind = 'queue.served' and (x.data ->> 'provider_id')::uuid = past.prov and x.occurred_at > past.at and x.occurred_at < past.at + interval '32 days'
      where x.location_id is not null) h
    -- A branch in a zone of half hours can begin its day inside such an hour: both ends count.
    cross join lateral (values (private.business_date(h.location_id, h.at)), (private.business_date(h.location_id, h.at + interval '59 minutes'))) d(day)
    where d.day < private.business_date(h.location_id);
  end if;
  return null;
end;
$$;
create trigger events_report_queue after insert on public.events referencing new table as fresh for each statement execute function private.queue_report_days();

/*
 * The target time decides which services count while a provider has fewer than 30 (D-0306). Another target puts the days with a
 * service of that provider in line.
 */
create function private.queue_target_days() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into private.report_queue (location_id, business_date)
  select f.location_id, f.business_date from public.report_facts f
  where f.entity_id = new.entity_id and f.provider_id = new.id and f.fact = 'service' and f.rule = private.facts_rule() group by 1, 2;
  return null;
end;
$$;
create trigger providers_target_days after update of target_minutes on public.providers for each row
  when (old.target_minutes is distinct from new.target_minutes) execute function private.queue_target_days();

/* A shift of a past day that is taken away or put in: whom that day expected changes with it. */
create function private.queue_shift_day() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.business_date < private.business_date(new.location_id) then
    insert into private.report_queue (location_id, business_date) values (new.location_id, new.business_date);
  end if;
  return null;
end;
$$;
create trigger shifts_added_past_day after insert on public.shifts for each row when (new.business_date <= current_date) execute function private.queue_shift_day();
create trigger shifts_past_day after update of status, provider_id, starts_at, ends_at on public.shifts for each row
  when (new.business_date <= current_date and (old.status, old.provider_id, old.starts_at, old.ends_at) is distinct from (new.status, new.provider_id, new.starts_at, new.ends_at))
  execute function private.queue_shift_day();

/* Another clock, or another hour at which the day begins, moves every hour of every day: all of them are counted again. */
create function private.queue_clock_days() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'locations' then
    insert into private.report_queue (location_id, business_date) select r.location_id, r.business_date from private.report_days r where r.location_id = new.id order by 2 desc;
  else
    insert into private.report_queue (location_id, business_date)
    select r.location_id, r.business_date from private.report_days r join public.locations l on l.id = r.location_id where l.entity_id = new.id and l.time_zone is null order by 2 desc;
  end if;
  return null;
end;
$$;
create trigger locations_clock_days after update of time_zone, day_start_hour on public.locations for each row
  when ((old.time_zone, old.day_start_hour) is distinct from (new.time_zone, new.day_start_hour)) execute function private.queue_clock_days();
create trigger entities_clock_days after update of default_time_zone on public.entities for each row
  when (old.default_time_zone is distinct from new.default_time_zone) execute function private.queue_clock_days();

/* An action that began in the last moment of the day can still be on its way. Its day is counted from its events until this is true. */
create function private.day_settled(p_location uuid, p_date date) returns boolean language sql stable security definer set search_path = '' as $$
  select now() > private.day_start_at(p_location, p_date + 1) + interval '5 minutes'
$$;

/*
 * Every minute, for at most 5 seconds: while it runs, the settings of the organisation and its branches wait for it.
 * A long line goes on in the next minute.
 */
create or replace function private.job_report_facts()
returns integer language plpgsql security definer set search_path = '' set lock_timeout = '10s' as $$
declare r record; l record; d date; v_today date; v_n int := 0; v_start timestamptz := clock_timestamp(); v_bad uuid[] := '{}';
begin
  -- Two runs at once would write a day twice.
  if not pg_try_advisory_xact_lock(hashtextextended('qd_report_facts', 0)) then return 0; end if;

  -- First the days that changed, the longest in line first. What comes in while a day is counted stays in line for the next minute.
  for r in
    select q.location_id, q.business_date, max(q.id) as upto, x.entity_id from private.report_queue q join public.locations x on x.id = q.location_id
    where not private.job_item_resting('report_facts', q.location_id::text) and not private.job_item_resting('report_facts', q.location_id || ' ' || q.business_date)
    group by q.location_id, q.business_date, x.entity_id order by min(q.id)
  loop
    -- The daily round below has its second in every run.
    exit when private.job_must_end() or clock_timestamp() > v_start + interval '4 seconds';
    continue when r.location_id = any (v_bad);
    begin
      continue when not private.day_settled(r.location_id, r.business_date);
    exception when query_canceled or others then
      -- A branch that can't say which day it is: one alarm for the branch, not one for each day.
      v_bad := v_bad || r.location_id;
      perform private.job_item_failed('report_facts', r.location_id::text, r.entity_id, sqlstate, sqlerrm, interval '15 hours');
      continue;
    end;
    begin
      delete from private.report_queue where location_id = r.location_id and business_date = r.business_date and id <= r.upto;
      perform private.build_report_day(r.location_id, r.business_date);
      perform private.job_item_done('report_facts', r.location_id || ' ' || r.business_date);
      v_n := v_n + 1;
    exception when query_canceled or others then
      perform private.job_item_failed('report_facts', r.location_id || ' ' || r.business_date, r.entity_id, sqlstate, sqlerrm);
    end;
  end loop;
  -- Then the last 7 days, each once in 24 hours: some facts, such as a screen that was offline, write no event.
  for l in select id, entity_id from public.locations where deleted_at is null and not private.job_item_resting('report_facts', id::text, interval '12 hours') loop
    exit when private.job_must_end() or clock_timestamp() > v_start + interval '5 seconds';
    begin
      v_today := private.business_date(l.id);
      for d in
        select g.day from (select v_today - n as day from generate_series(1, 7) n) g
        where private.day_settled(l.id, g.day) and not exists (select 1 from private.report_days x where x.location_id = l.id and x.business_date = g.day
          and x.rule = private.facts_rule() and x.built_at > now() - interval '24 hours')
        order by 1
      loop
        exit when private.job_must_end() or clock_timestamp() > v_start + interval '5 seconds';
        continue when private.job_item_resting('report_facts', l.id || ' ' || d, interval '12 hours');
        begin
          perform private.build_report_day(l.id, d);
          perform private.job_item_done('report_facts', l.id || ' ' || d);
          v_n := v_n + 1;
        exception when query_canceled or others then
          perform private.job_item_failed('report_facts', l.id || ' ' || d, l.entity_id, sqlstate, sqlerrm, interval '15 hours');
        end;
      end loop;
      perform private.job_item_done('report_facts', l.id::text);
    exception when query_canceled or others then
      perform private.job_item_failed('report_facts', l.id::text, l.entity_id, sqlstate, sqlerrm, interval '15 hours');
    end;
  end loop;
  return v_n;
end;
$$;

/* Days of a report that changed and are not counted again yet. A day that is read straight from its events is never behind. */
create function private.days_updating(p_ranges jsonb) returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::int from (
    select distinct q.location_id, q.business_date from jsonb_to_recordset(p_ranges) x("location_id" uuid, "from" date, "to" date)
    join private.report_queue q on q.location_id = x."location_id" and q.business_date between x."from" and x."to"
    join private.report_days r on r.location_id = q.location_id and r.business_date = q.business_date and r.rule = private.facts_rule()
    where q.business_date <> private.business_date(q.location_id)) d
$$;

-- Every day that was stored is counted once more, by today's rule.
insert into private.report_queue (location_id, business_date) select location_id, business_date from private.report_days order by business_date desc;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('qudesk-report-facts', '* * * * *', 'select private.job_report_facts()');
  end if;
end $$;

revoke all on function private.queue_report_days(), private.queue_target_days(), private.queue_shift_day(), private.queue_clock_days(), private.day_settled(uuid, date), private.days_updating(jsonb) from public, anon, authenticated;
