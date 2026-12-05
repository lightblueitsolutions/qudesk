-- Privacy (07 §5, 08 phase 10): data requests by mobile with a 30-day due date, the
-- access file, identity removal, nightly retention and the 90-day outbox purge.
-- Removal deletes the phone, every name under it, its pending messages, its one-time
-- codes and booking notes, and cancels future bookings. Visits, bookings and events stay,
-- linked to an empty person, so counts and reports still add up. Audit rows hold ids only.

-- ---------------------------------------------------------------- data requests
create table public.data_requests (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities (id),
  contact_id uuid references public.contacts (id),
  -- The last 4 digits only, so the log itself keeps no phone after a removal.
  phone_last4 text not null check (phone_last4 ~ '^[0-9]{4}$'),
  kind text not null check (kind in ('access', 'correction', 'removal')),
  status text not null default 'open' check (status in ('open', 'done', 'refused')),
  due_on date not null,
  result text check (result is null or result in ('file_given', 'corrected', 'removed', 'no_record', 'open_visit')),
  created_by uuid,
  done_by uuid,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index data_requests_entity_idx on public.data_requests (entity_id, status, due_on);
create index data_requests_contact_idx on public.data_requests (entity_id, contact_id);
create trigger data_requests_updated_at before update on public.data_requests for each row execute function private.set_updated_at();
alter table public.data_requests enable row level security;
create policy data_requests_read on public.data_requests for select to authenticated
  using (entity_id = (select private.current_entity_id()) and (select private.has_permission('privacy.manage')));
grant select on public.data_requests to authenticated;

-- ---------------------------------------------------------------- identity removal
-- Shared by the removal request and the retention job. Refuses while a person under the
-- contact has an open visit. Returns false when nothing was removed.
create or replace function private.remove_identity(p_entity uuid, p_contact uuid, p_reason text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_phone text; v_persons uuid[]; v_cancelled int;
begin
  select phone_e164 into v_phone from public.contacts where id = p_contact and entity_id = p_entity for update;
  if not found then return false; end if;
  v_persons := array(select id from public.persons where contact_id = p_contact and entity_id = p_entity);
  if exists (select 1 from public.visits v where v.person_id = any (v_persons) and v.status = 'open') then
    perform private.fail('open_visit');
  end if;
  -- Audited by id before it runs.
  perform private.audit(p_entity, 'privacy.identity_removed', 'contact', p_contact::text,
    jsonb_build_object('reason', p_reason, 'persons', cardinality(v_persons)));

  with c as (
    update public.bookings b set status = 'closed', outcome = 'cancelled', cancel_reason = null
    where b.person_id = any (v_persons) and b.status = 'booked' and b.business_date >= private.business_date(b.location_id)
    returning b.id
  ) select count(*) into v_cancelled from c;
  update public.bookings set cancel_reason = null where person_id = any (v_persons) and cancel_reason is not null;
  delete from public.outbox where contact_id = p_contact and status in ('pending', 'sending', 'failed');
  update public.outbox set payload = '{}'::jsonb where contact_id = p_contact;
  if v_phone is not null then delete from private.link_codes where phone = v_phone and entity_id = p_entity; end if;
  update public.persons set name = null, identity_removed_at = now() where id = any (v_persons);
  update public.contacts set phone_e164 = null, identity_removed_at = now() where id = p_contact;
  perform private.write_event(p_entity, null, 'contact.identity_removed', gen_random_uuid(),
    jsonb_build_object('contact_id', p_contact, 'reason', p_reason, 'bookings_cancelled', v_cancelled));
  return true;
end;
$$;

-- ---------------------------------------------------------------- request functions
create or replace function public.data_request_open(p_client_event_id uuid, p_phone text, p_kind text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_entity();
  v_prior jsonb;
  v_phone text;
  v_contact uuid;
  v_id uuid;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'data_request_open');
  if v_prior is not null then return v_prior; end if;
  if not private.has_permission('privacy.manage') then perform private.fail('forbidden', 'privacy.manage'); end if;
  if p_kind not in ('access', 'correction', 'removal') then perform private.fail('invalid_value'); end if;
  v_phone := private.clean_phone(p_phone);
  if v_phone is null then perform private.fail('invalid_phone'); end if;
  select id into v_contact from public.contacts where entity_id = v_entity and phone_e164 = v_phone;
  insert into public.data_requests (entity_id, contact_id, phone_last4, kind, due_on, created_by,
      status, result, done_at)
    values (v_entity, v_contact, right(v_phone, 4), p_kind, current_date + 30, (select auth.uid()),
      case when v_contact is null then 'done' else 'open' end, case when v_contact is null then 'no_record' end,
      case when v_contact is null then now() end)
    returning id into v_id;
  perform private.audit(v_entity, 'privacy.request_opened', 'data_request', v_id::text,
    jsonb_build_object('kind', p_kind, 'found', v_contact is not null));
  return private.receipt_put(v_entity, p_client_event_id, 'data_request_open',
    jsonb_build_object('id', v_id, 'found', v_contact is not null));
end;
$$;

-- Everything held for the request's mobile. A read, so no receipt (it would keep a copy).
create or replace function public.data_request_access(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_entity();
  r public.data_requests;
  v_persons uuid[];
  v_out jsonb;
begin
  if not private.has_permission('privacy.manage') then perform private.fail('forbidden', 'privacy.manage'); end if;
  select * into r from public.data_requests where id = p_request_id and entity_id = v_entity;
  if not found then perform private.fail('not_found'); end if;
  if r.contact_id is null then perform private.fail('not_found'); end if;
  v_persons := array(select id from public.persons where contact_id = r.contact_id);
  select jsonb_build_object(
    'organisation', (select name from public.entities where id = v_entity),
    'generated_at', now(),
    'mobile', c.phone_e164,
    'identity_removed_at', c.identity_removed_at,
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
    'consents', coalesce((select jsonb_agg(jsonb_build_object('given', k.given, 'channel', k.channel, 'source', k.source, 'at', k.created_at)
        order by k.created_at) from public.consents k where k.contact_id = r.contact_id), '[]'::jsonb),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('kind', o.kind, 'channel', o.channel, 'status', o.status, 'sent_at', o.sent_at)
        order by o.created_at) from public.outbox o where o.contact_id = r.contact_id), '[]'::jsonb))
  into v_out
  from public.contacts c where c.id = r.contact_id;
  -- Audited as an export, by id only.
  perform private.audit(v_entity, 'privacy.access_exported', 'data_request', r.id::text, jsonb_build_object('contact_id', r.contact_id));
  if r.status = 'open' and r.kind = 'access' then
    update public.data_requests set status = 'done', result = 'file_given', done_by = (select auth.uid()), done_at = now() where id = r.id;
  end if;
  return v_out;
