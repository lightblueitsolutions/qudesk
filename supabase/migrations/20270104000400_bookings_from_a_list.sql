-- Bookings from a list (D-0387): staff upload a sheet, see every faulty row, and book the rest with one press. The
-- sheet itself is never kept: only which bookings came from which list, who confirmed it, and who was sent a message.
create table public.booking_lists (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id) on delete cascade,
  location_id uuid not null references public.locations (id) on delete cascade,
  -- The answer to "did everybody on this list agree to messages?", and who gave it.
  consent boolean not null,
  confirmed_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index booking_lists_entity_idx on public.booking_lists (entity_id, location_id, created_at desc);
create index booking_lists_location_idx on public.booking_lists (location_id);
create index booking_lists_confirmed_by_idx on public.booking_lists (confirmed_by);
alter table public.booking_lists enable row level security;
create policy booking_lists_read on public.booking_lists for select to authenticated
  using (entity_id = (select private.current_entity_id())
         and location_id = any ((select private.my_location_ids())::uuid[])
         and (select private.has_permission('bookings.create')));
grant select on public.booking_lists to authenticated;

create table public.booking_list_rows (
  booking_id uuid primary key references public.bookings (id) on delete cascade,
  entity_id uuid not null references public.entities (id) on delete cascade,
  list_id uuid not null references public.booking_lists (id) on delete cascade,
  position int not null,
  sent_at timestamptz,
  sent_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index booking_list_rows_entity_idx on public.booking_list_rows (entity_id, list_id, position);
create index booking_list_rows_list_idx on public.booking_list_rows (list_id);
create index booking_list_rows_sent_by_idx on public.booking_list_rows (sent_by);
alter table public.booking_list_rows enable row level security;
create policy booking_list_rows_read on public.booking_list_rows for select to authenticated
  using (entity_id = (select private.current_entity_id())
         and list_id in (select l.id from public.booking_lists l)
         and (select private.has_permission('bookings.create')));
grant select on public.booking_list_rows to authenticated;

-- What is wrong with each row, in words of one key each, and the shift a good row means. Writes nothing.
create or replace function private.check_list(p_entity uuid, p_location uuid, p_rows jsonb)
 returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare
  v_today date := private.business_date(p_location); v_tz text := private.location_tz(p_location);
  r jsonb; v_out jsonb := '[]'; v_bad text[]; v_date date; v_start time; v_provider uuid; n int; v_phone text; v_name text;
  s public.shifts; v_none public.shifts; v_seen text[] := '{}'; v_key text; v_more jsonb := '{}'; v_booked int;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 200 then perform private.fail('invalid_value'); end if;
  for r in select value from jsonb_array_elements(p_rows) loop
    v_bad := '{}'; s := v_none; v_date := null; v_start := null; v_provider := null;
    v_phone := btrim(coalesce(r ->> 'phone', '')); v_name := btrim(coalesce(r ->> 'name', ''));
    if v_phone = '' then v_bad := v_bad || 'phone_missing'::text; elsif v_phone !~ '^\+[1-9][0-9]{6,14}$' then v_bad := v_bad || 'phone'::text; end if;
    if v_name = '' then v_bad := v_bad || 'name_missing'::text; elsif char_length(v_name) > 80 then v_bad := v_bad || 'name_long'::text; end if;
    -- Only one way to write a day: 05/06 is another day in another country.
    begin v_date := substring(btrim(coalesce(r ->> 'date', '')) from '^\d{4}-\d{2}-\d{2}$')::date; exception when others then null; end;
    if v_date is null then v_bad := v_bad || 'date'::text; elsif v_date < v_today then v_bad := v_bad || 'date_past'::text; end if;
    if btrim(coalesce(r ->> 'shift', '')) !~ '^(([01]\d|2[0-3]):[0-5]\d)?$' then v_bad := v_bad || 'shift'::text;
    else v_start := nullif(btrim(coalesce(r ->> 'shift', '')), '')::time; end if;
    select count(*)::int, (array_agg(p.id))[1] into n, v_provider from public.providers p join public.provider_locations pl on pl.provider_id = p.id and pl.location_id = p_location
      where p.entity_id = p_entity and p.deleted_at is null and lower(btrim(p.name)) = lower(btrim(coalesce(r ->> 'provider', '')));
    if n = 0 then v_bad := v_bad || 'provider'::text; elsif n > 1 then v_bad := v_bad || 'provider_twice'::text; end if;

    if n = 1 and v_date >= v_today and not 'shift' = any (v_bad) then
      select count(*)::int into n from public.shifts x where x.location_id = p_location and x.provider_id = v_provider and x.business_date = v_date and x.status = 'active'
        and (v_start is null or (x.starts_at at time zone v_tz)::time = v_start);
      if n = 0 then v_bad := v_bad || 'shift_none'::text;
      elsif n > 1 then v_bad := v_bad || 'shift_which'::text;
      else
        select * into s from public.shifts x where x.location_id = p_location and x.provider_id = v_provider and x.business_date = v_date and x.status = 'active'
          and (v_start is null or (x.starts_at at time zone v_tz)::time = v_start);
        v_key := s.id || '|' || v_phone || '|' || lower(v_name);
        if private.shift_too_late(s) then v_bad := v_bad || 'shift_late'::text; end if;
        if v_key = any (v_seen) then v_bad := v_bad || 'repeated'::text;
        elsif exists (select 1 from public.bookings b join public.persons p on p.id = b.person_id join public.contacts c on c.id = p.contact_id
            where b.shift_id = s.id and b.status = 'booked' and c.entity_id = p_entity and c.phone_e164 = v_phone and lower(btrim(p.name)) = lower(v_name)) then
          v_bad := v_bad || 'booked'::text;
        end if;
        v_seen := v_seen || v_key;
        -- The limit counts what is booked and the good rows above this one. Going over it stays a choice for one booking at a time.
        if v_bad = '{}' then
          v_booked := private.shift_booked_count(s.id) + coalesce((v_more ->> s.id::text)::int, 0);
          if s.prebook_cap is not null and v_booked >= s.prebook_cap then v_bad := v_bad || 'shift_full'::text;
          else v_more := v_more || jsonb_build_object(s.id::text, coalesce((v_more ->> s.id::text)::int, 0) + 1); end if;
        end if;
      end if;
    end if;
    v_out := v_out || jsonb_build_object('row', r -> 'row', 'problems', to_jsonb(v_bad), 'shift_id', s.id, 'starts_at', s.starts_at, 'ends_at', s.ends_at);
  end loop;
  return v_out;
end;
$$;
revoke all on function private.check_list(uuid, uuid, jsonb) from public, anon, authenticated;

create or replace function public.check_booking_list(p_location_id uuid, p_rows jsonb)
 returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_entity uuid := private.require_permission('bookings.create');
begin
  perform private.require_location(p_location_id);
  return private.check_list(v_entity, p_location_id, p_rows);
end;
$$;

-- All rows or none: a row that stopped being right since the check sends the whole list back with its reason.
create or replace function public.book_list(p_client_event_id uuid, p_location_id uuid, p_rows jsonb, p_consent boolean, p_counter_id uuid default null)
 returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_entity uuid := private.require_permission('bookings.create'); v_prior jsonb; v_check jsonb; v_list uuid; i int; r jsonb; v_shift uuid;
  v_person uuid; v_booking uuid; v_p jsonb;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'book_list');
  if v_prior is not null then return v_prior; end if;
  perform private.lock_branch((select id from public.locations where id = p_location_id and entity_id = v_entity));
  perform private.require_location(p_location_id);
  if p_consent is null then perform private.fail('invalid_value'); end if;
  if private.only_at_stops_without(p_location_id, 'touchpoint.can_book') then perform private.fail('counter_cannot_book'); end if;
  v_check := private.check_list(v_entity, p_location_id, p_rows);
  if exists (select 1 from jsonb_array_elements(v_check) x where x -> 'problems' <> '[]'::jsonb) then
    return jsonb_build_object('ok', false, 'rows', v_check);
  end if;
  insert into public.booking_lists (entity_id, location_id, consent, confirmed_by) values (v_entity, p_location_id, p_consent, (select auth.uid())) returning id into v_list;
  -- By day and number, so that two lists made at the same moment never wait for each other in a circle.
  for i in select g from generate_series(0, jsonb_array_length(p_rows) - 1) g order by p_rows -> g ->> 'date', p_rows -> g ->> 'phone', g loop
    r := p_rows -> i; v_shift := (v_check -> i ->> 'shift_id')::uuid;
    -- The same name under the same number is the same visitor.
    select p.id into v_person from public.persons p join public.contacts c on c.id = p.contact_id
      where p.entity_id = v_entity and c.entity_id = v_entity and c.phone_e164 = btrim(r ->> 'phone') and lower(btrim(p.name)) = lower(btrim(r ->> 'name')) and p.identity_removed_at is null
      order by p.created_at desc limit 1;
    v_p := jsonb_build_object('person_id', v_person, 'phone', btrim(r ->> 'phone'), 'name', btrim(r ->> 'name'), 'source_counter_id', p_counter_id, 'consent_agreed', p_consent);
    v_person := private.resolve_person(v_entity, v_p);
    v_booking := private.insert_booking(v_entity, private.sub_event_id(p_client_event_id, 'row' || i), v_person, v_shift, v_p, 'counter');
    -- One answer for a whole list never undoes the "no" somebody gave for themselves.
    if coalesce((select c.given from public.consents c join public.persons p on p.contact_id = c.contact_id where p.id = v_person and c.entity_id = v_entity and private.consent_confirmed(c)
        order by coalesce(c.confirmed_at, c.created_at) desc, c.created_at desc limit 1), true) then
      perform private.note_consent(v_entity, v_person, p_location_id, v_p);
    end if;
    insert into public.booking_list_rows (booking_id, entity_id, list_id, position) values (v_booking, v_entity, v_list, i + 1);
  end loop;
  perform private.audit(v_entity, 'bookings.list_booked', 'booking_list', v_list::text, jsonb_build_object('bookings', jsonb_array_length(p_rows), 'consent', p_consent), p_location_id);
  return private.receipt_put(v_entity, p_client_event_id, 'book_list', jsonb_build_object('ok', true, 'list_id', v_list, 'booked', jsonb_array_length(p_rows)));
