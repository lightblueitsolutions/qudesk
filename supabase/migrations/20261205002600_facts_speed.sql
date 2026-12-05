-- Phase 10 load test: the 30-day service medians were inlined into the per-row join and
-- re-run for every served row (8 s for a 600-visit day). Materialise them once. And
-- report_facts_range worked out each location's business day once per fact row.

create or replace function private.facts_for_day(p_location uuid, p_date date)
returns setof public.report_facts
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_entity uuid;
  v_tz text := private.location_tz(p_location);
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_from timestamptz;
  v_to timestamptz;
begin
  select entity_id into v_entity from public.locations where id = p_location;
  if v_entity is null then return; end if;
  v_day_start := (p_date::timestamp + make_interval(hours => coalesce((select day_start_hour from public.locations where id = p_location), 0))) at time zone v_tz;
  v_day_end := v_day_start + interval '1 day';
  -- Events of the day's visits can come a little after the day ends (day-end sweep).
  v_from := v_day_start - interval '2 hours';
  v_to := v_day_end + interval '6 hours';

  return query
  with ev as (
    select e.* from public.events e
    where e.entity_id = v_entity and e.location_id = p_location and e.occurred_at >= v_from and e.occurred_at < v_to
  ),
  live as (select * from ev e where e.reverses_event_id is null and not exists (select 1 from ev r where r.reverses_event_id = e.id)),
  vis as (
    select v.*, b.source_kind, b.bracket_start as b_bracket from public.visits v left join public.bookings b on b.id = v.booking_id
    where v.location_id = p_location and v.business_date = p_date and v.status <> 'undone'
  ),
  served as (
    select e.*, (e.data ->> 'provider_id')::uuid as prov, (e.data ->> 'service_seconds')::numeric as secs,
      coalesce((e.data ->> 'low_confidence')::boolean, false) as low
    from live e where e.kind = 'queue.served' and (e.data ->> 'business_date')::date = p_date
  ),
  medians as materialized (
    select x.prov, percentile_cont(0.5) within group (order by (e.data ->> 'service_seconds')::numeric) as med
    from (select distinct prov from served) x
    join public.events e on e.kind = 'queue.served' and e.entity_id = v_entity and (e.data ->> 'provider_id')::uuid = x.prov
      and e.occurred_at >= v_day_start - interval '30 days' and e.occurred_at < v_day_start
      and not coalesce((e.data ->> 'low_confidence')::boolean, false)
    group by x.prov
  ),
  first_call as (
    select e.queue_entry_id, min(e.occurred_at) as at, (array_agg(e.counter_id order by e.occurred_at))[1] as counter_id,
           (array_agg(e.actor_user_id order by e.occurred_at))[1] as actor
    from live e where e.kind in ('queue.called', 'queue.recalled') and e.queue_entry_id is not null
    group by e.queue_entry_id
  ),
  entries as (
    select q.* from public.queue_entries q join vis v on v.id = q.visit_id where q.state <> 'undone'
  ),
  -- Onward visits: taps and orders, credited to the last provider who served the visit before them.
  onward as (
    select distinct on (o.visit_id, o.target) o.visit_id, o.target, o.kind, o.counter_id, o.pipeline_id,
      (select s2.prov from served s2 where s2.visit_id = o.visit_id and s2.occurred_at <= o.at order by s2.occurred_at desc limit 1) as credited
    from (
      select e.visit_id, e.counter_id as target, 'touchpoint' as kind, e.counter_id, null::uuid as pipeline_id, e.occurred_at as at
        from live e where e.kind = 'touch.tapped' and e.visit_id in (select id from vis)
      union all
      select po.visit_id, po.pipeline_id, 'pipeline', po.entry_counter_id, po.pipeline_id, po.opened_at
        from public.pipeline_orders po where po.visit_id in (select id from vis) and po.status <> 'undone'
    ) o
    order by o.visit_id, o.target, o.at
  ),
  facts as (
  -- visit
  select v_entity, p_location, p_date, 'visit', v.first_provider_id, v.source_counter_id, v.created_by, null::uuid,
    case when v.kind = 'booking' and v.source_kind = 'link' then 'link' else v.kind end,
    v.status = 'closed' and v.outcome = 'complete',
    extract(hour from v.checked_in_at at time zone v_tz)::smallint, extract(isodow from v.checked_in_at at time zone v_tz)::smallint,
    case when v.status = 'closed' and v.outcome = 'complete' then extract(epoch from v.checked_out_at - v.checked_in_at) end,
    jsonb_build_object('series', v.token_series, 'checkout_kind', v.checkout_kind, 'headcount', v.headcount)
  from vis v
  union all
  -- service
  select v_entity, p_location, p_date, 'service', s.prov, s.counter_id, s.actor_user_id, null,
    case when s.low then 'low' when s.secs < 30 then 'short' when m.med is not null and s.secs > 4 * m.med then 'long' else 'ok' end,
    not s.low and s.secs >= 30 and (m.med is null or s.secs <= 4 * m.med),
    extract(hour from s.occurred_at at time zone v_tz)::smallint, extract(isodow from s.occurred_at at time zone v_tz)::smallint,
    s.secs, '{}'::jsonb
  from served s left join medians m on m.prov = s.prov
  union all
  -- served_visit: each provider who served a visit, once per visit
  select distinct v_entity, p_location, p_date, 'served_visit', s.prov, null::uuid, null::uuid, s.visit_id, null::text, null::boolean,
    null::smallint, null::smallint, null::numeric, '{}'::jsonb
  from served s
  union all
  -- wait: arrival in a queue (check-in, return or transfer-in) to its first call
  select v_entity, p_location, p_date, 'wait', q.provider_id, fc.counter_id, fc.actor, null, coalesce(q.label, 'new'), true,
    extract(hour from q.entered_at at time zone v_tz)::smallint, extract(isodow from q.entered_at at time zone v_tz)::smallint,
    greatest(0, extract(epoch from fc.at - q.entered_at)), '{}'::jsonb
  from entries q join first_call fc on fc.queue_entry_id = q.id
  where q.label is distinct from 'direct'
  union all
  -- onward: once per touchpoint or pipeline per visit; provider null = before any service
  select v_entity, p_location, p_date, 'onward', o.credited, o.counter_id, null, o.target, o.kind, o.credited is not null,
    null, null, null, '{}'::jsonb
  from onward o
  union all
  select v_entity, p_location, p_date, 'onward_any', o.credited, null, null, null, null, true, null, null, null,
    jsonb_build_object('targets', jsonb_agg(distinct o.target))
  from onward o where o.credited is not null group by o.visit_id, o.credited
  union all
  -- lost: missed and walked out
  select v_entity, p_location, p_date, 'lost', q.provider_id, null, null, null,
    case when q.state = 'missed' then 'missed' else 'walked_out' end, null,
    extract(hour from q.entered_at at time zone v_tz)::smallint, extract(isodow from q.entered_at at time zone v_tz)::smallint,
    case when q.state = 'left' then extract(epoch from q.closed_at - q.entered_at) end, '{}'::jsonb
  from entries q join vis v on v.id = q.visit_id
  where (q.state = 'missed' or (q.state = 'left' and not exists (select 1 from served s where s.visit_id = q.visit_id)))
  union all
  -- lost: no-shows and declined, by the booked provider
  select v_entity, p_location, p_date, 'lost', b.provider_id, null, null, null, case b.outcome when 'no_show' then 'no_show' else 'declined' end, null,
    extract(hour from b.bracket_start at time zone v_tz)::smallint, extract(isodow from b.bracket_start at time zone v_tz)::smallint, null, '{}'::jsonb
  from public.bookings b
  where b.location_id = p_location and b.business_date = p_date and b.outcome in ('no_show', 'showed_declined')
  union all
  -- booking: by the booked day; lead time, source, show-up and arrival drift
  select v_entity, p_location, p_date, 'booking', b.provider_id, b.source_counter_id, b.source_user_id, b.booking_link_id, b.source_kind,
    v.id is not null,
    extract(hour from b.bracket_start at time zone v_tz)::smallint, extract(isodow from b.bracket_start at time zone v_tz)::smallint,
    greatest(0, extract(epoch from b.bracket_start - b.created_at)),
    case when v.id is null then '{}'::jsonb else jsonb_build_object(
      'drift_seconds', extract(epoch from v.checked_in_at - b.bracket_start),
      'inside', v.checked_in_at >= b.bracket_start and v.checked_in_at < b.bracket_start + interval '30 minutes') end
  from public.bookings b
  left join public.visits v on v.booking_id = b.id and v.status <> 'undone'
  where b.location_id = p_location and b.business_date = p_date and coalesce(b.outcome, '') <> 'moved'
  union all
  -- discipline (report 2), on the day the action happened
  select v_entity, p_location, p_date, 'discipline', null, e.counter_id, e.actor_user_id, null,
    case e.kind when 'no_mobile.used' then 'no_mobile' when 'cap.override' then 'cap_override' when 'event.undone' then 'undo'
      when 'call.out_of_order' then 'out_of_order' when 'guard.override' then 'guard_override' when 'event.corrected' then 'correction'
      else 'buffer_refused' end,
    null, extract(hour from e.occurred_at at time zone v_tz)::smallint, extract(isodow from e.occurred_at at time zone v_tz)::smallint, null, '{}'::jsonb
  from ev e
  where e.occurred_at >= v_day_start and e.occurred_at < v_day_end and e.actor_user_id is not null
    and (e.kind in ('event.undone', 'event.corrected', 'booking.refused')
         or (e.kind in ('no_mobile.used', 'cap.override', 'call.out_of_order', 'guard.override') and not exists (select 1 from ev r where r.reverses_event_id = e.id)))
  union all
  -- pipeline orders
  select v_entity, p_location, p_date, 'order', null, po.entry_counter_id, null, po.pipeline_id, po.status, po.ready_at is not null,
    extract(hour from po.opened_at at time zone v_tz)::smallint, extract(isodow from po.opened_at at time zone v_tz)::smallint,
    extract(epoch from po.ready_at - po.opened_at),
    jsonb_build_object('to_start', extract(epoch from po.started_at - po.opened_at), 'start_to_ready', extract(epoch from po.ready_at - po.started_at),
      'ready_to_collected', extract(epoch from po.collected_at - po.ready_at))
  from public.pipeline_orders po join vis v on v.id = po.visit_id where po.status <> 'undone'
  union all
  -- transfers: from provider, to provider, guard overridden
  select v_entity, p_location, p_date, 'transfer', qf.provider_id, null, e.actor_user_id, sh.provider_id, null,
    exists (select 1 from live g where g.kind = 'guard.override' and g.data ->> 'group' = e.data ->> 'group'),
    extract(hour from e.occurred_at at time zone v_tz)::smallint, extract(isodow from e.occurred_at at time zone v_tz)::smallint, null, '{}'::jsonb
  from live e join public.queue_entries qf on qf.id = e.queue_entry_id
  left join public.shifts sh on sh.id = (e.data ->> 'to_shift_id')::uuid
  where e.kind = 'queue.transferred_out' and (e.data ->> 'business_date')::date = p_date
  union all
  -- prompts: offered, and taken (a transfer started from it)
  select v_entity, p_location, p_date, 'prompt', null, e.counter_id, e.actor_user_id, null, e.data ->> 'prompt',
    coalesce(e.data ->> 'answer', '') in ('started', 'true') or (e.data -> 'answer') = 'true'::jsonb
      or coalesce((e.data -> 'answer' ->> 'taken')::boolean, false),
    extract(hour from e.occurred_at at time zone v_tz)::smallint, extract(isodow from e.occurred_at at time zone v_tz)::smallint, null, '{}'::jsonb
  from live e where e.kind = 'prompt.answered' and e.occurred_at >= v_day_start and e.occurred_at < v_day_end
  union all
  -- screens: offline seconds inside the day, recorded gaps plus a gap still open
  select v_entity, p_location, p_date, 'display_offline', null, null, null, d.id, null, null, null, null,
    coalesce((select sum(extract(epoch from least(o.ended_at, v_day_end) - greatest(o.started_at, v_day_start)))
              from public.display_outages o where o.display_id = d.id and o.ended_at > v_day_start and o.started_at < v_day_end), 0)
    + case when d.last_heartbeat_at is not null and d.last_heartbeat_at < now() - interval '90 seconds' and now() > v_day_start
           then greatest(0, extract(epoch from least(now(), v_day_end) - greatest(d.last_heartbeat_at, v_day_start))) else 0 end,
    '{}'::jsonb
  from public.displays d
  where d.location_id = p_location and d.deleted_at is null and d.paired_at is not null and d.paired_at < v_day_end
  union all
  -- the forecast against what happened: tokens present in the queue during each bracket
  select v_entity, p_location, p_date, 'forecast', f.provider_id, null, null, f.shift_id, null, null,
    extract(hour from f.bracket_start at time zone v_tz)::smallint, extract(isodow from f.bracket_start at time zone v_tz)::smallint, null,
    jsonb_build_object('bracket_start', f.bracket_start, 'predicted', f.predicted_percent,
      'actual', case when f.capacity = 0 then null else round(100.0 * (
        select count(*) from public.queue_entries q left join first_call fc on fc.queue_entry_id = q.id
        where q.shift_id = f.shift_id and q.state <> 'undone' and q.entered_at < f.bracket_end
          and coalesce(fc.at, q.closed_at, 'infinity'::timestamptz) >= f.bracket_start) / f.capacity) end)
  from public.bracket_forecasts f where f.location_id = p_location and f.business_date = p_date and f.bracket_start < now()
  )
  select x.*, now() from facts x;