end;
$$;

create or replace function public.data_request_close(p_client_event_id uuid, p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); v_prior jsonb; r public.data_requests;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'data_request_close');
  if v_prior is not null then return v_prior; end if;
  if not private.has_permission('privacy.manage') then perform private.fail('forbidden', 'privacy.manage'); end if;
  select * into r from public.data_requests where id = p_request_id and entity_id = v_entity for update;
  if not found then perform private.fail('not_found'); end if;
  if r.status <> 'open' or r.kind <> 'correction' then perform private.fail('invalid_value'); end if;
  update public.data_requests set status = 'done', result = 'corrected', done_by = (select auth.uid()), done_at = now() where id = r.id;
  perform private.audit(v_entity, 'privacy.request_closed', 'data_request', r.id::text, '{}'::jsonb);
  return private.receipt_put(v_entity, p_client_event_id, 'data_request_close', jsonb_build_object('ok', true));
end;
$$;

-- Removal cannot be undone; the screen confirms it (04 §4 irreversible admin action).
create or replace function public.data_request_remove(p_client_event_id uuid, p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); v_prior jsonb; r public.data_requests;
begin
  v_prior := private.receipt_get(v_entity, p_client_event_id, 'data_request_remove');
  if v_prior is not null then return v_prior; end if;
  if not private.has_permission('privacy.manage') then perform private.fail('forbidden', 'privacy.manage'); end if;
  select * into r from public.data_requests where id = p_request_id and entity_id = v_entity for update;
  if not found then perform private.fail('not_found'); end if;
  if r.kind <> 'removal' or r.status <> 'open' or r.contact_id is null then perform private.fail('invalid_value'); end if;
  perform private.remove_identity(v_entity, r.contact_id, 'request');
  update public.data_requests set status = 'done', result = 'removed', done_by = (select auth.uid()), done_at = now() where id = r.id;
  return private.receipt_put(v_entity, p_client_event_id, 'data_request_remove', jsonb_build_object('ok', true));
