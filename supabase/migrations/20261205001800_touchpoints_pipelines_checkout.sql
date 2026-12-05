-- Phase 6: touchpoints, pipelines, checkout and the front desk views. Taps credit the last
-- provider who served the visit; pipeline orders move through 2 to 5 stages with their own
-- stamps; visits close by hand, by the idle timer or at day end, always at the last real
-- activity. Every step is one event with before/after rows, so undo and rebuild stay one rule.

-- ---------------------------------------------------------------- pipeline orders
create table public.pipeline_orders (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  location_id uuid not null references public.locations (id),
  pipeline_id uuid not null references public.pipelines (id),
  pipeline_version_id uuid not null references public.pipeline_versions (id),
  visit_id uuid not null references public.visits (id),
  entry_counter_id uuid references public.counters (id),
  stage_position int not null default 1 check (stage_position between 1 and 5),
  status text not null default 'open' check (status in ('open', 'collected', 'closed', 'undone')),
  opened_at timestamptz not null default now(),
  stage_entered_at timestamptz not null default now(),
  started_at timestamptz,
  ready_at timestamptz,
  collected_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index pipeline_orders_entity_idx on public.pipeline_orders (entity_id, location_id, pipeline_id, status);
create index pipeline_orders_visit_idx on public.pipeline_orders (visit_id);
create trigger pipeline_orders_updated_at before update on public.pipeline_orders for each row execute function private.set_updated_at();
alter table public.pipeline_orders enable row level security;
create policy pipeline_orders_read on public.pipeline_orders for select to authenticated
  using (entity_id = (select private.current_entity_id()) and location_id = any ((select private.my_location_ids())::uuid[]));
grant select on public.pipeline_orders to authenticated;
create index events_pipeline_order_seq_idx on public.events (pipeline_order_id, seq) where pipeline_order_id is not null;

-- ---------------------------------------------------------------- helpers
create or replace function private.order_snap(p_order uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('pipeline_id', o.pipeline_id, 'pipeline_version_id', o.pipeline_version_id, 'visit_id', o.visit_id,
    'stage_position', o.stage_position, 'status', o.status, 'opened_at', o.opened_at, 'stage_entered_at', o.stage_entered_at,
    'started_at', o.started_at, 'ready_at', o.ready_at, 'collected_at', o.collected_at, 'closed_at', o.closed_at)
  from public.pipeline_orders o where o.id = p_order
$$;

create or replace function private.order_event(p_entity uuid, p_location uuid, p_kind text, p_cid uuid, p_group uuid, p_order uuid,
  p_counter uuid, p_before jsonb, p_data jsonb default '{}')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_visit uuid; v_id uuid;
begin
  select visit_id into v_visit from public.pipeline_orders where id = p_order;
  v_id := private.write_event(p_entity, p_location, p_kind, p_cid,
    coalesce(p_data, '{}') || jsonb_build_object('group', p_group, 'order_before', p_before, 'order_after', private.order_snap(p_order),
      'business_date', private.business_date(p_location)),
    null, v_visit, p_counter, null, null, p_order);
  update public.visits set last_activity_at = now() where id = v_visit;
  return v_id;
end;
$$;

create or replace function private.visit_snap(p_visit uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('status', v.status, 'outcome', v.outcome, 'checked_out_at', v.checked_out_at, 'checkout_kind', v.checkout_kind)
  from public.visits v where v.id = p_visit
$$;

-- The provider who last served a visit (a live queue.served), for touchpoint credit (03 §9).
create or replace function private.last_served_provider(p_visit uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select (e.data ->> 'provider_id')::uuid from public.events e
  where e.visit_id = p_visit and e.kind = 'queue.served' and not exists (select 1 from public.events r where r.reverses_event_id = e.id)
  order by e.seq desc limit 1
$$;

create or replace function private.visit_served(p_visit uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.events e where e.visit_id = p_visit and e.kind = 'queue.served'
    and not exists (select 1 from public.events r where r.reverses_event_id = e.id))
$$;

-- An open visit of today at a staffed location, locked for the change.
create or replace function private.open_visit_for(p_entity uuid, p_visit uuid)
returns public.visits
language plpgsql
security definer
set search_path = ''
as $$
declare v public.visits;
begin
  select * into v from public.visits where id = p_visit and entity_id = p_entity for update;
  if v.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(v.location_id);
  if v.status <> 'open' then perform private.fail('visit_closed'); end if;
  return v;
end;
$$;

-- Closes a visit and its open queue entries and orders, with one event per change in the
-- action's group. p_at is the recorded checkout time; p_kind manual, idle or day_end.
create or replace function private.close_visit(p_entity uuid, p_cid uuid, v public.visits, p_at timestamptz, p_kind text, p_counter uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare q public.queue_entries; o public.pipeline_orders; v_before jsonb; v_outcome text; v_id uuid; v_n int := 0;
begin
  for q in select * from public.queue_entries where visit_id = v.id and closed_at is null for update loop
    v_n := v_n + 1;
    v_before := private.qe_snap(q.id);
    update public.queue_entries set state = case when q.state in ('waiting', 'moved_back', 'called') then 'left' else q.state end, closed_at = now()
    where id = q.id;
    perform private.qe_event(p_entity, v.location_id, 'queue.left', private.sub_event_id(p_cid, 'left' || v_n), p_cid, q.id, p_counter, v_before);
  end loop;
  for o in select * from public.pipeline_orders where visit_id = v.id and status = 'open' for update loop
    v_n := v_n + 1;
    v_before := private.order_snap(o.id);
    update public.pipeline_orders set status = 'closed', closed_at = now() where id = o.id;
    perform private.order_event(p_entity, v.location_id, 'order.closed', private.sub_event_id(p_cid, 'order' || v_n), p_cid, o.id, p_counter, v_before);
  end loop;
  v_outcome := case when private.visit_served(v.id) or (p_kind = 'idle') then 'complete' else 'incomplete' end;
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

-- ---------------------------------------------------------------- touchpoints
-- One tap logs a visit to this touchpoint, credited to the last provider who served the
-- visit (03 §9). Repeat taps are allowed; each is an event.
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
  v := private.open_visit_for(v_entity, p_visit_id);
  if not exists (select 1 from public.counters where id = p_counter_id and location_id = v.location_id and type = 'touchpoint' and deleted_at is null) then
    perform private.fail('invalid_counter');
  end if;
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

-- Today's checked-in visits at a location matching a token number, mobile digits or name
-- (03 §9, §10.1). Never bookings. Same-name matches show the token and mobile together.
create or replace function public.find_visits(p_location_id uuid, p_q text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('visits.view'); v_q text := btrim(coalesce(p_q, '')); m text[];
  v_digits text := regexp_replace(coalesce(p_q, ''), '[^0-9]', '', 'g'); v_names boolean := private.has_permission('contacts.view');
  v_date date;
begin
  perform private.require_location(p_location_id);
  if char_length(v_q) < 1 then return '[]'::jsonb; end if;
  v_date := private.business_date(p_location_id);
  m := regexp_match(upper(v_q), '^(?:([A-Z])-?)?([0-9]{1,5})$');
  return coalesce((select jsonb_agg(x order by x ->> 'checked_in_at' desc) from (
    select jsonb_build_object('visit_id', v.id, 'token', case v.token_series when 'main' then coalesce(pv.display_prefix || '-', '') || v.token_number else v.token_series || '-' || v.token_number end,
      'token_number', v.token_number, 'token_series', v.token_series, 'status', v.status, 'checked_in_at', v.checked_in_at,
      'person_name', case when v_names then pr.name end, 'phone', case when v_names then private.phone_for_viewer(c.phone_e164) end,
      'provider_name', pv.name) x
    from public.visits v
    left join public.persons pr on pr.id = v.person_id left join public.contacts c on c.id = pr.contact_id
    left join public.providers pv on pv.id = v.first_provider_id
    where v.entity_id = v_entity and v.location_id = p_location_id and v.business_date = v_date and v.status = 'open'
      and ((m is not null and v.token_number = m[2]::int and v.token_series = case when m[1] in ('D', 'P') then m[1] else 'main' end)
        or (v_names and char_length(v_digits) >= 4 and c.phone_e164 like '%' || v_digits)
        or (v_names and m is null and char_length(v_q) >= 2 and pr.name ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%'))
    limit 20) y), '[]'::jsonb);
end;
$$;

-- A visit's day (03 §15 visit trail): every live event, oldest first, as kinds and names.
create or replace function public.visit_trail(p_visit_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('visits.view'); v public.visits;
begin
  select * into v from public.visits where id = p_visit_id and entity_id = v_entity;
  if v.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(v.location_id);
  return jsonb_build_object(
    'visit_id', v.id, 'status', v.status, 'outcome', v.outcome, 'checked_in_at', v.checked_in_at, 'checked_out_at', v.checked_out_at,
    'checkout_kind', v.checkout_kind,
    'tag_ids', coalesce((select jsonb_agg(vt.tag_id) from public.visit_tags vt where vt.visit_id = v.id), '[]'::jsonb),
    'booking', (select jsonb_build_object('created_at', b.created_at, 'source_kind', b.source_kind,
        'booked_by', (select u.full_name from public.users u where u.id = b.source_user_id)) from public.bookings b where b.id = v.booking_id),
    'steps', coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'at', e.occurred_at, 'counter_name', c.name,
        'provider_name', (select name from public.providers where id = coalesce((e.data ->> 'provider_id')::uuid, (e.data ->> 'credited_provider_id')::uuid)),
        'recall', e.data ->> 'recall', 'stage', e.data ->> 'stage_name', 'by', u.full_name) order by e.seq)
      from public.events e left join public.counters c on c.id = e.counter_id left join public.users u on u.id = e.actor_user_id
      where e.visit_id = v.id and e.kind not in ('event.undone', 'event.corrected', 'prompt.shown', 'prompt.answered', 'queue.transferred_out')
        and not exists (select 1 from public.events r where r.reverses_event_id = e.id)), '[]'::jsonb));
end;
$$;

-- The touchpoint screen (ux-spec 10.5): this counter's taps today and what it may do.
create or replace function public.touchpoint_view(p_counter_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); c public.counters; v_date date;
begin
  select * into c from public.counters where id = p_counter_id and entity_id = v_entity and deleted_at is null and type = 'touchpoint';
  if c.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(c.location_id);
  v_date := private.business_date(c.location_id);
  return jsonb_build_object(
    'counter', jsonb_build_object('id', c.id, 'name', c.name, 'location_id', c.location_id),
    'can_reprint', coalesce(private.setting_value(v_entity, 'counters.reprint_allowed', c.location_id, 'counter', c.id), 'false'::jsonb) = 'true'::jsonb,
    'can_book', coalesce(private.setting_value(v_entity, 'touchpoint.can_book', c.location_id, 'counter', c.id), 'true'::jsonb) = 'true'::jsonb,
    'taps', coalesce((select jsonb_agg(jsonb_build_object('event_id', e.id, 'at', e.occurred_at, 'visit_id', v.id,
        'token', case v.token_series when 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
        'person_name', case when private.has_permission('contacts.view') then pr.name end,
        'credited_provider_name', (select name from public.providers where id = (e.data ->> 'credited_provider_id')::uuid)) order by e.seq desc)
      from public.events e join public.visits v on v.id = e.visit_id left join public.persons pr on pr.id = v.person_id
      where e.counter_id = c.id and e.kind = 'touch.tapped' and (e.data ->> 'business_date')::date = v_date
        and not exists (select 1 from public.events r where r.reverses_event_id = e.id)), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------- pipelines
-- Send a visit into a pipeline (03 §10.1 step 3): an order at the first stage. Capacity is a
-- warning, never a block.
create or replace function private.start_order(p_entity uuid, p_cid uuid, p_pipeline uuid, v public.visits, p_counter uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare p public.pipelines; v_version uuid; v_order uuid;
begin
  select * into p from public.pipelines where id = p_pipeline and entity_id = p_entity and location_id = v.location_id and deleted_at is null for update;
  if p.id is null then perform private.fail('not_found'); end if;
  if p_counter is null or not exists (select 1 from public.pipeline_entry_counters where pipeline_id = p.id and counter_id = p_counter) then
    perform private.fail('not_entry_counter');
  end if;
  select id into v_version from public.pipeline_versions where pipeline_id = p.id and version = p.current_version;
  insert into public.pipeline_orders (entity_id, location_id, pipeline_id, pipeline_version_id, visit_id, entry_counter_id)
  values (p_entity, v.location_id, p.id, v_version, v.id, p_counter) returning id into v_order;
  perform private.order_event(p_entity, v.location_id, 'order.created', private.sub_event_id(p_cid, 'order'), p_cid, v_order, p_counter, null,
    jsonb_build_object('pipeline_id', p.id, 'stage', 1, 'stage_name', (select name from public.pipeline_stages where pipeline_version_id = v_version and position = 1)));
  perform private.broadcast_location(v.location_id, 'order.created', jsonb_build_object('order_id', v_order));
  perform private.broadcast('pipeline:' || p.id, 'order.created', jsonb_build_object('order_id', v_order));
  return v_order;
end;
$$;

create or replace function private.order_result(p_order uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('order_id', o.id, 'visit_id', o.visit_id, 'stage_position', o.stage_position, 'status', o.status,
    'over_capacity', p.capacity is not null and (select count(*) from public.pipeline_orders x where x.pipeline_id = p.id and x.status = 'open' and x.ready_at is null) > p.capacity,
    'event_id', (select e.id from public.events e where e.pipeline_order_id = o.id order by e.seq desc limit 1))
  from public.pipeline_orders o join public.pipelines p on p.id = o.pipeline_id where o.id = p_order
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
  v := private.open_visit_for(v_entity, p_visit_id);
  if v.business_date <> private.business_date(v.location_id) then perform private.fail('not_today'); end if;
  v_order := private.start_order(v_entity, p_client_event_id, p_pipeline_id, v, p_counter_id);
  perform private.audit(v_entity, 'orders.created', 'pipeline_order', v_order::text, jsonb_build_object('pipeline_id', p_pipeline_id), v.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'create_order', private.order_result(v_order));
end;
$$;

-- A P-series token for a visitor who came only for the pipeline (02 §6.1): a visit with no
-- provider queue, sent straight into the pipeline. p: person_id or phone + name, no_mobile, consent.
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
  select location_id into v_loc from public.pipelines where id = p_pipeline_id and entity_id = v_entity and deleted_at is null;
  if v_loc is null then perform private.fail('not_found'); end if;
  perform private.require_location(v_loc);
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

-- Moves an order to its next stage (03 §10.2): the first move is Start, the last is Ready.
create or replace function public.advance_order(p_client_event_id uuid, p_order_id uuid, p_counter_id uuid default null)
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
  select * into o from public.pipeline_orders where id = p_order_id and entity_id = v_entity for update;
  if o.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(o.location_id);
  if o.status <> 'open' or o.ready_at is not null then perform private.fail('order_done'); end if;
  if p_counter_id is not null and not exists (select 1 from public.counters where id = p_counter_id and location_id = o.location_id) then
    perform private.fail('invalid_counter');
  end if;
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

-- Collected (03 §10.1 step 7): optional; gives a true pickup time.
create or replace function public.collect_order(p_client_event_id uuid, p_order_id uuid, p_counter_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('orders.advance'); v_prior jsonb; o public.pipeline_orders; v_before jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'collect_order');
  if v_prior is not null then return v_prior; end if;
  select * into o from public.pipeline_orders where id = p_order_id and entity_id = v_entity for update;
  if o.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(o.location_id);
  if o.status <> 'open' or o.ready_at is null then perform private.fail('order_not_ready'); end if;
  v_before := private.order_snap(o.id);
  update public.pipeline_orders set status = 'collected', collected_at = now(), closed_at = now() where id = o.id;
  perform private.order_event(v_entity, o.location_id, 'order.collected', p_client_event_id, p_client_event_id, o.id, p_counter_id, v_before);
  perform private.broadcast('pipeline:' || o.pipeline_id, 'order.collected', jsonb_build_object('order_id', o.id));
  return private.receipt_put(v_entity, p_client_event_id, 'collect_order', private.order_result(o.id));
end;
$$;

-- The pipeline screens (ux-spec 10.6, 10.7): pipelines this counter sends into, and the open
-- orders of pipelines it works, oldest first, with stage stamps.
create or replace function public.pipeline_view(p_counter_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); c public.counters; v_names boolean := private.has_permission('contacts.view'); v_date date;
begin
  select * into c from public.counters where id = p_counter_id and entity_id = v_entity and deleted_at is null;
  if c.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(c.location_id);
  v_date := private.business_date(c.location_id);
  return jsonb_build_object(
    'counter', jsonb_build_object('id', c.id, 'name', c.name, 'type', c.type, 'location_id', c.location_id),
    'sees_trail', coalesce(private.setting_value(v_entity, 'pipeline.entry_sees_trail', c.location_id, 'counter', c.id), 'true'::jsonb) = 'true'::jsonb,
    'sees_last_visits', coalesce(private.setting_value(v_entity, 'pipeline.entry_sees_last_visits', c.location_id, 'counter', c.id), 'true'::jsonb) = 'true'::jsonb,
    'entry_for', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'capacity', p.capacity,
        'open', (select count(*) from public.pipeline_orders o where o.pipeline_id = p.id and o.status = 'open' and o.ready_at is null)) order by p.name)
      from public.pipelines p join public.pipeline_entry_counters pe on pe.pipeline_id = p.id
      where pe.counter_id = c.id and p.deleted_at is null), '[]'::jsonb),
    'boards', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'capacity', p.capacity,
        'ready_minutes', coalesce((private.setting_value(v_entity, 'pipeline.ready_on_tv_minutes', c.location_id, 'pipeline', p.id) #>> '{}')::int, 3),
        'stages', (select jsonb_agg(jsonb_build_object('position', s.position, 'name', s.name, 'is_done', s.is_done) order by s.position)
                   from public.pipeline_stages s join public.pipeline_versions pv on pv.id = s.pipeline_version_id
                   where pv.pipeline_id = p.id and pv.version = p.current_version),
        'orders', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'visit_id', o.visit_id, 'stage_position', o.stage_position,
            'stage_name', (select name from public.pipeline_stages where pipeline_version_id = o.pipeline_version_id and position = o.stage_position),
            'last_position', (select max(position) from public.pipeline_stages where pipeline_version_id = o.pipeline_version_id),
            'next_name', (select name from public.pipeline_stages where pipeline_version_id = o.pipeline_version_id and position = o.stage_position + 1),
            'opened_at', o.opened_at, 'stage_entered_at', o.stage_entered_at, 'started_at', o.started_at, 'ready_at', o.ready_at,
            'token', case v.token_series when 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
            'person_name', case when v_names then pr.name end, 'phone', case when v_names then private.phone_for_viewer(ct.phone_e164) end)
            order by o.opened_at)
          from public.pipeline_orders o join public.visits v on v.id = o.visit_id
          left join public.persons pr on pr.id = v.person_id left join public.contacts ct on ct.id = pr.contact_id
          where o.pipeline_id = p.id and o.status = 'open' and (o.ready_at is null or v.business_date = v_date)), '[]'::jsonb)) order by p.name)
      from public.pipelines p
      where p.location_id = c.location_id and p.deleted_at is null
        and exists (select 1 from public.pipeline_stages s join public.pipeline_versions pv on pv.id = s.pipeline_version_id
                    where pv.pipeline_id = p.id and pv.version = p.current_version and (s.counter_id = c.id or (c.type = 'pipeline' and s.counter_id is null)))), '[]'::jsonb));
