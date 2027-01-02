-- Reasons (v8.1 §8.13, D-0462): one list per kind of action. Staff pick a reason; free words are only its note.
-- The record keeps the reason's number, its words of that day and the note.
create table public.reasons (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id) on delete cascade, -- made with the organisation, goes with it
  type text not null check (type in ('cancel_booking', 'cancel_shift', 'over_limit')),
  name text not null check (char_length(name) between 1 and 100 and name = btrim(name)),
  needs_note boolean not null default false,
  is_other boolean not null default false,
  sort smallint check (sort between 1 and 99),
  location_ids uuid[] check (cardinality(location_ids) > 0),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (needs_note or not is_other)
);
comment on column public.reasons.location_ids is 'Null: every location, those opened later too.';
create index reasons_entity_idx on public.reasons (entity_id, type) where deleted_at is null;
create unique index reasons_name_unique on public.reasons (entity_id, type, lower(name)) where deleted_at is null;
create unique index reasons_other_unique on public.reasons (entity_id, type) where is_other;
create trigger reasons_updated_at before update on public.reasons for each row execute function private.set_updated_at();
alter table public.reasons enable row level security;
revoke all on public.reasons from anon, authenticated;
grant select on public.reasons to authenticated;
create policy reasons_read on public.reasons for select to authenticated
  using (entity_id = (select private.current_entity_id()) and (location_ids is null or location_ids && (select private.my_location_ids())::uuid[]));

alter table public.bookings add column cancel_reason_id uuid references public.reasons (id);
alter table public.shifts add column cancel_reason_id uuid references public.reasons (id);
create index bookings_cancel_reason_idx on public.bookings (cancel_reason_id) where cancel_reason_id is not null;
create index shifts_cancel_reason_idx on public.shifts (cancel_reason_id) where cancel_reason_id is not null;
create index events_reason_idx on public.events ((data ->> 'reason_id')) where data ? 'reason_id';

