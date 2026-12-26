-- D-0348: a visitor who was checked in without internet, and whose check-in came after the day was over, is a visit of that
-- day but not a lost one. The same when it came after the shift and nobody called the visitor before the night closed the visit.
-- In plain words: with the line down, calls and services were not written down either, so "walked out" would be a guess.
-- A no-show that such a check-in puts right is nobody's correction in report 2.
-- The text is that of 20270101000100 with these conditions added. The number of the counting rule stays: check-ins after the day
-- were refused until now, and days with one that came after its shift are put in line below.

create or replace function private.flow_facts(p_location uuid, p_date date)
returns table (fact text, provider_id uuid, counter_id uuid, user_id uuid, ref_id uuid, tag text, flag boolean, hour smallint, seconds numeric, extra jsonb)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_entity uuid;
  v_tz text := private.location_tz(p_location);
  v_day_start timestamptz := private.day_start_at(p_location, p_date);
  v_day_end timestamptz := private.day_start_at(p_location, p_date + 1);
  v_from timestamptz;
  v_to timestamptz;
begin
  select l.entity_id into v_entity from public.locations l where l.id = p_location;
  if v_entity is null then return; end if;
  -- Events of the day's visits can come a little after the day ends (day-end sweep).
  v_from := v_day_start - interval '2 hours';
  v_to := v_day_end + interval '6 hours';

  return query
  with vis as (
    select v.*, b.source_kind from public.visits v left join public.bookings b on b.id = v.booking_id
    where v.location_id = p_location and v.business_date = p_date and v.status <> 'undone'
  ),
  ev as (
    select e.* from public.events e
    where e.entity_id = v_entity and e.location_id = p_location and e.occurred_at >= v_from and e.occurred_at < v_to
    union all
    -- A visit of this day that was closed or corrected outside those hours.
    select e.* from public.visits v join public.events e on e.visit_id = v.id
    where v.location_id = p_location and v.business_date = p_date and (e.occurred_at < v_from or e.occurred_at >= v_to)
  ),
  live as materialized (select * from ev e where e.reverses_event_id is null and not exists (select 1 from public.events r where r.reverses_event_id = e.id)),
  entries as (
    select q.* from public.queue_entries q join vis v on v.id = q.visit_id where q.state <> 'undone'
  ),
  served as (
    select e.visit_id, e.queue_entry_id, e.counter_id, e.actor_user_id,
      -- When the service ended: a close at night writes the line hours later.
      least(e.occurred_at, c.called_at + make_interval(secs => (e.data ->> 'service_seconds')::float)) as occurred_at, c.called_at as before_called,
      (e.data ->> 'provider_id')::uuid as prov, (e.data ->> 'service_seconds')::numeric as secs, coalesce((e.data ->> 'low_confidence')::boolean, false) as low
    from live e left join public.visits v on v.id = e.visit_id
    cross join lateral (select (e.data -> 'before' ->> 'last_called_at')::timestamptz as called_at) c
    -- The day of the visit, also when the press came after the business day.
    where e.kind = 'queue.served' and coalesce(v.business_date, (e.data ->> 'business_date')::date) = p_date
    union all
    -- Closed while at a counter, more than 3 minutes after the call: served, though older versions wrote "left" (D-0300).
    select e.visit_id, e.queue_entry_id, (e.data -> 'before' ->> 'called_by_counter_id')::uuid, e.actor_user_id, x.ended, x.called_at,
      private.serving_provider(q), greatest(0, extract(epoch from x.ended - x.called_at)), true
    from live e join public.queue_entries q on q.id = e.queue_entry_id join vis v on v.id = e.visit_id
    cross join lateral (select coalesce((e.data -> 'before' ->> 'last_called_at')::timestamptz, q.entered_at) as called_at) c
    cross join lateral (select c.called_at, greatest(coalesce(v.checked_out_at, e.occurred_at), c.called_at) as ended) x
    where e.kind = 'queue.left' and q.state = 'left'
      and (e.data -> 'before' ->> 'state' = 'in_service' or (e.data -> 'before' ->> 'state' = 'called' and c.called_at <= e.occurred_at - interval '3 minutes'))
  ),
  medians as materialized (
    select x.prov, private.usual_seconds(x.prov, v_day_start) as med from (select distinct s.prov from served s where s.prov is not null) x
  ),
  first_call as (
    select e.queue_entry_id, min(e.occurred_at) as at, (array_agg(e.counter_id order by e.occurred_at, e.seq))[1] as counter_id,
           (array_agg(e.actor_user_id order by e.occurred_at, e.seq))[1] as actor
    from live e where e.kind in ('queue.called', 'queue.recalled') and e.queue_entry_id is not null
    group by e.queue_entry_id
  ),
  -- The call that led to the service: the last one, not counting recalls.
  last_call as (
    select e.queue_entry_id, max(e.occurred_at) as at from live e where e.kind = 'queue.called' and e.queue_entry_id is not null group by e.queue_entry_id
  ),
  -- Onward visits: taps and orders, credited to the last provider who had called the visitor by then, once served (D-0302).
  -- A stop before the service and again after it is one stop, credited to the provider.
  onward as (
    select distinct on (x.visit_id, x.target) x.* from (
      select o.*, (select s2.prov from served s2 left join last_call lc on lc.queue_entry_id = s2.queue_entry_id
          cross join lateral (select coalesce(lc.at, s2.before_called, s2.occurred_at) as called_at) c
          where s2.visit_id = o.visit_id and c.called_at <= o.at order by c.called_at desc limit 1) as credited
      from (
        select e.visit_id, e.counter_id as target, 'touchpoint' as kind, e.counter_id, e.occurred_at as at
          from live e where e.kind = 'touch.tapped' and e.visit_id in (select vis.id from vis)
        union all
        select po.visit_id, po.pipeline_id, 'pipeline', po.entry_counter_id, po.opened_at
          from public.pipeline_orders po where po.visit_id in (select vis.id from vis) and po.status <> 'undone'
      ) o
    ) x
    order by x.visit_id, x.target, x.credited is null, x.at
  ),
  arrived as (select v.id, extract(hour from v.checked_in_at at time zone v_tz)::smallint as hr from vis v),
  complete as (
    -- Complete means somebody served the visitor, or their job moved past its first step (02 §7.2).
    select v.id from vis v where v.status = 'closed' and (exists (select 1 from served s where s.visit_id = v.id)
      or (v.kind = 'otc' and exists (select 1 from public.pipeline_orders o where o.visit_id = v.id and o.status <> 'undone' and o.stage_position > 1)))
  )
  -- visit
  select 'visit'::text, v.first_provider_id, v.source_counter_id, v.created_by, null::uuid,
    case when v.kind = 'booking' and v.source_kind = 'link' then 'link' else v.kind end, c.id is not null,
    extract(hour from v.checked_in_at at time zone v_tz)::smallint,
    case when c.id is not null then extract(epoch from v.checked_out_at - v.checked_in_at) end,
    jsonb_build_object('series', v.token_series, 'checkout_kind', v.checkout_kind, 'headcount', v.headcount)
  from vis v left join complete c on c.id = v.id
  union all
  -- service
  select 'service', s.prov, s.counter_id, s.actor_user_id, null,
    case when s.low then 'low' when s.secs < 30 then 'short' when m.med is not null and s.secs > 4 * m.med then 'long' else 'ok' end,
    private.service_counts(s.secs, s.low, m.med), extract(hour from s.occurred_at at time zone v_tz)::smallint, s.secs, '{}'::jsonb
  from served s left join medians m on m.prov = s.prov
  union all
  -- served_visit: each provider who served a visit, once per visit; the flag marks one of them, so that a branch counts the visit once
  select 'served_visit', x.prov, null, null, null, null, row_number() over (partition by x.visit_id order by x.first_at, x.prov) = 1,
    a.hr, null, '{}'::jsonb
  from (select s.visit_id, s.prov, min(s.occurred_at) as first_at from served s group by 1, 2) x left join arrived a on a.id = x.visit_id
  union all
  -- wait: arrival in a queue (check-in, return or transfer-in) to its first call; without the missed, and without visits that ended unserved
  select 'wait', q.provider_id, fc.counter_id, fc.actor, null, coalesce(q.label, 'new'), true,
    extract(hour from q.entered_at at time zone v_tz)::smallint, greatest(0, extract(epoch from fc.at - q.entered_at)), '{}'::jsonb
  from entries q join first_call fc on fc.queue_entry_id = q.id join vis v on v.id = q.visit_id
  where q.label is distinct from 'direct' and q.state <> 'missed' and (v.status = 'open' or exists (select 1 from complete c where c.id = v.id))
  union all
  -- onward: once per touchpoint or pipeline per visit; provider null = before any service
  select 'onward', o.credited, o.counter_id, null, o.target, o.kind, o.credited is not null, a.hr, null, '{}'::jsonb
  from onward o left join arrived a on a.id = o.visit_id
  union all
  -- onward_any: each provider with a stop to their credit, once per visit; the flag as in served_visit
  select 'onward_any', o.credited, null, null, null, null, row_number() over (partition by o.visit_id order by min(o.at), o.credited) = 1,
    min(a.hr)::smallint, null, jsonb_build_object('targets', jsonb_agg(distinct o.target))
  from onward o left join arrived a on a.id = o.visit_id where o.credited is not null group by o.visit_id, o.credited
  union all
  -- lost: missed or walked out, once per visit that nobody served, where they stood last. The nightly close finds who left without a
  -- word: nobody knows when they went, so their wait stays empty (03 §11).
  -- Somebody checked in without internet whose line came after the day, or after the shift and was never called, is no loss: nobody
  -- could write down how it went.
  select 'lost', x.provider_id, null, null, null, case when x.state = 'missed' then 'missed' else 'walked_out' end, null,
    extract(hour from x.entered_at at time zone v_tz)::smallint,
    case when x.state = 'left' and x.checkout_kind is distinct from 'day_end' then extract(epoch from x.closed_at - x.entered_at) end, '{}'::jsonb
  from (select distinct on (q.visit_id) q.*, v.checkout_kind from entries q join vis v on v.id = q.visit_id
        where q.state in ('missed', 'left') and not exists (select 1 from served s where s.visit_id = q.visit_id)
          and not exists (select 1 from public.offline_replays o where o.visit_id = q.visit_id and ('day_over' = any (o.reasons)
            or ('shift_over' = any (o.reasons) and q.last_called_at is null and v.checkout_kind = 'day_end')))
        order by q.visit_id, q.entered_at desc, q.id) x
  union all
  -- lost: no-shows and declined, by the booked provider and the hour their shift began
  select 'lost', b.provider_id, null, null, null, case b.outcome when 'no_show' then 'no_show' else 'declined' end, null,
    extract(hour from s.starts_at at time zone v_tz)::smallint, null, '{}'::jsonb
  from public.bookings b join public.shifts s on s.id = b.shift_id
  where b.location_id = p_location and b.business_date = p_date and b.outcome in ('no_show', 'showed_declined')
  union all
  -- booking: by the booked day; lead time to the start of the shift, source, show-up, and when the visitor came against the shift
  select 'booking', b.provider_id, b.source_counter_id, b.source_user_id, b.booking_link_id, b.source_kind, v.id is not null,
    extract(hour from s.starts_at at time zone v_tz)::smallint, greatest(0, extract(epoch from s.starts_at - b.created_at)),
    case when v.id is null then '{}'::jsonb else jsonb_build_object('from_start', extract(epoch from v.checked_in_at - s.starts_at),
      'came', case when v.checked_in_at < s.starts_at then 'before' when v.checked_in_at < s.ends_at then 'during' else 'after' end) end
  from public.bookings b join public.shifts s on s.id = b.shift_id
  left join public.visits v on v.booking_id = b.id and v.status <> 'undone'
  where b.location_id = p_location and b.business_date = p_date and coalesce(b.outcome, '') <> 'moved'
  union all
  -- discipline (report 2), on the day the action happened
  select 'discipline', null, e.counter_id, e.actor_user_id, null,
    case e.kind when 'no_mobile.used' then 'no_mobile' when 'cap.override' then 'cap_override' when 'call.out_of_order' then 'out_of_order'
      when 'guard.override' then 'guard_override' else 'buffer_refused' end,
    null, extract(hour from e.occurred_at at time zone v_tz)::smallint, null, '{}'::jsonb
  from live e
  where e.occurred_at >= v_day_start and e.occurred_at < v_day_end and e.actor_user_id is not null
    and e.kind in ('booking.refused', 'no_mobile.used', 'cap.override', 'call.out_of_order', 'guard.override')
  union all
  -- One press of Undo or Correct reverses everything that one action wrote, and is one.
  select 'discipline', null, (array_agg(e.counter_id order by e.seq))[1], e.actor_user_id, null,
    case e.kind when 'event.undone' then 'undo' else 'correction' end, null, extract(hour from e.occurred_at at time zone v_tz)::smallint, null, '{}'::jsonb
  from public.events e
  where e.entity_id = v_entity and e.location_id = p_location and e.occurred_at >= v_day_start and e.occurred_at < v_day_end
    and e.actor_user_id is not null and e.kind in ('event.undone', 'event.corrected')
    -- A no-show who came while the internet was away puts itself right.
    and not (e.kind = 'event.corrected' and coalesce((e.data ->> 'offline')::boolean, false))
  group by e.actor_user_id, e.kind, e.occurred_at
  union all
  -- pipeline orders
  select 'order', null, po.entry_counter_id, null, po.pipeline_id, po.status, po.ready_at is not null,
    extract(hour from po.opened_at at time zone v_tz)::smallint, extract(epoch from po.ready_at - po.opened_at),
    jsonb_build_object('to_start', extract(epoch from po.started_at - po.opened_at), 'start_to_ready', extract(epoch from po.ready_at - po.started_at),
      'ready_to_collected', extract(epoch from po.collected_at - po.ready_at))
  from public.pipeline_orders po join vis v on v.id = po.visit_id where po.status <> 'undone'
  union all
  -- transfers: from provider, to provider, guard overridden
  select 'transfer', qf.provider_id, null, e.actor_user_id, sh.provider_id, null,
    exists (select 1 from live g where g.kind = 'guard.override' and g.data ->> 'group' = e.data ->> 'group'),
    extract(hour from e.occurred_at at time zone v_tz)::smallint, null, '{}'::jsonb
  from live e join entries qf on qf.id = e.queue_entry_id
  left join public.shifts sh on sh.id = (e.data ->> 'to_shift_id')::uuid
  where e.kind = 'queue.transferred_out'
  union all
  -- prompts: offered, and taken
  select 'prompt', null, p.counter_id, p.user_id, null, p.prompt, p.taken, extract(hour from p.at at time zone v_tz)::smallint, null, '{}'::jsonb
  from private.prompts_between(p_location, v_day_start, v_day_end) p
  union all
  -- screens: offline seconds inside the day, recorded gaps plus a gap still open; a screen counts on the days on which it was paired
  select 'display_offline', null, null, null, d.id, null, null, null,
    coalesce((select sum(extract(epoch from least(o.ended_at, v_day_end) - greatest(o.started_at, v_day_start)))
              from public.display_outages o where o.display_id = d.id and o.ended_at > v_day_start and o.started_at < v_day_end), 0)
    + case when d.paired_at is not null and coalesce(d.last_heartbeat_at, d.paired_at) < t.until - interval '90 seconds' and t.until > v_day_start
           then greatest(0, extract(epoch from t.until - greatest(coalesce(d.last_heartbeat_at, d.paired_at), v_day_start))) else 0 end,
    '{}'::jsonb
  from public.displays d
  -- What the log says of its pairing until the end of the day: paired on the day itself, or paired before and not unpaired since.
  cross join lateral (select coalesce(bool_or(a.action = 'displays.paired' and a.created_at >= v_day_start), false)
      or coalesce((array_agg(a.action order by a.created_at desc) filter (where a.created_at < v_day_start))[1] = 'displays.paired', false)
      -- A screen without such a line, from before the log had them.
      or (d.paired_at < v_day_end and not coalesce(bool_or(a.action = 'displays.paired'), false)) as paired
    from public.audit_logs a where a.entity_id = v_entity and a.resource_type = 'display' and a.resource_id = d.id::text
      and a.action in ('displays.paired', 'displays.unpaired') and a.created_at < v_day_end) s
  cross join lateral (select least(now(), v_day_end, coalesce(d.deleted_at, 'infinity')) as until) t
  where d.location_id = p_location and ((s.paired and coalesce(d.deleted_at, 'infinity') > v_day_start)
    or exists (select 1 from public.display_outages o where o.display_id = d.id and o.ended_at > v_day_start and o.started_at < v_day_end))
  union all
  -- expected against actual check-ins, once an hour is over
  select 'arrivals', a.provider_id, null, null, null, null, null, extract(hour from a.hour_start at time zone v_tz)::smallint, null,
    jsonb_build_object('expected', a.expected, 'actual', a.actual)
  from private.arrivals_of(p_location, p_date) a where a.hour_start + interval '1 hour' <= now();
end;
$$;

insert into private.report_queue (location_id, business_date)
select distinct v.location_id, v.business_date from public.offline_replays o join public.visits v on v.id = o.visit_id
join private.report_days d on d.location_id = v.location_id and d.business_date = v.business_date where 'shift_over' = any (o.reasons);
