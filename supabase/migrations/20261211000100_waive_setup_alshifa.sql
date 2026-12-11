-- D-0154: the owner waived the setup wizard (D-0148) for the tenant "alshifa", which was
-- already in use before the wizard shipped. Its Super Admin goes straight into the portal.
-- New tenants still get the wizard. No-op where the tenant does not exist (local, CI).
update public.entities
   set setup_completed_at = now()
 where slug = 'alshifa'
   and setup_completed_at is null;
