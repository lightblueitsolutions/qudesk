-- Milestone 5, true reports: one rule for every figure (D-0320 to D-0323). In plain words:
-- 1. Weekday means the business day; hour means the clock hour. Every fact carries both where it has them.
-- 2. One press counts once, one visit counts once for its branch, one suggestion counts once.
-- 3. Days before the Finish rule (D-0300) are read by that rule too, from what their events recorded.
-- 4. A screen that was removed, unpaired or paired again keeps its past days.
-- 5. Averages leave out who was never served; a visit is lost once, and only when nobody served it (04 §5.1).
-- The stored days are written anew beside the old rows, which stay as they are: `rule` tells them apart.

alter table public.report_facts add column rule smallint not null default 1;
alter table private.report_days add column rule smallint not null default 1;
alter table public.report_facts drop constraint report_facts_fact_check;
alter table public.report_facts add constraint report_facts_fact_check check (fact = any (array['visit', 'service', 'wait', 'served_visit', 'onward',
  'onward_any', 'lost', 'booking', 'discipline', 'order', 'transfer', 'prompt', 'display_offline', 'forecast', 'arrivals'])) not valid;
alter table public.report_facts validate constraint report_facts_fact_check;

/* The rule the stored days are written by. A new rule gets a new number, and every day is counted again. */
create function private.facts_rule() returns smallint language sql immutable set search_path = '' as $$ select 2::smallint $$;

-- ---- expected arrivals, hour by hour (03 §3.5)

create table public.arrival_forecasts (
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  shift_id uuid not null references public.shifts (id) on delete cascade,
  provider_id uuid not null references public.providers (id),
  business_date date not null,
  hour_start timestamptz not null,
  booked numeric(8, 2) not null check (booked >= 0),
  walk_ins numeric(8, 2) not null check (walk_ins >= 0),
  begun boolean not null default false, -- the shift ran when this hour began, and has been changed since: the hour stays as it is
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (shift_id, hour_start)
);
create index arrival_forecasts_entity_idx on public.arrival_forecasts (entity_id, location_id, business_date);
create index arrival_forecasts_location_id_fk_idx on public.arrival_forecasts (location_id, business_date);
create index arrival_forecasts_provider_id_fk_idx on public.arrival_forecasts (provider_id);
alter table public.arrival_forecasts enable row level security;
create policy arrival_forecasts_no_direct_read on public.arrival_forecasts for select to authenticated using (false);
revoke all on public.arrival_forecasts from anon, authenticated;
grant select on public.arrival_forecasts to authenticated;
create trigger arrival_forecasts_updated_at before update on public.arrival_forecasts for each row execute function private.set_updated_at();

/*
 * Who is expected at a shift in each clock hour. Booked: the bookings of the shift × the share of the provider's booked
 * visitors who came on this weekday (last 8 weeks, from 10 bookings on; everybody until then), spread by how long before or
 * after the start they usually come (from 10 arrivals on; evenly over the shift until then). Walk-ins: the average of the
 * provider's last 4 shift days on this weekday, in the same hours; until there are 4, the walk-in limit spread evenly.
 */