-- ---------------------------------------------------------------- the reasons every organisation starts with
create function private.seed_reasons(p_entity uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.reasons (entity_id, type, name, needs_note, is_other)
  select p_entity, x.type, x.name, x.name = 'Other', x.name = 'Other' from (values
    ('cancel_booking', 'Asked to cancel'), ('cancel_booking', 'Booked by mistake'), ('cancel_booking', 'Chose another day'), ('cancel_booking', 'Could not be reached'), ('cancel_booking', 'Other'),
    ('cancel_shift', 'Not available that day'), ('cancel_shift', 'Planned by mistake'), ('cancel_shift', 'Too few bookings'), ('cancel_shift', 'Other'),
    ('over_limit', 'Came back as asked'), ('over_limit', 'Comes regularly'), ('over_limit', 'Manager approved'), ('over_limit', 'Urgent'), ('over_limit', 'Other')) x (type, name)
  where not exists (select 1 from public.reasons r where r.entity_id = p_entity and r.type = x.type)
$$;
/** What a new organisation needs on its first day. */
create function private.seed_lists() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.seed_reasons(new.id);
  return new;
end;
$$;
create trigger entities_seed_lists after insert on public.entities for each row execute function private.seed_lists();
select private.seed_reasons(id) from public.entities;

-- ---------------------------------------------------------------- picking one
/**
 * The reason someone gave, checked: {id, name, text}, where text is the reason with its note. Words without a pick come from the
 * website before this release, an AI app or a desk that was offline: the reason of that name, else Other with the words as typed.
 */
create function private.pick_reason(p_entity uuid, p_type text, p_location uuid, p_reason uuid, p_note text, p_missing text default 'reason_required') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r public.reasons; v_note text := left(btrim(coalesce(p_note, '')), 200);
begin
  if p_reason is null then
    if char_length(v_note) < 3 then perform private.fail(p_missing); end if;
    select * into r from public.reasons x where x.entity_id = p_entity and x.type = p_type and x.deleted_at is null and (x.location_ids is null or p_location = any (x.location_ids))
      and (x.is_other or lower(x.name) = lower(v_note)) order by x.is_other limit 1;
    return jsonb_build_object('id', r.id, 'name', coalesce(r.name, v_note), 'text', case when r.id is null or r.is_other then v_note else r.name end);
  end if;
  select * into r from public.reasons x where x.id = p_reason and x.entity_id = p_entity and x.type = p_type and x.deleted_at is null
    and (x.location_ids is null or p_location = any (x.location_ids));
  if r.id is null then perform private.fail('reason_unknown'); end if;
  if r.needs_note and char_length(v_note) < 3 then perform private.fail('reason_note_required'); end if;
  return jsonb_build_object('id', r.id, 'name', r.name, 'text', left(r.name || case when v_note <> '' then ': ' || v_note else '' end, 300));
end;
$$;
/** What an event and the audit keep beside the words: never the note, which can hold a name. */
create function private.reason_data(p_reason jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object('reason_id', p_reason -> 'id', 'reason_name', case when p_reason ->> 'id' is not null then p_reason ->> 'name' end))
$$;

-- ---------------------------------------------------------------- the list
/** Every branch must always find a reason: one of each kind stays active for all of them. */
create function private.require_reason_left(p_entity uuid, p_type text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.reasons where entity_id = p_entity and type = p_type and deleted_at is null and location_ids is null) then perform private.fail('reason_last'); end if;
end;
$$;

create function public.save_reason(p_client_event_id uuid, p_reason_id uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_permission('reasons.manage'); v_prior jsonb; v_old public.reasons; v_new public.reasons;
  v_name text := btrim(coalesce(p ->> 'name', '')); v_type text := p ->> 'type'; v_note boolean := coalesce((p ->> 'needs_note')::boolean, false); v_sort smallint; v_locs uuid[];
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_reason');
  if v_prior is not null then return v_prior; end if;
  if char_length(v_name) not between 1 and 100 then perform private.fail('invalid_name', 'name'); end if;
  begin v_sort := nullif(btrim(coalesce(p ->> 'sort', '')), '')::smallint; exception when others then perform private.fail('invalid_sort', 'sort'); end;
  if v_sort not between 1 and 99 then perform private.fail('invalid_sort', 'sort'); end if;
  v_locs := private.applies_to(p);
  perform 1 from public.entities where id = v_entity for update; -- one at a time, so that the last one can't go twice
  begin
    if p_reason_id is null then
      if v_type is null or v_type not in ('cancel_booking', 'cancel_shift', 'over_limit') then perform private.fail('invalid_reason_type', 'type'); end if;
      insert into public.reasons (entity_id, type, name, needs_note, sort, location_ids) values (v_entity, v_type, v_name, v_note, v_sort, v_locs) returning * into v_new;
    else
      select * into v_old from public.reasons where id = p_reason_id and entity_id = v_entity and deleted_at is null for update;
      if v_old.id is null then perform private.fail('not_found'); end if;
      perform private.require_applies_to(v_old.location_ids);
      update public.reasons set name = v_name, needs_note = v_note or is_other, sort = v_sort, location_ids = v_locs where id = p_reason_id returning * into v_new;
      perform private.require_reason_left(v_entity, v_old.type);
    end if;
  exception when unique_violation then perform private.fail('reason_name_taken', 'name');
  end;
  perform private.audit(v_entity, case when p_reason_id is null then 'reasons.created' else 'reasons.updated' end, 'reason', v_new.id::text, jsonb_strip_nulls(jsonb_build_object(
    'before', case when v_old.id is not null then jsonb_build_object('reason_name', v_old.name, 'needs_note', v_old.needs_note, 'sort', v_old.sort, 'location_ids', v_old.location_ids) end,
    'after', jsonb_build_object('reason_type', v_new.type, 'reason_name', v_new.name, 'needs_note', v_new.needs_note, 'sort', v_new.sort, 'location_ids', v_new.location_ids))));
  return private.receipt_put(v_entity, p_client_event_id, 'save_reason', jsonb_build_object('id', v_new.id));
end;
$$;

create function public.delete_reason(p_client_event_id uuid, p_reason_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_permission('reasons.delete'); v_prior jsonb; r public.reasons;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_reason');
  if v_prior is not null then return v_prior; end if;
  perform 1 from public.entities where id = v_entity for update;
  update public.reasons set deleted_at = now() where id = p_reason_id and entity_id = v_entity and deleted_at is null returning * into r;
  if r.id is null then perform private.fail('not_found'); end if;
  perform private.require_applies_to(r.location_ids);
  perform private.require_reason_left(v_entity, r.type);
  perform private.audit(v_entity, 'reasons.deactivated', 'reason', r.id::text, jsonb_build_object('reason_type', r.type, 'reason_name', r.name));
  return private.receipt_put(v_entity, p_client_event_id, 'delete_reason', jsonb_build_object('ok', true));
end;
$$;

-- ---------------------------------------------------------------- tags for some locations (§8.10)
alter table public.tags add column location_ids uuid[] check (cardinality(location_ids) > 0);
create or replace function public.save_tag(p_client_event_id uuid, p_tag_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := private.require_permission('tags.manage');
  v_prior jsonb;
  v_id uuid := p_tag_id;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_colour text := coalesce(nullif(p ->> 'colour', ''), 'grey');
  v_old public.tags;
  v_locs uuid[];
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'save_tag');
  if v_prior is not null then return v_prior; end if;
  if char_length(v_name) not between 1 and 30 then perform private.fail('invalid_name'); end if;
  if not private.valid_tag_colour(v_colour) then perform private.fail('invalid_colour'); end if;
  if exists (select 1 from public.tags where entity_id = v_entity and lower(name) = lower(v_name) and deleted_at is null and id is distinct from v_id) then
    perform private.fail('tag_name_taken');
  end if;
  if v_id is not null then
    select * into v_old from public.tags where id = v_id and entity_id = v_entity and deleted_at is null for update;
    if v_old.id is null then perform private.fail('not_found'); end if;
    perform private.require_applies_to(v_old.location_ids);
  end if;
  -- A form without "applies to" (the website before this release) leaves it as it is.
  v_locs := case when p ? 'location_ids' or p ? 'all_locations' then private.applies_to(p) when v_id is null then private.applies_to('{"all_locations": true}') else v_old.location_ids end;
  if v_id is null then
    insert into public.tags (entity_id, name, colour, location_ids) values (v_entity, v_name, v_colour, v_locs) returning id into v_id;
  else
    update public.tags set name = v_name, colour = v_colour, location_ids = v_locs where id = v_id and entity_id = v_entity and deleted_at is null;
  end if;
  perform private.audit(v_entity, case when p_tag_id is null then 'tags.created' else 'tags.updated' end, 'tag', v_id::text,
    jsonb_strip_nulls(jsonb_build_object('before', case when v_old.id is not null then jsonb_build_object('name', v_old.name, 'colour', v_old.colour, 'location_ids', v_old.location_ids) end,
      'after', jsonb_build_object('name', v_name, 'colour', v_colour, 'location_ids', v_locs))));
  return private.receipt_put(v_entity, p_client_event_id, 'save_tag', jsonb_build_object('id', v_id));
end;
$function$;

create or replace function public.delete_tag(p_client_event_id uuid, p_tag_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('tags.delete'); v_prior jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_tag');
  if v_prior is not null then return v_prior; end if;
  update public.tags set deleted_at = now() where id = p_tag_id and entity_id = v_entity and deleted_at is null;
  if not found then perform private.fail('not_found'); end if;
  perform private.require_applies_to((select location_ids from public.tags where id = p_tag_id));
  perform private.audit(v_entity, 'tags.deleted', 'tag', p_tag_id::text, '{}');
  return private.receipt_put(v_entity, p_client_event_id, 'delete_tag', jsonb_build_object('ok', true));
end;
$function$;

create or replace function public.set_tag(p_client_event_id uuid, p_visit_id uuid, p_tag_id uuid, p_on boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('tags.assign'); v_prior jsonb; v public.visits; v_id uuid; v_has boolean;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'set_tag');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.visits where id = p_visit_id and entity_id = v_entity));
  v := private.open_visit_for(v_entity, p_visit_id);
  if not exists (select 1 from public.tags where id = p_tag_id and entity_id = v_entity and deleted_at is null
      and (not p_on or location_ids is null or v.location_id = any (location_ids))) then perform private.fail('not_found'); end if;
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
$function$;

create or replace function public.front_desk_lists(p_location_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('visits.view'); v_date date; v_names boolean;
begin
  if not private.desk_work() then perform private.fail('forbidden'); end if;
  perform private.require_location(p_location_id);
  v_names := private.allowed_at('contacts.view', p_location_id);
  v_date := private.business_date(p_location_id);
  return (with cs as materialized (select * from private.counted_services(p_location_id, v_date))
  select jsonb_build_object(
    -- "Last seen at {counter}" (03 §15): open visits whose latest tap or order is at each counter.
    'last_seen', coalesce((select jsonb_agg(jsonb_build_object('counter_id', c.id, 'counter_name', c.name, 'type', c.type,
        'visits', coalesce((select jsonb_agg(jsonb_build_object('visit_id', v.id,
            'token', private.token_text(v.entity_id, v.token_series, v.token_number),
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
        'token', private.token_text(v.entity_id, v.token_series, v.token_number),
        'person_name', case when v_names then pr.name end, 'provider_name', pv.name, 'cycles', q.moveback_cycles))
      from public.queue_entries q join public.visits v on v.id = q.visit_id left join public.persons pr on pr.id = v.person_id
      left join public.providers pv on pv.id = q.provider_id
      where q.location_id = p_location_id and q.closed_at is null and q.state = 'missed'), '[]'::jsonb),
    'all_bookings', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'reference', b.reference, 'person_name', case when v_names then pr.name end,
        'provider_name', pv.name, 'bracket_start', b.bracket_start, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'status', b.status, 'outcome', b.outcome)
          order by s.starts_at, pv.name, b.reference)
      from public.bookings b left join public.persons pr on pr.id = b.person_id
      left join public.shifts s on s.id = b.shift_id left join public.providers pv on pv.id = s.provider_id
      where b.location_id = p_location_id and b.business_date = v_date), '[]'::jsonb),
    'tags', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'colour', t.colour) order by t.name)
      from public.tags t where t.entity_id = v_entity and t.deleted_at is null and (t.location_ids is null or p_location_id = any (t.location_ids))), '[]'::jsonb),
    'live', jsonb_build_object(
      'mean_minutes', (select avg(cs.seconds / 60) from cs),
      'median_minutes', (select percentile_cont(0.5) within group (order by cs.seconds / 60) from cs),
      'providers', coalesce((select jsonb_agg(jsonb_build_object('provider_name', pv.name, 'median_minutes', m.med) order by pv.name)
        from (select cs.provider_id pid, percentile_cont(0.5) within group (order by cs.seconds / 60) med from cs group by 1) m
        join public.providers pv on pv.id = m.pid), '[]'::jsonb))));
