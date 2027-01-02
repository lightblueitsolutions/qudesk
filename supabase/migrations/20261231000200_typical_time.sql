-- D-0306 to D-0308: one typical service time, no false overruns, one formula for how full a waiting area is.

-- When a business day of a branch begins.
create function private.day_start_at(p_location uuid, p_date date)
returns timestamptz
language sql
stable security definer
set search_path = ''
as $$
  select (p_date::timestamp + make_interval(hours => coalesce(l.day_start_hour, 0))) at time zone private.location_tz(l.id) from public.locations l where l.id = p_location
$$;
revoke execute on function private.day_start_at(uuid, date) from public, anon;

-- ---------------------------------------------------------------- the typical time
-- The usual length of a service, in seconds: the median of the 30 days before, once there are 30; the target until then.
create function private.usual_of(p_n bigint, p_median double precision, p_target integer)
returns double precision
language sql
immutable
set search_path = ''
as $$ select case when p_n >= 30 then p_median else p_target * 60 end $$;
-- Which services count (04 §5.1): not doubtful, 30 seconds or more, at most 4 times the usual.
create function private.service_counts(p_seconds numeric, p_low boolean, p_usual double precision)
returns boolean
language sql
immutable
set search_path = ''
as $$ select not coalesce(p_low, false) and p_seconds >= 30 and (p_usual is null or p_seconds <= 4 * p_usual) $$;
revoke execute on function private.usual_of(bigint, double precision, integer) from public, anon;
revoke execute on function private.service_counts(numeric, boolean, double precision) from public, anon;

create function private.usual_seconds(p_provider uuid, p_before timestamptz)
returns double precision
language sql
stable security definer
set search_path = ''
as $$
  select private.usual_of(count(*), percentile_cont(0.5) within group (order by (e.data ->> 'service_seconds')::numeric),
    (select target_minutes from public.providers where id = p_provider))
  from public.events e
  where e.kind = 'queue.served' and (e.data ->> 'provider_id')::uuid = p_provider
    and e.occurred_at >= p_before - interval '30 days' and e.occurred_at < p_before
    and private.service_counts((e.data ->> 'service_seconds')::numeric, (e.data ->> 'low_confidence')::boolean, null)
    and not exists (select 1 from public.events r where r.reverses_event_id = e.id)
$$;
revoke execute on function private.usual_seconds(uuid, timestamptz) from public, anon;

-- The typical time every screen uses, and where it comes from: today's median once 5 were served today, the median of
-- the last 30 days once there are 30, else the target.
create function private.typical_time(p_provider uuid, p_location uuid, out minutes numeric, out source text, out median_30 numeric, out median_today numeric)
returns record
language plpgsql
stable security definer
set search_path = ''
as $$
declare v_target int; v_date date := private.business_date(p_location); v_start timestamptz; v_today_n int; v_30_n int;
begin
  v_start := private.day_start_at(p_location, v_date);
  select target_minutes into v_target from public.providers where id = p_provider;
  with e as materialized (
    select (x.data ->> 'service_seconds')::numeric secs, x.occurred_at, x.location_id = p_location and (x.data ->> 'business_date')::date = v_date as today
    from public.events x
    where x.kind = 'queue.served' and (x.data ->> 'provider_id')::uuid = p_provider and x.occurred_at >= v_start - interval '30 days'
      and private.service_counts((x.data ->> 'service_seconds')::numeric, (x.data ->> 'low_confidence')::boolean, null)
      and not exists (select 1 from public.events r where r.reverses_event_id = x.id)
  ),
  u as (select private.usual_of(count(*), percentile_cont(0.5) within group (order by secs), v_target) as usual from e where occurred_at < v_start),
  c as (select e.* from e, u where private.service_counts(e.secs, false, u.usual))
  select count(*) filter (where today), (percentile_cont(0.5) within group (order by secs) filter (where today) / 60)::numeric,
    count(*), (percentile_cont(0.5) within group (order by secs) / 60)::numeric
  into v_today_n, median_today, v_30_n, median_30 from c;
  if v_30_n < 30 then median_30 := null; end if;
  if v_today_n >= 5 then minutes := median_today; source := 'today';
  elsif median_30 is not null then minutes := median_30; source := 'days30';
  else minutes := coalesce(v_target, 10); source := 'target'; end if;
end;
$$;
revoke execute on function private.typical_time(uuid, uuid) from public, anon;

create or replace function private.provider_median(p_provider uuid, p_location uuid)
returns numeric
language sql
stable security definer
set search_path = ''
as $$ select minutes from private.typical_time(p_provider, p_location) $$;

