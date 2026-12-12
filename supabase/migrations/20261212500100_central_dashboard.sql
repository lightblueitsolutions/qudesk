-- Central dashboard (D-0230): every location the user can see, side by side, for one
-- period (today, 7 days or 4 weeks) and the period just before it, in one call.
--
-- Every figure comes from the same derived facts as Today and the reports
-- (private.report_facts_range), so a number here always matches the report it summarises.
-- Each location's period counts back from its own business day, so two locations in
-- different time zones each show their own "today".
--
-- No names or phones leave this function except staff names on the discipline line,
-- which Today and the Data discipline report already show to the same permission.
create or replace function public.central_dashboard(p_period text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_entity();
  v_mine uuid[] := private.my_location_ids();
  v_days int := case p_period when 'today' then 1 when '7d' then 7 when '4w' then 28 end;
  v_locs jsonb := '[]';
  v_ws jsonb := '[]';
  l uuid;
  v_to date;
  v_from date;
  v_part jsonb;
begin
  if not private.has_permission('reports.view') then perform private.fail('forbidden', 'reports.view'); end if;
  if v_days is null then perform private.fail('invalid_range'); end if;
  if cardinality(v_mine) > 1 and not private.has_permission('reports.compare_locations') then
    perform private.fail('forbidden', 'reports.compare_locations');
  end if;

  foreach l in array v_mine[1:50] loop
    v_to := private.business_date(l);
    v_from := v_to - (v_days - 1);
    with f as materialized (
      select x.*, x.business_date >= v_from as cur
      from private.report_facts_range(v_entity, array[l], v_from - greatest(v_days, 7), v_to,
        array['visit', 'wait', 'service', 'served_visit', 'onward_any', 'lost', 'discipline', 'prompt', 'forecast']) x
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
      'served', (select count(*) from c where fact = 'served_visit'),
      'served_prev', (select count(*) from p where fact = 'served_visit'),
      'waits', (select count(*) from c where fact = 'wait'),
      'wait_median_min', (select private.r_min(percentile_cont(0.5) within group (order by seconds)) from c where fact = 'wait'),
      'wait_mean_min', (select private.r_min(avg(seconds)) from c where fact = 'wait'),
      'wait_p90_min', (select private.r_min(percentile_cont(0.9) within group (order by seconds)) from c where fact = 'wait'),
      'wait_median_prev_min', (select private.r_min(percentile_cont(0.5) within group (order by seconds)) from p where fact = 'wait'),
      'service_median_min', (select private.r_min(percentile_cont(0.5) within group (order by seconds)) from c where fact = 'service' and flag),
      'service_mean_min', (select private.r_min(avg(seconds)) from c where fact = 'service' and flag),
      'capture_pct', (select round(100.0 * count(*) filter (where fact = 'onward_any') / nullif(count(*) filter (where fact = 'served_visit'), 0), 1) from c),
      'capture_pct_prev', (select round(100.0 * count(*) filter (where fact = 'onward_any') / nullif(count(*) filter (where fact = 'served_visit'), 0), 1) from p),
      'walked_out', (select count(*) from c where fact = 'lost' and tag = 'walked_out'),
      'walked_out_prev', (select count(*) from p where fact = 'lost' and tag = 'walked_out'),
      'flags', (select coalesce(sum(n), 0) from fl),
      'flags_prev', (select count(*) from p where fact = 'discipline'),
      'flag_kinds', coalesce((select jsonb_object_agg(tag, n) from (select tag, sum(n)::int n from fl group by tag) k), '{}'),
      'top_flag', (select jsonb_build_object('user', private.user_name(top.user_id), 'n', top.n, 'kind', top.kind) from top),
      'prompts', (select count(*) from c where fact = 'prompt'),
      'overrun_prompts', (select count(*) from c where fact = 'prompt' and tag = 'overrun'),
      'forecast_error_pts', (select round(avg(abs(least((extra ->> 'predicted')::numeric, 300) - least((extra ->> 'actual')::numeric, 300))), 1)
                             from c where fact = 'forecast' and extra ->> 'actual' is not null),
      'waiting_now', (select count(*) from public.queue_entries q
                      where q.location_id = l and q.closed_at is null
                        and private.effective_state(q.state, q.last_called_at) in ('waiting', 'moved_back')),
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

  return jsonb_build_object('period', p_period, 'days', v_days, 'now', now(), 'locations', v_locs);
end;
$$;

revoke all on function public.central_dashboard(text) from public, anon;
grant execute on function public.central_dashboard(text) to authenticated;
