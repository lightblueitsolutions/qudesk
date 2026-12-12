-- v6 §13.3 cure C9 (rule A5): one permissive policy per table and action. audit_logs and
-- entities each had two SELECT policies for authenticated, so Postgres ran both on every
-- row (advisor: multiple_permissive_policies). Each pair becomes one policy whose
-- condition is the two old conditions joined with OR, unchanged. Same rows visible to every
-- role, tested in policy-merge.test.ts. The migration runs in one transaction (the
-- migrate workflow applies each file atomically), so no moment exists without a policy.

drop policy if exists audit_logs_read on public.audit_logs;
drop policy if exists audit_logs_product_admin_read on public.audit_logs;
create policy audit_logs_read on public.audit_logs for select to authenticated using (
  (
    entity_id = (select private.current_entity_id())
    and (select private.has_permission('audit.view'))
    and (location_id is null or (select private.is_super_admin()) or location_id = any ((select private.my_location_ids())::uuid[]))
  )
  or (entity_id is null and (select private.is_product_admin()))
);

drop policy if exists entities_member_read on public.entities;
drop policy if exists entities_product_admin_read on public.entities;
create policy entities_read on public.entities for select to authenticated using (
  id = (select private.current_entity_id()) or (select private.is_product_admin())
);