end;
$$;

create or replace function public.booking_lists_recent(p_location_id uuid)
 returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_entity uuid := private.require_permission('bookings.create');
begin
  perform private.require_location(p_location_id);
  return coalesce((select jsonb_agg(x.j order by x.at desc) from (
    select l.created_at as at, jsonb_build_object('id', l.id, 'created_at', l.created_at, 'consent', l.consent, 'confirmed_by', (select u.full_name from public.users u where u.id = l.confirmed_by),
      'bookings', (select count(*) from public.booking_list_rows w where w.list_id = l.id), 'sent', (select count(*) from public.booking_list_rows w where w.list_id = l.id and w.sent_at is not null)) j
    from public.booking_lists l where l.entity_id = v_entity and l.location_id = p_location_id order by l.created_at desc limit 20) x), '[]'::jsonb);
end;
$$;

create or replace function public.booking_list(p_list_id uuid)
 returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_entity uuid := private.require_permission('bookings.create'); l public.booking_lists; v_names boolean; v_full boolean;
begin
  select * into l from public.booking_lists where id = p_list_id and entity_id = v_entity;
  if l.id is null then perform private.fail('not_found'); end if;
  perform private.require_location(l.location_id);
  v_names := private.allowed_at('contacts.view', l.location_id);
  v_full := private.allowed_at('contacts.phone_full', l.location_id);
  return jsonb_build_object('id', l.id, 'location_id', l.location_id, 'consent', l.consent, 'created_at', l.created_at,
    'confirmed_by', (select u.full_name from public.users u where u.id = l.confirmed_by),
    'organisation_name', (select e.name from public.entities e where e.id = l.entity_id), 'location_name', (select x.name from public.locations x where x.id = l.location_id),
    'template', private.setting_value(v_entity, 'messages.booking_reference_template', l.location_id),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('booking_id', b.id, 'reference', b.reference, 'status', b.status, 'business_date', b.business_date, 'starts_at', s.starts_at, 'ends_at', s.ends_at,
        'provider_name', pv.name, 'person_name', case when v_names then pr.name end, 'phone', private.phone_for_viewer(c.phone_e164, l.location_id),
        -- Asked again for each visitor: one who said no since then gets nothing.
        'wa_phone', case when v_full and b.status = 'booked' and l.consent and private.has_consent(v_entity, c.id) then c.phone_e164 end,
        'sent_at', w.sent_at) order by w.position)
      from public.booking_list_rows w join public.bookings b on b.id = w.booking_id join public.shifts s on s.id = b.shift_id join public.providers pv on pv.id = b.provider_id
      join public.persons pr on pr.id = b.person_id left join public.contacts c on c.id = pr.contact_id
      where w.list_id = l.id), '[]'::jsonb));
