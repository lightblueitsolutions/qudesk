-- D-0300 to D-0304: calling and the queue.
-- 1. One fixed locking order: the branch first, then its rows. Two actions in one branch never wait for each other in a circle.
-- 2. The running shift keeps its counter, and each shift calls its own visitors.
-- 3. A visitor is served when staff press Finish or call the next one; at checkout, when they were called over 3 minutes ago.
-- 4. A button says which visitor it was showing. If the queue has moved on, the press is refused.
-- 5. An extra stop is credited from the moment of the call.

-- Everything one action wrote is found by its group. Without this index each call read the whole history of the organisation.
create index events_group_idx on public.events (entity_id, (coalesce(data ->> 'group', client_event_id::text)));

create or replace function private.group_event(p_entity uuid, p_cid uuid)
returns uuid
language sql
stable security definer
set search_path = ''
as $$
  select e.id from public.events e
  where e.entity_id = p_entity and coalesce(e.data ->> 'group', e.client_event_id::text) = p_cid::text
  order by e.seq desc limit 1
$$;

-- ---------------------------------------------------------------- 1. the locking order
-- Every action on the flow of a branch takes this lock before it locks a row. Rows after it: shift, booking, queue,
-- visit, then the visit's tokens and jobs. The nightly jobs skip a visit somebody else holds, so they need no branch lock.
create function private.lock_branch(variadic p_locations uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare l uuid;
begin
  for l in select distinct x from unnest(p_locations) x where x is not null order by x loop
    perform pg_advisory_xact_lock(hashtextextended('qd_branch:' || l::text, 0));
  end loop;
end;
$$;
revoke execute on function private.lock_branch(uuid[]) from public, anon;

-- Locks a token, its visit first. Null when the visit was closed in the meantime.
create function private.lock_token(p_entry uuid)
returns public.queue_entries
language plpgsql
security definer
set search_path = ''
as $$
declare q public.queue_entries;
begin
  perform 1 from public.visits where id = (select visit_id from public.queue_entries where id = p_entry) for update;
  select * into q from public.queue_entries where id = p_entry for update;
  return q;
end;
$$;
revoke execute on function private.lock_token(uuid) from public, anon;

-- ---------------------------------------------------------------- 2. whose line is it
-- The shift that has a counter now. The running shift keeps it to its end. The next one may start up to 30 minutes
-- early, but only while the running one has nobody waiting or at the counter and the next one has. A shift past its end
-- keeps the counter inside its overrun time until the next one begins, or until its line is empty. The next one has
-- begun when its time has come, or when it has already called somebody here.
create or replace function private.counter_shift(p_counter uuid)
returns public.shifts
language plpgsql
stable security definer
set search_path = ''
as $$
declare v_now public.shifts; v_next public.shifts; cur public.queue_entries;
begin
  select s.* into v_now from public.shifts s
  where s.counter_id = p_counter and s.status = 'active' and s.business_date = private.business_date(s.location_id)
    and now() >= s.starts_at and now() < s.ends_at + make_interval(mins => coalesce(s.overrun_minutes, 15))
  order by s.starts_at desc limit 1;
  select s.* into v_next from public.shifts s
  where s.counter_id = p_counter and s.status = 'active' and s.business_date = private.business_date(s.location_id)
    and now() >= s.starts_at - interval '30 minutes' and now() < s.starts_at
  order by s.starts_at limit 1;
  if v_next.id is null then return v_now; end if;
  if v_now.id is null then return v_next; end if;
  if now() >= v_now.ends_at and exists (select 1 from public.queue_entries q where q.queue_id = v_next.queue_id and q.shift_id = v_next.id
             and q.called_by_counter_id = p_counter and q.last_called_at is not null) then return v_next; end if;
  cur := private.counter_current(p_counter);
  if cur.id is not null then return case when cur.shift_id = v_next.id then v_next else v_now end; end if;
  -- Somebody waits for the running shift, or was left over by an earlier one.
  if exists (select 1 from public.queue_entries q join public.shifts x on x.id = q.shift_id
             where q.queue_id = v_now.queue_id and q.closed_at is null and q.state in ('waiting', 'moved_back')
               and (x.id = v_now.id or x.status <> 'active' or x.ends_at <= now())) then return v_now; end if;
  if now() < v_now.ends_at and not exists (select 1 from public.queue_entries q
             where q.queue_id = v_next.queue_id and q.closed_at is null and q.state in ('waiting', 'moved_back') and q.shift_id = v_next.id) then
    return v_now;
  end if;
  return v_next;
end;
$$;

-- Is a shift open for its own visitors: from 30 minutes before its start to its end.
create function private.shift_running(s public.shifts)
returns boolean
language sql
stable security definer
set search_path = ''
as $$
  select s.id is not null and s.status = 'active' and now() >= s.starts_at - interval '30 minutes' and now() < s.ends_at
$$;
revoke execute on function private.shift_running(public.shifts) from public, anon;

-- One counter has one queue, and two shifts may follow each other there. A token stands in the line of its own shift.
-- Once that shift has ended or was cancelled, it stands in the line of the shift that has the counter.
-- This gives the shifts whose tokens stand in the line of p_shift.
create function private.line_of(p_shift uuid)
returns uuid[]
language plpgsql
stable security definer
set search_path = ''
as $$
declare s public.shifts; v_holder uuid;
begin
  select * into s from public.shifts where id = p_shift;
  if s.id is null then return '{}'; end if;
  v_holder := (private.counter_shift(s.counter_id)).id;
  if v_holder = s.id then
    return array[s.id] || array(select distinct q.shift_id from public.queue_entries q join public.shifts x on x.id = q.shift_id
      where q.queue_id = s.queue_id and q.closed_at is null and x.id <> s.id and (x.status <> 'active' or x.ends_at <= now()));
  end if;
  return case when v_holder is not null and (s.status <> 'active' or s.ends_at <= now()) then '{}'::uuid[] else array[s.id] end;
end;
$$;
revoke execute on function private.line_of(uuid) from public, anon;

-- How many wait: in a whole queue, in the line of one shift, or before one token of that shift.
drop function private.waiting_ahead(uuid, numeric);
create function private.waiting_ahead(p_queue uuid, p_sort_key numeric default null, p_shift uuid default null)
returns integer
language plpgsql
stable security definer
set search_path = ''
as $$
declare s public.shifts; v_line uuid[];
begin
  if p_shift is null then
    return (select count(*) from public.queue_entries q
      where q.queue_id = p_queue and q.closed_at is null and q.state in ('waiting', 'moved_back') and (p_sort_key is null or q.sort_key < p_sort_key));
  end if;
  select * into s from public.shifts where id = p_shift;
  if p_sort_key is not null and (s.status <> 'active' or s.ends_at <= now()) then
    -- A token left over from this shift stands in the line of whoever has the counter.
    select * into s from public.shifts where id = coalesce((private.counter_shift(s.counter_id)).id, s.id);
  end if;
  v_line := private.line_of(s.id);
  return (select count(*) from public.queue_entries q
    where q.queue_id = p_queue and q.closed_at is null and q.state in ('waiting', 'moved_back')
      and case when q.shift_id = any (v_line) then p_sort_key is null or q.sort_key < p_sort_key
        -- An earlier shift goes first, a later one after.
        else p_sort_key is not null and (select x.starts_at from public.shifts x where x.id = q.shift_id) < s.starts_at end);
end;
$$;
revoke execute on function private.waiting_ahead(uuid, numeric, uuid) from public, anon;

-- The tokens in the line of a shift, first to last.
create function private.line_ids(s public.shifts)
returns uuid[]
language sql
stable security definer
set search_path = ''
as $$
  select coalesce(array_agg(q.id order by q.sort_key), '{}') from public.queue_entries q
  where q.queue_id = s.queue_id and q.closed_at is null and q.state in ('waiting', 'moved_back')
    and q.shift_id = any ((select private.line_of(s.id))::uuid[])
$$;
revoke execute on function private.line_ids(public.shifts) from public, anon;


drop function private.key_after_waiting(uuid, integer, uuid);
create or replace function private.key_after_waiting(p_queue uuid, p_n integer, p_exclude uuid default null, p_shift uuid default null)
 returns numeric
 language plpgsql
 stable security definer
 set search_path = ''
as $$
declare a numeric; b numeric; v_head numeric;
begin
  if p_n <= 0 then
    select min(sort_key) into v_head from public.queue_entries
    where queue_id = p_queue and closed_at is null and state in ('waiting', 'moved_back') and id is distinct from p_exclude and (p_shift is null or shift_id = any ((select private.line_of(p_shift))::uuid[]));
    return coalesce(v_head - 1, extract(epoch from now())::numeric);
  end if;
  select sort_key into a from public.queue_entries
  where queue_id = p_queue and closed_at is null and state in ('waiting', 'moved_back') and id is distinct from p_exclude and (p_shift is null or shift_id = any ((select private.line_of(p_shift))::uuid[]))
  order by sort_key offset p_n - 1 limit 1;
  if a is null then
    select max(sort_key) into a from public.queue_entries
    where queue_id = p_queue and closed_at is null and state in ('waiting', 'moved_back') and id is distinct from p_exclude and (p_shift is null or shift_id = any ((select private.line_of(p_shift))::uuid[]));
    return coalesce(a + 1, extract(epoch from now())::numeric);
  end if;
  select sort_key into b from public.queue_entries
  where queue_id = p_queue and closed_at is null and state in ('waiting', 'moved_back') and id is distinct from p_exclude and (p_shift is null or shift_id = any ((select private.line_of(p_shift))::uuid[])) and sort_key > a
  order by sort_key limit 1;
  return case when b is null then a + 1 else (a + b) / 2 end;
end;
$$;
revoke execute on function private.key_after_waiting(uuid, integer, uuid, uuid) from public, anon;

-- ---------------------------------------------------------------- 3. served
-- Who is serving a token at a counter: the provider whose shift called it. Direct tokens were never called.
create function private.serving_provider(q public.queue_entries)
returns uuid
language sql
stable security definer
set search_path = ''
as $$
  select coalesce((select (e.data ->> 'serving_provider_id')::uuid from public.events e
    where e.queue_entry_id = q.id and e.kind = 'queue.called' and not exists (select 1 from public.events r where r.reverses_event_id = e.id)
    order by e.seq desc limit 1), q.provider_id)
$$;
revoke execute on function private.serving_provider(public.queue_entries) from public, anon;

create or replace function private.call_entry(p_entity uuid, p_counter uuid, p_cid uuid, p_entry uuid, s shifts, p_kind text, p_data jsonb DEFAULT '{}'::jsonb, p_reason text DEFAULT NULL::text)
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
  perform private.qe_event(p_entity, s.location_id, p_kind, private.sub_event_id(p_cid, 'call'), p_cid, p_entry, p_counter, v_before,
    p_data || jsonb_build_object('serving_provider_id', s.provider_id, 'serving_shift_id', s.id), p_reason);
end;
$$;

create or replace function private.qe_event(p_entity uuid, p_location uuid, p_kind text, p_cid uuid, p_group uuid, p_entry uuid, p_counter uuid, p_before jsonb, p_data jsonb DEFAULT '{}'::jsonb, p_reason text DEFAULT NULL::text)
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
      -- A close after the business day still belongs to the day of the visit.
      'business_date', coalesce(p_data ->> 'business_date', private.business_date(p_location)::text)),
    null, v_visit, p_counter, p_reason, p_entry);
  update public.visits set last_activity_at = now() where id = v_visit;
  return v_id;
end;
$$;

drop function private.serve_current(uuid, uuid, uuid, public.shifts);
-- Marks a token as served. When nobody pressed Finish or Call next the end is a guess (p_guessed): it counts as served,
-- and its length stays out of every average.
create function private.serve_token(p_entity uuid, p_cid uuid, p_entry uuid, p_guessed boolean default false, p_end timestamptz default null, p_date date default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare q public.queue_entries; v_before jsonb; v_secs int;
begin
  q := private.lock_token(p_entry);
  if q.id is null or q.closed_at is not null then return null; end if;
  v_before := private.qe_snap(q.id);
  v_secs := greatest(0, extract(epoch from coalesce(p_end, clock_timestamp()) - coalesce(q.last_called_at, q.entered_at))::int);
  update public.queue_entries set state = 'served', closed_at = now() where id = q.id;
  perform private.qe_event(p_entity, q.location_id, 'queue.served', private.sub_event_id(p_cid, 'served'), p_cid, q.id, q.called_by_counter_id, v_before,
    jsonb_strip_nulls(jsonb_build_object('service_seconds', v_secs, 'provider_id', private.serving_provider(q),
      -- Low confidence (03 §6): the service began by grace straight after a recall, or nobody pressed at its end.
      'low_confidence', p_guessed or (q.recall_count > 0 and q.label is distinct from 'direct'), 'shift_id', q.shift_id,
      'end_guessed', case when p_guessed then true end, 'business_date', p_date)));
  return q.id;
end;
$$;
revoke execute on function private.serve_token(uuid, uuid, uuid, boolean, timestamptz, date) from public, anon;

-- ---------------------------------------------------------------- 4. what the button was showing
create function private.require_seen(p_seen jsonb, p_current uuid, p_next uuid)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_seen is null or jsonb_typeof(p_seen) <> 'object' then return; end if;
  if (p_seen ? 'current' and p_seen ->> 'current' is distinct from p_current::text)
    or (p_seen ? 'next' and p_seen ->> 'next' is distinct from p_next::text) then
    perform private.fail('queue_moved_on');
  end if;
end;
$$;
revoke execute on function private.require_seen(jsonb, uuid, uuid) from public, anon;

-- Calls the first of the line. The line is the one the button showed: it is read before the present visitor is served or
-- moved back, because the counter can go to another shift at that moment. The nightly job may close a visit in the same
-- moment; then the one after is called.
create function private.call_head(p_entity uuid, p_counter uuid, p_cid uuid, s public.shifts, p_line uuid[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid; q public.queue_entries;
begin
  foreach v_id in array p_line loop
    q := private.lock_token(v_id);
    if q.closed_at is null and q.state in ('waiting', 'moved_back') then
      perform private.call_entry(p_entity, p_counter, p_cid, v_id, s, 'queue.called');
      return v_id;
    end if;
  end loop;
  return null;
end;
$$;
revoke execute on function private.call_head(uuid, uuid, uuid, public.shifts, uuid[]) from public, anon;

create function private.counter_place(p_counter uuid, p_entity uuid)
returns uuid
language sql
stable security definer
set search_path = ''
as $$ select location_id from public.counters where id = p_counter and entity_id = p_entity $$;
revoke execute on function private.counter_place(uuid, uuid) from public, anon;

drop function public.call_next(uuid, uuid);
create function public.call_next(p_client_event_id uuid, p_counter_id uuid, p_seen jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); v_prior jsonb; s public.shifts; cur public.queue_entries; v_next uuid; v_line uuid[];
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'call_next');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch(private.counter_place(p_counter_id, v_entity));
  s := private.require_caller(p_counter_id);
  perform 1 from public.queues where id = s.queue_id for update;
  cur := private.counter_current(p_counter_id);
  v_line := private.line_ids(s);
  perform private.require_seen(p_seen, cur.id, v_line[1]);
  if cur.id is not null then perform private.serve_token(v_entity, p_client_event_id, cur.id); end if;
  v_next := private.call_head(v_entity, p_counter_id, p_client_event_id, s, v_line);
  perform private.after_call(s.location_id, p_counter_id, s.queue_id, s.hall_id, 'queue.called');
  return private.receipt_put(v_entity, p_client_event_id, 'call_next', jsonb_build_object('called', v_next, 'event_id', private.group_event(v_entity, p_client_event_id)));
end;
$$;
revoke execute on function public.call_next(uuid, uuid, jsonb) from public, anon;
grant execute on function public.call_next(uuid, uuid, jsonb) to authenticated;

-- May this person call at this counter for this shift?
create function private.may_call(c public.counters, s public.shifts)
returns boolean
language plpgsql
stable security definer
set search_path = ''
as $$
declare v_uid uuid := (select auth.uid()); v_provider_user uuid; v_ok boolean := false;
begin
  select user_id into v_provider_user from public.providers where id = s.provider_id;
  -- An operator calls in their own waiting areas, or at a counter they were put at.
  if c.call_by in ('operator', 'both') and private.has_permission('calls.manage')
     and (private.runs_hall(s.hall_id) or exists (select 1 from public.user_counters uc where uc.user_id = v_uid and uc.counter_id = c.id)) then v_ok := true; end if;
  if not v_ok and c.call_by in ('provider', 'both') and private.has_permission('calls.create')
     and (v_provider_user = v_uid or exists (select 1 from public.user_counters uc where uc.user_id = v_uid and uc.counter_id = c.id)) then
    v_ok := true;
  end if;
  return v_ok;
end;
$$;
revoke execute on function private.may_call(public.counters, public.shifts) from public, anon;

create or replace function private.require_caller(p_counter uuid)
 returns shifts
 language plpgsql
 security definer
 set search_path = ''
as $$
declare c public.counters; s public.shifts;
begin
  select * into c from public.counters where id = p_counter and entity_id = private.require_entity() and deleted_at is null;
  if c.id is null or c.type <> 'service' then perform private.fail('invalid_counter'); end if;
  perform set_config('qd.checked_module', 'calling', true);
  perform private.require_location(c.location_id);
  s := private.counter_shift(p_counter);
  if s.id is null then perform private.fail('no_shift_now'); end if;
  if not private.may_call(c, s) then perform private.fail('forbidden', 'calls.create'); end if;
  return s;
end;
$$;

-- Who may finish the visitor at a counter: whoever may call there now, and the provider or operator of the shift that
-- called this visitor, also after that shift has ended.
create function private.require_finisher(p_counter uuid)
returns public.shifts
language plpgsql
security definer
set search_path = ''
as $$
declare c public.counters; s public.shifts; q public.queue_entries;
begin
  select * into c from public.counters where id = p_counter and entity_id = private.require_entity() and deleted_at is null;
  if c.id is null or c.type <> 'service' then perform private.fail('invalid_counter'); end if;
  perform set_config('qd.checked_module', 'calling', true);
  perform private.require_location(c.location_id);
  q := private.counter_current(p_counter);
  if q.id is not null then
    select x.* into s from public.shifts x where x.id = coalesce((select (e.data ->> 'serving_shift_id')::uuid from public.events e
      where e.queue_entry_id = q.id and e.kind = 'queue.called' and not exists (select 1 from public.events r where r.reverses_event_id = e.id)
      order by e.seq desc limit 1), q.shift_id);
    if s.id is not null and private.may_call(c, s) then return s; end if;
  end if;
  return private.require_caller(p_counter);
end;
$$;
revoke execute on function private.require_finisher(uuid) from public, anon;

-- Finish: the visitor at the counter is done, and nobody is called.
create function public.finish_visitor(p_client_event_id uuid, p_counter_id uuid, p_seen jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); v_prior jsonb; s public.shifts; cur public.queue_entries;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'finish_visitor');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch(private.counter_place(p_counter_id, v_entity));
  s := private.require_finisher(p_counter_id);
  perform 1 from public.queues where id = s.queue_id for update;
  cur := private.counter_current(p_counter_id);
  perform private.require_seen(p_seen, cur.id, (private.line_ids(s))[1]);
  if cur.id is null then perform private.fail('nothing_called'); end if;
  if private.serve_token(v_entity, p_client_event_id, cur.id) is null then perform private.fail('queue_moved_on'); end if;
  perform private.after_call(s.location_id, p_counter_id, s.queue_id, s.hall_id, 'queue.served');
  return private.receipt_put(v_entity, p_client_event_id, 'finish_visitor', jsonb_build_object('served', cur.id, 'event_id', private.group_event(v_entity, p_client_event_id)));
end;
$$;
revoke execute on function public.finish_visitor(uuid, uuid, jsonb) from public, anon;
grant execute on function public.finish_visitor(uuid, uuid, jsonb) to authenticated;

drop function public.call_again(uuid, uuid);
create or replace function public.call_again(p_client_event_id uuid, p_counter_id uuid, p_seen jsonb default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); v_prior jsonb; s public.shifts; q public.queue_entries; v_n int;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'call_again');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch(private.counter_place(p_counter_id, v_entity));
  s := private.require_caller(p_counter_id);
  perform 1 from public.queues where id = s.queue_id for update;
  q := private.counter_current(p_counter_id);
  perform private.require_seen(p_seen, q.id, (private.line_ids(s))[1]);
  if q.id is not null then q := private.lock_token(q.id); end if;
  if q.id is null or q.closed_at is not null then perform private.fail('nothing_called'); end if;
  v_n := (private.queue_rules(v_entity, s.location_id) ->> 'recall_limit')::int;
  if q.recall_count >= v_n then perform private.fail('recall_limit_reached'); end if;
  perform private.call_entry(v_entity, p_counter_id, p_client_event_id, q.id, s, 'queue.recalled', jsonb_build_object('recall', q.recall_count + 1));
  perform private.after_call(s.location_id, p_counter_id, s.queue_id, s.hall_id, 'queue.recalled');
  return private.receipt_put(v_entity, p_client_event_id, 'call_again', jsonb_build_object('recall', q.recall_count + 1, 'event_id', private.group_event(v_entity, p_client_event_id)));
