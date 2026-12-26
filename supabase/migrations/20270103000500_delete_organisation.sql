-- An organisation that has been suspended for 90 days can be deleted (standard §2.6, D-0373).
-- Never by itself: a Product Admin types its ID and a reason after a fresh second step, and a
-- backup from the last 36 hours must exist. What stays: its name and ID, its terms and payments,
-- and the event log and the audit trails, which nothing may ever change. The locations stay as
-- empty rows, because the event log points at them.

alter table public.entities drop constraint entities_status_check;
alter table public.entities add constraint entities_status_check check (status in ('active', 'suspended', 'deleted'));

create table private.organisation_deletions (
  entity_id uuid primary key references public.entities (id),
  asked_at timestamptz not null default now(),
  asked_by uuid,
  rows_done_at timestamptz,
  files_done_at timestamptz,
  done_at timestamptz
);
comment on table private.organisation_deletions is 'Organisations whose records are being removed, a part each minute, and when that ended.';
-- The people are gone from the product at once; their accounts at the sign-in service follow.
create table private.accounts_to_delete (
  user_id uuid primary key,
  organisation uuid not null references private.organisation_deletions (entity_id)
);
create index accounts_to_delete_organisation_idx on private.accounts_to_delete (organisation);
alter table private.organisation_deletions enable row level security;
alter table private.accounts_to_delete enable row level security;
revoke all on private.organisation_deletions, private.accounts_to_delete from public, anon, authenticated;

-- These records never change either, but they go with their organisation. The event log and the
-- audit trail keep the old guard: nothing removes a row there, ever.
create function private.forbid_change_while_alive()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' and exists (select 1 from public.entities e where e.id = old.entity_id and e.status = 'deleted') then return old; end if;
  raise exception '% is append-only: % is not allowed', tg_table_name, tg_op using errcode = '42501';
end;
$$;
drop trigger consents_append_only on public.consents;
create trigger consents_append_only before delete or update on public.consents for each row execute function private.forbid_change_while_alive();
drop trigger provider_messages_append_only on public.provider_messages;
create trigger provider_messages_append_only before delete or update on public.provider_messages for each row execute function private.forbid_change_while_alive();
drop trigger pipeline_versions_frozen on public.pipeline_versions;
create trigger pipeline_versions_frozen before delete or update on public.pipeline_versions for each row execute function private.forbid_change_while_alive();
drop trigger pipeline_stages_frozen on public.pipeline_stages;
create trigger pipeline_stages_frozen before delete or update on public.pipeline_stages for each row execute function private.forbid_change_while_alive();

