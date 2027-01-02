-- The entry {counter} of a {pipeline} sees the last visits of a visitor and who they saw (03 §10.1, 05 #43).
-- The setting existed and was sent to the screen; the visits themselves were never read.

/** Up to three earlier visits of the visitor of p_visit_id: the day and the provider. Empty where the counter's setting is off. */
create or replace function public.last_visits(p_counter_id uuid, p_visit_id uuid)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $function$
declare v_entity uuid := private.require_permission('visits.view'); c public.counters; v public.visits; v_places uuid[];
begin
  select * into c from public.counters where id = p_counter_id and entity_id = v_entity and deleted_at is null;
  if c.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(c.location_id);
  perform private.require_at_counter(c.id, c.location_id);
  select * into v from public.visits where id = p_visit_id and entity_id = v_entity and location_id = c.location_id;
  if v.id is null then perform private.fail('not_found'); end if;
  if v.person_id is null
     or coalesce(private.setting_value(v_entity, 'pipeline.entry_sees_last_visits', c.location_id, 'counter', c.id), 'true'::jsonb) <> 'true'::jsonb then
    return '[]'::jsonb;
  end if;
  v_places := private.my_location_ids();
  return coalesce((
    select jsonb_agg(jsonb_build_object('date', x.business_date, 'provider_name', x.name) order by x.business_date desc, x.checked_in_at desc)
    from (select o.business_date, o.checked_in_at, pv.name
          from public.visits o
          left join public.providers pv on pv.id = coalesce(
            -- Who served them last on that visit; else who they came for.
            (select q.provider_id from public.queue_entries q where q.visit_id = o.id and q.state = 'served' and q.provider_id is not null order by q.closed_at desc nulls last limit 1),
            o.first_provider_id)
          where o.person_id = v.person_id and o.entity_id = v_entity and o.id <> v.id and o.status <> 'undone'
            and o.checked_in_at < v.checked_in_at and o.location_id = any (v_places)
          order by o.business_date desc, o.checked_in_at desc limit 3) x), '[]'::jsonb);
end;
$function$;
revoke all on function public.last_visits(uuid, uuid) from public, anon;
grant execute on function public.last_visits(uuid, uuid) to authenticated;