-- The services of one day that count, by provider.
create function private.counted_services(p_location uuid, p_date date)
returns table (provider_id uuid, seconds numeric)
language sql
stable security definer
set search_path = ''
as $$
  with e as materialized (
    select (x.data ->> 'provider_id')::uuid pid, (x.data ->> 'service_seconds')::numeric secs, (x.data ->> 'low_confidence')::boolean low
    from public.events x
    where x.location_id = p_location and x.kind = 'queue.served' and (x.data ->> 'business_date')::date = p_date
      and x.occurred_at >= private.day_start_at(p_location, p_date)
      and not exists (select 1 from public.events r where r.reverses_event_id = x.id)
  ),
  u as (select p.pid, private.usual_seconds(p.pid, private.day_start_at(p_location, p_date)) usual from (select distinct pid from e) p)
  select e.pid, e.secs from e left join u on u.pid is not distinct from e.pid where private.service_counts(e.secs, e.low, u.usual)
$$;
revoke execute on function private.counted_services(uuid, date) from public, anon;

create or replace function private.facts_for_day(p_location uuid, p_date date)
 returns SETOF report_facts
 language plpgsql
 stable security definer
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
    union all
    -- A visit of this day that was closed or corrected later.
    select e.* from public.visits v join public.events e on e.visit_id = v.id
    where v.location_id = p_location and v.business_date = p_date and e.occurred_at >= v_to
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
    select x.prov, private.usual_seconds(x.prov, v_day_start) as med from (select distinct prov from served where prov is not null) x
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
  -- The call that led to the service: the last one, not counting recalls.
  last_call as (
    select e.queue_entry_id, max(e.occurred_at) as at from live e where e.kind = 'queue.called' and e.queue_entry_id is not null group by e.queue_entry_id
  ),
  -- Onward visits: taps and orders, credited to the last provider who had called the visitor by then, once served (D-0302).
  onward as (
    select distinct on (o.visit_id, o.target) o.visit_id, o.target, o.kind, o.counter_id, o.pipeline_id,
      (select s2.prov from served s2 left join last_call lc on lc.queue_entry_id = s2.queue_entry_id
        cross join lateral (select coalesce(lc.at, (s2.data -> 'before' ->> 'last_called_at')::timestamptz, s2.occurred_at) as called_at) c
        where s2.visit_id = o.visit_id and c.called_at <= o.at order by c.called_at desc limit 1) as credited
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
    private.service_counts(s.secs, s.low, m.med),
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

create or replace function public.counter_view(p_counter_id uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = ''
as $$
declare
  v_entity uuid := private.require_any_permission(array['calls.create', 'calls.manage', 'visits.view']); c public.counters; s public.shifts; cur public.queue_entries; v_names boolean;
  r jsonb; v_date date; v_target int; v_hall_seats int; v_occ int; v_hall_waiting int; v_mine int; v_line uuid[]; v_typical record; v_served int;
begin
  select null::numeric as minutes, null::text as source, null::numeric as median_30, null::numeric as median_today into v_typical;
  select * into c from public.counters where id = p_counter_id and entity_id = v_entity and deleted_at is null;
  if c.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(c.location_id);
  v_names := private.allowed_at('contacts.view', c.location_id);
  v_date := private.business_date(c.location_id);
  s := private.counter_shift(p_counter_id);
  if not (private.at_counter(c.id) or private.runs_hall(coalesce(s.hall_id, c.default_hall_id))) then perform private.fail('not_your_counter'); end if;
  cur := private.counter_current(p_counter_id);
  r := private.queue_rules(v_entity, c.location_id);
  if s.id is not null then
    select target_minutes into v_target from public.providers where id = s.provider_id;
    select seats into v_hall_seats from public.halls where id = s.hall_id;
    v_occ := private.hall_occupied(s.hall_id);
    select count(*) into v_hall_waiting from public.queue_entries q join public.shifts x on x.id = q.shift_id
      where x.hall_id = s.hall_id and q.closed_at is null and q.state in ('waiting', 'moved_back');
    v_line := private.line_of(s.id);
    v_mine := private.waiting_ahead(s.queue_id, null, s.id);
  end if;
  if s.id is not null then select * into v_typical from private.typical_time(s.provider_id, c.location_id); end if;
  -- Everybody served counts, also when the length is only a guess.
  select count(*) into v_served
  from public.events e where e.kind = 'queue.served' and e.counter_id = p_counter_id and (e.data ->> 'business_date')::date = v_date
    and not exists (select 1 from public.events x where x.reverses_event_id = e.id);
  return jsonb_build_object(
    'counter', jsonb_build_object('id', c.id, 'name', c.name, 'number', c.number, 'call_by', c.call_by, 'location_id', c.location_id),
    'rules', r,
    'shift', case when s.id is null then null else jsonb_build_object('id', s.id, 'provider_id', s.provider_id,
      'provider_name', (select name from public.providers where id = s.provider_id), 'starts_at', s.starts_at, 'ends_at', s.ends_at,
      'overrun_minutes', s.overrun_minutes, 'hall_id', s.hall_id, 'hall_name', (select name from public.halls where id = s.hall_id), 'queue_id', s.queue_id) end,
    'current', case when cur.id is null then null else private.queue_row(cur, v_names) end,
    'waiting', coalesce((select jsonb_agg(private.queue_row(q, v_names) order by q.sort_key) from public.queue_entries q
      where q.queue_id = s.queue_id and q.shift_id = any (v_line) and q.closed_at is null and q.state in ('waiting', 'moved_back')), '[]'::jsonb),
    'missed', coalesce((select jsonb_agg(private.queue_row(q, v_names) order by q.sort_key) from public.queue_entries q
      where q.queue_id = s.queue_id and q.closed_at is null and q.state = 'missed'
        and (q.shift_id = any (v_line) or exists (select 1 from public.shifts x where x.id = q.shift_id and private.shift_running(x)))), '[]'::jsonb),
    'served', coalesce((select jsonb_agg(y.x order by y.ts desc) from (
      select private.queue_row(q, v_names) || jsonb_build_object('served_at', e.occurred_at,
        'service_seconds', (e.data ->> 'service_seconds')::int, 'called_at', e.data -> 'before' ->> 'last_called_at',
        'low_confidence', coalesce((e.data ->> 'low_confidence')::boolean, false),
        'went_to', (select coalesce(jsonb_agg(distinct oc.name), '[]'::jsonb) from public.events t join public.counters oc on oc.id = t.counter_id
                    where t.visit_id = q.visit_id and t.seq > e.seq and (t.kind = 'touch.tapped' or t.kind = 'order.created')
                      and not exists (select 1 from public.events z where z.reverses_event_id = t.id)),
        'waited_seconds', extract(epoch from (e.data -> 'before' ->> 'last_called_at')::timestamptz - q.entered_at)::int) as x, e.occurred_at as ts
      from public.events e join public.queue_entries q on q.id = e.queue_entry_id
      where e.kind = 'queue.served' and e.counter_id = p_counter_id and (e.data ->> 'business_date')::date = v_date
        and not exists (select 1 from public.events z where z.reverses_event_id = e.id)
      order by e.occurred_at desc limit 50) y), '[]'::jsonb),
    'stats', jsonb_build_object('median_today', v_typical.median_today, 'median_30', v_typical.median_30,
      'typical_minutes', v_typical.minutes, 'typical_source', v_typical.source,
      -- Pages opened before this release read this name.
      'median_used', v_typical.minutes, 'target', v_target, 'served_today', coalesce(v_served, 0)),
    'hall', case when s.id is null then null else jsonb_build_object('seats', v_hall_seats, 'occupied', v_occ, 'waiting', v_hall_waiting, 'mine', v_mine) end,
    'last_pressure_at', (select max(e.occurred_at) from public.events e where e.counter_id = p_counter_id and e.kind = 'prompt.shown' and e.data ->> 'prompt' = 'pressure'),
    'can_out_of_order', private.has_permission('calls.out_of_order') or private.has_permission('calls.manage')
      or coalesce(private.setting_value(v_entity, 'calls.provider_out_of_order', c.location_id, 'user', (select auth.uid())), 'false'::jsonb) = 'true'::jsonb,
    'show_occupancy', private.has_permission('calls.manage') or coalesce(private.setting_value(v_entity, 'provider.show_hall_occupancy', c.location_id), 'false'::jsonb) = 'true'::jsonb,
    'can_message', coalesce(private.setting_value(v_entity, 'provider.can_message_operators', c.location_id), 'true'::jsonb) = 'true'::jsonb,
    'others', case when s.id is not null and coalesce(private.setting_value(v_entity, 'provider.show_other_waiting', c.location_id, 'provider', s.provider_id), 'false'::jsonb) = 'true'::jsonb
      then coalesce((select jsonb_agg(jsonb_build_object('provider_name', pv.name, 'waiting', private.waiting_ahead(o.queue_id, null, o.id)))
        from public.shifts o join public.providers pv on pv.id = o.provider_id
        where o.hall_id = s.hall_id and o.id <> s.id and private.shift_open_now(o)), '[]'::jsonb) end);
end;
$$;

create or replace function public.hall_desk_view(p_hall_id uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('calls.manage'); h public.halls; v_names boolean; v_date date;
begin
  select * into h from public.halls where id = p_hall_id and entity_id = v_entity and deleted_at is null;
  if h.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(h.location_id);
  v_names := private.allowed_at('contacts.view', h.location_id);
  perform private.require_hall(h.id);
  v_date := private.business_date(h.location_id);
  return jsonb_build_object(
    'hall', jsonb_build_object('id', h.id, 'name', h.name, 'seats', h.seats, 'occupied', private.hall_occupied(h.id), 'location_id', h.location_id),
    'rules', private.queue_rules(v_entity, h.location_id),
    'wait_gap_minutes', coalesce((private.setting_value(v_entity, 'prompts.wait_gap_minutes', h.location_id) #>> '{}')::int, 30),
    'overrun_enabled', coalesce(private.setting_value(v_entity, 'prompts.overrun_enabled', h.location_id), 'true'::jsonb) = 'true'::jsonb,
    'columns', coalesce((select jsonb_agg(jsonb_build_object(
        'shift_id', s.id, 'provider_id', s.provider_id, 'provider_name', pv.name, 'counter_id', c.id, 'counter_name', c.name, 'call_by', c.call_by,
        'starts_at', s.starts_at, 'ends_at', s.ends_at, 'overrun_minutes', s.overrun_minutes,
        'median_minutes', tt.minutes, 'typical_source', tt.source,
        -- Two shifts may follow each other at one counter: one of them has it now.
        'calls_now', h2.id = s.id, 'missed_now', h2.id = s.id or private.shift_running(s), 'queue_id', s.queue_id,
        'current', (select private.queue_row(q, v_names) from public.queue_entries q where h2.id = s.id and q.called_by_counter_id = c.id and q.closed_at is null
                    and q.state in ('called', 'in_service') order by q.last_called_at desc limit 1),
        'waiting', coalesce((select jsonb_agg(private.queue_row(q, v_names) order by q.sort_key) from public.queue_entries q
                    where q.queue_id = s.queue_id and q.shift_id = any (h2.line) and q.closed_at is null and q.state in ('waiting', 'moved_back')), '[]'::jsonb),
        'missed', coalesce((select jsonb_agg(private.queue_row(q, v_names) order by q.sort_key) from public.queue_entries q
                    where q.queue_id = s.queue_id and q.shift_id = any (h2.line) and q.closed_at is null and q.state = 'missed'), '[]'::jsonb)) order by c.name)
      from public.shifts s join public.providers pv on pv.id = s.provider_id join public.counters c on c.id = s.counter_id
        cross join lateral (select (private.counter_shift(c.id)).id, private.line_of(s.id) as line) h2
        cross join lateral private.typical_time(s.provider_id, s.location_id) tt
      where s.hall_id = h.id and private.shift_open_now(s) and now() >= s.starts_at - interval '30 minutes'), '[]'::jsonb),
    -- Served today and not in any queue now: candidates for "Returning".
    'returning_soon', coalesce((select jsonb_agg(jsonb_build_object('visit_id', v.id,
        'token', case v.token_series when 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
        'person_name', case when v_names then pr.name end, 'provider_id', last.provider_id) order by last.closed_at desc)
      from public.visits v
      join lateral (select private.serving_provider(q) as provider_id, q.closed_at from public.queue_entries q join public.shifts s2 on s2.id = q.shift_id
                    where q.visit_id = v.id and q.state = 'served' and s2.hall_id = h.id order by q.closed_at desc limit 1) last on true
      left join public.persons pr on pr.id = v.person_id
      where v.location_id = h.location_id and v.business_date = v_date and v.status = 'open'
        and not exists (select 1 from public.queue_entries q where q.visit_id = v.id and q.closed_at is null)), '[]'::jsonb),
    'return_from', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'type', c.type) order by c.type, c.name)
      from public.counters c where c.location_id = h.location_id and c.type in ('touchpoint', 'pipeline') and c.deleted_at is null), '[]'::jsonb),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'body', m.body, 'created_at', m.created_at,
        'provider_name', (select name from public.providers where id = m.provider_id)) order by m.created_at desc)
      from public.provider_messages m where m.hall_id = h.id and m.created_at >= now() - interval '18 hours'), '[]'::jsonb),
    'last_prompt_at', (select jsonb_object_agg(p.k, p.last_at) from (select e.data ->> 'prompt' k, max(e.occurred_at) as last_at from public.events e
      where e.location_id = h.location_id and e.kind = 'prompt.shown' and e.data ->> 'prompt' in ('wait_gap', 'overrun')
        and e.data ->> 'hall_id' = h.id::text and e.occurred_at >= now() - interval '1 hour'
      group by 1) p));