end;
$$;

revoke execute on function public.call_again(uuid, uuid, jsonb) from public, anon;
grant execute on function public.call_again(uuid, uuid, jsonb) to authenticated;

drop function public.move_back_and_call_next(uuid, uuid);
create or replace function public.move_back_and_call_next(p_client_event_id uuid, p_counter_id uuid, p_seen jsonb default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare
  v_entity uuid := private.require_entity(); v_prior jsonb; s public.shifts; q public.queue_entries; r jsonb; v_before jsonb;
  v_next uuid; v_missed boolean; v_line uuid[];
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'move_back');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch(private.counter_place(p_counter_id, v_entity));
  s := private.require_caller(p_counter_id);
  perform 1 from public.queues where id = s.queue_id for update;
  q := private.counter_current(p_counter_id);
  v_line := private.line_ids(s);
  perform private.require_seen(p_seen, q.id, v_line[1]);
  if q.id is not null then q := private.lock_token(q.id); end if;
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
      sort_key = private.key_after_waiting(s.queue_id, (r ->> 'moveback_places')::int, q.id, s.id)
    where id = q.id;
    perform private.qe_event(v_entity, s.location_id, 'queue.moved_back', private.sub_event_id(p_client_event_id, 'moved'), p_client_event_id, q.id, p_counter_id, v_before,
      jsonb_build_object('places', (r ->> 'moveback_places')::int));
  end if;
  v_next := private.call_head(v_entity, p_counter_id, p_client_event_id, s, v_line);
  perform private.after_call(s.location_id, p_counter_id, s.queue_id, s.hall_id, 'queue.moved_back');
  return private.receipt_put(v_entity, p_client_event_id, 'move_back', jsonb_build_object('missed', v_missed, 'called', v_next, 'event_id', private.group_event(v_entity, p_client_event_id)));
end;
$$;

revoke execute on function public.move_back_and_call_next(uuid, uuid, jsonb) from public, anon;
grant execute on function public.move_back_and_call_next(uuid, uuid, jsonb) to authenticated;

drop function public.call_token(uuid, uuid, uuid);
create or replace function public.call_token(p_client_event_id uuid, p_counter_id uuid, p_entry_id uuid, p_seen jsonb default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare
  v_entity uuid := private.require_entity(); v_prior jsonb; s public.shifts; q public.queue_entries; cur public.queue_entries; v_head uuid; v_uid uuid := (select auth.uid());
  v_may_skip boolean; v_own public.shifts;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'call_token');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch(private.counter_place(p_counter_id, v_entity));
  s := private.require_caller(p_counter_id);
  perform 1 from public.queues where id = s.queue_id for update;
  cur := private.counter_current(p_counter_id);
  perform private.require_seen(p_seen, cur.id, (private.line_ids(s))[1]);
  if exists (select 1 from public.queue_entries where id = p_entry_id and entity_id = v_entity) then q := private.lock_token(p_entry_id); end if;
  if q.state = 'missed' and q.queue_id = s.queue_id and q.shift_id <> s.id then
    -- A missed visitor of a shift that is still open is called for that shift, also while the other one has the counter.
    select * into v_own from public.shifts where id = q.shift_id;
    if private.shift_running(v_own) and private.may_call((select c from public.counters c where c.id = p_counter_id), v_own) then s := v_own; end if;
  end if;
  if q.id is null or q.queue_id <> s.queue_id or (q.shift_id <> s.id and q.shift_id <> all (private.line_of(s.id))) then perform private.fail('not_in_this_queue'); end if;
  if q.state = 'served' then perform private.fail('needs_returning'); end if;
  if q.closed_at is not null or q.state not in ('waiting', 'moved_back', 'missed') then perform private.fail('not_waiting'); end if;
  if q.state = 'missed' and not private.has_permission('calls.manage') then perform private.fail('forbidden', 'calls.manage'); end if;
  v_head := (private.line_ids(s))[1];
  if q.state <> 'missed' and v_head is distinct from q.id then
    v_may_skip := private.has_permission('calls.out_of_order') or private.has_permission('calls.manage')
      or coalesce(private.setting_value(v_entity, 'calls.provider_out_of_order', s.location_id, 'user', v_uid), 'false'::jsonb) = 'true'::jsonb;
    if not v_may_skip then perform private.fail('forbidden', 'calls.out_of_order'); end if;
    perform private.write_event(v_entity, s.location_id, 'call.out_of_order', private.sub_event_id(p_client_event_id, 'ooo'),
      jsonb_build_object('group', p_client_event_id, 'skipped_head', v_head), null, q.visit_id, p_counter_id, null, q.id);
  end if;
  if cur.id is not null then perform private.serve_token(v_entity, p_client_event_id, cur.id); end if;
  perform private.call_entry(v_entity, p_counter_id, p_client_event_id, q.id, s, 'queue.called', jsonb_build_object('manual', true, 'from_missed', q.state = 'missed'));
  perform private.after_call(s.location_id, p_counter_id, s.queue_id, s.hall_id, 'queue.called');
  return private.receipt_put(v_entity, p_client_event_id, 'call_token', jsonb_build_object('called', q.id, 'event_id', private.group_event(v_entity, p_client_event_id)));
end;
$$;

revoke execute on function public.call_token(uuid, uuid, uuid, jsonb) from public, anon;
grant execute on function public.call_token(uuid, uuid, uuid, jsonb) to authenticated;

drop function public.direct_token(uuid, uuid, text);
create or replace function public.direct_token(p_client_event_id uuid, p_counter_id uuid, p_name text default null, p_seen jsonb default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('direct_tokens.create'); v_prior jsonb; s public.shifts; cur public.queue_entries; v_person uuid; v_visit uuid; v_entry uuid;
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'direct_token');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch(private.counter_place(p_counter_id, v_entity));
  s := private.require_caller(p_counter_id);
  perform 1 from public.queues where id = s.queue_id for update;
  if v_name is not null and char_length(v_name) > 80 then perform private.fail('invalid_name'); end if;
  cur := private.counter_current(p_counter_id);
  perform private.require_seen(p_seen, cur.id, (private.line_ids(s))[1]);
  if cur.id is not null then perform private.serve_token(v_entity, p_client_event_id, cur.id); end if;
  insert into public.persons (entity_id, contact_id, name, is_anonymous) values (v_entity, null, v_name, true) returning id into v_person;
  v_visit := private.open_visit(v_entity, p_client_event_id, 'direct', 'D', v_person, null, s, 1, p_counter_id, false, false);
  select id into v_entry from public.queue_entries where visit_id = v_visit;
  perform private.after_call(s.location_id, p_counter_id, s.queue_id, s.hall_id, 'visit.direct');
  perform private.audit(v_entity, 'visits.direct', 'visit', v_visit::text, '{}', s.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'direct_token', private.token_view(v_visit));
end;
$$;

revoke execute on function public.direct_token(uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.direct_token(uuid, uuid, text, jsonb) to authenticated;

-- ---------------------------------------------------------------- 5. closing a visit

-- Served by a provider (P-series: a job that moved past its first step, 02 §7.2).
create or replace function private.visit_served(p_visit uuid)
returns boolean
language sql
stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.events e where e.visit_id = p_visit and e.kind = 'queue.served'
      and not exists (select 1 from public.events r where r.reverses_event_id = e.id))
    or exists (select 1 from public.visits v join public.pipeline_orders o on o.visit_id = v.id
      where v.id = p_visit and v.kind = 'otc' and o.status <> 'undone' and o.stage_position > 1)
$$;

create or replace function private.close_visit(p_entity uuid, p_cid uuid, v visits, p_at timestamp with time zone, p_kind text, p_counter uuid DEFAULT NULL::uuid)
 returns uuid
 language plpgsql
 security definer
 set search_path = ''
as $$
declare q public.queue_entries; o public.pipeline_orders; v_before jsonb; v_outcome text; v_id uuid; v_n int := 0; v_served boolean;
begin
  for q in select * from public.queue_entries where visit_id = v.id and closed_at is null for update loop
    v_n := v_n + 1;
    -- With the provider for more than the 3 minutes of grace: served, though nobody pressed Finish.
    v_served := private.effective_state(q.state, q.last_called_at) = 'in_service';
    if v_served then
      perform private.serve_token(p_entity, p_cid, q.id, true, greatest(p_at, q.last_called_at), v.business_date);
    end if;
    if q.called_by_counter_id is not null then
      perform private.after_call(v.location_id, q.called_by_counter_id, q.queue_id, (select hall_id from public.shifts where id = q.shift_id), case when v_served then 'queue.served' else 'queue.left' end);
    end if;
    if q.called_by_counter_id is null then perform private.broadcast('queue:' || q.queue_id, 'queue.left', jsonb_build_object('queue_entry_id', q.id)); end if;
    continue when v_served;
    v_before := private.qe_snap(q.id);
    update public.queue_entries set state = case when q.state in ('waiting', 'moved_back', 'called') then 'left' else q.state end, closed_at = now()
    where id = q.id;
    perform private.qe_event(p_entity, v.location_id, 'queue.left', private.sub_event_id(p_cid, 'left' || v_n), p_cid, q.id, p_counter, v_before, jsonb_build_object('business_date', v.business_date));
  end loop;
  for o in select * from public.pipeline_orders where visit_id = v.id and status = 'open' for update loop
    v_n := v_n + 1;
    v_before := private.order_snap(o.id);
    update public.pipeline_orders set status = 'closed', closed_at = now() where id = o.id;
    perform private.order_event(p_entity, v.location_id, 'order.closed', private.sub_event_id(p_cid, 'order' || v_n), p_cid, o.id, p_counter, v_before);
  end loop;
  v_outcome := case when private.visit_served(v.id) then 'complete' else 'incomplete' end;
  v_before := private.visit_snap(v.id);
  update public.visits set status = 'closed', outcome = v_outcome, checked_out_at = p_at, checkout_kind = p_kind where id = v.id;
  v_id := private.write_event(p_entity, v.location_id, 'visit.checked_out', p_cid,
    jsonb_build_object('group', p_cid, 'checkout_kind', p_kind, 'outcome', v_outcome, 'checked_out_at', p_at,
      'business_date', v.business_date, 'visit_before', v_before, 'visit_after', private.visit_snap(v.id)),
    null, v.id, p_counter);
  perform private.broadcast_location(v.location_id, 'visit.checked_out', jsonb_build_object('visit_id', v.id));
  return v_id;
end;
$$;

-- ---------------------------------------------------------------- 6. credit for an extra stop
-- The provider the visitor is with, counted from the call; else the last one who served them.
create or replace function private.last_served_provider(p_visit uuid)
returns uuid
language sql
stable security definer
set search_path = ''
as $$
  select coalesce(
    (select private.serving_provider(q) from public.queue_entries q
      where q.visit_id = p_visit and q.closed_at is null and q.state in ('called', 'in_service') order by q.last_called_at desc limit 1),
    (select (e.data ->> 'provider_id')::uuid from public.events e
      where e.visit_id = p_visit and e.kind = 'queue.served' and not exists (select 1 from public.events r where r.reverses_event_id = e.id)
      order by e.seq desc limit 1))
$$;

create or replace function private.facts_for_day(p_location uuid, p_date date)
 returns SETOF report_facts
 language plpgsql
 stable security definer
 set search_path = ''
as $$
declare
  v_entity uuid;
  v_tz text := private.location_tz(p_location);
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_from timestamptz;
  v_to timestamptz;
