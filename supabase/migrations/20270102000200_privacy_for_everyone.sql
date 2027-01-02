-- Cleaning and removal reach every visitor (07 §5, D-0340, D-0342, D-0343): with or without a mobile, in an
-- active or a suspended organisation. One function forgets a visitor; the storage period, a request and the
-- runbook all use it. A merge moves the visits too, and only a button marks an access request as done.

alter table public.data_requests
  add column person_id uuid references public.persons (id),
  add column given_reference text,
  add column given_token text,
  add column given_date date,
  add column given_location_id uuid references public.locations (id),
  alter column phone_last4 drop not null,
  add constraint data_requests_found_by_check check (phone_last4 is not null or given_reference is not null or given_token is not null);
create index data_requests_person_idx on public.data_requests (entity_id, person_id);
create index data_requests_person_id_fk_idx on public.data_requests (person_id);
create index data_requests_given_location_id_fk_idx on public.data_requests (given_location_id);

-- One visitor is found among all copies and messages without reading the rest of the organisation.
create index action_receipts_visit_idx on private.action_receipts (entity_id, (result ->> 'visit_id'));
create index action_receipts_person_idx on private.action_receipts (entity_id, (result ->> 'person_id'));
create index action_receipts_link_reference_idx on private.action_receipts (entity_id, (result ->> 'reference')) where action = 'link_confirm';
create index outbox_link_code_phone_idx on public.outbox (entity_id, (payload ->> 'phone')) where kind = 'link_code';

-- A message typed to the waiting area is never changed. It goes after 90 days, or with the visitor it names.
create or replace function private.keep_message()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and (old.created_at < now() - interval '90 days' or coalesce(current_setting('qd.forgets', true), '') = '1') then return old; end if;
  raise exception '% is append-only: % is not allowed', tg_table_name, tg_op using errcode = '42501';
end;
$$;
drop trigger provider_messages_append_only on public.provider_messages;
create trigger provider_messages_append_only before update or delete on public.provider_messages for each row execute function private.keep_message();

create or replace function private.words_of(p text)
returns text[] language sql immutable set search_path = '' as $$
  select coalesce(array_agg(w), '{}') from regexp_split_to_table(lower(coalesce(p, '')), '[[:space:][:punct:]]+') w where char_length(w) >= 3
$$;
revoke all on function private.keep_message(), private.words_of(text) from public, anon, authenticated;

