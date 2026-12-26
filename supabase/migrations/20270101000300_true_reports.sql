-- Reports, Today, Live view and the central dashboard read the facts of 20270101000100 (D-0320 to D-0327).
-- What changed: a filter a report cannot follow is refused; each branch counts a named period from its own business day; report 5 is
-- about the shift; report 15 compares expected and actual check-ins for each hour; "Left out" counts each service once; branch
-- totals count a visit once; the central dashboard hands out every branch; report 11 shows how often the printed codes were scanned.

create or replace function private.report_params(p jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_mine uuid[] := private.my_locations_with('monitoring');
  v_locs uuid[];
  v_from date;
  v_to date;
  v_named boolean := p ? 'period' and p ->> 'period' <> 'custom';
  v_back int;
begin
  -- Any report, or Today (D-0151); public.report_run checks the one report.
  if not (private.has_permission('reports.view') or exists (select 1 from unnest(private.my_permissions()) k where k like 'reports.%.view')) then
    perform private.fail('forbidden', 'reports.view');
  end if;
  v_locs := array(select x::uuid from jsonb_array_elements_text(coalesce(p -> 'location_ids', '[]'::jsonb)) x where x::uuid = any (v_mine));
  if cardinality(v_locs) = 0 then perform private.fail('location_forbidden'); end if;
  if cardinality(v_locs) > 1 and not private.has_permission('reports.compare_locations') then perform private.fail('forbidden', 'reports.compare_locations'); end if;
  if v_named then
    v_back := case p ->> 'period' when 'today' then 0 when '7d' then 6 when '4w' then 27 when '3m' then 91 end;
    if v_back is null then perform private.fail('invalid_range'); end if;
  else
    begin v_from := (p ->> 'from')::date; v_to := (p ->> 'to')::date; exception when others then perform private.fail('invalid_range'); end;
    if v_from is null or v_to is null or v_to < v_from or v_to - v_from > 369 then perform private.fail('invalid_range'); end if;
  end if;
  -- `ranges`: a named period counts back from each location's own business day (04 5.1 Periods).
  return (select p || jsonb_build_object('location_ids', to_jsonb(v_locs), 'from', min(x.f), 'to', max(x.t),
      'ranges', jsonb_agg(jsonb_build_object('location_id', x.loc, 'from', x.f, 'to', x.t)))
    from (select y.loc, coalesce(v_from, y.today - v_back) as f, coalesce(v_to, y.today) as t
          from (select u as loc, case when v_named then private.business_date(u) end as today from unnest(v_locs) u) y) x);
end;
$$;

create or replace function private.report_scope(p_entity uuid, p jsonb, p_facts text[], p_shift integer default 0)
returns setof public.report_facts language plpgsql stable security definer set search_path = '' as $$
declare
  v_days int[] := array(select x::int from jsonb_array_elements_text(coalesce(p -> 'weekdays', '[]'::jsonb)) x);
  v_hours int[] := array(select x::int from jsonb_array_elements_text(coalesce(p -> 'hours', '[]'::jsonb)) x);
  v_provider uuid := nullif(p ->> 'provider_id', '')::uuid;
  v_counter uuid := nullif(p ->> 'counter_id', '')::uuid;
  v_user uuid := nullif(p ->> 'user_id', '')::uuid;
  v_from date;
  v_to date;
  v_len int;
  v_locs uuid[];
begin
  for v_from, v_to, v_locs in select x."from", x."to", array_agg(x."location_id") from jsonb_to_recordset(p -> 'ranges') x("location_id" uuid, "from" date, "to" date) group by 1, 2 loop
    -- p_shift = 1 reads the period just before (trends).
    if p_shift = 1 then v_len := v_to - v_from + 1; v_from := v_from - v_len; v_to := v_to - v_len; end if;
    return query
      select f.* from private.report_facts_range(p_entity, v_locs, v_from, v_to, p_facts) f
      where (v_provider is null or f.provider_id = v_provider or (f.fact = 'transfer' and f.ref_id = v_provider))
        and (v_counter is null or f.counter_id = v_counter)
        and (v_user is null or f.user_id = v_user)
        and (cardinality(v_days) = 0 or f.weekday is null or f.weekday = any (v_days))
        and (cardinality(v_hours) = 0 or f.hour is null or f.hour = any (v_hours));
  end loop;
end;
$$;

create or replace function private.report_run_body(p_report text, p jsonb)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = ''
as $$
declare
  v_entity uuid := private.require_entity();
  q jsonb := private.report_params(p);
  g boolean := coalesce((p ->> 'group_by_location')::boolean, false);
  v_split text := coalesce(p ->> 'split', 'none');
  v_provider uuid := nullif(p ->> 'provider_id', '')::uuid;
  r jsonb;
begin
  -- A filter the report has no figures for is refused: an empty answer would read as "nothing happened".
  if (v_provider is not null and p_report in ('discipline', 'pipeline', 'uptime')) or (jsonb_array_length(coalesce(p -> 'hours', '[]')) > 0 and p_report = 'uptime') then
    perform private.fail('filter_not_supported');
  end if;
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

  -- 5. Arrival against the shift: before it began, during it, or after it ended.
  when 'arrival' then
    with f as (select * from private.report_scope(v_entity, q, array['booking'])), s as (select * from f where flag)
    select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object(
        'location_id', x.loc, 'location', private.location_name(x.loc), 'provider_id', x.provider_id, 'provider', private.provider_name(x.provider_id),
        'arrived', x.n, 'before', x.b, 'during', x.d, 'after', x.a, 'during_pct', round(100.0 * x.d / nullif(x.n, 0), 1),
        'median_from_start_min', private.r_min(x.med), 'mean_from_start_min', private.r_min(x.mean))
        order by private.location_name(x.loc), private.provider_name(x.provider_id)), '[]'::jsonb)) into r
    from (select case when g then location_id end loc, provider_id, count(*) n, count(*) filter (where extra ->> 'came' = 'before') b,
            count(*) filter (where extra ->> 'came' = 'during') d, count(*) filter (where extra ->> 'came' = 'after') a,
            percentile_cont(0.5) within group (order by (extra ->> 'from_start')::numeric) med, avg((extra ->> 'from_start')::numeric) mean
          from s group by 1, 2) x;

  -- 6. Service time: per provider; split by day, weekday or hour; against target. Each service is in one row: counted, or left out.
  when 'service' then
    with f as (select * from private.report_scope(v_entity, q, array['service']))
    select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object(
        'location_id', x.loc, 'location', private.location_name(x.loc), 'provider_id', x.provider_id, 'provider', private.provider_name(x.provider_id),
        'split', x.k, 'n', x.n, 'median_min', private.r_min(x.med), 'mean_min', private.r_min(x.mean),
        'target_min', (select target_minutes from public.providers where id = x.provider_id), 'excluded', x.out)
        order by private.location_name(x.loc), private.provider_name(x.provider_id), length(x.k), x.k), '[]'::jsonb)) into r
    from (select case when g then location_id end loc, provider_id,
            case v_split when 'day' then business_date::text when 'weekday' then weekday::text when 'hour' then hour::text else null end k,
            count(*) filter (where flag) n, percentile_cont(0.5) within group (order by seconds) filter (where flag) med, avg(seconds) filter (where flag) mean,
            count(*) filter (where not flag) out
          from f group by 1, 2, 3) x;

  -- 7. Wait time: per provider and hour; median, 90th percentile.
  when 'wait' then
    with f as (select * from private.report_scope(v_entity, q, array['wait']))
    select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object(
        'location_id', x.loc, 'location', private.location_name(x.loc), 'provider_id', x.provider_id, 'provider', private.provider_name(x.provider_id),
        'split', x.k, 'n', x.n, 'median_min', private.r_min(x.med), 'mean_min', private.r_min(x.mean), 'p90_min', private.r_min(x.p90))
        order by private.location_name(x.loc), private.provider_name(x.provider_id), length(x.k), x.k), '[]'::jsonb)) into r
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
        'median_min', private.r_min(x.med), 'mean_min', private.r_min(x.mean), 'p90_min', private.r_min(x.p90)) order by private.location_name(x.loc), length(x.k), x.k), '[]'::jsonb)) into r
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
        order by private.location_name(x.loc), (select name from public.pipelines where id = x.ref_id)), '[]'::jsonb)) into r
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
        order by private.location_name(x.loc), private.provider_name(x.provider_id), x.d), '[]'::jsonb)) into r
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
        'show_pct', round(100.0 * s.showed / nullif(s.n, 0), 1)) order by private.location_name(s.loc), s.n desc), '[]'::jsonb)) into r from s;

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
          'provider_id', x.pid, 'provider', private.provider_name(x.pid), 'out', x.o, 'in', x.i, 'guard_overridden', x.go) order by private.location_name(x.loc), private.provider_name(x.pid))
        from (select loc, pid, sum(o) o, sum(i) i, sum(go) go from (
                select case when g then location_id end loc, provider_id pid, 1 o, 0 i, case when flag then 1 else 0 end go from f where fact = 'transfer'
                union all
                select case when g then location_id end, ref_id, 0, 1, 0 from f where fact = 'transfer') y
              where v_provider is null or pid = v_provider group by 1, 2) x), '[]'::jsonb),
      -- A suggestion belongs to a counter or a waiting area, not to one provider: with that filter there is nothing to show.
      'prompts', case when v_provider is null then coalesce((select jsonb_agg(jsonb_build_object('prompt', x.tag, 'offered', x.n, 'taken', x.t) order by x.tag) from
        (select tag, count(*) n, count(*) filter (where flag) t from f where fact = 'prompt' group by tag) x), '[]'::jsonb) end,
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

  -- 15. Expected against actual check-ins, for each clock hour of the days with a forecast.
  when 'forecast' then
    with f as (select f.*, (f.extra ->> 'expected')::numeric e, (f.extra ->> 'actual')::numeric a from private.report_scope(v_entity, q, array['arrivals']) f)
    select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object('location_id', x.loc, 'location', private.location_name(x.loc),
        'provider_id', x.provider_id, 'provider', private.provider_name(x.provider_id), 'split', x.k, 'hours', x.n,
        'expected', round(x.e, 1), 'actual', x.a, 'error_per_hour', round(x.err, 1))
        order by private.location_name(x.loc), private.provider_name(x.provider_id), length(x.k), x.k), '[]'::jsonb),
      'since', (select min(af.business_date) from public.arrival_forecasts af where af.location_id in (select y::uuid from jsonb_array_elements_text(q -> 'location_ids') y))) into r
    from (select case when g then location_id end loc, provider_id, case v_split when 'day' then business_date::text when 'hour' then hour::text end k, count(*) n,
            sum(f.e) e, sum(f.a) a, avg(abs(f.e - f.a)) err
          from f group by 1, 2, 3) x;

  -- 16. Walked out: left without being served. `timed`: of how many we know when they left.
  when 'walked_out' then
    with f as (select * from private.report_scope(v_entity, q, array['lost'])), s as (select * from f where tag = 'walked_out')
    select jsonb_build_object(
      'rows', coalesce((select jsonb_agg(jsonb_build_object('location_id', x.loc, 'location', private.location_name(x.loc),
          'provider_id', x.provider_id, 'provider', private.provider_name(x.provider_id), 'hour', x.hour, 'n', x.n, 'timed', x.timed,
          'median_wait_min', private.r_min(x.med), 'mean_wait_min', private.r_min(x.mean)) order by private.location_name(x.loc), private.provider_name(x.provider_id), x.hour)
        from (select case when g then location_id end loc, provider_id, hour, count(*) n, count(seconds) timed,
                percentile_cont(0.5) within group (order by seconds) med, avg(seconds) mean from s group by 1, 2, 3) x), '[]'::jsonb),
      'total', (select count(*) from s))
    into r;
  else
    perform private.fail('invalid_value');
  end case;
  -- `updating`: days that were corrected and are not counted again yet (D-0324).
  return r || jsonb_build_object('report', p_report, 'from', q ->> 'from', 'to', q ->> 'to', 'updating', private.days_updating(q -> 'ranges'));
