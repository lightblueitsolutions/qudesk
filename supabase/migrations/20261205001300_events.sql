-- The event log (06 §1.4): every action is one append-only row. Timings, queue positions
-- and reports are derived from it; undo is a reversal event. No UPDATE or DELETE for
-- anyone, including the owner: enforced by trigger and revoked privileges.

create table public.events (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid references public.locations (id),
  occurred_at timestamptz not null default now(),
  client_occurred_at timestamptz,
  client_event_id uuid not null,
  kind text not null check (kind ~ '^[a-z_]+\.[a-z_]+$'),
  actor_user_id uuid,
  device_id text,
  counter_id uuid,
  visit_id uuid,
  booking_id uuid,
  queue_entry_id uuid,
  pipeline_order_id uuid,
  reverses_event_id uuid references public.events (id),
  reason text check (reason is null or char_length(reason) <= 300),
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (entity_id, client_event_id)
);
create index events_entity_location_time_idx on public.events (entity_id, location_id, occurred_at);
create index events_visit_idx on public.events (visit_id, occurred_at) where visit_id is not null;
create index events_booking_idx on public.events (booking_id, occurred_at) where booking_id is not null;
create index events_queue_entry_idx on public.events (queue_entry_id) where queue_entry_id is not null;
create index events_counter_idx on public.events (counter_id, occurred_at) where counter_id is not null;
create index events_reverses_idx on public.events (reverses_event_id) where reverses_event_id is not null;

create trigger events_append_only before update or delete on public.events
  for each row execute function private.forbid_change();
create trigger events_no_truncate before truncate on public.events
  for each statement execute function private.forbid_change();

alter table public.events enable row level security;
create policy events_read on public.events for select to authenticated
  using (entity_id = (select private.current_entity_id())
         and (location_id is null or location_id = any ((select private.my_location_ids())::uuid[])));
revoke all on public.events from anon, authenticated;
grant select on public.events to authenticated;

-- One event, written by a security definer function in the same transaction as its
-- projections. Event data holds ids and numbers only, never a name or a phone.
-- p_client_event_id is the screen's id for the whole action; extra events of the same
-- action use a derived id so the unique key still holds.
create or replace function private.write_event(
  p_entity uuid, p_location uuid, p_kind text, p_client_event_id uuid,
  p_data jsonb default '{}', p_booking uuid default null, p_visit uuid default null,
  p_counter uuid default null, p_reason text default null, p_queue_entry uuid default null,
  p_pipeline_order uuid default null, p_reverses uuid default null, p_client_occurred_at timestamptz default null,
  p_device text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid;
begin
  insert into public.events (entity_id, location_id, client_event_id, kind, actor_user_id, device_id, counter_id, visit_id,
    booking_id, queue_entry_id, pipeline_order_id, reverses_event_id, reason, data, client_occurred_at)
  values (p_entity, p_location, p_client_event_id, p_kind, (select auth.uid()), p_device, p_counter, p_visit,
    p_booking, p_queue_entry, p_pipeline_order, p_reverses, p_reason, coalesce(p_data, '{}'), p_client_occurred_at)
  returning id into v_id;
  return v_id;
end;
$$;

-- A stable derived id for the n-th extra event of one action (uuid v5-style, from md5).
create or replace function private.sub_event_id(p_client_event_id uuid, p_tag text)
returns uuid
language sql
immutable
set search_path = ''
as $$ select (md5(p_client_event_id::text || ':' || p_tag))::uuid $$;