create function private.expected_arrivals(p_shift uuid)
returns table (hour_start timestamptz, booked numeric, walk_ins numeric)
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.shifts; v_tz text; v_midnight timestamp; v_booked int; v_closed int; v_came int; v_days date[]; v_offsets numeric[];
begin
  select * into s from public.shifts where id = p_shift;
  if s.id is null then return; end if;
  v_tz := private.location_tz(s.location_id);
  v_midnight := s.business_date::timestamp;
  select count(*) into v_booked from public.bookings b where b.shift_id = s.id and coalesce(b.outcome, '') not in ('cancelled', 'moved');
  select count(*), count(v.id) into v_closed, v_came
  from public.bookings b left join public.visits v on v.booking_id = b.id and v.status <> 'undone'
  where b.location_id = s.location_id and b.provider_id = s.provider_id and b.business_date >= s.business_date - 56 and b.business_date < s.business_date
    and extract(isodow from b.business_date) = extract(isodow from s.business_date) and b.outcome not in ('cancelled', 'moved');
  select array_agg(extract(epoch from v.checked_in_at - bs.starts_at)) into v_offsets
  from public.bookings b join public.visits v on v.booking_id = b.id and v.status <> 'undone' join public.shifts bs on bs.id = b.shift_id
  where b.location_id = s.location_id and b.provider_id = s.provider_id and b.business_date >= s.business_date - 56 and b.business_date < s.business_date;
  v_days := array(select distinct x.business_date from public.shifts x
    where x.location_id = s.location_id and x.provider_id = s.provider_id and x.status = 'active'
      and x.business_date >= s.business_date - 56 and x.business_date < s.business_date
      and extract(isodow from x.business_date) = extract(isodow from s.business_date) order by 1 desc limit 4);

  return query
  with own as (
    -- The clock hours the shift touches, and which part of the shift lies in each.
    select g.h, extract(epoch from least(g.h + interval '1 hour', s.ends_at at time zone v_tz) - greatest(g.h, s.starts_at at time zone v_tz))::numeric as secs
    from generate_series(date_trunc('hour', s.starts_at at time zone v_tz), s.ends_at at time zone v_tz - interval '1 second', interval '1 hour') g(h)
  ),
  even as (select own.h, own.secs / sum(own.secs) over () as part from own),
  b as (
    select date_trunc('hour', (s.starts_at + make_interval(secs => o::float)) at time zone v_tz) as h, count(*)::numeric / cardinality(v_offsets) as part
    from unnest(v_offsets) o where cardinality(v_offsets) >= 10 group by 1
    union all
    select even.h, even.part from even where coalesce(cardinality(v_offsets), 0) < 10
  ),
  others as (
    select x.id, x.starts_at at time zone v_tz as f, x.ends_at at time zone v_tz as t from public.shifts x
    where x.location_id = s.location_id and x.provider_id = s.provider_id and x.business_date = s.business_date and (x.status = 'active' or x.id = s.id)
  ),
  past as (
    select v_midnight + (date_trunc('hour', v.checked_in_at at time zone v_tz) - v.business_date::timestamp) as h, count(*)::numeric / 4 as n
    from public.visits v
    where cardinality(v_days) = 4 and v.location_id = s.location_id and v.business_date = any (v_days) and v.first_provider_id = s.provider_id
      and v.booking_id is null and v.kind in ('walk_in', 'direct') and v.status <> 'undone'
    group by 1
  ),
  w as (
    -- Two shifts of one provider on one day share an hour by their minutes in it; an hour outside both goes to the nearest.
    select past.h, past.n * case
      when o.total > 0 then o.mine / o.total
      when s.id = (select y.id from others y order by greatest(y.f - past.h, past.h - y.t, interval '0'), y.f limit 1) then 1 else 0 end as n
    from past cross join lateral (
      select coalesce(sum(z.secs), 0) as total, coalesce(sum(z.secs) filter (where z.id = s.id), 0) as mine
      from (select y.id, greatest(0, extract(epoch from least(past.h + interval '1 hour', y.t) - greatest(past.h, y.f)))::numeric as secs from others y) z) o
    union all
    select even.h, coalesce(s.walkin_cap, 0) * even.part from even where cardinality(v_days) < 4
  ),
  hours as (select own.h from own union select b.h from b where v_booked > 0 union select w.h from w where w.n > 0)
  select hours.h at time zone v_tz,
    round(v_booked * case when v_closed >= 10 then v_came::numeric / v_closed else 1 end * coalesce((select sum(b.part) from b where b.h = hours.h), 0), 2),
    round(coalesce((select sum(w.n) from w where w.h = hours.h), 0), 2)
  from hours order by hours.h;
end;
$$;

/* Report 15: per provider and clock hour, whom we expected and who came. Only providers whose day was forecast; a cancelled shift expects nobody. */
create function private.arrivals_of(p_location uuid, p_date date)
returns table (provider_id uuid, hour_start timestamptz, expected numeric, actual int)
language sql stable security definer set search_path = '' as $$
  with z as (select private.location_tz(p_location) as tz),
  f as (select a.provider_id, a.hour_start, sum(a.booked + a.walk_ins) as expected from public.arrival_forecasts a
        join public.shifts s on s.id = a.shift_id and s.status = 'active'
        where a.location_id = p_location and a.business_date = p_date group by 1, 2),
  v as (select x.first_provider_id as provider_id, date_trunc('hour', x.checked_in_at at time zone z.tz) at time zone z.tz as hour_start, count(*)::int as actual
        from public.visits x cross join z
        where x.location_id = p_location and x.business_date = p_date and x.status <> 'undone' and x.first_provider_id in (select f.provider_id from f) group by 1, 2)
  select coalesce(f.provider_id, v.provider_id), coalesce(f.hour_start, v.hour_start), coalesce(f.expected, 0), coalesce(v.actual, 0)
  from f full join v on v.provider_id = f.provider_id and v.hour_start = f.hour_start