end;
$function$;

-- ---------------------------------------------------------------- inactive reasons, like every other list
create or replace function private.master_target(p_kind text, p_id uuid, p_active boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_perm text := case p_kind when 'hall' then 'halls.delete' when 'counter' then 'counters.delete'
    when 'provider' then 'providers.delete' when 'tag' then 'tags.delete' when 'pipeline' then 'pipelines.delete'
    when 'role' then 'roles.delete' when 'reason' then 'reasons.delete' end;
  v_table text := case p_kind when 'hall' then 'halls' when 'counter' then 'counters' when 'provider' then 'providers'
    when 'tag' then 'tags' when 'pipeline' then 'pipelines' when 'role' then 'roles' when 'reason' then 'reasons' end;
  v_entity uuid;
  v_loc uuid;
  v_found boolean;
begin
  if v_perm is null then perform private.fail('not_found'); end if;
  v_entity := private.require_permission(v_perm);
  if p_kind in ('hall', 'counter', 'pipeline') then
    execute format('select true, location_id from public.%I where id = $1 and entity_id = $2 and (deleted_at is null) = $3', v_table)
      into v_found, v_loc using p_id, v_entity, p_active;
    if v_found is null then perform private.fail('not_found'); end if;
    perform private.require_location(v_loc);
  else
    execute format('select true from public.%I where id = $1 and entity_id = $2 and (deleted_at is null) = $3', v_table)
      into v_found using p_id, v_entity, p_active;
    if v_found is null then perform private.fail('not_found'); end if;
  end if;
  if p_kind = 'provider' then
    perform private.require_locations(array(select location_id from public.provider_locations where provider_id = p_id));
  elsif p_kind in ('tag', 'reason') then
    perform private.require_applies_to(case p_kind when 'tag' then (select location_ids from public.tags where id = p_id) else (select location_ids from public.reasons where id = p_id) end);
  elsif p_kind = 'role' then
    if exists (select 1 from public.roles where id = p_id and tier = 1) then perform private.fail('super_admin_role_locked'); end if;
    perform private.require_grantable(private.role_permission_keys(p_id));
    perform private.require_scope_grantable((select location_scope from public.roles where id = p_id));
  end if;
  return v_loc;
end;
$function$;

create or replace function private.master_usage(p_kind text, p_id uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case p_kind
    when 'hall' then
        (select count(*) from public.visits where hall_id = p_id)
      + (select count(*) from public.shifts where hall_id = p_id)
      + (select count(*) from public.shift_patterns where hall_id = p_id)
      + (select count(*) from public.provider_messages where hall_id = p_id)
      + (select count(*) from public.counters where default_hall_id = p_id)
    when 'counter' then
        (select count(*) from public.events where counter_id = p_id)
      + (select count(*) from public.queue_entries where called_by_counter_id = p_id)
      + (select count(*) from public.visits where source_counter_id = p_id)
      + (select count(*) from public.bookings where source_counter_id = p_id)
      + (select count(*) from public.pipeline_orders where entry_counter_id = p_id)
      + (select count(*) from public.pipeline_stages where counter_id = p_id)
      + (select count(*) from public.shifts where counter_id = p_id)
      + (select count(*) from public.shift_patterns where counter_id = p_id)
      + (select count(*) from public.queue_entries e join public.queue_counters qc on qc.queue_id = e.queue_id where qc.counter_id = p_id)
    when 'provider' then
        (select count(*) from public.bookings where provider_id = p_id)
      + (select count(*) from public.visits where first_provider_id = p_id)
      + (select count(*) from public.queue_entries where provider_id = p_id)
      + (select count(*) from public.shifts where provider_id = p_id)
      + (select count(*) from public.shift_patterns where provider_id = p_id)
      + (select count(*) from public.booking_links where provider_id = p_id)
      + (select count(*) from public.provider_messages where provider_id = p_id)
      + (select count(*) from public.bracket_forecasts where provider_id = p_id)
    when 'tag' then (select count(*) from public.visit_tags where tag_id = p_id)
    when 'pipeline' then (select count(*) from public.pipeline_orders where pipeline_id = p_id)
    when 'role' then (select count(*) from public.users where role_id = p_id)
    when 'reason' then (select count(*) from public.events where data ->> 'reason_id' = p_id::text and data ? 'reason_id') + (select count(*) from public.shifts where cancel_reason_id = p_id)
  end
$function$;

create or replace function public.list_inactive_masters(p_kind text, p_location_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_perm text := case p_kind when 'hall' then 'halls.view' when 'counter' then 'counters.view'
    when 'provider' then 'providers.view' when 'tag' then 'tags.view' when 'pipeline' then 'pipelines.view'
    when 'role' then 'roles.view' when 'reason' then 'reasons.view' end;
  v_entity uuid;
begin
  if v_perm is null then perform private.fail('not_found'); end if;
  v_entity := private.require_permission(v_perm);
  if p_kind in ('hall', 'counter', 'pipeline') then
    if p_location_id is null then perform private.fail('not_found'); end if;
    perform private.require_location(p_location_id);
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'inactive_at', r.deleted_at) order by r.deleted_at desc)
    from (
      select id, name, deleted_at from public.halls where p_kind = 'hall' and entity_id = v_entity and location_id = p_location_id and deleted_at is not null
      union all select id, name, deleted_at from public.counters where p_kind = 'counter' and entity_id = v_entity and location_id = p_location_id and deleted_at is not null
      union all select id, name, deleted_at from public.pipelines where p_kind = 'pipeline' and entity_id = v_entity and location_id = p_location_id and deleted_at is not null
      union all select id, name, deleted_at from public.providers where p_kind = 'provider' and entity_id = v_entity and deleted_at is not null and (private.has_all_locations() or id = any (private.branch_providers()))
      union all select id, name, deleted_at from public.tags where p_kind = 'tag' and entity_id = v_entity and deleted_at is not null
      union all select id, name, deleted_at from public.roles where p_kind = 'role' and entity_id = v_entity and deleted_at is not null
      union all select id, name, deleted_at from public.reasons where p_kind = 'reason' and entity_id = v_entity and deleted_at is not null and (location_ids is null or location_ids && private.my_location_ids())
      order by deleted_at desc, id limit 201
    ) r), '[]'::jsonb);