end;
$$;

create or replace function public.front_desk_view(p_location_id uuid, p_counter_id uuid DEFAULT NULL::uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('visits.view'); v_date date; v_names boolean; v_full boolean;
begin
  if not private.desk_work() then perform private.fail('forbidden'); end if;
  perform private.require_location(p_location_id);
  v_names := private.allowed_at('contacts.view', p_location_id);
  v_full := private.allowed_at('contacts.phone_full', p_location_id);
  if p_counter_id is not null then perform private.require_at_counter(p_counter_id, p_location_id); end if;
  v_date := private.business_date(p_location_id);
  return jsonb_build_object(
    'business_date', v_date,
    'auto_print', coalesce(private.setting_value(v_entity, 'counters.auto_print', p_location_id, 'counter', p_counter_id), 'true'::jsonb),
    'booked', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'reference', b.reference, 'person_name', case when v_names then pr.name end,
        'phone', case when v_full then c.phone_e164 else private.mask_phone(c.phone_e164) end, 'provider_name', pv.name, 'provider_id', b.provider_id, 'shift_id', b.shift_id,
        'bracket_start', b.bracket_start, 'source_kind', b.source_kind, 'no_mobile', b.no_mobile,
        'provider_on_shift', private.shift_open_now(s)) order by b.bracket_start, b.reference)
      from public.bookings b join public.persons pr on pr.id = b.person_id left join public.contacts c on c.id = pr.contact_id
      join public.providers pv on pv.id = b.provider_id join public.shifts s on s.id = b.shift_id
      where b.entity_id = v_entity and b.location_id = p_location_id and b.business_date = v_date and b.status = 'booked'), '[]'::jsonb),
    'visits', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'token_series', v.token_series, 'token_number', v.token_number,
        'token', case v.token_series when 'main' then coalesce(pv.display_prefix || '-', '') || v.token_number else v.token_series || '-' || v.token_number end,
        'person_name', case when v_names then pr.name end, 'provider_name', pv.name, 'kind', v.kind, 'status', v.status, 'outcome', v.outcome,
        'checked_in_at', v.checked_in_at, 'checked_out_at', v.checked_out_at, 'state', q.state, 'last_called_at', q.last_called_at,
        'ahead', case when q.state in ('waiting', 'moved_back') then private.waiting_ahead(q.queue_id, q.sort_key, q.shift_id) end,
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
        'waiting', private.waiting_ahead(s.queue_id, null, s.id), 'median_minutes', tt.minutes, 'typical_source', tt.source,
        'prebook_cap', s.prebook_cap, 'prebook_block', s.prebook_block, 'booked', private.shift_booked_count(s.id),
        'walkin_cap', s.walkin_cap, 'walkin_block', s.walkin_block,
        'walkins', (select count(*) from public.visits v join public.queue_entries q on q.visit_id = v.id where q.shift_id = s.id and v.kind = 'walk_in' and v.status <> 'undone'),
        'online_cap', s.online_cap, 'online', private.shift_booked_count(s.id, 'link')) order by s.starts_at, pv.name)
      from public.shifts s join public.providers pv on pv.id = s.provider_id join public.counters c on c.id = s.counter_id
      cross join lateral private.typical_time(s.provider_id, s.location_id) tt
      where s.entity_id = v_entity and s.location_id = p_location_id and s.business_date = v_date and s.status = 'active'), '[]'::jsonb),
    'halls', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name, 'seats', h.seats,
        'occupied', private.hall_occupied(h.id)))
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

