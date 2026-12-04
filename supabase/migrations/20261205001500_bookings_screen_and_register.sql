-- Phase 3 screens: the Bookings day list, the cancelled-shift banner, and the shared
-- register (ux-spec 10.12, 10.13). Reads mask phones by permission; register edits are
-- events plus audit rows that never hold a name or phone (non-negotiable 12).

-- Bookings for one date at one branch, with who booked and the shifts cancelled that day.
create or replace function public.bookings_for_day(p_location_id uuid, p_date date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('bookings.view'); v_names boolean := private.has_permission('contacts.view');
begin
  perform private.require_location(p_location_id);
  return jsonb_build_object(
    'bookings', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.id, 'reference', b.reference, 'shift_id', b.shift_id, 'provider_id', b.provider_id,
        'provider_name', pv.name, 'bracket_start', b.bracket_start, 'person_name', case when v_names then pr.name end,
        'phone', private.phone_for_viewer(c.phone_e164), 'no_mobile', b.no_mobile, 'source_kind', b.source_kind,
        'booked_by', u.full_name, 'created_at', b.created_at, 'status', b.status, 'outcome', b.outcome) order by b.bracket_start, b.created_at)
      from public.bookings b
      join public.persons pr on pr.id = b.person_id
      left join public.contacts c on c.id = pr.contact_id
      join public.providers pv on pv.id = b.provider_id
      left join public.users u on u.id = b.source_user_id
      where b.entity_id = v_entity and b.location_id = p_location_id and b.business_date = p_date
        and (b.status = 'booked' or b.outcome = 'checked_in')), '[]'::jsonb),
    'cancelled_shifts', coalesce((
      select jsonb_agg(jsonb_build_object('shift_id', s.id, 'provider_name', pv.name,
        'to_call', (select count(*) from public.shift_call_list cl where cl.shift_id = s.id and cl.reached_at is null)))
      from public.shifts s join public.providers pv on pv.id = s.provider_id
      where s.entity_id = v_entity and s.location_id = p_location_id and s.business_date = p_date and s.status = 'cancelled'
        and exists (select 1 from public.shift_call_list cl where cl.shift_id = s.id)), '[]'::jsonb));
end;
$$;

-- The next dates with an open shift, for the date chips in Book token (ux-spec 10.2).
create or replace function public.shift_dates(p_location_id uuid, p_from date, p_count int default 6)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity();
begin
  perform private.require_location(p_location_id);
  if not (private.has_permission('bookings.create') or private.has_permission('bookings.view')) then perform private.fail('forbidden', 'bookings.create'); end if;
  return coalesce((select jsonb_agg(d order by d) from (
    select distinct s.business_date d from public.shifts s
    where s.entity_id = v_entity and s.location_id = p_location_id and s.status = 'active' and s.business_date > p_from
    order by 1 limit least(greatest(p_count, 1), 31)) x), '[]'::jsonb);
end;
$$;