end;
$$;

-- The pickup slip (03 §13): token and name large, order and ready times, stage durations.
-- The only print that carries a name.
create or replace function public.print_slip(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('orders.advance'); o public.pipeline_orders; v public.visits; v_code text;
begin
  select * into o from public.pipeline_orders where id = p_order_id and entity_id = v_entity;
  if o.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(o.location_id);
  select * into v from public.visits where id = o.visit_id;
  return jsonb_build_object(
    'token', case v.token_series when 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
    'person_name', (select name from public.persons where id = v.person_id),
    'pipeline_name', (select name from public.pipelines where id = o.pipeline_id),
    'opened_at', o.opened_at, 'started_at', o.started_at, 'ready_at', o.ready_at,
    'stage_seconds', case when o.ready_at is not null and o.started_at is not null then extract(epoch from o.ready_at - o.started_at)::int end,
    'shows_durations', coalesce(private.setting_value(v_entity, 'print.slip_shows_stage_durations', o.location_id, 'pipeline', o.pipeline_id), 'true'::jsonb) = 'true'::jsonb,
    'instructions', private.setting_value(v_entity, 'print.slip_instructions', o.location_id, 'pipeline', o.pipeline_id) #>> '{}',
    'organisation_name', (select name from public.entities where id = o.entity_id),
    'location_name', (select name from public.locations where id = o.location_id),
    'time_zone', (select time_zone from public.locations where id = o.location_id));
end;
$$;

-- ---------------------------------------------------------------- checkout and tags
create or replace function public.checkout(p_client_event_id uuid, p_visit_id uuid, p_counter_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('visits.checkout'); v_prior jsonb; v public.visits; v_id uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'checkout');
  if v_prior is not null then return v_prior; end if;
  v := private.open_visit_for(v_entity, p_visit_id);
  v_id := private.close_visit(v_entity, p_client_event_id, v, now(), 'manual', p_counter_id);
  perform private.audit(v_entity, 'visits.checked_out', 'visit', v.id::text, jsonb_build_object('kind', 'manual'), v.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'checkout',
    jsonb_build_object('event_id', v_id, 'outcome', (select outcome from public.visits where id = v.id)));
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

-- ---------------------------------------------------------------- undo for phase 6 steps
-- Redefined from 1700: adds checkout, taps, orders and tags.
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
  -- Any later live event on the same entries, orders or visit, outside this action, blocks undo.
  if exists (
    select 1 from public.events x
    where x.entity_id = p_entity and x.seq > e.seq
      and coalesce(x.data ->> 'group', x.client_event_id::text) <> v_group
      and x.kind not in ('event.undone', 'event.corrected', 'prompt.shown', 'prompt.answered', 'visit.headcount_set', 'tag.set', 'tag.removed')
      and not exists (select 1 from public.events r where r.reverses_event_id = x.id)
      and (x.queue_entry_id in (select g.queue_entry_id from public.events g where g.entity_id = p_entity
                                  and coalesce(g.data ->> 'group', g.client_event_id::text) = v_group and g.queue_entry_id is not null)
           or x.pipeline_order_id in (select g.pipeline_order_id from public.events g where g.entity_id = p_entity
                                  and coalesce(g.data ->> 'group', g.client_event_id::text) = v_group and g.pipeline_order_id is not null)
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
  perform private.broadcast_location(e.location_id, p_kind, jsonb_build_object('visit_id', e.visit_id), v_queue);
  if e.counter_id is not null then perform private.broadcast('counter:' || e.counter_id, p_kind, '{}'); end if;
end;
$$;

-- ---------------------------------------------------------------- projections
-- Redefined from 1600: a visit is closed while a live visit.checked_out exists.
create or replace function private.project_visits(p_location uuid, p_date date)
returns table (visit_id uuid, token_series text, token_number int, headcount int, status text)
language sql
stable
security definer
set search_path = ''
as $$
  select a.visit_id, a.data ->> 'token_series', (a.data ->> 'token_number')::int,
    coalesce((select (h.data ->> 'headcount')::int from public.events h
              where h.visit_id = a.visit_id and h.kind = 'visit.headcount_set'
                and not exists (select 1 from public.events r where r.reverses_event_id = h.id)
              order by h.seq desc limit 1), (a.data ->> 'headcount')::int),
    case when exists (select 1 from public.events r where r.reverses_event_id = a.id) then 'undone'
         when exists (select 1 from public.events c where c.visit_id = a.visit_id and c.kind = 'visit.checked_out'
                      and not exists (select 1 from public.events r where r.reverses_event_id = c.id)) then 'closed'
         else 'open' end
  from public.events a
  where a.location_id = p_location and a.kind in ('visit.checked_in', 'visit.walk_in', 'visit.direct', 'visit.otc')
    and (a.data ->> 'business_date')::date = p_date
$$;

create or replace function private.project_pipeline_orders(p_location uuid, p_date date)
returns table (order_id uuid, stage_position int, status text, started_at timestamptz, ready_at timestamptz, collected_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with touched as (
    select distinct e.pipeline_order_id id from public.events e
    where e.location_id = p_location and e.pipeline_order_id is not null and e.data ? 'order_after' and (e.data ->> 'business_date')::date = p_date
  ), latest as (
    select t.id,
      (select e.data -> 'order_after' from public.events e where e.pipeline_order_id = t.id and e.data ? 'order_after'
         and not exists (select 1 from public.events r where r.reverses_event_id = e.id) order by e.seq desc limit 1) a,
      (select e.data -> 'order_after' from public.events e where e.pipeline_order_id = t.id and e.data ? 'order_after' order by e.seq asc limit 1) f
    from touched t
  )
  select l.id, (coalesce(l.a, l.f) ->> 'stage_position')::int, case when l.a is null then 'undone' else l.a ->> 'status' end,
    (coalesce(l.a, l.f) ->> 'started_at')::timestamptz, (coalesce(l.a, l.f) ->> 'ready_at')::timestamptz, (coalesce(l.a, l.f) ->> 'collected_at')::timestamptz
  from latest l
$$;

-- ---------------------------------------------------------------- jobs
-- Idle checkout (03 §11): X hours after the last activity, only when that activity was a
-- touchpoint tap or a pipeline stage, never while a token waits, is called or in service.
-- The recorded time is the last activity's. Safe to re-run.
create or replace function private.job_idle_checkout()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare v record; v_n int := 0; v_hours int; vv public.visits;
begin
  for v in
    select vi.id, vi.entity_id, vi.location_id, last.kind, last.occurred_at
    from public.visits vi
    join lateral (select e.kind, e.occurred_at from public.events e
                  where e.visit_id = vi.id and e.kind not in ('event.undone', 'event.corrected', 'prompt.shown', 'prompt.answered', 'tag.set', 'tag.removed', 'visit.headcount_set')
                    and not exists (select 1 from public.events r where r.reverses_event_id = e.id)
                  order by e.seq desc limit 1) last on true
    where vi.status = 'open'
      and (last.kind = 'touch.tapped' or last.kind like 'order.%')
      and not exists (select 1 from public.queue_entries q where q.visit_id = vi.id and q.closed_at is null and q.state in ('waiting', 'moved_back', 'called', 'in_service'))
  loop
    v_hours := coalesce((private.setting_value(v.entity_id, 'checkout.idle_hours', v.location_id) #>> '{}')::int, 2);
    if v.occurred_at > now() - make_interval(hours => v_hours) then continue; end if;
    select * into vv from public.visits where id = v.id for update skip locked;
    if vv.id is null or vv.status <> 'open' then continue; end if;
    perform private.close_visit(v.entity_id, gen_random_uuid(), vv, v.occurred_at, 'idle');
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- Day-end sweep (03 §11): once a branch's local time passes 23:59 on a business date,
-- every visit of that date still open closes at its last activity; still-booked bookings
-- become no-shows. Missed tokens close with their visits. Safe to re-run.
create or replace function private.job_day_end()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare v record; b record; v_n int := 0; vv public.visits;
begin
  for v in
    select vi.id, vi.entity_id, vi.last_activity_at from public.visits vi join public.locations l on l.id = vi.location_id
    where vi.status = 'open' and ((vi.business_date + time '23:59') at time zone l.time_zone) <= now()
  loop
    select * into vv from public.visits where id = v.id for update skip locked;
    if vv.id is null or vv.status <> 'open' then continue; end if;
    perform private.close_visit(v.entity_id, gen_random_uuid(), vv, v.last_activity_at, 'day_end');
    v_n := v_n + 1;
  end loop;
  for b in
    select bk.id, bk.entity_id, bk.location_id from public.bookings bk join public.locations l on l.id = bk.location_id
    where bk.status = 'booked' and ((bk.business_date + time '23:59') at time zone l.time_zone) <= now()
  loop
    update public.bookings set status = 'closed', outcome = 'no_show' where id = b.id and status = 'booked';
    perform private.write_event(b.entity_id, b.location_id, 'booking.no_show', gen_random_uuid(), '{}', b.id);
  end loop;
  return v_n;
end;
$$;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('qudesk-idle-checkout', '*/5 * * * *', 'select private.job_idle_checkout()');
    perform cron.schedule('qudesk-day-end', '* * * * *', 'select private.job_day_end()');
  end if;
end;
$$;

-- ---------------------------------------------------------------- front desk views
-- Redefined workspace counts: pipeline stage counters count open orders (ux-spec 4.4).
create or replace function public.front_desk_lists(p_location_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('visits.view'); v_date date; v_names boolean := private.has_permission('contacts.view');
begin
  perform private.require_location(p_location_id);
  v_date := private.business_date(p_location_id);
  return jsonb_build_object(
    -- "Last seen at {counter}" (03 §15): open visits whose latest tap or order is at each counter.
    'last_seen', coalesce((select jsonb_agg(jsonb_build_object('counter_id', c.id, 'counter_name', c.name, 'type', c.type,
        'visits', coalesce((select jsonb_agg(jsonb_build_object('visit_id', v.id,
            'token', case v.token_series when 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
            'person_name', case when v_names then pr.name end, 'at', ls.seen_at) order by ls.seen_at desc)
          from public.visits v
          join lateral (select e.counter_id, e.occurred_at as seen_at from public.events e
                        where e.visit_id = v.id and (e.kind = 'touch.tapped' or e.kind like 'order.%')
                          and not exists (select 1 from public.events r where r.reverses_event_id = e.id)
                        order by e.seq desc limit 1) ls on ls.counter_id = c.id
          left join public.persons pr on pr.id = v.person_id
          where v.location_id = p_location_id and v.business_date = v_date and v.status = 'open'), '[]'::jsonb)) order by c.type, c.name)
      from public.counters c where c.location_id = p_location_id and c.type in ('touchpoint', 'pipeline') and c.deleted_at is null), '[]'::jsonb),
    'missed', coalesce((select jsonb_agg(jsonb_build_object('visit_id', v.id, 'queue_entry_id', q.id,
        'token', case v.token_series when 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
        'person_name', case when v_names then pr.name end, 'provider_name', pv.name, 'cycles', q.moveback_cycles))
      from public.queue_entries q join public.visits v on v.id = q.visit_id left join public.persons pr on pr.id = v.person_id
      left join public.providers pv on pv.id = q.provider_id
      where q.location_id = p_location_id and q.closed_at is null and q.state = 'missed'), '[]'::jsonb),
    'all_bookings', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'reference', b.reference, 'person_name', case when v_names then pr.name end,
        'provider_name', pv.name, 'bracket_start', b.bracket_start, 'status', b.status, 'outcome', b.outcome) order by b.bracket_start)
      from public.bookings b left join public.persons pr on pr.id = b.person_id
      left join public.shifts s on s.id = b.shift_id left join public.providers pv on pv.id = s.provider_id
      where b.location_id = p_location_id and b.business_date = v_date), '[]'::jsonb),
    'tags', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'colour', t.colour) order by t.name)
      from public.tags t where t.entity_id = v_entity and t.deleted_at is null), '[]'::jsonb),
    'live', jsonb_build_object(
      'mean_minutes', (select avg((e.data ->> 'service_seconds')::numeric / 60) from public.events e
        where e.location_id = p_location_id and e.kind = 'queue.served' and (e.data ->> 'business_date')::date = v_date
          and not coalesce((e.data ->> 'low_confidence')::boolean, false) and not exists (select 1 from public.events r where r.reverses_event_id = e.id)),
      'median_minutes', (select percentile_cont(0.5) within group (order by (e.data ->> 'service_seconds')::numeric / 60) from public.events e
        where e.location_id = p_location_id and e.kind = 'queue.served' and (e.data ->> 'business_date')::date = v_date
          and not coalesce((e.data ->> 'low_confidence')::boolean, false) and not exists (select 1 from public.events r where r.reverses_event_id = e.id)),
      'providers', coalesce((select jsonb_agg(jsonb_build_object('provider_name', pv.name, 'median_minutes', m.med) order by pv.name)
        from (select (e.data ->> 'provider_id')::uuid pid, percentile_cont(0.5) within group (order by (e.data ->> 'service_seconds')::numeric / 60) med
              from public.events e where e.location_id = p_location_id and e.kind = 'queue.served' and (e.data ->> 'business_date')::date = v_date
                and not coalesce((e.data ->> 'low_confidence')::boolean, false) and not exists (select 1 from public.events r where r.reverses_event_id = e.id)
              group by 1) m join public.providers pv on pv.id = m.pid), '[]'::jsonb)));