-- Forgets these people and, when they share one, their mobile. Counts stay: visits and events point to an empty person.
create or replace function private.forget(p_entity uuid, p_persons uuid[], p_contact uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_phone text; v_visits uuid[]; v_bookings uuid[]; v_ids uuid[]; v_names text[]; v_cancelled int;
begin
  -- A request waits until the visitor has left. The storage period and the runbook also pass over a visit that
  -- nobody closed: whoever came two days ago or earlier is not in the building.
  if exists (select 1 from public.visits v where v.person_id = any (p_persons) and v.status = 'open'
             and (p_reason = 'request' or v.business_date >= private.business_date(v.location_id) - 1)) then
    perform private.fail('open_visit');
  end if;
  select phone_e164 into v_phone from public.contacts where id = p_contact;
  v_visits := array(select id from public.visits where person_id = any (p_persons));
  v_bookings := array(select id from public.bookings where person_id = any (p_persons));
  -- Audited by id before it runs.
  perform private.audit(p_entity, 'privacy.identity_removed', case when p_contact is null then 'person' else 'contact' end,
    coalesce(p_contact, p_persons[1])::text, jsonb_build_object('reason', p_reason, 'persons', cardinality(p_persons)),
    null, case when p_reason <> 'request' then 'system' end);

  with c as (
    update public.bookings b set status = 'closed', outcome = 'cancelled', cancel_reason = null
    where b.id = any (v_bookings) and b.status = 'booked' and b.business_date >= private.business_date(b.location_id)
    returning b.id
  ) select count(*) into v_cancelled from c;
  update public.bookings set cancel_reason = null where id = any (v_bookings) and cancel_reason is not null;

  v_ids := array(
    select id from public.outbox where contact_id = p_contact
    union select id from public.outbox where visit_id = any (v_visits)
    union select id from public.outbox where booking_id = any (v_bookings)
    union select id from public.outbox where kind = 'link_code' and entity_id = p_entity and payload ->> 'phone' = v_phone);
  delete from public.outbox where id = any (v_ids) and status in ('pending', 'sending', 'failed');
  update public.outbox set payload = '{}'::jsonb where id = any (v_ids) and payload <> '{}'::jsonb;
  if v_phone is not null then
    delete from private.link_codes where phone = v_phone and entity_id = p_entity;
    delete from private.rate_limits where bucket = 'link_code:' || p_entity || ':' || v_phone;
  end if;
  -- The copies of answers keep their ids, so that a repeated press still does nothing twice.
  v_ids := array(
    select client_event_id from private.action_receipts where entity_id = p_entity and result ->> 'visit_id' = any (v_visits::text[])
    union select client_event_id from private.action_receipts where entity_id = p_entity and result ->> 'person_id' = any (p_persons::text[])
    union select r.client_event_id from public.bookings b join private.action_receipts r on r.entity_id = p_entity and r.action = 'link_confirm'
      and r.result ->> 'reference' = b.reference and r.result ->> 'business_date' = b.business_date::text where b.id = any (v_bookings));
  update private.action_receipts r set result = r.result - 'person_name' - 'wa_phone' - 'name'
  where r.entity_id = p_entity and r.client_event_id = any (v_ids) and r.result ?| array['person_name', 'wa_phone', 'name'];
  -- What staff typed to the waiting area on the days of a visit, when a word of it is a word of the name.
  v_names := array(select distinct w from public.persons x, unnest(private.words_of(x.name)) w where x.id = any (p_persons));
  if cardinality(v_names) > 0 then
    perform set_config('qd.forgets', '1', true);
    delete from public.provider_messages m using public.visits v
    where v.id = any (v_visits) and m.entity_id = p_entity and m.location_id = v.location_id
      and m.created_at between v.checked_in_at - interval '1 day' and coalesce(v.checked_out_at, v.checked_in_at) + interval '1 day'
      and private.words_of(m.body) && v_names;
    perform set_config('qd.forgets', '', true);
  end if;

  update public.persons set name = null, identity_removed_at = now() where id = any (p_persons);
  update public.contacts set phone_e164 = null, identity_removed_at = now() where id = p_contact;
  perform private.write_event(p_entity, null, 'contact.identity_removed', gen_random_uuid(), jsonb_strip_nulls(
    jsonb_build_object('contact_id', p_contact, 'person_id', case when p_contact is null then p_persons[1] end, 'reason', p_reason, 'bookings_cancelled', v_cancelled)));
end;
$$;

create or replace function private.remove_identity(p_entity uuid, p_contact uuid, p_reason text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.contacts where id = p_contact and entity_id = p_entity for update;
  if not found then return false; end if;
  perform private.forget(p_entity, array(select id from public.persons where contact_id = p_contact and entity_id = p_entity order by id), p_contact, p_reason);
  return true;
end;
$$;

-- A visitor without a mobile.
create or replace function private.remove_person(p_entity uuid, p_person uuid, p_reason text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.persons where id = p_person and entity_id = p_entity and contact_id is null for update;
  if not found then return false; end if;
  perform private.forget(p_entity, array[p_person], null, p_reason);
  return true;
end;
$$;

-- Who a booking reference, or a token and its day, belongs to. References start again every year: when one fits two
-- visitors, the day is asked for. Nothing when that visitor was removed already.
create or replace function private.find_visitor(p_entity uuid, p jsonb, out person_id uuid, out contact_id uuid, out location_id uuid, out business_date date)
language plpgsql stable security definer set search_path = '' as $$
declare
  m text[] := regexp_match(upper(btrim(coalesce(p ->> 'token', ''))), '^(?:([A-Z])-?)?([0-9]{1,5})$');
  v_reference text := nullif(upper(btrim(coalesce(p ->> 'reference', ''))), '');
  v_date date;
begin
  begin v_date := nullif(p ->> 'date', '')::date; exception when others then perform private.fail('invalid_date'); end;
  if v_reference is not null then
    if (select count(distinct b.person_id) from public.bookings b where b.entity_id = p_entity and b.reference = v_reference
        and (v_date is null or b.business_date = v_date)) > 1 then perform private.fail('date_needed'); end if;
    select b.person_id, b.location_id, b.business_date into person_id, location_id, business_date from public.bookings b
    where b.entity_id = p_entity and b.reference = v_reference and (v_date is null or b.business_date = v_date)
    order by b.business_date desc limit 1;
  elsif m is not null and v_date is not null and nullif(p ->> 'location_id', '') is not null then
    select v.person_id, v.location_id, v.business_date into person_id, location_id, business_date from public.visits v
    where v.entity_id = p_entity and v.location_id = (p ->> 'location_id')::uuid and v.business_date = v_date
      and v.token_series = case when m[1] in ('D', 'P') then m[1] else 'main' end and v.token_number = m[2]::int;
  else
    perform private.fail('invalid_value');
  end if;
  select x.id, x.contact_id into person_id, contact_id from public.persons x
  where x.id = find_visitor.person_id and x.entity_id = p_entity and x.identity_removed_at is null;
end;
$$;

create or replace function private.request_here(r public.data_requests)
returns boolean language sql stable security definer set search_path = '' as $$
  select r.created_by is not distinct from (select auth.uid()) or private.has_all_locations()
    or (r.contact_id is not null and private.known_here(r.contact_id))
    or (r.person_id is not null and private.known_here(null, r.person_id))
$$;

-- A request of a visitor who gives a booking reference or a token instead of a mobile (D-0340).
create or replace function public.data_request_open_for(p_client_event_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_entity uuid := private.require_entity(); v_prior jsonb; v_id uuid; f record;
  v_kind text := p ->> 'kind';
  v_reference text := nullif(upper(btrim(coalesce(p ->> 'reference', ''))), '');
  v_location uuid := nullif(p ->> 'location_id', '')::uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'data_request_open_for');
  if v_prior is not null then return v_prior; end if;
  if not private.has_permission('privacy.manage') then perform private.fail('forbidden', 'privacy.manage'); end if;
  if v_kind is null or v_kind not in ('access', 'correction', 'removal') then perform private.fail('invalid_value'); end if;
  if char_length(v_reference) > 40 then perform private.fail('invalid_value'); end if;
  if v_reference is null and v_location is not null then perform private.require_location(v_location); end if;
  select * into f from private.find_visitor(v_entity, p);
  if f.location_id is not null then perform private.require_location(f.location_id); end if;
  insert into public.data_requests (entity_id, contact_id, person_id, phone_last4, given_reference, given_token, given_date, given_location_id,
      kind, due_on, created_by, status, result, done_at)
    values (v_entity, f.contact_id, case when f.contact_id is null then f.person_id end,
      (select right(phone_e164, 4) from public.contacts where id = f.contact_id),
      v_reference, case when v_reference is null then upper(btrim(p ->> 'token')) end, coalesce(f.business_date, nullif(p ->> 'date', '')::date),
      coalesce(f.location_id, case when v_reference is null then v_location end),
      v_kind, current_date + 30, (select auth.uid()),
      case when f.person_id is null then 'done' else 'open' end, case when f.person_id is null then 'no_record' end,
      case when f.person_id is null then now() end)
    returning id into v_id;
  perform private.audit(v_entity, 'privacy.request_opened', 'data_request', v_id::text,
    jsonb_build_object('kind', v_kind, 'found', f.person_id is not null));
  return private.receipt_put(v_entity, p_client_event_id, 'data_request_open_for', jsonb_build_object('id', v_id, 'found', f.person_id is not null));
end;
$$;

create or replace function public.data_request_access(p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_entity(); r public.data_requests; v_persons uuid[]; v_out jsonb;
begin
  if not private.has_permission('privacy.manage') then perform private.fail('forbidden', 'privacy.manage'); end if;
  select * into r from public.data_requests where id = p_request_id and entity_id = v_entity;
  if not found or not private.request_here(r) or coalesce(r.contact_id, r.person_id) is null then perform private.fail('not_found'); end if;
  v_persons := case when r.contact_id is null then array[r.person_id] else array(select id from public.persons where contact_id = r.contact_id) end;
  select jsonb_build_object(
    'organisation', (select name from public.entities where id = v_entity),
    'generated_at', now(),
    'mobile', private.phone_for_viewer(c.phone_e164),
    'identity_removed_at', case when r.contact_id is null then (select identity_removed_at from public.persons where id = r.person_id) else c.identity_removed_at end,
    'names', coalesce((select jsonb_agg(jsonb_build_object('name', p.name, 'added', p.created_at) order by p.created_at)
        from public.persons p where p.id = any (v_persons)), '[]'::jsonb),
    'bookings', coalesce((select jsonb_agg(jsonb_build_object('reference', b.reference, 'date', b.business_date, 'time', b.bracket_start,
        'location', l.name, 'provider', pv.name, 'status', b.status, 'outcome', b.outcome, 'made', b.created_at) order by b.created_at)
        from public.bookings b join public.locations l on l.id = b.location_id join public.providers pv on pv.id = b.provider_id
        where b.person_id = any (v_persons)), '[]'::jsonb),
    'visits', coalesce((select jsonb_agg(jsonb_build_object('date', v.business_date, 'location', l.name,
        'token', case when v.token_series = 'main' then v.token_number::text else v.token_series || '-' || v.token_number end,
        'checked_in', v.checked_in_at, 'checked_out', v.checked_out_at) order by v.checked_in_at)
        from public.visits v join public.locations l on l.id = v.location_id where v.person_id = any (v_persons)), '[]'::jsonb),
    'consents', coalesce((select jsonb_agg(jsonb_build_object('given', k.given, 'confirmed', private.consent_confirmed(k), 'confirmed_at', k.confirmed_at,
        'channel', k.channel, 'source', k.source, 'at', k.created_at)
        order by k.created_at) from public.consents k where k.contact_id = r.contact_id), '[]'::jsonb),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('kind', o.kind, 'channel', o.channel, 'status', o.status, 'sent_at', o.sent_at)
        order by o.created_at) from public.outbox o where o.contact_id = r.contact_id), '[]'::jsonb))
  into v_out
  from (select 1) x left join public.contacts c on c.id = r.contact_id;
  -- Audited as an export, by id only. The request stays open: whoever hands the file over says so (D-0343).
  perform private.audit(v_entity, 'privacy.access_exported', 'data_request', r.id::text,
    jsonb_strip_nulls(jsonb_build_object('contact_id', r.contact_id, 'person_id', r.person_id)));
  return v_out;
end;
$$;

create or replace function public.data_request_close(p_client_event_id uuid, p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_entity(); v_prior jsonb; r public.data_requests;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'data_request_close');
  if v_prior is not null then return v_prior; end if;
  if not private.has_permission('privacy.manage') then perform private.fail('forbidden', 'privacy.manage'); end if;
  select * into r from public.data_requests where id = p_request_id and entity_id = v_entity for update;
  if not found or not private.request_here(r) then perform private.fail('not_found'); end if;
  if r.status <> 'open' or r.kind not in ('correction', 'access') then perform private.fail('invalid_value'); end if;
  update public.data_requests set status = 'done', result = case r.kind when 'access' then 'file_given' else 'corrected' end,
    done_by = (select auth.uid()), done_at = now() where id = r.id;
  perform private.audit(v_entity, 'privacy.request_closed', 'data_request', r.id::text, jsonb_build_object('kind', r.kind));
  return private.receipt_put(v_entity, p_client_event_id, 'data_request_close', jsonb_build_object('ok', true));
end;
$$;

-- The name of a visitor without a mobile, who has no card in the register: put right and done in one step.
create or replace function public.data_request_correct(p_client_event_id uuid, p_request_id uuid, p_name text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_entity(); v_prior jsonb; r public.data_requests; v_name text := btrim(coalesce(p_name, ''));
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'data_request_correct');
  if v_prior is not null then return v_prior; end if;
  if not private.has_permission('privacy.manage') then perform private.fail('forbidden', 'privacy.manage'); end if;
  if char_length(v_name) not between 1 and 80 then perform private.fail('invalid_name'); end if;
  select * into r from public.data_requests where id = p_request_id and entity_id = v_entity for update;
  if not found or not private.request_here(r) then perform private.fail('not_found'); end if;
  if r.status <> 'open' or r.kind <> 'correction' or r.person_id is null then perform private.fail('invalid_value'); end if;
  update public.persons set name = v_name where id = r.person_id and entity_id = v_entity and identity_removed_at is null;
  if not found then perform private.fail('not_found'); end if;
  update public.data_requests set status = 'done', result = 'corrected', done_by = (select auth.uid()), done_at = now() where id = r.id;
  perform private.write_event(v_entity, null, 'person.renamed', p_client_event_id, jsonb_build_object('person_id', r.person_id));
  perform private.audit(v_entity, 'contacts.person_renamed', 'person', r.person_id::text, '{}');
  perform private.audit(v_entity, 'privacy.request_closed', 'data_request', r.id::text, jsonb_build_object('kind', r.kind));
  return private.receipt_put(v_entity, p_client_event_id, 'data_request_correct', jsonb_build_object('ok', true));
end;
$$;

create or replace function public.data_request_remove(p_client_event_id uuid, p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_entity(); v_prior jsonb; r public.data_requests;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'data_request_remove');
  if v_prior is not null then return v_prior; end if;
  if not private.has_permission('privacy.manage') then perform private.fail('forbidden', 'privacy.manage'); end if;
  select * into r from public.data_requests where id = p_request_id and entity_id = v_entity;
  perform private.lock_visitor(r.contact_id, r.person_id);
  select * into r from public.data_requests where id = p_request_id and entity_id = v_entity for update;
  if not found or not private.request_here(r) then perform private.fail('not_found'); end if;
  if r.kind <> 'removal' or r.status <> 'open' or coalesce(r.contact_id, r.person_id) is null then perform private.fail('invalid_value'); end if;
  if r.contact_id is not null then perform private.remove_identity(v_entity, r.contact_id, 'request');
  else perform private.remove_person(v_entity, r.person_id, 'request'); end if;
  update public.data_requests set status = 'done', result = 'removed', done_by = (select auth.uid()), done_at = now() where id = r.id;
  return private.receipt_put(v_entity, p_client_event_id, 'data_request_remove', jsonb_build_object('ok', true));
end;
$$;

-- The branches a visitor is known at, locked before their rows (D-0304).
create or replace function private.lock_visitor(p_contact uuid, p_person uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_persons uuid[] := array(select id from public.persons where id = p_person or contact_id = p_contact);
begin
  perform private.lock_branch(variadic array(
    select location_id from public.bookings where person_id = any (v_persons)
    union select location_id from public.visits where person_id = any (v_persons)));
end;
$$;

create or replace function public.data_requests_list(p_page integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_entity uuid := private.require_entity();
begin
  if not private.has_permission('privacy.manage') then perform private.fail('forbidden', 'privacy.manage'); end if;
  return jsonb_build_object(
    'rows', coalesce((select jsonb_agg(x.j order by x.created_at desc) from (
        select r.created_at, jsonb_build_object('id', r.id, 'mobile', '••••••' || r.phone_last4, 'kind', r.kind, 'status', r.status,
          'reference', r.given_reference, 'token', r.given_token, 'date', r.given_date,
          'location_name', (select l.name from public.locations l where l.id = r.given_location_id), 'person_id', r.person_id,
          'result', r.result, 'due_on', r.due_on, 'created_at', r.created_at, 'done_at', r.done_at,
          'overdue', r.status = 'open' and r.due_on < current_date,
          'removed', exists (select 1 from public.contacts c where c.id = r.contact_id and c.identity_removed_at is not null)
            or exists (select 1 from public.persons p where p.id = r.person_id and p.identity_removed_at is not null)) j
        from public.data_requests r where r.entity_id = v_entity and private.request_here(r)
        order by r.created_at desc limit 51 offset greatest(0, p_page) * 50) x), '[]'::jsonb),
    'open', (select count(*) from public.data_requests r where r.entity_id = v_entity and r.status = 'open' and private.request_here(r)));
end;
$$;

-- The storage period, for every organisation whatever its status, and for every visitor. 200 visitors at a time, so
-- that nobody at a desk waits for it; the job that finishes unfinished work goes on five minutes later (D-0340).
create or replace function private.job_retention()
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '10s' as $$
declare e record; c record; v_from timestamptz; v_removed int := 0; v_purged int := 0;
begin
  <<organisations>>
  for e in select id from public.entities where not private.job_item_resting('retention', id::text, interval '12 hours') loop
    exit when private.job_must_end();
    begin
      v_from := now() - make_interval(years => coalesce((private.setting_value(e.id, 'privacy.retention_years') #>> '{}')::int, 3));
      for c in
        select k.id, true as has_mobile from public.contacts k
        where k.entity_id = e.id and k.identity_removed_at is null and k.created_at < v_from
          and not exists (select 1 from public.persons p join public.bookings b on b.person_id = p.id
                          where p.contact_id = k.id and (b.created_at >= v_from or b.business_date >= v_from::date))
          and not exists (select 1 from public.persons p join public.visits v on v.person_id = p.id where p.contact_id = k.id and v.checked_in_at >= v_from)
          and not exists (select 1 from public.consents s where s.contact_id = k.id and s.created_at >= v_from)
          and not private.job_item_resting('retention', k.id::text, interval '12 hours')
        union all
        select p.id, false from public.persons p
        where p.entity_id = e.id and p.contact_id is null and p.name is not null and p.identity_removed_at is null and p.created_at < v_from
          and not exists (select 1 from public.bookings b where b.person_id = p.id and (b.created_at >= v_from or b.business_date >= v_from::date))
          and not exists (select 1 from public.visits v where v.person_id = p.id and v.checked_in_at >= v_from)
          and not private.job_item_resting('retention', p.id::text, interval '12 hours')
        limit 5000
      loop
        exit organisations when private.job_must_end();
        if v_removed >= 200 then
          insert into private.jobs_unfinished (job) values ('retention') on conflict (job) do nothing;
          exit organisations;
        end if;
        begin
          if (c.has_mobile and private.remove_identity(e.id, c.id, 'retention')) or (not c.has_mobile and private.remove_person(e.id, c.id, 'retention')) then
            v_removed := v_removed + 1;
          end if;
          perform private.job_item_done('retention', c.id::text);
        exception when query_canceled or others then
          -- An open visit that started meanwhile is not a fault: next night.
          if sqlerrm <> 'QD:open_visit' then
            perform private.job_item_failed('retention', c.id::text, e.id, sqlstate, sqlerrm, interval '50 hours');
          end if;
        end;
      end loop;
      perform private.job_item_done('retention', e.id::text);
    exception when query_canceled or others then
      perform private.job_item_failed('retention', e.id::text, e.id, sqlstate, sqlerrm, interval '50 hours');
    end;
  end loop;
  if private.job_must_end() or private.job_item_resting('retention', 'old_messages', interval '12 hours') then
    return jsonb_build_object('removed', v_removed, 'outbox_purged', 0);
  end if;
  begin
    delete from public.outbox where created_at < now() - interval '90 days';
    get diagnostics v_purged = row_count;
    -- What staff typed to the waiting area can name a visitor.
    delete from public.provider_messages where created_at < now() - interval '90 days';
    perform private.job_item_done('retention', 'old_messages');
  exception when query_canceled or others then
    perform private.job_item_failed('retention', 'old_messages', null, sqlstate, sqlerrm, interval '50 hours');
  end;
  return jsonb_build_object('removed', v_removed, 'outbox_purged', v_purged);
end;
$$;

-- By hand, for an organisation whose people cannot sign in (docs/runbook.md, "Emergency script").
create or replace function private.emergency_remove_identity(p_org_number text, p_find jsonb, p_reason text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_entity uuid; f record; v_contact uuid;
begin
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then perform private.fail('reason_required'); end if;
  select id into v_entity from public.entities where org_number::text = p_org_number;
  if v_entity is null then perform private.fail('not_found'); end if;
  -- In the product's own trail, with the reason; the organisation's trail says that it happened.
  perform private.audit(null, 'privacy.emergency_removed', 'entity', v_entity::text, jsonb_build_object('reason', p_reason), null, 'system');
  if p_find ? 'phone' then
    select id into v_contact from public.contacts where entity_id = v_entity and phone_e164 = private.clean_phone(p_find ->> 'phone');
  else
    select * into f from private.find_visitor(v_entity, p_find);
    v_contact := f.contact_id;
    if v_contact is null and f.person_id is not null then
      perform private.lock_visitor(null, f.person_id);
      perform private.remove_person(v_entity, f.person_id, 'emergency');
      return 'removed';
    end if;
  end if;
  if v_contact is null then perform private.fail('not_found'); end if;
  perform private.lock_visitor(v_contact, null);
  perform private.remove_identity(v_entity, v_contact, 'emergency');
  return 'removed';
end;
$$;

-- V6: the visits move with the bookings, so that no visit loses its name.
create or replace function public.merge_persons(p_client_event_id uuid, p_keep_id uuid, p_drop_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_entity uuid := private.require_permission('contacts.manage'); v_prior jsonb; v_keep public.persons; v_drop public.persons; v_n int; v_visits int;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'merge_persons');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_visitor(null, (select id from public.persons where id = p_drop_id and entity_id = v_entity));
  select * into v_keep from public.persons where id = p_keep_id and entity_id = v_entity and identity_removed_at is null for update;
  select * into v_drop from public.persons where id = p_drop_id and entity_id = v_entity and identity_removed_at is null for update;
  if v_keep.id is null or v_drop.id is null or v_keep.id = v_drop.id then perform private.fail('not_found'); end if;
  if not private.known_here(v_keep.contact_id, v_keep.id) then perform private.fail('not_found'); end if;
  if v_keep.contact_id is distinct from v_drop.contact_id then perform private.fail('merge_other_mobile'); end if;
  update public.bookings set person_id = v_keep.id where person_id = v_drop.id;
  get diagnostics v_n = row_count;
  update public.visits set person_id = v_keep.id where person_id = v_drop.id;
  get diagnostics v_visits = row_count;
  update public.persons set name = null, identity_removed_at = now() where id = v_drop.id;
  perform private.write_event(v_entity, null, 'person.merged', p_client_event_id,
    jsonb_build_object('kept_person_id', v_keep.id, 'merged_person_id', v_drop.id, 'bookings_moved', v_n, 'visits_moved', v_visits));
  perform private.audit(v_entity, 'contacts.persons_merged', 'person', v_keep.id::text,
    jsonb_build_object('merged', v_drop.id, 'bookings_moved', v_n, 'visits_moved', v_visits));
  return private.receipt_put(v_entity, p_client_event_id, 'merge_persons', jsonb_build_object('ok', true, 'bookings_moved', v_n, 'visits_moved', v_visits));
end;
$$;

revoke all on function private.forget(uuid, uuid[], uuid, text), private.remove_identity(uuid, uuid, text), private.remove_person(uuid, uuid, text),
  private.find_visitor(uuid, jsonb), private.lock_visitor(uuid, uuid), private.emergency_remove_identity(text, jsonb, text) from public, anon, authenticated;
revoke all on function public.data_request_open_for(uuid, jsonb), public.data_request_correct(uuid, uuid, text) from public, anon;
grant execute on function public.data_request_open_for(uuid, jsonb), public.data_request_correct(uuid, uuid, text) to authenticated;
