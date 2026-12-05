-- Any counter may be set to "no waiting area" (decision-log D-0108). Front desk, touchpoint and
-- pipeline counters then have none. A service counter set to none uses the location's default
-- waiting area, because calling, shifts and occupancy need one. Same function as 0900 apart from the update.

create or replace function public.save_counter(p_client_event_id uuid, p_location_id uuid, p_counter_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('counters.manage');
  v_prior jsonb;
  v_id uuid := p_counter_id;
  v_type text;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_number int;
  v_hall uuid := nullif(p ->> 'default_hall_id', '')::uuid;
  v_call_by text := coalesce(nullif(p ->> 'call_by', ''), 'both');
  v_users uuid[];
  v_queue uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_counter');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  if char_length(v_name) not between 1 and 60 then perform private.fail('invalid_name'); end if;
  if v_call_by not in ('provider', 'operator', 'both') then perform private.fail('invalid_call_by'); end if;
  if v_hall is not null and not exists (select 1 from public.halls where id = v_hall and location_id = p_location_id and deleted_at is null) then
    perform private.fail('invalid_hall');
  end if;
  if p ? 'user_ids' then
    select coalesce(array_agg(x::uuid), '{}') into v_users from jsonb_array_elements_text(p -> 'user_ids') x;
    if exists (select 1 from unnest(v_users) u where not exists (
        select 1 from public.user_locations ul where ul.user_id = u and ul.location_id = p_location_id and ul.entity_id = v_entity)) then
      perform private.fail('invalid_user');
    end if;
  end if;

  if v_id is null then
    v_type := p ->> 'type';
    if v_type is null or v_type not in ('front_desk', 'service', 'touchpoint', 'pipeline') then perform private.fail('invalid_counter_type'); end if;
    v_number := coalesce(nullif(p ->> 'number', '')::int,
      (select coalesce(max(number), 0) + 1 from public.counters where location_id = p_location_id and deleted_at is null));
    if v_type = 'service' and v_hall is null then
      select id into v_hall from public.halls where location_id = p_location_id and is_default and deleted_at is null;
    end if;
    if exists (select 1 from public.counters where location_id = p_location_id and number = v_number and deleted_at is null) then
      perform private.fail('counter_number_taken');
    end if;
    insert into public.counters (entity_id, location_id, name, number, type, default_hall_id, call_by)
    values (v_entity, p_location_id, v_name, v_number, v_type, v_hall, v_call_by) returning id into v_id;
    if v_type = 'service' then
      insert into public.queues (entity_id, location_id, name) values (v_entity, p_location_id, v_name) returning id into v_queue;
      insert into public.queue_counters (entity_id, queue_id, counter_id) values (v_entity, v_queue, v_id);
    end if;
    perform private.audit(v_entity, 'counters.created', 'counter', v_id::text,
      jsonb_build_object('name', v_name, 'type', v_type, 'number', v_number, 'default_hall_id', v_hall, 'call_by', v_call_by), p_location_id);
  else
    if private.record_location('counters', v_id) <> p_location_id then perform private.fail('not_found'); end if;
    select type into v_type from public.counters where id = v_id;
    if p ? 'type' and p ->> 'type' is distinct from v_type then perform private.fail('counter_type_fixed'); end if;
    v_number := coalesce(nullif(p ->> 'number', '')::int, (select number from public.counters where id = v_id));
    if exists (select 1 from public.counters where location_id = p_location_id and number = v_number and id <> v_id and deleted_at is null) then
      perform private.fail('counter_number_taken');
    end if;
    update public.counters set name = v_name, number = v_number, default_hall_id = case
        when not (p ? 'default_hall_id') then default_hall_id
        when v_type <> 'service' then v_hall
        else coalesce(v_hall, (select h.id from public.halls h where h.location_id = p_location_id and h.is_default and h.deleted_at is null))
      end, call_by = v_call_by
    where id = v_id;
    update public.queues q set name = v_name from public.queue_counters qc where qc.queue_id = q.id and qc.counter_id = v_id;
    perform private.audit(v_entity, 'counters.updated', 'counter', v_id::text,
      jsonb_build_object('name', v_name, 'number', v_number, 'default_hall_id', v_hall, 'call_by', v_call_by), p_location_id);
  end if;
  if v_type <> 'service' and v_call_by <> 'both' then
    update public.counters set call_by = 'both' where id = v_id;
  end if;

  if v_users is not null then
    delete from public.user_counters where counter_id = v_id and not (user_id = any (v_users));
    insert into public.user_counters (entity_id, user_id, counter_id)
    select v_entity, u, v_id from unnest(v_users) u on conflict do nothing;
    perform private.audit(v_entity, 'counters.staff_set', 'counter', v_id::text, jsonb_build_object('user_ids', to_jsonb(v_users)), p_location_id);
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'save_counter', jsonb_build_object('id', v_id));
end;
$$;
