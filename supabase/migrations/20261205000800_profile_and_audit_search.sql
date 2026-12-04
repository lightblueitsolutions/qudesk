-- My profile edits and the audited audit-log search (07 §3.7, §3.8).

-- The signed-in user edits their own name, employee ID and phone (ux-spec §10.16).
-- Email, role and locations stay with user managers.
create or replace function public.update_my_profile(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_entity uuid := private.require_entity(); v_uid uuid := (select auth.uid());
begin
  if p ? 'full_name' and char_length(btrim(coalesce(p ->> 'full_name', ''))) not between 1 and 120 then
    perform private.fail('invalid_name');
  end if;
  update public.users set
    full_name = coalesce(nullif(btrim(p ->> 'full_name'), ''), full_name),
    employee_id = case when p ? 'employee_id' then nullif(btrim(p ->> 'employee_id'), '') else employee_id end,
    phone = case when p ? 'phone' then private.clean_phone(p ->> 'phone') else phone end,
    theme = case when p ? 'theme' then nullif(p ->> 'theme', '') else theme end
  where id = v_uid;
  perform private.audit(v_entity, 'users.profile_updated', 'user', v_uid::text,
    jsonb_build_object('changed', (select jsonb_agg(k) from jsonb_object_keys(p) k)));
  return jsonb_build_object('ok', true);
end;
$$;

-- Searches the audit log (100 rows a page) and records the search itself.
create or replace function public.audit_search(p_filters jsonb, p_page int default 1)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity uuid := private.require_permission('audit.view');
  v_super boolean := private.is_super_admin();
  v_locs uuid[] := private.my_location_ids();
  v_from timestamptz := nullif(p_filters ->> 'from', '')::timestamptz;
  v_to timestamptz := nullif(p_filters ->> 'to', '')::timestamptz;
  v_action text := nullif(p_filters ->> 'action', '');
  v_rtype text := nullif(p_filters ->> 'resource_type', '');
  v_rid text := nullif(p_filters ->> 'resource_id', '');
  v_actor uuid := nullif(p_filters ->> 'actor_user_id', '')::uuid;
  v_page int := greatest(coalesce(p_page, 1), 1);
  v_rows jsonb;
  v_more boolean;
begin
  with hits as (
    select a.id, a.created_at, a.actor_user_id, a.actor_display_name, a.actor_kind, a.action, a.resource_type,
           a.resource_id, a.location_id, a.diff, a.ip_address
    from public.audit_logs a
    where a.entity_id = v_entity
      and (a.location_id is null or v_super or a.location_id = any (v_locs))
      and (v_from is null or a.created_at >= v_from)
      and (v_to is null or a.created_at < v_to)
      and (v_action is null or a.action = v_action)
      and (v_rtype is null or a.resource_type = v_rtype)
      and (v_rid is null or a.resource_id = v_rid)
      and (v_actor is null or a.actor_user_id = v_actor)
    order by a.created_at desc, a.id desc
    limit 101 offset (v_page - 1) * 100
  )
  select coalesce(jsonb_agg(to_jsonb(h) order by h.created_at desc, h.id desc) filter (where rn <= 100), '[]'), count(*) > 100
  into v_rows, v_more
  from (select h.*, row_number() over (order by h.created_at desc, h.id desc) rn from hits h) h;

  perform private.audit(v_entity, 'audit.searched', 'audit_log', null, jsonb_build_object('filters', p_filters, 'page', v_page));
  return jsonb_build_object('rows', v_rows, 'has_more', v_more, 'page', v_page);
end;
$$;

grant execute on function public.update_my_profile(jsonb), public.audit_search(jsonb, int) to authenticated;
