-- "Mark inactive" instead of Delete for masters that are in use (LBIT General Instructions
-- v4.1 §12.2; owner-approved audit item 14; decision-log D-0147).
--
-- The existing delete_hall, delete_counter, delete_provider, delete_tag, delete_pipeline and
-- delete_role set deleted_at: the record leaves every picker and live screen but stays on the
-- old records that name it. From now on the interface calls that "Mark inactive". This file adds:
--
-- 1. master_usage: how many records name a master (visits, bookings, queue entries, shifts,
--    pipeline orders, events, users and so on). Assignments such as who may work at a
--    counter are setup, not records, and do not count.
-- 2. delete_master: removes a master for good, only when nothing names it (usage 0).
--    Its setup rows go with it. Anything still pointing at it refuses with `in_use`.
-- 3. reactivate_master: brings an inactive master back. Assignments removed when it was
--    marked inactive are not restored.
-- 4. list_inactive_masters: the inactive ones, for the "Inactive" list under each master.

-- ---------------------------------------------------------------- helpers
-- The record's entity, location (null for organisation-wide masters) and permission; refuses
-- an unknown kind, another organisation's record or a location out of scope.
create or replace function private.master_target(p_kind text, p_id uuid, p_active boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_perm text := case p_kind when 'hall' then 'halls.manage' when 'counter' then 'counters.manage'
    when 'provider' then 'providers.manage' when 'tag' then 'tags.manage' when 'pipeline' then 'pipelines.manage'
    when 'role' then 'roles.manage' end;
  v_table text := case p_kind when 'hall' then 'halls' when 'counter' then 'counters' when 'provider' then 'providers'
    when 'tag' then 'tags' when 'pipeline' then 'pipelines' when 'role' then 'roles' end;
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
  elsif p_kind = 'role' then
    if exists (select 1 from public.roles where id = p_id and tier = 1) then perform private.fail('super_admin_role_locked'); end if;
    perform private.require_grantable(private.role_permission_keys(p_id));
    perform private.require_scope_grantable((select location_scope from public.roles where id = p_id));
  end if;
  return v_loc;
end;
$$;

-- How many records name the master. Fixed lists per kind, so the count is predictable.
create or replace function private.master_usage(p_kind text, p_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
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
  end
$$;

-- ---------------------------------------------------------------- 1. usage
create or replace function public.master_usage(p_kind text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_active boolean;
begin
  -- Works for active and inactive records alike.
  begin
    perform private.master_target(p_kind, p_id, true);
    v_active := true;
  exception when others then
    if sqlerrm <> 'QD:not_found' then raise; end if;
    perform private.master_target(p_kind, p_id, false);
    v_active := false;
  end;
  return jsonb_build_object('records', private.master_usage(p_kind, p_id), 'active', v_active);
end;
$$;
revoke all on function public.master_usage(text, uuid) from public, anon;
grant execute on function public.master_usage(text, uuid) to authenticated;

-- ---------------------------------------------------------------- 2. delete for good
create or replace function public.delete_master(p_client_event_id uuid, p_kind text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
      when 'role' then
        delete from public.role_permissions where role_id = p_id;
        delete from public.roles where id = p_id;
    end case;
  exception when foreign_key_violation then
    perform private.fail('in_use');
  end;
  perform private.audit(v_entity, p_kind || 's.removed', p_kind, p_id::text, jsonb_build_object('was_active', v_active), v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'delete_master', jsonb_build_object('ok', true));
end;
$$;
revoke all on function public.delete_master(uuid, text, uuid) from public, anon;
grant execute on function public.delete_master(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------- 3. reactivate
create or replace function public.reactivate_master(p_client_event_id uuid, p_kind text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
    end case;
  exception when unique_violation then
    perform private.fail('reactivate_conflict');
  end;
  perform private.audit(v_entity, p_kind || 's.reactivated', p_kind, p_id::text, '{}', v_loc);
  return private.receipt_put(v_entity, p_client_event_id, 'reactivate_master', jsonb_build_object('ok', true));
end;
$$;
revoke all on function public.reactivate_master(uuid, text, uuid) from public, anon;
grant execute on function public.reactivate_master(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------- 4. the inactive list
create or replace function public.list_inactive_masters(p_kind text, p_location_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_perm text := case p_kind when 'hall' then 'halls.manage' when 'counter' then 'counters.manage'
    when 'provider' then 'providers.manage' when 'tag' then 'tags.manage' when 'pipeline' then 'pipelines.manage'
    when 'role' then 'roles.manage' end;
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
      union all select id, name, deleted_at from public.providers where p_kind = 'provider' and entity_id = v_entity and deleted_at is not null
      union all select id, name, deleted_at from public.tags where p_kind = 'tag' and entity_id = v_entity and deleted_at is not null
      union all select id, name, deleted_at from public.roles where p_kind = 'role' and entity_id = v_entity and deleted_at is not null
      limit 200
    ) r), '[]'::jsonb);
end;
$$;
revoke all on function public.list_inactive_masters(text, uuid) from public, anon;
grant execute on function public.list_inactive_masters(text, uuid) to authenticated;

revoke all on function private.master_target(text, uuid, boolean) from public, anon, authenticated;
revoke all on function private.master_usage(text, uuid) from public, anon, authenticated;