end;
$$;

create or replace function public.data_requests_list(p_page int default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity();
begin
  if not private.has_permission('privacy.manage') then perform private.fail('forbidden', 'privacy.manage'); end if;
  return jsonb_build_object(
    'rows', coalesce((select jsonb_agg(x.j order by x.created_at desc) from (
        select r.created_at, jsonb_build_object('id', r.id, 'mobile', '••••••' || r.phone_last4, 'kind', r.kind, 'status', r.status,
          'result', r.result, 'due_on', r.due_on, 'created_at', r.created_at, 'done_at', r.done_at,
          'overdue', r.status = 'open' and r.due_on < current_date,
          'removed', exists (select 1 from public.contacts c where c.id = r.contact_id and c.identity_removed_at is not null)) j
        from public.data_requests r where r.entity_id = v_entity
        order by r.created_at desc limit 51 offset greatest(0, p_page) * 50) x), '[]'::jsonb),
    'open', (select count(*) from public.data_requests where entity_id = v_entity and status = 'open'));
end;
$$;

-- ---------------------------------------------------------------- retention
-- Nightly: a contact with no booking, visit or consent change for the organisation's
-- retention period loses its identity; outbox rows older than 90 days are deleted.
create or replace function private.job_retention()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare e record; c record; v_years int; v_removed int := 0; v_purged int;
begin
  for e in select id from public.entities where status = 'active' loop
    v_years := coalesce((private.setting_value(e.id, 'privacy.retention_years') #>> '{}')::int, 3);
    for c in
      select k.id from public.contacts k
      where k.entity_id = e.id and k.identity_removed_at is null and k.created_at < now() - make_interval(years => v_years)
        and not exists (select 1 from public.persons p join public.bookings b on b.person_id = p.id
                        where p.contact_id = k.id and b.created_at >= now() - make_interval(years => v_years))
        and not exists (select 1 from public.persons p join public.visits v on v.person_id = p.id
                        where p.contact_id = k.id and (v.checked_in_at >= now() - make_interval(years => v_years) or v.status = 'open'))
        and not exists (select 1 from public.consents s where s.contact_id = k.id and s.created_at >= now() - make_interval(years => v_years))
      limit 5000
    loop
      begin
        if private.remove_identity(e.id, c.id, 'retention') then v_removed := v_removed + 1; end if;
      exception when others then null; -- an open visit started meanwhile: next night
      end;
    end loop;
  end loop;
  delete from public.outbox where created_at < now() - interval '90 days';
  get diagnostics v_purged = row_count;
  return jsonb_build_object('removed', v_removed, 'outbox_purged', v_purged);
end;
$$;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('qudesk-retention', '40 21 * * *', 'select private.job_retention()');
  end if;
end $$;

revoke all on function private.remove_identity(uuid, uuid, text), private.job_retention() from public, anon, authenticated;
revoke all on function public.data_request_open(uuid, text, text), public.data_request_access(uuid), public.data_request_close(uuid, uuid),
  public.data_request_remove(uuid, uuid), public.data_requests_list(int) from public, anon;
grant execute on function public.data_request_open(uuid, text, text), public.data_request_access(uuid), public.data_request_close(uuid, uuid),
  public.data_request_remove(uuid, uuid), public.data_requests_list(int) to authenticated;
