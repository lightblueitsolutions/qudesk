-- Phase 9, part 1: the identity-free fact layer behind every report (04 §5, §5.1).
-- One function derives a location-day's facts from the event log and its projections;
-- a job stores closed days in report_facts (nightly aggregates that outlive identity
-- removal), and reports read stored days plus today, live. No fact carries a visit,
-- person, booking or contact id, a name or a phone.

-- ---------------------------------------------------------------- display outages
-- A heartbeat after a gap of more than 90 seconds records the gap (report 14).
create table public.display_outages (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  display_id uuid not null references public.displays (id),
  started_at timestamptz not null,
  ended_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ended_at > started_at)
);
create index display_outages_entity_idx on public.display_outages (entity_id, location_id, started_at);
create index display_outages_display_idx on public.display_outages (display_id, started_at);
alter table public.display_outages enable row level security;
create policy display_outages_read on public.display_outages for select to authenticated
  using (entity_id = (select private.current_entity_id()) and location_id = any ((select private.my_location_ids())::uuid[])
         and (select private.has_permission('reports.view')));
grant select on public.display_outages to authenticated;

create or replace function public.display_heartbeat(p_secret text, p_device_secret text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare d public.displays;
begin
  perform private.check_server_secret(p_secret);
  d := private.display_for_secret(p_device_secret);
  if d.id is null then return jsonb_build_object('paired', false); end if;
  if d.last_heartbeat_at is not null and d.last_heartbeat_at < now() - interval '90 seconds' then
    insert into public.display_outages (entity_id, location_id, display_id, started_at, ended_at)
    values (d.entity_id, d.location_id, d.id, d.last_heartbeat_at, now());
  end if;
  update public.displays set last_heartbeat_at = now() where id = d.id;
  return jsonb_build_object('paired', true);
end;
$$;

-- ---------------------------------------------------------------- refused actions
-- A refusal rolls its own transaction back, so the screen records it separately
-- (report 2: same-day bookings refused by the buffer).
create or replace function public.log_refusal(p_client_event_id uuid, p_location_id uuid, p_code text, p_counter_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'log_refusal');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  if p_code not in ('same_day_too_soon') then perform private.fail('invalid_value'); end if;
  if not private.has_permission('bookings.create') then perform private.fail('forbidden', 'bookings.create'); end if;
  if p_counter_id is not null and not exists (select 1 from public.counters where id = p_counter_id and location_id = p_location_id) then
    perform private.fail('invalid_counter');
  end if;
  perform private.write_event(v_entity, p_location_id, 'booking.refused', p_client_event_id,
    jsonb_build_object('code', p_code, 'business_date', private.business_date(p_location_id)), null, null, p_counter_id);
  return private.receipt_put(v_entity, p_client_event_id, 'log_refusal', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- bracket fill in SQL
-- The same derivation as lib/derivations/bracket-fill.ts (tested against the same
-- inputs), for the forecast snapshot that report 15 compares with what happened.
create or replace function private.bracket_fill(p jsonb)
returns table (idx int, bracket_start timestamptz, bracket_end timestamptz, capacity int, load numeric, percent int, band text)
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_start timestamptz := (p ->> 'starts_at')::timestamptz;
  v_end timestamptz := (p ->> 'ends_at')::timestamptz;
  v_n int := greatest(0, ceil(extract(epoch from v_end - v_start) / 1800)::int);
  v_median numeric;
  v_expected numeric[];
  v_booked numeric;
  v_drift jsonb := case when jsonb_typeof(p -> 'drift') = 'object' and p -> 'drift' <> '{}'::jsonb then p -> 'drift' else '{"0": 1}'::jsonb end;
  v_show numeric := coalesce((p ->> 'show_up_rate')::numeric, 1);
  v_now timestamptz := case when coalesce((p ->> 'is_today')::boolean, false) then (p ->> 'now')::timestamptz end;
  v_carry numeric := 0;
  v_live boolean := false;
  v_late numeric := coalesce((p ->> 'late_start_minutes')::numeric, 0);
  v_walk numeric;
  i int; k text; s numeric; j int;
  b_start timestamptz; b_end timestamptz; b_min numeric; v_late_applied numeric; v_cap int; v_load numeric; v_fill numeric;
begin
  v_median := case when coalesce((p ->> 'served_today')::int, 0) >= 5 and coalesce((p ->> 'today_median_minutes')::numeric, 0) > 0
                   then (p ->> 'today_median_minutes')::numeric
                   else coalesce((p ->> 'median_minutes')::numeric, (p ->> 'target_minutes')::numeric, 10) end;
  v_expected := array_fill(0::numeric, array[greatest(v_n, 1)]);
  for i in 0 .. v_n - 1 loop
    b_start := v_start + make_interval(mins => 30 * i);
    select coalesce(sum((x ->> 'count')::numeric), 0) into v_booked
      from jsonb_array_elements(coalesce(p -> 'booked', '[]'::jsonb)) x where (x ->> 'bracket_start')::timestamptz = b_start;
    if v_booked > 0 then
      for k, s in select key, value::text::numeric from jsonb_each(v_drift) loop
        j := least(v_n - 1, greatest(0, i + k::int));
        v_expected[j + 1] := v_expected[j + 1] + v_booked * v_show * s;
      end loop;
    end if;
  end loop;
  for i in 0 .. v_n - 1 loop
    b_start := v_start + make_interval(mins => 30 * i);
    b_end := least(b_start + interval '30 minutes', v_end);
    if v_now is not null and b_end <= v_now then continue; end if;
    if v_now is not null and not v_live then v_carry := coalesce((p ->> 'waiting_now')::numeric, 0); v_live := true; end if;
    b_min := extract(epoch from b_end - b_start) / 60;
    v_late_applied := case when i = 0 then least(b_min, greatest(0, v_late)) else 0 end;
    v_cap := greatest(0, floor((b_min - v_late_applied) / v_median))::int;
    v_walk := case when jsonb_typeof(p -> 'walkins_history') = 'array' then coalesce((p -> 'walkins_history' ->> i)::numeric, 0)
                   when coalesce((p ->> 'walkin_cap')::numeric, 0) > 0 then (p ->> 'walkin_cap')::numeric / v_n else 0 end;
    v_load := v_expected[i + 1] + v_walk + v_carry;
    v_fill := case when v_cap = 0 then null else v_load / v_cap end;
    idx := i; bracket_start := b_start; bracket_end := b_end; capacity := v_cap; load := v_load;
    percent := case when v_cap = 0 then (case when v_load > 0 then 999 else 100 end) else round(v_fill * 100)::int end;
    band := case when v_cap = 0 then 'black' when v_fill >= 1 then 'black' when v_fill >= 0.7 then 'red' when v_fill >= 0.4 then 'amber'
                 when v_fill >= 0.1 then 'blue' else 'green' end;
    return next;
    v_carry := greatest(0, v_load - v_cap);
  end loop;
end;
$$;

-- What the rush forecast said shortly before each shift began (report 15).
create table public.bracket_forecasts (
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  shift_id uuid not null references public.shifts (id),
  provider_id uuid not null references public.providers (id),
  business_date date not null,
  bracket_start timestamptz not null,
  bracket_end timestamptz not null,
  capacity int not null,
  predicted_percent int not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (shift_id, bracket_start)
);
create index bracket_forecasts_entity_idx on public.bracket_forecasts (entity_id, location_id, business_date);
alter table public.bracket_forecasts enable row level security;
create policy bracket_forecasts_read on public.bracket_forecasts for select to authenticated
  using (entity_id = (select private.current_entity_id()) and location_id = any ((select private.my_location_ids())::uuid[])
         and (select private.has_permission('reports.view')));
grant select on public.bracket_forecasts to authenticated;

create or replace function private.job_forecast_snapshot()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare s public.shifts; v_n int := 0;
begin
  for s in
    select * from public.shifts sh
    where sh.status = 'active' and sh.starts_at between now() and now() + interval '60 minutes'
      and not exists (select 1 from public.bracket_forecasts f where f.shift_id = sh.id)
  loop
    insert into public.bracket_forecasts (entity_id, location_id, shift_id, provider_id, business_date, bracket_start, bracket_end, capacity, predicted_percent)
    select s.entity_id, s.location_id, s.id, s.provider_id, s.business_date, f.bracket_start, f.bracket_end, f.capacity, least(f.percent, 999)
    from private.bracket_fill(private.bracket_inputs(s.id) || jsonb_build_object('is_today', false)) f
    on conflict do nothing;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- ---------------------------------------------------------------- facts
create table public.report_facts (
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  business_date date not null,
  fact text not null check (fact in ('visit', 'service', 'wait', 'served_visit', 'onward', 'onward_any', 'lost', 'booking',
    'discipline', 'order', 'transfer', 'prompt', 'display_offline', 'forecast')),
  provider_id uuid,
  counter_id uuid,
  user_id uuid,
  ref_id uuid,
  tag text,
  flag boolean,
  hour smallint,
  weekday smallint,
  seconds numeric,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index report_facts_lookup_idx on public.report_facts (entity_id, location_id, fact, business_date);
alter table public.report_facts enable row level security;
-- Read only through the report functions.
create policy report_facts_no_direct_read on public.report_facts for select to authenticated using (false);
grant select on public.report_facts to authenticated;

create table private.report_days (
  location_id uuid not null,
  business_date date not null,
  built_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (location_id, business_date)
);
alter table private.report_days enable row level security;

-- Event ids that an undo or a correction has reversed.
create or replace function private.reversed(p_event uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select exists (select 1 from public.events r where r.reverses_event_id = p_event) $$;

-- The facts of one location-day, derived from the event log and its projections.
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
  medians as (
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

-- Stores the facts of closed days: each of the last 7 days is rebuilt once a day, so a
-- correction made after the day still reaches the reports.
create or replace function private.build_report_day(p_location uuid, p_date date)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare v_n int;
begin
  delete from public.report_facts where location_id = p_location and business_date = p_date;
  insert into public.report_facts select * from private.facts_for_day(p_location, p_date);
  get diagnostics v_n = row_count;
  insert into private.report_days (location_id, business_date, built_at) values (p_location, p_date, now())
  on conflict (location_id, business_date) do update set built_at = now();
  return v_n;
end;
$$;

create or replace function private.job_report_facts()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare l record; d date; v_today date; v_n int := 0;
begin
  for l in select id from public.locations where deleted_at is null loop
    v_today := private.business_date(l.id);
    for d in select generate_series(v_today - 7, v_today - 1, interval '1 day')::date loop
      if not exists (select 1 from private.report_days r where r.location_id = l.id and r.business_date = d and r.built_at > now() - interval '24 hours') then
        perform private.build_report_day(l.id, d);
        v_n := v_n + 1;
      end if;
    end loop;
  end loop;
  return v_n;
end;
$$;

-- Facts for a range: stored days, and live facts for today and for any day not built yet.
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
    select f.* from public.report_facts f join private.report_days r on r.location_id = f.location_id and r.business_date = f.business_date
    where f.entity_id = p_entity and f.location_id = any (p_locations) and f.business_date between p_from and p_to and f.fact = any (p_facts)
      and f.business_date <> private.business_date(f.location_id);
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

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('qudesk-report-facts', '20 * * * *', 'select private.job_report_facts()');
    perform cron.schedule('qudesk-forecast-snapshot', '*/15 * * * *', 'select private.job_forecast_snapshot()');
  end if;
end $$;

revoke all on function private.bracket_fill(jsonb), private.job_forecast_snapshot(), private.reversed(uuid), private.facts_for_day(uuid, date),
  private.build_report_day(uuid, date), private.job_report_facts(), private.report_facts_range(uuid, uuid[], date, date, text[])
  from public, anon, authenticated;
revoke all on function public.log_refusal(uuid, uuid, text, uuid) from public, anon;
grant execute on function public.log_refusal(uuid, uuid, text, uuid) to authenticated;