create or replace function public.live_view(p_location_id uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('live.view'); v_today date; v_day_start timestamptz;
begin
  perform private.require_location(p_location_id);
  v_today := private.business_date(p_location_id);
  v_day_start := (v_today::timestamp + make_interval(hours => (select day_start_hour from public.locations where id = p_location_id)))
    at time zone private.location_tz(p_location_id);
  return (
    with open_q as (
      select q.*, private.effective_state(q.state, q.last_called_at) st from public.queue_entries q
      where q.location_id = p_location_id and q.closed_at is null
    ),
    tv as (
      select d.id, d.last_heartbeat_at, d.last_heartbeat_at > now() - interval '90 seconds' as online from public.displays d
      where d.location_id = p_location_id and d.deleted_at is null and d.paired_at is not null
    )
    select jsonb_build_object(
      'now', now(), 'date', v_today, 'time_zone', private.location_tz(p_location_id),
      'checkins', (select count(*) from public.visits v where v.location_id = p_location_id and v.business_date = v_today and v.status <> 'undone'),
      'waiting', (select count(*) from open_q where st in ('waiting', 'moved_back')),
      'in_service', (select count(*) from open_q where st in ('called', 'in_service')),
      'pipeline_open', (select count(*) from public.pipeline_orders o where o.location_id = p_location_id and o.status = 'open'),
      'pipeline_ready', (select count(*) from public.pipeline_orders o where o.location_id = p_location_id and o.status = 'open' and o.ready_at is not null),
      'tvs_online', (select count(*) from tv where online), 'tvs', (select count(*) from tv),
      'last_heartbeat', (select max(last_heartbeat_at) from tv),
      'prompts', (select count(*) from public.events e where e.location_id = p_location_id and e.kind = 'prompt.shown' and e.occurred_at >= v_day_start),
      'halls', coalesce((select jsonb_agg(jsonb_build_object('hall_id', h.id, 'hall', h.name, 'seats', h.seats, 'occupied', private.hall_occupied(h.id))
          order by h.name) from public.halls h where h.location_id = p_location_id and h.deleted_at is null), '[]'::jsonb),
      'providers', coalesce((select jsonb_agg(x.j order by x.name, x.starts_at) from (
          select pv.name, s.starts_at, jsonb_build_object('provider_id', pv.id, 'provider', pv.name, 'shift_id', s.id, 'counter', private.counter_name(s.counter_id),
            'starts_at', s.starts_at, 'ends_at', s.ends_at, 'waiting', w.n, 'median_min', round(tt.minutes, 1)::float, 'typical_source', tt.source,
            'projected_wait_min', round(w.n * tt.minutes),
            -- With nobody waiting there is nothing left to finish.
            'projected_finish', case when w.n > 0 then greatest(now(), s.starts_at) + make_interval(secs => (w.n * tt.minutes * 60)::int) end,
            'over_minutes', case when w.n > 0 then greatest(0, round(extract(epoch from greatest(now(), s.starts_at)
                + make_interval(secs => (w.n * tt.minutes * 60)::int) - s.ends_at) / 60)) else 0 end,
            'tv', (select case when count(*) = 0 then null when bool_or(t.online) then 'online' else 'offline' end
                   from public.display_counters dc join tv t on t.id = dc.display_id where dc.counter_id = s.counter_id)) j
          from public.shifts s join public.providers pv on pv.id = s.provider_id
          cross join lateral (select private.waiting_ahead(s.queue_id, null, s.id) n) w
          cross join lateral private.typical_time(pv.id, p_location_id) tt
          where s.location_id = p_location_id and s.business_date = v_today and s.status = 'active') x), '[]'::jsonb),
      'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'at', e.occurred_at, 'kind', e.kind,
          'token', case when v.id is null then null when v.token_series = 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
          'counter', private.counter_name(e.counter_id), 'by', private.user_name(e.actor_user_id),
          'provider', private.provider_name(coalesce((e.data ->> 'provider_id')::uuid, null)), 'undone', e.reverses_event_id is not null)
          order by e.occurred_at desc, e.seq desc)
        from (select * from public.events e where e.location_id = p_location_id and e.occurred_at >= v_day_start and e.occurred_at <= now()
              order by e.occurred_at desc, e.seq desc limit 50) e
        left join public.visits v on v.id = e.visit_id), '[]'::jsonb)
  ));
