-- The audit trail as a file (07 §3.8), corrections on the live log (03 §18), and the bookings of each public link (ux-spec §10.15).

-- One reading of the audit trail for the page and the file, so both always show the same lines.
create or replace function private.audit_lines(p_entity uuid, p_filters jsonb, p_limit integer, p_offset integer)
returns table (rn bigint, id bigint, created_at timestamptz, actor_user_id uuid, actor_display_name text, actor_kind text, action text,
  resource_type text, resource_id text, location_id uuid, diff jsonb, ip_address text)
language plpgsql
stable security definer
set search_path to ''
as $function$
#variable_conflict use_column
declare
  v_super boolean := private.is_super_admin();
  v_locs uuid[] := private.my_location_ids();
  v_from timestamptz := nullif(p_filters ->> 'from', '')::timestamptz;
  v_to timestamptz := nullif(p_filters ->> 'to', '')::timestamptz;
  v_action text := nullif(p_filters ->> 'action', '');
  v_rtype text := nullif(p_filters ->> 'resource_type', '');
  v_rid text := nullif(p_filters ->> 'resource_id', '');
  v_actor uuid := nullif(p_filters ->> 'actor_user_id', '')::uuid;
  v_about uuid := nullif(p_filters ->> 'about_user', '')::uuid;
  v_loc uuid := nullif(p_filters ->> 'location_id', '')::uuid;
begin
  return query
    select row_number() over (order by a.created_at desc, a.id desc), a.id, a.created_at, a.actor_user_id, a.actor_display_name, a.actor_kind, a.action,
      a.resource_type, a.resource_id, a.location_id, a.diff, a.ip_address::text
    from public.audit_logs a
    where a.entity_id = p_entity
      and (a.location_id is null or v_super or a.location_id = any (v_locs))
      and (v_from is null or a.created_at >= v_from)
      and (v_to is null or a.created_at < v_to)
      and (v_action is null or a.action = v_action)
      and (v_rtype is null or a.resource_type = v_rtype)
      and (v_rid is null or a.resource_id = v_rid)
      and (v_actor is null or a.actor_user_id = v_actor)
      and (v_about is null or a.actor_user_id = v_about or (a.resource_type = 'user' and a.resource_id = v_about::text))
      and (v_loc is null or a.location_id = v_loc)
    order by a.created_at desc, a.id desc
    limit p_limit offset p_offset;
end;
$function$;
revoke all on function private.audit_lines(uuid, jsonb, integer, integer) from public;

create or replace function public.audit_search(p_filters jsonb, p_page integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := private.require_permission('audit.view');
  v_page int := greatest(coalesce(p_page, 1), 1);
  v_rows jsonb;
  v_more boolean;
begin
  select coalesce(jsonb_agg(to_jsonb(h) - 'rn' - 'entity_id' order by h.rn) filter (where h.rn <= 100), '[]'), count(*) > 100
  into v_rows, v_more
  from private.audit_lines(v_entity, p_filters, 101, (v_page - 1) * 100) h;

  perform private.audit(v_entity, 'audit.searched', 'audit_log', null, jsonb_build_object('filters', p_filters, 'page', v_page));
  return jsonb_build_object('rows', v_rows, 'has_more', v_more, 'page', v_page);
end;
$function$;

/** Every line that matches, as one file. More than 10,000 is refused and not cut: a trail with a hidden end proves nothing. */
create or replace function public.audit_export(p_filters jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare v_entity uuid := private.require_permission('audit.view'); v_rows jsonb; v_n int;
begin
  perform private.require_permission('audit.export');
  select coalesce(jsonb_agg(to_jsonb(h) - 'rn' order by h.rn), '[]'), count(*) into v_rows, v_n
  from private.audit_lines(v_entity, coalesce(p_filters, '{}'), 10001, 0) h;
  if v_n > 10000 then perform private.fail('export_too_long'); end if;
  perform private.audit(v_entity, 'audit.exported', 'audit_log', null, jsonb_build_object('filters', p_filters, 'rows', v_n));
  return jsonb_build_object('rows', v_rows);
end;
$function$;
revoke all on function public.audit_export(jsonb) from public, anon;
grant execute on function public.audit_export(jsonb) to authenticated;

/** An action that private.reverse_event knows how to take back and that still stands. Whether later steps are in the way is known only when it is tried. */
create or replace function private.can_be_corrected(e public.events)
returns boolean
language sql
stable security definer
set search_path to ''
as $function$
  select e.reverses_event_id is null
    and (e.kind in ('visit.checked_in', 'visit.walk_in', 'visit.direct', 'visit.otc', 'visit.headcount_set', 'visit.checked_out', 'tag.set', 'tag.removed', 'touch.tapped')
      or (e.data ? 'before' and e.queue_entry_id is not null) or (e.data ? 'order_before' and e.pipeline_order_id is not null))
    and not exists (select 1 from public.events r where r.reverses_event_id = e.id)
$function$;
revoke all on function private.can_be_corrected(public.events) from public;

create or replace function public.live_view(p_location_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('live.view'); v_today date; v_day_start timestamptz; v_day_end timestamptz;
  v_may_correct boolean := private.allowed_at('events.correct', p_location_id);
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
          'token', private.token_text(v.entity_id, v.token_series, v.token_number),
          'counter', private.counter_name(e.counter_id), 'by', private.user_name(e.actor_user_id),
          'provider', private.provider_name(coalesce((e.data ->> 'provider_id')::uuid, null)), 'undone', e.reverses_event_id is not null, 'correctable', v_may_correct and private.can_be_corrected(e))
          order by e.occurred_at desc, e.seq desc)
        from (select * from public.events e where e.location_id = p_location_id and e.occurred_at >= v_day_start and e.occurred_at <= now()
              order by e.occurred_at desc, e.seq desc limit 50) e
        left join public.visits v on v.id = e.visit_id), '[]'::jsonb)
  ));
end;
$function$;

/** How many {booking_plural} each public link of a {location} brought this month: made this month on its clock, without the cancelled and the moved. */
create or replace function public.booking_link_counts(p_location_id uuid)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $function$
declare v_entity uuid := private.require_any_permission(array['booking_links.view', 'booking_links.manage']); v_from timestamptz;
begin
  perform private.require_location(p_location_id);
  v_from := date_trunc('month', private.business_date(p_location_id)::timestamp) at time zone private.location_tz(p_location_id);
  -- A moved booking is a new row: it counts for the month in which the first one was made.
  return coalesce((with recursive chain as (
    select b.booking_link_id as link, b.created_at, b.moved_from_booking_id as before from public.booking_links l join public.bookings b on b.booking_link_id = l.id
    where l.entity_id = v_entity and l.location_id = p_location_id and l.deleted_at is null
      and b.created_at >= v_from and coalesce(b.outcome, '') not in ('cancelled', 'moved')
    union all select c.link, p.created_at, p.moved_from_booking_id from chain c join public.bookings p on p.id = c.before
  ) select jsonb_object_agg(x.link, x.n) from (select link, count(*) n from chain where before is null and created_at >= v_from group by link) x), '{}'::jsonb);
end;
$function$;
revoke all on function public.booking_link_counts(uuid) from public, anon;
grant execute on function public.booking_link_counts(uuid) to authenticated;
