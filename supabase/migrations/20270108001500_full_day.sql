-- The waiting area's desk on a full day (D-0485). Two things were asked again for every row: whether the person may see whole
-- numbers, for each one waiting, and whether a service counts, in a function that Postgres could not take apart.

/** Whether a finished service counts for a median. Without a search path of its own, so that Postgres reads it as part of the query; it names no table. */
create or replace function private.service_counts(p_seconds numeric, p_low boolean, p_usual double precision) returns boolean
language sql immutable as $$ select not coalesce(p_low, false) and p_seconds >= 30 and (p_usual is null or p_seconds <= 4 * p_usual) $$;

/** One line of a queue. Whoever asks for many lines of one location says once whether whole numbers are shown. */
create function private.queue_row(q public.queue_entries, p_names boolean, p_full boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', q.id, 'visit_id', q.visit_id, 'token_number', v.token_number, 'token_series', v.token_series,
    'token', private.token_text(v.entity_id, v.token_series, v.token_number, pv.display_prefix),
    'person_name', case when p_names then pr.name end, 'phone', case when p_names then case when p_full then c.phone_e164 else private.mask_phone(c.phone_e164) end end,
    'label', q.label, 'state', private.effective_state(q.state, q.last_called_at), 'recall_count', q.recall_count, 'moveback_cycles', q.moveback_cycles,
    'entered_at', q.entered_at, 'origin_checkin_at', q.origin_checkin_at, 'last_called_at', q.last_called_at, 'headcount', v.headcount,
    'tags', coalesce((select jsonb_agg(jsonb_build_object('name', t.name, 'colour', t.colour)) from public.visit_tags vt join public.tags t on t.id = vt.tag_id where vt.visit_id = v.id), '[]'::jsonb))
  from public.visits v left join public.persons pr on pr.id = v.person_id left join public.contacts c on c.id = pr.contact_id
  left join public.providers pv on pv.id = q.provider_id
  where v.id = q.visit_id
$function$;
create or replace function private.queue_row(q public.queue_entries, p_names boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select private.queue_row(q, p_names, p_names and private.allowed_at('contacts.phone_full', q.location_id))
$$;
revoke all on function private.queue_row(public.queue_entries, boolean, boolean) from public;

create or replace function public.hall_desk_view(p_hall_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('calls.manage'); h public.halls; v_names boolean; v_full boolean; v_date date;
begin
  select * into h from public.halls where id = p_hall_id and entity_id = v_entity and deleted_at is null;
  if h.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(h.location_id);
  v_names := private.allowed_at('contacts.view', h.location_id);
  v_full := v_names and private.allowed_at('contacts.phone_full', h.location_id);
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
        'current', (select private.queue_row(q, v_names, v_full) from public.queue_entries q where h2.id = s.id and q.called_by_counter_id = c.id and q.closed_at is null
                    and q.state in ('called', 'in_service') order by q.last_called_at desc limit 1),
        'waiting', coalesce((select jsonb_agg(private.queue_row(q, v_names, v_full) order by q.sort_key) from public.queue_entries q
                    where q.queue_id = s.queue_id and q.shift_id = any (h2.line) and q.closed_at is null and q.state in ('waiting', 'moved_back')), '[]'::jsonb),
        'missed', coalesce((select jsonb_agg(private.queue_row(q, v_names, v_full) order by q.sort_key) from public.queue_entries q
                    where q.queue_id = s.queue_id and q.shift_id = any (h2.line) and q.closed_at is null and q.state = 'missed'), '[]'::jsonb)) order by c.name)
      from public.shifts s join public.providers pv on pv.id = s.provider_id join public.counters c on c.id = s.counter_id
        cross join lateral (select (private.counter_shift(c.id)).id, private.line_of(s.id) as line) h2
        cross join lateral private.typical_time(s.provider_id, s.location_id) tt
      where s.hall_id = h.id and private.shift_open_now(s) and now() >= s.starts_at - interval '30 minutes'), '[]'::jsonb),
    -- Served today and not in any queue now: candidates for "Returning".
    'returning_soon', coalesce((select jsonb_agg(jsonb_build_object('visit_id', v.id,
        'token', private.token_text(v.entity_id, v.token_series, v.token_number),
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
$function$;
