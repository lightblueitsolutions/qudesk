-- The scheduler writes one row for every run and never removes any (D-0260). Each night this keeps
-- 14 days of the scheduler's log, 90 days of the failures we wrote down and 90 days of closed alarms.

create or replace function private.job_clean_logs()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if to_regclass('cron.job_run_details') is not null then
    execute 'delete from cron.job_run_details where start_time < now() - interval ''14 days''';
  end if;
  delete from private.job_failures where failed_at < now() - interval '90 days';
  -- A closed alarm of the activity log stays: it is how the nightly check knows a row was explained.
  delete from private.alarms where cleared_at < now() - interval '90 days' and kind <> 'audit_broken';
end;
$$;
revoke all on function private.job_clean_logs() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('qudesk-clean-logs', '10 22 * * *', 'select private.job_clean_logs()');
  end if;
end;
$$;
