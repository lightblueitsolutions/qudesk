-- Phase 9, part 2: the 16 reports, the owner's Today summary and the live view (04 §4, §5).
-- Every report reads the identity-free facts through one runner that checks the caller's
-- permission and locations, applies the filters (location, provider, counter, user, date
-- range up to 370 days, weekday, hour) and can group by location. Times are seconds in
-- facts and minutes in results; medians lead, means follow.

create or replace function private.r_min(p numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$ select case when p is null then null else round(p / 60.0, 1) end $$;

create or replace function private.r_min(p double precision)
returns numeric
language sql
immutable
set search_path = ''
as $$ select private.r_min(p::numeric) $$;

-- The facts a report may see, after the filters.
create or replace function private.report_scope(p_entity uuid, p jsonb, p_facts text[], p_shift int default 0)
returns setof public.report_facts
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_locs uuid[] := array(select x::uuid from jsonb_array_elements_text(p -> 'location_ids') x);
  v_from date := (p ->> 'from')::date;
  v_to date := (p ->> 'to')::date;
  v_len int := (p ->> 'to')::date - (p ->> 'from')::date + 1;
  v_days int[] := array(select x::int from jsonb_array_elements_text(coalesce(p -> 'weekdays', '[]'::jsonb)) x);
  v_hours int[] := array(select x::int from jsonb_array_elements_text(coalesce(p -> 'hours', '[]'::jsonb)) x);
  v_provider uuid := nullif(p ->> 'provider_id', '')::uuid;
  v_counter uuid := nullif(p ->> 'counter_id', '')::uuid;
  v_user uuid := nullif(p ->> 'user_id', '')::uuid;
begin
  -- p_shift = 1 reads the period just before (trends).
  if p_shift = 1 then v_from := v_from - v_len; v_to := v_to - v_len; end if;
  return query
    select f.* from private.report_facts_range(p_entity, v_locs, v_from, v_to, p_facts) f
    where (v_provider is null or f.provider_id = v_provider or (f.fact = 'transfer' and f.ref_id = v_provider))
      and (v_counter is null or f.counter_id = v_counter)
      and (v_user is null or f.user_id = v_user)
      and (cardinality(v_days) = 0 or f.weekday is null or f.weekday = any (v_days))
      and (cardinality(v_hours) = 0 or f.hour is null or f.hour = any (v_hours));
end;
$$;

-- Checks the caller and normalises the filters.
create or replace function private.report_params(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_mine uuid[] := private.my_location_ids();
  v_locs uuid[];
  v_from date;
  v_to date;
begin
  if not private.has_permission('reports.view') then perform private.fail('forbidden', 'reports.view'); end if;
  v_locs := array(select x::uuid from jsonb_array_elements_text(coalesce(p -> 'location_ids', '[]'::jsonb)) x where x::uuid = any (v_mine));
  if cardinality(v_locs) = 0 then perform private.fail('location_forbidden'); end if;
  if cardinality(v_locs) > 1 and not private.has_permission('reports.compare_locations') then perform private.fail('forbidden', 'reports.compare_locations'); end if;
  -- A named period counts back from the first location's business day (04 5.1 Periods).
  if p ? 'period' and p ->> 'period' <> 'custom' then
    v_to := private.business_date(v_locs[1]);
    v_from := case p ->> 'period' when 'today' then v_to when '7d' then v_to - 6 when '4w' then v_to - 27 when '3m' then v_to - 91
      else null end;
  else
    begin v_from := (p ->> 'from')::date; v_to := (p ->> 'to')::date; exception when others then perform private.fail('invalid_range'); end;
  end if;
  if v_from is null or v_to is null or v_to < v_from or v_to - v_from > 369 then perform private.fail('invalid_range'); end if;
  return p || jsonb_build_object('location_ids', to_jsonb(v_locs), 'from', v_from, 'to', v_to);
end;
$$;

create or replace function private.provider_name(p uuid) returns text language sql stable security definer set search_path = ''
as $$ select name from public.providers where id = p $$;
create or replace function private.counter_name(p uuid) returns text language sql stable security definer set search_path = ''
as $$ select name from public.counters where id = p $$;
-- Staff names show only to roles that may see names (contacts.view); others see a
-- stable short id instead (ux-spec 10.11, 10.14: the viewer role sees no names).
create or replace function private.user_name(p uuid) returns text language sql stable security definer set search_path = ''
as $$ select case when private.has_permission('contacts.view') then full_name else 'Staff ' || upper(left(md5(id::text), 4)) end
  from public.users where id = p $$;
create or replace function private.location_name(p uuid) returns text language sql stable security definer set search_path = ''
as $$ select name from public.locations where id = p $$;

create or replace function public.report_run(p_report text, p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_entity();
  q jsonb := private.report_params(p);
  g boolean := coalesce((p ->> 'group_by_location')::boolean, false);
  v_split text := coalesce(p ->> 'split', 'none');
  r jsonb;
begin
  case p_report
  -- 1. Onward visits: per provider, share of served visits reaching each touchpoint and pipeline.
  when 'onward' then
    with f as (select * from private.report_scope(v_entity, q, array['served_visit', 'onward', 'onward_any'])),
    prev as (select * from private.report_scope(v_entity, q, array['served_visit', 'onward_any'], 1)),
    combo as (select array(select x from jsonb_array_elements_text(coalesce(p -> 'combination', '[]'::jsonb)) x) as ids),
    base as (
      select case when g then f.location_id end as loc, f.provider_id,
        count(*) filter (where f.fact = 'served_visit') as served,
        count(*) filter (where f.fact = 'onward_any') as any_n,
        count(*) filter (where f.fact = 'onward_any' and cardinality((select ids from combo)) > 0
          and f.extra -> 'targets' @> to_jsonb((select ids from combo))) as combo_n
      from f where f.fact in ('served_visit', 'onward_any') group by 1, 2
    ),
    pb as (
      select case when g then location_id end as loc, provider_id,
        count(*) filter (where fact = 'served_visit') as served, count(*) filter (where fact = 'onward_any') as any_n
      from prev group by 1, 2
    ),
    t as (
      select case when g then f.location_id end as loc, f.provider_id, f.ref_id, count(*) as n
      from f where f.fact = 'onward' group by 1, 2, 3
    )
    select jsonb_build_object(
      'targets', coalesce((select jsonb_agg(distinct jsonb_build_object('id', f.ref_id, 'type', f.tag,
          'name', coalesce(private.counter_name(f.ref_id), (select name from public.pipelines where id = f.ref_id))))
        from f where f.fact = 'onward'), '[]'::jsonb),
      'rows', coalesce((select jsonb_agg(jsonb_build_object(
          'location_id', b.loc, 'location', private.location_name(b.loc), 'provider_id', b.provider_id, 'provider', private.provider_name(b.provider_id),
          'served', b.served, 'any', b.any_n, 'any_pct', case when b.served > 0 then round(100.0 * b.any_n / b.served, 1) end,
          'any_pct_prev', (select case when pb.served > 0 then round(100.0 * pb.any_n / pb.served, 1) end from pb
                           where pb.provider_id = b.provider_id and pb.loc is not distinct from b.loc),
          'combination', case when cardinality((select ids from combo)) > 0 then b.combo_n end,
          'combination_pct', case when cardinality((select ids from combo)) > 0 and b.served > 0 then round(100.0 * b.combo_n / b.served, 1) end,
          'targets', coalesce((select jsonb_object_agg(t.ref_id, jsonb_build_object('n', t.n, 'pct', case when b.served > 0 then round(100.0 * t.n / b.served, 1) end))
                      from t where t.provider_id = b.provider_id and t.loc is not distinct from b.loc), '{}'::jsonb))
          order by private.location_name(b.loc), private.provider_name(b.provider_id)) from base b where b.served > 0), '[]'::jsonb),
      'before_service', coalesce((select jsonb_object_agg(x.ref_id, x.n) from (select ref_id, count(*) n from f where fact = 'onward' and provider_id is null group by 1) x), '{}'::jsonb))
    into r;

  -- 2. Data discipline: per user.
  when 'discipline' then
    with f as (select *, case when g then location_id end as loc from private.report_scope(v_entity, q, array['discipline']))
    select jsonb_build_object('rows', coalesce(jsonb_agg(x.j order by x.total desc, x.name), '[]'::jsonb)) into r
    from (
      select jsonb_build_object('location_id', loc, 'location', private.location_name(loc),
        'user_id', user_id, 'user', private.user_name(user_id),
        'role', (select r.name from public.users u join public.roles r on r.id = u.role_id where u.id = f.user_id),
        'no_mobile', count(*) filter (where tag = 'no_mobile'), 'cap_override', count(*) filter (where tag = 'cap_override'),
        'undo', count(*) filter (where tag = 'undo'), 'out_of_order', count(*) filter (where tag = 'out_of_order'),
        'guard_override', count(*) filter (where tag = 'guard_override'), 'correction', count(*) filter (where tag = 'correction'),
        'buffer_refused', count(*) filter (where tag = 'buffer_refused'), 'total', count(*)) j,
        count(*) total, private.user_name(user_id) name
      from f group by loc, f.user_id
    ) x;

  -- 3. Booking mix: how people arrive, per provider or per day.
  when 'mix' then
    with f as (select *, case when g then location_id end as loc, case when v_split <> 'day' then provider_id end as prov,
        case when v_split = 'day' then business_date end as day
      from private.report_scope(v_entity, q, array['visit']))
    select jsonb_build_object('rows', coalesce(jsonb_agg(x.j order by x.k1, x.k2), '[]'::jsonb)) into r
    from (
      select jsonb_build_object('location_id', loc, 'location', private.location_name(loc),
          'provider_id', prov, 'provider', private.provider_name(prov), 'date', day,
          'prebook', count(*) filter (where tag = 'booking'), 'link', count(*) filter (where tag = 'link'),
          'walk_in', count(*) filter (where tag = 'walk_in'), 'direct', count(*) filter (where tag = 'direct'), 'otc', count(*) filter (where tag = 'otc'),
          'total', count(*)) j,
        coalesce(private.location_name(loc), '') k1,
        coalesce(day::text, private.provider_name(prov), '') k2
      from f group by loc, prov, day
    ) x;

  -- 4. Booking lead time: distribution.
  when 'lead_time' then
    with f as (select * from private.report_scope(v_entity, q, array['booking'])),
    b as (select case when g then location_id end loc, seconds,
      case when seconds < 7200 then 1 when seconds < 21600 then 2 when seconds < 86400 then 3 when seconds < 172800 then 4
           when seconds < 604800 then 5 when seconds < 2592000 then 6 else 7 end as bucket from f)
    select jsonb_build_object(
      'rows', coalesce((select jsonb_agg(jsonb_build_object('location_id', x.loc, 'location', private.location_name(x.loc), 'bucket', x.bucket, 'n', x.n,
          'pct', round(100.0 * x.n / nullif(x.tot, 0), 1)) order by x.loc, x.bucket)
        from (select loc, bucket, count(*) n, sum(count(*)) over (partition by loc) tot from b group by 1, 2) x), '[]'::jsonb),
      'summary', coalesce((select jsonb_agg(jsonb_build_object('location_id', y.loc, 'location', private.location_name(y.loc), 'n', y.n,
          'median_hours', y.med, 'mean_hours', y.mean) order by y.loc)
        from (select loc, count(*) n, round((percentile_cont(0.5) within group (order by seconds) / 3600)::numeric, 1) med,
          round((avg(seconds) / 3600)::numeric, 1) mean from b group by loc) y), '[]'::jsonb))
    into r;

  -- 5. Arrival against the chosen bracket.
  when 'arrival' then
    with f as (select * from private.report_scope(v_entity, q, array['booking'])), s as (select * from f where flag)
    select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object(
        'location_id', x.loc, 'location', private.location_name(x.loc), 'provider_id', x.provider_id, 'provider', private.provider_name(x.provider_id),
        'arrived', x.n, 'inside_pct', round(100.0 * x.inside / nullif(x.n, 0), 1),
        'median_drift_min', private.r_min(x.med), 'mean_drift_min', private.r_min(x.mean), 'early', x.early, 'late', x.late)
        order by private.provider_name(x.provider_id)), '[]'::jsonb)) into r
    from (select case when g then location_id end loc, provider_id, count(*) n,
            count(*) filter (where (extra ->> 'inside')::boolean) inside,
            percentile_cont(0.5) within group (order by (extra ->> 'drift_seconds')::numeric) med, avg((extra ->> 'drift_seconds')::numeric) mean,
            count(*) filter (where (extra ->> 'drift_seconds')::numeric < 0) early,
            count(*) filter (where (extra ->> 'drift_seconds')::numeric >= 1800) late
          from s group by 1, 2) x;

  -- 6. Service time: per provider; split by day, weekday or hour; against target.
  when 'service' then
    with f as (select * from private.report_scope(v_entity, q, array['service'])), s as (select * from f where flag)
    select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object(
        'location_id', x.loc, 'location', private.location_name(x.loc), 'provider_id', x.provider_id, 'provider', private.provider_name(x.provider_id),
        'split', x.k, 'n', x.n, 'median_min', private.r_min(x.med), 'mean_min', private.r_min(x.mean),
        'target_min', (select target_minutes from public.providers where id = x.provider_id),
        'excluded', (select count(*) from f where not f.flag and f.provider_id = x.provider_id))
        order by private.provider_name(x.provider_id), x.k), '[]'::jsonb)) into r
    from (select case when g then location_id end loc, provider_id,
            case v_split when 'day' then business_date::text when 'weekday' then weekday::text when 'hour' then hour::text else null end k,
            count(*) n, percentile_cont(0.5) within group (order by seconds) med, avg(seconds) mean
          from s group by 1, 2, 3) x;

  -- 7. Wait time: per provider and hour; median, 90th percentile.
  when 'wait' then
    with f as (select * from private.report_scope(v_entity, q, array['wait']))
    select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object(
        'location_id', x.loc, 'location', private.location_name(x.loc), 'provider_id', x.provider_id, 'provider', private.provider_name(x.provider_id),
        'split', x.k, 'n', x.n, 'median_min', private.r_min(x.med), 'mean_min', private.r_min(x.mean), 'p90_min', private.r_min(x.p90))
        order by private.provider_name(x.provider_id), x.k), '[]'::jsonb)) into r
    from (select case when g then location_id end loc, provider_id,
            case v_split when 'hour' then hour::text when 'day' then business_date::text when 'weekday' then weekday::text else null end k,
            count(*) n, percentile_cont(0.5) within group (order by seconds) med, avg(seconds) mean,
            percentile_cont(0.9) within group (order by seconds) p90
          from f group by 1, 2, 3) x;

  -- 8. Turnaround: check-in to checkout of complete visits.
  when 'turnaround' then
    with f as (select * from private.report_scope(v_entity, q, array['visit'])), s as (select * from f where flag and seconds is not null)
    select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object(
        'location_id', x.loc, 'location', private.location_name(x.loc), 'split', x.k, 'n', x.n,
        'median_min', private.r_min(x.med), 'mean_min', private.r_min(x.mean), 'p90_min', private.r_min(x.p90)) order by x.loc, x.k), '[]'::jsonb)) into r
    from (select case when g then location_id end loc,
            case v_split when 'day' then business_date::text when 'weekday' then weekday::text when 'hour' then hour::text else null end k,
            count(*) n, percentile_cont(0.5) within group (order by seconds) med, avg(seconds) mean, percentile_cont(0.9) within group (order by seconds) p90
          from s group by 1, 2) x;

  -- 9. Pipeline stages.
  when 'pipeline' then
    with f as (select * from private.report_scope(v_entity, q, array['order']))
    select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object(
        'location_id', x.loc, 'location', private.location_name(x.loc), 'pipeline_id', x.ref_id, 'pipeline', (select name from public.pipelines where id = x.ref_id),
        'n', x.n, 'ready', x.ready,
        'to_start_median_min', private.r_min(x.ts_med), 'to_start_mean_min', private.r_min(x.ts_mean),
        'start_to_ready_median_min', private.r_min(x.sr_med), 'start_to_ready_mean_min', private.r_min(x.sr_mean),
        'total_median_min', private.r_min(x.t_med), 'total_mean_min', private.r_min(x.t_mean),
        'fastest_min', private.r_min(x.t_min), 'slowest_min', private.r_min(x.t_max),
        'ready_to_collected_median_min', private.r_min(x.rc_med), 'ready_to_collected_mean_min', private.r_min(x.rc_mean),
        'busiest_hour', (select f2.hour from f f2 where f2.ref_id = x.ref_id and (not g or f2.location_id = x.loc) group by f2.hour order by count(*) desc, f2.hour limit 1))
        order by x.loc, x.ref_id), '[]'::jsonb)) into r
    from (select case when g then location_id end loc, ref_id, count(*) n, count(*) filter (where flag) ready,
            percentile_cont(0.5) within group (order by (extra ->> 'to_start')::numeric) ts_med, avg((extra ->> 'to_start')::numeric) ts_mean,
            percentile_cont(0.5) within group (order by (extra ->> 'start_to_ready')::numeric) sr_med, avg((extra ->> 'start_to_ready')::numeric) sr_mean,
            percentile_cont(0.5) within group (order by seconds) t_med, avg(seconds) t_mean, min(seconds) t_min, max(seconds) t_max,
            percentile_cont(0.5) within group (order by (extra ->> 'ready_to_collected')::numeric) rc_med, avg((extra ->> 'ready_to_collected')::numeric) rc_mean
          from f group by 1, 2) x;

  -- 10. Lost visits: no-shows, declined, missed, walked out.
  when 'lost' then
    with f as (select * from private.report_scope(v_entity, q, array['lost']))
    select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object(
        'location_id', x.loc, 'location', private.location_name(x.loc), 'provider_id', x.provider_id, 'provider', private.provider_name(x.provider_id),
        'date', x.d, 'no_show', x.ns, 'declined', x.de, 'missed', x.mi, 'walked_out', x.wo, 'total', x.n)
        order by private.provider_name(x.provider_id), x.d), '[]'::jsonb)) into r
    from (select case when g then location_id end loc, provider_id, case when v_split = 'day' then business_date end d,
            count(*) filter (where tag = 'no_show') ns, count(*) filter (where tag = 'declined') de,
            count(*) filter (where tag = 'missed') mi, count(*) filter (where tag = 'walked_out') wo, count(*) n
          from f group by 1, 2, 3) x;

  -- 11. Bookings by source: per counter, user and booking-link label.
  when 'source' then
    with f as (select * from private.report_scope(v_entity, q, array['booking'])),
    s as (
      select case when g then location_id end loc,
        case when tag = 'link' then 'link' else 'counter' end as kind,
        case when tag = 'link' then ref_id else counter_id end as source_id, user_id, count(*) n, count(*) filter (where flag) showed
      from f group by 1, 2, 3, 4
    )
    select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object(
        'location_id', s.loc, 'location', private.location_name(s.loc), 'kind', s.kind, 'source_id', s.source_id,
        'source', case when s.kind = 'link' then (select label from public.booking_links where id = s.source_id) else private.counter_name(s.source_id) end,
        'user_id', s.user_id, 'user', private.user_name(s.user_id), 'bookings', s.n, 'showed', s.showed,
        'show_pct', round(100.0 * s.showed / nullif(s.n, 0), 1)) order by s.n desc), '[]'::jsonb)) into r from s;

  -- 12. Peak heat map: check-ins by weekday and hour.
  when 'heatmap' then
    with f as (select * from private.report_scope(v_entity, q, array['visit']))
    select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object('location_id', x.loc, 'location', private.location_name(x.loc),
        'weekday', x.weekday, 'hour', x.hour, 'n', x.n) order by x.loc, x.weekday, x.hour), '[]'::jsonb)) into r
    from (select case when g then location_id end loc, weekday, hour, count(*) n from f group by 1, 2, 3) x;

  -- 13. Transfers: from and to each provider, prompts offered and taken, guard overrides by user.
  when 'transfers' then
    with f as (select * from private.report_scope(v_entity, q, array['transfer', 'prompt']))
    select jsonb_build_object(
      'rows', coalesce((select jsonb_agg(jsonb_build_object('location_id', x.loc, 'location', private.location_name(x.loc),
          'provider_id', x.pid, 'provider', private.provider_name(x.pid), 'out', x.o, 'in', x.i, 'guard_overridden', x.go) order by private.provider_name(x.pid))
        from (select loc, pid, sum(o) o, sum(i) i, sum(go) go from (
                select case when g then location_id end loc, provider_id pid, 1 o, 0 i, case when flag then 1 else 0 end go from f where fact = 'transfer'
                union all
                select case when g then location_id end, ref_id, 0, 1, 0 from f where fact = 'transfer') y group by 1, 2) x), '[]'::jsonb),
      'prompts', coalesce((select jsonb_agg(jsonb_build_object('prompt', x.tag, 'offered', x.n, 'taken', x.t)) from
        (select tag, count(*) n, count(*) filter (where flag) t from f where fact = 'prompt' group by tag) x), '[]'::jsonb),
      'by_user', coalesce((select jsonb_agg(jsonb_build_object('user_id', x.user_id, 'user', private.user_name(x.user_id), 'transfers', x.n, 'guard_overridden', x.go)
          order by x.go desc, x.n desc)
        from (select user_id, count(*) n, count(*) filter (where flag) go from f where fact = 'transfer' group by user_id) x), '[]'::jsonb))
    into r;

  -- 14. Display uptime: offline minutes per screen per day.
  when 'uptime' then
    with f as (select * from private.report_scope(v_entity, q, array['display_offline']))
    select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object('location_id', f.location_id, 'location', private.location_name(f.location_id),
        'display_id', f.ref_id, 'display', (select name from public.displays where id = f.ref_id), 'date', f.business_date,
        'offline_min', round(f.seconds / 60.0)) order by f.business_date desc, f.ref_id), '[]'::jsonb)) into r from f;

  -- 15. Bracket forecast against what happened: mean absolute error per provider.
  when 'forecast' then
    with f as (select * from private.report_scope(v_entity, q, array['forecast'])), s as (select * from f where f.extra ->> 'actual' is not null)
    select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object('location_id', x.loc, 'location', private.location_name(x.loc),
        'provider_id', x.provider_id, 'provider', private.provider_name(x.provider_id), 'split', x.k, 'brackets', x.n,
        'mae_points', round(x.mae, 1), 'mean_predicted', round(x.p, 0), 'mean_actual', round(x.a, 0))
        order by private.provider_name(x.provider_id), x.k), '[]'::jsonb)) into r
    from (select case when g then location_id end loc, provider_id, case when v_split = 'day' then business_date::text end k, count(*) n,
            avg(abs(least((extra ->> 'predicted')::numeric, 300) - least((extra ->> 'actual')::numeric, 300))) mae,
            avg(least((extra ->> 'predicted')::numeric, 300)) p, avg(least((extra ->> 'actual')::numeric, 300)) a
          from s group by 1, 2, 3) x;

  -- 16. Walked out: left without being served.
  when 'walked_out' then
    with f as (select * from private.report_scope(v_entity, q, array['lost'])), s as (select * from f where tag = 'walked_out')
    select jsonb_build_object(
      'rows', coalesce((select jsonb_agg(jsonb_build_object('location_id', x.loc, 'location', private.location_name(x.loc),
          'provider_id', x.provider_id, 'provider', private.provider_name(x.provider_id), 'hour', x.hour, 'n', x.n,
          'median_wait_min', private.r_min(x.med), 'mean_wait_min', private.r_min(x.mean)) order by private.provider_name(x.provider_id), x.hour)
        from (select case when g then location_id end loc, provider_id, hour, count(*) n,
                percentile_cont(0.5) within group (order by seconds) med, avg(seconds) mean from s group by 1, 2, 3) x), '[]'::jsonb),
      'total', (select count(*) from s))
    into r;
  else
    perform private.fail('invalid_value');
  end case;
  return r || jsonb_build_object('report', p_report, 'from', q ->> 'from', 'to', q ->> 'to');