begin
  select entity_id into v_entity from public.locations where id = p_location;
  if v_entity is null then return; end if;
  v_day_start := (p_date::timestamp + make_interval(hours => coalesce((select day_start_hour from public.locations where id = p_location), 0))) at time zone v_tz;
  v_day_end := v_day_start + interval '1 day';
  -- Events of the day's visits can come a little after the day ends (day-end sweep).
  v_from := v_day_start - interval '2 hours';
  v_to := v_day_end + interval '6 hours';

  return query
  with ev as (
    select e.* from public.events e
    where e.entity_id = v_entity and e.location_id = p_location and e.occurred_at >= v_from and e.occurred_at < v_to
    union all
    -- A visit of this day that was closed or corrected later.
    select e.* from public.visits v join public.events e on e.visit_id = v.id
    where v.location_id = p_location and v.business_date = p_date and e.occurred_at >= v_to
  ),
  live as (select * from ev e where e.reverses_event_id is null and not exists (select 1 from ev r where r.reverses_event_id = e.id)),
  vis as (
    select v.*, b.source_kind, b.bracket_start as b_bracket from public.visits v left join public.bookings b on b.id = v.booking_id
    where v.location_id = p_location and v.business_date = p_date and v.status <> 'undone'
  ),
  served as (
    select e.*, (e.data ->> 'provider_id')::uuid as prov, (e.data ->> 'service_seconds')::numeric as secs,
      coalesce((e.data ->> 'low_confidence')::boolean, false) as low
    from live e where e.kind = 'queue.served' and (e.data ->> 'business_date')::date = p_date
  ),
  medians as materialized (
    select x.prov, percentile_cont(0.5) within group (order by (e.data ->> 'service_seconds')::numeric) as med
    from (select distinct prov from served) x
    join public.events e on e.kind = 'queue.served' and e.entity_id = v_entity and (e.data ->> 'provider_id')::uuid = x.prov
      and e.occurred_at >= v_day_start - interval '30 days' and e.occurred_at < v_day_start
      and not coalesce((e.data ->> 'low_confidence')::boolean, false)
    group by x.prov
  ),
  first_call as (
    select e.queue_entry_id, min(e.occurred_at) as at, (array_agg(e.counter_id order by e.occurred_at))[1] as counter_id,
           (array_agg(e.actor_user_id order by e.occurred_at))[1] as actor
    from live e where e.kind in ('queue.called', 'queue.recalled') and e.queue_entry_id is not null
    group by e.queue_entry_id
  ),
  entries as (
    select q.* from public.queue_entries q join vis v on v.id = q.visit_id where q.state <> 'undone'
  ),
  -- The call that led to the service: the last one, not counting recalls.
  last_call as (
    select e.queue_entry_id, max(e.occurred_at) as at from live e where e.kind = 'queue.called' and e.queue_entry_id is not null group by e.queue_entry_id
  ),
  -- Onward visits: taps and orders, credited to the last provider who had called the visitor by then, once served (D-0302).
  onward as (
    select distinct on (o.visit_id, o.target) o.visit_id, o.target, o.kind, o.counter_id, o.pipeline_id,
      (select s2.prov from served s2 left join last_call lc on lc.queue_entry_id = s2.queue_entry_id
        cross join lateral (select coalesce(lc.at, (s2.data -> 'before' ->> 'last_called_at')::timestamptz, s2.occurred_at) as called_at) c
        where s2.visit_id = o.visit_id and c.called_at <= o.at order by c.called_at desc limit 1) as credited
    from (
      select e.visit_id, e.counter_id as target, 'touchpoint' as kind, e.counter_id, null::uuid as pipeline_id, e.occurred_at as at
        from live e where e.kind = 'touch.tapped' and e.visit_id in (select id from vis)
      union all
      select po.visit_id, po.pipeline_id, 'pipeline', po.entry_counter_id, po.pipeline_id, po.opened_at
        from public.pipeline_orders po where po.visit_id in (select id from vis) and po.status <> 'undone'
    ) o
    order by o.visit_id, o.target, o.at
  ),
  facts as (
  -- visit
  select v_entity, p_location, p_date, 'visit', v.first_provider_id, v.source_counter_id, v.created_by, null::uuid,
    case when v.kind = 'booking' and v.source_kind = 'link' then 'link' else v.kind end,
    v.status = 'closed' and v.outcome = 'complete',
    extract(hour from v.checked_in_at at time zone v_tz)::smallint, extract(isodow from v.checked_in_at at time zone v_tz)::smallint,
    case when v.status = 'closed' and v.outcome = 'complete' then extract(epoch from v.checked_out_at - v.checked_in_at) end,
    jsonb_build_object('series', v.token_series, 'checkout_kind', v.checkout_kind, 'headcount', v.headcount)
  from vis v
  union all
  -- service
  select v_entity, p_location, p_date, 'service', s.prov, s.counter_id, s.actor_user_id, null,
    case when s.low then 'low' when s.secs < 30 then 'short' when m.med is not null and s.secs > 4 * m.med then 'long' else 'ok' end,
    not s.low and s.secs >= 30 and (m.med is null or s.secs <= 4 * m.med),
    extract(hour from s.occurred_at at time zone v_tz)::smallint, extract(isodow from s.occurred_at at time zone v_tz)::smallint,
    s.secs, '{}'::jsonb
  from served s left join medians m on m.prov = s.prov
  union all
  -- served_visit: each provider who served a visit, once per visit
  select distinct v_entity, p_location, p_date, 'served_visit', s.prov, null::uuid, null::uuid, s.visit_id, null::text, null::boolean,
    null::smallint, null::smallint, null::numeric, '{}'::jsonb
  from served s
  union all
  -- wait: arrival in a queue (check-in, return or transfer-in) to its first call
  select v_entity, p_location, p_date, 'wait', q.provider_id, fc.counter_id, fc.actor, null, coalesce(q.label, 'new'), true,
    extract(hour from q.entered_at at time zone v_tz)::smallint, extract(isodow from q.entered_at at time zone v_tz)::smallint,
    greatest(0, extract(epoch from fc.at - q.entered_at)), '{}'::jsonb
  from entries q join first_call fc on fc.queue_entry_id = q.id
  where q.label is distinct from 'direct'
  union all
  -- onward: once per touchpoint or pipeline per visit; provider null = before any service
  select v_entity, p_location, p_date, 'onward', o.credited, o.counter_id, null, o.target, o.kind, o.credited is not null,
    null, null, null, '{}'::jsonb
  from onward o
  union all
  select v_entity, p_location, p_date, 'onward_any', o.credited, null, null, null, null, true, null, null, null,
    jsonb_build_object('targets', jsonb_agg(distinct o.target))
  from onward o where o.credited is not null group by o.visit_id, o.credited
  union all
  -- lost: missed and walked out
  select v_entity, p_location, p_date, 'lost', q.provider_id, null, null, null,
    case when q.state = 'missed' then 'missed' else 'walked_out' end, null,
    extract(hour from q.entered_at at time zone v_tz)::smallint, extract(isodow from q.entered_at at time zone v_tz)::smallint,
    case when q.state = 'left' then extract(epoch from q.closed_at - q.entered_at) end, '{}'::jsonb
  from entries q join vis v on v.id = q.visit_id
  where (q.state = 'missed' or (q.state = 'left' and not exists (select 1 from served s where s.visit_id = q.visit_id)))
  union all
  -- lost: no-shows and declined, by the booked provider
  select v_entity, p_location, p_date, 'lost', b.provider_id, null, null, null, case b.outcome when 'no_show' then 'no_show' else 'declined' end, null,
    extract(hour from b.bracket_start at time zone v_tz)::smallint, extract(isodow from b.bracket_start at time zone v_tz)::smallint, null, '{}'::jsonb
  from public.bookings b
  where b.location_id = p_location and b.business_date = p_date and b.outcome in ('no_show', 'showed_declined')
  union all
  -- booking: by the booked day; lead time, source, show-up and arrival drift
  select v_entity, p_location, p_date, 'booking', b.provider_id, b.source_counter_id, b.source_user_id, b.booking_link_id, b.source_kind,
    v.id is not null,
    extract(hour from b.bracket_start at time zone v_tz)::smallint, extract(isodow from b.bracket_start at time zone v_tz)::smallint,
    greatest(0, extract(epoch from b.bracket_start - b.created_at)),
    case when v.id is null then '{}'::jsonb else jsonb_build_object(
      'drift_seconds', extract(epoch from v.checked_in_at - b.bracket_start),
      'inside', v.checked_in_at >= b.bracket_start and v.checked_in_at < b.bracket_start + interval '30 minutes') end
  from public.bookings b
  left join public.visits v on v.booking_id = b.id and v.status <> 'undone'
  where b.location_id = p_location and b.business_date = p_date and coalesce(b.outcome, '') <> 'moved'
  union all
  -- discipline (report 2), on the day the action happened
  select v_entity, p_location, p_date, 'discipline', null, e.counter_id, e.actor_user_id, null,
    case e.kind when 'no_mobile.used' then 'no_mobile' when 'cap.override' then 'cap_override' when 'event.undone' then 'undo'
      when 'call.out_of_order' then 'out_of_order' when 'guard.override' then 'guard_override' when 'event.corrected' then 'correction'
      else 'buffer_refused' end,
    null, extract(hour from e.occurred_at at time zone v_tz)::smallint, extract(isodow from e.occurred_at at time zone v_tz)::smallint, null, '{}'::jsonb
  from ev e
  where e.occurred_at >= v_day_start and e.occurred_at < v_day_end and e.actor_user_id is not null
    and (e.kind in ('event.undone', 'event.corrected', 'booking.refused')
         or (e.kind in ('no_mobile.used', 'cap.override', 'call.out_of_order', 'guard.override') and not exists (select 1 from ev r where r.reverses_event_id = e.id)))
  union all
  -- pipeline orders
  select v_entity, p_location, p_date, 'order', null, po.entry_counter_id, null, po.pipeline_id, po.status, po.ready_at is not null,
    extract(hour from po.opened_at at time zone v_tz)::smallint, extract(isodow from po.opened_at at time zone v_tz)::smallint,
    extract(epoch from po.ready_at - po.opened_at),
    jsonb_build_object('to_start', extract(epoch from po.started_at - po.opened_at), 'start_to_ready', extract(epoch from po.ready_at - po.started_at),
      'ready_to_collected', extract(epoch from po.collected_at - po.ready_at))
  from public.pipeline_orders po join vis v on v.id = po.visit_id where po.status <> 'undone'
  union all
  -- transfers: from provider, to provider, guard overridden
  select v_entity, p_location, p_date, 'transfer', qf.provider_id, null, e.actor_user_id, sh.provider_id, null,
    exists (select 1 from live g where g.kind = 'guard.override' and g.data ->> 'group' = e.data ->> 'group'),
    extract(hour from e.occurred_at at time zone v_tz)::smallint, extract(isodow from e.occurred_at at time zone v_tz)::smallint, null, '{}'::jsonb
  from live e join public.queue_entries qf on qf.id = e.queue_entry_id
  left join public.shifts sh on sh.id = (e.data ->> 'to_shift_id')::uuid
  where e.kind = 'queue.transferred_out' and (e.data ->> 'business_date')::date = p_date
  union all
  -- prompts: offered, and taken (a transfer started from it)
  select v_entity, p_location, p_date, 'prompt', null, e.counter_id, e.actor_user_id, null, e.data ->> 'prompt',
    coalesce(e.data ->> 'answer', '') in ('started', 'true') or (e.data -> 'answer') = 'true'::jsonb
      or coalesce((e.data -> 'answer' ->> 'taken')::boolean, false),
    extract(hour from e.occurred_at at time zone v_tz)::smallint, extract(isodow from e.occurred_at at time zone v_tz)::smallint, null, '{}'::jsonb
  from live e where e.kind = 'prompt.answered' and e.occurred_at >= v_day_start and e.occurred_at < v_day_end
  union all
  -- screens: offline seconds inside the day, recorded gaps plus a gap still open
  select v_entity, p_location, p_date, 'display_offline', null, null, null, d.id, null, null, null, null,
    coalesce((select sum(extract(epoch from least(o.ended_at, v_day_end) - greatest(o.started_at, v_day_start)))
              from public.display_outages o where o.display_id = d.id and o.ended_at > v_day_start and o.started_at < v_day_end), 0)
    + case when d.last_heartbeat_at is not null and d.last_heartbeat_at < now() - interval '90 seconds' and now() > v_day_start
           then greatest(0, extract(epoch from least(now(), v_day_end) - greatest(d.last_heartbeat_at, v_day_start))) else 0 end,
    '{}'::jsonb
  from public.displays d
  where d.location_id = p_location and d.deleted_at is null and d.paired_at is not null and d.paired_at < v_day_end
  union all
  -- the forecast against what happened: tokens present in the queue during each bracket
  select v_entity, p_location, p_date, 'forecast', f.provider_id, null, null, f.shift_id, null, null,
    extract(hour from f.bracket_start at time zone v_tz)::smallint, extract(isodow from f.bracket_start at time zone v_tz)::smallint, null,
    jsonb_build_object('bracket_start', f.bracket_start, 'predicted', f.predicted_percent,
      'actual', case when f.capacity = 0 then null else round(100.0 * (
        select count(*) from public.queue_entries q left join first_call fc on fc.queue_entry_id = q.id
        where q.shift_id = f.shift_id and q.state <> 'undone' and q.entered_at < f.bracket_end
          and coalesce(fc.at, q.closed_at, 'infinity'::timestamptz) >= f.bracket_start) / f.capacity) end)
  from public.bracket_forecasts f where f.location_id = p_location and f.business_date = p_date and f.bracket_start < now()
  )
  select x.*, now() from facts x;
end;
$$;

-- ---------------------------------------------------------------- 7. the other actions take the branch first

create or replace function public.checkout(p_client_event_id uuid, p_visit_id uuid, p_counter_id uuid DEFAULT NULL::uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('visits.checkout'); v_prior jsonb; v public.visits; v_id uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'checkout');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.visits where id = p_visit_id and entity_id = v_entity));
  v := private.open_visit_for(v_entity, p_visit_id);
  if p_counter_id is not null then perform private.require_at_counter(p_counter_id, v.location_id); end if;
  v_id := private.close_visit(v_entity, p_client_event_id, v, now(), 'manual', p_counter_id);
  perform private.audit(v_entity, 'visits.checked_out', 'visit', v.id::text, jsonb_build_object('kind', 'manual'), v.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'checkout',
    jsonb_build_object('event_id', v_id, 'outcome', (select outcome from public.visits where id = v.id)));
end;
$$;

create or replace function public.set_headcount(p_client_event_id uuid, p_visit_id uuid, p_headcount integer)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('visits.create'); v_prior jsonb; v public.visits; v_event uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_headcount');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.visits where id = p_visit_id and entity_id = v_entity));
  select * into v from public.visits where id = p_visit_id and entity_id = v_entity for update;
  if v.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(v.location_id);
  if v.status <> 'open' then perform private.fail('visit_closed'); end if;
  if p_headcount is null or p_headcount not between 1 and 50 then perform private.fail('invalid_headcount'); end if;
  update public.visits set headcount = p_headcount, last_activity_at = now() where id = v.id;
  v_event := private.write_event(v_entity, v.location_id, 'visit.headcount_set', p_client_event_id,
    jsonb_build_object('headcount', p_headcount, 'previous', v.headcount), null, v.id);
  perform private.broadcast('hall:' || v.hall_id, 'visit.headcount_set', jsonb_build_object('visit_id', v.id));
  perform private.audit(v_entity, 'visits.headcount_set', 'visit', v.id::text, jsonb_build_object('headcount', p_headcount), v.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'set_headcount', jsonb_build_object('ok', true, 'headcount', p_headcount, 'event_id', v_event));
end;
$$;

