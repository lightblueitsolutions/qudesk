-- v6 §13.3 cure C5 (rule A8): the counter workspace page read in up to five waves (who am
-- I, my counters, display health, the desk's waiting areas in two steps, then the screen's
-- view). workspace_view returns all of it in one call, so the page needs two waves: the
-- shell, then this.
--
-- SECURITY INVOKER: it runs as the signed-in user and only calls the functions and reads
-- the tables the page already called and read, so every permission check and policy is
-- unchanged. A part that fails comes back as {"ok": false, "code": ...}, exactly what the
-- page got from each separate call before.
create or replace function public.workspace_view(p_location_id uuid, p_counter_id uuid, p_hall_id uuid default null)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  c record;
  v_out jsonb;
  v_halls jsonb := '[]';
  v_part jsonb;
begin
  select m.id, m.name, m.number, m.type, m.assigned into c
  from public.my_counters(p_location_id) m where m.id = p_counter_id;
  if c.id is null then
    return jsonb_build_object('counter', null);
  end if;
  v_out := jsonb_build_object('counter', jsonb_build_object('id', c.id, 'name', c.name, 'number', c.number, 'type', c.type, 'assigned', c.assigned));

  begin
    v_part := jsonb_build_object('ok', true, 'data', public.display_health(p_location_id));
  exception when others then
    v_part := jsonb_build_object('ok', false, 'code', coalesce(substring(sqlerrm from '^QD:([a-z_]+)'), 'unexpected'));
  end;
  v_out := v_out || jsonb_build_object('health', v_part);

  if c.type = 'front_desk' then
    -- The waiting areas this desk runs (D-0139), when the role can run a queue.
    if (select private.has_permission('calls.manage')) then
      select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name) order by h.name), '[]') into v_halls
      from (select distinct h.id, h.name from public.counter_halls ch
            join public.halls h on h.id = ch.hall_id and h.location_id = p_location_id and h.deleted_at is null
            where ch.counter_id = c.id limit 100) h;
    end if;
    v_out := v_out || jsonb_build_object('halls', v_halls);
    if p_hall_id is not null and v_halls @> jsonb_build_array(jsonb_build_object('id', p_hall_id)) then
      begin
        v_part := jsonb_build_object('ok', true, 'data', public.hall_desk_view(p_hall_id));
      exception when others then
        v_part := jsonb_build_object('ok', false, 'code', coalesce(substring(sqlerrm from '^QD:([a-z_]+)'), 'unexpected'));
      end;
      return v_out || jsonb_build_object('hall_view', v_part);
    end if;
    begin
      v_part := jsonb_build_object('ok', true, 'data', public.front_desk_view(p_location_id, c.id));
    exception when others then
      v_part := jsonb_build_object('ok', false, 'code', coalesce(substring(sqlerrm from '^QD:([a-z_]+)'), 'unexpected'));
    end;
    v_out := v_out || jsonb_build_object('view', v_part);
    begin
      v_part := jsonb_build_object('ok', true, 'data', public.front_desk_lists(p_location_id));
    exception when others then
      v_part := jsonb_build_object('ok', false, 'code', coalesce(substring(sqlerrm from '^QD:([a-z_]+)'), 'unexpected'));
    end;
    return v_out || jsonb_build_object('lists', v_part);
  end if;

  if c.type = 'service' then
    begin
      v_part := jsonb_build_object('ok', true, 'data', public.counter_view(c.id));
    exception when others then
      v_part := jsonb_build_object('ok', false, 'code', coalesce(substring(sqlerrm from '^QD:([a-z_]+)'), 'unexpected'));
    end;
    v_out := v_out || jsonb_build_object('view', v_part);
    if (select private.has_permission('orders.create')) then
      begin
        v_part := jsonb_build_object('ok', true, 'data', public.pipeline_view(c.id));
      exception when others then
        v_part := jsonb_build_object('ok', false, 'code', coalesce(substring(sqlerrm from '^QD:([a-z_]+)'), 'unexpected'));
      end;
      v_out := v_out || jsonb_build_object('pipes', v_part);
    end if;
    return v_out;
  end if;

  if c.type in ('touchpoint', 'pipeline') then
    begin
      v_part := jsonb_build_object('ok', true, 'data',
        case when c.type = 'touchpoint' then public.touchpoint_view(c.id) else public.pipeline_view(c.id) end);
    exception when others then
      v_part := jsonb_build_object('ok', false, 'code', coalesce(substring(sqlerrm from '^QD:([a-z_]+)'), 'unexpected'));
    end;
    return v_out || jsonb_build_object('view', v_part);
  end if;

  return v_out;
end;
$$;

revoke all on function public.workspace_view(uuid, uuid, uuid) from public, anon;
grant execute on function public.workspace_view(uuid, uuid, uuid) to authenticated;