$$;

-- ---- prompts: each suggestion once

/*
 * One row for each suggestion a screen made. The hall desk writes one event when it shows it ("shown") and another when somebody
 * answers; "started" means it was taken, and the moves that follow repeat that word. A desk question is written with its answer.
 */
create function private.prompts_between(p_location uuid, p_from timestamptz, p_to timestamptz)
returns table (at timestamptz, prompt text, counter_id uuid, user_id uuid, taken boolean)
language sql stable security definer set search_path = '' as $$
  with e as materialized (
    select x.occurred_at, x.seq, x.counter_id, x.actor_user_id, x.visit_id, x.data ->> 'prompt' as prompt, x.data ->> 'hall_id' as hall, x.data ->> 'answer' as answer,
      coalesce(x.data ->> 'answer', '') in ('started', 'true', 'moved', 'accepted') or coalesce(x.data -> 'taken', 'false') = 'true'::jsonb
        or coalesce(x.data -> 'answer' -> 'taken', 'false') = 'true'::jsonb as yes
    from public.events x
    where x.entity_id = (select l.entity_id from public.locations l where l.id = p_location) and x.location_id = p_location
      and x.occurred_at >= p_from and x.occurred_at < p_to and x.kind = 'prompt.answered'
      and not exists (select 1 from public.events r where r.reverses_event_id = x.id)
  )
  select e.occurred_at, e.prompt, e.counter_id, e.actor_user_id, case when e.answer = 'shown' then exists (
      select 1 from e y where y.answer = 'started' and y.visit_id is null and y.prompt = e.prompt and y.hall is not distinct from e.hall and y.seq > e.seq
        and not exists (select 1 from e z where z.answer = 'shown' and z.prompt = e.prompt and z.hall is not distinct from e.hall and z.seq > e.seq and z.seq < y.seq))
    else e.yes end
  from e where e.answer is distinct from 'started' and e.answer is distinct from 'dismissed'
$$;

-- ---- the facts of one day