create or replace function public.set_tag(p_client_event_id uuid, p_visit_id uuid, p_tag_id uuid, p_on boolean)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('tags.assign'); v_prior jsonb; v public.visits; v_id uuid; v_has boolean;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_tag');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.visits where id = p_visit_id and entity_id = v_entity));
  v := private.open_visit_for(v_entity, p_visit_id);
  if not exists (select 1 from public.tags where id = p_tag_id and entity_id = v_entity and deleted_at is null) then perform private.fail('not_found'); end if;
  v_has := exists (select 1 from public.visit_tags where visit_id = v.id and tag_id = p_tag_id);
  if v_has = p_on then return private.receipt_put(v_entity, p_client_event_id, 'set_tag', jsonb_build_object('event_id', null)); end if;
  if p_on then
    insert into public.visit_tags (entity_id, visit_id, tag_id) values (v_entity, v.id, p_tag_id);
  else
    delete from public.visit_tags where visit_id = v.id and tag_id = p_tag_id;
  end if;
  v_id := private.write_event(v_entity, v.location_id, case when p_on then 'tag.set' else 'tag.removed' end, p_client_event_id,
    jsonb_build_object('group', p_client_event_id, 'tag_id', p_tag_id), null, v.id);
  perform private.broadcast_location(v.location_id, 'tag.set', jsonb_build_object('visit_id', v.id));
  return private.receipt_put(v_entity, p_client_event_id, 'set_tag', jsonb_build_object('event_id', v_id));
end;
$$;

create or replace function public.tap(p_client_event_id uuid, p_counter_id uuid, p_visit_id uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('touches.create'); v_prior jsonb; v public.visits; v_id uuid; v_provider uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'tap');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.visits where id = p_visit_id and entity_id = v_entity));
  v := private.open_visit_for(v_entity, p_visit_id);
  if not exists (select 1 from public.counters where id = p_counter_id and location_id = v.location_id and type = 'touchpoint' and deleted_at is null) then
    perform private.fail('invalid_counter');
  end if;
  perform private.require_at_counter(p_counter_id, v.location_id);
  if v.business_date <> private.business_date(v.location_id) then perform private.fail('not_today'); end if;
  v_provider := private.last_served_provider(v.id);
  v_id := private.write_event(v_entity, v.location_id, 'touch.tapped', p_client_event_id,
    jsonb_build_object('group', p_client_event_id, 'credited_provider_id', v_provider, 'business_date', v.business_date), null, v.id, p_counter_id);
  update public.visits set last_activity_at = now() where id = v.id;
  perform private.broadcast_location(v.location_id, 'touch.tapped', jsonb_build_object('visit_id', v.id));
  perform private.broadcast('counter:' || p_counter_id, 'touch.tapped', jsonb_build_object('visit_id', v.id));
  return private.receipt_put(v_entity, p_client_event_id, 'tap', jsonb_build_object('event_id', v_id, 'visit_id', v.id,
    'credited_provider_name', (select name from public.providers where id = v_provider)));
end;
$$;

create or replace function public.create_order(p_client_event_id uuid, p_pipeline_id uuid, p_visit_id uuid, p_counter_id uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('orders.create'); v_prior jsonb; v public.visits; v_order uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'create_order');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.visits where id = p_visit_id and entity_id = v_entity));
  v := private.open_visit_for(v_entity, p_visit_id);
  if v.business_date <> private.business_date(v.location_id) then perform private.fail('not_today'); end if;
  if p_counter_id is not null then perform private.require_at_counter(p_counter_id, v.location_id); end if;
  v_order := private.start_order(v_entity, p_client_event_id, p_pipeline_id, v, p_counter_id);
  perform private.audit(v_entity, 'orders.created', 'pipeline_order', v_order::text, jsonb_build_object('pipeline_id', p_pipeline_id), v.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'create_order', private.order_result(v_order));
end;
$$;

create or replace function public.mark_returning(p_client_event_id uuid, p_visit_id uuid, p_from_counter_id uuid, p_to_shift_id uuid DEFAULT NULL::uuid)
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
  perform private.lock_branch((select location_id from public.visits where id = p_visit_id and entity_id = v_entity));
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
    select * into s from public.shifts where provider_id = private.serving_provider(v_last) and location_id = v.location_id and status = 'active'
      and business_date = v.business_date order by (now() between starts_at and ends_at) desc, starts_at desc limit 1;
  end if;
  if s.id is null or not private.shift_open_now(s) then perform private.fail('provider_not_on_shift'); end if;
  -- Sent back by the counter the person is at, or taken in by whoever runs the queue.
  if not private.at_counter(p_from_counter_id) then perform private.require_queue_of(s.id); end if;
  perform 1 from public.queues where id = s.queue_id for update;
  r := private.queue_rules(v_entity, v.location_id);
  insert into public.queue_entries (entity_id, location_id, queue_id, visit_id, shift_id, provider_id, sort_key, state, label, origin_checkin_at)
  values (v_entity, v.location_id, s.queue_id, v.id, s.id, s.provider_id, private.key_after_waiting(s.queue_id, (r ->> 'returning_places')::int, null, s.id), 'waiting', 'returning', v.checked_in_at)
  returning id into v_entry;
  perform private.qe_event(v_entity, v.location_id, 'queue.returning', p_client_event_id, p_client_event_id, v_entry, p_from_counter_id, null,
    jsonb_build_object('from_counter_id', p_from_counter_id));
  perform private.after_call(v.location_id, s.counter_id, s.queue_id, s.hall_id, 'queue.returning');
  return private.receipt_put(v_entity, p_client_event_id, 'mark_returning', jsonb_build_object('queue_entry_id', v_entry, 'event_id', private.group_event(v_entity, p_client_event_id)));
end;
$$;

create or replace function public.check_in(p_client_event_id uuid, p_booking_id uuid, p jsonb DEFAULT '{}'::jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('visits.create');
  v_prior jsonb; b public.bookings; s public.shifts; v_switch uuid := nullif(p ->> 'switch_shift_id', '')::uuid;
  v_visit uuid; v_counter uuid := nullif(p ->> 'source_counter_id', '')::uuid; v_no_mobile boolean;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'check_in');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.bookings where id = p_booking_id and entity_id = v_entity));
  select * into b from public.bookings where id = p_booking_id and entity_id = v_entity for update;
  if b.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(b.location_id);
  if b.status <> 'booked' then perform private.fail('booking_closed'); end if;
  if b.business_date <> private.business_date(b.location_id) then perform private.fail('not_today'); end if;
  if v_counter is not null and not exists (select 1 from public.counters where id = v_counter and location_id = b.location_id and deleted_at is null and private.at_counter(id)) then
    v_counter := null;
  end if;

  select * into s from public.shifts where id = coalesce(v_switch, b.shift_id);
  if v_switch is null then
    if not private.shift_open_now(s) then perform private.fail('provider_not_on_shift'); end if;
  else
    if s.id is null or s.location_id <> b.location_id or not private.shift_open_now(s) or now() < s.starts_at - interval '2 hours' then
      perform private.fail('invalid_shift');
    end if;
  end if;

  select no_mobile into v_no_mobile from public.bookings where id = b.id;
  v_visit := private.open_visit(v_entity, p_client_event_id, 'booking', 'main', b.person_id, b.id, s,
    least(greatest(coalesce((p ->> 'headcount')::int, 1), 1), 50), v_counter, false, v_no_mobile);
  update public.bookings set status = 'closed', outcome = case when v_switch is null or s.provider_id = b.provider_id then 'checked_in' else 'switched_provider' end
  where id = b.id;
  perform private.log_prompt(v_entity, b.location_id, p_client_event_id, p -> 'prompt', v_visit, b.id);
  perform private.audit(v_entity, 'visits.checked_in', 'visit', v_visit::text, jsonb_build_object('booking_id', b.id, 'switched', v_switch is not null), b.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'check_in', private.token_view(v_visit));
end;
$$;

create or replace function public.cancel_booking(p_client_event_id uuid, p_booking_id uuid, p_reason text)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('bookings.cancel'); v_prior jsonb; b public.bookings;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'cancel_booking');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.bookings where id = p_booking_id and entity_id = v_entity));
  select * into b from public.bookings where id = p_booking_id and entity_id = v_entity for update;
  if b.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(b.location_id);
  if b.status <> 'booked' then perform private.fail('booking_closed'); end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then perform private.fail('reason_required'); end if;
  update public.bookings set status = 'closed', outcome = 'cancelled', cancel_reason = btrim(p_reason) where id = b.id;
  perform private.write_event(v_entity, b.location_id, 'booking.cancelled', p_client_event_id, jsonb_build_object('shift_id', b.shift_id), b.id, null, null, btrim(p_reason));
  perform private.audit(v_entity, 'bookings.cancelled', 'booking', b.id::text, '{}', b.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'cancel_booking', jsonb_build_object('ok', true));
end;
$$;

create or replace function public.decline_switch(p_client_event_id uuid, p_booking_id uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('visits.create'); v_prior jsonb; b public.bookings;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'decline_switch');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.bookings where id = p_booking_id and entity_id = v_entity));
  select * into b from public.bookings where id = p_booking_id and entity_id = v_entity for update;
  if b.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(b.location_id);
  if b.status <> 'booked' then perform private.fail('booking_closed'); end if;
  update public.bookings set status = 'closed', outcome = 'showed_declined' where id = b.id;
  perform private.write_event(v_entity, b.location_id, 'booking.declined', p_client_event_id, jsonb_build_object('shift_id', b.shift_id), b.id);
  perform private.audit(v_entity, 'bookings.declined', 'booking', b.id::text, '{}', b.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'decline_switch', jsonb_build_object('ok', true));
end;
$$;

create or replace function public.move_booking(p_client_event_id uuid, p_booking_id uuid, p jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('bookings.edit'); v_prior jsonb; b public.bookings; v_new uuid; v_result jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'move_booking');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.bookings where id = p_booking_id and entity_id = v_entity),
    (select location_id from public.shifts where id = nullif(p ->> 'shift_id', '')::uuid and entity_id = v_entity));
  select * into b from public.bookings where id = p_booking_id and entity_id = v_entity for update;
  if b.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(b.location_id);
  if b.status <> 'booked' then perform private.fail('booking_closed'); end if;
  update public.bookings set status = 'closed', outcome = 'moved' where id = b.id;
  v_new := private.insert_booking(v_entity, p_client_event_id, b.person_id, nullif(p ->> 'shift_id', '')::uuid,
    p || jsonb_build_object('no_mobile', b.no_mobile, 'source_counter_id', b.source_counter_id), b.source_kind, b.booking_link_id, b.id);
  update public.bookings set moved_to_booking_id = v_new where id = b.id;
  perform private.write_event(v_entity, b.location_id, 'booking.moved', private.sub_event_id(p_client_event_id, 'moved'),
    jsonb_build_object('to_booking_id', v_new), b.id);
  perform private.audit(v_entity, 'bookings.moved', 'booking', b.id::text, jsonb_build_object('to_booking_id', v_new), b.location_id);
  select jsonb_build_object('booking_id', id, 'reference', reference) into v_result from public.bookings where id = v_new;
  return private.receipt_put(v_entity, p_client_event_id, 'move_booking', v_result);
end;
$$;

create or replace function public.undo_event(p_client_event_id uuid, p_event_id uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); v_prior jsonb; e public.events;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'undo_event');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.events where id = p_event_id and entity_id = v_entity));
  select * into e from public.events where id = p_event_id and entity_id = v_entity;
  if e.id is null then perform private.fail('not_found'); end if;
  if e.location_id is not null then perform private.require_location(e.location_id); end if;
  if e.actor_user_id is distinct from (select auth.uid()) then perform private.fail('not_your_action'); end if;
  if e.occurred_at < now() - interval '60 seconds' then perform private.fail('undo_expired'); end if;
  perform private.reverse_event(v_entity, p_client_event_id, e, 'event.undone', null);
  perform private.audit(v_entity, 'events.undone', 'event', e.id::text, jsonb_build_object('kind', e.kind), e.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'undo_event', jsonb_build_object('ok', true));
end;
$$;

create or replace function public.correct_event(p_client_event_id uuid, p_event_id uuid, p_reason text)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('events.correct'); v_prior jsonb; e public.events;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'correct_event');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.events where id = p_event_id and entity_id = v_entity));
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then perform private.fail('reason_required'); end if;
  select * into e from public.events where id = p_event_id and entity_id = v_entity;
  if e.id is null then perform private.fail('not_found'); end if;
  if e.location_id is not null then perform private.require_location(e.location_id); end if;
  perform private.reverse_event(v_entity, p_client_event_id, e, 'event.corrected', btrim(p_reason));
  perform private.audit(v_entity, 'events.corrected', 'event', e.id::text, jsonb_build_object('kind', e.kind, 'reason', btrim(p_reason)), e.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'correct_event', jsonb_build_object('ok', true));
end;
$$;

create or replace function public.walk_in(p_client_event_id uuid, p jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('visits.walk_in');
  v_prior jsonb; s public.shifts; v_person uuid; v_visit uuid; v_n int; v_override boolean := false;
  v_reason text := nullif(btrim(coalesce(p ->> 'override_reason', '')), '');
  v_counter uuid := nullif(p ->> 'source_counter_id', '')::uuid;
  v_no_mobile boolean := coalesce((p ->> 'no_mobile')::boolean, false);
  v_contact uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'walk_in');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.shifts where id = nullif(p ->> 'shift_id', '')::uuid and entity_id = v_entity));
  select * into s from public.shifts where id = nullif(p ->> 'shift_id', '')::uuid and entity_id = v_entity for update;
  if s.id is null then perform private.fail('invalid_shift'); end if;
  perform private.require_location(s.location_id);
  if not private.shift_open_now(s) then perform private.fail('provider_not_on_shift'); end if;
  if v_no_mobile and not private.has_permission('bookings.no_mobile') then perform private.fail('forbidden', 'bookings.no_mobile'); end if;
  -- Only the front desk issues walk-in tokens (#33, fixed).
  if not exists (select 1 from public.counters where id = v_counter and location_id = s.location_id and deleted_at is null) then v_counter := null; end if;
  if exists (select 1 from public.counters where id = v_counter and type <> 'front_desk') then
    perform private.fail('counter_cannot_walk_in');
  end if;
  if v_counter is not null and not private.at_counter(v_counter) then v_counter := null; end if;

  select count(*)::int into v_n from public.visits v join public.queue_entries q on q.visit_id = v.id
  where q.shift_id = s.id and v.kind = 'walk_in' and v.status <> 'undone';
  if s.walkin_cap is not null and v_n >= s.walkin_cap then
    if s.walkin_block = 'hard' then perform private.fail('cap_reached'); end if;
    if v_reason is null or char_length(v_reason) < 3 then perform private.fail('cap_reason_required'); end if;
    if not private.has_permission('caps.override') then perform private.fail('forbidden', 'caps.override'); end if;
    v_override := true;
  end if;

  v_person := private.resolve_person(v_entity, p);
  v_visit := private.open_visit(v_entity, p_client_event_id, 'walk_in', 'main', v_person, null, s,
    least(greatest(coalesce((p ->> 'headcount')::int, 1), 1), 50), v_counter, v_override, v_no_mobile);
  if v_override then
    perform private.write_event(v_entity, s.location_id, 'cap.override', private.sub_event_id(p_client_event_id, 'cap'),
      jsonb_build_object('shift_id', s.id, 'cap', 'walkin', 'cap_value', s.walkin_cap, 'issued', v_n), null, v_visit, v_counter, v_reason);
  end if;
  if v_no_mobile then
    perform private.write_event(v_entity, s.location_id, 'no_mobile.used', private.sub_event_id(p_client_event_id, 'no_mobile'), '{}', null, v_visit, v_counter);
  end if;
  select contact_id into v_contact from public.persons where id = v_person;
  if v_contact is not null and coalesce((p ->> 'consent')::boolean, false) then
    insert into public.consents (entity_id, contact_id, location_id, given, channel, source, recorded_by)
    values (v_entity, v_contact, s.location_id, true, 'messages', 'desk', (select auth.uid()));
  end if;
  perform private.log_prompt(v_entity, s.location_id, p_client_event_id, p -> 'prompt', v_visit);
  perform private.audit(v_entity, 'visits.walk_in', 'visit', v_visit::text, jsonb_build_object('no_mobile', v_no_mobile, 'cap_override', v_override), s.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'walk_in', private.token_view(v_visit));
end;
$$;

create or replace function public.book(p_client_event_id uuid, p jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('bookings.create');
  v_prior jsonb;
  v_person uuid;
  v_id uuid;
  v_loc uuid;
  v_contact uuid;
  v_no_mobile boolean := coalesce((p ->> 'no_mobile')::boolean, false);
  v_result jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'book');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.shifts where id = nullif(p ->> 'shift_id', '')::uuid and entity_id = v_entity));
  if v_no_mobile and not private.has_permission('bookings.no_mobile') then perform private.fail('forbidden', 'bookings.no_mobile'); end if;
  v_person := private.resolve_person(v_entity, p);
  v_id := private.insert_booking(v_entity, p_client_event_id, v_person, nullif(p ->> 'shift_id', '')::uuid, p, 'counter');
  select location_id into v_loc from public.bookings where id = v_id;
  select contact_id into v_contact from public.persons where id = v_person;
  if v_contact is not null and (p ->> 'consent')::boolean then
    insert into public.consents (entity_id, contact_id, location_id, given, channel, source, recorded_by)
    values (v_entity, v_contact, v_loc, true, 'messages', 'desk', (select auth.uid()));
  end if;
  if jsonb_typeof(p -> 'quieter') = 'object' then
    perform private.write_event(v_entity, v_loc, 'prompt.shown', private.sub_event_id(p_client_event_id, 'quieter_shown'),
      jsonb_build_object('prompt', 'quieter_bracket', 'offered', p -> 'quieter' -> 'offered'), v_id);
    perform private.write_event(v_entity, v_loc, 'prompt.answered', private.sub_event_id(p_client_event_id, 'quieter_answered'),
      jsonb_build_object('prompt', 'quieter_bracket', 'taken', coalesce((p -> 'quieter' ->> 'taken')::boolean, false)), v_id);
  end if;
  perform private.audit(v_entity, 'bookings.created', 'booking', v_id::text, jsonb_build_object('no_mobile', v_no_mobile), v_loc);
  select jsonb_build_object('booking_id', b.id, 'reference', b.reference, 'person_id', b.person_id, 'business_date', b.business_date,
    'bracket_start', b.bracket_start, 'no_mobile', b.no_mobile, 'provider_name', pv.name, 'location_name', l.name, 'organisation_name', e.name,
    'template', private.setting_value(v_entity, 'messages.booking_reference_template', b.location_id))
  into v_result
  from public.bookings b join public.providers pv on pv.id = b.provider_id join public.locations l on l.id = b.location_id
  join public.entities e on e.id = b.entity_id
  where b.id = v_id;
  return private.receipt_put(v_entity, p_client_event_id, 'book', v_result);