end;
$$;

-- Every export is audited (04 §5.1); the export itself is built by the app from report_run.
create or replace function public.report_export_logged(p_client_event_id uuid, p_report text, p jsonb, p_rows int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('reports.export'); v_prior jsonb; q jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'report_export');
  if v_prior is not null then return v_prior; end if;
  q := private.report_params(p);
  perform private.audit(v_entity, 'reports.exported', 'report', left(p_report, 40),
    jsonb_build_object('from', q ->> 'from', 'to', q ->> 'to', 'location_ids', q -> 'location_ids', 'rows', p_rows,
      'filters', q - 'location_ids' - 'from' - 'to'), null);
  return private.receipt_put(v_entity, p_client_event_id, 'report_export', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- owner's Today
-- One page for a phone (04 §5.1): visits, median wait, median service per provider, hall
-- peak occupancy, walked out, top 3 discipline flags.
create or replace function public.today_summary(p_location_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); v_today date; v_tz text; v_day_start timestamptz; v_capture_4w numeric;
begin
  if not private.has_permission('reports.view') then perform private.fail('forbidden', 'reports.view'); end if;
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
        (select count(*)::int from public.queue_entries q where q.shift_id = s.id and q.closed_at is null and q.state in ('waiting', 'moved_back')) as waiting,
        private.provider_median(pv.id, p_location_id) as med30
      from public.shifts s join public.providers pv on pv.id = s.provider_id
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
          'median_min', (select private.r_min(percentile_cont(0.5) within group (order by seconds)) from f where fact = 'service' and flag and f.provider_id = s.provider_id),
          'mean_min', (select private.r_min(avg(seconds)) from f where fact = 'service' and flag and f.provider_id = s.provider_id),
          'median_30d_min', round(s.med30, 1), 'target_min', s.target_minutes, 'ends_at', s.ends_at,
          'projected_finish', greatest(now(), s.starts_at) + make_interval(secs => (s.waiting * coalesce(s.med30, s.target_minutes) * 60)::int),
          'over_minutes', greatest(0, round(extract(epoch from greatest(now(), s.starts_at)
              + make_interval(secs => (s.waiting * coalesce(s.med30, s.target_minutes) * 60)::int) - s.ends_at) / 60)))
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