create function private.flow_facts(p_location uuid, p_date date)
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
  select 'lost', x.provider_id, null, null, null, case when x.state = 'missed' then 'missed' else 'walked_out' end, null,
    extract(hour from x.entered_at at time zone v_tz)::smallint,
    case when x.state = 'left' and x.checkout_kind is distinct from 'day_end' then extract(epoch from x.closed_at - x.entered_at) end, '{}'::jsonb
  from (select distinct on (q.visit_id) q.*, v.checkout_kind from entries q join vis v on v.id = q.visit_id
        where q.state in ('missed', 'left') and not exists (select 1 from served s where s.visit_id = q.visit_id)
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

create or replace function private.facts_for_day(p_location uuid, p_date date)
returns setof public.report_facts language sql stable security definer set search_path = '' as $$
  select l.entity_id, p_location, p_date, f.fact, f.provider_id, f.counter_id, f.user_id, f.ref_id, f.tag, f.flag, f.hour,
    extract(isodow from p_date)::smallint, f.seconds, f.extra, now(), private.facts_rule()
  from public.locations l cross join lateral private.flow_facts(p_location, p_date) f where l.id = p_location
$$;

create or replace function private.build_report_day(p_location uuid, p_date date)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  delete from public.report_facts where location_id = p_location and business_date = p_date and rule = private.facts_rule();
  insert into public.report_facts select * from private.facts_for_day(p_location, p_date);
  get diagnostics v_n = row_count;
  insert into private.report_days (location_id, business_date, built_at, rule) values (p_location, p_date, now(), private.facts_rule())
  on conflict (location_id, business_date) do update set built_at = now(), rule = excluded.rule;
  return v_n;
end;
$$;

/* A day counts from its stored facts once they were written by today's rule, and otherwise straight from its events. */
create or replace function private.report_facts_range(p_entity uuid, p_locations uuid[], p_from date, p_to date, p_facts text[])
returns setof public.report_facts language plpgsql stable security definer set search_path = '' as $$
declare l uuid; d date; v_today date; v_rule smallint := private.facts_rule();
begin
  return query
    -- Today per location once, not per fact row (load test: 16,800 calls cost 470 ms).
    with t as materialized (select x as loc, private.business_date(x) as today from unnest(p_locations) x)
    select f.* from t
    join public.report_facts f on f.location_id = t.loc and f.business_date <> t.today
    join private.report_days r on r.location_id = f.location_id and r.business_date = f.business_date and r.rule = v_rule
    where f.entity_id = p_entity and f.rule = v_rule and f.business_date between p_from and p_to and f.fact = any (p_facts);
  foreach l in array p_locations loop
    v_today := private.business_date(l);
    for d in select generate_series(p_from, p_to, interval '1 day')::date loop
      if d = v_today or not exists (select 1 from private.report_days r where r.location_id = l and r.business_date = d and r.rule = v_rule) then
        -- Days on which nothing happened have nothing to derive.
        if d = v_today or exists (select 1 from public.visits v where v.location_id = l and v.business_date = d)
           or exists (select 1 from public.bookings b where b.location_id = l and b.business_date = d)
           or exists (select 1 from public.display_outages o where o.location_id = l and o.started_at::date <= d + 1 and o.ended_at::date >= d - 1)
           or exists (select 1 from public.arrival_forecasts a where a.location_id = l and a.business_date = d)
           or exists (select 1 from public.displays s where s.location_id = l and s.created_at < private.day_start_at(l, d + 1))
           or exists (select 1 from public.events e where e.entity_id = p_entity and e.location_id = l
                        and e.occurred_at >= private.day_start_at(l, d) and e.occurred_at < private.day_start_at(l, d + 1)) then
          return query select f.* from private.facts_for_day(l, d) f where f.fact = any (p_facts);
        end if;
      end if;
    end loop;
  end loop;
end;
$$;

/*
 * The fullest moment of a waiting area. As in private.hall_occupied: a visitor is there from joining the line, or from being moved
 * back into it, until 3 minutes after a call; a missed visitor is not; a line of the log that was undone is none.
 */
create or replace function private.hall_peak(p_hall uuid, p_date date)
returns integer language sql stable security definer set search_path = '' as $$
  with turns as (
    select v.headcount, qe.closed_at, x.at, x.kind, lead(x.at) over (partition by qe.id order by x.at, x.seq) as next_at
    from public.queue_entries qe join public.shifts s on s.id = qe.shift_id join public.visits v on v.id = qe.visit_id
    cross join lateral (
      select qe.entered_at as at, 0::bigint as seq, 'joined' as kind
      union all
      select e.occurred_at, e.seq, e.kind from public.events e
      where e.queue_entry_id = qe.id and e.kind in ('queue.called', 'queue.recalled', 'queue.moved_back', 'queue.missed')
        and not exists (select 1 from public.events r where r.reverses_event_id = e.id)) x
    where s.hall_id = p_hall and s.business_date = p_date and qe.state <> 'undone' and v.status <> 'undone' and qe.label is distinct from 'direct'
  ),
  spans as (
    select t.headcount, t.at as came, least(t.next_at, t.closed_at, case when t.kind in ('queue.called', 'queue.recalled') then t.at + interval '3 minutes' end) as went
    from turns t where t.kind <> 'queue.missed'
  ),
  steps as (
    select came as at, headcount as d from spans where went is null or went > came
    union all select went, -headcount from spans where went > came and went <= now()
  )
  select greatest(coalesce(max(running), 0), private.hall_occupied(p_hall) * (p_date = private.business_date((select location_id from public.halls where id = p_hall)))::int)::int
  from (select sum(d) over (order by at, d) as running from steps) x
$$;

/* Who waits in a branch now: the same number on Today, Live view and the central dashboard. */
create function private.waiting_now(p_location uuid) returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.queue_entries q
  where q.location_id = p_location and q.closed_at is null and private.effective_state(q.state, q.last_called_at) in ('waiting', 'moved_back')
$$;

/* What is expected for the hours of a shift that are not over: an hour that has passed was never expected. */
create function private.write_arrivals(p_shift uuid) returns void language sql security definer set search_path = '' as $$
  insert into public.arrival_forecasts (entity_id, location_id, shift_id, provider_id, business_date, hour_start, booked, walk_ins)
  select s.entity_id, s.location_id, s.id, s.provider_id, s.business_date, a.hour_start, a.booked, a.walk_ins
  from public.shifts s cross join lateral private.expected_arrivals(s.id) a where s.id = p_shift and a.hour_start + interval '1 hour' > now()
  on conflict do nothing
$$;

-- A changed pattern or a holiday takes away the shifts that are not in use, with their forecasts. In use is a shift that has begun,
-- has a booking that still stands, or has somebody waiting: it stays as it is.
alter table public.bracket_forecasts drop constraint bracket_forecasts_shift_id_fkey,
  add constraint bracket_forecasts_shift_id_fkey foreign key (shift_id) references public.shifts (id) on delete cascade;
create or replace function private.shift_in_use(p_shift uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.bookings b where b.shift_id = p_shift and b.status = 'booked')
    or exists (select 1 from public.queue_entries q where q.shift_id = p_shift and q.closed_at is null)
    or exists (select 1 from public.shifts s where s.id = p_shift and s.starts_at <= now())
$$;

-- A shift with a past, such as a booking that was cancelled, is cancelled itself, so the past keeps its place. The others are removed.
create function private.take_away_shifts(p_ids uuid[]) returns integer language plpgsql security definer set search_path = '' as $$
declare v_kept int; v_removed int;
begin
  update public.shifts s set status = 'cancelled', cancel_reason = 'edited', pattern_id = null
  where s.id = any (p_ids) and s.status = 'active'
    and (exists (select 1 from public.bookings b where b.shift_id = s.id) or exists (select 1 from public.queue_entries q where q.shift_id = s.id));
  get diagnostics v_kept = row_count;
  delete from public.shifts s where s.id = any (p_ids) and s.status = 'active';
  get diagnostics v_removed = row_count;
  return v_kept + v_removed;
end;
$$;

create or replace function private.clear_pattern_future(p_pattern uuid, p_from date) returns void language sql security definer set search_path = '' as $$
  select private.take_away_shifts(array(select s.id from public.shifts s where s.pattern_id = p_pattern and s.business_date >= p_from and not s.edited
    and not private.shift_in_use(s.id)))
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
    v_removed := private.take_away_shifts(array(select s.id from public.shifts s where s.location_id = p_location_id and s.business_date = p_date
      and s.pattern_id is not null and not s.edited and not private.shift_in_use(s.id)));
  else
    delete from public.closed_dates where location_id = p_location_id and date = p_date;
    perform private.generate_shifts(p_location_id, p_date, p_date);
  end if;
  perform private.audit(v_entity, case when p_closed then 'closed_dates.added' else 'closed_dates.removed' end, 'location', p_location_id::text,
    jsonb_build_object('date', p_date, 'reason', p_reason, 'generated_removed', v_removed), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'set_closed_date', jsonb_build_object('ok', true, 'removed', v_removed));
end;
$$;

/*
 * Before a shift begins: the fill of its half-hours for the desk, and the expected arrivals of each hour for report 15. A shift that
 * runs without them was made at the last moment, by a pattern or an upload: it gets those of the hours that are not over.
 */
create or replace function private.job_forecast_snapshot()
returns integer language plpgsql security definer set search_path = '' set lock_timeout = '10s' as $$
declare s public.shifts; v_n int := 0;
begin
  for s in
    select * from public.shifts sh
    where sh.status = 'active' and sh.starts_at <= now() + interval '60 minutes' and sh.ends_at > now() and sh.business_date >= current_date - 2
      and ((sh.starts_at >= now() and not exists (select 1 from public.bracket_forecasts f where f.shift_id = sh.id)) or not exists (select 1 from public.arrival_forecasts a where a.shift_id = sh.id and a.hour_start + interval '1 hour' > sh.starts_at))
      and not private.job_item_resting('forecast_snapshot', sh.id::text, interval '1 hour')
  loop
    exit when private.job_must_end();
    begin
      insert into public.bracket_forecasts (entity_id, location_id, shift_id, provider_id, business_date, bracket_start, bracket_end, capacity, predicted_percent)
      select s.entity_id, s.location_id, s.id, s.provider_id, s.business_date, f.bracket_start, f.bracket_end, f.capacity, least(f.percent, 999)
      from private.bracket_fill(private.bracket_inputs(s.id) || jsonb_build_object('is_today', false)) f where s.starts_at >= now()
      on conflict do nothing;
      perform private.write_arrivals(s.id);
      perform private.job_item_done('forecast_snapshot', s.id::text);
      v_n := v_n + 1;
    exception when query_canceled or others then
      perform private.job_item_failed('forecast_snapshot', s.id::text, s.entity_id, sqlstate, sqlerrm);
    end;
  end loop;
  return v_n;
end;
$$;

/*
 * A changed shift is a new one in place of the old. Expected arrivals go with it (D-0325). A shift that runs keeps what was written
 * down before it began, up to its new end; when it is given to another provider, or begins later now, only for the hours that have
 * begun, under the provider they were expected for, however often it is moved after that. A shift that has not begun and keeps its
 * start and provider keeps the early hours that are over. A shift that begins within the hour, or has begun, is counted here; a later one waits for the job.
 */
create or replace function public.save_shift(p_client_event_id uuid, p_location_id uuid, p_shift_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_permission('shifts.manage'); v_prior jsonb; v_id uuid; v_old public.shifts; v_new public.shifts;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_shift');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select id from public.locations where id = p_location_id and entity_id = v_entity));
  perform private.require_location(p_location_id);
  if p_shift_id is not null then
    select * into v_old from public.shifts where id = p_shift_id and location_id = p_location_id and entity_id = v_entity and status = 'active' for update;
    if v_old.id is null then perform private.fail('not_found'); end if;
    update public.shifts set status = 'cancelled', cancel_reason = 'edited', pattern_id = null where id = v_old.id;
  end if;
  -- A pattern has one shift a day: moved to a day that has its own, this one stands by itself.
  v_id := private.insert_shift(v_entity, p_location_id, p, case when not exists (select 1 from public.shifts
    where pattern_id = v_old.pattern_id and business_date::text = p ->> 'date') then v_old.pattern_id end, true);
  if v_old.id is not null then
    if exists (select 1 from public.shifts where id = v_id and (provider_id <> v_old.provider_id or business_date <> v_old.business_date))
       and exists (select 1 from public.bookings where shift_id = v_old.id and status = 'booked') then
      perform private.fail('shift_has_bookings');
    end if;
    update public.bookings set shift_id = v_id where shift_id = v_old.id and status = 'booked';
  end if;
  select * into v_new from public.shifts where id = v_id;
  update public.arrival_forecasts set shift_id = v_id, begun = begun or (v_old.starts_at <= now() and hour_start <= now())
  where shift_id = v_old.id and (begun
    or (hour_start + interval '1 hour' <= now() and v_new.starts_at = v_old.starts_at and v_new.provider_id = v_old.provider_id)
    or (v_old.starts_at <= now() and (hour_start <= now()
    or (hour_start < v_new.ends_at and v_new.starts_at <= now() and v_new.provider_id = v_old.provider_id and v_new.business_date = v_old.business_date))));
  if v_new.starts_at <= now() + interval '60 minutes' then perform private.write_arrivals(v_id); end if;
  perform private.audit(v_entity, case when p_shift_id is null then 'shifts.created' else 'shifts.updated' end, 'shift', v_id::text,
    p || jsonb_build_object('replaces', p_shift_id), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'save_shift', jsonb_build_object('id', v_id));
end;
$$;

-- ---- screens: the time a screen was off is written down when it is unpaired, paired again, or answers for the first time

create function private.keep_screen_gap() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(old.last_heartbeat_at, old.paired_at) < now() - interval '90 seconds' then
    insert into public.display_outages (entity_id, location_id, display_id, started_at, ended_at)
    values (old.entity_id, old.location_id, old.id, coalesce(old.last_heartbeat_at, old.paired_at), now());
  end if;
  return null;
end;
$$;
create trigger displays_keep_gap after update of paired_at, last_heartbeat_at on public.displays for each row
  when (old.paired_at is not null and (new.paired_at is distinct from old.paired_at or (old.last_heartbeat_at is null and new.last_heartbeat_at is not null)))
  execute function private.keep_screen_gap();

revoke all on function private.write_arrivals(uuid), private.keep_screen_gap(), private.take_away_shifts(uuid[]) from public, anon, authenticated;
revoke all on function private.facts_rule(), private.expected_arrivals(uuid), private.arrivals_of(uuid, date), private.prompts_between(uuid, timestamptz, timestamptz),
  private.flow_facts(uuid, date), private.waiting_now(uuid) from public, anon, authenticated;