end;
$$;

create or replace function private.report_facts_range(p_entity uuid, p_locations uuid[], p_from date, p_to date, p_facts text[])
returns setof public.report_facts
language plpgsql
stable
security definer
set search_path = ''
as $$
declare l uuid; d date; v_today date;
begin
  return query
    -- Today per location once, not per fact row (load test: 16,800 calls cost 470 ms).
    with t as materialized (select x as loc, private.business_date(x) as today from unnest(p_locations) x)
    select f.* from t
    join public.report_facts f on f.location_id = t.loc and f.business_date <> t.today
    join private.report_days r on r.location_id = f.location_id and r.business_date = f.business_date
    where f.entity_id = p_entity and f.business_date between p_from and p_to and f.fact = any (p_facts);
  foreach l in array p_locations loop
    v_today := private.business_date(l);
    for d in select generate_series(p_from, p_to, interval '1 day')::date loop
      if d = v_today or not exists (select 1 from private.report_days r where r.location_id = l and r.business_date = d) then
        -- Days before the first visit have nothing to derive.
        if d = v_today or exists (select 1 from public.visits v where v.location_id = l and v.business_date = d)
           or exists (select 1 from public.bookings b where b.location_id = l and b.business_date = d)
           or exists (select 1 from public.display_outages o where o.location_id = l and o.started_at::date between d - 1 and d + 1)
           or exists (select 1 from public.bracket_forecasts bf where bf.location_id = l and bf.business_date = d) then
          return query select f.* from private.facts_for_day(l, d) f where f.fact = any (p_facts);
        end if;
      end if;
    end loop;
  end loop;
end;
$$;


revoke all on function private.facts_for_day(uuid, date), private.report_facts_range(uuid, uuid[], date, date, text[])
  from public, anon, authenticated;

-- Provider medians (today and 30 days) read served events by provider; without this they
-- scanned every event of the organisation (load test: 30 to 65 ms per provider per read).
create index events_served_provider_idx on public.events (((data ->> 'provider_id')::uuid), occurred_at) where kind = 'queue.served';

-- The register reads a contact's names, household and last booking by contact id alone
-- (load test: a sequential scan of persons per result row).
create index persons_contact_idx on public.persons (contact_id);