end;
$$;

create or replace function public.mark_list_sent(p_client_event_id uuid, p_booking_id uuid, p_sent boolean)
 returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_entity uuid := private.require_permission('bookings.create'); v_prior jsonb; v_loc uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'mark_list_sent');
  if v_prior is not null then return v_prior; end if;
  select b.location_id into v_loc from public.booking_list_rows w join public.bookings b on b.id = w.booking_id where w.booking_id = p_booking_id and w.entity_id = v_entity;
  if v_loc is null then perform private.fail('not_found'); end if;
  perform private.require_location(v_loc);
  update public.booking_list_rows set sent_at = case when p_sent then now() end, sent_by = case when p_sent then (select auth.uid()) end where booking_id = p_booking_id;
  return private.receipt_put(v_entity, p_client_event_id, 'mark_list_sent', jsonb_build_object('ok', true));
end;
$$;

revoke all on function public.check_booking_list(uuid, jsonb), public.book_list(uuid, uuid, jsonb, boolean, uuid), public.booking_lists_recent(uuid), public.booking_list(uuid), public.mark_list_sent(uuid, uuid, boolean) from public, anon;
grant execute on function public.check_booking_list(uuid, jsonb), public.book_list(uuid, uuid, jsonb, boolean, uuid), public.booking_lists_recent(uuid), public.booking_list(uuid), public.mark_list_sent(uuid, uuid, boolean) to authenticated;
