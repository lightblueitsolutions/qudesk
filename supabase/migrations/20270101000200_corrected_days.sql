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
    select distinct x.location_id, d.day from past
    join public.events x on x.kind = 'queue.served' and (x.data ->> 'provider_id')::uuid = past.prov and x.occurred_at > past.at and x.occurred_at < past.at + interval '32 days'
    cross join lateral (select private.business_date(x.location_id, x.occurred_at) as day) d
    where x.location_id is not null and d.day < private.business_date(x.location_id);
  end if;
  return null;
end;
$$;
create trigger events_report_queue after insert on public.events referencing new table as fresh for each statement execute function private.queue_report_days();

create or replace function private.job_report_facts()
returns integer language plpgsql security definer set search_path = '' set lock_timeout = '10s' as $$
declare r record; l record; d date; v_today date; v_n int := 0; v_start timestamptz := clock_timestamp();
begin
  -- Two runs at once would write a day twice.
  if not pg_try_advisory_xact_lock(hashtextextended('qd_report_facts', 0)) then return 0; end if;

  -- The last 7 days, each once in 24 hours: some facts, such as a screen that was offline, write no event.
  for l in select id, entity_id from public.locations where deleted_at is null and not private.job_item_resting('report_facts', id::text, interval '12 hours') loop
    exit when private.job_must_end() or clock_timestamp() > v_start + interval '15 seconds';
    begin
      v_today := private.business_date(l.id);
      for d in
        select g.day from (select v_today - n as day from generate_series(1, 7) n) g
        where not exists (select 1 from private.report_days x where x.location_id = l.id and x.business_date = g.day
          and x.rule = private.facts_rule() and x.built_at > now() - interval '24 hours')
        order by 1
      loop
        exit when private.job_must_end();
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
  -- Then the days that changed, the longest in line first. What comes in while a day is counted stays in line for the next minute.
  for r in
    select q.location_id, q.business_date, max(q.id) as upto, x.entity_id from private.report_queue q join public.locations x on x.id = q.location_id
    where not private.job_item_resting('report_facts', q.location_id::text) and not private.job_item_resting('report_facts', q.location_id || ' ' || q.business_date)
    group by q.location_id, q.business_date, x.entity_id order by min(q.id)
  loop
    -- A long line goes on in the next minute; a short run leaves the database to the counters.
    exit when private.job_must_end() or clock_timestamp() > v_start + interval '45 seconds';
    begin
      delete from private.report_queue where location_id = r.location_id and business_date = r.business_date and id <= r.upto;
      perform private.build_report_day(r.location_id, r.business_date);
      perform private.job_item_done('report_facts', r.location_id || ' ' || r.business_date);
      v_n := v_n + 1;
    exception when query_canceled or others then
      perform private.job_item_failed('report_facts', r.location_id || ' ' || r.business_date, r.entity_id, sqlstate, sqlerrm);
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

revoke all on function private.queue_report_days(), private.days_updating(jsonb) from public, anon, authenticated;