-- ---------------------------------------------------------------- the console
create function public.console_deletion(p_secret text, p_session_hash text, p_org_number text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.console_admin(p_secret, p_session_hash);
  return (select jsonb_build_object('from', (e.suspended_at + interval '90 days')::date, 'ready', e.status = 'suspended' and e.suspended_at <= now() - interval '90 days',
      'backup_at', (select h.at from private.heartbeats h where h.name = 'backup'), 'asked_at', d.asked_at, 'done_at', d.done_at)
    from public.entities e left join private.organisation_deletions d on d.entity_id = e.id where e.org_number = p_org_number);
end;
$$;

create function public.console_delete_organisation(p_secret text, p_session_hash text, p_client_event_id uuid, p_org_number text, p_typed text, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare b record; e public.entities;
begin
  b := private.console_begin(p_secret, p_session_hash, p_client_event_id, 'console_delete_organisation', p_org_number);
  if b.prior is not null then return; end if;
  select * into e from public.entities where id = b.entity;
  if e.status <> 'suspended' or e.suspended_at is null or e.suspended_at > now() - interval '90 days' then perform private.fail('delete_not_yet'); end if;
  if regexp_replace(coalesce(p_typed, ''), '\s', '', 'g') <> e.org_number then perform private.fail('delete_type_id'); end if;
  p_reason := private.reason_of(p_reason);
  if not exists (select 1 from private.heartbeats h where h.name = 'backup' and h.at > now() - interval '36 hours') then perform private.fail('delete_no_backup'); end if;

  perform private.console_log(b.admin, 'organisation.deleted', b.entity, jsonb_build_object('reason', p_reason));
  perform private.audit(b.entity, 'organisations.deleted', 'entity', b.entity::text, '{}', null, 'product_admin', b.admin);
  insert into private.organisation_deletions (entity_id, asked_by) values (b.entity, b.admin);
  insert into private.accounts_to_delete (user_id, organisation) select u.id, b.entity from public.users u where u.entity_id = b.entity;
  update public.subscriptions set status = 'ended' where entity_id = b.entity and status in ('active', 'suspended');
  update public.entities set status = 'deleted', slug = 'removed-' || org_number, support_name = null, support_email = null, support_phone = null,
    address_line1 = null, address_line2 = null, address_line3 = null, city = null, region = null, postal_code = null, logo_path = null, ai_assistant_on = false
  where id = b.entity;
  update public.locations set name = 'Removed', local_name = null, short_name = null, phone = null, email = null, head_user_id = null, logo_path = null,
    address_line1 = null, address_line2 = null, address_line3 = null, city = null, region = null, postal_code = null, deleted_at = coalesce(deleted_at, now())
  where entity_id = b.entity;
  delete from private.app_config where key = 'demo_organisation' and value = b.entity::text;
  perform private.receipt_put(null, p_client_event_id, 'console_delete_organisation', null);
end;
$$;

-- ---------------------------------------------------------------- the work, a part each minute
-- Removes up to 2,000 rows of each table and stops after 4 seconds, so that it never holds up
-- anybody. A table waits while another one still points at it. Tables are found in the catalogue,
-- so that a table added later is never forgotten.
create function private.delete_part(p_entity uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  c_kept constant text[] := array['public.events', 'public.audit_logs', 'public.subscriptions', 'public.payments', 'public.locations', 'private.platform_audit', 'private.organisation_deletions'];
  v_until timestamptz := clock_timestamp() + interval '4 seconds';
  v_tables jsonb := '{}'; v_left jsonb; t record; f record; v_n int; v_any boolean; v_moved boolean; v_found boolean;
begin
  update public.bookings set moved_to_booking_id = null, moved_from_booking_id = null where entity_id = p_entity and (moved_to_booking_id is not null or moved_from_booking_id is not null);
  for t in
    select c.oid, n.nspname, format('%I.%I', n.nspname, c.relname) as name, array_agg(a.attname::text) as cols
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    where n.nspname in ('public', 'private') and c.relkind = 'r' group by c.oid, n.nspname, c.relname
  loop
    continue when t.name = any (c_kept);
    if 'entity_id' = any (t.cols) then v_tables := v_tables || jsonb_build_object(t.name, 'entity_id = $1');
    elsif t.nspname = 'private' and t.name <> 'private.accounts_to_delete' and 'user_id' = any (t.cols) then
      v_tables := v_tables || jsonb_build_object(t.name, 'user_id in (select a.user_id from private.accounts_to_delete a where a.organisation = $1)');
    elsif t.nspname = 'private' and 'location_id' = any (t.cols) then
      v_tables := v_tables || jsonb_build_object(t.name, 'location_id in (select l.id from public.locations l where l.entity_id = $1)');
    end if;
  end loop;

  loop
    v_moved := false; v_left := '{}';
    for t in select key as name, value as fits from jsonb_each_text(v_tables) loop
      execute format('select exists (select 1 from %s where %s)', t.name, t.fits) into v_any using p_entity;
      if v_any then v_left := v_left || jsonb_build_object(t.name, t.fits); end if;
    end loop;
    if v_left = '{}' then return true; end if;
    for t in select key as name, value as fits from jsonb_each_text(v_left) order by key loop
      v_found := false;
      for f in select distinct k.conrelid::regclass as r, format('%I.%I', n.nspname, c.relname) as name from pg_catalog.pg_constraint k
          join pg_catalog.pg_class c on c.oid = k.conrelid join pg_catalog.pg_namespace n on n.oid = c.relnamespace
          where k.contype = 'f' and k.confrelid = t.name::regclass and k.conrelid <> k.confrelid loop
        v_found := v_found or v_left ? f.name;
      end loop;
      continue when v_found;
      execute format('delete from %s where ctid = any (array(select ctid from %s where %s limit 2000))', t.name, t.name, t.fits) using p_entity;
      get diagnostics v_n = row_count;
      v_moved := v_moved or v_n > 0;
      if clock_timestamp() > v_until then return false; end if;
    end loop;
    if not v_moved then
      raise exception 'nothing could be removed: %', (select string_agg(key, ', ') from jsonb_each_text(v_left));
    end if;
  end loop;
end;
$$;

-- Answers what is left to do outside the database: files, and accounts at the sign-in service.
-- The accounts come last: their list also says which rows are theirs.
create function public.job_deletion_step()
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare d record; v_org text;
begin
  for d in select * from private.organisation_deletions where done_at is null order by gen_random_uuid() for update skip locked limit 1 loop
    select org_number into v_org from public.entities where id = d.entity_id;
    if d.rows_done_at is null then
      begin
        if private.delete_part(d.entity_id) then
          update private.organisation_deletions set rows_done_at = now() where entity_id = d.entity_id;
          perform private.job_item_done('delete_organisation', v_org);
        end if;
      exception when query_canceled or others then
        perform private.job_item_failed('delete_organisation', v_org, d.entity_id, sqlstate, sqlerrm);
      end;
    end if;
    perform private.alarm_while(d.asked_at < now() - interval '1 day', 'job_item', 'delete_organisation:late', jsonb_build_object('job', 'delete_organisation', 'item', v_org, 'organisation', v_org));
  end loop;
  return jsonb_build_object(
    'accounts', coalesce((select jsonb_agg(x.user_id) from (select a.user_id from private.accounts_to_delete a join private.organisation_deletions o on o.entity_id = a.organisation
      where o.rows_done_at is not null order by gen_random_uuid() limit 20) x), '[]'::jsonb),
    'files', coalesce((select jsonb_agg(x.entity_id) from private.organisation_deletions x where x.files_done_at is null), '[]'::jsonb));
end;
$$;

create function public.job_deletion_done(p_accounts uuid[], p_files uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  delete from private.accounts_to_delete a using private.organisation_deletions d
    where a.user_id = any (p_accounts) and d.entity_id = a.organisation and d.rows_done_at is not null;
  update private.organisation_deletions set files_done_at = now() where entity_id = any (p_files) and files_done_at is null;
  for v in update private.organisation_deletions d set done_at = now()
      where d.done_at is null and d.rows_done_at is not null and d.files_done_at is not null
        and not exists (select 1 from private.accounts_to_delete a where a.organisation = d.entity_id) returning d.entity_id loop
    perform private.console_log(null, 'organisation.deletion_done', v);
    perform private.clear_alarm('job_item', 'delete_organisation:late');
  end loop;
end;
$$;

revoke all on function private.forbid_change_while_alive(), private.delete_part(uuid), public.job_deletion_step(), public.job_deletion_done(uuid[], uuid[]),
  public.console_deletion(text, text, text), public.console_delete_organisation(text, text, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.job_deletion_step(), public.job_deletion_done(uuid[], uuid[]) to service_role;
grant execute on function public.console_deletion(text, text, text), public.console_delete_organisation(text, text, uuid, text, text, text) to anon;
