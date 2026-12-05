-- Workspace access matches the sidebar (D-0100).
--
-- my_workspaces (sidebar) lets a super admin or a counters.manage user open every counter,
-- and a provider open the service counter they have a shift at today. my_counters (used by
-- /w/{counterId}, the counter picker and chooseCounterAction) only allowed counters assigned
-- to the user or assigned to nobody, so every assigned counter in the sidebar returned 404
-- for a super admin. This aligns my_counters with my_workspaces. `assigned` still means a
-- real user_counters row, so the sign-in landing rule is unchanged.
-- Only my_counters is redefined here; private.find_account is not touched.

create or replace function public.my_counters(p_location_id uuid)
returns table (id uuid, name text, number int, type text, assigned boolean)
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
  return query
  select c.id, c.name, c.number, c.type,
    exists (select 1 from public.user_counters uc where uc.counter_id = c.id and uc.user_id = (select auth.uid()))
  from public.counters c
  where c.location_id = p_location_id and c.entity_id = v_entity and c.deleted_at is null
    and (v_all
      or exists (select 1 from public.user_counters uc where uc.counter_id = c.id and uc.user_id = (select auth.uid()))
      or (c.type = 'service' and exists (select 1 from public.shifts s join public.providers pv on pv.id = s.provider_id
            where s.counter_id = c.id and s.business_date = v_date and s.status = 'active' and pv.user_id = (select auth.uid())))
      or not exists (select 1 from public.user_counters uc where uc.counter_id = c.id))
  order by c.number;
end;
$$;