end;
$$;

create or replace function public.report_run(p_report text, p jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r jsonb; q jsonb;
begin
  if not exists (select 1 from public.permission_catalogue c where c.key = 'reports.' || left(coalesce(p_report, ''), 40) || '.view') then
    perform private.fail('invalid_value', 'report');
  end if;
  if not private.has_permission('reports.' || left(coalesce(p_report, ''), 40) || '.view') then
    perform private.fail('forbidden', 'reports.view');
  end if;
  r := private.report_run_body(p_report, p);
  -- Report 11 also says how often the printed code was scanned, per branch. Scans know a branch and a day, nothing else.
  if p_report = 'source' and nullif(p ->> 'provider_id', '') is null and jsonb_array_length(coalesce(p -> 'hours', '[]')) = 0 then
    q := private.report_params(p);
    r := r || jsonb_build_object('scans', (select jsonb_agg(jsonb_build_object('location_id', x."location_id", 'location', private.location_name(x."location_id"), 'scans',
        (select coalesce(sum(s.scans), 0) from public.qr_scans s where s.location_id = x."location_id" and s.business_date between x."from" and x."to"
          and (jsonb_array_length(coalesce(p -> 'weekdays', '[]')) = 0 or p -> 'weekdays' @> to_jsonb(extract(isodow from s.business_date)::int))))
        order by private.location_name(x."location_id"))
      from jsonb_to_recordset(q -> 'ranges') x("location_id" uuid, "from" date, "to" date)));
  end if;
  return r;
end;
$$;

create or replace function public.today_summary(p_location_id uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('reports.view'); v_today date; v_tz text; v_day_start timestamptz; v_day_end timestamptz; v_capture_4w numeric;
begin
  perform private.require_location(p_location_id);
  v_today := private.business_date(p_location_id);
  v_tz := private.location_tz(p_location_id);
  v_day_start := private.day_start_at(p_location_id, v_today);
  v_day_end := private.day_start_at(p_location_id, v_today + 1);
  select round(100.0 * count(*) filter (where fact = 'onward_any' and flag) / nullif(count(*) filter (where fact = 'served_visit' and flag), 0), 1) into v_capture_4w
  from private.report_facts_range(v_entity, array[p_location_id], v_today - 28, v_today - 1, array['served_visit', 'onward_any']);
  return (
    with f as (select * from private.facts_for_day(p_location_id, v_today)),
    shifts as (
      select x.*, case when x.waiting > 0 then x.finish end as projected, case when x.waiting > 0 then greatest(0, round(extract(epoch from x.finish - x.ends_at) / 60)) else 0 end as over
      from (
        select s.*, pv.name as provider, pv.target_minutes, w.n as waiting, tt.minutes as typical, tt.source as typical_source, tt.median_30,
          exists (select 1 from public.queue_entries q where q.queue_id = s.queue_id and q.shift_id = s.id and q.closed_at is null and q.state = 'called') as serving,
          greatest(now(), s.starts_at) + make_interval(secs => (w.n * tt.minutes * 60)::int) as finish
        from public.shifts s join public.providers pv on pv.id = s.provider_id
        cross join lateral private.typical_time(pv.id, p_location_id) tt
        cross join lateral (select private.waiting_ahead(s.queue_id, null, s.id) as n) w
        where s.location_id = p_location_id and s.business_date = v_today and s.status = 'active') x
    ),
    -- One line for each provider, however many shifts: the figures of the day, beside the shift that runs or has somebody left, else the next, else the last.
    on_shift as (
      select distinct on (s.provider_id) s.*, y.waiting as all_waiting, y.serving as any_serving, y.projected as last_projected, y.over as most_over
      from shifts s join (select provider_id, sum(waiting)::int as waiting, bool_or(serving) as serving, max(projected) as projected, max(over) as over from shifts group by 1) y
        on y.provider_id = s.provider_id
      order by s.provider_id, (s.waiting > 0 or s.serving or (s.starts_at <= now() and s.ends_at > now())) desc, s.ends_at > now() desc,
        case when s.ends_at > now() then s.starts_at end, s.ends_at desc
    ),
    -- Whom we expect in each clock hour: as written down before the shift, or as it looks now for a shift still to come.
    due as (
      select a.provider_id, a.hour_start at time zone v_tz as h, sum(a.booked + a.walk_ins) as n from (
        select af.provider_id, af.hour_start, af.booked, af.walk_ins from public.arrival_forecasts af
        where af.location_id = p_location_id and af.business_date = v_today and exists (select 1 from public.shifts s where s.id = af.shift_id and s.status = 'active')
        union all
        select s.provider_id, x.hour_start, x.booked, x.walk_ins from shifts s cross join lateral private.expected_arrivals(s.id) x
        where s.starts_at > now() and not exists (select 1 from public.arrival_forecasts af where af.shift_id = s.id and af.hour_start + interval '1 hour' > s.starts_at)) a
      group by 1, 2),
    -- Who came: compared are the same people as in report 15. The others came for somebody without a forecast, or only for a job.
    came as (select date_trunc('hour', v.checked_in_at at time zone v_tz) as h, count(*) filter (where c.yes)::int as n, count(*) filter (where not c.yes)::int as others
             from public.visits v
             cross join lateral (select not exists (select 1 from due) or coalesce(v.first_provider_id in (select due.provider_id from due), false) as yes) c
             where v.location_id = p_location_id and v.business_date = v_today and v.status <> 'undone' group by 1)
    select jsonb_build_object(
      'date', v_today, 'now', now(), 'time_zone', v_tz,
      'visits', (select count(*) from f where fact = 'visit'),
      'visits_last_week', (select count(*) from public.visits v where v.location_id = p_location_id and v.business_date = v_today - 7
                             and v.status <> 'undone' and v.checked_in_at < now() - interval '7 days'),
      'served', (select count(*) from f where fact = 'served_visit' and flag),
      'waiting', private.waiting_now(p_location_id),
      'most_waiting', (select jsonb_build_object('provider', provider, 'n', all_waiting) from on_shift where all_waiting > 0 order by all_waiting desc, provider limit 1),
      'median_wait_min', (select private.r_min(percentile_cont(0.5) within group (order by seconds)) from f where fact = 'wait'),
      'mean_wait_min', (select private.r_min(avg(seconds)) from f where fact = 'wait'),
      'p90_wait_min', (select private.r_min(percentile_cont(0.9) within group (order by seconds)) from f where fact = 'wait'),
      'capture_pct', (select round(100.0 * count(*) filter (where fact = 'onward_any' and flag) / nullif(count(*) filter (where fact = 'served_visit' and flag), 0), 1) from f),
      'capture_pct_4w', v_capture_4w,
      'walked_out', (select count(*) from f where fact = 'lost' and tag = 'walked_out'),
      'walked_out_longest_min', (select private.r_min(max(seconds)) from f where fact = 'lost' and tag = 'walked_out'),
      'providers', coalesce((select jsonb_agg(jsonb_build_object('provider_id', s.provider_id, 'provider', s.provider, 'counter', private.counter_name(s.counter_id),
          'served', (select count(*) from f where fact = 'served_visit' and f.provider_id = s.provider_id),
          'waiting', s.all_waiting, 'serving', s.any_serving,
          'median_min', (select private.r_min(percentile_cont(0.5) within group (order by seconds)) from f where fact = 'service' and flag and f.provider_id = s.provider_id),
          'mean_min', (select private.r_min(avg(seconds)) from f where fact = 'service' and flag and f.provider_id = s.provider_id),
          'median_30d_min', round(s.median_30, 1), 'typical_min', round(s.typical, 1)::float, 'typical_source', s.typical_source, 'target_min', s.target_minutes, 'ends_at', s.ends_at,
          'projected_finish', s.last_projected, 'over_minutes', s.most_over)
          order by s.provider, s.provider_id) from on_shift s), '[]'::jsonb),
      'hours', coalesce((select jsonb_agg(jsonb_build_object('start', x.h at time zone v_tz, 'actual', coalesce(x.actual, 0), 'others', coalesce(x.others, 0),
          'expected', round(coalesce(x.expected, case when exists (select 1 from due) then 0 end), 1)) order by x.h)
        from (select coalesce(came.h, e.h) as h, came.n as actual, came.others, e.n as expected
              from came full join (select due.h, sum(due.n) as n from due group by 1) e on e.h = came.h) x), '[]'::jsonb),
      'half_hours', '[]'::jsonb, -- read by the website before this release
      'halls', coalesce((select jsonb_agg(jsonb_build_object('hall_id', h.id, 'hall', h.name, 'seats', h.seats, 'now', private.hall_occupied(h.id),
          'peak', private.hall_peak(h.id, v_today)) order by h.name)
        from public.halls h where h.location_id = p_location_id and h.deleted_at is null), '[]'::jsonb),
      'flags', coalesce((select jsonb_agg(jsonb_build_object('user_id', x.user_id, 'user', private.user_name(x.user_id), 'counter', private.counter_name(x.counter_id),
          'n', x.n, 'kinds', x.kinds) order by x.n desc)
        from (select user_id, max(counter_id::text)::uuid counter_id, sum(c)::int n, jsonb_object_agg(tag, c) kinds from (
                select user_id, counter_id, tag, count(*) c from f where fact = 'discipline' group by 1, 2, 3) y
              group by user_id order by sum(c) desc limit 3) x), '[]'::jsonb),
      'prompts', coalesce((select jsonb_agg(jsonb_build_object('at', x.at, 'prompt', x.prompt) order by x.at desc)
        from private.prompts_between(p_location_id, v_day_start, v_day_end) x), '[]'::jsonb),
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

create or replace function public.live_view(p_location_id uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('live.view'); v_today date; v_day_start timestamptz; v_day_end timestamptz;
begin
  perform private.require_location(p_location_id);
  v_today := private.business_date(p_location_id);
  v_day_start := private.day_start_at(p_location_id, v_today);
  v_day_end := private.day_start_at(p_location_id, v_today + 1);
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
      'waiting', private.waiting_now(p_location_id),
      'in_service', (select count(*) from open_q where st in ('called', 'in_service')),
      'pipeline_open', (select count(*) from public.pipeline_orders o where o.location_id = p_location_id and o.status = 'open'),
      'pipeline_ready', (select count(*) from public.pipeline_orders o where o.location_id = p_location_id and o.status = 'open' and o.ready_at is not null),
      'tvs_online', (select count(*) from tv where online), 'tvs', (select count(*) from tv),
      'last_heartbeat', (select max(last_heartbeat_at) from tv),
      'prompts', (select count(*) from private.prompts_between(p_location_id, v_day_start, v_day_end)),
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

-- The old form took no `p_offset`; a call without it means the same as before.
drop function public.central_dashboard(text);
create function public.central_dashboard(p_period text, p_offset int default 0)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = ''
as $$
declare
  v_entity uuid := private.require_entity();
  v_mine uuid[] := array(select x from unnest(private.my_locations_with('monitoring')) x order by x);
  v_days int := case p_period when 'today' then 1 when '7d' then 7 when '4w' then 28 end;
  v_locs jsonb := '[]';
  v_ws jsonb := '[]';
  l uuid;
  v_to date;
  v_from date;
  v_part jsonb;
  v_next int := p_offset;
  v_began timestamptz := clock_timestamp();
begin
  if not private.has_permission('reports.view') then perform private.fail('forbidden', 'reports.view'); end if;
  if v_days is null then perform private.fail('invalid_range'); end if;
  if p_offset is null or p_offset < 0 then perform private.fail('invalid_value'); end if;
  if cardinality(v_mine) > 1 and not private.has_permission('reports.compare_locations') then
    perform private.fail('forbidden', 'reports.compare_locations');
  end if;

  -- 50 branches in one answer, fewer when they are busy ones and 3 seconds are over; the page asks again from `next` until it has them all.
  foreach l in array v_mine[p_offset + 1 : p_offset + 50] loop
    exit when v_next > p_offset and clock_timestamp() > v_began + interval '3 seconds';
    v_next := v_next + 1;
    v_to := private.business_date(l);
    v_from := v_to - (v_days - 1);
    with f as materialized (
      select x.*, x.business_date >= v_from as cur
      from private.report_facts_range(v_entity, array[l], v_from - greatest(v_days, 7), v_to,
        array['visit', 'wait', 'service', 'served_visit', 'onward_any', 'lost', 'discipline', 'prompt', 'arrivals']) x
    ),
    c as (select * from f where cur),
    -- The period before: the same weekday last week for today, else the same length just before.
    p as (select * from f where not cur and (v_days > 1 or business_date = v_to - 7) and business_date >= v_from - v_days * case when v_days = 1 then 7 else 1 end),
    fl as (select user_id, tag, count(*) n from c where fact = 'discipline' group by 1, 2),
    top as (
      select user_id, sum(n)::int n, (array_agg(tag order by n desc, tag))[1] kind from fl group by user_id order by sum(n) desc, user_id limit 1
    ),
    tv as (
      select d.last_heartbeat_at > now() - interval '90 seconds' as online from public.displays d
      where d.location_id = l and d.deleted_at is null and d.paired_at is not null
    )
    select jsonb_build_object(
      'location_id', l, 'from', v_from, 'to', v_to,
      'visits', (select count(*) from c where fact = 'visit'),
      'visits_prev', (select count(*) from p where fact = 'visit'),
      'served', (select count(*) from c where fact = 'served_visit' and flag),
      'served_prev', (select count(*) from p where fact = 'served_visit' and flag),
      'waits', (select count(*) from c where fact = 'wait'),
      'wait_median_min', (select private.r_min(percentile_cont(0.5) within group (order by seconds)) from c where fact = 'wait'),
      'wait_mean_min', (select private.r_min(avg(seconds)) from c where fact = 'wait'),
      'wait_p90_min', (select private.r_min(percentile_cont(0.9) within group (order by seconds)) from c where fact = 'wait'),
      'wait_median_prev_min', (select private.r_min(percentile_cont(0.5) within group (order by seconds)) from p where fact = 'wait'),
      'service_median_min', (select private.r_min(percentile_cont(0.5) within group (order by seconds)) from c where fact = 'service' and flag),
      'service_mean_min', (select private.r_min(avg(seconds)) from c where fact = 'service' and flag),
      'capture_pct', (select round(100.0 * count(*) filter (where fact = 'onward_any' and flag) / nullif(count(*) filter (where fact = 'served_visit' and flag), 0), 1) from c),
      'capture_pct_prev', (select round(100.0 * count(*) filter (where fact = 'onward_any' and flag) / nullif(count(*) filter (where fact = 'served_visit' and flag), 0), 1) from p),
      'onward', (select count(*) from c where fact = 'onward_any' and flag),
      'onward_prev', (select count(*) from p where fact = 'onward_any' and flag),
      'walked_out', (select count(*) from c where fact = 'lost' and tag = 'walked_out'),
      'walked_out_prev', (select count(*) from p where fact = 'lost' and tag = 'walked_out'),
      'flags', (select coalesce(sum(n), 0) from fl),
      'flags_prev', (select count(*) from p where fact = 'discipline'),
      'flag_kinds', coalesce((select jsonb_object_agg(tag, n) from (select tag, sum(n)::int n from fl group by tag) k), '{}'),
      'top_flag', (select jsonb_build_object('user', private.user_name(top.user_id), 'n', top.n, 'kind', top.kind) from top),
      'prompts', (select count(*) from c where fact = 'prompt'),
      'overrun_prompts', (select count(*) from c where fact = 'prompt' and tag = 'overrun'),
      'forecast_error_pts', null, -- read by the website before this release
      'forecast_hours', (select count(*) from c where fact = 'arrivals'),
      'forecast_error', (select round(avg(abs((extra ->> 'expected')::numeric - (extra ->> 'actual')::numeric)), 1) from c where fact = 'arrivals'),
      'forecast_actual', (select round(avg((extra ->> 'actual')::numeric), 1) from c where fact = 'arrivals'),
      'waiting_now', private.waiting_now(l),
      'tvs', (select count(*) from tv), 'tvs_online', (select count(*) from tv where online),
      'daily', coalesce((select jsonb_agg(jsonb_build_object('date', d.day, 'visits', d.visits, 'wait_median_min', d.med) order by d.day)
        from (select g.day::date as day,
                (select count(*) from c where fact = 'visit' and business_date = g.day::date) visits,
                (select private.r_min(percentile_cont(0.5) within group (order by seconds)) from c where fact = 'wait' and business_date = g.day::date) med
              from generate_series(v_from, v_to, interval '1 day') g(day)) d), '[]'),
      'workspaces', coalesce((select jsonb_agg(jsonb_build_object('counter_id', w.counter_id, 'name', cn.name, 'type', cn.type,
            'n', w.n, 'median_min', w.med, 'mean_min', w.mean) order by cn.name)
        from (select counter_id, count(*) n, private.r_min(percentile_cont(0.5) within group (order by seconds)) med, private.r_min(avg(seconds)) mean
              from c where fact = 'wait' and counter_id is not null group by counter_id) w
        join public.counters cn on cn.id = w.counter_id), '[]')
    ) into v_part;
    v_locs := v_locs || jsonb_build_array(v_part);
  end loop;

  return jsonb_build_object('period', p_period, 'days', v_days, 'now', now(), 'locations', v_locs, 'total', cardinality(v_mine),
    'next', case when cardinality(v_mine) > v_next then v_next end);
end;
$$;
revoke all on function public.central_dashboard(text, int) from public, anon;
grant execute on function public.central_dashboard(text, int) to authenticated;