end;
$function$;

create or replace function public.reactivate_master(p_client_event_id uuid, p_kind text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := private.require_entity();
  v_prior jsonb;
  v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'reactivate_master');
  if v_prior is not null then return v_prior; end if;
  v_loc := private.master_target(p_kind, p_id, false);
  begin
    case p_kind
      when 'hall' then update public.halls set deleted_at = null where id = p_id;
      when 'counter' then
        update public.counters set deleted_at = null where id = p_id;
        update public.queues q set deleted_at = null from public.queue_counters qc where qc.queue_id = q.id and qc.counter_id = p_id;
      when 'provider' then update public.providers set deleted_at = null where id = p_id;
      when 'tag' then update public.tags set deleted_at = null where id = p_id;
      when 'pipeline' then update public.pipelines set deleted_at = null where id = p_id;
      when 'role' then update public.roles set deleted_at = null where id = p_id;
      when 'reason' then update public.reasons set deleted_at = null where id = p_id;
    end case;
  exception when unique_violation then
    perform private.fail('reactivate_conflict');
  end;
  perform private.audit(v_entity, p_kind || 's.reactivated', p_kind, p_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'reactivate_master', jsonb_build_object('ok', true));
end;
$function$;

create or replace function public.delete_master(p_client_event_id uuid, p_kind text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := private.require_entity();
  v_prior jsonb;
  v_loc uuid;
  v_active boolean := true;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'delete_master');
  if v_prior is not null then return v_prior; end if;
  begin
    v_loc := private.master_target(p_kind, p_id, true);
  exception when others then
    if sqlerrm <> 'QD:not_found' then raise; end if;
    v_loc := private.master_target(p_kind, p_id, false);
    v_active := false;
  end;
  if p_kind = 'hall' and exists (select 1 from public.halls where id = p_id and is_default and deleted_at is null) then
    perform private.fail('hall_is_default');
  end if;
  if p_kind = 'reason' then
    perform 1 from public.entities where id = v_entity for update;
    if exists (select 1 from public.reasons where id = p_id and is_other) then perform private.fail('reason_other_stays'); end if;
  end if;
  if private.master_usage(p_kind, p_id) > 0 then perform private.fail('in_use'); end if;
  begin
    case p_kind
      when 'hall' then
        delete from public.user_halls where hall_id = p_id;
        delete from public.counter_halls where hall_id = p_id;
        delete from public.halls where id = p_id;
      when 'counter' then
        delete from public.user_counters where counter_id = p_id;
        delete from public.display_counters where counter_id = p_id;
        delete from public.pipeline_entry_counters where counter_id = p_id;
        delete from public.counter_halls where counter_id = p_id;
        with mine as (delete from public.queue_counters where counter_id = p_id returning queue_id)
        delete from public.queues q using mine
          where q.id = mine.queue_id and not exists (select 1 from public.queue_counters x where x.queue_id = q.id);
        delete from public.counters where id = p_id;
      when 'provider' then
        delete from public.provider_locations where provider_id = p_id;
        delete from public.providers where id = p_id;
      when 'tag' then
        delete from public.tags where id = p_id;
      when 'pipeline' then
        delete from public.pipeline_entry_counters where pipeline_id = p_id;
        delete from public.pipeline_stages s using public.pipeline_versions v where s.pipeline_version_id = v.id and v.pipeline_id = p_id;
        delete from public.pipeline_versions where pipeline_id = p_id;
        delete from public.pipelines where id = p_id;
      when 'reason' then
        delete from public.reasons where id = p_id;
      when 'role' then
        delete from public.role_permissions where role_id = p_id;
        delete from public.roles where id = p_id;
    end case;
  exception when foreign_key_violation then
    perform private.fail('in_use');
  end;
  if p_kind = 'reason' and exists (select 1 from unnest(array['cancel_booking', 'cancel_shift', 'over_limit']) t where not exists (select 1 from public.reasons r
      where r.entity_id = v_entity and r.type = t and r.deleted_at is null and r.location_ids is null)) then perform private.fail('reason_last'); end if;
  perform private.audit(v_entity, p_kind || 's.removed', p_kind, p_id::text, jsonb_build_object('was_active', v_active), v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_master', jsonb_build_object('ok', true));
end;
$function$;

-- ---------------------------------------------------------------- the actions that ask for one
drop function public.cancel_booking(uuid, uuid, text);
create or replace function public.cancel_booking(p_client_event_id uuid, p_booking_id uuid, p_reason text, p_reason_id uuid default null)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('bookings.cancel'); v_prior jsonb; b public.bookings; v_reason jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'cancel_booking');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.bookings where id = p_booking_id and entity_id = v_entity));
  select * into b from public.bookings where id = p_booking_id and entity_id = v_entity for update;
  if b.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(b.location_id);
  if b.status <> 'booked' then perform private.fail('booking_closed'); end if;
  v_reason := private.pick_reason(v_entity, 'cancel_booking', b.location_id, p_reason_id, p_reason);
  update public.bookings set status = 'closed', outcome = 'cancelled', cancel_reason = v_reason ->> 'text', cancel_reason_id = (v_reason ->> 'id')::uuid where id = b.id;
  perform private.write_event(v_entity, b.location_id, 'booking.cancelled', p_client_event_id, jsonb_build_object('shift_id', b.shift_id) || private.reason_data(v_reason), b.id, null, null, v_reason ->> 'text');
  perform private.audit(v_entity, 'bookings.cancelled', 'booking', b.id::text, private.reason_data(v_reason), b.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'cancel_booking', jsonb_build_object('ok', true));
