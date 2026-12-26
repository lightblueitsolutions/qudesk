-- The emergency script (D-0261, plan A1 first part): suspend a company, or give a company
-- that has no Super Admin left a new one. No screen and no API can call these; they are run by
-- hand in the database console, only after the owner's yes, as docs/runbook.md says ("Emergency script").
-- Removed when the Product Admin app does the same.

create or replace function private.emergency_suspend(p_org_number text, p_suspend boolean, p_reason text)
returns text language plpgsql security definer set search_path = '' as $$
declare v public.entities; v_new text := case when p_suspend then 'suspended' else 'active' end;
begin
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then perform private.fail('reason_required'); end if;
  select * into v from public.entities where org_number::text = p_org_number for update;
  if v.id is null or p_suspend is null then perform private.fail('not_found'); end if;
  update public.entities set status = v_new, suspended_at = case when p_suspend then now() end where id = v.id;
  update public.subscriptions set status = v_new where entity_id = v.id and status <> 'cancelled';
  perform private.audit(null, 'organisations.status_changed', 'entity', v.id::text,
    jsonb_build_object('before', v.status, 'after', v_new, 'reason', p_reason), null, 'system');
  perform private.audit(v.id, 'organisations.status_changed', 'entity', v.id::text,
    jsonb_build_object('before', v.status, 'after', v_new), null, 'system');
  return v_new;
end;
$$;

create or replace function private.emergency_rescue(p_org_number text, p_username text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_entity uuid; u public.users; v_role uuid; v_tier int;
begin
  select id into v_entity from public.entities where org_number::text = p_org_number for update;
  if v_entity is null then perform private.fail('not_found'); end if;
  if exists (select 1 from public.users x join public.roles r on r.id = x.role_id
             where x.entity_id = v_entity and r.tier = 1 and x.status = 'active') then
    perform private.fail('super_admin_exists');
  end if;
  select * into u from public.users where entity_id = v_entity and lower(username) = lower(btrim(p_username)) for update;
  select id into v_role from public.roles where entity_id = v_entity and tier = 1 and deleted_at is null order by created_at limit 1;
  if u.id is null or v_role is null then perform private.fail('not_found'); end if;
  -- They get in with an emailed code only, so the address must be one that can receive it.
  if private.gets_no_mail(u.email) then perform private.fail('no_email'); end if;
  select tier into v_tier from public.roles where id = u.role_id;
  update public.users set role_id = v_role, status = 'active', deactivated_at = null where id = u.id;
  perform private.audit(v_entity, 'users.super_admin_rescued', 'user', u.id::text,
    jsonb_build_object('before', jsonb_build_object('status', u.status, 'tier', v_tier), 'after', jsonb_build_object('status', 'active', 'tier', 1)), null, 'system');
  -- Old password, two-step app and devices go; the person proves the email address and starts afresh.
  perform private.restart_super_admin(u.id);
  return 'ok';
end;
$$;

revoke all on function private.emergency_suspend(text, boolean, text), private.emergency_rescue(text, text) from public, anon, authenticated;