end;
$$;

create or replace function public.advance_order(p_client_event_id uuid, p_order_id uuid, p_counter_id uuid DEFAULT NULL::uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('orders.advance'); v_prior jsonb; o public.pipeline_orders; v_before jsonb; v_last int;
  v_next int; v_kind text; v_name text;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'advance_order');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.pipeline_orders where id = p_order_id and entity_id = v_entity));
  perform 1 from public.visits where id = (select visit_id from public.pipeline_orders where id = p_order_id and entity_id = v_entity) for update;
  select * into o from public.pipeline_orders where id = p_order_id and entity_id = v_entity for update;
  if o.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(o.location_id);
  perform private.require_pipeline_counter(o.pipeline_id, o.location_id, p_counter_id);
  if o.status <> 'open' or o.ready_at is not null then perform private.fail('order_done'); end if;
  select max(position) into v_last from public.pipeline_stages where pipeline_version_id = o.pipeline_version_id;
  v_next := o.stage_position + 1;
  select name into v_name from public.pipeline_stages where pipeline_version_id = o.pipeline_version_id and position = v_next;
  v_before := private.order_snap(o.id);
  update public.pipeline_orders set stage_position = v_next, stage_entered_at = now(),
    started_at = case when o.stage_position = 1 then now() else started_at end,
    ready_at = case when v_next = v_last then now() else ready_at end
  where id = o.id;
  v_kind := case when v_next = v_last then 'order.ready' else 'order.stage_advanced' end;
  perform private.order_event(v_entity, o.location_id, v_kind, p_client_event_id, p_client_event_id, o.id, p_counter_id, v_before,
    jsonb_build_object('stage', v_next, 'stage_name', v_name, 'stage_seconds', extract(epoch from now() - o.stage_entered_at)::int));
  perform private.broadcast_location(o.location_id, v_kind, jsonb_build_object('order_id', o.id));
  perform private.broadcast('pipeline:' || o.pipeline_id, v_kind, jsonb_build_object('order_id', o.id));
  return private.receipt_put(v_entity, p_client_event_id, 'advance_order', private.order_result(o.id) || jsonb_build_object('ready', v_next = v_last));
end;
$$;

create or replace function public.collect_order(p_client_event_id uuid, p_order_id uuid, p_counter_id uuid DEFAULT NULL::uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('orders.advance'); v_prior jsonb; o public.pipeline_orders; v_before jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'collect_order');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.pipeline_orders where id = p_order_id and entity_id = v_entity));
  perform 1 from public.visits where id = (select visit_id from public.pipeline_orders where id = p_order_id and entity_id = v_entity) for update;
  select * into o from public.pipeline_orders where id = p_order_id and entity_id = v_entity for update;
  if o.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(o.location_id);
  perform private.require_pipeline_counter(o.pipeline_id, o.location_id, p_counter_id);
  if o.status <> 'open' or o.ready_at is null then perform private.fail('order_not_ready'); end if;
  v_before := private.order_snap(o.id);
  update public.pipeline_orders set status = 'collected', collected_at = now(), closed_at = now() where id = o.id;
  perform private.order_event(v_entity, o.location_id, 'order.collected', p_client_event_id, p_client_event_id, o.id, p_counter_id, v_before);
  perform private.broadcast('pipeline:' || o.pipeline_id, 'order.collected', jsonb_build_object('order_id', o.id));
  return private.receipt_put(v_entity, p_client_event_id, 'collect_order', private.order_result(o.id));
end;
$$;

create or replace function public.transfer(p_client_event_id uuid, p_entry_id uuid, p_to_shift_id uuid, p jsonb DEFAULT '{}'::jsonb)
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
  perform private.lock_branch((select location_id from public.queue_entries where id = p_entry_id and entity_id = v_entity));
  if exists (select 1 from public.queue_entries where id = p_entry_id and entity_id = v_entity) then q := private.lock_token(p_entry_id); end if;
  if q.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(q.location_id);
  perform private.require_queue_of(q.shift_id);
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

create or replace function public.offline_check_in(p_client_event_id uuid, p_location_id uuid, p jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('visits.walk_in');
  v_prior jsonb;
  v_date date;
  v_given date := nullif(p ->> 'business_date', '')::date;
  v_at timestamptz := nullif(p ->> 'occurred_at', '')::timestamptz;
  v_day_start timestamptz;
  r public.token_reservations;
  s public.shifts;
  v_person uuid;
  v_contact uuid;
  v_visit uuid;
  v_entry uuid;
  v_counter uuid := nullif(p ->> 'source_counter_id', '')::uuid;
  v_no_mobile boolean := coalesce((p ->> 'no_mobile')::boolean, false);
  v_headcount int := least(greatest(coalesce((p ->> 'headcount')::int, 1), 1), 50);
  v_reasons text[] := '{}';
  v_walkins int;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'offline_check_in');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select id from public.locations where id = p_location_id and entity_id = v_entity));
  perform private.require_location(p_location_id);
  v_date := private.business_date(p_location_id);
  -- A replay from an earlier business day is refused; the desk checks the person in again.
  if v_given is null or v_given <> v_date then perform private.fail('offline_day_over'); end if;
  select * into r from public.token_reservations
  where location_id = p_location_id and business_date = v_date and series = 'main'
    and token_number = (p ->> 'token_number')::int and device_key = nullif(p ->> 'device_key', '')::uuid
  for update;
  if r.id is null then perform private.fail('reservation_unknown'); end if;
  if r.visit_id is not null then perform private.fail('reservation_used'); end if;
  select * into s from public.shifts where id = nullif(p ->> 'shift_id', '')::uuid and location_id = p_location_id
    and business_date = v_date for update;
  if s.id is null then perform private.fail('invalid_shift'); end if;
  if v_no_mobile and not private.has_permission('bookings.no_mobile') then perform private.fail('forbidden', 'bookings.no_mobile'); end if;
  if v_counter is not null and not exists (select 1 from public.counters where id = v_counter and location_id = p_location_id and type = 'front_desk' and deleted_at is null and private.at_counter(id)) then
    v_counter := null;
  end if;
  -- The real arrival time, kept inside today and not in the future.
  v_day_start := (v_date::timestamp + make_interval(hours => (select day_start_hour from public.locations where id = p_location_id)))
    at time zone private.location_tz(p_location_id);
  v_at := least(now(), greatest(coalesce(v_at, now()), v_day_start));

  v_person := private.resolve_person(v_entity, p);
  select contact_id into v_contact from public.persons where id = v_person;
  if v_contact is not null and exists (
      select 1 from public.visits v join public.persons pp on pp.id = v.person_id
      where pp.contact_id = v_contact and v.location_id = p_location_id and v.status <> 'undone'
        and v.checked_in_at between v_at - interval '2 hours' and v_at + interval '2 hours') then
    v_reasons := array_append(v_reasons, 'possible_duplicate');
  end if;
  select count(*)::int into v_walkins from public.visits v join public.queue_entries q on q.visit_id = v.id
  where q.shift_id = s.id and v.kind = 'walk_in' and v.status <> 'undone';
  if s.walkin_cap is not null and s.walkin_block = 'hard' and v_walkins >= s.walkin_cap then
    v_reasons := array_append(v_reasons, 'past_hard_cap');
  end if;

  insert into public.visits (entity_id, location_id, business_date, person_id, kind, token_series, token_number, headcount,
    hall_id, first_provider_id, source_counter_id, no_mobile, created_by, checked_in_at, last_activity_at)
  values (v_entity, p_location_id, v_date, v_person, 'walk_in', 'main', r.token_number, v_headcount,
    s.hall_id, s.provider_id, v_counter, v_no_mobile, (select auth.uid()), v_at, v_at)
  returning id into v_visit;
  insert into public.queue_entries (entity_id, location_id, queue_id, visit_id, shift_id, provider_id, sort_key, state, entered_at, origin_checkin_at)
  values (v_entity, p_location_id, s.queue_id, v_visit, s.id, s.provider_id, extract(epoch from v_at)::numeric, 'waiting', v_at, v_at)
  returning id into v_entry;
  update public.token_reservations set visit_id = v_visit where id = r.id;
  insert into public.offline_replays (entity_id, location_id, visit_id, occurred_at, reasons)
  values (v_entity, p_location_id, v_visit, v_at, v_reasons);
  perform private.write_event(v_entity, p_location_id, 'visit.walk_in', p_client_event_id,
    jsonb_build_object('token_series', 'main', 'token_number', r.token_number, 'shift_id', s.id, 'queue_id', s.queue_id, 'provider_id', s.provider_id,
      'hall_id', s.hall_id, 'headcount', v_headcount, 'business_date', v_date, 'sort_key', extract(epoch from v_at)::numeric, 'offline', true,
      'review', v_reasons),
    null, v_visit, v_counter, null, v_entry, null, null, v_at, p ->> 'device_key');
  if v_no_mobile then
    perform private.write_event(v_entity, p_location_id, 'no_mobile.used', private.sub_event_id(p_client_event_id, 'no_mobile'), '{}', null, v_visit, v_counter);
  end if;
  if v_contact is not null and coalesce((p ->> 'consent')::boolean, false) then
    insert into public.consents (entity_id, contact_id, location_id, given, channel, source, recorded_by)
    values (v_entity, v_contact, p_location_id, true, 'messages', 'desk', (select auth.uid()));
  end if;
  perform private.broadcast_location(p_location_id, 'visit.walk_in', jsonb_build_object('visit_id', v_visit), s.queue_id);
  perform private.audit(v_entity, 'visits.offline_check_in', 'visit', v_visit::text,
    jsonb_build_object('token_number', r.token_number, 'review', v_reasons), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'offline_check_in',
    jsonb_build_object('visit_id', v_visit, 'token_number', r.token_number, 'review', to_jsonb(v_reasons)));
end;
$$;

create or replace function public.issue_otc_token(p_client_event_id uuid, p_pipeline_id uuid, p_counter_id uuid, p jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('orders.otc_token'); v_prior jsonb; v_loc uuid; v_date date; v_person uuid; v_n int;
  v_visit uuid; v public.visits; v_order uuid; v_no_mobile boolean := coalesce((p ->> 'no_mobile')::boolean, false); v_contact uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'issue_otc_token');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.pipelines where id = p_pipeline_id and entity_id = v_entity));
  select location_id into v_loc from public.pipelines where id = p_pipeline_id and entity_id = v_entity and deleted_at is null;
  if v_loc is null then perform private.fail('not_found'); end if;
  perform private.require_location(v_loc);
  if p_counter_id is not null then perform private.require_at_counter(p_counter_id, v_loc); end if;
  if v_no_mobile and not private.has_permission('bookings.no_mobile') then perform private.fail('forbidden', 'bookings.no_mobile'); end if;
  v_date := private.business_date(v_loc);
  v_person := private.resolve_person(v_entity, p);
  v_n := private.issue_token(v_entity, v_loc, v_date, 'P');
  insert into public.visits (entity_id, location_id, business_date, person_id, kind, token_series, token_number, source_counter_id, no_mobile, created_by)
  values (v_entity, v_loc, v_date, v_person, 'otc', 'P', v_n, p_counter_id, v_no_mobile, (select auth.uid()))
  returning * into v;
  v_visit := v.id;
  perform private.write_event(v_entity, v_loc, 'visit.otc', p_client_event_id,
    jsonb_build_object('token_series', 'P', 'token_number', v_n, 'headcount', 1, 'business_date', v_date, 'group', p_client_event_id, 'pipeline_id', p_pipeline_id),
    null, v_visit, p_counter_id);
  if v_no_mobile then
    perform private.write_event(v_entity, v_loc, 'no_mobile.used', private.sub_event_id(p_client_event_id, 'no_mobile'), jsonb_build_object('group', p_client_event_id), null, v_visit, p_counter_id);
  end if;
  select contact_id into v_contact from public.persons where id = v_person;
  if v_contact is not null and coalesce((p ->> 'consent')::boolean, false) then
    insert into public.consents (entity_id, contact_id, location_id, given, channel, source, recorded_by)
    values (v_entity, v_contact, v_loc, true, 'messages', 'desk', (select auth.uid()));
  end if;
  v_order := private.start_order(v_entity, p_client_event_id, p_pipeline_id, v, p_counter_id);
  perform private.audit(v_entity, 'visits.otc', 'visit', v_visit::text, jsonb_build_object('no_mobile', v_no_mobile), v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'issue_otc_token', private.token_view(v_visit) || jsonb_build_object('order_id', v_order));
end;
$$;

create or replace function public.cancel_shift(p_client_event_id uuid, p_shift_id uuid, p_reason text)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('shifts.manage'); v_prior jsonb; v_loc uuid; b record; v_n int := 0;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'cancel_shift');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.shifts where id = p_shift_id and entity_id = v_entity));
  select location_id into v_loc from public.shifts where id = p_shift_id and entity_id = v_entity and status = 'active' for update;
  if v_loc is null then perform private.fail('not_found'); end if;
  perform private.require_location(v_loc);
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then perform private.fail('reason_required'); end if;
  update public.shifts set status = 'cancelled', cancel_reason = btrim(p_reason), edited = true where id = p_shift_id;
  for b in select id from public.bookings where shift_id = p_shift_id and status = 'booked' for update loop
    update public.bookings set status = 'closed', outcome = 'cancelled', cancel_reason = 'shift_cancelled' where id = b.id;
    perform private.write_event(v_entity, v_loc, 'booking.cancelled', private.sub_event_id(p_client_event_id, b.id::text),
      jsonb_build_object('shift_id', p_shift_id, 'by_shift', true), b.id, null, null, 'shift_cancelled');
    insert into public.shift_call_list (entity_id, location_id, shift_id, booking_id) values (v_entity, v_loc, p_shift_id, b.id);
    v_n := v_n + 1;
  end loop;
  perform private.audit(v_entity, 'shifts.cancelled', 'shift', p_shift_id::text, jsonb_build_object('reason', btrim(p_reason), 'bookings_cancelled', v_n), v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'cancel_shift', jsonb_build_object('ok', true, 'bookings_cancelled', v_n));
end;
$$;