-- The register is shared by every branch of the organisation (ux-spec 10.13).
create or replace function public.register_search(p_q text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('contacts.view'); v_q text := btrim(coalesce(p_q, '')); v_digits text;
begin
  v_digits := regexp_replace(v_q, '[^0-9]', '', 'g');
  return coalesce((
    select jsonb_agg(x.row order by x.last_date desc nulls last)
    from (
      select c.id, max(b.business_date) last_date, jsonb_build_object(
        'contact_id', c.id, 'phone', private.phone_for_viewer(c.phone_e164),
        'names', (select jsonb_agg(p2.name order by p2.created_at) from public.persons p2 where p2.contact_id = c.id and p2.identity_removed_at is null),
        'household', (select count(*) from public.persons p2 where p2.contact_id = c.id and p2.identity_removed_at is null),
        'bookings', count(b.id) filter (where coalesce(b.outcome, '') not in ('cancelled', 'moved')),
        'last_date', max(b.business_date),
        'last_provider', (select pv.name from public.bookings b2 join public.persons p3 on p3.id = b2.person_id join public.providers pv on pv.id = b2.provider_id
                          where p3.contact_id = c.id and coalesce(b2.outcome, '') not in ('cancelled', 'moved') order by b2.business_date desc limit 1),
        'last_location', (select l.name from public.bookings b2 join public.persons p3 on p3.id = b2.person_id join public.locations l on l.id = b2.location_id
                          where p3.contact_id = c.id and coalesce(b2.outcome, '') not in ('cancelled', 'moved') order by b2.business_date desc limit 1)) as row
      from public.contacts c
      left join public.persons pr on pr.contact_id = c.id and pr.identity_removed_at is null
      left join public.bookings b on b.person_id = pr.id
      where c.entity_id = v_entity and c.identity_removed_at is null
        and (v_q = ''
             or (char_length(v_digits) >= 4 and c.phone_e164 like '%' || v_digits || '%' and private.has_permission('contacts.phone_full'))
             or (char_length(v_digits) >= 4 and right(c.phone_e164, char_length(v_digits)) = v_digits)
             or exists (select 1 from public.persons p4 where p4.contact_id = c.id and p4.identity_removed_at is null and lower(p4.name) like '%' || lower(v_q) || '%'))
      group by c.id
      order by max(b.business_date) desc nulls last
      limit 100) x), '[]'::jsonb);
end;
$$;

-- One contact: persons, history and (for contacts.manage) consent history.
create or replace function public.register_contact(p_contact_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('contacts.view'); v_phone text;
begin
  select phone_e164 into v_phone from public.contacts where id = p_contact_id and entity_id = v_entity and identity_removed_at is null;
  if not found then perform private.fail('not_found'); end if;
  return jsonb_build_object(
    'contact_id', p_contact_id, 'phone', private.phone_for_viewer(v_phone),
    'persons', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.created_at)
      from public.persons p where p.contact_id = p_contact_id and p.identity_removed_at is null), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object('reference', b.reference, 'business_date', b.business_date, 'person_name', p.name,
        'location_name', l.name, 'provider_name', pv.name, 'status', b.status, 'outcome', b.outcome) order by b.business_date desc, b.bracket_start desc)
      from public.bookings b join public.persons p on p.id = b.person_id join public.locations l on l.id = b.location_id
      join public.providers pv on pv.id = b.provider_id
      where p.contact_id = p_contact_id), '[]'::jsonb),
    'consents', case when private.has_permission('contacts.manage') then coalesce((select jsonb_agg(jsonb_build_object('given', cs.given,
        'source', cs.source, 'created_at', cs.created_at) order by cs.created_at desc)
      from public.consents cs where cs.contact_id = p_contact_id), '[]'::jsonb) end);
end;
$$;

create or replace function public.rename_person(p_client_event_id uuid, p_person_id uuid, p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_permission('contacts.manage'); v_prior jsonb; v_name text := btrim(coalesce(p_name, ''));
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'rename_person');
  if v_prior is not null then return v_prior; end if;
  if char_length(v_name) not between 1 and 80 then perform private.fail('invalid_name'); end if;
  update public.persons set name = v_name where id = p_person_id and entity_id = v_entity and identity_removed_at is null;
  if not found then perform private.fail('not_found'); end if;
  perform private.write_event(v_entity, null, 'person.renamed', p_client_event_id, jsonb_build_object('person_id', p_person_id));
  perform private.audit(v_entity, 'contacts.person_renamed', 'person', p_person_id::text, '{}');
  return private.receipt_put(v_entity, p_client_event_id, 'rename_person', jsonb_build_object('ok', true));
end;
$$;

-- Merge a duplicate person into another under the same mobile: bookings move to the kept
-- person, the duplicate loses its identity (its id stays so history still adds up).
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
  select * into v_keep from public.persons where id = p_keep_id and entity_id = v_entity and identity_removed_at is null for update;
  select * into v_drop from public.persons where id = p_drop_id and entity_id = v_entity and identity_removed_at is null for update;
  if v_keep.id is null or v_drop.id is null or v_keep.id = v_drop.id then perform private.fail('not_found'); end if;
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

grant execute on function
  public.bookings_for_day(uuid, date), public.shift_dates(uuid, date, int), public.register_search(text), public.register_contact(uuid),
  public.rename_person(uuid, uuid, text), public.merge_persons(uuid, uuid, uuid)
to authenticated;