end;
$$;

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
        when 'pipeline' then (select count(*) from public.pipeline_orders o join public.pipelines p on p.id = o.pipeline_id
                               where p.location_id = c.location_id and o.status = 'open' and o.ready_at is null
                                 and exists (select 1 from public.pipeline_stages s join public.pipeline_versions pv on pv.id = s.pipeline_version_id
                                             where pv.pipeline_id = p.id and pv.version = p.current_version and (s.counter_id = c.id or s.counter_id is null)))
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

-- Redefined from 1700: served rows add "Went on to" (touchpoints and pipelines reached after).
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
      then coalesce((select jsonb_agg(jsonb_build_object('provider_name', pv.name, 'waiting', private.waiting_ahead(o.queue_id)))
        from public.shifts o join public.providers pv on pv.id = o.provider_id
        where o.hall_id = s.hall_id and o.id <> s.id and private.shift_open_now(o)), '[]'::jsonb) end);
end;
$$;

-- Realtime: pipeline topics for the user's locations.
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
    union all select 'pipeline:' || p.id from public.pipelines p where p.location_id in (select id from locs)
  ) x
$$;

grant execute on function
  public.tap(uuid, uuid, uuid), public.find_visits(uuid, text), public.visit_trail(uuid), public.touchpoint_view(uuid),
  public.create_order(uuid, uuid, uuid, uuid), public.issue_otc_token(uuid, uuid, uuid, jsonb), public.advance_order(uuid, uuid, uuid),
  public.collect_order(uuid, uuid, uuid), public.pipeline_view(uuid), public.print_slip(uuid), public.checkout(uuid, uuid, uuid),
  public.set_tag(uuid, uuid, uuid, boolean), public.front_desk_lists(uuid)
to authenticated;