create or replace function public.save_shift(p_client_event_id uuid, p_location_id uuid, p_shift_id uuid, p jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('shifts.manage'); v_prior jsonb; v_id uuid; v_old public.shifts;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_shift');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select id from public.locations where id = p_location_id and entity_id = v_entity));
  perform private.require_location(p_location_id);
  if p_shift_id is not null then
    select * into v_old from public.shifts where id = p_shift_id and location_id = p_location_id and entity_id = v_entity and status = 'active' for update;
    if v_old.id is null then perform private.fail('not_found'); end if;
    update public.shifts set status = 'cancelled', cancel_reason = 'edited', pattern_id = null where id = v_old.id;
  end if;
  v_id := private.insert_shift(v_entity, p_location_id, p, v_old.pattern_id, true);
  if v_old.id is not null then
    if exists (select 1 from public.shifts where id = v_id and (provider_id <> v_old.provider_id or business_date <> v_old.business_date))
       and exists (select 1 from public.bookings where shift_id = v_old.id and status = 'booked') then
      perform private.fail('shift_has_bookings');
    end if;
    update public.bookings set shift_id = v_id where shift_id = v_old.id and status = 'booked';
  end if;
  perform private.audit(v_entity, case when p_shift_id is null then 'shifts.created' else 'shifts.updated' end, 'shift', v_id::text,
    p || jsonb_build_object('replaces', p_shift_id), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'save_shift', jsonb_build_object('id', v_id));
end;
$$;

create or replace function public.merge_persons(p_client_event_id uuid, p_keep_id uuid, p_drop_id uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('contacts.manage'); v_prior jsonb; v_keep public.persons; v_drop public.persons; v_n int;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'merge_persons');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch(variadic array(select distinct location_id from public.bookings where person_id = p_drop_id and entity_id = v_entity));
  select * into v_keep from public.persons where id = p_keep_id and entity_id = v_entity and identity_removed_at is null for update;
  select * into v_drop from public.persons where id = p_drop_id and entity_id = v_entity and identity_removed_at is null for update;
  if v_keep.id is null or v_drop.id is null or v_keep.id = v_drop.id then perform private.fail('not_found'); end if;
  if not private.known_here(v_keep.contact_id, v_keep.id) then perform private.fail('not_found'); end if;
  if v_keep.contact_id is distinct from v_drop.contact_id then perform private.fail('merge_other_mobile'); end if;
  update public.bookings set person_id = v_keep.id where person_id = v_drop.id;
  get diagnostics v_n = row_count;
  update public.persons set name = null, identity_removed_at = now() where id = v_drop.id;
  perform private.write_event(v_entity, null, 'person.merged', p_client_event_id,
    jsonb_build_object('kept_person_id', v_keep.id, 'merged_person_id', v_drop.id, 'bookings_moved', v_n));
  perform private.audit(v_entity, 'contacts.persons_merged', 'person', v_keep.id::text, jsonb_build_object('merged', v_drop.id, 'bookings_moved', v_n));
  return private.receipt_put(v_entity, p_client_event_id, 'merge_persons', jsonb_build_object('ok', true, 'bookings_moved', v_n));
end;
$$;

create or replace function private.reverse_event(p_entity uuid, p_cid uuid, e events, p_kind text, p_reason text)
 returns void
 language plpgsql
 security definer
 set search_path = ''
as $$
declare
  v_group text := coalesce(e.data ->> 'group', e.client_event_id::text); v_entries uuid[]; v_orders uuid[]; v_visit uuid;
  ev public.events; b jsonb; q public.queue_entries; v_queue uuid;
begin
  perform 1 from public.visits v where v.id in (select g.visit_id from public.events g where g.entity_id = p_entity
    and (g.id = e.id or coalesce(g.data ->> 'group', g.client_event_id::text) = v_group)) order by v.id for update;
  if exists (select 1 from public.events r where r.reverses_event_id = e.id) then perform private.fail('already_undone'); end if;
  select coalesce(array_agg(g.queue_entry_id) filter (where g.queue_entry_id is not null), '{}'), coalesce(array_agg(g.pipeline_order_id) filter (where g.pipeline_order_id is not null), '{}')
    into v_entries, v_orders from public.events g
    where g.entity_id = p_entity and coalesce(g.data ->> 'group', g.client_event_id::text) = v_group;
  v_visit := case when e.kind like 'visit.%' and e.kind <> 'visit.headcount_set' then e.visit_id end;
  -- Any later live event on the same entries, orders or visit, outside this action, blocks undo.
  if exists (
    select 1 from public.events x
    where x.entity_id = p_entity and x.seq > e.seq
      and coalesce(x.data ->> 'group', x.client_event_id::text) <> v_group
      and x.kind not in ('event.undone', 'event.corrected', 'prompt.shown', 'prompt.answered', 'visit.headcount_set', 'tag.set', 'tag.removed')
      and not exists (select 1 from public.events r where r.reverses_event_id = x.id)
      and (x.queue_entry_id = any (v_entries) or x.pipeline_order_id = any (v_orders) or x.visit_id = v_visit)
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
      if ev.queue_entry_id is not null then
        update public.queue_entries set state = 'undone', closed_at = now() where id = ev.queue_entry_id returning queue_id into v_queue;
      end if;
      update public.visits set status = 'undone', checked_out_at = now() where id = ev.visit_id;
      if ev.booking_id is not null then update public.bookings set status = 'booked', outcome = null where id = ev.booking_id; end if;
    elsif ev.kind = 'visit.headcount_set' then
      update public.visits set headcount = (ev.data ->> 'previous')::int where id = ev.visit_id and status = 'open';
    elsif ev.kind = 'visit.checked_out' then
      b := ev.data -> 'visit_before';
      update public.visits set status = b ->> 'status', outcome = b ->> 'outcome', checked_out_at = (b ->> 'checked_out_at')::timestamptz,
        checkout_kind = b ->> 'checkout_kind' where id = ev.visit_id;
    elsif ev.kind in ('tag.set', 'tag.removed') then
      if ev.kind = 'tag.set' then
        delete from public.visit_tags where visit_id = ev.visit_id and tag_id = (ev.data ->> 'tag_id')::uuid;
      else
        insert into public.visit_tags (entity_id, visit_id, tag_id) values (ev.entity_id, ev.visit_id, (ev.data ->> 'tag_id')::uuid) on conflict do nothing;
      end if;
    elsif ev.data ? 'order_before' and ev.pipeline_order_id is not null then
      b := ev.data -> 'order_before';
      if b is null or jsonb_typeof(b) = 'null' then
        update public.pipeline_orders set status = 'undone', closed_at = now() where id = ev.pipeline_order_id;
      else
        update public.pipeline_orders set stage_position = (b ->> 'stage_position')::int, status = b ->> 'status',
          stage_entered_at = (b ->> 'stage_entered_at')::timestamptz, started_at = (b ->> 'started_at')::timestamptz,
          ready_at = (b ->> 'ready_at')::timestamptz, collected_at = (b ->> 'collected_at')::timestamptz, closed_at = (b ->> 'closed_at')::timestamptz
        where id = ev.pipeline_order_id;
      end if;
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
    elsif ev.kind in ('call.out_of_order', 'guard.override', 'cap.override', 'no_mobile.used', 'prompt.shown', 'prompt.answered', 'touch.tapped') then
      null; -- records of the action; reversed with it
    else
      perform private.fail('cannot_undo');
    end if;
    perform private.write_event(p_entity, ev.location_id, p_kind, private.sub_event_id(p_cid, ev.id::text), jsonb_build_object('reversed_kind', ev.kind),
      ev.booking_id, ev.visit_id, ev.counter_id, p_reason, ev.queue_entry_id, ev.pipeline_order_id, ev.id);
  end loop;
  -- The queue has moved on: the visit is closed, the visitor stands in another line, or somebody else is at the counter.
  if exists (
    select 1 from public.queue_entries me join public.visits v on v.id = me.visit_id
    where me.closed_at is null and me.id in (select g.queue_entry_id from public.events g where g.entity_id = p_entity
        and (g.id = e.id or coalesce(g.data ->> 'group', g.client_event_id::text) = v_group) and g.queue_entry_id is not null)
      and (v.status <> 'open'
        or exists (select 1 from public.queue_entries o where o.visit_id = me.visit_id and o.id <> me.id and o.closed_at is null)
        or (me.state in ('called', 'in_service') and exists (select 1 from public.queue_entries o where o.called_by_counter_id = me.called_by_counter_id
              and o.id <> me.id and o.closed_at is null and o.state in ('called', 'in_service'))))
  ) then
    perform private.fail('cannot_undo');
  end if;
  perform private.broadcast_location(e.location_id, p_kind, jsonb_build_object('visit_id', e.visit_id), v_queue);
  if e.counter_id is not null then perform private.broadcast('counter:' || e.counter_id, p_kind, '{}'); end if;
end;
$$;

-- ---------------------------------------------------------------- 8. the screens show each shift its own line

create or replace function private.outbox_on_call()
 returns trigger
 language plpgsql
 security definer
 set search_path = ''
as $$
declare v_x int; q public.queue_entries; v_contact uuid;
begin
  if new.state <> 'called' or (old.state = 'called' and old.recall_count = new.recall_count) then return null; end if;
  if coalesce(private.setting_value(new.entity_id, 'messages.places_away_enabled', new.location_id), 'false'::jsonb) <> 'true'::jsonb then return null; end if;
  v_x := coalesce((private.setting_value(new.entity_id, 'messages.places_away_count', new.location_id) #>> '{}')::int, 3);
  select * into q from public.queue_entries
  where queue_id = new.queue_id and closed_at is null and state in ('waiting', 'moved_back') and shift_id = any ((select private.line_of((private.counter_shift(new.called_by_counter_id)).id))::uuid[])
  order by sort_key offset v_x - 1 limit 1;
  if q.id is null then return null; end if;
  select p.contact_id into v_contact from public.visits v join public.persons p on p.id = v.person_id where v.id = q.visit_id and not v.no_mobile;
  if v_contact is not null then
    perform private.enqueue_message(new.entity_id, new.location_id, 'places_away', v_contact, null, q.visit_id, null, null,
      jsonb_build_object('position', v_x, 'queue_entry_id', q.id));
  end if;
  return null;
end;
$$;

create or replace function private.token_view(p_visit uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = ''
as $$
declare v public.visits; q public.queue_entries; v_ahead int; v_median numeric; v_result jsonb;
begin
  select * into v from public.visits where id = p_visit;
  if v.id is null then return null; end if;
  select * into q from public.queue_entries where visit_id = v.id order by created_at desc limit 1;
  v_ahead := case when q.id is not null and q.state in ('waiting', 'moved_back') then private.waiting_ahead(q.queue_id, q.sort_key, q.shift_id) else 0 end;
  v_median := case when q.provider_id is not null then private.provider_median(q.provider_id, v.location_id) end;
  select jsonb_build_object(
    'visit_id', v.id, 'token_series', v.token_series, 'token_number', v.token_number,
    'token', case v.token_series when 'main' then coalesce(pv.display_prefix || '-', '') || v.token_number else v.token_series || '-' || v.token_number end,
    'kind', v.kind, 'status', v.status, 'headcount', v.headcount, 'checked_in_at', v.checked_in_at, 'business_date', v.business_date,
    'provider_name', pv.name, 'counter_name', c.name, 'counter_number', c.number, 'hall_name', h.name,
    'person_name', case when private.allowed_at('contacts.view', v.location_id) then pr.name end,
    'booking_reference', b.reference, 'ahead', v_ahead, 'median_minutes', v_median,
    'estimate', case when v_median is not null then private.estimate_range(v_ahead, v_median) end,
    'queue_entry_id', q.id, 'state', q.state, 'location_name', l.name,
    'event_id', (select a.id from public.events a where a.visit_id = v.id and a.kind in ('visit.checked_in', 'visit.walk_in', 'visit.direct', 'visit.otc') limit 1), 'organisation_name', e.name, 'location_id', v.location_id,
    'wa_phone', case when ct.phone_e164 is not null and private.has_permission('visits.create') and private.allowed_at('contacts.phone_full', v.location_id) then regexp_replace(ct.phone_e164, '[^0-9]', '', 'g') end,
    'template', private.setting_value(v.entity_id, 'messages.token_template', v.location_id))
  into v_result
  from public.locations l join public.entities e on e.id = l.entity_id
  left join public.providers pv on pv.id = q.provider_id
  left join public.shifts s on s.id = q.shift_id
  left join public.counters c on c.id = s.counter_id
  left join public.halls h on h.id = v.hall_id
  left join public.persons pr on pr.id = v.person_id
  left join public.contacts ct on ct.id = pr.contact_id
  left join public.bookings b on b.id = v.booking_id
  where l.id = v.location_id;
  return v_result;
end;
$$;

create or replace function private.display_feed_body(d displays)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = ''
as $$
declare
  l public.locations; v_masked boolean; v_langs jsonb; v_counters uuid[]; v_pipes uuid[]; v_date date;
  v_share boolean; v_cursor bigint;
begin
  select * into l from public.locations where id = d.location_id;
  v_date := private.business_date(l.id);
  v_masked := d.privacy = 'masked_names';
  v_langs := coalesce(private.setting_value(d.entity_id, 'languages.visitor'), '["en"]'::jsonb);
  if d.voice_languages is not null and cardinality(d.voice_languages) > 0 then
    v_langs := coalesce((select jsonb_agg(x) from jsonb_array_elements_text(v_langs) x where x = any (d.voice_languages)), '[]'::jsonb);
  end if;
  select array_agg(dc.counter_id) into v_counters from public.display_counters dc
    join public.counters c on c.id = dc.counter_id and c.deleted_at is null where dc.display_id = d.id;
  v_counters := coalesce(v_counters, '{}');
  -- Pipelines on this TV: those worked or entered at a bound counter (#46 decides whether
  -- several pipeline counters share it; when off, only the first by name shows).
  select array_agg(p.id order by p.name) into v_pipes from public.pipelines p
  where p.location_id = d.location_id and p.deleted_at is null and (
    exists (select 1 from public.pipeline_stages s join public.pipeline_versions pv on pv.id = s.pipeline_version_id
            where pv.pipeline_id = p.id and pv.version = p.current_version
              and (s.counter_id = any (v_counters)
                   or (s.counter_id is null and exists (select 1 from public.counters c where c.id = any (v_counters) and c.type = 'pipeline'))))
    or exists (select 1 from public.pipeline_entry_counters pe join public.counters c on c.id = pe.counter_id
               where pe.pipeline_id = p.id and pe.counter_id = any (v_counters) and c.type = 'pipeline'));
  v_share := coalesce(private.setting_value(d.entity_id, 'display.pipelines_share_tv', d.location_id, 'display', d.id), 'true'::jsonb) = 'true'::jsonb;
  if not v_share and cardinality(v_pipes) > 1 then v_pipes := v_pipes[1:1]; end if;
  v_pipes := coalesce(v_pipes, '{}');
  select coalesce(max(e.seq), 0) into v_cursor from public.events e
  where e.location_id = d.location_id and e.counter_id = any (v_counters) and e.kind in ('queue.called', 'queue.recalled')
    and e.occurred_at > now() - interval '1 day';

  return jsonb_build_object(
    'paired', true, 'display_id', d.id, 'name', d.name, 'layout', d.layout, 'hide_first_stage', d.hide_first_stage,
    'tv_topic', d.tv_topic, 'now', now(), 'organisation_name', (select name from public.entities where id = d.entity_id),
    'location_name', l.name,
    -- The location's logo (path in the public "brand" bucket) and the display's announcement line (D-0102).
    'logo_path', l.logo_path, 'announcement', d.announcement,
    'time_zone', coalesce(l.time_zone, (select default_time_zone from public.entities where id = d.entity_id)),
    'time_format', coalesce(l.time_format, (select default_time_format from public.entities where id = d.entity_id)),
    'voice', jsonb_build_object('languages', v_langs, 'repeat', d.voice_repeat,
      'clips', coalesce((select jsonb_agg(jsonb_build_object('language', vc.language, 'key', vc.clip_key, 'path', vc.storage_path))
        from public.voice_clips vc where vc.entity_id = d.entity_id and vc.deleted_at is null
          and (vc.clip_key not like 'counter/%' or substr(vc.clip_key, 9)::uuid = any (v_counters))), '[]'::jsonb),
      'test_at', d.test_voice_at),
    -- The organisation's and location's word overrides, so the TV uses the tenant's words.
    'labels', jsonb_build_object(
      'organisation', (select jsonb_object_agg(lb.key, jsonb_build_object('singular', lb.singular, 'plural', lb.plural)) from public.labels lb
                       where lb.entity_id = d.entity_id and lb.location_id is null and lb.language = 'en'),
      'location', (select jsonb_object_agg(lb.key, jsonb_build_object('singular', lb.singular, 'plural', lb.plural)) from public.labels lb
                   where lb.entity_id = d.entity_id and lb.location_id = d.location_id and lb.language = 'en')),
    'counters', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'number', c.number) order by c.number)
      from public.counters c where c.id = any (v_counters)), '[]'::jsonb),
    -- Current calls at the bound counters, newest call first.
    'calling', coalesce((select jsonb_agg(x.j order by x.at desc) from (
        select private.tv_token(q.visit_id, q.provider_id, v_masked) || jsonb_build_object('counter_id', c.id, 'counter_name', c.name,
          'recall', q.recall_count, 'returning', q.label = 'returning', 'called_at', q.last_called_at,
          'provider_name', pv.name) j, q.last_called_at at
        from public.counters c join lateral (select * from private.counter_current(c.id)) q on q.id is not null
        left join public.providers pv on pv.id = q.provider_id
        where c.id = any (v_counters)) x), '[]'::jsonb),
    -- Waiting at the bound counters' current shifts, in queue order; the TV shows five.
    'next', coalesce((select jsonb_agg(x.j order by x.k) from (
        select private.tv_token(q.visit_id, q.provider_id, v_masked) || jsonb_build_object('counter_id', c.id, 'counter_name', c.name,
          'returning', q.label = 'returning') j, q.sort_key k
        from public.counters c join lateral (select * from private.counter_shift(c.id)) s on s.id is not null
        cross join lateral (select private.line_of(s.id) as line) n
        join public.queue_entries q on q.queue_id = s.queue_id and q.closed_at is null and q.state in ('waiting', 'moved_back') and q.shift_id = any (n.line)
        where c.id = any (v_counters) and c.type = 'service'
        order by q.sort_key limit 40) x), '[]'::jsonb),
    -- One column per bound service counter, by counter number (layout "side by side": the TV shows two at a time).
    'columns', coalesce((select jsonb_agg(jsonb_build_object('counter_id', c.id, 'counter_name', c.name,
        'counter_number', c.number,
        -- Who serves here now: the provider of the counter's current shift; with none, the
        -- staff member who made this counter's latest call in the last 12 hours (D-0102).
        'provider_name', coalesce(
          (select pv.name from private.counter_shift(c.id) s join public.providers pv on pv.id = s.provider_id where s.id is not null),
          (select u.full_name from public.events e join public.users u on u.id = e.actor_user_id
           where e.counter_id = c.id and e.kind in ('queue.called', 'queue.recalled') and e.occurred_at > now() - interval '12 hours'
           order by e.occurred_at desc limit 1)),
        'current', (select private.tv_token(q.visit_id, q.provider_id, v_masked) || jsonb_build_object('recall', q.recall_count)
                    from private.counter_current(c.id) q where q.id is not null),
        'next', coalesce((select jsonb_agg(y.j order by y.k) from (
            select private.tv_token(q.visit_id, q.provider_id, v_masked) || jsonb_build_object('returning', q.label = 'returning') j, q.sort_key k
            from private.counter_shift(c.id) s join public.queue_entries q on q.queue_id = s.queue_id and q.closed_at is null and q.shift_id = any (private.line_of(s.id))
              and q.state in ('waiting', 'moved_back')
            where s.id is not null order by q.sort_key limit 5) y), '[]'::jsonb)) order by c.number)
      from public.counters c where c.id = any (v_counters) and c.type = 'service'), '[]'::jsonb),
    -- Pipeline boards: open orders by stage; Ready shows for #47 minutes after ready.
    'pipelines', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name,
        'stages', (select jsonb_agg(jsonb_build_object('position', st.position, 'name', st.name, 'is_done', st.is_done,
            'tokens', coalesce((select jsonb_agg(private.tv_token(o.visit_id, null, v_masked) -> 'token' order by o.stage_entered_at)
              from public.pipeline_orders o
              where o.pipeline_id = p.id and o.status = 'open' and o.stage_position = st.position
                and (o.ready_at is null or o.ready_at > now() - make_interval(mins =>
                  coalesce((private.setting_value(d.entity_id, 'pipeline.ready_on_tv_minutes', d.location_id, 'pipeline', p.id) #>> '{}')::int, 3)))),
              '[]'::jsonb)) order by st.position)
          from public.pipeline_stages st join public.pipeline_versions pv on pv.id = st.pipeline_version_id
          where pv.pipeline_id = p.id and pv.version = p.current_version)) order by p.name)
      from public.pipelines p where p.id = any (v_pipes)), '[]'::jsonb),
    -- Voice: calls of the last 20 seconds, with their sequence numbers. The TV plays only
    -- those after its cursor, and resets the cursor without playing after any gap (no replay).
    'cursor', v_cursor,
    'calls', coalesce((select jsonb_agg(x.j order by x.seq) from (
        select e.seq, private.tv_token(e.visit_id, (e.data -> 'after' ->> 'provider_id')::uuid, false) - 'masked'
          || jsonb_build_object('seq', e.seq, 'counter_id', c.id, 'counter_number', c.number, 'counter_name', c.name,
             'recall', coalesce((e.data -> 'after' ->> 'recall_count')::int, 0)) j
        from public.events e join public.counters c on c.id = e.counter_id
        where e.location_id = d.location_id and e.counter_id = any (v_counters) and e.kind in ('queue.called', 'queue.recalled')
          and e.occurred_at > now() - interval '20 seconds'
          and not exists (select 1 from public.events r where r.reverses_event_id = e.id)) x), '[]'::jsonb));
end;
$$;

create or replace function public.counter_view(p_counter_id uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = ''
as $$
declare
  v_entity uuid := private.require_any_permission(array['calls.create', 'calls.manage', 'visits.view']); c public.counters; s public.shifts; cur public.queue_entries; v_names boolean;
  r jsonb; v_date date; v_target int; v_hall_seats int; v_occ int; v_hall_waiting int; v_mine int; v_line uuid[]; v_today_median numeric; v_served int;
begin
  select * into c from public.counters where id = p_counter_id and entity_id = v_entity and deleted_at is null;
  if c.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(c.location_id);
  v_names := private.allowed_at('contacts.view', c.location_id);
  v_date := private.business_date(c.location_id);
  s := private.counter_shift(p_counter_id);
  if not (private.at_counter(c.id) or private.runs_hall(coalesce(s.hall_id, c.default_hall_id))) then perform private.fail('not_your_counter'); end if;
  cur := private.counter_current(p_counter_id);
  r := private.queue_rules(v_entity, c.location_id);
  if s.id is not null then
    select target_minutes into v_target from public.providers where id = s.provider_id;
    select seats into v_hall_seats from public.halls where id = s.hall_id;
    v_occ := private.hall_occupied(s.hall_id);
    select count(*) into v_hall_waiting from public.queue_entries q join public.shifts x on x.id = q.shift_id
      where x.hall_id = s.hall_id and q.closed_at is null and q.state in ('waiting', 'moved_back');
    v_line := private.line_of(s.id);
    v_mine := private.waiting_ahead(s.queue_id, null, s.id);
  end if;
  -- Everybody served counts; a length that is only a guess stays out of the median.
    select percentile_cont(0.5) within group (order by (e.data ->> 'service_seconds')::numeric / 60) filter (where not coalesce((e.data ->> 'low_confidence')::boolean, false)), count(*)
      into v_today_median, v_served
    from public.events e where e.kind = 'queue.served' and e.counter_id = p_counter_id and (e.data ->> 'business_date')::date = v_date
      and not exists (select 1 from public.events x where x.reverses_event_id = e.id);
  return jsonb_build_object(
    'counter', jsonb_build_object('id', c.id, 'name', c.name, 'number', c.number, 'call_by', c.call_by, 'location_id', c.location_id),
    'rules', r,
    'shift', case when s.id is null then null else jsonb_build_object('id', s.id, 'provider_id', s.provider_id,
      'provider_name', (select name from public.providers where id = s.provider_id), 'starts_at', s.starts_at, 'ends_at', s.ends_at,
      'overrun_minutes', s.overrun_minutes, 'hall_id', s.hall_id, 'hall_name', (select name from public.halls where id = s.hall_id), 'queue_id', s.queue_id) end,
    'current', case when cur.id is null then null else private.queue_row(cur, v_names) end,
    'waiting', coalesce((select jsonb_agg(private.queue_row(q, v_names) order by q.sort_key) from public.queue_entries q
      where q.queue_id = s.queue_id and q.shift_id = any (v_line) and q.closed_at is null and q.state in ('waiting', 'moved_back')), '[]'::jsonb),
    'missed', coalesce((select jsonb_agg(private.queue_row(q, v_names) order by q.sort_key) from public.queue_entries q
      where q.queue_id = s.queue_id and q.closed_at is null and q.state = 'missed'
        and (q.shift_id = any (v_line) or exists (select 1 from public.shifts x where x.id = q.shift_id and private.shift_running(x)))), '[]'::jsonb),
    'served', coalesce((select jsonb_agg(y.x order by y.ts desc) from (
      select private.queue_row(q, v_names) || jsonb_build_object('served_at', e.occurred_at,
        'service_seconds', (e.data ->> 'service_seconds')::int, 'called_at', e.data -> 'before' ->> 'last_called_at',
        'low_confidence', coalesce((e.data ->> 'low_confidence')::boolean, false),
        'went_to', (select coalesce(jsonb_agg(distinct oc.name), '[]'::jsonb) from public.events t join public.counters oc on oc.id = t.counter_id
                    where t.visit_id = q.visit_id and t.seq > e.seq and (t.kind = 'touch.tapped' or t.kind = 'order.created')
                      and not exists (select 1 from public.events z where z.reverses_event_id = t.id)),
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
      then coalesce((select jsonb_agg(jsonb_build_object('provider_name', pv.name, 'waiting', private.waiting_ahead(o.queue_id, null, o.id)))
        from public.shifts o join public.providers pv on pv.id = o.provider_id
        where o.hall_id = s.hall_id and o.id <> s.id and private.shift_open_now(o)), '[]'::jsonb) end);
end;
$$;

create or replace function public.hall_desk_view(p_hall_id uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('calls.manage'); h public.halls; v_names boolean; v_date date;
begin
  select * into h from public.halls where id = p_hall_id and entity_id = v_entity and deleted_at is null;
  if h.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(h.location_id);
  v_names := private.allowed_at('contacts.view', h.location_id);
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
        'median_minutes', private.provider_median(s.provider_id, s.location_id),
        -- Two shifts may follow each other at one counter: one of them has it now.
        'calls_now', h2.id = s.id, 'missed_now', h2.id = s.id or private.shift_running(s), 'queue_id', s.queue_id,
        'current', (select private.queue_row(q, v_names) from public.queue_entries q where h2.id = s.id and q.called_by_counter_id = c.id and q.closed_at is null
                    and q.state in ('called', 'in_service') order by q.last_called_at desc limit 1),
        'waiting', coalesce((select jsonb_agg(private.queue_row(q, v_names) order by q.sort_key) from public.queue_entries q
                    where q.queue_id = s.queue_id and q.shift_id = any (h2.line) and q.closed_at is null and q.state in ('waiting', 'moved_back')), '[]'::jsonb),
        'missed', coalesce((select jsonb_agg(private.queue_row(q, v_names) order by q.sort_key) from public.queue_entries q
                    where q.queue_id = s.queue_id and q.shift_id = any (h2.line) and q.closed_at is null and q.state = 'missed'), '[]'::jsonb)) order by c.name)
      from public.shifts s join public.providers pv on pv.id = s.provider_id join public.counters c on c.id = s.counter_id
        cross join lateral (select (private.counter_shift(c.id)).id, private.line_of(s.id) as line) h2
      where s.hall_id = h.id and private.shift_open_now(s) and now() >= s.starts_at - interval '30 minutes'), '[]'::jsonb),
    -- Served today and not in any queue now: candidates for "Returning".
    'returning_soon', coalesce((select jsonb_agg(jsonb_build_object('visit_id', v.id,
        'token', case v.token_series when 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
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
$$;

create or replace function public.front_desk_view(p_location_id uuid, p_counter_id uuid DEFAULT NULL::uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('visits.view'); v_date date; v_names boolean; v_full boolean;
begin
  if not private.desk_work() then perform private.fail('forbidden'); end if;
  perform private.require_location(p_location_id);
  v_names := private.allowed_at('contacts.view', p_location_id);
  v_full := private.allowed_at('contacts.phone_full', p_location_id);
  if p_counter_id is not null then perform private.require_at_counter(p_counter_id, p_location_id); end if;
  v_date := private.business_date(p_location_id);
  return jsonb_build_object(
    'business_date', v_date,
    'auto_print', coalesce(private.setting_value(v_entity, 'counters.auto_print', p_location_id, 'counter', p_counter_id), 'true'::jsonb),
    'booked', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'reference', b.reference, 'person_name', case when v_names then pr.name end,
        'phone', case when v_full then c.phone_e164 else private.mask_phone(c.phone_e164) end, 'provider_name', pv.name, 'provider_id', b.provider_id, 'shift_id', b.shift_id,
        'bracket_start', b.bracket_start, 'source_kind', b.source_kind, 'no_mobile', b.no_mobile,
        'provider_on_shift', private.shift_open_now(s)) order by b.bracket_start, b.reference)
      from public.bookings b join public.persons pr on pr.id = b.person_id left join public.contacts c on c.id = pr.contact_id
      join public.providers pv on pv.id = b.provider_id join public.shifts s on s.id = b.shift_id
      where b.entity_id = v_entity and b.location_id = p_location_id and b.business_date = v_date and b.status = 'booked'), '[]'::jsonb),
    'visits', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'token_series', v.token_series, 'token_number', v.token_number,
        'token', case v.token_series when 'main' then coalesce(pv.display_prefix || '-', '') || v.token_number else v.token_series || '-' || v.token_number end,
        'person_name', case when v_names then pr.name end, 'provider_name', pv.name, 'kind', v.kind, 'status', v.status, 'outcome', v.outcome,
        'checked_in_at', v.checked_in_at, 'checked_out_at', v.checked_out_at, 'state', q.state, 'last_called_at', q.last_called_at,
        'ahead', case when q.state in ('waiting', 'moved_back') then private.waiting_ahead(q.queue_id, q.sort_key, q.shift_id) end,
        'source_counter_id', v.source_counter_id, 'cap_override', v.cap_override, 'booking_source', b.source_kind, 'label', q.label)
        order by v.checked_in_at desc)
      from public.visits v
      left join lateral (select * from public.queue_entries qe where qe.visit_id = v.id order by qe.created_at desc limit 1) q on true
      left join public.providers pv on pv.id = q.provider_id
      left join public.persons pr on pr.id = v.person_id
      left join public.bookings b on b.id = v.booking_id
      where v.entity_id = v_entity and v.location_id = p_location_id and v.business_date = v_date and v.status <> 'undone'), '[]'::jsonb),
    'providers', coalesce((select jsonb_agg(jsonb_build_object('shift_id', s.id, 'provider_name', pv.name, 'counter_name', c.name, 'hall_id', s.hall_id,
        'starts_at', s.starts_at, 'ends_at', s.ends_at, 'on_now', private.shift_open_now(s) and now() >= s.starts_at - interval '30 minutes',
        'waiting', private.waiting_ahead(s.queue_id, null, s.id), 'median_minutes', private.provider_median(s.provider_id, s.location_id),
        'prebook_cap', s.prebook_cap, 'prebook_block', s.prebook_block, 'booked', private.shift_booked_count(s.id),
        'walkin_cap', s.walkin_cap, 'walkin_block', s.walkin_block,
        'walkins', (select count(*) from public.visits v join public.queue_entries q on q.visit_id = v.id where q.shift_id = s.id and v.kind = 'walk_in' and v.status <> 'undone'),
        'online_cap', s.online_cap, 'online', private.shift_booked_count(s.id, 'link')) order by s.starts_at, pv.name)
      from public.shifts s join public.providers pv on pv.id = s.provider_id join public.counters c on c.id = s.counter_id
      where s.entity_id = v_entity and s.location_id = p_location_id and s.business_date = v_date and s.status = 'active'), '[]'::jsonb),
    'halls', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name, 'seats', h.seats,
        'occupied', (select coalesce(sum(v.headcount), 0) from public.visits v where v.hall_id = h.id and v.business_date = v_date and v.status = 'open')))
      from public.halls h where h.location_id = p_location_id and h.deleted_at is null), '[]'::jsonb),
    'desk', case when p_counter_id is not null then jsonb_build_object(
        'check_ins', (select count(*) from public.events e where e.counter_id = p_counter_id and e.kind = 'visit.checked_in' and (e.data ->> 'business_date')::date = v_date
                       and not exists (select 1 from public.events r where r.reverses_event_id = e.id)),
        'walk_ins', (select count(*) from public.events e where e.counter_id = p_counter_id and e.kind = 'visit.walk_in' and (e.data ->> 'business_date')::date = v_date
                       and not exists (select 1 from public.events r where r.reverses_event_id = e.id)),
        'bookings', (select count(*) from public.bookings b where b.source_counter_id = p_counter_id and b.created_at >= now() - interval '24 hours'
                       and private.business_date(b.location_id, b.created_at) = v_date),
        'no_mobile', (select count(*) from public.events e where e.counter_id = p_counter_id and e.kind = 'no_mobile.used' and e.occurred_at >= now() - interval '24 hours'
                       and private.business_date(p_location_id, e.occurred_at) = v_date),
        'overrides', (select count(*) from public.events e where e.counter_id = p_counter_id and e.kind = 'cap.override' and e.occurred_at >= now() - interval '24 hours'
                       and private.business_date(p_location_id, e.occurred_at) = v_date)) end);
