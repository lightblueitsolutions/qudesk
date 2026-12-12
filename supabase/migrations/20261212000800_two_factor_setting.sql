-- Two-factor sign-in as a tenant switch (owner decision, decision-log D-0174).
--
-- D-0173 made a right password enough on its own. The owner then asked for a switch:
-- `security.two_factor_sign_in` (organisation level, default off). When it is on, every
-- user of that organisation is asked for an emailed code after a right password on a device
-- the account has not trusted yet (30 days, as before). Product admins sign in with a
-- password alone. `mfa_required` no longer depends on the role.
create or replace function private.find_account(p_identifier text)
returns table(user_id uuid, email text, kind text, status text, mfa_required boolean, force_password_reset boolean, entity_status text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.email, 'user', u.status,
    coalesce(private.setting_value(u.entity_id, 'security.two_factor_sign_in') = 'true'::jsonb, false),
    u.force_password_reset, e.status
  from public.users u
  join public.roles r on r.id = u.role_id
  join public.entities e on e.id = u.entity_id
  where lower(u.username) = lower(btrim(p_identifier)) or lower(u.email) = lower(btrim(p_identifier))
  union all
  select pa.user_id, pa.email, 'product_admin', case when pa.active then 'active' else 'deactivated' end, false, false, 'active'
  from public.platform_admins pa
  where lower(pa.username) = lower(btrim(p_identifier)) or lower(pa.email) = lower(btrim(p_identifier))
  limit 1
$$;
