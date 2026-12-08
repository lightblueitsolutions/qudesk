-- A front desk runs one or more waiting areas (owner request, decision-log D-0139).
--
-- The {counter_type.front_desk} (renamed by each tenant, for example "Reception") is linked
-- to the {hall_plural} it runs. Whoever works that desk is the {queue_operator} for those
-- {hall_plural}: the desk shows a tab per linked {hall} with the {queue_operator} board, and
-- nobody needs a separate tag. What they may do on the board is still their role's
-- (calls.manage and the rest), so the link never grants a permission.

create table public.counter_halls (
  entity_id uuid not null references public.entities (id),
  counter_id uuid not null references public.counters (id),
  hall_id uuid not null references public.halls (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (counter_id, hall_id)
);
create index counter_halls_entity_idx on public.counter_halls (entity_id, hall_id);
alter table public.counter_halls enable row level security;
create policy counter_halls_read on public.counter_halls for select to authenticated
  using (entity_id = (select private.current_entity_id()));
grant select on public.counter_halls to authenticated;

-- Sets the waiting areas a front desk runs. Same permission as setting up counters.
create or replace function public.set_counter_halls(p_client_event_id uuid, p_counter_id uuid, p_hall_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('counters.manage');
  v_prior jsonb;
  c public.counters;
  v_halls uuid[] := coalesce(p_hall_ids, '{}');
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_counter_halls');
  if v_prior is not null then return v_prior; end if;
  select * into c from public.counters where id = p_counter_id and entity_id = v_entity and deleted_at is null;
  if c.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(c.location_id);
  if c.type <> 'front_desk' and cardinality(v_halls) > 0 then perform private.fail('invalid_setting'); end if;
  if exists (select 1 from unnest(v_halls) h
      where not exists (select 1 from public.halls where id = h and location_id = c.location_id and deleted_at is null)) then
    perform private.fail('invalid_hall');
  end if;
  delete from public.counter_halls where counter_id = p_counter_id and not (hall_id = any (v_halls));
  insert into public.counter_halls (entity_id, counter_id, hall_id) select v_entity, p_counter_id, h from unnest(v_halls) h on conflict do nothing;
  perform private.audit(v_entity, 'counters.halls_set', 'counter', p_counter_id::text, jsonb_build_object('hall_ids', to_jsonb(v_halls)), c.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'set_counter_halls', jsonb_build_object('ok', true));
end;
$$;
revoke execute on function public.set_counter_halls(uuid, uuid, uuid[]) from public, anon;
grant execute on function public.set_counter_halls(uuid, uuid, uuid[]) to authenticated;