end;
$function$;

drop function public.cancel_shift(uuid, uuid, text);
create or replace function public.cancel_shift(p_client_event_id uuid, p_shift_id uuid, p_reason text, p_reason_id uuid default null)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_entity uuid := private.require_permission('shifts.manage'); v_prior jsonb; v_loc uuid; b record; v_n int := 0; v_reason jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'cancel_shift');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select location_id from public.shifts where id = p_shift_id and entity_id = v_entity));
  select location_id into v_loc from public.shifts where id = p_shift_id and entity_id = v_entity and status = 'active' for update;
  if v_loc is null then perform private.fail('not_found'); end if;
  perform private.require_location(v_loc);
  v_reason := private.pick_reason(v_entity, 'cancel_shift', v_loc, p_reason_id, p_reason);
  update public.shifts set status = 'cancelled', cancel_reason = v_reason ->> 'text', cancel_reason_id = (v_reason ->> 'id')::uuid, edited = true where id = p_shift_id;
  for b in select id from public.bookings where shift_id = p_shift_id and status = 'booked' for update loop
    update public.bookings set status = 'closed', outcome = 'cancelled', cancel_reason = 'shift_cancelled' where id = b.id;
    perform private.write_event(v_entity, v_loc, 'booking.cancelled', private.sub_event_id(p_client_event_id, b.id::text),
      jsonb_build_object('shift_id', p_shift_id, 'by_shift', true), b.id, null, null, 'shift_cancelled');
    insert into public.shift_call_list (entity_id, location_id, shift_id, booking_id) values (v_entity, v_loc, p_shift_id, b.id);
    v_n := v_n + 1;
  end loop;
  perform private.audit(v_entity, 'shifts.cancelled', 'shift', p_shift_id::text, jsonb_build_object('bookings_cancelled', v_n) || private.reason_data(v_reason), v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'cancel_shift', jsonb_build_object('ok', true, 'bookings_cancelled', v_n));