end;
$$;

create or replace function public.overrun_check(p_shift_id uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = ''
as $$
declare
  v_entity uuid := private.require_any_permission(array['visits.create', 'visits.walk_in', 'bookings.create', 'calls.manage', 'calls.create']); s public.shifts; v_median numeric; v_finish timestamptz; v_limit timestamptz;
  v_alts jsonb; v_next jsonb;
begin
  select * into s from public.shifts where id = p_shift_id and entity_id = v_entity;
  if s.id is null then perform private.fail('invalid_shift'); end if;
  perform private.require_location(s.location_id);
  if coalesce(private.setting_value(v_entity, 'prompts.overrun_enabled', s.location_id), 'true'::jsonb) = 'false'::jsonb then
    return jsonb_build_object('over', false);
  end if;
  v_median := private.provider_median(s.provider_id, s.location_id);
  v_finish := greatest(now(), s.starts_at) + make_interval(secs => ((private.waiting_ahead(s.queue_id, null, s.id) + 1) * v_median * 60)::int);
  v_limit := s.ends_at + make_interval(mins => coalesce(s.overrun_minutes, 15));
  if v_finish <= v_limit then return jsonb_build_object('over', false, 'finish_at', v_finish, 'limit_at', v_limit); end if;
  select coalesce(jsonb_agg(x order by x ->> 'finish_at'), '[]'::jsonb) into v_alts from (
    select jsonb_build_object('shift_id', o.id, 'provider_name', pv.name, 'counter_name', c.name, 'finish_at', f.finish_at) x
    from public.shifts o
    join public.providers pv on pv.id = o.provider_id
    join public.counters c on c.id = o.counter_id
    cross join lateral (select greatest(now(), o.starts_at) + make_interval(secs => ((private.waiting_ahead(o.queue_id, null, o.id) + 1)
      * private.provider_median(o.provider_id, o.location_id) * 60)::int) as finish_at) f
    where o.location_id = s.location_id and o.hall_id = s.hall_id and o.id <> s.id and private.shift_open_now(o)
      and o.starts_at <= now() + interval '30 minutes'
      and f.finish_at <= o.ends_at + make_interval(mins => coalesce(o.overrun_minutes, 15))) y(x);
  select jsonb_build_object('shift_id', n.id, 'business_date', n.business_date, 'starts_at', n.starts_at) into v_next
  from public.shifts n where n.provider_id = s.provider_id and n.location_id = s.location_id and n.status = 'active' and n.starts_at > s.ends_at
  order by n.starts_at limit 1;
  return jsonb_build_object('over', true, 'finish_at', v_finish, 'limit_at', v_limit,
    'over_minutes', ceil(extract(epoch from v_finish - v_limit) / 60)::int, 'provider_name', (select name from public.providers where id = s.provider_id),
    'alternatives', v_alts, 'next_shift', v_next);
end;
$$;

create or replace function public.live_view(p_location_id uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('live.view'); v_today date; v_day_start timestamptz;
begin
  perform private.require_location(p_location_id);
  v_today := private.business_date(p_location_id);
  v_day_start := (v_today::timestamp + make_interval(hours => (select day_start_hour from public.locations where id = p_location_id)))
    at time zone private.location_tz(p_location_id);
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
      'waiting', (select count(*) from open_q where st in ('waiting', 'moved_back')),
      'in_service', (select count(*) from open_q where st in ('called', 'in_service')),
      'pipeline_open', (select count(*) from public.pipeline_orders o where o.location_id = p_location_id and o.status = 'open'),
      'pipeline_ready', (select count(*) from public.pipeline_orders o where o.location_id = p_location_id and o.status = 'open' and o.ready_at is not null),
      'tvs_online', (select count(*) from tv where online), 'tvs', (select count(*) from tv),
      'last_heartbeat', (select max(last_heartbeat_at) from tv),
      'prompts', (select count(*) from public.events e where e.location_id = p_location_id and e.kind = 'prompt.shown' and e.occurred_at >= v_day_start),
      'halls', coalesce((select jsonb_agg(jsonb_build_object('hall_id', h.id, 'hall', h.name, 'seats', h.seats, 'occupied', private.hall_occupied(h.id))
          order by h.name) from public.halls h where h.location_id = p_location_id and h.deleted_at is null), '[]'::jsonb),
      'providers', coalesce((select jsonb_agg(x.j order by x.name, x.starts_at) from (
          select pv.name, s.starts_at, jsonb_build_object('provider_id', pv.id, 'provider', pv.name, 'shift_id', s.id, 'counter', private.counter_name(s.counter_id),
            'starts_at', s.starts_at, 'ends_at', s.ends_at, 'waiting', w.n, 'median_min', round(m.med, 1),
            'projected_wait_min', round(w.n * coalesce(m.med, pv.target_minutes)),
            'projected_finish', greatest(now(), s.starts_at) + make_interval(secs => (w.n * coalesce(m.med, pv.target_minutes) * 60)::int),
            'over_minutes', greatest(0, round(extract(epoch from greatest(now(), s.starts_at)
                + make_interval(secs => (w.n * coalesce(m.med, pv.target_minutes) * 60)::int) - s.ends_at) / 60)),
            'tv', (select case when count(*) = 0 then null when bool_or(t.online) then 'online' else 'offline' end
                   from public.display_counters dc join tv t on t.id = dc.display_id where dc.counter_id = s.counter_id)) j
          from public.shifts s join public.providers pv on pv.id = s.provider_id
          cross join lateral (select private.waiting_ahead(s.queue_id, null, s.id) n) w
          cross join lateral (select private.provider_median(pv.id, p_location_id) med) m
          where s.location_id = p_location_id and s.business_date = v_today and s.status = 'active') x), '[]'::jsonb),
      'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'at', e.occurred_at, 'kind', e.kind,
          'token', case when v.id is null then null when v.token_series = 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
          'counter', private.counter_name(e.counter_id), 'by', private.user_name(e.actor_user_id),
          'provider', private.provider_name(coalesce((e.data ->> 'provider_id')::uuid, null)), 'undone', e.reverses_event_id is not null)
          order by e.occurred_at desc, e.seq desc)
        from (select * from public.events e where e.location_id = p_location_id and e.occurred_at >= v_day_start and e.occurred_at <= now()
              order by e.occurred_at desc, e.seq desc limit 50) e
        left join public.visits v on v.id = e.visit_id), '[]'::jsonb)
  ));
