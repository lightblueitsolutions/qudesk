-- Who runs each waiting-area desk, set from Settings, Waiting areas (decision-log D-0111).
-- p.operator_ids (optional): the users who may call into this hall. It replaces this hall's
-- user_halls rows and needs users.edit, as the per-user setting (#10) does. Same function as 0900 otherwise.

create or replace function public.save_hall(p_client_event_id uuid, p_location_id uuid, p_hall_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('halls.manage');
  v_prior jsonb;
  v_id uuid := p_hall_id;
  v_name text := nullif(btrim(coalesce(p ->> 'name', '')), '');
  v_seats int;
  v_ops uuid[];
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_hall');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  begin v_seats := coalesce((p ->> 'seats')::int, 30); exception when others then perform private.fail('invalid_seats'); end;
  if v_seats not between 1 and 2000 then perform private.fail('invalid_seats'); end if;
  if v_name is not null and char_length(v_name) > 60 then perform private.fail('invalid_name'); end if;
  if v_id is null then
    insert into public.halls (entity_id, location_id, name, seats) values (v_entity, p_location_id, v_name, v_seats) returning id into v_id;
    perform private.audit(v_entity, 'halls.created', 'hall', v_id::text, jsonb_build_object('name', v_name, 'seats', v_seats), p_location_id);
  else
    if private.record_location('halls', v_id) <> p_location_id then perform private.fail('not_found'); end if;
    update public.halls set name = v_name, seats = v_seats where id = v_id;
    perform private.audit(v_entity, 'halls.updated', 'hall', v_id::text, jsonb_build_object('name', v_name, 'seats', v_seats), p_location_id);
  end if;
  if p ? 'operator_ids' then
    if not private.has_permission('users.edit') then perform private.fail('forbidden', 'users.edit'); end if;
    select coalesce(array_agg(distinct x::uuid), '{}') into v_ops from jsonb_array_elements_text(p -> 'operator_ids') x;
    if exists (select 1 from unnest(v_ops) u where not exists (
        select 1 from public.user_locations ul where ul.user_id = u and ul.location_id = p_location_id and ul.entity_id = v_entity)) then
      perform private.fail('invalid_user');
    end if;
    delete from public.user_halls where hall_id = v_id and not (user_id = any (v_ops));
    insert into public.user_halls (entity_id, user_id, hall_id) select v_entity, u, v_id from unnest(v_ops) u on conflict do nothing;
    perform private.audit(v_entity, 'halls.operators_set', 'hall', v_id::text, jsonb_build_object('user_ids', to_jsonb(v_ops)), p_location_id);
  end if;
  return private.receipt_put(v_entity, p_client_event_id, 'save_hall', jsonb_build_object('id', v_id));
end;
$$;
