-- Phase 5: calling and the hall. Call next, grace, call again, move back, missed, manual
-- and out-of-order calls, direct tokens, returning, transfers with the last-visit guard,
-- operator messages, occupancy, and undo for every queue step. Each queue event stores the
-- entry's row before and after, so undo restores it and the projection rebuilds from events.

-- ---------------------------------------------------------------- operator messages
create table public.provider_messages (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  hall_id uuid not null references public.halls (id),
  provider_id uuid references public.providers (id),
  sender_user_id uuid not null,
  body text not null check (char_length(btrim(body)) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index provider_messages_entity_idx on public.provider_messages (entity_id, location_id, hall_id, created_at desc);
create trigger provider_messages_append_only before update or delete on public.provider_messages for each row execute function private.forbid_change();
alter table public.provider_messages enable row level security;
create policy provider_messages_read on public.provider_messages for select to authenticated
  using (entity_id = (select private.current_entity_id()) and location_id = any ((select private.my_location_ids())::uuid[]));
grant select on public.provider_messages to authenticated;

-- ---------------------------------------------------------------- event order
-- Insertion order of events. Two actions on one queue run one after the other under the
-- queue lock, but the later one may have started first, so now() can run backwards
-- between them. Rebuilds and undo order by this sequence, never by occurred_at.
alter table public.events add column seq bigint generated always as identity;
create index events_queue_entry_seq_idx on public.events (queue_entry_id, seq) where queue_entry_id is not null;

-- ---------------------------------------------------------------- helpers
-- The fields of a queue entry that queue events change, as stored in event data.
create or replace function private.qe_snap(p_entry uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('queue_id', q.queue_id, 'visit_id', q.visit_id, 'shift_id', q.shift_id, 'provider_id', q.provider_id,
    'sort_key', q.sort_key, 'state', q.state, 'recall_count', q.recall_count, 'moveback_cycles', q.moveback_cycles, 'label', q.label,
    'last_called_at', q.last_called_at, 'called_by_counter_id', q.called_by_counter_id, 'origin_checkin_at', q.origin_checkin_at,
    'closed', q.closed_at is not null)
  from public.queue_entries q where q.id = p_entry
$$;

-- Writes one queue event for one entry with its before and after rows and the action group.
create or replace function private.qe_event(p_entity uuid, p_location uuid, p_kind text, p_cid uuid, p_group uuid, p_entry uuid,
  p_counter uuid, p_before jsonb, p_data jsonb default '{}', p_reason text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_visit uuid; v_id uuid;
begin
  select visit_id into v_visit from public.queue_entries where id = p_entry;
  v_id := private.write_event(p_entity, p_location, p_kind, p_cid,
    coalesce(p_data, '{}') || jsonb_build_object('group', p_group, 'before', p_before, 'after', private.qe_snap(p_entry),
      'business_date', private.business_date(p_location)),
    null, v_visit, p_counter, p_reason, p_entry);
  update public.visits set last_activity_at = now() where id = v_visit;
  return v_id;
end;
$$;

-- "In service" after the grace window is derived when read (02 §7.1): no job needed.
create or replace function private.effective_state(p_state text, p_last_called timestamptz)
returns text
language sql
stable
set search_path = ''
as $$
  select case when p_state = 'called' and p_last_called <= now() - interval '3 minutes' then 'in_service' else p_state end
$$;

create or replace function private.queue_rules(p_entity uuid, p_location uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'recall_limit', coalesce((private.setting_value(p_entity, 'queue.recall_limit', p_location) #>> '{}')::int, 3),
    'moveback_places', coalesce((private.setting_value(p_entity, 'queue.moveback_places', p_location) #>> '{}')::int, 3),
    'moveback_cycles', coalesce((private.setting_value(p_entity, 'queue.moveback_cycles', p_location) #>> '{}')::int, 2),
    'returning_places', coalesce((private.setting_value(p_entity, 'queue.returning_places', p_location) #>> '{}')::int, 2),
    'grace_minutes', 3)
$$;

-- A key that places an entry after the n-th waiting entry of a queue (02 §4): the midpoint
-- between neighbours, so no other row is renumbered during the day.
create or replace function private.key_after_waiting(p_queue uuid, p_n int, p_exclude uuid default null)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare a numeric; b numeric; v_head numeric;
begin
  if p_n <= 0 then
    select min(sort_key) into v_head from public.queue_entries
    where queue_id = p_queue and closed_at is null and state in ('waiting', 'moved_back') and id is distinct from p_exclude;
    return coalesce(v_head - 1, extract(epoch from now())::numeric);
  end if;
  select sort_key into a from public.queue_entries
  where queue_id = p_queue and closed_at is null and state in ('waiting', 'moved_back') and id is distinct from p_exclude
  order by sort_key offset p_n - 1 limit 1;
  if a is null then
    select max(sort_key) into a from public.queue_entries
    where queue_id = p_queue and closed_at is null and state in ('waiting', 'moved_back') and id is distinct from p_exclude;
    return coalesce(a + 1, extract(epoch from now())::numeric);
  end if;
  select sort_key into b from public.queue_entries
  where queue_id = p_queue and closed_at is null and state in ('waiting', 'moved_back') and id is distinct from p_exclude and sort_key > a
  order by sort_key limit 1;
  return case when b is null then a + 1 else (a + b) / 2 end;
end;
$$;

-- Today's shift on a counter now (from 30 minutes before start to the overrun limit).
create or replace function private.counter_shift(p_counter uuid)
returns public.shifts
language sql
stable
security definer
set search_path = ''
as $$
  select s.* from public.shifts s
  where s.counter_id = p_counter and s.status = 'active' and s.business_date = private.business_date(s.location_id)
    and now() >= s.starts_at - interval '30 minutes' and now() < s.ends_at + make_interval(mins => coalesce(s.overrun_minutes, 15))
  order by s.starts_at desc limit 1
$$;

-- Who may call on a counter (#26, #27): an operator with calls.manage when the counter
-- allows operators; the provider of the counter's shift, or a user assigned to the counter,
-- with calls.create when it allows providers. Returns the shift.
create or replace function private.require_caller(p_counter uuid)
returns public.shifts
language plpgsql
security definer
set search_path = ''
as $$
declare c public.counters; s public.shifts; v_uid uuid := (select auth.uid()); v_provider_user uuid; v_ok boolean := false;
begin
  select * into c from public.counters where id = p_counter and entity_id = private.require_entity() and deleted_at is null;
  if c.id is null or c.type <> 'service' then perform private.fail('invalid_counter'); end if;
  perform private.require_location(c.location_id);
  s := private.counter_shift(p_counter);
  if s.id is null then perform private.fail('no_shift_now'); end if;
  select user_id into v_provider_user from public.providers where id = s.provider_id;
  if c.call_by in ('operator', 'both') and private.has_permission('calls.manage') then v_ok := true; end if;
  if not v_ok and c.call_by in ('provider', 'both') and private.has_permission('calls.create')
     and (v_provider_user = v_uid or exists (select 1 from public.user_counters uc where uc.user_id = v_uid and uc.counter_id = p_counter)) then
    v_ok := true;
  end if;
  if not v_ok then perform private.fail('forbidden', 'calls.create'); end if;
  return s;
end;
$$;

-- The entry being called or served at a counter now.
create or replace function private.counter_current(p_counter uuid)
returns public.queue_entries
language sql
stable
security definer
set search_path = ''
as $$
  select q.* from public.queue_entries q
  where q.called_by_counter_id = p_counter and q.closed_at is null and q.state in ('called', 'in_service')
  order by q.last_called_at desc nulls last limit 1
$$;

-- Serves the counter's current entry, if any (service time = last call to this moment).
create or replace function private.serve_current(p_entity uuid, p_counter uuid, p_cid uuid, s public.shifts)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare q public.queue_entries; v_before jsonb; v_secs int; v_low boolean;
begin
  q := private.counter_current(p_counter);
  if q.id is null then return; end if;
  v_before := private.qe_snap(q.id);
  v_secs := greatest(0, extract(epoch from clock_timestamp() - coalesce(q.last_called_at, q.entered_at))::int);
  -- Low confidence (03 §6): the service began by grace straight after a recall.
  v_low := q.recall_count > 0 and q.label is distinct from 'direct';
  update public.queue_entries set state = 'served', closed_at = now() where id = q.id;
  perform private.qe_event(p_entity, s.location_id, 'queue.served', private.sub_event_id(p_cid, 'served'), p_cid, q.id, p_counter, v_before,
    jsonb_build_object('service_seconds', v_secs, 'provider_id', q.provider_id, 'low_confidence', v_low, 'shift_id', q.shift_id));
end;
$$;

create or replace function private.call_entry(p_entity uuid, p_counter uuid, p_cid uuid, p_entry uuid, s public.shifts, p_kind text, p_data jsonb default '{}', p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_before jsonb := private.qe_snap(p_entry);
begin
  update public.queue_entries set state = 'called', last_called_at = now(), called_by_counter_id = p_counter,
    recall_count = case when p_kind = 'queue.recalled' then recall_count + 1 else 0 end
  where id = p_entry;
  perform private.qe_event(p_entity, s.location_id, p_kind, private.sub_event_id(p_cid, 'call'), p_cid, p_entry, p_counter, v_before, p_data, p_reason);
end;
$$;

create or replace function private.after_call(p_location uuid, p_counter uuid, p_queue uuid, p_hall uuid, p_kind text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare d uuid;
begin
  perform private.broadcast_location(p_location, p_kind, jsonb_build_object('counter_id', p_counter), p_queue);
  perform private.broadcast('counter:' || p_counter, p_kind, jsonb_build_object('counter_id', p_counter));
  if p_hall is not null then perform private.broadcast('hall:' || p_hall, p_kind, jsonb_build_object('counter_id', p_counter)); end if;
  for d in select display_id from public.display_counters where counter_id = p_counter loop
    perform private.broadcast('display:' || d, p_kind, jsonb_build_object('counter_id', p_counter));
  end loop;
end;
$$;

-- Redefined from 1600: low-confidence services (begun by grace straight after a recall)
-- stay out of the median (03 §6).
create or replace function private.provider_median(p_provider uuid, p_location uuid)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_target int; v_today numeric; v_today_n int; v_30 numeric; v_days int;
begin
  select target_minutes into v_target from public.providers where id = p_provider;
  select percentile_cont(0.5) within group (order by (e.data ->> 'service_seconds')::numeric / 60), count(*)
    into v_today, v_today_n
  from public.events e
  where e.kind = 'queue.served' and e.location_id = p_location and (e.data ->> 'provider_id')::uuid = p_provider
    and e.occurred_at >= now() - interval '24 hours' and (e.data ->> 'business_date')::date = private.business_date(p_location)
    and not coalesce((e.data ->> 'low_confidence')::boolean, false)
    and not exists (select 1 from public.events r where r.reverses_event_id = e.id);
  if v_today_n >= 5 then return v_today; end if;
  select percentile_cont(0.5) within group (order by (e.data ->> 'service_seconds')::numeric / 60),
         count(distinct (e.data ->> 'business_date'))
    into v_30, v_days
  from public.events e
  where e.kind = 'queue.served' and (e.data ->> 'provider_id')::uuid = p_provider and e.occurred_at >= now() - interval '30 days'
    and not coalesce((e.data ->> 'low_confidence')::boolean, false)
    and not exists (select 1 from public.events r where r.reverses_event_id = e.id);
  if v_days >= 30 then return v_30; end if;
  return coalesce(v_target, 10);
end;
$$;

-- The newest live event of one action, for the 60-second Undo on the screen.
create or replace function private.group_event(p_entity uuid, p_cid uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select e.id from public.events e
  where e.entity_id = p_entity and (e.client_event_id = p_cid or e.data ->> 'group' = p_cid::text)
  order by e.seq desc limit 1
$$;

-- ---------------------------------------------------------------- calling
-- Call next (03 §6): serves the current token and calls the first waiting one. The queue
-- row is locked, so two presses never call the same token.
create or replace function public.call_next(p_client_event_id uuid, p_counter_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); v_prior jsonb; s public.shifts; v_next uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'call_next');
  if v_prior is not null then return v_prior; end if;
  s := private.require_caller(p_counter_id);
  perform 1 from public.queues where id = s.queue_id for update;
  perform private.serve_current(v_entity, p_counter_id, p_client_event_id, s);
  select id into v_next from public.queue_entries
  where queue_id = s.queue_id and closed_at is null and state in ('waiting', 'moved_back')
  order by sort_key limit 1 for update;
  if v_next is not null then
    perform private.call_entry(v_entity, p_counter_id, p_client_event_id, v_next, s, 'queue.called');
  end if;
  perform private.after_call(s.location_id, p_counter_id, s.queue_id, s.hall_id, 'queue.called');
  return private.receipt_put(v_entity, p_client_event_id, 'call_next', jsonb_build_object('called', v_next, 'event_id', private.group_event(v_entity, p_client_event_id)));
end;
$$;

-- Call again: re-announce, recall + 1, timer restarts. Only up to N recalls.
create or replace function public.call_again(p_client_event_id uuid, p_counter_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); v_prior jsonb; s public.shifts; q public.queue_entries; v_n int;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'call_again');
  if v_prior is not null then return v_prior; end if;
  s := private.require_caller(p_counter_id);
  perform 1 from public.queues where id = s.queue_id for update;
  q := private.counter_current(p_counter_id);
  if q.id is null then perform private.fail('nothing_called'); end if;
  v_n := (private.queue_rules(v_entity, s.location_id) ->> 'recall_limit')::int;
  if q.recall_count >= v_n then perform private.fail('recall_limit_reached'); end if;
  perform private.call_entry(v_entity, p_counter_id, p_client_event_id, q.id, s, 'queue.recalled', jsonb_build_object('recall', q.recall_count + 1));
  perform private.after_call(s.location_id, p_counter_id, s.queue_id, s.hall_id, 'queue.recalled');
  return private.receipt_put(v_entity, p_client_event_id, 'call_again', jsonb_build_object('recall', q.recall_count + 1, 'event_id', private.group_event(v_entity, p_client_event_id)));
end;
$$;

-- After N recalls: the token rejoins K places back (one cycle) or, after M cycles, goes
-- to Missed; then the next token is called in the same tap.
create or replace function public.move_back_and_call_next(p_client_event_id uuid, p_counter_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_entity(); v_prior jsonb; s public.shifts; q public.queue_entries; r jsonb; v_before jsonb;
  v_next uuid; v_missed boolean;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'move_back');
  if v_prior is not null then return v_prior; end if;
  s := private.require_caller(p_counter_id);
  perform 1 from public.queues where id = s.queue_id for update;
  q := private.counter_current(p_counter_id);
  if q.id is null or q.state <> 'called' then perform private.fail('nothing_called'); end if;
  r := private.queue_rules(v_entity, s.location_id);
  if q.recall_count < (r ->> 'recall_limit')::int then perform private.fail('recalls_not_done'); end if;
  v_before := private.qe_snap(q.id);
  v_missed := q.moveback_cycles + 1 >= (r ->> 'moveback_cycles')::int;
  if v_missed then
    update public.queue_entries set state = 'missed', moveback_cycles = moveback_cycles + 1, recall_count = 0, called_by_counter_id = null where id = q.id;
    perform private.qe_event(v_entity, s.location_id, 'queue.missed', private.sub_event_id(p_client_event_id, 'moved'), p_client_event_id, q.id, p_counter_id, v_before);
  else
    update public.queue_entries set state = 'moved_back', moveback_cycles = moveback_cycles + 1, recall_count = 0, called_by_counter_id = null,
      sort_key = private.key_after_waiting(s.queue_id, (r ->> 'moveback_places')::int, q.id)
    where id = q.id;
    perform private.qe_event(v_entity, s.location_id, 'queue.moved_back', private.sub_event_id(p_client_event_id, 'moved'), p_client_event_id, q.id, p_counter_id, v_before,
      jsonb_build_object('places', (r ->> 'moveback_places')::int));
  end if;
  select id into v_next from public.queue_entries
  where queue_id = s.queue_id and closed_at is null and state in ('waiting', 'moved_back') and id <> q.id
  order by sort_key limit 1 for update;
  if v_next is not null then perform private.call_entry(v_entity, p_counter_id, p_client_event_id, v_next, s, 'queue.called'); end if;
  perform private.after_call(s.location_id, p_counter_id, s.queue_id, s.hall_id, 'queue.moved_back');
  return private.receipt_put(v_entity, p_client_event_id, 'move_back', jsonb_build_object('missed', v_missed, 'called', v_next, 'event_id', private.group_event(v_entity, p_client_event_id)));
end;
$$;

-- A manual call of a specific entry: out of order (#58, logged) or from the Missed list
-- (operators, by typing the number). A served token must be marked returning first.
create or replace function public.call_token(p_client_event_id uuid, p_counter_id uuid, p_entry_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_entity(); v_prior jsonb; s public.shifts; q public.queue_entries; v_head uuid; v_uid uuid := (select auth.uid());
  v_may_skip boolean;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'call_token');
  if v_prior is not null then return v_prior; end if;
  s := private.require_caller(p_counter_id);
  perform 1 from public.queues where id = s.queue_id for update;
  select * into q from public.queue_entries where id = p_entry_id and entity_id = v_entity for update;
  if q.id is null or q.queue_id <> s.queue_id then perform private.fail('not_in_this_queue'); end if;
  if q.state = 'served' then perform private.fail('needs_returning'); end if;
  if q.closed_at is not null or q.state not in ('waiting', 'moved_back', 'missed') then perform private.fail('not_waiting'); end if;
  if q.state = 'missed' and not private.has_permission('calls.manage') then perform private.fail('forbidden', 'calls.manage'); end if;
  select id into v_head from public.queue_entries where queue_id = s.queue_id and closed_at is null and state in ('waiting', 'moved_back') order by sort_key limit 1;
  if q.state <> 'missed' and v_head is distinct from q.id then
    v_may_skip := private.has_permission('calls.out_of_order') or private.has_permission('calls.manage')
      or coalesce(private.setting_value(v_entity, 'calls.provider_out_of_order', s.location_id, 'user', v_uid), 'false'::jsonb) = 'true'::jsonb;
    if not v_may_skip then perform private.fail('forbidden', 'calls.out_of_order'); end if;
    perform private.write_event(v_entity, s.location_id, 'call.out_of_order', private.sub_event_id(p_client_event_id, 'ooo'),
      jsonb_build_object('group', p_client_event_id, 'skipped_head', v_head), null, q.visit_id, p_counter_id, null, q.id);
  end if;
  perform private.serve_current(v_entity, p_counter_id, p_client_event_id, s);
  perform private.call_entry(v_entity, p_counter_id, p_client_event_id, q.id, s, 'queue.called', jsonb_build_object('manual', true, 'from_missed', q.state = 'missed'));
  perform private.after_call(s.location_id, p_counter_id, s.queue_id, s.hall_id, 'queue.called');
  return private.receipt_put(v_entity, p_client_event_id, 'call_token', jsonb_build_object('called', q.id, 'event_id', private.group_event(v_entity, p_client_event_id)));
end;
$$;

-- Direct token (03 §5.5): D-series, straight to In service at this counter; name optional.
create or replace function public.direct_token(p_client_event_id uuid, p_counter_id uuid, p_name text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('direct_tokens.create'); v_prior jsonb; s public.shifts; v_person uuid; v_visit uuid; v_entry uuid;
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'direct_token');
  if v_prior is not null then return v_prior; end if;
  s := private.require_caller(p_counter_id);
  perform 1 from public.queues where id = s.queue_id for update;
  if v_name is not null and char_length(v_name) > 80 then perform private.fail('invalid_name'); end if;
  perform private.serve_current(v_entity, p_counter_id, p_client_event_id, s);
  insert into public.persons (entity_id, contact_id, name, is_anonymous) values (v_entity, null, v_name, true) returning id into v_person;
  v_visit := private.open_visit(v_entity, p_client_event_id, 'direct', 'D', v_person, null, s, 1, p_counter_id, false, false);
  select id into v_entry from public.queue_entries where visit_id = v_visit;
  perform private.after_call(s.location_id, p_counter_id, s.queue_id, s.hall_id, 'visit.direct');
  perform private.audit(v_entity, 'visits.direct', 'visit', v_visit::text, '{}', s.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'direct_token', private.token_view(v_visit));
end;
$$;

-- ---------------------------------------------------------------- moves
-- Returning (03 §7.1): a token served today goes back to a provider, P places after the
-- token in service, labelled. The "from" is one of the organisation's own touchpoint or
-- pipeline counters.
create or replace function public.mark_returning(p_client_event_id uuid, p_visit_id uuid, p_from_counter_id uuid, p_to_shift_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('returning.create'); v_prior jsonb; v public.visits; s public.shifts; v_last public.queue_entries;
  v_entry uuid; r jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'mark_returning');
  if v_prior is not null then return v_prior; end if;
  select * into v from public.visits where id = p_visit_id and entity_id = v_entity for update;
  if v.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(v.location_id);
  if v.status <> 'open' then perform private.fail('visit_closed'); end if;
  if exists (select 1 from public.queue_entries where visit_id = v.id and closed_at is null) then perform private.fail('already_in_queue'); end if;
  select * into v_last from public.queue_entries where visit_id = v.id and state = 'served' order by closed_at desc limit 1;
  if v_last.id is null then perform private.fail('not_served_yet'); end if;
  if not exists (select 1 from public.counters where id = p_from_counter_id and location_id = v.location_id and type in ('touchpoint', 'pipeline') and deleted_at is null) then
    perform private.fail('invalid_counter');
  end if;
  if p_to_shift_id is not null then
    select * into s from public.shifts where id = p_to_shift_id and location_id = v.location_id;
  else
    select * into s from public.shifts where provider_id = v_last.provider_id and location_id = v.location_id and status = 'active'
      and business_date = v.business_date order by (now() between starts_at and ends_at) desc, starts_at desc limit 1;
  end if;
  if s.id is null or not private.shift_open_now(s) then perform private.fail('provider_not_on_shift'); end if;
  perform 1 from public.queues where id = s.queue_id for update;
  r := private.queue_rules(v_entity, v.location_id);
  insert into public.queue_entries (entity_id, location_id, queue_id, visit_id, shift_id, provider_id, sort_key, state, label, origin_checkin_at)
  values (v_entity, v.location_id, s.queue_id, v.id, s.id, s.provider_id, private.key_after_waiting(s.queue_id, (r ->> 'returning_places')::int), 'waiting', 'returning', v.checked_in_at)
  returning id into v_entry;
  perform private.qe_event(v_entity, v.location_id, 'queue.returning', p_client_event_id, p_client_event_id, v_entry, p_from_counter_id, null,
    jsonb_build_object('from_counter_id', p_from_counter_id));
  perform private.after_call(v.location_id, s.counter_id, s.queue_id, s.hall_id, 'queue.returning');
  return private.receipt_put(v_entity, p_client_event_id, 'mark_returning', jsonb_build_object('queue_entry_id', v_entry, 'event_id', private.group_event(v_entity, p_client_event_id)));
end;
$$;

-- The last-visit guard (03 §7.5), across the organisation's whole history.
create or replace function private.last_visit_guard(p_entity uuid, p_entry uuid, p_to_provider uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare q public.queue_entries; v_person uuid; v_d1 int; v_d2 int; v_rules jsonb := '[]'::jsonb; v_hit record;
begin
  select * into q from public.queue_entries where id = p_entry;
  select person_id into v_person from public.visits where id = q.visit_id;
  if v_person is null then return jsonb_build_object('fires', false, 'rules', v_rules); end if;
  v_d1 := coalesce((private.setting_value(p_entity, 'guard.same_provider_days') #>> '{}')::int, 7);
  v_d2 := coalesce((private.setting_value(p_entity, 'guard.other_provider_days') #>> '{}')::int, 30);
  -- Continuation: served by the current provider within D1 days (before today).
  select e.occurred_at, pv.name into v_hit
  from public.events e join public.visits v on v.id = e.visit_id join public.providers pv on pv.id = (e.data ->> 'provider_id')::uuid
  where e.entity_id = p_entity and e.kind = 'queue.served' and v.person_id = v_person and v.id <> q.visit_id
    and (e.data ->> 'provider_id')::uuid = q.provider_id and e.occurred_at >= now() - make_interval(days => v_d1)
    and not exists (select 1 from public.events r where r.reverses_event_id = e.id)
  order by e.occurred_at desc limit 1;
  if found then v_rules := v_rules || jsonb_build_object('rule', 'continuation', 'provider_name', v_hit.name, 'at', v_hit.occurred_at); end if;
  -- Switched away: served by the target provider within D2 days.
  select e.occurred_at, pv.name into v_hit
  from public.events e join public.visits v on v.id = e.visit_id join public.providers pv on pv.id = (e.data ->> 'provider_id')::uuid
  where e.entity_id = p_entity and e.kind = 'queue.served' and v.person_id = v_person and v.id <> q.visit_id
    and (e.data ->> 'provider_id')::uuid = p_to_provider and e.occurred_at >= now() - make_interval(days => v_d2)
    and not exists (select 1 from public.events r where r.reverses_event_id = e.id)
  order by e.occurred_at desc limit 1;
  if found then v_rules := v_rules || jsonb_build_object('rule', 'switched_away', 'provider_name', v_hit.name, 'at', v_hit.occurred_at); end if;
  return jsonb_build_object('fires', jsonb_array_length(v_rules) > 0, 'rules', v_rules,
    'from_provider', (select name from public.providers where id = q.provider_id), 'to_provider', (select name from public.providers where id = p_to_provider));
end;
$$;

create or replace function public.transfer_guard(p_entry_id uuid, p_to_shift_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('transfers.create'); v_loc uuid; v_to uuid;
begin
  select location_id into v_loc from public.queue_entries where id = p_entry_id and entity_id = v_entity;
  if v_loc is null then perform private.fail('not_found'); end if;
  perform private.require_location(v_loc);
  select provider_id into v_to from public.shifts where id = p_to_shift_id and location_id = v_loc;
  if v_to is null then perform private.fail('invalid_shift'); end if;
  return private.last_visit_guard(v_entity, p_entry_id, v_to);
end;
$$;

-- Transfer (03 §7.4): the number never changes; the new entry lands by the original
-- check-in time and is labelled Transferred (operators only). p: guard_override (bool),
-- prompt.
create or replace function public.transfer(p_client_event_id uuid, p_entry_id uuid, p_to_shift_id uuid, p jsonb default '{}')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('transfers.create'); v_prior jsonb; q public.queue_entries; s public.shifts; v_before jsonb;
  v_new uuid; v_guard jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'transfer');
  if v_prior is not null then return v_prior; end if;
  select * into q from public.queue_entries where id = p_entry_id and entity_id = v_entity for update;
  if q.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(q.location_id);
  if q.closed_at is not null or q.state not in ('waiting', 'moved_back', 'missed') then perform private.fail('not_waiting'); end if;
  select * into s from public.shifts where id = p_to_shift_id and location_id = q.location_id;
  if s.id is null or not private.shift_open_now(s) then perform private.fail('provider_not_on_shift'); end if;
  if s.queue_id = q.queue_id then perform private.fail('same_queue'); end if;
  v_guard := private.last_visit_guard(v_entity, q.id, s.provider_id);
  if (v_guard ->> 'fires')::boolean and not coalesce((p ->> 'guard_override')::boolean, false) then perform private.fail('guard_not_confirmed'); end if;

  v_before := private.qe_snap(q.id);
  update public.queue_entries set state = 'transferred_out', closed_at = now() where id = q.id;
  perform private.qe_event(v_entity, q.location_id, 'queue.transferred_out', private.sub_event_id(p_client_event_id, 'out'), p_client_event_id, q.id, null, v_before,
    jsonb_build_object('to_shift_id', s.id));
  insert into public.queue_entries (entity_id, location_id, queue_id, visit_id, shift_id, provider_id, sort_key, state, label, origin_checkin_at)
  values (v_entity, q.location_id, s.queue_id, q.visit_id, s.id, s.provider_id, extract(epoch from q.origin_checkin_at)::numeric, 'waiting', 'transferred', q.origin_checkin_at)
  returning id into v_new;
  perform private.qe_event(v_entity, q.location_id, 'queue.transferred_in', private.sub_event_id(p_client_event_id, 'in'), p_client_event_id, v_new, null, null,
    jsonb_build_object('from_entry_id', q.id));
  if (v_guard ->> 'fires')::boolean then
    perform private.write_event(v_entity, q.location_id, 'guard.override', private.sub_event_id(p_client_event_id, 'guard'),
      jsonb_build_object('group', p_client_event_id, 'rules', v_guard -> 'rules'), null, q.visit_id, null, null, v_new);
  end if;
  perform private.log_prompt(v_entity, q.location_id, p_client_event_id, p -> 'prompt', q.visit_id);
  perform private.after_call(q.location_id, s.counter_id, s.queue_id, s.hall_id, 'queue.transferred_in');
  perform private.broadcast('queue:' || q.queue_id, 'queue.transferred_out', jsonb_build_object('queue_entry_id', q.id));
  perform private.audit(v_entity, 'queue.transferred', 'queue_entry', v_new::text, jsonb_build_object('from', q.id, 'guard_override', (v_guard ->> 'fires')::boolean), q.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'transfer', jsonb_build_object('queue_entry_id', v_new, 'event_id', private.group_event(v_entity, p_client_event_id)));
end;
$$;

-- A desk prompt was shown and answered (wait-gap, overrun, pressure): logged as events,
-- tied to the counter (pressure) or the hall (wait-gap, overrun) so each re-shows only
-- after 15 minutes. p: prompt, offered, answer, counter_id, hall_id.
create or replace function public.answer_prompt(p_client_event_id uuid, p_location_id uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_entity(); v_prior jsonb;
  v_counter uuid := nullif(p ->> 'counter_id', '')::uuid; v_hall uuid := nullif(p ->> 'hall_id', '')::uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'answer_prompt');
  if v_prior is not null then return v_prior; end if;
  perform private.require_location(p_location_id);
  if coalesce(p ->> 'prompt', '') not in ('wait_gap', 'overrun', 'pressure') then perform private.fail('invalid_value'); end if;
  if coalesce(p ->> 'answer', '') not in ('shown', 'started', 'dismissed') then perform private.fail('invalid_value'); end if;
  if v_counter is not null and not exists (select 1 from public.counters where id = v_counter and location_id = p_location_id) then
    perform private.fail('invalid_counter');
  end if;
  if v_hall is not null and not exists (select 1 from public.halls where id = v_hall and location_id = p_location_id) then
    perform private.fail('not_found');
  end if;
  perform private.write_event(v_entity, p_location_id, 'prompt.shown', private.sub_event_id(p_client_event_id, 'prompt_shown'),
    jsonb_build_object('prompt', p ->> 'prompt', 'offered', p -> 'offered', 'hall_id', v_hall), null, null, v_counter);
  perform private.write_event(v_entity, p_location_id, 'prompt.answered', private.sub_event_id(p_client_event_id, 'prompt_answered'),
    jsonb_build_object('prompt', p ->> 'prompt', 'answer', p ->> 'answer', 'hall_id', v_hall), null, null, v_counter);
  return private.receipt_put(v_entity, p_client_event_id, 'answer_prompt', jsonb_build_object('ok', true));
end;
$$;

-- A provider's message to the operators of their hall (03 §6, #21).
create or replace function public.message_operators(p_client_event_id uuid, p_counter_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); v_prior jsonb; s public.shifts; v_id uuid; v_body text := btrim(coalesce(p_body, ''));
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'message_operators');
  if v_prior is not null then return v_prior; end if;
  s := private.require_caller(p_counter_id);
  if coalesce(private.setting_value(v_entity, 'provider.can_message_operators', s.location_id), 'true'::jsonb) = 'false'::jsonb then
    perform private.fail('messages_off');
  end if;
  if char_length(v_body) not between 1 and 200 then perform private.fail('invalid_message'); end if;
  insert into public.provider_messages (entity_id, location_id, hall_id, provider_id, sender_user_id, body)
  values (v_entity, s.location_id, s.hall_id, s.provider_id, (select auth.uid()), v_body) returning id into v_id;
  perform private.write_event(v_entity, s.location_id, 'provider.messaged', p_client_event_id, jsonb_build_object('message_id', v_id, 'hall_id', s.hall_id), null, null, p_counter_id);
  perform private.broadcast('hall:' || s.hall_id, 'provider.messaged', jsonb_build_object('message_id', v_id));
  return private.receipt_put(v_entity, p_client_event_id, 'message_operators', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- undo for queue steps
-- Redefined from 1600: reverses every live event of one action (its group), newest first.
-- Refused when a later action touched the same entries.
create or replace function private.reverse_event(p_entity uuid, p_cid uuid, e public.events, p_kind text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_group text := coalesce(e.data ->> 'group', e.client_event_id::text);
  ev public.events; b jsonb; q public.queue_entries; v_queue uuid;
begin
  if exists (select 1 from public.events r where r.reverses_event_id = e.id) then perform private.fail('already_undone'); end if;
  -- Any later live event on the same entries or visit, outside this action, blocks undo.
  if exists (
    select 1 from public.events x
    where x.entity_id = p_entity and x.seq > e.seq
      and coalesce(x.data ->> 'group', x.client_event_id::text) <> v_group
      and x.kind not in ('event.undone', 'event.corrected', 'prompt.shown', 'prompt.answered', 'visit.headcount_set', 'tag.set', 'tag.removed')
      and not exists (select 1 from public.events r where r.reverses_event_id = x.id)
      and (x.queue_entry_id in (select g.queue_entry_id from public.events g where g.entity_id = p_entity
                                  and coalesce(g.data ->> 'group', g.client_event_id::text) = v_group and g.queue_entry_id is not null)
           or (e.kind like 'visit.%' and e.kind <> 'visit.headcount_set' and x.visit_id = e.visit_id))
  ) then
    perform private.fail('cannot_undo');
  end if;

  for ev in
    select * from public.events g
    where g.entity_id = p_entity and (g.id = e.id or coalesce(g.data ->> 'group', g.client_event_id::text) = v_group)
      and g.kind not in ('event.undone', 'event.corrected')
      and not exists (select 1 from public.events r where r.reverses_event_id = g.id)
    order by g.seq desc
  loop
    if ev.kind in ('visit.checked_in', 'visit.walk_in', 'visit.direct', 'visit.otc') then
      select * into q from public.queue_entries where id = ev.queue_entry_id for update;
      update public.queue_entries set state = 'undone', closed_at = now() where id = q.id;
      update public.visits set status = 'undone', checked_out_at = now() where id = ev.visit_id;
      if ev.booking_id is not null then update public.bookings set status = 'booked', outcome = null where id = ev.booking_id; end if;
      v_queue := q.queue_id;
    elsif ev.kind = 'visit.headcount_set' then
      update public.visits set headcount = (ev.data ->> 'previous')::int where id = ev.visit_id and status = 'open';
    elsif ev.data ? 'before' and ev.queue_entry_id is not null then
      b := ev.data -> 'before';
      if b is null or jsonb_typeof(b) = 'null' then
        update public.queue_entries set state = 'undone', closed_at = now() where id = ev.queue_entry_id returning queue_id into v_queue;
      else
        update public.queue_entries set
          sort_key = (b ->> 'sort_key')::numeric, state = b ->> 'state', recall_count = (b ->> 'recall_count')::int,
          moveback_cycles = (b ->> 'moveback_cycles')::int, label = b ->> 'label', last_called_at = (b ->> 'last_called_at')::timestamptz,
          called_by_counter_id = (b ->> 'called_by_counter_id')::uuid, closed_at = case when (b ->> 'closed')::boolean then closed_at end
        where id = ev.queue_entry_id returning queue_id into v_queue;
      end if;
    elsif ev.kind in ('call.out_of_order', 'guard.override', 'cap.override', 'no_mobile.used', 'prompt.shown', 'prompt.answered') then
      null; -- records of the action; reversed with it
    else
      perform private.fail('cannot_undo');
    end if;
    perform private.write_event(p_entity, ev.location_id, p_kind, private.sub_event_id(p_cid, ev.id::text), jsonb_build_object('reversed_kind', ev.kind),
      ev.booking_id, ev.visit_id, ev.counter_id, p_reason, ev.queue_entry_id, null, ev.id);
  end loop;
  perform private.broadcast_location(e.location_id, p_kind, jsonb_build_object('visit_id', e.visit_id), v_queue);
  if e.counter_id is not null then perform private.broadcast('counter:' || e.counter_id, p_kind, '{}'); end if;
end;
$$;

-- Redefined from 1600: the arrival event carries the entry's row after (and none before),
-- like every queue event, so one rebuild rule covers all of them.
create or replace function private.open_visit(p_entity uuid, p_cid uuid, p_kind text, p_series text, p_person uuid,
  p_booking uuid, s public.shifts, p_headcount int, p_counter uuid, p_cap_override boolean, p_no_mobile boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_date date := private.business_date(s.location_id); v_n int; v_visit uuid; v_entry uuid; v_event text; v_key numeric := extract(epoch from now())::numeric;
begin
  v_n := private.issue_token(p_entity, s.location_id, v_date, p_series);
  insert into public.visits (entity_id, location_id, business_date, person_id, booking_id, kind, token_series, token_number, headcount,
    hall_id, first_provider_id, source_counter_id, cap_override, no_mobile, created_by)
  values (p_entity, s.location_id, v_date, p_person, p_booking, p_kind, p_series, v_n, coalesce(p_headcount, 1),
    s.hall_id, s.provider_id, p_counter, p_cap_override, p_no_mobile, (select auth.uid()))
  returning id into v_visit;
  insert into public.queue_entries (entity_id, location_id, queue_id, visit_id, shift_id, provider_id, sort_key, state, label, origin_checkin_at,
    last_called_at, called_by_counter_id)
  values (p_entity, s.location_id, s.queue_id, v_visit, s.id, s.provider_id, v_key,
    case when p_kind = 'direct' then 'in_service' else 'waiting' end, case when p_kind = 'direct' then 'direct' end, now(),
    case when p_kind = 'direct' then now() end, case when p_kind = 'direct' then p_counter end)
  returning id into v_entry;
  v_event := case p_kind when 'booking' then 'visit.checked_in' when 'walk_in' then 'visit.walk_in' when 'direct' then 'visit.direct' else 'visit.otc' end;
  perform private.write_event(p_entity, s.location_id, v_event, p_cid,
    jsonb_build_object('token_series', p_series, 'token_number', v_n, 'shift_id', s.id, 'queue_id', s.queue_id, 'provider_id', s.provider_id,
      'hall_id', s.hall_id, 'headcount', coalesce(p_headcount, 1), 'business_date', v_date, 'sort_key', v_key,
      'group', p_cid, 'before', null, 'after', private.qe_snap(v_entry)),
    p_booking, v_visit, p_counter, null, v_entry);
  perform private.broadcast_location(s.location_id, v_event, jsonb_build_object('visit_id', v_visit), s.queue_id);
  return v_visit;
end;
$$;

-- Redefined from 1600: an entry's state is the "after" of its latest live event.
drop function if exists private.project_queue_entries(uuid, date);
create or replace function private.project_queue_entries(p_location uuid, p_date date)
returns table (queue_entry_id uuid, visit_id uuid, queue_id uuid, sort_key numeric, state text, recall_count int, label text,
  moveback_cycles int, last_called_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with touched as (
    select distinct e.queue_entry_id from public.events e
    where e.location_id = p_location and e.queue_entry_id is not null and e.data ? 'after' and (e.data ->> 'business_date')::date = p_date
  ), latest as (
    select t.queue_entry_id,
      (select e.data -> 'after' from public.events e
       where e.queue_entry_id = t.queue_entry_id and e.data ? 'after'
         and not exists (select 1 from public.events r where r.reverses_event_id = e.id)
       order by e.seq desc limit 1) a,
      (select e.data -> 'after' from public.events e where e.queue_entry_id = t.queue_entry_id and e.data ? 'after'
       order by e.seq asc limit 1) first_after
    from touched t
  )
  select l.queue_entry_id, (coalesce(l.a, l.first_after) ->> 'visit_id')::uuid, (coalesce(l.a, l.first_after) ->> 'queue_id')::uuid,
    (coalesce(l.a, l.first_after) ->> 'sort_key')::numeric,
    case when l.a is null then 'undone' else l.a ->> 'state' end,
    (coalesce(l.a, l.first_after) ->> 'recall_count')::int, coalesce(l.a, l.first_after) ->> 'label',
    (coalesce(l.a, l.first_after) ->> 'moveback_cycles')::int, (coalesce(l.a, l.first_after) ->> 'last_called_at')::timestamptz
  from latest l
$$;

-- ---------------------------------------------------------------- reads
-- Occupancy (03 §8): headcount of tokens Waiting or Called (inside grace) in a hall.
create or replace function private.hall_occupied(p_hall uuid)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(v.headcount), 0)::int
  from public.queue_entries q join public.shifts s on s.id = q.shift_id join public.visits v on v.id = q.visit_id
  where s.hall_id = p_hall and q.closed_at is null and v.status = 'open'
    and private.effective_state(q.state, q.last_called_at) in ('waiting', 'moved_back', 'called')
$$;

-- One entry as a queue row: token, name (by permission), labels, tags, wait so far.
create or replace function private.queue_row(q public.queue_entries, p_names boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', q.id, 'visit_id', q.visit_id, 'token_number', v.token_number, 'token_series', v.token_series,
    'token', case v.token_series when 'main' then coalesce(pv.display_prefix || '-', '') || v.token_number else v.token_series || '-' || v.token_number end,
    'person_name', case when p_names then pr.name end, 'phone', case when p_names then private.phone_for_viewer(c.phone_e164) end,
    'label', q.label, 'state', private.effective_state(q.state, q.last_called_at), 'recall_count', q.recall_count, 'moveback_cycles', q.moveback_cycles,
    'entered_at', q.entered_at, 'origin_checkin_at', q.origin_checkin_at, 'last_called_at', q.last_called_at, 'headcount', v.headcount,
    'tags', coalesce((select jsonb_agg(jsonb_build_object('name', t.name, 'colour', t.colour)) from public.visit_tags vt join public.tags t on t.id = vt.tag_id where vt.visit_id = v.id), '[]'::jsonb))
  from public.visits v left join public.persons pr on pr.id = v.person_id left join public.contacts c on c.id = pr.contact_id
  left join public.providers pv on pv.id = q.provider_id
  where v.id = q.visit_id
$$;

-- The provider screen in one read (ux-spec 10.3).
create or replace function public.counter_view(p_counter_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_entity(); c public.counters; s public.shifts; cur public.queue_entries; v_names boolean := private.has_permission('contacts.view');
  r jsonb; v_date date; v_target int; v_hall_seats int; v_occ int; v_hall_waiting int; v_mine int; v_today_median numeric; v_served int;
begin
  select * into c from public.counters where id = p_counter_id and entity_id = v_entity and deleted_at is null;
  if c.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(c.location_id);
  v_date := private.business_date(c.location_id);
  s := private.counter_shift(p_counter_id);
  cur := private.counter_current(p_counter_id);
  r := private.queue_rules(v_entity, c.location_id);
  if s.id is not null then
    select target_minutes into v_target from public.providers where id = s.provider_id;
    select seats into v_hall_seats from public.halls where id = s.hall_id;
    v_occ := private.hall_occupied(s.hall_id);
    select count(*) into v_hall_waiting from public.queue_entries q join public.shifts x on x.id = q.shift_id
      where x.hall_id = s.hall_id and q.closed_at is null and q.state in ('waiting', 'moved_back');
    v_mine := private.waiting_ahead(s.queue_id);
    select percentile_cont(0.5) within group (order by (e.data ->> 'service_seconds')::numeric / 60), count(*)
      into v_today_median, v_served
    from public.events e where e.kind = 'queue.served' and e.counter_id = p_counter_id and (e.data ->> 'business_date')::date = v_date
      and not coalesce((e.data ->> 'low_confidence')::boolean, false)
      and not exists (select 1 from public.events x where x.reverses_event_id = e.id);
  end if;
  return jsonb_build_object(
    'counter', jsonb_build_object('id', c.id, 'name', c.name, 'number', c.number, 'call_by', c.call_by, 'location_id', c.location_id),
    'rules', r,
    'shift', case when s.id is null then null else jsonb_build_object('id', s.id, 'provider_id', s.provider_id,
      'provider_name', (select name from public.providers where id = s.provider_id), 'starts_at', s.starts_at, 'ends_at', s.ends_at,
      'overrun_minutes', s.overrun_minutes, 'hall_id', s.hall_id, 'hall_name', (select name from public.halls where id = s.hall_id), 'queue_id', s.queue_id) end,
    'current', case when cur.id is null then null else private.queue_row(cur, v_names) end,
    'waiting', coalesce((select jsonb_agg(private.queue_row(q, v_names) order by q.sort_key) from public.queue_entries q
      where q.queue_id = s.queue_id and q.closed_at is null and q.state in ('waiting', 'moved_back')), '[]'::jsonb),
    'missed', coalesce((select jsonb_agg(private.queue_row(q, v_names) order by q.sort_key) from public.queue_entries q
      where q.queue_id = s.queue_id and q.closed_at is null and q.state = 'missed'), '[]'::jsonb),
    'served', coalesce((select jsonb_agg(y.x order by y.ts desc) from (
      select private.queue_row(q, v_names) || jsonb_build_object('served_at', e.occurred_at,
        'service_seconds', (e.data ->> 'service_seconds')::int, 'called_at', e.data -> 'before' ->> 'last_called_at',
        'low_confidence', coalesce((e.data ->> 'low_confidence')::boolean, false),
        'waited_seconds', extract(epoch from (e.data -> 'before' ->> 'last_called_at')::timestamptz - q.entered_at)::int) as x, e.occurred_at as ts
      from public.events e join public.queue_entries q on q.id = e.queue_entry_id
      where e.kind = 'queue.served' and e.counter_id = p_counter_id and (e.data ->> 'business_date')::date = v_date
        and not exists (select 1 from public.events z where z.reverses_event_id = e.id)
      order by e.occurred_at desc limit 50) y), '[]'::jsonb),
    'stats', jsonb_build_object('median_today', v_today_median, 'median_30',
      case when s.id is not null then (select percentile_cont(0.5) within group (order by (e.data ->> 'service_seconds')::numeric / 60)
        from public.events e where e.kind = 'queue.served' and (e.data ->> 'provider_id')::uuid = s.provider_id and e.occurred_at >= now() - interval '30 days'
          and not coalesce((e.data ->> 'low_confidence')::boolean, false)
          and not exists (select 1 from public.events x where x.reverses_event_id = e.id)) end,
      'median_used', case when s.id is not null then private.provider_median(s.provider_id, c.location_id) end,
      'target', v_target, 'served_today', coalesce(v_served, 0)),
    'hall', case when s.id is null then null else jsonb_build_object('seats', v_hall_seats, 'occupied', v_occ, 'waiting', v_hall_waiting, 'mine', v_mine) end,
    'last_pressure_at', (select max(e.occurred_at) from public.events e where e.counter_id = p_counter_id and e.kind = 'prompt.shown' and e.data ->> 'prompt' = 'pressure'),
    'can_out_of_order', private.has_permission('calls.out_of_order') or private.has_permission('calls.manage')
      or coalesce(private.setting_value(v_entity, 'calls.provider_out_of_order', c.location_id, 'user', (select auth.uid())), 'false'::jsonb) = 'true'::jsonb,
    'show_occupancy', private.has_permission('calls.manage') or coalesce(private.setting_value(v_entity, 'provider.show_hall_occupancy', c.location_id), 'false'::jsonb) = 'true'::jsonb,
    'can_message', coalesce(private.setting_value(v_entity, 'provider.can_message_operators', c.location_id), 'true'::jsonb) = 'true'::jsonb,
    'others', case when s.id is not null and coalesce(private.setting_value(v_entity, 'provider.show_other_waiting', c.location_id, 'provider', s.provider_id), 'false'::jsonb) = 'true'::jsonb
      then coalesce((select jsonb_agg(jsonb_build_object('provider_name', pv.name, 'waiting', private.waiting_ahead(o.queue_id)))
        from public.shifts o join public.providers pv on pv.id = o.provider_id
        where o.hall_id = s.hall_id and o.id <> s.id and private.shift_open_now(o)), '[]'::jsonb) end);
end;
$$;

-- The hall desk (ux-spec 10.4): one column per provider on shift in the hall.
create or replace function public.hall_desk_view(p_hall_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('calls.manage'); h public.halls; v_names boolean := private.has_permission('contacts.view'); v_date date;
begin
  select * into h from public.halls where id = p_hall_id and entity_id = v_entity and deleted_at is null;
  if h.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(h.location_id);
  v_date := private.business_date(h.location_id);
  return jsonb_build_object(
    'hall', jsonb_build_object('id', h.id, 'name', h.name, 'seats', h.seats, 'occupied', private.hall_occupied(h.id), 'location_id', h.location_id),
    'rules', private.queue_rules(v_entity, h.location_id),
    'wait_gap_minutes', coalesce((private.setting_value(v_entity, 'prompts.wait_gap_minutes', h.location_id) #>> '{}')::int, 30),
    'overrun_enabled', coalesce(private.setting_value(v_entity, 'prompts.overrun_enabled', h.location_id), 'true'::jsonb) = 'true'::jsonb,
    'columns', coalesce((select jsonb_agg(jsonb_build_object(
        'shift_id', s.id, 'provider_id', s.provider_id, 'provider_name', pv.name, 'counter_id', c.id, 'counter_name', c.name, 'call_by', c.call_by,
        'starts_at', s.starts_at, 'ends_at', s.ends_at, 'overrun_minutes', s.overrun_minutes,
        'median_minutes', private.provider_median(s.provider_id, s.location_id),
        'current', (select private.queue_row(q, v_names) from public.queue_entries q where q.called_by_counter_id = c.id and q.closed_at is null
                    and q.state in ('called', 'in_service') order by q.last_called_at desc limit 1),
        'waiting', coalesce((select jsonb_agg(private.queue_row(q, v_names) order by q.sort_key) from public.queue_entries q
                    where q.queue_id = s.queue_id and q.closed_at is null and q.state in ('waiting', 'moved_back')), '[]'::jsonb),
        'missed', coalesce((select jsonb_agg(private.queue_row(q, v_names) order by q.sort_key) from public.queue_entries q
                    where q.queue_id = s.queue_id and q.closed_at is null and q.state = 'missed'), '[]'::jsonb)) order by c.name)
      from public.shifts s join public.providers pv on pv.id = s.provider_id join public.counters c on c.id = s.counter_id
      where s.hall_id = h.id and private.shift_open_now(s) and now() >= s.starts_at - interval '30 minutes'), '[]'::jsonb),
    -- Served today and not in any queue now: candidates for "Returning".
    'returning_soon', coalesce((select jsonb_agg(jsonb_build_object('visit_id', v.id,
        'token', case v.token_series when 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
        'person_name', case when v_names then pr.name end, 'provider_id', last.provider_id) order by last.closed_at desc)
      from public.visits v
      join lateral (select q.provider_id, q.closed_at from public.queue_entries q join public.shifts s2 on s2.id = q.shift_id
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
$$;

-- Halls this user operates at a location (for the workspace list).
create or replace function public.my_halls(p_location_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity();
begin
  perform private.require_location(p_location_id);
  if not private.has_permission('calls.manage') then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name, 'is_default', h.is_default) order by h.is_default desc, h.name)
    from public.halls h where h.location_id = p_location_id and h.entity_id = v_entity and h.deleted_at is null
      and (private.is_super_admin() or not exists (select 1 from public.user_halls uh where uh.user_id = (select auth.uid()))
           or exists (select 1 from public.user_halls uh where uh.user_id = (select auth.uid()) and uh.hall_id = h.id))), '[]'::jsonb);
end;
$$;

-- The Workspaces group of the menu (ux-spec 4.4): this user's counters and hall desks at a
-- location, with the provider on shift and the count each shows.
create or replace function public.my_workspaces(p_location_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); v_date date; v_all boolean;
begin
  perform private.require_location(p_location_id);
  v_date := private.business_date(p_location_id);
  v_all := private.is_super_admin() or private.has_permission('counters.manage');
  return coalesce((select jsonb_agg(w) from (
    select jsonb_build_object('kind', 'counter', 'id', c.id, 'name', c.name, 'type', c.type,
      'provider_name', (select pv.name from public.providers pv where pv.id = (private.counter_shift(c.id)).provider_id),
      'count', case c.type
        when 'front_desk' then (select count(*) from public.bookings b where b.location_id = c.location_id and b.business_date = v_date and b.status = 'booked')
        when 'service' then (select count(*) from public.queue_entries q where q.queue_id = (private.counter_shift(c.id)).queue_id
                               and q.closed_at is null and q.state in ('waiting', 'moved_back'))
        else 0 end) w
    from public.counters c
    where c.location_id = p_location_id and c.entity_id = v_entity and c.deleted_at is null
      and (v_all
        or exists (select 1 from public.user_counters uc where uc.counter_id = c.id and uc.user_id = (select auth.uid()))
        or (c.type = 'service' and exists (select 1 from public.shifts s join public.providers pv on pv.id = s.provider_id
              where s.counter_id = c.id and s.business_date = v_date and s.status = 'active' and pv.user_id = (select auth.uid())))
        or (c.type <> 'service' and not exists (select 1 from public.user_counters uc where uc.counter_id = c.id)))
    union all
    select jsonb_build_object('kind', 'hall', 'id', h.id, 'name', h.name, 'type', 'hall', 'provider_name', null,
      'count', (select count(*) from public.queue_entries q join public.shifts s on s.id = q.shift_id
                where s.hall_id = h.id and q.closed_at is null and q.state in ('waiting', 'moved_back')))
    from public.halls h
    where h.location_id = p_location_id and h.entity_id = v_entity and h.deleted_at is null and private.has_permission('calls.manage')
      and (private.is_super_admin() or not exists (select 1 from public.user_halls uh where uh.user_id = (select auth.uid()))
           or exists (select 1 from public.user_halls uh where uh.user_id = (select auth.uid()) and uh.hall_id = h.id))
  ) x), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------- live updates
-- Topics this user may join (06 §3): their locations' front desk, queues, halls, counters.
create or replace function private.my_realtime_topics()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  with locs as (select unnest(coalesce(private.my_location_ids(), '{}'::uuid[])) id)
  select coalesce(array_agg(t), '{}') from (
    select 'location:' || id || ':frontdesk' t from locs
    union all select 'queue:' || q.id from public.queues q where q.location_id in (select id from locs)
    union all select 'hall:' || h.id from public.halls h where h.location_id in (select id from locs)
    union all select 'counter:' || c.id from public.counters c where c.location_id in (select id from locs)
  ) x
$$;

do $$
begin
  if to_regclass('realtime.messages') is not null then
    execute 'drop policy if exists qudesk_topics_read on realtime.messages';
    execute $p$create policy qudesk_topics_read on realtime.messages for select to authenticated
      using (realtime.messages.extension = 'broadcast' and (select private.my_realtime_topics()) @> array[(select realtime.topic())])$p$;
  end if;
end;
$$;

grant execute on function
  public.call_next(uuid, uuid), public.call_again(uuid, uuid), public.move_back_and_call_next(uuid, uuid), public.call_token(uuid, uuid, uuid),
  public.direct_token(uuid, uuid, text), public.mark_returning(uuid, uuid, uuid, uuid), public.transfer_guard(uuid, uuid),
  public.transfer(uuid, uuid, uuid, jsonb), public.answer_prompt(uuid, uuid, jsonb), public.message_operators(uuid, uuid, text),
  public.counter_view(uuid), public.hall_desk_view(uuid), public.my_halls(uuid), public.my_workspaces(uuid)
to authenticated;