end;
$$;

create or replace function public.today_summary(p_location_id uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('reports.view'); v_today date; v_tz text; v_day_start timestamptz; v_capture_4w numeric;
begin
  perform private.require_location(p_location_id);
  v_today := private.business_date(p_location_id);
  v_tz := private.location_tz(p_location_id);
  v_day_start := (v_today::timestamp + make_interval(hours => (select day_start_hour from public.locations where id = p_location_id))) at time zone v_tz;
  select round(100.0 * count(*) filter (where fact = 'onward_any') / nullif(count(*) filter (where fact = 'served_visit'), 0), 1) into v_capture_4w
  from private.report_facts_range(v_entity, array[p_location_id], v_today - 28, v_today - 1, array['served_visit', 'onward_any']);
  return (
    with f as (select * from private.facts_for_day(p_location_id, v_today)),
    shifts as (
      select s.*, pv.name as provider, pv.target_minutes,
        private.waiting_ahead(s.queue_id, null, s.id) as waiting,
        tt.minutes as typical, tt.source as typical_source, tt.median_30
      from public.shifts s join public.providers pv on pv.id = s.provider_id
      cross join lateral private.typical_time(pv.id, p_location_id) tt
      where s.location_id = p_location_id and s.business_date = v_today and s.status = 'active'
    ),
    hh as (select generate_series(0, 47) as i)
    select jsonb_build_object(
      'date', v_today, 'now', now(), 'time_zone', v_tz,
      'visits', (select count(*) from f where fact = 'visit'),
      'visits_last_week', (select count(*) from public.visits v where v.location_id = p_location_id and v.business_date = v_today - 7
                             and v.status <> 'undone' and v.checked_in_at < now() - interval '7 days'),
      'served', (select count(*) from f where fact = 'served_visit'),
      'waiting', (select coalesce(sum(waiting), 0) from shifts),
      'most_waiting', (select jsonb_build_object('provider', provider, 'n', waiting) from shifts where waiting > 0 order by waiting desc limit 1),
      'median_wait_min', (select private.r_min(percentile_cont(0.5) within group (order by seconds)) from f where fact = 'wait'),
      'mean_wait_min', (select private.r_min(avg(seconds)) from f where fact = 'wait'),
      'p90_wait_min', (select private.r_min(percentile_cont(0.9) within group (order by seconds)) from f where fact = 'wait'),
      'capture_pct', (select round(100.0 * count(*) filter (where fact = 'onward_any') / nullif(count(*) filter (where fact = 'served_visit'), 0), 1) from f),
      'capture_pct_4w', v_capture_4w,
      'walked_out', (select count(*) from f where fact = 'lost' and tag = 'walked_out'),
      'walked_out_longest_min', (select private.r_min(max(seconds)) from f where fact = 'lost' and tag = 'walked_out'),
      'providers', coalesce((select jsonb_agg(jsonb_build_object('provider_id', s.provider_id, 'provider', s.provider, 'counter', private.counter_name(s.counter_id),
          'served', (select count(*) from f where fact = 'served_visit' and f.provider_id = s.provider_id),
          'waiting', s.waiting,
          'serving', exists (select 1 from public.queue_entries q where q.queue_id = s.queue_id and q.shift_id = s.id and q.closed_at is null and q.state = 'called'),
          'median_min', (select private.r_min(percentile_cont(0.5) within group (order by seconds)) from f where fact = 'service' and flag and f.provider_id = s.provider_id),
          'mean_min', (select private.r_min(avg(seconds)) from f where fact = 'service' and flag and f.provider_id = s.provider_id),
          'median_30d_min', round(s.median_30, 1), 'typical_min', round(s.typical, 1)::float, 'typical_source', s.typical_source, 'target_min', s.target_minutes, 'ends_at', s.ends_at,
          'projected_finish', case when s.waiting > 0 then greatest(now(), s.starts_at) + make_interval(secs => (s.waiting * s.typical * 60)::int) end,
          'over_minutes', case when s.waiting > 0 then greatest(0, round(extract(epoch from greatest(now(), s.starts_at)
              + make_interval(secs => (s.waiting * s.typical * 60)::int) - s.ends_at) / 60)) else 0 end)
          order by s.provider, s.starts_at) from shifts s), '[]'::jsonb),
      'half_hours', coalesce((select jsonb_agg(jsonb_build_object('start', v_day_start + make_interval(mins => hh.i * 30),
          'actual', (select count(*) from public.visits v where v.location_id = p_location_id and v.business_date = v_today and v.status <> 'undone'
                       and v.checked_in_at >= v_day_start + make_interval(mins => hh.i * 30) and v.checked_in_at < v_day_start + make_interval(mins => hh.i * 30 + 30)),
          'forecast', (select round(sum(bf.predicted_percent * bf.capacity / 100.0)) from public.bracket_forecasts bf
                       where bf.location_id = p_location_id and bf.business_date = v_today and bf.bracket_start = v_day_start + make_interval(mins => hh.i * 30)))
          order by hh.i) from hh
        where exists (select 1 from shifts s where s.starts_at < v_day_start + make_interval(mins => hh.i * 30 + 30) and s.ends_at > v_day_start + make_interval(mins => hh.i * 30))),
        '[]'::jsonb),
      'halls', coalesce((select jsonb_agg(jsonb_build_object('hall_id', h.id, 'hall', h.name, 'seats', h.seats, 'now', private.hall_occupied(h.id),
          'peak', private.hall_peak(h.id, v_today)) order by h.name)
        from public.halls h where h.location_id = p_location_id and h.deleted_at is null), '[]'::jsonb),
      'flags', coalesce((select jsonb_agg(jsonb_build_object('user_id', x.user_id, 'user', private.user_name(x.user_id), 'counter', private.counter_name(x.counter_id),
          'n', x.n, 'kinds', x.kinds) order by x.n desc)
        from (select user_id, max(counter_id::text)::uuid counter_id, sum(c)::int n, jsonb_object_agg(tag, c) kinds from (
                select user_id, counter_id, tag, count(*) c from f where fact = 'discipline' group by 1, 2, 3) y
              group by user_id order by sum(c) desc limit 3) x), '[]'::jsonb),
      'prompts', coalesce((select jsonb_agg(jsonb_build_object('at', e.occurred_at, 'prompt', e.data ->> 'prompt') order by e.occurred_at desc)
        from public.events e where e.location_id = p_location_id and e.kind = 'prompt.shown' and e.occurred_at >= v_day_start), '[]'::jsonb),
      'onward', coalesce((select jsonb_agg(jsonb_build_object('provider_id', x.provider_id, 'provider', private.provider_name(x.provider_id), 'served', x.served,
          'any', x.any_n, 'any_pct', round(100.0 * x.any_n / nullif(x.served, 0), 1),
          'targets', coalesce((select jsonb_object_agg(o.ref_id, jsonb_build_object('n', o.n, 'pct', round(100.0 * o.n / nullif(x.served, 0), 1)))
            from (select ref_id, count(*) n from f where fact = 'onward' and f.provider_id = x.provider_id group by 1) o), '{}'::jsonb))
          order by private.provider_name(x.provider_id))
        from (select provider_id, count(*) filter (where fact = 'served_visit') served, count(*) filter (where fact = 'onward_any') any_n
              from f where fact in ('served_visit', 'onward_any') and provider_id is not null group by 1) x), '[]'::jsonb),
      'targets', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'kind', t.kind) order by t.kind desc, t.name) from (
          select c.id, c.name, 'touchpoint' kind from public.counters c where c.location_id = p_location_id and c.type = 'touchpoint' and c.deleted_at is null
          union all select p.id, p.name, 'pipeline' from public.pipelines p where p.location_id = p_location_id and p.deleted_at is null) t), '[]'::jsonb))
  );