end;
$$;

create or replace function public.today_summary(p_location_id uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path = ''
as $$
declare v_entity uuid := private.require_permission('reports.view'); v_today date; v_tz text; v_day_start timestamptz; v_capture_4w numeric;
begin
  perform private.require_location(p_location_id);
  v_today := private.business_date(p_location_id);
  v_tz := private.location_tz(p_location_id);
  v_day_start := (v_today::timestamp + make_interval(hours => (select day_start_hour from public.locations where id = p_location_id))) at time zone v_tz;
  select round(100.0 * count(*) filter (where fact = 'onward_any') / nullif(count(*) filter (where fact = 'served_visit'), 0), 1) into v_capture_4w
  from private.report_facts_range(v_entity, array[p_location_id], v_today - 28, v_today - 1, array['served_visit', 'onward_any']);
  return (
    with f as (select * from private.facts_for_day(p_location_id, v_today)),
    shifts as (
      select s.*, pv.name as provider, pv.target_minutes,
        private.waiting_ahead(s.queue_id, null, s.id) as waiting,
        private.provider_median(pv.id, p_location_id) as med30
      from public.shifts s join public.providers pv on pv.id = s.provider_id
      where s.location_id = p_location_id and s.business_date = v_today and s.status = 'active'
    ),
    hh as (select generate_series(0, 47) as i)
    select jsonb_build_object(
      'date', v_today, 'now', now(), 'time_zone', v_tz,
      'visits', (select count(*) from f where fact = 'visit'),
      'visits_last_week', (select count(*) from public.visits v where v.location_id = p_location_id and v.business_date = v_today - 7
                             and v.status <> 'undone' and v.checked_in_at < now() - interval '7 days'),
      'served', (select count(*) from f where fact = 'served_visit'),
      'waiting', (select coalesce(sum(waiting), 0) from shifts),
      'most_waiting', (select jsonb_build_object('provider', provider, 'n', waiting) from shifts where waiting > 0 order by waiting desc limit 1),
      'median_wait_min', (select private.r_min(percentile_cont(0.5) within group (order by seconds)) from f where fact = 'wait'),
      'mean_wait_min', (select private.r_min(avg(seconds)) from f where fact = 'wait'),
      'p90_wait_min', (select private.r_min(percentile_cont(0.9) within group (order by seconds)) from f where fact = 'wait'),
      'capture_pct', (select round(100.0 * count(*) filter (where fact = 'onward_any') / nullif(count(*) filter (where fact = 'served_visit'), 0), 1) from f),
      'capture_pct_4w', v_capture_4w,
      'walked_out', (select count(*) from f where fact = 'lost' and tag = 'walked_out'),
      'walked_out_longest_min', (select private.r_min(max(seconds)) from f where fact = 'lost' and tag = 'walked_out'),
      'providers', coalesce((select jsonb_agg(jsonb_build_object('provider_id', s.provider_id, 'provider', s.provider, 'counter', private.counter_name(s.counter_id),
          'served', (select count(*) from f where fact = 'served_visit' and f.provider_id = s.provider_id),
          'waiting', s.waiting,
          'median_min', (select private.r_min(percentile_cont(0.5) within group (order by seconds)) from f where fact = 'service' and flag and f.provider_id = s.provider_id),
          'mean_min', (select private.r_min(avg(seconds)) from f where fact = 'service' and flag and f.provider_id = s.provider_id),
          'median_30d_min', round(s.med30, 1), 'target_min', s.target_minutes, 'ends_at', s.ends_at,
          'projected_finish', greatest(now(), s.starts_at) + make_interval(secs => (s.waiting * coalesce(s.med30, s.target_minutes) * 60)::int),
          'over_minutes', greatest(0, round(extract(epoch from greatest(now(), s.starts_at)
              + make_interval(secs => (s.waiting * coalesce(s.med30, s.target_minutes) * 60)::int) - s.ends_at) / 60)))
          order by s.provider, s.starts_at) from shifts s), '[]'::jsonb),
      'half_hours', coalesce((select jsonb_agg(jsonb_build_object('start', v_day_start + make_interval(mins => hh.i * 30),
          'actual', (select count(*) from public.visits v where v.location_id = p_location_id and v.business_date = v_today and v.status <> 'undone'
                       and v.checked_in_at >= v_day_start + make_interval(mins => hh.i * 30) and v.checked_in_at < v_day_start + make_interval(mins => hh.i * 30 + 30)),
          'forecast', (select round(sum(bf.predicted_percent * bf.capacity / 100.0)) from public.bracket_forecasts bf
                       where bf.location_id = p_location_id and bf.business_date = v_today and bf.bracket_start = v_day_start + make_interval(mins => hh.i * 30)))
          order by hh.i) from hh
        where exists (select 1 from shifts s where s.starts_at < v_day_start + make_interval(mins => hh.i * 30 + 30) and s.ends_at > v_day_start + make_interval(mins => hh.i * 30))),
        '[]'::jsonb),
      'halls', coalesce((select jsonb_agg(jsonb_build_object('hall_id', h.id, 'hall', h.name, 'seats', h.seats, 'now', private.hall_occupied(h.id),
          'peak', private.hall_peak(h.id, v_today)) order by h.name)
        from public.halls h where h.location_id = p_location_id and h.deleted_at is null), '[]'::jsonb),
      'flags', coalesce((select jsonb_agg(jsonb_build_object('user_id', x.user_id, 'user', private.user_name(x.user_id), 'counter', private.counter_name(x.counter_id),
          'n', x.n, 'kinds', x.kinds) order by x.n desc)
        from (select user_id, max(counter_id::text)::uuid counter_id, sum(c)::int n, jsonb_object_agg(tag, c) kinds from (
                select user_id, counter_id, tag, count(*) c from f where fact = 'discipline' group by 1, 2, 3) y
              group by user_id order by sum(c) desc limit 3) x), '[]'::jsonb),
      'prompts', coalesce((select jsonb_agg(jsonb_build_object('at', e.occurred_at, 'prompt', e.data ->> 'prompt') order by e.occurred_at desc)
        from public.events e where e.location_id = p_location_id and e.kind = 'prompt.shown' and e.occurred_at >= v_day_start), '[]'::jsonb),
      'onward', coalesce((select jsonb_agg(jsonb_build_object('provider_id', x.provider_id, 'provider', private.provider_name(x.provider_id), 'served', x.served,
          'any', x.any_n, 'any_pct', round(100.0 * x.any_n / nullif(x.served, 0), 1),
          'targets', coalesce((select jsonb_object_agg(o.ref_id, jsonb_build_object('n', o.n, 'pct', round(100.0 * o.n / nullif(x.served, 0), 1)))
            from (select ref_id, count(*) n from f where fact = 'onward' and f.provider_id = x.provider_id group by 1) o), '{}'::jsonb))
          order by private.provider_name(x.provider_id))
        from (select provider_id, count(*) filter (where fact = 'served_visit') served, count(*) filter (where fact = 'onward_any') any_n
              from f where fact in ('served_visit', 'onward_any') and provider_id is not null group by 1) x), '[]'::jsonb),
      'targets', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'kind', t.kind) order by t.kind desc, t.name) from (
          select c.id, c.name, 'touchpoint' kind from public.counters c where c.location_id = p_location_id and c.type = 'touchpoint' and c.deleted_at is null
          union all select p.id, p.name, 'pipeline' from public.pipelines p where p.location_id = p_location_id and p.deleted_at is null) t), '[]'::jsonb))
  );
end;
$$;

create or replace function public.my_workspaces(p_location_id uuid)
 returns jsonb
 language plpgsql
 stable security definer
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
        when 'service' then (select private.waiting_ahead(s.queue_id, null, s.id) from private.counter_shift(c.id) s)
        when 'pipeline' then (select count(*) from public.pipeline_orders o join public.pipelines p on p.id = o.pipeline_id
                               where p.location_id = c.location_id and o.status = 'open' and o.ready_at is null
                                 and exists (select 1 from public.pipeline_stages s join public.pipeline_versions pv on pv.id = s.pipeline_version_id
                                             where pv.pipeline_id = p.id and pv.version = p.current_version and (s.counter_id = c.id or s.counter_id is null)))
        else 0 end) w
    from public.counters c
    where c.location_id = p_location_id and c.entity_id = v_entity and c.deleted_at is null
      and (v_all
        or private.at_counter(c.id))
    union all
    select jsonb_build_object('kind', 'hall', 'id', h.id, 'name', h.name, 'type', 'hall', 'provider_name', null,
      'count', (select count(*) from public.queue_entries q join public.shifts s on s.id = q.shift_id
                where s.hall_id = h.id and q.closed_at is null and q.state in ('waiting', 'moved_back')))
    from public.halls h
    where h.location_id = p_location_id and h.entity_id = v_entity and h.deleted_at is null
      and private.allowed_at('calls.manage', h.location_id) and (private.is_super_admin() or private.given_hall(h.id))
  ) x), '[]'::jsonb);
end;
$$;