end;
$function$;
revoke all on function public.cancel_booking(uuid, uuid, text, uuid), public.cancel_shift(uuid, uuid, text, uuid) from public;
grant execute on function public.cancel_booking(uuid, uuid, text, uuid), public.cancel_shift(uuid, uuid, text, uuid) to authenticated;

create or replace function private.insert_booking(p_entity uuid, p_client_event_id uuid, p_person uuid, p_shift uuid, p jsonb, p_source text, p_link uuid DEFAULT NULL::uuid, p_moved_from uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.shifts;
  v_bracket timestamptz;
  v_offset_min numeric;
  v_today date;
  v_buffer int;
  v_booked int;
  v_reason jsonb;
  v_counter uuid := nullif(p ->> 'source_counter_id', '')::uuid;
  v_no_mobile boolean := coalesce((p ->> 'no_mobile')::boolean, false);
  v_id uuid;
  v_ref text;
  v_cap_override boolean := false;
  v_chosen_here boolean := false;
begin
  select * into s from public.shifts where id = p_shift and entity_id = p_entity and status = 'active' for update;
  if s.id is null then perform private.fail('invalid_shift'); end if;
  if p_source = 'counter' or p_moved_from is not null then perform private.require_location(s.location_id); end if;
  v_today := private.business_date(s.location_id);
  begin v_bracket := nullif(p ->> 'bracket_start', '')::timestamptz; exception when others then perform private.fail('invalid_bracket'); end;
  -- Booked by shift (D-0380): the half hour is chosen here, the first one that a same-day booking can still reach.
  if v_bracket is null then
    if s.business_date < v_today then perform private.fail('date_in_past'); end if;
    v_buffer := private.same_day_buffer(p_entity, s.location_id);
    if private.shift_too_late(s) then perform private.fail('same_day_too_soon', v_buffer::text); end if;
    v_bracket := s.starts_at;
    if s.business_date = v_today then
      v_bracket := s.starts_at + interval '30 minutes' * greatest(0, floor(extract(epoch from now() + make_interval(mins => v_buffer) - s.starts_at) / 1800));
    end if;
    v_chosen_here := true;
  end if;
  if v_bracket < s.starts_at or v_bracket >= s.ends_at then perform private.fail('invalid_bracket'); end if;
  v_offset_min := extract(epoch from v_bracket - s.starts_at) / 60;
  if v_offset_min <> floor(v_offset_min) or v_offset_min::int % 30 <> 0 then perform private.fail('invalid_bracket'); end if;

  if s.business_date < v_today then perform private.fail('date_in_past'); end if;
  if s.business_date = v_today and not v_chosen_here then
    v_buffer := private.same_day_buffer(p_entity, s.location_id);
    if v_bracket < now() + make_interval(mins => v_buffer) then perform private.fail('same_day_too_soon', v_buffer::text); end if;
  end if;

  -- A desk that is gone, or stands elsewhere, stops no booking: it is written down without one.
  if not exists (select 1 from public.counters c where c.id = v_counter and c.location_id = s.location_id and c.deleted_at is null) then v_counter := null; end if;
  if v_counter is not null then
    if exists (select 1 from public.counters c where c.id = v_counter and c.type = 'touchpoint')
       and private.setting_value(p_entity, 'touchpoint.can_book', s.location_id, 'counter', v_counter) = 'false'::jsonb then
      perform private.fail('counter_cannot_book');
    end if;
    -- A moved booking keeps the desk that made it.
    if p_source = 'counter' and p_moved_from is null and not private.at_counter(v_counter) then v_counter := null; end if;
  end if;

  -- Caps (03 §2): the pre-book cap decides; online bookings also meet the online cap. When staff move one, it is theirs to decide.
  v_booked := private.shift_booked_count(s.id);
  if s.prebook_cap is not null and v_booked >= s.prebook_cap then
    if s.prebook_block = 'hard' then perform private.fail('cap_reached'); end if;
    if p_source = 'link' and p_moved_from is null then perform private.fail('cap_reached'); end if;
    v_reason := private.pick_reason(p_entity, 'over_limit', s.location_id, nullif(p ->> 'override_reason_id', '')::uuid, p ->> 'override_reason', 'cap_reason_required');
    if not private.has_permission('caps.override') then perform private.fail('forbidden', 'caps.override'); end if;
    v_cap_override := true;
  end if;
  if p_source = 'link' and p_moved_from is null and s.online_cap is not null and private.shift_booked_count(s.id, 'link') >= s.online_cap then
    perform private.fail('cap_reached');
  end if;

  v_ref := private.next_booking_reference(p_entity, s.business_date);
  insert into public.bookings (entity_id, location_id, person_id, shift_id, provider_id, business_date, bracket_start, reference, ref_year,
    source_kind, source_counter_id, source_user_id, booking_link_id, no_mobile, moved_from_booking_id)
  values (p_entity, s.location_id, p_person, s.id, s.provider_id, s.business_date, v_bracket, v_ref, extract(year from s.business_date)::int,
    p_source, v_counter, case when p_source = 'counter' then (select auth.uid()) end, p_link, v_no_mobile, p_moved_from)
  returning id into v_id;

  perform private.write_event(p_entity, s.location_id, 'booking.created', p_client_event_id,
    jsonb_build_object('shift_id', s.id, 'provider_id', s.provider_id, 'bracket_start', v_bracket, 'business_date', s.business_date,
      'source_kind', p_source, 'booking_link_id', p_link, 'no_mobile', v_no_mobile, 'moved_from', p_moved_from),
    v_id, null, v_counter);
  if v_cap_override then
    perform private.write_event(p_entity, s.location_id, 'cap.override', private.sub_event_id(p_client_event_id, 'cap'),
      jsonb_build_object('shift_id', s.id, 'cap', 'prebook', 'cap_value', s.prebook_cap, 'booked', v_booked) || private.reason_data(v_reason), v_id, null, v_counter, v_reason ->> 'text');
  end if;
  if v_no_mobile then
    perform private.write_event(p_entity, s.location_id, 'no_mobile.used', private.sub_event_id(p_client_event_id, 'no_mobile'), '{}', v_id, null, v_counter);
  end if;
  return v_id;
end;
$function$;

create or replace function public.walk_in(p_client_event_id uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_entity uuid := private.require_permission('visits.walk_in');
  v_prior jsonb; s public.shifts; v_person uuid; v_visit uuid; v_n int; v_override boolean := false;
  v_reason jsonb;
  v_counter uuid := nullif(p ->> 'source_counter_id', '')::uuid;
  v_no_mobile boolean := coalesce((p ->> 'no_mobile')::boolean, false);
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
    v_reason := private.pick_reason(v_entity, 'over_limit', s.location_id, nullif(p ->> 'override_reason_id', '')::uuid, p ->> 'override_reason', 'cap_reason_required');
    if not private.has_permission('caps.override') then perform private.fail('forbidden', 'caps.override'); end if;
    v_override := true;
  end if;

  v_person := private.resolve_person(v_entity, p);
  v_visit := private.open_visit(v_entity, p_client_event_id, 'walk_in', 'main', v_person, null, s,
    least(greatest(coalesce((p ->> 'headcount')::int, 1), 1), 50), v_counter, v_override, v_no_mobile);
  if v_override then
    perform private.write_event(v_entity, s.location_id, 'cap.override', private.sub_event_id(p_client_event_id, 'cap'),
      jsonb_build_object('shift_id', s.id, 'cap', 'walkin', 'cap_value', s.walkin_cap, 'issued', v_n) || private.reason_data(v_reason), null, v_visit, v_counter, v_reason ->> 'text');
  end if;
  if v_no_mobile then
    perform private.write_event(v_entity, s.location_id, 'no_mobile.used', private.sub_event_id(p_client_event_id, 'no_mobile'), '{}', null, v_visit, v_counter);
  end if;
  perform private.note_consent(v_entity, v_person, s.location_id, p);
  perform private.log_prompt(v_entity, s.location_id, p_client_event_id, p -> 'prompt', v_visit);
  perform private.audit(v_entity, 'visits.walk_in', 'visit', v_visit::text, jsonb_build_object('no_mobile', v_no_mobile, 'cap_override', v_override), s.location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'walk_in', private.token_view(v_visit));
end;
$function$;

-- ---------------------------------------------------------------- the rights
insert into public.permission_catalogue (key, module, description) values
  ('reasons.view', 'reasons', 'See the reasons'), ('reasons.manage', 'reasons', 'Edit the reasons'), ('reasons.delete', 'reasons', 'Mark reasons inactive')
on conflict (key) do nothing;
-- Whoever looks after the tags looks after the reasons.
insert into public.role_permissions (entity_id, role_id, permission_key)
select rp.entity_id, rp.role_id, 'reasons' || substr(rp.permission_key, 5) from public.role_permissions rp where rp.permission_key in ('tags.view', 'tags.manage', 'tags.delete')
on conflict (role_id, permission_key) do nothing;

create or replace function private.permission_module(p_key text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case
    when p_key in ('bookings.view', 'bookings.create', 'bookings.edit', 'bookings.cancel', 'bookings.no_mobile') then 'bookings'
    when p_key in ('visits.view', 'visits.create', 'visits.walk_in', 'visits.checkout', 'visits.reprint') then 'arrival'
    when p_key in ('calls.create', 'calls.manage', 'calls.out_of_order', 'transfers.create', 'returning.create', 'direct_tokens.create') then 'calling'
    when p_key in ('touches.create', 'orders.create', 'orders.advance', 'orders.otc_token') then 'stops'
    when p_key in ('contacts.view', 'contacts.phone_full', 'contacts.manage') then 'register'
    when p_key in ('locations.view', 'locations.manage', 'locations.delete', 'settings.location_regional.manage', 'halls.view', 'halls.manage', 'halls.delete', 'counters.view', 'counters.manage', 'counters.delete', 'queues.manage', 'providers.view', 'providers.manage', 'providers.delete', 'shifts.view', 'shifts.manage', 'pipelines.view', 'pipelines.manage', 'pipelines.delete', 'displays.view', 'displays.manage', 'displays.delete', 'booking_links.view', 'booking_links.manage', 'booking_links.delete', 'holidays.view', 'holidays.manage', 'holidays.delete', 'reasons.view', 'reasons.manage', 'reasons.delete', 'shift_patterns.view', 'shift_patterns.manage', 'shift_patterns.delete', 'messaging.view', 'messaging.manage', 'templates.view', 'templates.manage') then 'setup'
    when p_key in ('users.view', 'users.manage', 'users.delete', 'users.landing_page', 'users.reset_2fa', 'users.no_admin_set_password', 'users.no_skip_forced_change', 'roles.view', 'roles.manage', 'roles.delete') then 'access'
    when p_key in ('organisation.view', 'organisation.manage', 'subscription.view', 'terminology.view', 'terminology.manage', 'general_rules.view', 'general_rules.manage', 'retention.view', 'retention.manage', 'queue_rules.view', 'queue_rules.manage', 'prompt_rules.view', 'prompt_rules.manage', 'checkout_rules.view', 'checkout_rules.manage', 'booking_rules.view', 'booking_rules.manage', 'ai_assistant.view', 'ai_assistant.manage') then 'settings'
    when p_key in ('live.view', 'reports.view', 'reports.own_stats', 'reports.compare_locations') then 'monitoring'
    when p_key like 'reports.%' then 'monitoring'
    when p_key in ('audit.view', 'audit.export', 'privacy.manage') then 'oversight'
  end
$function$;

-- A role may start on the new page.
create or replace function private.landing_page_allowed(p_entity uuid, p_user uuid, p_role uuid, p_locations uuid[], p_path text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_perms text[] := private.role_permission_keys(p_role);
  v_super boolean := exists (select 1 from public.roles r where r.id = p_role and r.tier = 1);
  v_locs uuid[] := private.locations_for(p_entity, p_role, p_locations);
  v_need text[];
  v_id uuid;
  m text[];
begin
  if p_path is null then return true; end if;
  if p_path in ('/counter', '/notifications', '/profile') then return true; end if;
  if p_path = '/all' then return cardinality(v_locs) >= 2; end if;
  v_need := case p_path
    when '/today' then array['reports.view']
    when '/live' then array['live.view']
    when '/bookings' then array['bookings.view']
    when '/register' then array['contacts.view']
    when '/shifts' then array['shifts.view', 'shifts.manage']
    when '/displays/preview' then array['displays.view'] end;
  if v_need is null then
    m := regexp_match(p_path, '^/reports/([a-z_]+)$');
    if m is not null then
      if not (m[1] = any (array['onward', 'discipline', 'mix', 'lead_time', 'arrival', 'service', 'wait', 'turnaround',
          'pipeline', 'lost', 'source', 'heatmap', 'transfers', 'uptime', 'forecast', 'walked_out'])) then return false; end if;
      v_need := array['reports.' || m[1] || '.view', 'reports.all'];
    end if;
  end if;
  if v_need is null then
    m := regexp_match(p_path, '^/settings/([a-z-]+)$');
    if m is not null then
      v_need := case m[1]
        when 'organisation' then array['organisation.view']
        when 'subscription' then array['subscription.view']
        when 'locations' then array['locations.view']
        when 'users' then array['users.view']
        when 'roles' then array['roles.view']
        when 'words' then array['terminology.view']
        when 'templates' then array['templates.view']
        when 'booking-links' then array['booking_links.view']
        when 'holidays' then array['holidays.view']
        when 'reasons' then array['reasons.view']
        when 'tags' then array['tags.view']
        when 'halls' then array['halls.view']
        when 'counters' then array['counters.view']
        when 'providers' then array['providers.view']
        when 'pipelines' then array['pipelines.view']
        when 'displays' then array['displays.view']
        when 'shift-patterns' then array['shift_patterns.view']
        when 'general-rules' then array['general_rules.view']
        when 'ai-assistant' then array['super_admin.only']
        when 'data-retention' then array['retention.view']
        when 'queue-rules' then array['queue_rules.view']
        when 'prompts-and-warnings' then array['prompt_rules.view']
        when 'checkout-rules' then array['checkout_rules.view']
        when 'booking-rules' then array['booking_rules.view']
        when 'messaging' then array['messaging.view']
        when 'audit' then array['audit.view', 'privacy.manage']
        when 'staff' then array['users.view']
        when 'location' then array['locations.view']
        when 'rules' then array['queue_rules.view']
        when 'privacy' then array['audit.view', 'privacy.manage'] end;
      if v_need is null then return false; end if;
    end if;
  end if;
  if v_need is not null then return v_super or v_need && v_perms; end if;

  m := regexp_match(p_path, '^/w/hall/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$');
  if m is not null then
    v_id := m[1]::uuid;
    return exists (select 1 from public.halls h where h.id = v_id and h.entity_id = p_entity and h.deleted_at is null and h.location_id = any (v_locs))
      and (v_super or 'calls.manage' = any (v_perms));
  end if;
  m := regexp_match(p_path, '^/w/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$');
  if m is not null then
    v_id := m[1]::uuid;
    if not exists (select 1 from public.counters c where c.id = v_id and c.entity_id = p_entity and c.deleted_at is null and c.location_id = any (v_locs)) then
      return false;
    end if;
    return v_super or 'counters.manage' = any (v_perms)
      or not private.counter_taken(v_id)
      or exists (select 1 from public.user_counters uc where uc.counter_id = v_id and uc.user_id = p_user);
  end if;
  return false;
end;
$function$;

revoke all on function private.seed_reasons(uuid), private.seed_lists(), private.pick_reason(uuid, text, uuid, uuid, text, text), private.reason_data(jsonb), private.require_reason_left(uuid, text) from public;
revoke all on function public.save_reason(uuid, uuid, jsonb), public.delete_reason(uuid, uuid) from public;
grant execute on function public.save_reason(uuid, uuid, jsonb), public.delete_reason(uuid, uuid) to authenticated;