end;
$$;

create or replace function public.front_desk_lists(p_location_id uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('visits.view'); v_date date; v_names boolean;
begin
  if not private.desk_work() then perform private.fail('forbidden'); end if;
  perform private.require_location(p_location_id);
  v_names := private.allowed_at('contacts.view', p_location_id);
  v_date := private.business_date(p_location_id);
  return (with cs as materialized (select * from private.counted_services(p_location_id, v_date))
  select jsonb_build_object(
    -- "Last seen at {counter}" (03 §15): open visits whose latest tap or order is at each counter.
    'last_seen', coalesce((select jsonb_agg(jsonb_build_object('counter_id', c.id, 'counter_name', c.name, 'type', c.type,
        'visits', coalesce((select jsonb_agg(jsonb_build_object('visit_id', v.id,
            'token', case v.token_series when 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
            'person_name', case when v_names then pr.name end, 'at', ls.seen_at) order by ls.seen_at desc)
          from public.visits v
          join lateral (select e.counter_id, e.occurred_at as seen_at from public.events e
                        where e.visit_id = v.id and (e.kind = 'touch.tapped' or e.kind like 'order.%')
                          and not exists (select 1 from public.events r where r.reverses_event_id = e.id)
                        order by e.seq desc limit 1) ls on ls.counter_id = c.id
          left join public.persons pr on pr.id = v.person_id
          where v.location_id = p_location_id and v.business_date = v_date and v.status = 'open'), '[]'::jsonb)) order by c.type, c.name)
      from public.counters c where c.location_id = p_location_id and c.type in ('touchpoint', 'pipeline') and c.deleted_at is null), '[]'::jsonb),
    'missed', coalesce((select jsonb_agg(jsonb_build_object('visit_id', v.id, 'queue_entry_id', q.id,
        'token', case v.token_series when 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
        'person_name', case when v_names then pr.name end, 'provider_name', pv.name, 'cycles', q.moveback_cycles))
      from public.queue_entries q join public.visits v on v.id = q.visit_id left join public.persons pr on pr.id = v.person_id
      left join public.providers pv on pv.id = q.provider_id
      where q.location_id = p_location_id and q.closed_at is null and q.state = 'missed'), '[]'::jsonb),
    'all_bookings', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'reference', b.reference, 'person_name', case when v_names then pr.name end,
        'provider_name', pv.name, 'bracket_start', b.bracket_start, 'status', b.status, 'outcome', b.outcome) order by b.bracket_start)
      from public.bookings b left join public.persons pr on pr.id = b.person_id
      left join public.shifts s on s.id = b.shift_id left join public.providers pv on pv.id = s.provider_id
      where b.location_id = p_location_id and b.business_date = v_date), '[]'::jsonb),
    'tags', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'colour', t.colour) order by t.name)
      from public.tags t where t.entity_id = v_entity and t.deleted_at is null), '[]'::jsonb),
    'live', jsonb_build_object(
      'mean_minutes', (select avg(cs.seconds / 60) from cs),
      'median_minutes', (select percentile_cont(0.5) within group (order by cs.seconds / 60) from cs),
      'providers', coalesce((select jsonb_agg(jsonb_build_object('provider_name', pv.name, 'median_minutes', m.med) order by pv.name)
        from (select cs.provider_id pid, percentile_cont(0.5) within group (order by cs.seconds / 60) med from cs group by 1) m
        join public.providers pv on pv.id = m.pid), '[]'::jsonb))));
end;
$$;
