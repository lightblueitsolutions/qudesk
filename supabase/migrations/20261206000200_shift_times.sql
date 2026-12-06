-- Shift times per location (owner decision, D-0121). A location's named shift times, such as
-- "Morning 9:00 to 1:00", are the default rows of the Shifts board: a manager drags a
-- provider onto one. Each carries default limits (pre-book, walk-in, online; each hard or
-- soft) that a shift made on it starts with. They are templates only: a shift copies the
-- start, end and limits, so editing or deleting a shift time never changes a shift made.

create table public.shift_times (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  name text not null default '' check (char_length(name) <= 40),
  start_time time not null,
  end_time time not null,
  prebook_cap int check (prebook_cap between 0 and 999),
  prebook_block text not null default 'soft' check (prebook_block in ('hard', 'soft')),
  walkin_cap int check (walkin_cap between 0 and 999),
  walkin_block text not null default 'soft' check (walkin_block in ('hard', 'soft')),
  online_cap int check (online_cap between 0 and 999),
  online_block text not null default 'soft' check (online_block in ('hard', 'soft')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (end_time > start_time)
);
create index shift_times_entity_idx on public.shift_times (entity_id, location_id) where deleted_at is null;
create unique index shift_times_one_per_time on public.shift_times (location_id, start_time, end_time) where deleted_at is null;
alter table public.shift_times enable row level security;
create policy shift_times_read on public.shift_times for select to authenticated
  using (entity_id = (select private.current_entity_id()) and location_id = any ((select private.my_location_ids())::uuid[]));
grant select on public.shift_times to authenticated;

create or replace function public.save_shift_time(p_client_event_id uuid, p_location_id uuid, p_shift_time_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('shifts.manage');
  v_prior jsonb;
  v_id uuid := p_shift_time_id;
  v_start time;
  v_end time;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_caps record;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_shift_time');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  v_start := private.parse_time(p ->> 'start', 'start');
  v_end := private.parse_time(p ->> 'end', 'end');
  if v_end <= v_start then perform private.fail('end_before_start', 'end'); end if;
  if char_length(v_name) > 40 then perform private.fail('invalid_name', 'name'); end if;
  select private.parse_cap(p ->> 'prebook_cap', 'prebook_cap') as pc, private.parse_block(p ->> 'prebook_block', 'prebook_block') as pb,
         private.parse_cap(p ->> 'walkin_cap', 'walkin_cap') as wc, private.parse_block(p ->> 'walkin_block', 'walkin_block') as wb,
         private.parse_cap(p ->> 'online_cap', 'online_cap') as oc, private.parse_block(p ->> 'online_block', 'online_block') as ob
    into v_caps;
  if exists (select 1 from public.shift_times where location_id = p_location_id and deleted_at is null
      and start_time = v_start and end_time = v_end and id is distinct from v_id) then
    perform private.fail('shift_time_exists', 'start');
  end if;
  if v_id is null then
    if (select count(*) from public.shift_times where location_id = p_location_id and deleted_at is null) >= 24 then
      perform private.fail('too_many_shift_times');
    end if;
    insert into public.shift_times (entity_id, location_id, name, start_time, end_time,
      prebook_cap, prebook_block, walkin_cap, walkin_block, online_cap, online_block)
    values (v_entity, p_location_id, v_name, v_start, v_end, v_caps.pc, v_caps.pb, v_caps.wc, v_caps.wb, v_caps.oc, v_caps.ob)
    returning id into v_id;
  else
    update public.shift_times set name = v_name, start_time = v_start, end_time = v_end,
      prebook_cap = v_caps.pc, prebook_block = v_caps.pb, walkin_cap = v_caps.wc, walkin_block = v_caps.wb,
      online_cap = v_caps.oc, online_block = v_caps.ob, updated_at = now()
    where id = v_id and location_id = p_location_id and entity_id = v_entity and deleted_at is null;
    if not found then perform private.fail('not_found'); end if;
  end if;
  perform private.audit(v_entity, case when p_shift_time_id is null then 'shift_times.created' else 'shift_times.updated' end,
    'shift_time', v_id::text, jsonb_build_object('name', v_name, 'start', v_start, 'end', v_end,
    'prebook_cap', v_caps.pc, 'prebook_block', v_caps.pb, 'walkin_cap', v_caps.wc, 'walkin_block', v_caps.wb, 'online_cap', v_caps.oc, 'online_block', v_caps.ob), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'save_shift_time', jsonb_build_object('id', v_id));
end;
$$;

create or replace function public.delete_shift_time(p_client_event_id uuid, p_shift_time_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('shifts.manage'); v_prior jsonb; v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_shift_time');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.record_location('shift_times', p_shift_time_id);
  update public.shift_times set deleted_at = now(), updated_at = now() where id = p_shift_time_id;
  perform private.audit(v_entity, 'shift_times.deleted', 'shift_time', p_shift_time_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_shift_time', jsonb_build_object('ok', true));
end;
$$;

grant execute on function public.save_shift_time(uuid, uuid, uuid, jsonb), public.delete_shift_time(uuid, uuid) to authenticated;
