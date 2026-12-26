-- D-0286: a branch manager holds every right of the people they manage. Nobody acts on a person who
-- holds a right they lack (D-0284), so without these three the ready-made branch manager could not put
-- a provider or touchpoint person on a counter, suspend them or link their login.
update public.role_templates set permissions = (select array_agg(distinct p) from unnest(permissions || array['direct_tokens.create', 'touches.create', 'reports.own_stats']) p)
  where key = 'branch_manager';
insert into public.role_permissions (entity_id, role_id, permission_key)
  select r.entity_id, r.id, k from public.roles r cross join unnest(array['direct_tokens.create', 'touches.create', 'reports.own_stats']) k
  where r.template_key = 'branch_manager' and r.deleted_at is null and exists (select 1 from public.permission_catalogue c where c.key = k)
  on conflict do nothing;