-- Peak people in a hall today: a sweep over arrivals and first calls of its queues.
create or replace function private.hall_peak(p_hall uuid, p_date date)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  with q as (
    select qe.id, v.headcount, qe.entered_at,
      coalesce((select min(e.occurred_at) from public.events e where e.queue_entry_id = qe.id and e.kind in ('queue.called', 'queue.recalled')
                and e.reverses_event_id is null), qe.closed_at) as left_at
    from public.queue_entries qe join public.shifts s on s.id = qe.shift_id join public.visits v on v.id = qe.visit_id
    where s.hall_id = p_hall and s.business_date = p_date and qe.state <> 'undone' and qe.label is distinct from 'direct'
  ),
  steps as (
    select entered_at as at, headcount as d from q
    union all select left_at, -headcount from q where left_at is not null
  )
  select coalesce(max(running), 0)::int from (select sum(d) over (order by at, d) as running from steps) x
$$;

-- ---------------------------------------------------------------- live view
-- Read only (04 §4, ux-spec 10.11): occupancy, queues, pipelines, TVs, prompts and the
-- day's event log. Visitor names never appear; staff names follow private.user_name.
create or replace function public.live_view(p_location_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); v_today date; v_day_start timestamptz;
begin
  if not private.has_permission('live.view') then perform private.fail('forbidden', 'live.view'); end if;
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
            'starts_at', s.starts_at, 'ends_at', s.ends_at, 'waiting', w.n, 'median_min', round(m.med, 1),
            'projected_wait_min', round(w.n * coalesce(m.med, pv.target_minutes)),
            'projected_finish', greatest(now(), s.starts_at) + make_interval(secs => (w.n * coalesce(m.med, pv.target_minutes) * 60)::int),
            'over_minutes', greatest(0, round(extract(epoch from greatest(now(), s.starts_at)
                + make_interval(secs => (w.n * coalesce(m.med, pv.target_minutes) * 60)::int) - s.ends_at) / 60)),
            'tv', (select case when count(*) = 0 then null when bool_or(t.online) then 'online' else 'offline' end
                   from public.display_counters dc join tv t on t.id = dc.display_id where dc.counter_id = s.counter_id)) j
          from public.shifts s join public.providers pv on pv.id = s.provider_id
          cross join lateral (select count(*)::int n from open_q q where q.shift_id = s.id and q.st in ('waiting', 'moved_back')) w
          cross join lateral (select private.provider_median(pv.id, p_location_id) med) m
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

revoke all on function private.r_min(numeric), private.r_min(double precision), private.report_scope(uuid, jsonb, text[], int), private.report_params(jsonb),
  private.provider_name(uuid), private.counter_name(uuid), private.user_name(uuid), private.location_name(uuid), private.hall_peak(uuid, date)
  from public, anon, authenticated;
revoke all on function public.report_run(text, jsonb), public.report_export_logged(uuid, text, jsonb, int), public.today_summary(uuid), public.live_view(uuid)
  from public, anon;
grant execute on function public.report_run(text, jsonb), public.report_export_logged(uuid, text, jsonb, int), public.today_summary(uuid), public.live_view(uuid)
  to authenticated;
